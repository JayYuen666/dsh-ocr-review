// ocr-review 设置卡片（Client 半，build-client.mjs 打包为 client.js）。
// 功能：经官方 Typert Remote（src/remote.ts）从宿主配置服务列出可选 provider+model，
// 选择后写到外部 ocr CLI 的 config.json（key 走 api_key_cmd 动态读取，不写到磁盘明文）；
// 附带 llm test 验证、明文 key 一键迁移，以及 effort/language/autoVerify/maxComments/
// foregroundWaitMinutes/ocrConfigPath 与 scanMaxTokens/scanConcurrency 设置行（保存条暂存-写入）。
// React 一律 createElement；卡片注册进 keyed
// plugins.bundle.config 槽的 **bundle 包名**键（`@jayyuen66/dsh-ocr-review`，见 BUNDLE_PKG），
// 不是裸条目 id。
//
// 界面文案全在 src/ui-messages.ts（中英两份）：apply 里 `ctx.locale.register(NS, UI_MESSAGES)`
// （官方类型化重载，两语一次交齐）+ `ctx.locale.bind(NS)` 拿到取文案函数，再以 `t` prop
// 经 slots.register 的 payload 下发
// ——语言切换由官方 @deepseek-ai/dsh-client-locale 驱动重渲染，即时生效、无需重载页面。
//
// 卡片不知道任何宿主文件路径：provider 读不到时宿主回的是**结构化状态**
// （source.status + source.message），卡片只负责把原因显示出来。
//
// 元素树用中间变量 + 抽 helper 逐层构造（避免 createElement 深层嵌套触发
// unicorn/max-nested-calls 与 max-statements/complexity）；状态/网络回调统一
// async/await + try/catch。

import { createElement, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import type { Context } from "@deepseek-ai/cordis";
import type { BuiltInLocaleId } from "@deepseek-ai/dsh-client-locale/client";
import type { LocaleDictOf } from "@deepseek-ai/dsh-client-ui-slots/client";
import type { SlotRegistry } from "@deepseek-ai/dsh-client-ui-renderer/client";
// 配置表单的类型取官方声明（type-only：产物 client.js 里对包名零引用，由 build-client.test.ts
// 的 external 判定守着），不再照抄一份 `getSnapshot: () => unknown` 的镜像。
import type { ConfigForm, ConfigFormSnapshot } from "@deepseek-ai/dsh-client-ui-settings/client";
// 槽位契约的所有权在属主包：`plugins.bundle.config` 由 plugin-manager 通过
// `declare module '@deepseek-ai/dsh-client-ui-slots/client' { interface SlotMap }` 交出
// （installed `dsh-client-ui-plugin-manager/lib/types/client/slot-contract.d.ts`，
// 文件头明写「A registrant merges this contract with `import type` and registers
// through `ctx.slots`; it never imports this package at runtime」）。本包过去没有那份
// merge，也没有照抄一份——结果是 `ctx.slots.inject("plugins.bundle.config", …)` 的槽位名
// 一直只是个自由 `string`，拼错了编译器不说话。抄一次就多一处漂移点，而属主的 dts 现在是
// 本包 devDependency，编译器可以替我们对表。
// 这里取 `ConfigPageForm` 是**一举两得**：既是把那份 merge 载入 program 的入口（TS 会
// 顺着 `./client` 的再导出走到 slot-contract.ts），也是这张卡的渲染视图里那两个状态位的唯一来源
// （见下面 CardSnapshot）。lint 的 `require-module-specifiers` 禁空 import specifier，
// 正合本意——载入官方契约就该同时*用上*它。
import type {
  ConfigPageForm,
  PluginActivationOwnerProps,
  PluginDetailProps,
  PluginsSubject,
} from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import { UI_MESSAGES } from "./ui-messages.ts";
import type { LocaleNs, Translate } from "./ui-messages.ts";
import {
  Callout,
  CardForm,
  Field,
  FieldTwoCol,
  NumberField,
  ProgressBar,
  SaveBar,
  Section,
  SelectField,
  TextField,
  SectionToggle,
  claimApply,
  LogPanel,
  Badge,
  StatusDot,
  diffTouched,
  fieldOf,
  asText,
  isRecord,
  numberBoundsOf,
  splitHint,
  useCardDraft,
} from "@jayyuen66/dsh-plugin-shared/client";
import type { BadgeTone, DotTone, SelectOption } from "@jayyuen66/dsh-plugin-shared/client";
import {
  AUTH_ACCOUNT_MAX_LENGTH,
  OCR_BUNDLE_PACKAGE,
  normalizeAuthAccount,
} from "../lib/remote-shape.ts";
import { OCR_TOOLVIEW_NAMES, OcrToolRow } from "./toolview.ts";
import { createOcrReader } from "./remote.ts";
import type { OcrReader } from "./remote.ts";
import type { OcrSelectRequest } from "../lib/remote-shape.ts";

const NS: LocaleNs = "ocr-review";
/**
 * `plugins.bundle.config` 是 keyed 槽，宿主派发的 entryKey 就是 bundle 的 **npm 包名**：
 *   · installed dsh-client-ui-plugin-manager/lib/client.js
 *     `renderSlot("plugins.bundle.config", { view: "page" }, { entryKey: pkg.name })`；
 *   · 同文件 `configured: ledger.bundles.has(openPkg.name)`（决定这一节画不画）；
 *   · installed dsh-client-ui-renderer/lib/client.js
 *     `entriesOfSlot(slotKey).find((e) => e.options.key === opts?.entryKey)` 逐字相等；
 *   · 契约 installed dsh-client-ui-plugin-manager/lib/types/client/slot-contract.d.ts
 *     「keyed by the bundle's package name」；官方占位者
 *     dsh-experimental-client-ui-voice-input/lib/client.js 同样写包名。
 * 写成裸条目 id（`ocr-review`）匹配不到任何 entry → 整张卡在 bundle 页面上**静默不渲染**
 * （不是回落、不是报错）。值 = 本包 package.json 的 name，且必须出现在 profile 的
 * `dsh.profile.bundles` 里；test/build-client.test.ts 从
 * `~/.dsh/profiles/web/package.json` 解析校验，不在此处硬抄一份到测试。
 * 唯一定义在 lib/remote-shape.ts 的 OCR_BUNDLE_PACKAGE（descriptor id / $mount 位
 * 与这里是同一份值），设置命名空间**不跟着改**：下面 `ctx.configForms.get(NS)` 仍取
 * 裸条目 id（installed dsh-client-ui-settings/lib/client.js 把入参原样当
 * settings 命名空间用）。
 */
const BUNDLE_PKG = OCR_BUNDLE_PACKAGE;

/** 设置页左侧一级分区的 id（`settings.section` 的 `id`，图标靠同一个值对上）。
 *  与 `NS` 分开写：分区 id 是**页面位置**的名字，`NS` 是**配置与文案**的名字。 */
const SECTION_ID = "ocr-review";

/** 分区在导航里的位次：宿主已占 -10/0/10/20，本包三仓的分区排在 agent-presets 之后。 */
const SECTION_ORDER = 32;

/** 设置行的取值域：枚举/计数都交给 zod 声明，界面只消费解析后的类型。 */
const EFFORT_SCHEMA = z.enum(["auto", "low", "medium", "high"]);
const LANGUAGE_SCHEMA = z.enum(["中文", "English"]);
type OcrEffort = z.infer<typeof EFFORT_SCHEMA>;
type OcrLanguage = z.infer<typeof LANGUAGE_SCHEMA>;
const COUNT_SCHEMA = z.int().min(0);

/** 未知值 → 安全数字（非整数/越界给 fallback）。 */
function numOf(value: unknown, fallback: number, schema: z.ZodType<number>): number {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}

/** 未知值 → 枚举里的一个取值（域外给 fallback）。 */
function textOf<Value extends string>(
  value: unknown,
  schema: z.ZodType<Value>,
  fallback: Value,
): Value {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}

/** 未知值 → 布尔（非布尔给 fallback）。 */
function booleanOf(value: unknown, fallback: boolean): boolean {
  const parsed = z.boolean().safeParse(value);
  return parsed.success ? parsed.data : fallback;
}

/** 错误摘要（非 Error 抛出也要可读；catch 分支共用）。 */
function errorSummary(error: unknown): string {
  return String(error instanceof Error ? error.message : error);
}

/* ── providers 载荷逐字段投影（防御纵深，不加 any 断言）────────────── */

const STRING_OR_EMPTY = z.preprocess(
  (value) => (typeof value === "string" ? value : ""),
  z.string(),
);
const NULLABLE_STRING = z.preprocess(
  (value) => (typeof value === "string" ? value : null),
  z.string().nullable(),
);
const TRUE_ONLY = z.preprocess((value) => value === true, z.boolean());

const MODEL_SCHEMA = z.object({
  id: STRING_OR_EMPTY,
  name: STRING_OR_EMPTY,
});

const PROVIDER_SCHEMA = z.object({
  name: STRING_OR_EMPTY,
  displayName: STRING_OR_EMPTY,
  apiKeyEnv: NULLABLE_STRING,
  baseURL: STRING_OR_EMPTY,
  models: z.preprocess(
    (value): unknown[] =>
      Array.isArray(value) ? value.map((item) => (isRecord(item) ? item : {})) : [],
    z.array(MODEL_SCHEMA),
  ),
  hasKey: TRUE_ONLY,
});

const CURRENT_SCHEMA = z.object({
  provider: STRING_OR_EMPTY,
  model: STRING_OR_EMPTY,
  keyIsDynamic: TRUE_ONLY,
  url: STRING_OR_EMPTY,
});

const SOURCE_SCHEMA = z.object({
  status: STRING_OR_EMPTY,
  message: STRING_OR_EMPTY,
});

/** 可得性来源的合法域（与 host 侧 `OcrBinarySource` 同一份取值）。形状不合即「没报」。 */
const BINARY_SOURCE_SCHEMA = z.enum(["bundled", "path", "none"]);

/**
 * 解析宿主送来的可得性对象。导出是为了让「传输时用的键名」这条契约能被钉住下来：卡片和 host
 *  两处各写一份键名时，写错了的症状是状态行永远显示「未取到」，而不是任何报错。
 *
 * 只有 `source` 是必需的：其余四样各管一句附加信息，缺了就少说那一句，而不是把整行判定
 * 作废——「宿主报了 PATH 却没报版本」仍然是一条用户要看的事实。`measuredVersion` 例外，
 * 它恒在（null = 还没测过），因为「没测过」与「旧宿主不带这字段」在卡片上是同一句话。
 */
const BINARY_SCHEMA = z.object({
  source: BINARY_SOURCE_SCHEMA,
  path: STRING_OR_EMPTY,
  channel: STRING_OR_EMPTY,
  expectedVersion: STRING_OR_EMPTY,
  installHint: STRING_OR_EMPTY,
  measuredVersion: NULLABLE_STRING,
});

export function binaryOf(raw: unknown): OcrBinaryView | null {
  const parsed = BINARY_SCHEMA.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const { source, path, channel, expectedVersion, installHint, measuredVersion } = parsed.data;
  return {
    source,
    ...(path === "" ? {} : { path }),
    ...(channel === "" ? {} : { channel }),
    ...(expectedVersion === "" ? {} : { expectedVersion }),
    ...(installHint === "" ? {} : { installHint }),
    measuredVersion,
  };
}

/**
 * 详情页的徽标、区块和启用指引共用的取数入口：读同一条 providers 载荷里的 `ocrBinary` 那一半。
 * 判断只发生在 host 的 `resolveOcrAvailability` 一处，本包三个显示位置都只翻译它给出的结论。
 * 读取器不在（部署没有远程接口）和传输失败都归成 null：这三处只负责显示。
 */
export async function loadCliStatus(reader: OcrReader | undefined): Promise<OcrBinaryView | null> {
  if (reader === undefined) {
    return null;
  }
  try {
    return binaryOf(fieldOf(await reader.providers(), "ocrBinary"));
  } catch {
    // 读不到就是「宿主没报」：这三处贡献点的职责正是把这件事显示出来，不再叠一层错误条。
    return null;
  }
}

const EMPTY_PAYLOAD: ProvidersPayload = {
  providers: [],
  current: { provider: "", model: "", keyIsDynamic: false, url: "" },
  getCredReady: false,
  source: { status: "", message: "" },
  ocrBinary: null,
};

const PROVIDERS_PAYLOAD_SCHEMA = z.object({
  providers: z.preprocess(
    (value): unknown[] =>
      Array.isArray(value) ? value.map((item) => (isRecord(item) ? item : {})) : [],
    z.array(PROVIDER_SCHEMA),
  ),
  current: z.preprocess((value) => (isRecord(value) ? value : {}), CURRENT_SCHEMA),
  getCredReady: TRUE_ONLY,
  source: z.preprocess((value) => (isRecord(value) ? value : {}), SOURCE_SCHEMA),
  ocrBinary: z.unknown().transform((value) => binaryOf(value)),
});

function providersPayloadOf(json: unknown): ProvidersPayload {
  const parsed = PROVIDERS_PAYLOAD_SCHEMA.safeParse(json);
  return parsed.success ? parsed.data : EMPTY_PAYLOAD;
}

/** 动作按钮行的类名（共享组件的行内按钮组；多处共用，见 sonarjs 的重复字面量门禁）。 */
const ACTIONS_CLASS = "dsu-actions";

/** 小节标题的类名（详情页区块共用；sonarjs 的重复字面量门禁）。 */
const CARD_NAME_CLASS = "ocr-card-name";

export interface DshModel {
  id: string;
  name: string;
}
export interface DshProvider {
  name: string;
  displayName: string;
  apiKeyEnv: string | null;
  baseURL: string;
  models: DshModel[];
  hasKey: boolean;
}
/** 宿主给的数据源状态；status 只认 "ready"，其它取值一律按不可用显示原因。 */
export interface ProviderSource {
  status: string;
  message: string;
}
/**
 * 外部 `ocr` 的可得性（`lib/cli.ts` 的 resolveOcrAvailability 那一档）+ 版本核对所需的两样。
 * 卡片自己不起进程也不判来源：`measuredVersion` 是宿主那边最近一次 `ocr version` 的落态值，
 * 没测过就是 null；现测归「检测」按钮那条 POST。
 */
export interface OcrBinaryView {
  /** "bundled" | "path" | "none"；wire 上一切未知取值按「未报」处理（见 binaryOf）。 */
  source: string;
  /** 命中的绝对路径，宿主没给（none 档）即缺席。 */
  path?: string;
  /** 那份的装法："brew" | "npm" | "unknown"；判不出来源时缺席。 */
  channel?: string;
  /** 本插件契约核对所依据的版本（`lib/cli.ts` 的 EXPECTED_OCR_CLI_VERSION）。 */
  expectedVersion?: string;
  /** 最近一次实测到的版本；null = 还没测过。 */
  measuredVersion: string | null;
  /** 装法那一句（含命令原文与版本），由 host 按来源/部署偏好组好。 */
  installHint?: string;
}
export interface ProvidersPayload {
  providers: DshProvider[];
  current: { provider: string; model: string; keyIsDynamic: boolean; url: string };
  getCredReady: boolean;
  source: ProviderSource;
  /** 外部 ocr 的可得性（只靠 fs 判断）；null 或没给出 = 宿主那侧没有报，卡片显示「未取到状态」。 */
  ocrBinary?: OcrBinaryView | null;
}

/**
 * 客户端配置的类型：直接取官方声明
 * `@deepseek-ai/dsh-client-ui-settings/client` 的 `ConfigForm<T>`（getSnapshot / subscribe /
 * mutate / set / unset）与其 `ConfigFormSnapshot<T>`。原先那份 `getSnapshot: () => unknown`
 * 逼出下面 `cardStore` 里的 `fieldOf(snap, "status")` 逐位再解析——那只是丢失类型的补救，不是
 * 宿主契约（provider 侧已按命名空间 schema decode/derive 过快照，宿主不会送别的形状）。
 * 入口是 `ctx.configForms.get(entryId)`，`entryId` 即 profile 条目 id = 本包命名空间。
 * 本卡依赖的两条：
 *  - `set` 和 `unset` 多带回**是否受理**：`true` 表示宿主受理，`false` 表示被拒绝或写入被跳过，只有传输
 *    失败才 reject。这张卡两种都认：受理结果回传给 `saveSettingsDraft`，为 `false` 的字段留在
 *    touched 上并报出来（见下面 saveRefused 那个文案键）；把这个结果丢掉会让「宿主没写到磁盘」显示成
 *    「已保存」，用户无从分辨。
 *  - 交回的表单**没有 `dispose()`**：那是 provider 自己持有的共享表单，消费者无从销毁。 */
export type EntryForm = ConfigForm<Record<string, unknown>>;

/**
 * 官方 `LocaleRuntime.register` 类型化重载的字典参数，取在本包命名空间上：
 * `Record<BuiltInLocaleId, LocaleDictOf<'ocr-review'>>`——两语（官方 `BuiltInLocaleId`
 * = `"zh" | "en"`，installed `dsh-client-locale/lib/types/locale-settings.d.ts`）
 * 必须齐、每语的键集必须等于 `UiMessages`，都由官方表达式给出。
 */
export type LocaleCatalog = Record<BuiltInLocaleId, LocaleDictOf<typeof NS>>;

/** 这张卡自己用的渲染视图（官方快照里有用的那部分 + 默认值）。
 *  `status`/`writable` 两位出自**同一个**官方源：属主包交给配置页的那份状态
 *  （`ConfigPageForm['state']`，installed `dsh-client-ui-plugin-manager/lib/types/client/
 *  slot-contract.d.ts`，其类型就是官方 `ConfigFormSnapshot<Record<string, unknown>>`
 *  的再投影）。原先 `status` 已经从 `ConfigFormSnapshot` 取，`writable` 却还是自己抄来的
 *  `boolean`——两位两个来源就各漂各的，现在同源了。宿主把 status 的取值域或 writable 的
 *  必选性一改，这里当场红。
 *  两者都成立才可写，故保持**必选**，不再用 `unknown` 假装宿主会送别的形状；`value` 是本卡
 *  的收窄（官方 `value: T | undefined` → 第一个快照回来之前先给一个空对象供渲染）。 */
export interface CardSnapshot extends Pick<ConfigPageForm["state"], "status" | "writable"> {
  value: Record<string, unknown>;
}

function cardViewOf(snap: ConfigFormSnapshot<Record<string, unknown>>): CardSnapshot {
  return {
    status: snap.status,
    writable: snap.writable,
    // 官方 value 在首个快照受理前是 undefined，这里落到空对象供渲染。
    value: snap.value ?? {},
  };
}

export function cardStore(scope: EntryForm): {
  getSnapshot: () => CardSnapshot;
  subscribe: (listener: () => void) => () => void;
} {
  // 官方 getSnapshot() 总返回一个快照；先建缓存再暴露 getSnapshot，避免一个永远不会发生的
  //「首次调用还没缓存」分支（它在覆盖率上只能是 no-evidence，也会让读者以为这里可能没有快照）。
  let cachedSnap = scope.getSnapshot();
  let cachedView = cardViewOf(cachedSnap);
  return {
    getSnapshot() {
      const snap = scope.getSnapshot();
      if (snap !== cachedSnap) {
        cachedSnap = snap;
        cachedView = cardViewOf(snap);
      }
      return cachedView;
    },
    subscribe(listener) {
      return scope.subscribe(listener);
    },
  };
}

export interface OcrCardDeps {
  /** 取文案（官方 ctx.locale.bind 的结果，见 apply）。 */
  t: Translate;
  data: ProvidersPayload | null;
  fetchError: string | null;
  /** 哪条动作正在飞（四条动作共用一个传输口与一份回执位，故同一时刻只允许一条）；
   *  null = 空闲。按钮按「有没有动作在飞」禁用，但只有**自己**那条在飞时才改自己的文案——
   *  否则按下「检测版本」会让「应用」按钮读成「应用中…」，把没发生过的事报给用户。 */
  busy: CardActionKind | null;
  /** OCR config 写入口的统一互斥（apply/test/migrate/probe/chatGpt/saveMcp 任一在飞即
   *  true）：其余入口的按钮一起禁用。busy 仍只驱动「自己在飞才改文案」的标签。 */
  configWritesBusy: boolean;
  actionMsg: { ok: boolean; text: string } | null;
  ready: boolean;
  writable: boolean;
  effectiveProvider: string;
  effectiveModel: string;
  chosenProvider: DshProvider | undefined;
  modelOptions: DshModel[];
  keyHint: string;
  statusHint: string | null;
  /** 外部 ocr 的可得性（按 fs 判断，随 providers 载荷一起来）；null = 宿主没报。 */
  binary: OcrBinaryView | null;
  /** 最近一次 `ocr version` 的回执；null = 还没检测过。 */
  probeMsg: { ok: boolean; text: string } | null;
  effortValue: OcrEffort;
  languageValue: OcrLanguage;
  autoVerifyValue: boolean;
  maxCommentsValue: number;
  foregroundWaitMinutesValue: number;
  ocrConfigPathValue: string;
  /** ocr_scan 的缺省深度（见 host.ts 的 scanMaxTokens / scanConcurrency）。 */
  scanMaxTokensValue: number;
  scanConcurrencyValue: number;
  dirty: boolean;
  /** 有字段越界：整张卡不给保存（越界草稿不进 touched，只看差异会以为什么都不用存）。 */
  blocked: boolean;
  /** 保存/撤销后自增一次，把数字框里的越界草稿清回已提交值。 */
  resetToken: number;
  /** 数字框把「本字段现在越界」上报给卡片。 */
  reportInvalid: (field: string, invalid: boolean) => void;
  settingsBusy: boolean;
  saveError: string | null;
  onPickProvider: (name: string) => void;
  onPickModel: (name: string) => void;
  onApply: () => void;
  onTest: () => void;
  onMigrate: () => void;
  onProbe: () => void;
  onField: (field: string, value: unknown) => void;
  onSave: () => void;
  onDiscard: () => void;
}

/** provider 下拉项文本（没有 key 的加后缀并被禁用）。提成模块级函数是为了不把
 *  带插值的 t() 嵌进 createElement（unicorn/max-nested-calls 上限 3）。 */
export function providerOptionLabel(t: Translate, provider: DshProvider): string {
  return `${provider.displayName}${provider.hasKey ? "" : t("noKeySuffix")}`;
}

/** 当前 OCR 配置那一行（官方 Translate 的 {name} 插值）。 */
export function currentConfigText(t: Translate, current: ProvidersPayload["current"]): string {
  return t("currentConfig", {
    provider: current.provider,
    modelPart: current.model === "" ? "" : t("modelPart", { model: current.model }),
    keyPart: t(current.keyIsDynamic ? "dynamicKey" : "plainKeyWarning"),
  });
}

/** 那份 CLI 是怎么装上的，翻成人话。判不出来源（含 host 没报这一档）不猜。
 *  逐个比对已知值而不是查一张普通对象表：`channel` 来自 wire，只校验了「是字符串」，
 *  用属性查表时 `"toString"`、`"constructor"` 一类会命中原型上的成员，把函数当文案键传下去。 */
function channelText(t: Translate, channel: string | undefined): string {
  if (channel === "brew") {
    return t("channelBrew");
  }
  if (channel === "npm") {
    return t("channelNpm");
  }
  return t("channelUnknown");
}

/**
 * 外部 CLI 可得性那一行的文本。三种来源加上「宿主没报」共四种说法，判断全在 host 那侧
 * （`lib/cli.ts` 的 resolveOcrAvailability），卡片只翻译结论——两处各算各的就会漂。
 */
export function binaryStatusText(t: Translate, binary: OcrBinaryView | null): string {
  if (binary === null) {
    return t("binaryUnknown");
  }
  if (binary.source === "bundled") {
    return t("binaryBundled", {
      path: binary.path ?? "",
      channel: channelText(t, binary.channel),
    });
  }
  if (binary.source === "path") {
    return t("binaryPath", { path: binary.path ?? "", channel: channelText(t, binary.channel) });
  }
  return t("binaryNone");
}

/**
 * 版本核对那一行：「插件按哪一版核对」恒说，「本机是哪一版」只在测过之后才说。
 * 没测过时不编造任何结论，也不在这里重复「点检测」——那句在按钮本身与区块指路里已经有了。
 */
export function cliVersionText(t: Translate, binary: OcrBinaryView | null): string {
  if (binary?.expectedVersion === undefined) {
    return "";
  }
  const expected = binary.expectedVersion;
  const lines = [t("versionExpected", { expected })];
  if (binary.measuredVersion !== null) {
    lines.push(
      binary.measuredVersion === expected
        ? t("versionMatched", { actual: binary.measuredVersion })
        : t("versionDiverged", { actual: binary.measuredVersion, expected }),
    );
  }
  return lines.join(" · ");
}

/**
 * 装法那一行：只在两条路都没有候选时出现。已装着的时候这条是噪音——那种情况下用户要的是
 * 「哪一份、什么版本、要不要换」，那两行已经说了。
 */
export function cliInstallText(binary: OcrBinaryView | null): string {
  if (binary?.source !== "none") {
    return "";
  }
  return binary.installHint ?? "";
}

/**
 * 外部 CLI 状态行：可得性 + 「检测」按钮 + 最近一次探测回执。
 *
 * 刻意画在 provider 表单**之外**（provider 源不可用时也要看得见）——「这台机器有没有
 * ocr」与「宿主能不能列出 provider」是两件事，混在一支里会让缺 CLI 的机器连原因都看不到。
 * 回执与 ChatGPT 输出走 shared 的 Callout / LogPanel 而不是输入框：那段文本里就有上游给的
 * `npm i -g …` 命令，要能选中复制，而本包不提供剪贴板 API（非安全上下文会静默失败）。
 */
/** 探测回执：成功是带复制的原始输出面板，失败是 err Callout。 */
function probeResultNode(t: Translate, msg: { ok: boolean; text: string } | null): ReactNode {
  if (msg === null) {
    return null;
  }
  return msg.ok
    ? createElement(
        "div",
        { "data-field": "probe-result" },
        createElement(
          LogPanel,
          {
            label: t("probeReceipt"),
            tone: "ok",
            semanticLines: true,
            copyText: msg.text,
            copyLabel: t("copy"),
            copiedLabel: t("copied"),
          },
          msg.text,
        ),
      )
    : createElement(Callout, { tone: "err", field: "probe-result" }, msg.text);
}

/** 状态行的状态点色调：未报 mute、版本偏离 warn、未找到 err、随包/PATH ok。 */
export function cliStatusTone(binary: OcrBinaryView | null): DotTone {
  if (binary === null) {
    return "mute";
  }
  const diverged =
    binary.expectedVersion !== undefined &&
    binary.measuredVersion !== null &&
    binary.measuredVersion !== binary.expectedVersion;
  if (diverged) {
    return "warn";
  }
  return binary.source === "none" ? "err" : "ok";
}

/** 状态行：状态点 + 完整说明。第三方 CLI 的「检查结果」在所有出现位置都必须有这颗点；
 *  点与文字取自同一次判定，避免徽标说一套、状态行说另一套。 */
export function cliStatusLine(t: Translate, binary: OcrBinaryView | null): ReactNode {
  return createElement(
    "div",
    { className: "dsu-inlineRow", "data-field": "cli-state" },
    createElement(StatusDot, { tone: cliStatusTone(binary) }),
    createElement("p", { className: "dsu-hint" }, binaryStatusText(t, binary)),
  );
}

export function buildCliStatusRow(deps: OcrCardDeps): ReactNode {
  const { t } = deps;
  const button = createElement(
    "button",
    {
      className: "dsu-btn",
      type: "button",
      disabled: deps.configWritesBusy,
      onClick: deps.onProbe,
      "data-field": "probe",
    },
    deps.busy === "probe" ? t("detecting") : t("detectCli"),
  );
  const controls = createElement(
    "div",
    { className: ACTIONS_CLASS, "data-field": "cli-status" },
    button,
    deps.busy === "probe" ? createElement(ProgressBar, { label: t("detecting") }) : null,
  );
  const status = cliStatusLine(t, deps.binary);
  const versionText = cliVersionText(t, deps.binary);
  const versionLine =
    versionText === "" ? null : createElement("p", { className: "dsu-hint" }, versionText);
  const hintText = cliInstallText(deps.binary);
  const installLine =
    hintText === ""
      ? null
      : createElement(
          LogPanel,
          {
            label: t("binaryInstallTitle"),
            copyText: hintText,
            copyLabel: t("copy"),
            copiedLabel: t("copied"),
          },
          hintText,
        );
  const probe = probeResultNode(t, deps.probeMsg);
  return createElement(
    Section,
    { title: t("binaryTitle"), hint: t("binaryProbeHint") },
    status,
    versionLine,
    installLine,
    controls,
    probe,
  );
}

/** 徽标的文字 + 语气 + 可选状态点。文字与色调从同一个状态判定出来，避免「文案说偏离、
 *  底色说就绪」这种两处各算一份的分叉。 */
export interface CliBadgeView {
  readonly text: string;
  readonly tone: BadgeTone;
  readonly dot?: DotTone | undefined;
}

/** 判定四档来源与版本偏离，供文案与 Badge 共用。 */
export function cliBadgeView(t: Translate, binary: OcrBinaryView | null): CliBadgeView {
  if (binary === null) {
    return { text: t("badgeUnknown"), tone: "neutral" };
  }
  const diverged =
    binary.expectedVersion !== undefined &&
    binary.measuredVersion !== null &&
    binary.measuredVersion !== binary.expectedVersion;
  if (diverged) {
    return { text: t("badgeDiverged"), tone: "warn", dot: "warn" };
  }
  if (binary.source === "bundled") {
    return { text: t("badgeBundled"), tone: "business" };
  }
  if (binary.source === "path") {
    return { text: t("badgePath"), tone: "ok", dot: "ok" };
  }
  return { text: t("badgeNone"), tone: "err", dot: "err" };
}

/**
 * 徽标用的短文案（标题旁边那个标签放不下整句安装方式）。和 `binaryStatusText` 用同一条判断、
 * 不同长度：两处各算一份「哪一档」就会漂，所以入参仍是 host 送的那份 `OcrBinaryView`。
 *
 * 「实测过且与核对版本不一致」压过来源那一档：用户扫一眼列表要看到的结论是「这份 CLI
 * 与本插件不同版本」，来源在哪一行里已经写了。没实测过就不压——那时不一致与否无从谈起。
 */
export function cliBadgeText(t: Translate, binary: OcrBinaryView | null): string {
  return cliBadgeView(t, binary).text;
}

/** 这页说的是不是本包（bundle 页与它的行页都算；官方插件页 `item` 没有包名可比）。
 *  导出是因为「在别的插件页面上白拉一次自己的端点」这条限制只能在这里固定。 */
export function isOwnSubject(subject: PluginsSubject): boolean {
  return subject.kind !== "item" && subject.pkg.name === BUNDLE_PKG;
}

/** 徽标那枚元素（状态已到才画；取状态与 subject 过滤留给组件，用例才不必起渲染器）。
 *  统一走 shared 的 Badge：设计稿的四档 CLI 徽标是同一枚胶囊，只有语气与状态点随档位变；
 *  这里不再画 `dsu-hint` 裸文本。 */
export function buildCliBadge(t: Translate, status: OcrBinaryView | null): ReactNode {
  const view = cliBadgeView(t, status);
  return createElement(
    Badge,
    {
      tone: view.tone,
      ...(view.dot === undefined ? {} : { dot: view.dot }),
      field: "cli-badge",
    },
    view.text,
  );
}

/** 详情页/启用指引这几处贡献点共用的注入：取文案的口 + 取可得性的口。 */
export interface CliStatusShare {
  t: Translate;
  loadCliStatus: () => Promise<OcrBinaryView | null>;
}

/**
 * 订阅一次外部 CLI 的可得性（GET providers 返回里的 `ocrBinary` 那一半，只看 fs、不起进程）。
 *
 * `active` 为假（这页说的不是本包）时既不发请求也不画东西：官方契约是「对无话可说的
 * subject 渲染 null」，在别人插件的页面上拉一次自己的端点属于白干的活。
 * @returns undefined = 还没回来（渲染 null，不闪「状态未知」）；null = 宿主没报。
 */
function useCliStatus(
  active: boolean,
  load: () => Promise<OcrBinaryView | null>,
): OcrBinaryView | null | undefined {
  const [status, setStatus] = useState<OcrBinaryView | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const settle = (value: OcrBinaryView | null): void => {
      if (alive) {
        setStatus(value);
      }
    };
    const run = async (): Promise<void> => {
      try {
        settle(await load());
      } catch {
        // gates-allow: 读取失败显示「未实测」，组件卸载后的结果由 alive 闸丢弃
        settle(null);
      }
    };
    if (active) {
      void run();
    }
    return (): void => {
      alive = false;
    };
  }, [active, load]);
  return status;
}

/** 详情页标题旁的徽标：一句话说明外部 ocr 从哪条路来（或压根没有）。 */
export function OcrCliBadge(props: CliStatusShare & PluginDetailProps): ReactNode {
  const mine = isOwnSubject(props.subject);
  const status = useCliStatus(mine, props.loadCliStatus);
  if (!mine || status === undefined) {
    return null;
  }
  return buildCliBadge(props.t, status);
}

/** 区块体：标题 + 完整状态那一行 + 版本核对那一行 + 装法（没装时）+ 指路那一句。 */
export function buildCliSection(t: Translate, status: OcrBinaryView | null): ReactNode {
  const title = createElement("div", { className: CARD_NAME_CLASS }, t("binaryTitle"));
  const body = cliStatusLine(t, status);
  const versionText = cliVersionText(t, status);
  const versionLine =
    versionText === "" ? null : createElement("div", { className: "dsu-hint" }, versionText);
  const hintText = cliInstallText(status);
  const installLine =
    hintText === ""
      ? null
      : createElement(
          LogPanel,
          {
            label: t("binaryInstallTitle"),
            copyText: hintText,
            copyLabel: t("copy"),
            copiedLabel: t("copied"),
          },
          hintText,
        );
  const hint = createElement("div", { className: "dsu-hint" }, t("binaryProbeHint"));
  return createElement(
    "div",
    { style: { padding: "8px 0" }, "data-field": "cli-section" },
    title,
    body,
    versionLine,
    installLine,
    hint,
  );
}

/** 详情页下方的区块只在**行页**出现：bundle 页已经渲染同一张设置卡（`plugins.bundle.config`），
 *  再放一份完整状态+装法就是把同一段话贴两遍。行页没有那张卡，这里才有承接作用；bundle 页
 *  保留标题旁那枚短徽标即可。 */
export function isCliDetailSubject(subject: PluginsSubject): boolean {
  return isOwnSubject(subject) && subject.kind === "row";
}

/** 详情页下方的区块：只给没有设置卡的行页补完整状态与「检测在配置卡片」的指路。 */
export function OcrCliSection(props: CliStatusShare & PluginDetailProps): ReactNode {
  const active = isCliDetailSubject(props.subject);
  const status = useCliStatus(active, props.loadCliStatus);
  if (!active || status === undefined) {
    return null;
  }
  return buildCliSection(props.t, status);
}

/**
 * 启用指引的内容：一句「两条路都没找到」+ 带版本的装法 + 去详情页 / 收起这两个动作。
 * 动作回调由宿主给（`onOpenDetails` 顺带把用户送到本包配置页，那里才有「检测」按钮）。
 * @param t - 文案口。
 * @param props - 只取那两个动作回调。
 * @param install - 装法那一句（host 按核对版本与部署偏好组好的原文）。
 */
export function buildCliActivation(
  t: Translate,
  props: Pick<PluginActivationOwnerProps, "onOpenDetails" | "onDismiss">,
  install: string,
): ReactNode {
  const text = createElement(Callout, { tone: "err" }, t("binaryNone"));
  const installLine =
    install === ""
      ? null
      : createElement(
          LogPanel,
          {
            label: t("binaryInstallTitle"),
            copyText: install,
            copyLabel: t("copy"),
            copiedLabel: t("copied"),
          },
          install,
        );
  const details = createElement(
    "button",
    {
      className: "dsu-btn dsu-btnSm dsu-btnPrimary",
      type: "button",
      onClick: props.onOpenDetails,
      "data-field": "guide-details",
    },
    t("binaryGuideDetails"),
  );
  const dismiss = createElement(
    "button",
    {
      className: "dsu-btn dsu-btnSm dsu-btnGhost",
      type: "button",
      onClick: props.onDismiss,
      "data-field": "guide-dismiss",
    },
    t("binaryGuideDismiss"),
  );
  return createElement(
    "div",
    { className: "dsu-stack", style: { padding: "8px 0" }, "data-field": "cli-activation" },
    text,
    installLine,
    createElement("div", { className: "dsu-actions" }, details, dismiss),
  );
}

/**
 * 启用后的一次性指引：只在「两条路都没找到 ocr」那一刻说话。
 *
 * 这是官方给第三方 bundle 的最外侧位置（`plugins.bundle.activation`，用户从列表启用本包
 * 后由页面渲染）。列表卡片上那排标签全部来自宿主对条目自身的判定，插件注入不进去，所以
 * 「装没装外部 CLI」能被显示的最外一处就是这里，外加详情页那只徽标。
 */
export function OcrCliActivation(props: CliStatusShare & PluginActivationOwnerProps): ReactNode {
  const mine = props.packageName === BUNDLE_PKG;
  const status = useCliStatus(mine, props.loadCliStatus);
  if (!mine || status?.source !== "none") {
    return null;
  }
  return buildCliActivation(props.t, props, cliInstallText(status));
}

/** 数据齐时的动作行：三个按钮共用一只在飞旗标，按钮文案只跟**自己**那条走。 */
function buildActionField(deps: OcrCardDeps): ReactNode {
  const { t } = deps;
  const applyBtn = createElement(
    "button",
    {
      className: "dsu-btn dsu-btnPrimary",
      type: "button",
      disabled: deps.configWritesBusy,
      onClick: deps.onApply,
      "data-field": "apply",
    },
    deps.busy === "apply" ? t("applying") : t("applyToOcr"),
  );
  const testBtn = createElement(
    "button",
    {
      className: "dsu-btn",
      type: "button",
      disabled: deps.configWritesBusy,
      onClick: deps.onTest,
      "data-field": "test",
    },
    t("testConnection"),
  );
  const migrateBtn = createElement(
    "button",
    {
      className: "dsu-btn",
      type: "button",
      disabled: deps.configWritesBusy,
      onClick: deps.onMigrate,
      "data-field": "migrate",
    },
    t("migrateKeys"),
  );
  const actionBusy = deps.busy === "apply" || deps.busy === "test" || deps.busy === "migrate";
  let busyLabel = t("migrateKeys");
  if (deps.busy === "apply") {
    busyLabel = t("applying");
  } else if (deps.busy === "test") {
    busyLabel = t("testConnection");
  }
  return createElement(
    Field,
    { label: t("actionsLabel"), wide: true },
    createElement(
      "div",
      { className: ACTIONS_CLASS },
      applyBtn,
      testBtn,
      migrateBtn,
      actionBusy ? createElement(ProgressBar, { label: busyLabel }) : null,
    ),
  );
}

/** 当前配置与 key 两行提示。 */
function buildProviderInfo(deps: OcrCardDeps, data: ProvidersPayload): ReactNode[] {
  const { t } = deps;
  const cur = data.current;
  const currentHint = cur.provider === "" ? t("noProvider") : currentConfigText(t, cur);
  const currentInfo = createElement("p", { className: "dsu-hint" }, currentHint);
  const keyInfo = createElement("p", { className: "dsu-hint" }, deps.keyHint);
  return [currentInfo, keyInfo];
}

/** 数据齐（source.status === "ready"）那一支：模型四个字段 + 动作行 + 三行提示。 */
function buildReadyProviderSection(deps: OcrCardDeps, data: ProvidersPayload): ReactNode[] {
  const { t } = deps;
  const providerOptions: SelectOption[] = data.providers.map((provider) => ({
    value: provider.name,
    label: providerOptionLabel(t, provider),
    disabled: !provider.hasKey,
  }));
  const modelOptions: SelectOption[] = deps.modelOptions.map((model) => ({
    value: model.id,
    label: model.name,
  }));
  const effortOptions: SelectOption[] = [
    { value: "auto", label: t("effortAuto") },
    { value: "low", label: t("effortLow") },
    { value: "medium", label: t("effortMedium") },
    { value: "high", label: t("effortHigh") },
  ];
  // value 是写进 config.language 并透传给外部 ocr CLI 的枚举值，label 是语言的
  // 自称——两侧都不是界面文案，故不进字典（见 src/ui-messages.ts 头注释）。
  const languageOptions: SelectOption[] = [
    { value: "中文", label: "中文" },
    { value: "English", label: "English" },
  ];
  const modelUrl = deps.chosenProvider?.baseURL ?? "";
  const providerField = createElement(SelectField, {
    label: "Provider",
    ...splitHint(t("providerHint")),
    field: "ocrProvider",
    value: deps.effectiveProvider,
    options: providerOptions,
    disabled: data.providers.length === 0 || deps.configWritesBusy,
    onChange: deps.onPickProvider,
  });
  // 目录 provider（catalog route）可能没有 models 列表：此时不能画一个禁用的空下拉，
  // 否则用户明明选到了 provider 却永远填不进 model。退回自由输入，apply 侧对空
  // models 列表本来就不做白名单收窄（renderSelectedConfig 的 modelOk）。
  const modelField =
    deps.modelOptions.length === 0
      ? createElement(TextField, {
          label: "Model",
          hint: t("modelFreeHint"),
          field: "ocrModel",
          value: deps.effectiveModel,
          placeholder: t("modelPlaceholder"),
          disabled: !deps.chosenProvider || deps.configWritesBusy,
          onChange: deps.onPickModel,
        })
      : createElement(SelectField, {
          label: "Model",
          ...(modelUrl === "" ? {} : { hint: modelUrl }),
          field: "ocrModel",
          value: deps.effectiveModel,
          options: modelOptions,
          disabled: !deps.chosenProvider || deps.configWritesBusy,
          onChange: deps.onPickModel,
        });
  const effortField = createElement(SelectField, {
    label: t("effortLabel"),
    ...splitHint(t("effortHint")),
    field: "effort",
    value: deps.effortValue,
    options: effortOptions,
    disabled: !deps.writable || deps.settingsBusy,
    onChange: (next: string): void => {
      deps.onField("effort", next);
    },
  });
  const languageField = createElement(SelectField, {
    label: t("languageLabel"),
    ...splitHint(t("languageHint")),
    field: "language",
    value: deps.languageValue,
    options: languageOptions,
    disabled: !deps.writable || deps.settingsBusy,
    onChange: (next: string): void => {
      deps.onField("language", next);
    },
  });
  return [
    providerField,
    modelField,
    effortField,
    languageField,
    buildActionField(deps),
    ...buildProviderInfo(deps, data),
  ];
}

/** Provider / Model 选择与应用区：三条降级各出一行提示（数据未就绪/读取失败/
 *  数据源不可用），只有 source.status === "ready" 才交给 buildReadyProviderSection 画表单。 */
export function buildProviderSection(deps: OcrCardDeps): ReactNode {
  const { t } = deps;
  let body: ReactNode;
  if (deps.fetchError !== null) {
    const reason = t("loadProvidersFailed", { error: deps.fetchError });
    body = createElement("p", { className: "dsu-error" }, reason);
  } else if (deps.data === null) {
    body = createElement("p", { className: "dsu-hint" }, t("loadingProviders"));
  } else if (deps.data.source.status === "ready") {
    body = buildReadyProviderSection(deps, deps.data);
  } else {
    // 不点名任何宿主文件：卡片并不知道（也不该知道）配置与凭据存在哪里，
    // 原因由宿主的 source.message 给（settings/credentials 服务缺席、命名空间未
    // 注册、读取抛错…），卡片只负责把原因显示出来（原因本身是 host 侧双语过的）。
    const sourceMessage = deps.data.source.message;
    const reason = sourceMessage === "" ? t("noReason") : sourceMessage;
    body = createElement("p", { className: "dsu-error" }, t("readProvidersFailed", { reason }));
  }
  // 计数徽章只在就绪态成立：读不到 providers 时这一节只有一段错误说明，徽章会撒谎。
  const modelCount =
    deps.data?.source.status === "ready" ? t("fieldCount", { count: "5" }) : undefined;
  const autoVerifyToggle =
    deps.data?.source.status === "ready"
      ? createElement(SectionToggle, {
          field: "autoVerify",
          label: t("autoVerifyLabel"),
          checked: deps.autoVerifyValue,
          disabled: !deps.writable || deps.settingsBusy,
          onChange: (next: boolean): void => {
            deps.onField("autoVerify", next);
          },
        })
      : undefined;
  return createElement(
    Section,
    {
      title: t("modelSection"),
      ...(modelCount === undefined ? {} : { count: modelCount }),
      ...(autoVerifyToggle === undefined ? {} : { toggle: autoVerifyToggle }),
    },
    body,
  );
}

interface SelectionResult {
  effectiveProvider: string;
  effectiveModel: string;
  chosenProvider: DshProvider | undefined;
  modelOptions: DshModel[];
}

/** provider 预选：显式选择 > 当前 OCR 配置（仍存在）> 第一个有 key 的 provider。 */
function resolveBackend(
  providerList: DshProvider[],
  current: ProvidersPayload["current"] | undefined,
  selProvider: string,
): {
  effectiveProvider: string;
  chosenProvider: DshProvider | undefined;
  currentModelValid: boolean;
} {
  const currentStillExists =
    current !== undefined && providerList.some((provider) => provider.name === current.provider);
  // `currentStillExists` 是 `current !== undefined && …` 的别名条件（TS 4.4+ 的
  // aliased narrowing）：它为真就已经含住 `current` 非空，重复判一次是永远成立条件。
  const effectiveProvider =
    selProvider ||
    (currentStillExists ? current.provider : "") ||
    (providerList.find((provider) => provider.hasKey)?.name ?? "");
  const chosenProvider = providerList.find((provider) => provider.name === effectiveProvider);
  // current.model 仅当确实存在于该 provider 的 models 列表时才沿用（防手写/过期
  // config 的 model 导致 apply 白白 400）。
  const currentModelValid =
    currentStillExists &&
    current.provider === chosenProvider?.name &&
    typeof current.model === "string" &&
    current.model.length > 0 &&
    // 走到这一分支时 `chosenProvider` 已被上面那条相等式收窄成非空（空的话 `?.name` 是
    // undefined、`current.provider` 是 string，等式不成立就短路了），`some()` 又恒回
    // boolean ⇒ 既不用 `?.` 也不用 `?? false`。
    chosenProvider.models.some((model) => model.id === current.model);
  return { effectiveProvider, chosenProvider, currentModelValid };
}

/** model 预选：selModel 优先，其次当前配置的有效 model，最后首个 model。 */
function resolveModel(
  chosenProvider: DshProvider | undefined,
  current: ProvidersPayload["current"] | undefined,
  currentModelValid: boolean,
  selModel: string,
): { effectiveModel: string; modelOptions: DshModel[] } {
  const effectiveModel =
    selModel ||
    (currentModelValid && current !== undefined
      ? current.model
      : (chosenProvider?.models[0]?.id ?? ""));
  return { effectiveModel, modelOptions: chosenProvider?.models ?? [] };
}

function resolveSelection(
  providerList: DshProvider[],
  current: ProvidersPayload["current"] | undefined,
  selProvider: string,
  selModel: string,
): SelectionResult {
  const backend = resolveBackend(providerList, current, selProvider);
  const model = resolveModel(backend.chosenProvider, current, backend.currentModelValid, selModel);
  return {
    effectiveProvider: backend.effectiveProvider,
    effectiveModel: model.effectiveModel,
    chosenProvider: backend.chosenProvider,
    modelOptions: model.modelOptions,
  };
}

/** 审查参数小节：评论条数、前台等待上限、配置文件路径 + 保存条。 */
export function buildSettingsSection(
  deps: OcrCardDeps,
  writable: boolean,
  setField: (field: string, value: unknown) => void,
): ReactNode {
  const { t } = deps;
  const maxCommentsRow = createElement(NumberField, {
    label: t("maxCommentsLabel"),
    ...splitHint(t("maxCommentsHint")),
    field: "maxComments",
    value: deps.maxCommentsValue,
    ...numberBoundsOf(COUNT_SCHEMA),
    step: 1,
    invalidHint: t("outOfRange"),
    disabled: !writable || deps.settingsBusy,
    resetToken: deps.resetToken,
    onInvalidChange: (invalid: boolean): void => {
      deps.reportInvalid("maxComments", invalid);
    },
    onChange: (next: number | undefined): void => {
      setField("maxComments", next);
    },
  });
  const timeoutRow = createElement(NumberField, {
    label: t("foregroundWaitLabel"),
    ...splitHint(t("foregroundWaitHint")),
    field: "foregroundWaitMinutes",
    value: deps.foregroundWaitMinutesValue,
    ...numberBoundsOf(COUNT_SCHEMA),
    step: 1,
    invalidHint: t("outOfRange"),
    disabled: !writable || deps.settingsBusy,
    resetToken: deps.resetToken,
    onInvalidChange: (invalid: boolean): void => {
      deps.reportInvalid("foregroundWaitMinutes", invalid);
    },
    onChange: (next: number | undefined): void => {
      setField("foregroundWaitMinutes", next);
    },
  });
  const configPathRow = createElement(TextField, {
    label: t("configPathLabel"),
    ...splitHint(t("configPathHint")),
    field: "ocrConfigPath",
    value: deps.ocrConfigPathValue,
    placeholder: "~/.opencodereview/config.json",
    monospace: true,
    wide: true,
    disabled: !writable || deps.settingsBusy,
    onChange: (next: string): void => {
      setField("ocrConfigPath", next.trim());
    },
  });
  const saveRow = createElement(SaveBar, {
    dirty: deps.dirty,
    blocked: deps.blocked,
    writable,
    busy: deps.settingsBusy,
    error: deps.saveError ?? (deps.blocked ? t("invalidFields") : null),
    saveLabel: t("save"),
    savingLabel: t("saving"),
    revertLabel: t("revert"),
    dirtyLabel: t("statusDirty"),
    cleanLabel: t("statusClean"),
    readOnlyLabel: t("statusReadOnly"),
    onSave: deps.onSave,
    onDiscard: deps.onDiscard,
  });
  const statusHintNode =
    deps.statusHint !== null && deps.statusHint !== ""
      ? createElement("p", { className: "dsu-hint" }, deps.statusHint)
      : null;
  return createElement(
    Section,
    { title: t("reviewSection"), count: t("fieldCount", { count: "3" }) },
    statusHintNode,
    createElement(FieldTwoCol, null, maxCommentsRow, timeoutRow),
    configPathRow,
    saveRow,
  );
}

/** MCP/ChatGPT 管理区的状态与回调（与设置卡分开：它们写的是 OCR 自己的 config）。 */
export interface AdminSectionProps {
  t: Translate;
  writable: boolean;
  available: boolean;
  mcpJson: string;
  /** 当前配置已经成功读到。为 false 时编辑器与保存都禁用：里面的 "{}" 不是真实配置。 */
  mcpReady: boolean;
  mcpBusy: boolean;
  mcpMsg: string | null;
  authOutput: string | null;
  authBusy: boolean;
  authMsg: string | null;
  authModel: string;
  authAccount: string;
  loginCommand: string;
  onMcpChange: (value: string) => void;
  onMcpSave: () => void;
  onAuthModelChange: (value: string) => void;
  onAuthAccountChange: (value: string) => void;
  onCheckAuth: () => void;
  onUseChatGpt: () => void;
}

/** 扫描深度小节：两枚 volatile（改完下一次 ocr_scan 就生效）+ 一段说明这两条
 *  只影响 ocr_scan 的缺省值、模型显式传值时以模型为准。
 *
 *  为什么要单独一节而不是塞进「审查参数」：那一节里的 effort/foregroundWaitMinutes 作用在
 *  ocr_review 上，混在一起读会让人以为 maxTokens 也管评审。 */
/** 导出仅供单测（保存期间的字段冻结断言要走这里的渲染产物）。 */
export function buildScanSection(
  deps: OcrCardDeps,
  writable: boolean,
  setField: (field: string, value: unknown) => void,
): ReactNode {
  const { t } = deps;
  const tokensRow = createElement(NumberField, {
    label: t("scanMaxTokensLabel"),
    ...splitHint(t("scanMaxTokensHint")),
    field: "scanMaxTokens",
    value: deps.scanMaxTokensValue,
    ...numberBoundsOf(COUNT_SCHEMA),
    step: 1,
    invalidHint: t("outOfRange"),
    disabled: !writable || deps.settingsBusy,
    resetToken: deps.resetToken,
    onInvalidChange: (invalid: boolean): void => {
      deps.reportInvalid("scanMaxTokens", invalid);
    },
    onChange: (next: number | undefined): void => {
      setField("scanMaxTokens", next);
    },
  });
  const concurrencyRow = createElement(NumberField, {
    label: t("scanConcurrencyLabel"),
    ...splitHint(t("scanConcurrencyHint")),
    field: "scanConcurrency",
    value: deps.scanConcurrencyValue,
    ...numberBoundsOf(COUNT_SCHEMA),
    step: 1,
    invalidHint: t("outOfRange"),
    disabled: !writable || deps.settingsBusy,
    resetToken: deps.resetToken,
    onInvalidChange: (invalid: boolean): void => {
      deps.reportInvalid("scanConcurrency", invalid);
    },
    onChange: (next: number | undefined): void => {
      setField("scanConcurrency", next);
    },
  });
  // 两枚缺省值按设计稿双列成对；计数徽章随字段增减维护。
  return createElement(
    Section,
    { title: t("scanSection"), count: t("fieldCount", { count: "2" }) },
    createElement(FieldTwoCol, null, tokensRow, concurrencyRow),
  );
}

/** configWritesBusy 独立于 props 传参：adminState 组装时它还没算出来（要等 adminState
 *  自己的 busy 位），塞进 AdminSectionProps 会形成循环依赖。 */
function buildMcpAdmin(props: AdminSectionProps, configWritesBusy: boolean): ReactNode {
  const { t } = props;
  const textarea = createElement("textarea", {
    "data-field": "mcpJson",
    value: props.mcpJson,
    disabled:
      !props.writable || props.mcpBusy || configWritesBusy || !props.available || !props.mcpReady,
    "aria-label": t("mcpTitle"),
    className: "dsu-input dsu-textarea dsu-mono ocr-adminTextarea",
    onChange: (event: { target: { value: string } }) => {
      props.onMcpChange(event.target.value);
    },
  });
  const button = createElement(
    "button",
    {
      type: "button",
      className: "dsu-btn",
      "data-field": "mcpSave",
      disabled:
        !props.writable || props.mcpBusy || configWritesBusy || !props.available || !props.mcpReady,
      onClick: props.onMcpSave,
    },
    props.mcpBusy ? t("mcpSaving") : t("mcpSave"),
  );
  const message =
    props.mcpMsg === null ? null : createElement("p", { className: "dsu-hint" }, props.mcpMsg);
  return createElement(
    Section,
    { title: t("mcpTitle"), hint: t("mcpHint") },
    props.available
      ? textarea
      : createElement("p", { className: "dsu-hint" }, t("adminUnavailable")),
    createElement("div", { className: ACTIONS_CLASS }, button),
    message,
  );
}

function buildAuthAdmin(props: AdminSectionProps, configWritesBusy: boolean): ReactNode {
  const { t } = props;
  const check = createElement(
    "button",
    {
      type: "button",
      className: "dsu-btn",
      "data-field": "authCheck",
      disabled: props.authBusy || configWritesBusy || !props.available,
      onClick: props.onCheckAuth,
    },
    props.authBusy ? t("chatGptChecking") : t("chatGptCheck"),
  );
  const account = createElement("input", {
    "data-field": "chatGptAccount",
    value: props.authAccount,
    disabled: props.authBusy || configWritesBusy || !props.available,
    "aria-label": t("chatGptAccountLabel"),
    className: "dsu-input",
    maxLength: AUTH_ACCOUNT_MAX_LENGTH,
    onChange: (event: { target: { value: string } }) => {
      props.onAuthAccountChange(event.target.value);
    },
  });
  const model = createElement("input", {
    "data-field": "chatGptModel",
    value: props.authModel,
    disabled: !props.writable || props.authBusy || configWritesBusy || !props.available,
    "aria-label": t("chatGptModelLabel"),
    className: "dsu-input",
    onChange: (event: { target: { value: string } }) => {
      props.onAuthModelChange(event.target.value);
    },
  });
  const use = createElement(
    "button",
    {
      type: "button",
      className: "dsu-btn",
      "data-field": "chatGptUse",
      disabled: !props.writable || props.authBusy || configWritesBusy || !props.available,
      onClick: props.onUseChatGpt,
    },
    props.authBusy ? t("chatGptUsing") : t("chatGptUse"),
  );
  const output = props.authOutput === null ? null : createElement(LogPanel, null, props.authOutput);
  const message =
    props.authMsg === null ? null : createElement("p", { className: "dsu-hint" }, props.authMsg);
  return createElement(
    Section,
    { title: t("chatGptTitle"), hint: t("chatGptHint") },
    createElement("div", { className: ACTIONS_CLASS }, check),
    createElement("p", { className: "dsu-hint" }, t("chatGptAccountLabel")),
    account,
    createElement("p", { className: "dsu-hint" }, t("chatGptAccountHint")),
    createElement("p", { className: "dsu-hint" }, `${t("chatGptLoginHint")} ${props.loginCommand}`),
    output,
    createElement("p", { className: "dsu-hint" }, t("chatGptModelLabel")),
    model,
    createElement("div", { className: ACTIONS_CLASS }, use),
    message,
  );
}

/** MCP 配置 + ChatGPT 登录态/切换：都写 OCR 自己的配置，放在设置卡下方。 */
export function buildAdminSection(props: AdminSectionProps, configWritesBusy: boolean): ReactNode {
  return createElement(
    "div",
    null,
    buildMcpAdmin(props, configWritesBusy),
    buildAuthAdmin(props, configWritesBusy),
  );
}

/** providers 读取结果的两个返回位置（打包成一个对象，以受 max-params 约束）。 */
interface ProvidersSinks {
  setData: (payload: ProvidersPayload | null) => void;
  setFetchError: (message: string | null) => void;
}

/**
 * 读设置页载荷（卡片唯一的数据入口）：失败只落 fetchError 文本，不抛穿渲染。
 * 拒绝回执（`ok:false`）里的 error 就是「为什么读不到」的可读原因；只报一句
 * 「读取失败」等于把最有用的半句丢掉。
 */
async function refreshProviders(
  reader: OcrReader | undefined,
  t: Translate,
  sinks: ProvidersSinks,
): Promise<ProvidersPayload | null> {
  sinks.setFetchError(null);
  try {
    if (reader === undefined) {
      throw new Error(t("remoteUnavailable"));
    }
    const json = await reader.providers();
    if (fieldOf(json, "ok") === false) {
      const detail = asText(fieldOf(json, "error"));
      throw new Error(detail === "" ? t("remoteUnavailable") : detail);
    }
    const payload = providersPayloadOf(json);
    sinks.setData(payload);
    return payload;
  } catch (error) {
    sinks.setFetchError(String(error instanceof Error ? error.message : error));
    return null;
  }
}

/** 卡片动作的线上方法名（与 src/remote.ts 的 descriptor.method 同源）。 */
export type RemoteAction = "select" | "migrate" | "test" | "probe";

/** 动作回执的最小类型：既有动作函数只读 `json()`，不必把整个 Response 门面造齐。 */
export interface JsonReply {
  json: () => Promise<unknown>;
}

/** 写动作的统一出口（读取器缺席时抛一句可显示的话）。 */
export type CardPost = (action: RemoteAction, body?: OcrSelectRequest) => Promise<JsonReply>;

/** 把读取器接成动作函数认的那个 `post` 形状：拒绝回执原样交回，传输失败才抛。 */
export function readerPost(reader: OcrReader | undefined, t: Translate): CardPost {
  return async (action, body) => {
    if (reader === undefined) {
      throw new Error(t("remoteUnavailable"));
    }
    switch (action) {
      case "select": {
        const provider = asText(fieldOf(body, "provider"));
        const model = asText(fieldOf(body, "model"));
        const reply = await reader.select(provider, model);
        return { json: () => Promise.resolve(reply) };
      }
      case "migrate": {
        const reply = await reader.migrate();
        return { json: () => Promise.resolve(reply) };
      }
      case "test": {
        const reply = await reader.test();
        return { json: () => Promise.resolve(reply) };
      }
      case "probe": {
        const reply = await reader.probe();
        return { json: () => Promise.resolve(reply) };
      }
      default: {
        // 封闭联合之外的运行期值只可能来自宿主 wire 漂移；不静默当成 probe。
        const unreachable: never = action;
        throw new Error(`unknown remote action: ${String(unreachable)}`);
      }
    }
  };
}

/** 三个 provider 动作（apply / test / migrate）共用的传输口与落态口。 */
interface CardActionDeps {
  t: Translate;
  post: CardPost;
  refresh: () => Promise<ProvidersPayload | null>;
  setBusy: (busy: CardActionKind | null) => void;
  setActionMsg: (message: { ok: boolean; text: string } | null) => void;
}

/** 卡片上四条动作的标识。同一时刻只允许一条在飞（动作回执只有一份），
 *  所以它是一个「谁在飞」的旗标而不是布尔——按钮按「有没有动作在飞」禁用，但只有**自己**
 *  那条在飞时才改自己的文案，否则按下「检测版本」会让「应用」按钮读成「应用中…」。 */
export type CardActionKind = "apply" | "test" | "migrate" | "probe";

/** apply 动作多要两位：本次渲染选中的 provider/model。 */
export interface ApplySelectionDeps extends CardActionDeps {
  effectiveProvider: string;
  effectiveModel: string;
}

/** POST select：把选中的 provider/model 写进 OCR 配置，回执里按 autoVerify 决定是否带 llm test。
 *  导出与 `runProbe` 同因：卡片上的动作以纯函数形态可测（回执着色与文案都在这里定）。 */
export async function runApplySelection(deps: ApplySelectionDeps): Promise<void> {
  const { t, effectiveProvider, effectiveModel } = deps;
  if (!effectiveProvider || !effectiveModel) {
    deps.setActionMsg({ ok: false, text: t("pickProviderModel") });
    return;
  }
  deps.setBusy("apply");
  deps.setActionMsg(null);
  try {
    const res = await deps.post("select", { provider: effectiveProvider, model: effectiveModel });
    const selJson: unknown = await res.json();
    const ok = fieldOf(selJson, "ok") === true;
    if (ok) {
      let testText: string;
      // 带 llmTest 但结论为 false 时，回执要按失败着色：文案里已经写明「未通过验证」，
      // 再用成功样式渲染，等于让用户把「写进配置」与「连接可用」读成同一件事。
      // 不带 llmTest（autoVerify 关闭）时没有验证结论，仍按成功渲染并注明「未验证」。
      let verified = true;
      const llmTestRaw = fieldOf(selJson, "llmTest");
      if (isRecord(llmTestRaw)) {
        const testOutput = asText(fieldOf(llmTestRaw, "output")).slice(0, 400);
        verified = fieldOf(llmTestRaw, "ok") === true;
        testText = verified ? t("llmTestPassed") : `${t("llmTestFailed")}${testOutput}`;
      } else {
        testText = t("notVerified");
      }
      const appliedText = t("applied", {
        provider: effectiveProvider,
        model: effectiveModel,
        test: testText,
      });
      deps.setActionMsg({ ok: verified, text: appliedText });
      void deps.refresh();
    } else {
      const failure = asText(fieldOf(selJson, "error"));
      deps.setActionMsg({ ok: false, text: failure === "" ? t("applyFailed") : failure });
    }
  } catch (error: unknown) {
    const failedText = `${t("requestFailed")}${errorSummary(error)}`;
    // gates-allow: 失败已写进卡片动作区，原文不另抛；finally 负责清 busy
    deps.setActionMsg({ ok: false, text: failedText });
  } finally {
    deps.setBusy(null);
  }
}

/** POST migrate：明文 api_key 一键迁到 api_key_cmd，回执把迁移/跳过两个名单拼成一行。 */
async function runMigrateKeys(deps: CardActionDeps): Promise<void> {
  const { t } = deps;
  deps.setBusy("migrate");
  deps.setActionMsg(null);
  try {
    const res = await deps.post("migrate");
    const json: unknown = await res.json();
    const migratedVal = fieldOf(json, "migrated");
    const skippedVal = fieldOf(json, "skippedUnknown");
    const migrated = Array.isArray(migratedVal)
      ? migratedVal.filter((item): item is string => typeof item === "string")
      : [];
    const skipped = Array.isArray(skippedVal)
      ? skippedVal.filter((item): item is string => typeof item === "string")
      : [];
    const ok = fieldOf(json, "ok") === true;
    const migratedText =
      migrated.length > 0 ? t("migratedPrefix") + migrated.join(", ") : t("noPlainKey");
    const skippedText = skipped.length > 0 ? t("skippedPrefix") + skipped.join(", ") : "";
    const head = ok ? migratedText + skippedText : t("migrateFailed");
    deps.setActionMsg({ ok, text: head });
    void deps.refresh();
  } catch (error: unknown) {
    const failedText = `${t("requestFailed")}${errorSummary(error)}`;
    // gates-allow: 失败已写进卡片动作区，原文不另抛；finally 负责清 busy
    deps.setActionMsg({ ok: false, text: failedText });
  } finally {
    deps.setBusy(null);
  }
}

/** POST test：手动触发 ocr llm test，输出原样回显在动作条上。 */
async function runTestConnection(deps: CardActionDeps): Promise<void> {
  const { t } = deps;
  deps.setBusy("test");
  deps.setActionMsg(null);
  try {
    const res = await deps.post("test");
    const json: unknown = await res.json();
    const ok = fieldOf(json, "ok") === true;
    const testOutput = asText(fieldOf(json, "output"));
    deps.setActionMsg({
      ok,
      text: (ok ? t("llmTestPassed") : t("llmTestFailed")) + testOutput,
    });
  } catch (error: unknown) {
    const failedText = `${t("requestFailed")}${errorSummary(error)}`;
    // gates-allow: 失败已写进卡片动作区，原文不另抛；finally 负责清 busy
    deps.setActionMsg({ ok: false, text: failedText });
  } finally {
    deps.setBusy(null);
  }
}

/** 探测动作写状态的地方：只写自己的那一行，不占 provider 的动作条（两处同时有回执时要分得开）。
 *  导出是为了让「回执文本 = 版本行 + 原样附上的 output」这条用户看得见的契约能被钉住下来。 */
export interface ProbeActionDeps {
  t: Translate;
  post: CardPost;
  refresh: () => Promise<ProvidersPayload | null>;
  setBusy: (busy: CardActionKind | null) => void;
  setProbeMsg: (message: { ok: boolean; text: string } | null) => void;
}

/**
 * POST probe：跑一次 `ocr version`。
 *
 * 回执里的 `output` 原样附上，不从中抽「有新版本」那句——那是上游的措辞，抽一次就多
 * 一处会跟着变化的判断；那段文本本来就显示在页面上供人选中复制（含上游给的 `npm i -g …`）。
 */
export async function runProbe(deps: ProbeActionDeps): Promise<void> {
  const { t } = deps;
  deps.setBusy("probe");
  deps.setProbeMsg(null);
  try {
    const res = await deps.post("probe");
    const json: unknown = await res.json();
    const ok = fieldOf(json, "ok") === true;
    const head = ok
      ? t("probeVersion", { version: asText(fieldOf(json, "version")) })
      : t("probeReason", { reason: asText(fieldOf(json, "reason")) });
    const output = asText(fieldOf(json, "output"));
    // `changeText` 是宿主按「实测版本 ≠ 核对版本」或「压根没装」才给的那句换版命令；
    // 一致时它是空串，这里就不许多嘴。
    const change = asText(fieldOf(json, "changeText"));
    const lines = [head, change, output].filter((line) => line !== "");
    deps.setProbeMsg({ ok, text: lines.join("\n") });
    // 走完一次来回就重读载荷：状态那一行是页面装载时读的，而探测吃的是**此刻**的文件系统。
    // 用户在页面开着的时候装上（或拆掉）CLI，就会出现「ocr 版本：1.2.3」与「未找到 ocr」
    // 同屏自相矛盾——两处必须落到同一时刻的事实上。
    void deps.refresh();
  } catch (error: unknown) {
    // gates-allow: 失败已写进探测结果区，原文不另抛；finally 负责清 busy
    deps.setProbeMsg({ ok: false, text: `${t("requestFailed")}${errorSummary(error)}` });
  } finally {
    deps.setBusy(null);
  }
}

/** 保存草稿所需的写入通道与落态口（touched → set/unset 的差集在函数内自算）。 */
export interface SaveDraftDeps {
  t: Translate;
  value: Record<string, unknown>;
  touched: Record<string, unknown>;
  /** 有字段越界：越界草稿没进 touched，这次提交会把它静默丢掉 —— 直接不提交。 */
  blocked: boolean;
  setTouched: (
    next: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>),
  ) => void;
  setSettingsBusy: (busy: boolean) => void;
  setSaveError: (message: string | null) => void;
  set: (field: string, value: unknown) => boolean | Promise<boolean>;
  /** 全部差异字段落盘成功后触发一次：调用方借此重读受本次保存影响的远端读取面
   *  （providers 载荷与 MCP 编辑器读的都是 ocrConfigPath 指向的那份文件）。 */
  onSaved?: () => void;
}

/** 保存窗口内的新编辑要保住：本轮提交过的键且值未再变 → 摘除（已落盘，显示回落快照）；
 *  其余键原样保留。按全等比较即可——touched 草稿是原地存放的值，保存窗口内的再编辑
 *  产生新引用或新原始值，与提交值必然不等。 */
function keepNewerEdits(
  prev: Record<string, unknown>,
  submitted: Record<string, unknown>,
): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [field, draft] of Object.entries(prev)) {
    if (!Object.hasOwn(submitted, field) || submitted[field] !== draft) {
      kept[field] = draft;
    }
  }
  return kept;
}

/** 只写差异字段：touched 值为 undefined → 写 null（= 清回 schema 默认）。
 *  受理结果必须传回来：`set` 返回 `false` 表示宿主拒收或跳过了这次写入（值没写到磁盘），
 *  这时不能清 touched、也不能报成功——否则用户看到「已保存」而配置原封未动。
 *  传输失败仍以 rejection 表达。 */
export async function saveSettingsDraft(deps: SaveDraftDeps): Promise<void> {
  const { t, value, touched } = deps;
  const keys = diffTouched(touched, value);
  if (keys.length === 0 || deps.blocked) {
    return;
  }
  deps.setSettingsBusy(true);
  deps.setSaveError(null);
  // 本轮提交值的快照：成功/被拒两条路都只摘除「已落盘且窗口内没再改」的键，
  // 保存窗口内的新编辑保住，不跟着整块清空静默丢失。
  const submitted: Record<string, unknown> = {};
  for (const field of keys) {
    submitted[field] = touched[field];
  }
  const ops = keys.map(
    async (
      field: string,
    ): Promise<{ field: string; ok: boolean } | { field: string; failure: unknown }> => {
      const draft = touched[field];
      try {
        return { field, ok: await deps.set(field, draft === undefined ? null : draft) };
      } catch (error) {
        return { field, failure: error };
      }
    },
  );
  // 所有字段都写到落点再统一判：任一失败不提前释放 busy，用户不会对已完成字段重复写入；
  // 失败字段留在 touched 上，重试只重写真正没写进去的那些。
  const settled = await Promise.all(ops);
  deps.setSettingsBusy(false);
  const refused: string[] = [];
  const failures: unknown[] = [];
  for (const outcome of settled) {
    if ("failure" in outcome) {
      failures.push(outcome.failure);
      refused.push(outcome.field);
    } else if (!outcome.ok) {
      refused.push(outcome.field);
    }
  }
  if (refused.length > 0) {
    const kept: Record<string, unknown> = {};
    for (const field of refused) {
      kept[field] = touched[field];
    }
    deps.setTouched((prev) => ({ ...keepNewerEdits(prev, submitted), ...kept }));
    const reason = failures.length > 0 ? `（${errorSummary(failures[0])}）` : "";
    deps.setSaveError(`${t("saveRefused", { fields: refused.join(", ") })}${reason}`);
    return;
  }
  deps.setTouched((prev) => keepNewerEdits(prev, submitted));
  deps.onSaved?.();
}

/** 设置行的渲染值（touched 优先、快照兜底，再按各行自己的类型统一处理）。 */
interface DraftFields {
  effortValue: OcrEffort;
  languageValue: OcrLanguage;
  autoVerifyValue: boolean;
  maxCommentsValue: number;
  foregroundWaitMinutesValue: number;
  ocrConfigPathValue: string;
  scanMaxTokensValue: number;
  scanConcurrencyValue: number;
}

function draftFieldsOf(
  touched: Record<string, unknown>,
  value: Record<string, unknown>,
): DraftFields {
  const eff = (field: string, def: unknown): unknown =>
    Object.hasOwn(touched, field) ? touched[field] : (value[field] ?? def);
  return {
    effortValue: textOf(eff("effort", "auto"), EFFORT_SCHEMA, "auto"),
    languageValue: textOf(eff("language", "中文"), LANGUAGE_SCHEMA, "中文"),
    autoVerifyValue: booleanOf(eff("autoVerify", true), true),
    maxCommentsValue: numOf(eff("maxComments", 12), 12, COUNT_SCHEMA),
    // 旧设置名 timeoutMinutes 只在 0.1.22 及更早的 profile 里存在；新字段未出现时
    // 用它兜底显示，改这一项并保存后写的是新字段。新字段即使显式 0 也优先（0 = 宿主上限）。
    foregroundWaitMinutesValue: numOf(
      eff("foregroundWaitMinutes", value["timeoutMinutes"] ?? 0),
      0,
      COUNT_SCHEMA,
    ),
    ocrConfigPathValue: asText(eff("ocrConfigPath", "")),
    // 0 = 「不传该 flag、用 OCR 模板默认」，是合法初值而不是「未设置」。
    scanMaxTokensValue: numOf(eff("scanMaxTokens", 0), 0, COUNT_SCHEMA),
    scanConcurrencyValue: numOf(eff("scanConcurrency", 0), 0, COUNT_SCHEMA),
  };
}

/** 两条「这一会儿卡片能不能用 / key 从哪来」的提示（设置快照与 provider 数据各自缺席时不同）。 */
interface CardHints {
  keyHint: string;
  statusHint: string | null;
}

function cardHints(
  t: Translate,
  ready: boolean,
  status: CardSnapshot["status"],
  data: ProvidersPayload | null,
): CardHints {
  let statusHint: string | null;
  if (ready) {
    statusHint = null;
  } else {
    statusHint = status === "loading" ? t("settingsLoading") : null;
  }
  let keyHint: string;
  if (data) {
    keyHint = data.getCredReady ? t("keyDynamicHint") : t("keyScriptMissing");
  } else {
    keyHint = "";
  }
  return { keyHint, statusHint };
}

/** Provider 区 = provider/model 表单 + 最近一次动作的回执条。 */
function buildProviderPanel(deps: OcrCardDeps): ReactNode[] {
  const { actionMsg } = deps;
  const providerSection = buildProviderSection(deps);
  const actionMsgNode = actionMsg
    ? createElement(Callout, { tone: actionMsg.ok ? "ok" : "err" }, actionMsg.text)
    : null;
  return [providerSection, actionMsgNode];
}

/** 管理区组装态 = AdminSectionProps 的注入位 + reloadMcp（设置保存后父层触发重读）。 */
type AdminState = Omit<AdminSectionProps, "t" | "writable"> & { reloadMcp: () => void };

/** ChatGPT 切换的写盘体（导出仅供单测）：写成功才触发 onSaved（父层借它重读 providers）。
 *  拒绝回执（带 status）与传输失败都只进消息，不触发重读。 */
export async function runChatGptSwitch(unit: {
  reader: OcrReader;
  t: Translate;
  model: string;
  setBusy: (busy: boolean) => void;
  setMsg: (message: string | null) => void;
  onSaved: () => void;
}): Promise<void> {
  unit.setBusy(true);
  unit.setMsg(null);
  try {
    const reply = await unit.reader.chatGpt(unit.model);
    if ("status" in reply) {
      unit.setMsg(reply.error);
      return;
    }
    unit.setMsg(unit.t("chatGptSaved"));
    // 写盘成功即重读 providers：当前配置行与 provider/model 预选都来自这份载荷。
    unit.onSaved();
  } catch (error) {
    // gates-allow: 失败已显示在单元消息里；finally 负责清 busy
    unit.setMsg(String(error));
  } finally {
    unit.setBusy(false);
  }
}

/** MCP 保存的落盘体（导出仅供单测）：没读成功不许写——编辑器里只有初始 "{}"，保存会把
 *  真实配置整个覆盖掉。写成功后回读盘上现值：host 写盘前会归一化（键序/缩进/字段清洗），
 *  编辑器保持用户原文会与盘上内容漂移到重挂载为止；保存窗口内的用户编辑由调用方的
 *  dirty 守卫挡住回读覆盖。 */
export async function runMcpSave(unit: {
  reader: OcrReader;
  t: Translate;
  json: string;
  revision: string | undefined;
  loaded: boolean;
  setBusy: (busy: boolean) => void;
  setMsg: (message: string | null) => void;
  clearDirty: () => void;
  setRevision: (revision: string) => void;
  reload: () => void;
}): Promise<void> {
  if (!unit.loaded) {
    unit.setMsg(unit.t("mcpNotLoaded"));
    return;
  }
  unit.setBusy(true);
  unit.setMsg(null);
  try {
    const reply = await unit.reader.saveMcp(unit.json, unit.revision);
    if ("status" in reply) {
      unit.setMsg(reply.error);
      return;
    }
    unit.clearDirty();
    unit.setRevision(reply.revision);
    // 保存成功但 host 给了非阻断警告（如 header 的 $VAR 当前为空）：一起显示，
    // 不要把“保存成功”当成“连接一定成功”。
    const warnings = reply.warnings ?? [];
    unit.setMsg([unit.t("mcpSaved"), ...warnings].join("\n"));
    unit.reload();
  } catch (error) {
    // gates-allow: 失败已显示在单元消息里；finally 负责清 busy
    unit.setMsg(String(error));
  } finally {
    unit.setBusy(false);
  }
}

/** MCP 配置编辑器的状态与动作：读、写，以及「没读成功就不许写」这条限制。
 *  reloadMcp 供父层在设置保存后重读（ocrConfigPath 改了，MCP 编辑器要跟着换文件）。 */
function useMcpPanel(
  reader: OcrReader | undefined,
  t: Translate,
): Pick<
  AdminSectionProps,
  "mcpJson" | "mcpReady" | "mcpBusy" | "mcpMsg" | "onMcpChange" | "onMcpSave"
> & { reloadMcp: () => void } {
  const [mcpJson, setMcpJson] = useState("{}");
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpMsg, setMcpMsg] = useState<string | null>(null);
  const [mcpReady, setMcpReady] = useState(false);
  // 用户改过就不让重读覆盖；用 ref 而不是 state，避免 loadMcp 的身份随每次键入变化、
  // 把 effect 变成「每敲一个字就重读一次配置」。
  const mcpDirtyRef = useRef(false);
  // 读侧交回的基线摘要：保存时原样发回，宿主据此发现「读-改-写」之间有别人插队。
  // 只在成功保存/成功读取时刷新，冲突后仍保留旧值——下一次重读会拿到新基线。
  const mcpRevisionRef = useRef<string | undefined>(undefined);

  const loadMcp = useCallback(async (): Promise<void> => {
    if (reader === undefined) {
      setMcpMsg(t("adminUnavailable"));
      return;
    }
    try {
      const reply = await reader.mcp();
      if ("status" in reply) {
        setMcpMsg(reply.error);
        setMcpReady(false);
      } else {
        // 读成功但用户已经在编辑器里改过：保留用户文本，不拿磁盘内容覆盖草稿。
        if (!mcpDirtyRef.current) {
          setMcpJson(reply.json);
        }
        // 基线随本次读取更新：即便草稿被保留，下次保存也应当对着「现在盘上的那一版」比较，
        // 由宿主在基线不一致时拒绝，而不是拿旧摘要让每次保存都判冲突。
        mcpRevisionRef.current = reply.revision;
        setMcpReady(true);
      }
    } catch (error) {
      // gates-allow: 读取失败已显示在编辑器消息里并保持只读，不另抛
      setMcpMsg(`${t("mcpLoadFailed")}${String(error)}`);
      setMcpReady(false);
    }
  }, [reader, t]);
  useEffect(() => {
    void loadMcp();
  }, [loadMcp]);

  async function saveMcp(): Promise<void> {
    if (reader === undefined) {
      setMcpMsg(t("adminUnavailable"));
      return;
    }
    await runMcpSave({
      reader,
      t,
      json: mcpJson,
      revision: mcpRevisionRef.current,
      loaded: mcpReady,
      setBusy: setMcpBusy,
      setMsg: setMcpMsg,
      clearDirty: () => {
        mcpDirtyRef.current = false;
      },
      setRevision: (revision) => {
        mcpRevisionRef.current = revision;
      },
      reload: () => {
        void loadMcp();
      },
    });
  }

  return {
    mcpJson,
    mcpReady,
    mcpBusy,
    mcpMsg,
    reloadMcp: (): void => {
      void loadMcp();
    },
    onMcpChange: (value: string) => {
      mcpDirtyRef.current = true;
      setMcpJson(value);
    },
    onMcpSave: () => {
      void saveMcp();
    },
  };
}

/** 设置草稿那一段的全部状态与落态口（`OcrCard` 只负责把它们摆进 deps）。
 *  `setTouched` 是 React 的 setState：对象整体替换与函数式更新两种形态都收——
 *  保存往返期间的新编辑不覆盖，靠的就是函数式那一支。 */
interface SettingsDrafts {
  touched: Record<string, unknown>;
  setTouched: (
    next: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>),
  ) => void;
  settingsBusy: boolean;
  setSettingsBusy: (busy: boolean) => void;
  saveError: string | null;
  setSaveError: (message: string | null) => void;
  /** 有未保存的改动（含越界字段：越界那格同样「还没写出去」）。 */
  dirty: boolean;
  /** 有字段越界：越界草稿不进 touched，这次提交会把它静默丢掉，所以整张卡不给保存。 */
  blocked: boolean;
  /** 保存/撤销后自增一次，把数字框里的越界草稿清回已提交值。 */
  resetToken: number;
  /** 数字框把「本字段现在越界」上报进来。 */
  reportInvalid: (field: string, invalid: boolean) => void;
  setField: (field: string, draft: unknown) => void;
  discard: () => void;
}

/**
 * 设置行（effort/language/autoVerify/configPath + maxComments/foregroundWaitMinutes 两个数字行
 * + scan 深度两个数字行）的草稿状态。
 *
 * 越界那两位（`onInvalidChange` / `resetToken`）与 `NumberField` 配套：它对越界草稿**不调
 * `onChange`**，越界值因此根本不进 `touched` —— 只看「草稿 vs 已提交值」的门禁会以为什么都
 * 没改，用户点保存时其余字段写出去、越界那格静默丢掉。抽成 hook 是为了让 `OcrCard` 的
 * 行数留在这个仓的函数长度上限内（判据与 lesson-loop 的同名两处一致）。
 */
function useSettingsDrafts(value: Record<string, unknown>): SettingsDrafts {
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // 越界集与重置信号由 shared 的 `useCardDraft()` 提供（七个仓共用同一套判定）。
  const { touched, setTouched, invalid, dirtyKeys, setField, discard } = useCardDraft(value, {
    onDiscard: () => {
      setSaveError(null);
    },
  });
  const { blocked, resetToken, reportInvalid } = invalid;
  const dirty = dirtyKeys.length > 0;
  return {
    touched,
    setTouched,
    settingsBusy,
    setSettingsBusy,
    saveError,
    setSaveError,
    dirty,
    blocked,
    resetToken,
    reportInvalid,
    setField,
    discard,
  };
}

/** 管理区的状态与动作（MCP 配置 + ChatGPT 登录态/切换）；OcrCard 只负责摆位置。
 *  refresh：providers 载荷的重读口——写盘动作成功后必须重读，否则「当前配置」行与
 *  provider/model 预选继续显示旧值。 */
function useAdminPanel(
  reader: OcrReader | undefined,
  t: Translate,
  refresh: () => Promise<ProvidersPayload | null>,
): AdminState {
  const mcp = useMcpPanel(reader, t);
  const [authOutput, setAuthOutput] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const [authModel, setAuthModel] = useState("");
  const [authAccount, setAuthAccount] = useState("");
  const [loginCommand, setLoginCommand] = useState("ocr auth login --provider chatgpt");

  async function checkAuth(): Promise<void> {
    if (reader === undefined) {
      setAuthMsg(t("adminUnavailable"));
      return;
    }
    setAuthBusy(true);
    setAuthMsg(null);
    try {
      const normalizedAccount = normalizeAuthAccount(authAccount);
      if (!normalizedAccount.ok) {
        setAuthMsg(
          t("chatGptAccountInvalid", {
            max: String(AUTH_ACCOUNT_MAX_LENGTH),
          }),
        );
        return;
      }
      const { account } = normalizedAccount;
      const reply = await reader.auth(account ? { account } : {});
      if ("status" in reply) {
        setAuthMsg(reply.error);
      } else {
        setAuthOutput(reply.output);
        setLoginCommand(reply.loginCommand);
        setAuthMsg(reply.ok ? null : t("requestFailed"));
      }
    } catch (error) {
      // gates-allow: 认证失败已显示在卡片消息里；finally 负责清 busy
      setAuthMsg(String(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function applyChatGpt(): Promise<void> {
    if (reader === undefined) {
      setAuthMsg(t("adminUnavailable"));
      return;
    }
    await runChatGptSwitch({
      reader,
      t,
      model: authModel,
      setBusy: setAuthBusy,
      setMsg: setAuthMsg,
      onSaved: () => {
        void refresh();
      },
    });
  }
  return {
    available: reader !== undefined,
    ...mcp,
    authOutput,
    authBusy,
    authMsg,
    authModel,
    authAccount,
    loginCommand,
    onAuthModelChange: setAuthModel,
    onAuthAccountChange: setAuthAccount,
    onCheckAuth: () => {
      void checkAuth();
    },
    onUseChatGpt: () => {
      void applyChatGpt();
    },
  };
}

/** providers 载荷的读取面（走官方 Remote 的读取接口，没有 key 的明文）：
 *  data/fetchError 状态、并发序号与挂载时的首次拉取。并发刷新只认最后一次——
 *  初始 refresh 与 apply/migrate/chatGpt 之后的 refresh 可能并行，早发的旧载荷
 *  晚到时会覆盖新数据。 */
function useProvidersPayload(
  reader: OcrReader | undefined,
  t: Translate,
): {
  data: ProvidersPayload | null;
  fetchError: string | null;
  refresh: () => Promise<ProvidersPayload | null>;
} {
  const [data, setData] = useState<ProvidersPayload | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const refreshSeq = useRef(0);
  const refresh = useCallback(async (): Promise<ProvidersPayload | null> => {
    refreshSeq.current += 1;
    const seq = refreshSeq.current;
    return refreshProviders(reader, t, {
      setData: (payload) => {
        if (seq === refreshSeq.current) {
          setData(payload);
        }
      },
      setFetchError: (message) => {
        if (seq === refreshSeq.current) {
          setFetchError(message);
        }
      },
    });
  }, [reader, t]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { data, fetchError, refresh };
}

function OcrCard(props: CardSlotProps): ReactNode {
  const { t } = props;
  const snap = props.useCard((state) => state);
  const { value } = snap;
  const ready = snap.status === "ready";
  const writable = snap.writable && ready;
  const { data, fetchError, refresh } = useProvidersPayload(props.reader, t);
  const [busy, setBusy] = useState<CardActionKind | null>(null);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [probeMsg, setProbeMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 管理区在 refresh 之后挂：useAdminPanel 的写盘动作成功时要触发 refresh。
  const adminState = useAdminPanel(props.reader, t, refresh);

  const post = readerPost(props.reader, t);

  // 本地选择态（未持久化到 settings；apply 时才写 OCR config）。
  const [selProvider, setSelProvider] = useState("");
  const [selModel, setSelModel] = useState("");

  const selection = resolveSelection(data?.providers ?? [], data?.current, selProvider, selModel);
  const { effectiveProvider, effectiveModel, chosenProvider, modelOptions } = selection;
  const providerList = data?.providers ?? [];

  function pickProvider(name: string): void {
    setSelProvider(name);
    const picked = providerList.find((entry) => entry.name === name);
    const first = picked?.models[0]?.id ?? "";
    setSelModel(first);
  }

  const actions: ApplySelectionDeps = {
    t,
    post,
    refresh,
    setBusy,
    setActionMsg,
    effectiveProvider,
    effectiveModel,
  };

  const drafts = useSettingsDrafts(value);
  const { touched, settingsBusy, saveError, dirty, blocked, resetToken, reportInvalid } = drafts;
  const { setField, discard } = drafts;

  // 同一份 OCR config 的写入口（apply/test/migrate、ChatGPT 切换、MCP 保存）任一在飞，
  // 其余入口一起锁：不锁不会损坏数据（宿主文件锁挡得住），但「两笔都成功、盘上只体现
  // 后写者」会让回执与用户意图对不上。设置保存写的是 settings 命名空间，不参与本旗标。
  const configWritesBusy = busy !== null || adminState.authBusy || adminState.mcpBusy;

  const deps: OcrCardDeps = {
    t,
    data,
    fetchError,
    busy,
    configWritesBusy,
    actionMsg,
    ready,
    writable,
    effectiveProvider,
    effectiveModel,
    chosenProvider,
    modelOptions,
    ...cardHints(t, ready, snap.status, data),
    binary: data?.ocrBinary ?? null,
    probeMsg,
    ...draftFieldsOf(touched, value),
    dirty: dirty || blocked,
    blocked,
    resetToken,
    reportInvalid,
    settingsBusy,
    saveError,
    onPickProvider: pickProvider,
    onPickModel: setSelModel,
    onApply: () => {
      void runApplySelection(actions);
    },
    onTest: () => {
      void runTestConnection(actions);
    },
    onMigrate: () => {
      void runMigrateKeys(actions);
    },
    onProbe: () => {
      void runProbe({ t, post, refresh, setBusy, setProbeMsg });
    },
    onField: setField,
    // 草稿那一整套落态口直接摊进去：`saveSettingsDraft` 只取它声明的几位，多给的键不参与。
    // onSaved：全部字段落盘后重读受影响的远端面（providers 与 MCP 都吃 ocrConfigPath 那份文件）。
    onSave: () => {
      void saveSettingsDraft({
        t,
        value,
        ...drafts,
        set: props.set,
        onSaved: () => {
          void refresh();
          adminState.reloadMcp();
        },
      });
    },
    onDiscard: discard,
  };
  const providerPanel = buildProviderPanel(deps);
  const cliStatus = buildCliStatusRow(deps);
  const settingsSection = buildSettingsSection(deps, writable, setField);
  const scanSection = buildScanSection(deps, writable, setField);
  const adminSection = buildAdminSection({ ...adminState, t, writable }, configWritesBusy);
  return createElement(
    CardForm,
    null,
    cliStatus,
    providerPanel,
    settingsSection,
    scanSection,
    adminSection,
  );
}

export interface CardSlotProps {
  /** 取文案（官方 ctx.locale.bind 的结果，见 apply）。 */
  t: Translate;
  useCard: <TResult>(selector: (snap: CardSnapshot) => TResult) => TResult;
  set: (field: string, value: unknown) => boolean | Promise<boolean>;
  /** 宿主的读取接口（官方 Remote 的消费侧，见 src/remote.ts）；不在 = 当前部署没有远程接口。 */
  reader?: OcrReader;
}

/**
 * 设置页导航图标（`settings.section.icon`）。
 *
 * 图形是 **open-code-review 官方标记**（`src/ocr-icon.ts` 里内联的那份 SVG）：用户要求三个仓
 * 都用官方图形。这枚图标是「绿底 + 黑色眼睛」，**自带对比度**，深色与浅色主题下都看得清，
 * 所以直接当背景图铺上即可 —— 不需要按主题换色，也就没有拆遮罩的必要。
 *
 * 与另外两仓的差别值得记一笔：rtk 与 scrapling 的官方标记是单色线稿/剪影，直接放进去会在
 * 某一种主题下看不见，那两仓因此走「alpha 遮罩 + currentColor」；这里不需要。
 *
 * @param props - `size` 是导航行要的方形边长，`active` 表示该分区当前被选中。
 * @returns 一个铺了官方标记的方块。
 */
function OcrSectionIcon(props: { readonly size: number; readonly active: boolean }): ReactNode {
  return createElement("span", {
    className: "ocr-icon",
    style: { width: props.size, height: props.size },
    "aria-hidden": true,
    "data-ocr-section-icon": props.active ? "active" : "idle",
  });
}

/**
 * 一级分区的页面外壳。
 *
 * 分区 owner props 里**没有 `view`**（那是插件详情页那一侧的位），而 `OcrCard` 不看 `view`
 * —— 它只从 inject 拿数据，所以这里原样透传即可，不需要像 scrapling 那样补一个显式的
 * `view: "page"`。外面这层只负责补一级分区缺的那点上下留白。
 *
 * @param props - 卡片那套 inject 面（与 `plugins.bundle.config` 那份同形）。
 * @returns 分区页面。
 */
function OcrSection(props: CardSlotProps): ReactNode {
  return createElement("div", { className: "ocr-page" }, createElement(OcrCard, props));
}

/**
 * 这张卡用到的 ctx 上的成员：`effect` 和 `slots` 直接取官方服务的类型，`locale` 取官方**带类型的**
 * 重载，只有 `configForms` 仍是方法子集投影（原因见那一条）。
 *
 * - `effect`：cordis 官方效应面（installed `@deepseek-ai/cordis/lib/types/fiber.d.ts`
 *   的 `interface Context extends Pick<Fiber, 'effect'>`，两个重载）。原先这里
 *   手写的是 `(factory: () => (() => void) | undefined, label?: string) => void`——返回位
 *   被抄成了 `void`，而官方交回的是可 await 的 `Disposable`/`AsyncDisposable`；抄一次就把
 *   cordis 形状变化时立刻报错的机会就丢掉了。
 * - `slots`：官方 `SlotRegistry`（renderer 把它增强进 cordis `Context`，installed
 *   `dsh-client-ui-renderer/lib/types/client/index.d.ts`）的**方法子集投影**。取 `Pick`
 *   而不是 `Context["slots"]` 整个类型：`SlotRegistry` 是带 private 字段的 cordis
 *   `Service` 类（cordis 同目录的 registry.d.ts），TS 对它做名义比较，测试替身无法满足。
 *   `register` 逐字复用 `SlotCore['register']`（`registry.d.ts`，两个重载），
 *   `inject` 是 `registry.d.ts` 的「按槽位声明生命周期装 effect」那一位（disposer
 *   随 collapse 重跑工厂的语义就写在同文件）。合并进 `SlotMap` 的槽位键在这里是
 *   **编译期受检**的：`inject`/`register` 的 key 参数域就是 `keyof SlotMap & string`，
 *   `plugins.bundle.config` 能过靠的是文件头那条 `import type` 把属主 merge 载入 program。
 * - `configForms`：宿主的配置表单服务（installed
 *   `dsh-client-ui-settings/lib/types/client/config-form.d.ts` 交出
 *   `Context.configForms`，`get` 按 profile 条目 id 取那张共享表单）：取代已随宿主
 *   移除的 `settingsScope`（installed 全树零命中）。只投影用到的 `get`：官方
 *   `ConfigForms.get` 是泛型（`<T>(entryId) => ConfigForm<T>`），且 `ConfigForms` 同样是
 *   Service 类 → 既不能整类型用，也不能把 `Pick` 交给测试替身；这里把 `T` 固定在这张卡唯一取的
 *   那张表单上，返回类型仍是官方 `ConfigForm`。写侧的 `remote.settings` 由 provider 自己的
 *   fiber 承担，故此处不必声明。
 * - `locale`：官方 `@deepseek-ai/dsh-client-locale` 的 client 面（`LocaleRuntime`，installed
 *   `lib/types/client/index.d.ts`）在**类型化**那两条重载上的投影：
 *   - `register`：`index.d.ts` 的 `register<N extends Extract<keyof
 *     LocaleNamespaceMap, string>>(ns: N, dicts: Record<BuiltInLocaleId,
 *     LocaleDictOf<N>>)`，取在 `typeof NS` 上：字典参数即上面的 `LocaleCatalog`
 *     （两语必须一次交齐，缺一门即编译期红）。
 *     ⚠ 不用未类型化的三参重载（`dict: LocaleDict = Record<string, string>`）：
 *     `UiMessages` 按 lint 的 `consistent-type-definitions` 必须是 `interface`，而
 *     interface 拿不到隐式索引签名，走那条得先本包自己把字典再投影一次；有限键映射那条
 *     既满足官方契约、又让「少一门语言」「多一个键」都在编译期红。
 *   - `bind`：类型化那条（`bind<N>(ns: N): TranslateNS<N>`）。本包命名空间已 merge
 *     进 `LocaleNamespaceMap`（见 ui-messages.ts），故取在 `typeof NS` 上就是本包键集收窄的
 *     `Translate`。
 *     ⚠ 不写成 `LocaleRuntime['bind']`：那会把未类型化的重载（返回
 *     `Translate<string>`）一起带进目标类型，任何单一实现都满足不了两条（quality-gate 侧
 *     实测过这一位换成 `LocaleRuntime["bind"]` 后的报错：
 *     `Type 'string' is not assignable to type 'LocaleKeysOf<"quality-gate">'`）。
 */
export interface ClientCtx {
  effect: Context["effect"];
  slots: Pick<SlotRegistry, "inject" | "register">;
  configForms: {
    get: (entryId: string) => EntryForm;
  };
  locale: {
    register: (ns: typeof NS, dicts: LocaleCatalog) => () => void;
    bind: (ns: typeof NS) => Translate;
  };
  /** 显式读取可选服务（官方 `ctx.get`）；缺省时按「当前部署没有远程通道」处理。 */
  get?: (name: string, strict?: boolean) => unknown;
}

const inject = ["slots", "configForms", "locale"];

function apply(ctx: ClientCtx): void {
  if (!claimApply(ctx, "ocrReviewCardApplied", "ocr-review-card: apply claim")) {
    return;
  }
  // 本包的共享表单：条目 id == cordis.patch.yml 里的裸 id `ocr-review`（隐式
  // settings 命名空间即条目 id，host.ts 隐式注册用的也是它），与 locale 命名空间同源，
  // 故直接复用 NS。
  const scope = ctx.configForms.get(NS);
  const store = cardStore(scope);
  // 卡片文案交给官方 locale：把本包两语字典一次性交给**类型化**那条 register 重载
  // （官方要求每个内置 locale 都在，缺一门即编译期红；disposer 随 effect 回收），再
  // bind 出稳定的取文案函数交给卡片。语言切换由宿主驱动 slot 重渲染，无需重载页面。
  // 一次性交齐与旧的两份逐语注册在宿主侧是**同一条代码路径**：installed
  // dsh-client-locale/lib/client.js 的 `register(ns, localeOrDicts, dict)` 在
  // 第二参不是字符串时走 `Object.entries(localeOrDicts)`，两份字典进同一个 `pairs`，
  // 返回的是**一个**回收全部 pairs 的 disposer（旧写法是两个 disposer 手工串起来）。
  ctx.effect(() => ctx.locale.register(NS, UI_MESSAGES), "ocr-review-card: locale dictionaries");
  const t = ctx.locale.bind(NS);
  // 远程读取接口在 apply 时造一次；`remote` 在读取器内部**每次读取时现取**——网关晚于本
  // 插件 apply 才 provide("remote") 的部署，首次成功读取就能接上；缺席的部署在读取时
  // 抛可读错误，卡片照常渲染、数据那一栏显示原因。`$mount` 幂等（随卡片卸载自动撤），
  // 反复拉取只挂一次。
  const reader = createOcrReader(ctx);
  // 卡片的两份 inject 完全同形：`plugins.bundle.config` 与 `settings.section` 吃同一批位，
  // 写成一处工厂是为了「两个地方显示的是同一份配置」没有第二种实现。
  const cardInject = (): {
    t: Translate;
    hooks: { readonly card: typeof store };
    set: (field: string, value: unknown) => boolean | Promise<boolean>;
    reader: OcrReader;
  } => ({
    t,
    hooks: { card: store },
    set: (field: string, value: unknown): boolean | Promise<boolean> => scope.set(field, value),
    reader,
  });
  // 模型工具行：Web Client 不消费 Host 的 presentCall/presentResult，按 wire 工具名
  // 逐个注册 keyed slot；一个都不注册时宿主回落到 generic 卡。
  ctx.slots.inject("tool.call.toolview", () => {
    const disposers = OCR_TOOLVIEW_NAMES.map((key) =>
      ctx.slots.register({ name: "tool.call.toolview", key, locale: NS }, OcrToolRow),
    );
    return () => {
      for (const dispose of disposers) {
        dispose();
      }
    };
  });

  ctx.slots.inject("plugins.bundle.config", () => {
    const unregister = ctx.slots.register(
      {
        // 旧的 settings.plugin.item 槽位已从宿主侧移除（installed slot-contract.d.ts 零命中）；
        // 本槽 plugins.bundle.config 按 bundle 包名 keyed。
        // 键值定案：宿主派发 `entryKey: pkg.name`（= bundle 的 npm 包名），
        // 证据见上面 BUNDLE_PKG 的注释块；按裸条目 id 注册 = renderer 逐字相等匹配不到
        // （installed dsh-client-ui-renderer/lib/client.js）= 卡片完全不渲染。
        // 表单侧不变：上面 `ctx.configForms.get(NS)` 仍吃裸条目 id。
        name: "plugins.bundle.config",
        key: BUNDLE_PKG,
        inject: cardInject,
      },
      OcrCard,
    );
    // disposer 只 unregister()，**不 dispose 表单**：宿主的 `configForms.get(entryId)`
    // 交回的是 provider 自己持有的共享表单（installed config-form.d.ts
    // "The entry's form, owned by this provider"），消费契约 `ConfigForm`
    //（config-form-types.d.ts 的 ConfigForm）里根本没有 dispose，消费者无从销毁；provider 在自己的
    // fiber 上统一回收（installed lib/client.js）。slot collapse 会调用本
    // disposer 并在再次声明时**重跑工厂**（installed
    // dsh-client-ui-renderer/lib/types/client/registry.d.ts "Collapse disposes the
    // effect and a later declaration runs it again"）——表单共享且长活，所以重跑后写入
    // 依然写到磁盘；旧 `settingsScope` 那种「离开插件页一次之后 scope 永久 disposed、之后每次
    // 保存被静默丢弃」的坑（早先那个 fiber 级 dispose）随该服务一起消失。
    return unregister;
  });
  // 三处对外贡献：详情页徽标（标题旁）、详情页区块（页面内容之下）、启用后指引。
  // 全部吃 `loadCliStatus` 那一个口——「装没装 ocr」在卡片、徽标、区块三处必须是同一句
  // 话，各自算一份就等着哪天分叉。官方只给第三方 bundle 到这几个位置：列表卡片那排标签
  // 全是宿主对条目自身的判定（running/off/problem），插件注入不进去。
  const cliShare: CliStatusShare = { t, loadCliStatus: () => loadCliStatus(reader) };
  ctx.slots.inject("plugins.detail.badge", () =>
    ctx.slots.register(
      {
        name: "plugins.detail.badge",
        id: `${NS}-cli-badge`,
        order: 100,
        label: "ocr-review CLI badge",
        inject: () => cliShare,
      },
      OcrCliBadge,
    ),
  );
  ctx.slots.inject("plugins.detail.section", () =>
    ctx.slots.register(
      {
        name: "plugins.detail.section",
        id: `${NS}-cli-section`,
        order: 100,
        label: "ocr-review CLI section",
        inject: () => cliShare,
      },
      OcrCliSection,
    ),
  );
  ctx.slots.inject("plugins.bundle.activation", () =>
    ctx.slots.register(
      {
        name: "plugins.bundle.activation",
        key: BUNDLE_PKG,
        inject: () => cliShare,
      },
      OcrCliActivation,
    ),
  );

  // 设置页一级分区：宿主导航里多一页，内容就是这张卡（`plugins.bundle.config` 那份保留 ——
  // 用户要求插件详情页与设置页两处都能改配置）。
  ctx.slots.inject("settings.section", () =>
    ctx.slots.register(
      {
        name: "settings.section",
        id: SECTION_ID,
        order: SECTION_ORDER,
        // `label` 给 thunk 而不是字符串：宿主每次读导航行都会重新求值，于是切语言时这一行
        // 跟着变，而不需要本插件重新注册。
        label: () => t("navLabel"),
        inject: cardInject,
      },
      OcrSection,
    ),
  );

  // 导航图标：id 必须与上面那条 `settings.section` 的 id 逐字相同，对不上时宿主一条都不渲染
  // （`settings.section.icon` 的 doc 原文），症状是分区还在、图标一直是默认齿轮。
  ctx.slots.inject("settings.section.icon", () =>
    ctx.slots.register(
      {
        name: "settings.section.icon",
        id: SECTION_ID,
        order: SECTION_ORDER,
      },
      OcrSectionIcon,
    ),
  );
}

export { OcrCard, inject, apply };

declare global {
  var ocrReviewCardApplied: boolean | symbol | undefined;
}
