// ocr-review 卡片的 locale 接线与双语（@deepseek-ai/dsh-client-locale 契约）。
//
// 本文件位于 test/client/：client 程序（tsconfig.client.json）按**目录**收录成员，
// 宿主程序按同一目录排除——归属由路径决定，不靠两份清单逐文件登记。
//
// 与同批插件的同名测试同形态，但**没有 jsdom / @testing-library 可用**
// （本包 devDeps 里没有，全仓也不为此新装依赖）：改用两步等价验证——
//   1. `apply(fakeCtx)`：断言两语字典都注册进官方 locale、bind 到的 translator
//      以 `t` 经 slots.register 的 payload 下发；
//   2. 直接调用不碰 hooks 的纯组件函数（SaveBar / buildProviderSection /
//      buildSettingsSection）拿到 createElement 产出的元素树，递归取 props 里的
//      字符串与 children 当「渲染文本」——en 那份整棵子树不得出现汉字。
// 带插值的行（currentConfig / provider 标签）另按 helper 直断，
// 等价于样板包对 sessionRow 的渲染断言。
import { describe, expect, it, afterEach, vi, afterAll } from "vitest";
import {
  apply,
  inject,
  cardStore,
  buildProviderSection,
  buildSettingsSection,
  buildScanSection,
  buildAdminSection,
  saveSettingsDraft,
  runChatGptSwitch,
  runMcpSave,
  buildCliStatusRow,
  buildCliBadge,
  buildCliSection,
  buildCliActivation,
  binaryOf,
  binaryStatusText,
  cliBadgeText,
  cliBadgeView,
  cliStatusTone,
  cliInstallText,
  cliVersionText,
  isCliDetailSubject,
  isOwnSubject,
  loadCliStatus,
  runProbe,
  runApplySelection,
  currentConfigText,
  providerOptionLabel,
} from "../../src/client-entry.ts";
import { ProgressBar, SaveBar } from "@jayyuen66/dsh-plugin-shared/client";
import type {
  CardActionKind,
  OcrBinaryView,
  OcrCardDeps,
  SaveDraftDeps,
} from "../../src/client-entry.ts";
import type {
  PluginPackageRef,
  PluginsSubject,
} from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import { UI_MESSAGES } from "../../src/ui-messages.ts";
import type { LocaleNs, Translate } from "../../src/ui-messages.ts";
import type { OcrReader } from "../../src/remote.ts";
import type { Context } from "@deepseek-ai/cordis";
import type { BuiltInLocaleId } from "@deepseek-ai/dsh-client-locale/client";
import type { LocaleDictOf } from "@deepseek-ai/dsh-client-ui-slots/client";
import type { ConfigForm, ConfigFormSnapshot } from "@deepseek-ai/dsh-client-ui-settings/client";

type Snap = ConfigFormSnapshot<Record<string, unknown>>;

/** 官方 `ConfigFormSnapshot` 的合法形状（6 位全必选）：`value` 在首个快照受理前才是
 *  undefined，`writable` 说的是宿主收不收写入——测试替身只能交官方真会交的那几种形状。 */
function snap(over: Partial<Snap> = {}): Snap {
  return {
    status: "ready",
    value: { effort: "high" },
    base: {},
    user: {},
    revision: 7,
    writable: true,
    ...over,
  };
}

/** 官方 locale 的 `{name}` 插值（宿主同语义）：测试里自己实现，不引宿主内部实现。 */
function fillTemplate(text: string, params: Record<string, unknown>): string {
  return text.replaceAll(/\{(?<key>\w+)\}/gu, (_all: string, key: string) => {
    const value = params[key];
    if (typeof value === "number") {
      return String(value);
    }
    return typeof value === "string" ? value : "";
  });
}

/**
 * 官方 locale 的取值语义（测试侧复刻）：本包字典命中即用，未命中回落**键名本身**
 * （官方 `LocaleRuntime.translate` 在 active 链与 common 命名空间都 miss 后的行为，
 * installed dsh-client-locale/lib/client.js）。
 * 表按 `Record<string, string>` 承载而不是 `UiMessages`：merge 进 `LocaleNamespaceMap`
 * 之后 `TranslateNS<NS>` 的键域是「本包键 ∪ common 命名空间键」（官方 `LocaleKeysOf`），
 * 按 `UiMessages` 索引那条并集会在编译期红（实测
 * `Property 'back' does not exist on type 'UiMessages'`），而运行时真相就是回落。
 * 展开成字面量是为了拿到隐式索引签名（`UiMessages` 是 interface，本身给不出）。
 */
function localeText(
  dict: Record<string, string>,
  key: string,
  params: Record<string, unknown>,
): string {
  return fillTemplate(dict[key] ?? key, params);
}

/** 两语字典的 `Record<string, string>` 面：translator 用它，缺键时回落键名。 */
const zhTable: Record<string, string> = { ...UI_MESSAGES.zh };
const enTable: Record<string, string> = { ...UI_MESSAGES.en };

/** 中文 translator：卡片断言里的中文串因此与 i18n 迁移前完全一致。 */
const tZh: Translate = (key, params) => localeText(zhTable, key, params ?? {});
const tEn: Translate = (key, params) => localeText(enTable, key, params ?? {});

const HAN = /\p{Script=Han}/u;
const noop = (): void => {
  void 0;
};

/** 本包在 cordis.patch.yml 里声明的条目 id（0.1.7 起也就是设置命名空间）。
 *  测试侧独立声明，不 import 实现里那份同名常量——实现漂了这条断言才红得住。 */
const PLUGIN_ENTRY_ID = "ocr-review";

/** 工具视图、设置卡、详情页徽章、详情页区块和启用指引使用的槽位名。 */
const TOOLVIEW_SLOT = "tool.call.toolview";
const CARD_SLOT = "plugins.bundle.config";
const BADGE_SLOT = "plugins.detail.badge";
const SECTION_SLOT = "plugins.detail.section";
const ACTIVATION_SLOT = "plugins.bundle.activation";
// 设置页一级分区还有导航行与图标两条槽；这些名称共同构成注入槽位断言。
const SETTINGS_SECTION_SLOT = "settings.section";
const SETTINGS_SECTION_ICON_SLOT = "settings.section.icon";

/** 元素 props 里本文件会读到的那几位。刻意用具体接口而不是 `Record<string, unknown>`：
 *  TS 的 noPropertyAccessFromIndexSignature 要 `["children"]`，而 oxlint 的 dot-notation
 *  要 `.children`，索引签名类型同时喂两条就必红一边——具名属性两边都 satisfied。
 *  `data-field` 带连字符，本来就只能走方括号，两条规则对它都无话可说。 */
interface ElementProps {
  "data-field"?: string;
  children?: unknown;
  className?: string;
  disabled?: boolean;
  value?: unknown;
  placeholder?: string;
  onClick?: (() => void) | undefined;
  /** shared 的 Callout 走 `field`（组件内再写成 data-field），元素树里只能看这一位。 */
  field?: string;
  tone?: string;
  dot?: string;
  role?: string;
  "aria-label"?: string;
  label?: string;
}

/** 元素树里按 data-field 找一位：文本断言看不出 class 与 disabled，属性得单独取。 */
function fieldProps(node: unknown, field: string): ElementProps | null {
  if (typeof node !== "object" || node === null) {
    return null;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = fieldProps(item, field);
      if (hit !== null) {
        return hit;
      }
    }
    return null;
  }
  const { props } = node as { props?: ElementProps };
  if (props === undefined) {
    return null;
  }
  const hitHere = props["data-field"] === field || props.field === field;
  return hitHere ? props : fieldProps(props.children, field);
}

/** 元素树里所有 `ProgressBar` 的 label：函数组件尚未展开，只能按组件身份与 props 取。 */
function progressLabels(node: unknown): string[] {
  if (typeof node !== "object" || node === null) {
    return [];
  }
  if (Array.isArray(node)) {
    return node.flatMap((item) => progressLabels(item));
  }
  const holder = node as { type?: unknown; props?: ElementProps };
  const here =
    holder.type === ProgressBar && typeof holder.props?.label === "string"
      ? [holder.props.label]
      : [];
  return [...here, ...progressLabels(holder.props?.children)];
}

// ── 最小 document 替身（node 环境没有 jsdom）────────────────────────────────
// 只用于接住并断言 apply 不写样式；正常路径下 injectedStyles 始终为空。
interface StubStyle {
  id: string;
  textContent: string;
  remove: () => void;
}
const injectedStyles: StubStyle[] = [];
const stubDocument = {
  querySelector: (selector: string): StubStyle | null =>
    injectedStyles.find((tag) => `#${tag.id}` === selector) ?? null,
  createElement: (): StubStyle => {
    const tag: StubStyle = {
      id: "",
      textContent: "",
      remove: () => {
        const at = injectedStyles.indexOf(tag);
        if (at !== -1) {
          injectedStyles.splice(at, 1);
        }
      },
    };
    return tag;
  },
  head: {
    append: (tag: StubStyle): void => {
      injectedStyles.push(tag);
    },
    querySelector: (selector: string): StubStyle | null =>
      injectedStyles.find((tag) => `#${tag.id}` === selector) ?? null,
  },
};
// stubGlobal 进出平衡的回收挂在文件**末尾**的 describe（见文件末）：
// 提前 unstub 会让本文件后续用例拿到真实 document 而大面积翻车。
vi.stubGlobal("document", stubDocument);

/**
 * 递归取出一棵元素树里的全部文本（无 jsdom 的渲染替身）：
 * 元素取 props、普通对象取字段（SelectRow 的 `options: {value,label}[]` 就是这么
 * 被看到的），函数型 prop（回调）与布尔/样式跳过。
 */
function textOf(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (node === null || node === undefined || typeof node !== "object") {
    return "";
  }
  if (Array.isArray(node)) {
    return node.map((item) => textOf(item)).join(" ");
  }
  const holder = node as { props?: Record<string, unknown> } & Record<string, unknown>;
  const source = holder.props ?? holder;
  const parts: string[] = [];
  for (const value of Object.values(source)) {
    // 回调/组件这类函数 prop 不承载文案，跳过（不写 continue，见 no-continue）。
    if (typeof value !== "function") {
      parts.push(textOf(value));
    }
  }
  return parts.join(" ");
}

/**
 * `ctx.configForms.get(entryId)` 交回的那张共享表单的替身：直接 `extends` 官方
 * `ConfigForm<Record<string, unknown>>`（getSnapshot/subscribe/mutate/set/unset 五位齐备才算
 * 测试替身，少一个字段就编译失败——src 那边换掉照抄的镜像之后，两边不一致由这里查出来）。官方声明里**没有** dispose：
 * 表单由 provider 持有，并在自己的 fiber 上统一回收。`set`、`unset`、`mutate` 带回是否受理
 * `Promise<boolean>`：true=宿主受理，false=拒绝或被跳过，只有传输失败才 reject。
 * 这里仍留一根会抛的 dispose 绊线（makeCtx 内接上计数器）：把 `scope.dispose()` 写回 slot
 * disposer 这类回退会立刻炸在这里，而不是像 0.1.6 那样静默让之后的每次保存都落空。
 */
interface StubForm extends ConfigForm<Record<string, unknown>> {
  /** 绊线位：不属于官方 `ConfigForm` 契约，只在 makeCtx 里挂上（见那里的注释）。 */
  dispose?: () => never;
}

function makeScope(): StubForm {
  return {
    getSnapshot: () => snap(),
    subscribe: (): (() => void) => noop,
    set: async (): Promise<boolean> => true,
    unset: async (): Promise<boolean> => true,
    // 官方 ConfigForm 的第五位（路径级原子写入）：本卡不走它，但类型上要求它在位。
    mutate: async (): Promise<boolean> => true,
  };
}

/** apply 的入参类型（ClientCtx 未导出，从函数签名上取，避免两头漂移）。 */
type CardCtx = Parameters<typeof apply>[0];

/** 替身 client ctx 的记录点：locale 注册、bind、slots、表单取用都被记下来供断言。 */
interface CardCtxHarness {
  ctx: CardCtx;
  /** 注册进官方 locale 的入参（命名空间 + 一次交齐的两语字典）。
   *  形状就是官方 `LocaleRuntime.register` 类型化重载的两个参数。 */
  registered: {
    ns: string;
    dicts: Record<BuiltInLocaleId, LocaleDictOf<LocaleNs>>;
  }[];
  /** `ctx.configForms.get(entryId)` 收到过的条目 id（0.1.7 起 == 设置命名空间）。 */
  formEntryIds: string[];
  slots: string[];
  /** slots.register 收到的 desc 里和装配相关的两项（钉住槽位名和 key 没被顺手改掉）。 */
  slotDescs: { name: string; key: string | undefined }[];
  effects: (() => void)[];
  slotCleanups: (() => void)[];
  /** dispose 绊线的命中次数（正常路径恒 0：0.1.7 的消费契约里没有 dispose）。 */
  disposedOf: () => number;
  payloadOf: () => Record<string, unknown> | null;
  /** 逐个跑掉 slots.inject 注册回来的 disposer（断言里避免下标访问）。 */
  cleanSlots: () => void;
}

/** 替身 client ctx：官方 locale 的 register/bind、slots 与 configForms 都记下来供断言。 */
function makeCtx(options: { bound?: Translate } = {}): CardCtxHarness {
  const form: StubForm = makeScope();
  const registered: CardCtxHarness["registered"] = [];
  const formEntryIds: string[] = [];
  const slots: string[] = [];
  const slotDescs: { name: string; key: string | undefined }[] = [];
  const effects: (() => void)[] = [];
  const slotCleanups: (() => void)[] = [];
  let disposed = 0;
  let payload: Record<string, unknown> | null = null;
  const ctx: CardCtx = {
    // `effect` / `slots` 在 ClientCtx 里已是**官方**服务投影（cordis `Context["effect"]`
    // 与 `Pick<SlotRegistry, "inject" | "register">`），生产侧签名一漂移就红在编译期。
    // 两处不得已的显式标注：
    //  - `effect`：官方是**两**个重载（同步 `Disposable<Promise<void>>` 与可 await 的
    //    `AsyncDisposable<Promise<void>>`，后者还是 PromiseLike），单个箭头签名同时满足
    //    不了两边，所以一次性投影到官方的类型上；测试替身只回收同步的 disposer，那个返回值没人用。
    //  - `register`：官方是**双重载**（`inject?: undefined` 与 `inject: (…) => I`），
    //    重载目标推不出上下文参数类型（TS7006），故按 `unknown` 收、在桩内一次性投影
    //    回本卡实际传的那一重载。
    effect: ((factory: () => (() => void) | undefined): void => {
      const teardown = factory();
      if (typeof teardown === "function") {
        effects.push(teardown);
      }
    }) as Context["effect"],
    slots: {
      inject: (name, factory): (() => void) => {
        slots.push(name);
        // 官方 `SlotInjectionEffect`：一个 disposer 或一组 disposer（本卡是前者）。
        const teardown = factory();
        if (typeof teardown === "function") {
          slotCleanups.push(teardown);
        }
        return noop;
      },
      register: (registration: unknown, component: unknown): (() => void) => {
        const desc = registration as {
          name: string;
          key?: string;
          inject?: () => Record<string, unknown>;
        };
        slotDescs.push({ name: desc.name, key: desc.key });
        // payload 只记**卡片**那一条：本包还向详情页与启用指引贡献了三条注册，
        // 一并覆盖会让「translator 以 t 经 payload 下发」那条断言变成看运气。
        if (desc.name === CARD_SLOT) {
          payload = { ...desc.inject?.(), component };
        }
        return (): void => {
          payload = null;
        };
      },
    },
    configForms: {
      get: (entryId: string): StubForm => {
        formEntryIds.push(entryId);
        return {
          ...form,
          // 绊线：0.1.7 的 ConfigForm 没有 dispose（installed config-form-types.d.ts 的 ConfigForm）。
          // 卡片 slot disposer 一旦回退成「先销毁表单再注销」，这里立刻抛并留下计数。
          dispose: (): never => {
            disposed += 1;
            throw new Error("configForms.get() 交回的是 provider 持有的共享表单，卡片不得 dispose");
          },
        };
      },
    },
    locale: {
      // 官方类型化重载：两语一次性交齐，返回**一个** disposer（宿主实现正是按
      // `Object.entries(dicts)` 回收这一份注册里的全部 locale）。
      register: (ns, dicts): (() => void) => {
        registered.push({ ns, dicts });
        return noop;
      },
      bind: (): Translate => options.bound ?? tZh,
    },
  };
  return {
    ctx,
    registered,
    formEntryIds,
    slots,
    slotDescs,
    effects,
    slotCleanups,
    disposedOf: (): number => disposed,
    payloadOf: (): Record<string, unknown> | null => payload,
    cleanSlots: (): void => {
      for (const cleanup of slotCleanups) {
        cleanup();
      }
    },
  };
}

/** sensenova 样本的模型标识与 baseURL（与 test/fixtures/settings-fixture.ts 同值，
 *  在此独立声明而不引实现侧常量：渲染断言必须对着「期望值」，而不是对着实现自己用的名）。 */
const SENSENOVA_MODEL = "deepseek-v4-flash";
const GPT_MODEL = "gpt-6";
const AUTH_LOGIN_COMMAND = "ocr auth login --provider chatgpt";
const REFUSE_REASON = "boom";
const CARRIER_DOWN = "carrier down";
const MCP_JSON_DRAFT = '{"servers":{}}';
const SENSENOVA_BASE_URL = "https://token.sensenova.cn/v1";

const BASE_DEPS: OcrCardDeps = {
  t: tZh,
  data: null,
  fetchError: null,
  busy: null,
  configWritesBusy: false,
  actionMsg: null,
  ready: true,
  writable: true,
  effectiveProvider: "sensenova",
  effectiveModel: SENSENOVA_MODEL,
  chosenProvider: undefined,
  modelOptions: [],
  keyHint: "",
  statusHint: null,
  binary: null,
  probeMsg: null,
  effortValue: "medium",
  languageValue: "中文",
  autoVerifyValue: true,
  maxCommentsValue: 12,
  foregroundWaitMinutesValue: 0,
  ocrConfigPathValue: "",
  // 0 = 「不传该 flag、用 OCR 模板默认」，是这两枚的合法初值（不是「未设置」）。
  scanMaxTokensValue: 0,
  scanConcurrencyValue: 0,
  dirty: false,
  settingsBusy: false,
  saveError: null,
  // 越界那三位：本文件只读渲染产物，数字框在快照的合法值上不会报越界，所以给不改变
  // 任何状态的哑实现（`blocked: false` 表示这张卡当前没有越界字段）。
  blocked: false,
  resetToken: 0,
  reportInvalid: noop,
  onPickProvider: noop,
  onPickModel: noop,
  onApply: noop,
  onTest: noop,
  onMigrate: noop,
  onProbe: noop,
  onField: noop,
  onSave: noop,
  onDiscard: noop,
};

const depsWith = (t: Translate, over: Partial<OcrCardDeps> = {}): OcrCardDeps => ({
  ...BASE_DEPS,
  t,
  ...over,
  // configWritesBusy 与 busy 同源（OcrCard 里前者由后者推出）：夹具不显式给值时按 busy
  // 推导，「动作在飞 ⇒ 各入口按钮禁用」的既有语义不因互斥位的引入而漂移。
  configWritesBusy: over.configWritesBusy ?? (over.busy !== undefined && over.busy !== null),
});

// displayName 用 ASCII：英文那份的断言是「整棵子树无汉字」，不能被样本数据里的
// 厂商中文名干扰（真实数据里它也可能中文，但那属数据不属文案）。
const SENSENOVA = {
  name: "sensenova",
  displayName: "Sensenova",
  apiKeyEnv: "SENSENOVA_API_KEY",
  baseURL: SENSENOVA_BASE_URL,
  models: [
    { id: SENSENOVA_MODEL, name: SENSENOVA_MODEL },
    { id: "second", name: "second" },
  ],
  hasKey: true,
};
const XKIRO = {
  name: "xkiro",
  displayName: "xkiro",
  apiKeyEnv: "XKIRO_API_KEY",
  baseURL: "https://api.xkiro.com/v1",
  models: [],
  hasKey: false,
};

const READY_DATA = {
  providers: [SENSENOVA, XKIRO],
  current: {
    provider: "sensenova",
    model: SENSENOVA_MODEL,
    keyIsDynamic: true,
    url: SENSENOVA_BASE_URL,
  },
  getCredReady: true,
  source: { status: "ready", message: "" },
};

const CURRENT = {
  provider: "sensenova",
  model: SENSENOVA_MODEL,
  keyIsDynamic: true,
  url: SENSENOVA_BASE_URL,
};

interface SaveBarState {
  dirty: boolean;
  writable: boolean;
  busy: boolean;
  error: string | null;
}

// SaveBar 在本文件里被当普通工厂函数直接调用（node 环境没有渲染器，要的是
// createElement 产出的元素树里的 props 文本）。小写别名只承载「这是一次函数调用
// 而不是构造」，组件本身仍是 client-entry 导出的大写组件。
const saveBar = SaveBar;

const saveBarOf = (t: Translate, state: Partial<SaveBarState> = {}): string =>
  textOf(
    saveBar({
      dirty: state.dirty ?? true,
      writable: state.writable ?? true,
      busy: state.busy ?? false,
      error: state.error ?? null,
      saveLabel: t("save"),
      savingLabel: t("saving"),
      revertLabel: t("revert"),
      dirtyLabel: t("statusDirty"),
      cleanLabel: t("statusClean"),
      readOnlyLabel: t("statusReadOnly"),
      onSave: noop,
      onDiscard: noop,
    }),
  );

// ── cardStore：官方快照 → 渲染视模型 ───────────────────────────────────────
// src 绑上官方 `ConfigForm` 之后，这里删掉了 `fieldOf(snap,"status")` 那套逐位再解析
// （含 `isRecord(rawValue)` 与 `writableValue === true` 两处降级）。它们能表达的形状
// （status 越界 / writable 非布尔 / value 非对象）在官方快照上**不可表示**——provider
// 已经按命名空间的 schema 做过 decode 和 derive。下面两条钉住的正是官方真的会送来的那两种状态。

function scopeWith(initial: Snap): { form: StubForm; emit: (next: Snap) => void } {
  let current = initial;
  return {
    form: {
      getSnapshot: () => current,
      subscribe: () => noop,
      set: async () => true,
      unset: async () => true,
      mutate: async () => true,
    },
    emit: (next: Snap) => {
      current = next;
    },
  };
}

describe("cardStore 取官方快照的三态", () => {
  it("ready 快照逐位直取，同一快照引用回同一视图对象（uSES 不死循环）", () => {
    const { form } = scopeWith(snap());
    const store = cardStore(form);

    expect(store.getSnapshot()).toStrictEqual({
      status: "ready",
      writable: true,
      value: { effort: "high" },
    });
    expect(store.getSnapshot()).toBe(store.getSnapshot());
  });

  it("首个快照受理前 value 缺席 → 视图空对象；宿主拒写时 writable 恒假", () => {
    const { form, emit } = scopeWith(
      snap({ status: "loading", value: undefined, revision: undefined }),
    );
    const store = cardStore(form);

    expect(store.getSnapshot()).toStrictEqual({ status: "loading", writable: true, value: {} });

    emit(snap({ status: "unavailable", writable: false }));

    expect(store.getSnapshot()).toStrictEqual({
      status: "unavailable",
      writable: false,
      value: { effort: "high" },
    });
  });
});

describe("apply 的官方 locale 接线", () => {
  afterEach(() => {
    globalThis.ocrReviewCardApplied = undefined;
    injectedStyles.length = 0;
  });

  it("inject 声明 locale；两语字典一次性注册进官方 locale", () => {
    // inject 清单就是装配契约：`settingsScope` 在当前宿主全树零命中，留着它整条
    // client 入口挂不上（症状正是「设置卡静默消失」）。替代入口 = configForms（installed
    // dsh-client-ui-settings/lib/types/client/config-form.d.ts 的 Context 增强、
    // 同文件的 get<T>(entryId): ConfigForm<T>）。精确全等，不放宽为包含判定。
    expect(inject).toStrictEqual(["slots", "configForms", "locale"]);

    const harness = makeCtx();
    apply(harness.ctx);

    // 表单按 **profile 条目 id** 取（当前宿主的设置命名空间即条目 id），本包那一行是
    // cordis.patch.yml 里的不带前缀的 id `ocr-review`（和下面装配那条用例用同一个判断）。
    expect(harness.formEntryIds).toStrictEqual([PLUGIN_ENTRY_ID]);
    // 七个槽：插件页卡片、详情页徽章、详情页区块、启用指引，设置页一级分区与它的导航图标，
    // 外加模型工具行（tool.call.toolview）。
    expect(harness.slots).toStrictEqual([
      TOOLVIEW_SLOT,
      CARD_SLOT,
      BADGE_SLOT,
      SECTION_SLOT,
      ACTIVATION_SLOT,
      SETTINGS_SECTION_SLOT,
      SETTINGS_SECTION_ICON_SLOT,
    ]);
    // keyed slot 必须逐字对上 7 个 wire 工具名；少一个就静默回落到 generic 卡。
    expect(
      harness.slotDescs.filter((desc) => desc.name === TOOLVIEW_SLOT).map((desc) => desc.key),
    ).toStrictEqual([
      "ocr_review",
      "ocr_scan",
      "ocr_session",
      "ocr_delegate_preview",
      "ocr_delegate_rule",
      "ocr_rules_check",
      "ocr_llm",
    ]);
    // 官方类型化 register：一次调用带齐两语，故 (命名空间, locale) 的展开结果与旧的两份
    // 每种语言的注册逐字相同——"两种语言都注册到本包命名空间"这一条没有松动。
    expect(
      harness.registered.flatMap((row) =>
        Object.keys(row.dicts).map((localeId) => [row.ns, localeId]),
      ),
    ).toStrictEqual([
      [PLUGIN_ENTRY_ID, "zh"],
      [PLUGIN_ENTRY_ID, "en"],
    ]);
    expect(harness.registered[0]?.dicts.zh.modelSection).toBe(UI_MESSAGES.zh.modelSection);
    expect(harness.registered[0]?.dicts.en.modelSection).toBe(UI_MESSAGES.en.modelSection);
  });

  it("bind 出的 translator 以 t 经 slots.register payload 下发", () => {
    const harness = makeCtx({ bound: tEn });
    apply(harness.ctx);
    const payload = harness.payloadOf();

    expect(payload).not.toBeNull();

    // type-escape: 夹具把宿主注入的 props 只记成 Record<string, unknown>（刻意的弱类型记录），断言前要按本用例真正关心的一键取用，故经 unknown 收成本地最小形状
    const injected = payload as unknown as { t: Translate; hooks: unknown; set: unknown };

    expect(injected.t).toBe(tEn);
    expect(injected.hooks).toBeDefined();
    // payload 里那份就是 bind 回来的 translator：插值真能把字典模板填出来。
    expect(injected.t("applied", { provider: "amd", model: "m", test: "t" })).toBe(
      "Applied: amd / m\nt",
    );
    // 两个 effect：apply claim + locale 字典（locale 字典随 effect 回收）。
    expect(harness.effects).toHaveLength(2);
    expect(harness.slotCleanups).toHaveLength(7);
    expect(injectedStyles).toHaveLength(0);

    harness.cleanSlots();

    expect(harness.payloadOf()).toBeNull();
    // 当前宿主契约：`configForms.get()` 交回的是 provider 持有的**共享**表单
    //（installed config-form.d.ts "owned by this provider"），消费契约 `ConfigForm`
    //（config-form-types.d.ts 的 ConfigForm）里根本没有 dispose，provider 在自己的 fiber 上统一回收
    //（installed lib/client.js）。故 slot disposer 只注销登记、绊线计数恒 0
    //（迁移前这里是 `toBe(1)`：卡片自己 dispose 那张共享表单，重挂之后每次保存被静默丢弃）。
    // mock 的 dispose 是一根会抛的绊线，真被调用时 cleanSlots() 就直接炸在这里。
    expect(harness.disposedOf()).toBe(0);

    for (const teardown of harness.effects) {
      teardown();
    }

    expect(injectedStyles).toHaveLength(0);
    expect(globalThis.ocrReviewCardApplied).toBeUndefined();
  });

  it("重复 apply 只生效一次（apply claim 随 effect 回收）", () => {
    const harness = makeCtx();
    apply(harness.ctx);
    apply(harness.ctx);

    expect(harness.formEntryIds).toStrictEqual([PLUGIN_ENTRY_ID]);
    // 一次注册带齐两语（官方类型化 register），第二次 apply 什么都没加——旧写法在这里是
    // 两份按语言的注册、第二次 apply 之后仍然是 2 条，判断（不重复注册）完全一致。
    expect(harness.registered).toHaveLength(1);
    expect(harness.registered.flatMap((row) => Object.keys(row.dicts))).toStrictEqual(["zh", "en"]);
  });

  // ── 当前装配契约：入口从 settingsScope 换成 ctx.configForms（迁移回归锚点）────
  it("装配：inject 不再索要 settingsScope；表单按条目 id 取一次；disposer 不销毁表单", () => {
    // `settingsScope` 在当前宿主全树零命中，留在清单里 = 整条 client 入口挂不上
    //（症状正是「设置卡静默消失」）。替代入口 = configForms（installed
    // dsh-client-ui-settings/lib/types/client/config-form.d.ts 的 Context 增强、
    // 同文件的 get<T>(entryId)）。本文件跑在 tsconfig.client.json 的浏览器工程里（types:[]，
    // 读不了 cordis.patch.yml），条目 id 与那一行的对拍靠上面 formEntryIds 的精确断言 +
    // node 侧 test/build-client.test.ts（那里解析 cordis.patch.yml 与 profile 的 bundles 清单）。
    expect(inject).not.toContain("settingsScope");

    const harness = makeCtx();
    apply(harness.ctx);

    // 只取一次，取的是本包在 cordis.patch.yml 里声明的那一行 `ocr-review`
    //（当前宿主的设置命名空间即条目 id；本包没有 danger-guard 那种持 Config 的 bulkhead 行）。
    expect(harness.formEntryIds).toStrictEqual([PLUGIN_ENTRY_ID]);

    // 槽位名和"只注册这一张槽"在这里钉住；槽 key 的**值**由 node 那侧
    // test/build-client.test.ts 用 profileBundleName() 从
    // `~/.dsh/profiles/web/package.json` 解析出来钉住（宿主派发用的是 bundle 包名：
    // dsh-client-ui-plugin-manager/lib/client.js 的 `entryKey: pkg.name` 与
    // slot-contract.d.ts 的 keyed 约定）。本工程 types:[]（浏览器项目）读不了文件，故不能在此
    // 解析；反过来也**不硬抄**那串包名——硬抄一个错值就会像之前那样一路绿到页面上什么都不渲染。
    // 这里只留反向漂移钉：key 必须是非空字符串，且绝不能再退回裸条目 id `ocr-review`
    //（installed dsh-client-ui-renderer/lib/client.js 逐字相等，退回 = 卡片静默消失）。
    // tool.call.toolview 的 7 个 key 在上面单独钉；这里只点设置卡那 6 条。
    const surfaceSlots = harness.slotDescs.filter((one) => one.name !== TOOLVIEW_SLOT);

    expect(surfaceSlots).toHaveLength(6);
    // 六条注册逐个点名（顺序即 apply 里的注册顺序）：槽位被改名的症状是那块表面静默
    // 不出现，比只断言条数更能第一时间红。
    expect(surfaceSlots.map((one) => one.name)).toStrictEqual([
      CARD_SLOT,
      BADGE_SLOT,
      SECTION_SLOT,
      ACTIVATION_SLOT,
      SETTINGS_SECTION_SLOT,
      SETTINGS_SECTION_ICON_SLOT,
    ]);

    // 两条 keyed 槽（卡片、启用指引）必须同键，且那个键既不是空串也不是裸条目 id：
    // renderer 按逐字相等匹配 entryKey，退回不带前缀的 id 就等于让表面静默消失。
    const keyedSlots = surfaceSlots.filter((one) => one.key !== undefined);

    expect(keyedSlots.map((one) => one.name)).toStrictEqual([CARD_SLOT, ACTIVATION_SLOT]);

    const cardKey = keyedSlots[0]?.key;

    expect(keyedSlots[1]?.key).toBe(cardKey);
    expect(cardKey).toBeTypeOf("string");
    expect(cardKey).not.toBe("");
    expect(cardKey).not.toBe(PLUGIN_ENTRY_ID);
    // disposer 只 unregister：0.1.7 的 ConfigForm 没有 dispose，跑到绊线就抛（→ 用例红）。
    expect(harness.slotCleanups).toHaveLength(7);

    harness.cleanSlots();

    expect(harness.disposedOf()).toBe(0);
  });
});

const readOnly = (t: Translate): string => saveBarOf(t, { dirty: false, writable: false });
const busy = (t: Translate): string => saveBarOf(t, { busy: true });
const clean = (t: Translate): string => saveBarOf(t, { dirty: false });

describe("卡片双语（换 translator 即换语言，同一条渲染路径）", () => {
  it("状态条（SaveBar）：zh 中文状态条，en 全英文且不残留汉字", () => {
    const zh = saveBarOf(tZh);

    expect(zh).toContain("有未保存的修改，点「保存」生效");
    expect(zh).toContain("撤销");

    const en = saveBarOf(tEn);

    expect(en).toContain("Unsaved changes — press Save to apply");
    expect(en).toContain("Revert");
    expect(en).not.toMatch(HAN);
  });

  it("只读 / busy / clean 三态各取其语", () => {
    expect(readOnly(tZh)).toContain("当前作用域只读");
    expect(readOnly(tEn)).toContain("This scope is read-only");
    expect(busy(tZh)).toContain("保存中…");
    expect(busy(tEn)).toContain("Saving…");
    expect(clean(tZh)).toContain("无未保存的修改");
    expect(clean(tEn)).toContain("No unsaved changes");
  });

  it("provider 区 ready 分支：按钮/说明/未配置 key 后缀整体换语言", () => {
    // 插值过的 keyHint 先取成变量：嵌进 depsWith 再进 buildProviderSection 会
    // 顶到 unicorn/max-nested-calls 上限（3）。
    const enHint = tEn("keyDynamicHint");
    const enDeps = depsWith(tEn, {
      data: READY_DATA,
      chosenProvider: SENSENOVA,
      modelOptions: SENSENOVA.models,
      keyHint: enHint,
    });
    const en = textOf(buildProviderSection(enDeps));

    expect(en).toContain("Apply to OCR config");
    expect(en).toContain("Migrate plain-text keys");
    expect(en).toContain("no key configured");
    expect(en).toContain("Keys are read dynamically via get-cred.mjs");

    // 「中文」是语言枚举值本身的自称（刻意不进字典）。textOf 把每层取值用空格拼开，所以按
    // 整枚 token 精确剔除这个自称：漏译里的汉字要么自成 token、要么夹在别的词里，两种都留在
    // 断言范围内。按行剔除会把自称所在那一行的其余内容一起放走，等于把漏译藏进被删的行里。
    const enWithoutSelfName = en
      .split(" ")
      .filter((token) => token !== "中文")
      .join(" ");

    // 剔除后必须还是那张卡：整串被抹空时下面这条 HAN 断言会永远成立，测不出任何漏译。
    expect(enWithoutSelfName).toContain("Apply to OCR config");
    expect(enWithoutSelfName).not.toMatch(HAN);

    const zhHint = tZh("keyScriptMissing");
    const zhDeps = depsWith(tZh, { data: READY_DATA, keyHint: zhHint });
    const zh = textOf(buildProviderSection(zhDeps));

    expect(zh).toContain("应用到 OCR 配置");
    expect(zh).toContain("（未配置 key）");
    expect(zh).toContain("⚠ get-cred 脚本缺失");
  });

  it("provider 区三条降级路径按语言（含宿主没给原因时顶上的那句）", () => {
    const loading = (t: Translate): string => textOf(buildProviderSection(depsWith(t)));

    expect(loading(tZh)).toContain("加载 providers…");
    expect(loading(tEn)).toContain("loading providers…");

    const failed = (t: Translate): string =>
      textOf(buildProviderSection(depsWith(t, { fetchError: REFUSE_REASON })));

    expect(failed(tZh)).toContain("加载 providers 失败：boom（远程面未就绪？重启 dsh 后重试）");
    expect(failed(tEn)).toContain("failed to load providers: boom");

    const degraded = (t: Translate): string =>
      textOf(
        buildProviderSection(
          depsWith(t, {
            data: { ...READY_DATA, source: { status: "settings-unavailable", message: "" } },
          }),
        ),
      );

    expect(degraded(tZh)).toContain("未能从 dsh 配置服务读取 provider 列表：宿主未给出原因");
    expect(degraded(tEn)).toContain("the host gave no reason");

    // 宿主给了原因时原样透出那半句（它已在 host 侧按语言生成，卡片不再翻）
    const withReason = textOf(
      buildProviderSection(
        depsWith(tEn, {
          data: {
            ...READY_DATA,
            source: { status: "settings-unavailable", message: "reason from host" },
          },
        }),
      ),
    );

    expect(withReason).toContain("Could not read the provider list");
    expect(withReason).toContain("reason from host");
  });

  it("设置区：模型四个输入行、自动验证开关与审查参数三行整体换语言", () => {
    const modelDeps = (t: Translate): OcrCardDeps =>
      depsWith(t, {
        data: READY_DATA,
        chosenProvider: SENSENOVA,
        modelOptions: SENSENOVA.models,
      });
    const zhModel = textOf(buildProviderSection(modelDeps(tZh)));

    // 标签钉住「仅 review」这半句：scan 侧没有 --effort（OCR 只把它注册给 review），
    // 标签不写明会让用户以为调它能让扫描更深。
    expect(zhModel).toContain("评审深度 (effort，仅 review)");
    expect(zhModel).toContain("auto — 跟随 OCR 配置");
    expect(zhModel).toContain("medium — 均衡");
    expect(zhModel).toContain("评审语言");
    expect(zhModel).toContain("应用后自动验证");

    const zh = textOf(buildSettingsSection(depsWith(tZh), true, noop));

    expect(zh).toContain("摘要评论条数 (maxComments)");
    expect(zh).toContain("前台等待上限 (foregroundWaitMinutes)");
    expect(zh).not.toContain("运行超时 (foregroundWaitMinutes)");

    const enModel = textOf(buildProviderSection(modelDeps(tEn)));

    expect(enModel).toContain("Review depth (effort, review only)");
    expect(enModel).toContain("auto — follow the OCR config");
    expect(enModel).toContain("medium — balanced");
    expect(enModel).toContain("Verify after applying");
    // 评审语言的两项：value 是写进 config.language 的枚举值、label 是语言自称，
    // 两语下都保持「中文 / English」原样（刻意不进字典，见 ui-messages.ts 头注释）。
    expect(enModel).toContain("中文");
    expect(enModel).toContain("English");
    expect(enModel).toContain("Review language");

    const en = textOf(buildSettingsSection(depsWith(tEn), true, noop));

    expect(en).toContain("Summary comment cap (maxComments)");
    expect(en).toContain("Foreground wait cap (foregroundWaitMinutes)");
    expect(en).toContain("Review parameters");
  });

  it("目录 provider 没有 models 时退回自由输入，不再画禁用空下拉", () => {
    const noModels: NonNullable<OcrCardDeps["chosenProvider"]> = { ...SENSENOVA, models: [] };
    const deps = depsWith(tZh, {
      data: READY_DATA,
      chosenProvider: noModels,
      modelOptions: [],
      effectiveModel: SENSENOVA_MODEL,
    });
    const section = buildProviderSection(deps);

    expect(textOf(section)).toContain("该 provider 没有目录模型列表，可直接输入模型 ID。");

    const modelField = fieldProps(section, "ocrModel");

    expect(modelField?.disabled).toBe(false);
    expect(modelField?.placeholder).toBe("例如 gpt-4o");
    expect(modelField?.value).toBe(SENSENOVA_MODEL);
  });

  it("当前配置行与 provider 标签由字典模板插值（两语各得其所）", () => {
    expect(currentConfigText(tZh, CURRENT)).toBe(
      "当前配置：sensenova / deepseek-v4-flash（动态 key）",
    );
    expect(currentConfigText(tEn, { ...CURRENT, model: "", keyIsDynamic: false })).toBe(
      "Current config: sensenova (⚠ plain-text key, migration recommended)",
    );
    expect(currentConfigText(tZh, { ...CURRENT, model: "", keyIsDynamic: false })).toBe(
      "当前配置：sensenova（⚠ 明文 key，建议迁移）",
    );
    expect(providerOptionLabel(tZh, SENSENOVA)).toBe("Sensenova");
    expect(providerOptionLabel(tZh, XKIRO)).toBe("xkiro（未配置 key）");
    expect(providerOptionLabel(tEn, XKIRO)).toBe("xkiro (no key configured)");
  });
});

describe("admin section", () => {
  it("管理区：MCP 编辑器与 ChatGPT 按钮的双语/禁用/回调", () => {
    let saved = 0;
    let checked = 0;
    let used = 0;
    const base = {
      t: tZh,
      writable: true,
      available: true,
      mcpJson: '{"docs":{"command":"npx"}}',
      mcpReady: true,
      mcpBusy: false,
      mcpMsg: null,
      authOutput: "Logged in as a@b",
      authBusy: false,
      authMsg: null,
      authModel: GPT_MODEL,
      authAccount: "acct-1",
      loginCommand: AUTH_LOGIN_COMMAND,
      onMcpChange: noop,
      onMcpSave: () => {
        saved += 1;
      },
      onAuthModelChange: noop,
      onAuthAccountChange: noop,
      onCheckAuth: () => {
        checked += 1;
      },
      onUseChatGpt: () => {
        used += 1;
      },
    };
    const node = buildAdminSection(base, false);
    const zh = textOf(node);

    expect(zh).toContain("MCP servers");
    expect(zh).toContain("检查登录态");
    expect(zh).toContain(AUTH_LOGIN_COMMAND);
    expect(zh).toContain("Logged in as a@b");
    expect(fieldProps(node, "mcpJson")?.value).toBe(base.mcpJson);
    expect(fieldProps(node, "mcpJson")?.disabled).toBe(false);
    expect(fieldProps(node, "chatGptModel")?.value).toBe(GPT_MODEL);
    expect(fieldProps(node, "chatGptAccount")?.value).toBe("acct-1");

    fieldProps(node, "mcpSave")?.onClick?.();
    fieldProps(node, "authCheck")?.onClick?.();
    fieldProps(node, "chatGptUse")?.onClick?.();

    expect([saved, checked, used]).toStrictEqual([1, 1, 1]);

    // 还没读到当前配置：编辑器与保存都禁用——里面的 "{}" 不是真实配置，保存会整段覆盖。
    const unloaded = buildAdminSection({ ...base, mcpReady: false }, false);

    expect(fieldProps(unloaded, "mcpJson")?.disabled).toBe(true);
    expect(fieldProps(unloaded, "mcpSave")?.disabled).toBe(true);

    const disabled = textOf(buildAdminSection({ ...base, available: false }, false));

    expect(disabled).toContain("不可用");

    const en = textOf(buildAdminSection({ ...base, t: tEn }, false));

    expect(en).not.toMatch(HAN);
    expect(en).toContain("MCP servers");
    expect(en).toContain("Use ChatGPT");
  });
});

/** 随包 launcher 的样本路径（三处断言共用，写三遍就成了会各漂各的期望值）。 */
const BUNDLED_LAUNCHER = "/pkg/bin/ocr.js";
/** PATH 上那份全局安装的样本路径。 */
const PATH_LAUNCHER = "/usr/local/bin/ocr";
/** 探测回执那条的 data-field。 */
const PROBE_RESULT = "probe-result";
/** 传输层失败时那条 TypeError 的消息（替身与断言共用，写两遍就成了各漂各的期望值）。 */
const REFUSAL = "connection refused";

/** host 送来的核对版本样本（不引 lib/cli.ts 的那枚常量：卡片只认载荷，写独立字面量才测得到「读到什么报什么」）。 */
const VIEW_EXPECTED = "1.15.7";
/** 装法那句由 host 组好，卡片只原样显示：这里用一段可辨认的样本。 */
const VIEW_INSTALL = "两条命令任选：brew install open-code-review";
/** 「核对版本」那一行的中文原文（多处断言共用，写几遍就成了各漂各的期望值）。 */
const ZH_VERSION_EXPECTED = "本插件的契约按 ocr 1.15.7 逐条核对";
/** 徽标「来自 PATH」那档短文案（同样多处共用）。 */
const ZH_BADGE_PATH = "ocr 来自 PATH";

/**
 * `OcrBinaryView` 的夹具构造函数。`measuredVersion` 是必填的（null = 还没测过），
 * 逐处手写容易漏成一侧有、一侧没有，集中一处才漂不了。
 *
 * 三个可选键用 `null` 表「宿主没报这一档」（键必须整个缺席，`exactOptionalPropertyTypes`
 * 不许写 `path: undefined`），缺省则给出「PATH 上 brew 装的那一份、按 VIEW_EXPECTED 核对」
 * 这套最常测的形状。
 */
function viewOf(
  over: {
    source?: string;
    path?: string | null;
    channel?: string | null;
    expectedVersion?: string | null;
    measuredVersion?: string | null;
    installHint?: string | null;
  } = {},
): OcrBinaryView {
  const path = over.path === undefined ? PATH_LAUNCHER : over.path;
  const channel = over.channel === undefined ? "brew" : over.channel;
  const expectedVersion = over.expectedVersion === undefined ? VIEW_EXPECTED : over.expectedVersion;
  const installHint = over.installHint === undefined ? VIEW_INSTALL : over.installHint;
  return {
    source: over.source ?? "path",
    ...(path === null ? {} : { path }),
    ...(channel === null ? {} : { channel }),
    ...(expectedVersion === null ? {} : { expectedVersion }),
    ...(installHint === null ? {} : { installHint }),
    measuredVersion: over.measuredVersion ?? null,
  };
}

/** 读取器替身里不参与本组用例的方法：调到即失败（文本相关的用例不该顺手证明别的方法可用）。 */
async function unusedReaderMethod(): Promise<never> {
  throw new Error("unused reader method");
}

/**
 * 读取器替身：按调用次序交出 providers 回包（本组用例只走这一位）。
 */
function readerStub(replies: readonly (() => Promise<Record<string, unknown>>)[]): {
  reader: OcrReader;
  calls: () => number;
} {
  let count = 0;
  const reader: OcrReader = {
    providers: async () => {
      const step = replies[count] ?? (async () => ({}));
      count += 1;
      return step();
    },
    select: unusedReaderMethod,
    migrate: unusedReaderMethod,
    test: unusedReaderMethod,
    probe: unusedReaderMethod,
    mcp: unusedReaderMethod,
    saveMcp: unusedReaderMethod,
    auth: unusedReaderMethod,
    authSelect: unusedReaderMethod,
    chatGpt: unusedReaderMethod,
  };
  return { reader, calls: () => count };
}

describe("外部 CLI 状态行：wire 形状、四档文本与检测回执", () => {
  it("binaryOf 只认 host 送的那三种 source，其余一律「没报」", () => {
    expect(
      binaryOf({
        source: "bundled",
        path: BUNDLED_LAUNCHER,
        channel: "npm",
        expectedVersion: VIEW_EXPECTED,
        measuredVersion: null,
        installHint: VIEW_INSTALL,
      }),
    ).toStrictEqual({
      source: "bundled",
      path: BUNDLED_LAUNCHER,
      channel: "npm",
      expectedVersion: VIEW_EXPECTED,
      measuredVersion: null,
      installHint: VIEW_INSTALL,
    });
    // 空串一律不落键（host 那侧缺字段时给的就是空串）：留着键等于让文案里出现一句空话。
    expect(binaryOf({ source: "path" })).toStrictEqual({
      source: "path",
      measuredVersion: null,
    });
    // 旧宿主不带 measuredVersion：按「没测过」处理，而不是把整行判定作废。
    expect(
      binaryOf({ source: "path", path: PATH_LAUNCHER, measuredVersion: "1.2.3" }),
    ).toStrictEqual({ source: "path", path: PATH_LAUNCHER, measuredVersion: "1.2.3" });
    expect(binaryOf({ source: "weird" })).toBeNull();
    expect(binaryOf(null)).toBeNull();
    expect(binaryOf("bundled")).toBeNull();
  });

  it("四档状态文本（中文那一份逐字对齐行动性最高的两档）", () => {
    expect(binaryStatusText(tZh, viewOf({ source: "bundled", path: BUNDLED_LAUNCHER }))).toContain(
      BUNDLED_LAUNCHER,
    );
    // 装法与版本都在这一行：用户要的是「哪一份、谁装的」，而不是「有一个 ocr」。
    expect(binaryStatusText(tZh, viewOf({ channel: "brew" }))).toContain("brew formula");
    expect(binaryStatusText(tZh, viewOf({ channel: "npm" }))).toContain("npm 全局包");
    expect(binaryStatusText(tZh, viewOf({ channel: null }))).toContain("装法未识别");
    expect(binaryStatusText(tZh, viewOf({ source: "none", path: null }))).toContain("未找到 ocr");
    expect(binaryStatusText(tZh, viewOf({ source: "path" }))).toContain(PATH_LAUNCHER);
    expect(binaryStatusText(tZh, null)).not.toBe(binaryStatusText(tZh, viewOf()));
  });

  it("英文那一份整行不含汉字，且随包/未找到两档各自成话", () => {
    const bundled = binaryStatusText(tEn, viewOf({ source: "bundled", path: BUNDLED_LAUNCHER }));
    const missing = binaryStatusText(tEn, viewOf({ source: "none", path: null }));

    expect(bundled).not.toMatch(HAN);
    expect(missing).not.toMatch(HAN);
    expect(bundled).not.toBe(missing);
  });

  it("版本那一行：没测过只说核对版本，测过再补一句一致/不一致", () => {
    expect(cliVersionText(tZh, viewOf({ measuredVersion: null }))).toBe(ZH_VERSION_EXPECTED);
    expect(cliVersionText(tZh, viewOf({ measuredVersion: "1.15.7" }))).toContain(
      "本机实测 1.15.7，与核对版本一致",
    );

    const diverged = cliVersionText(tZh, viewOf({ measuredVersion: "1.12.13" }));

    expect(diverged).toContain("本机实测 1.12.13");
    expect(diverged).toContain("与核对版本 1.15.7 不一致");
    // 宿主没报或没给核对版本 ⇒ 整行不说（不编一句「版本未知」的结论）。
    expect(cliVersionText(tZh, null)).toBe("");
    expect(cliVersionText(tZh, viewOf({ expectedVersion: null }))).toBe("");
  });

  it("装法那一行只在两条路都没有候选时出现", () => {
    expect(cliInstallText(viewOf({ source: "none", path: null }))).toBe(VIEW_INSTALL);
    // 已装着的时候这句是噪音：那种场合用户要的是版本核对，那一句已经说了。
    expect(cliInstallText(viewOf())).toBe("");
    expect(cliInstallText(null)).toBe("");
  });

  it("状态行把标题、状态文本、版本行、装法与检测按钮画齐", () => {
    const node = buildCliStatusRow(
      depsWith(tZh, { binary: viewOf({ source: "none", path: null }) }),
    );
    const text = textOf(node);

    expect(text).toContain("外部 CLI（ocr）");
    expect(text).toContain("未找到 ocr");
    expect(text).toContain(VIEW_INSTALL);
    expect(text).toContain("本插件的契约按 ocr 1.15.7 逐条核对");
    expect(text).toContain("检测版本");
    expect(fieldProps(node, "probe")).not.toBeNull();
    // 未找到时状态行左侧必须有状态点（色调由 cliStatusTone 单测钉住）：不能只靠一句灰字。
    expect(fieldProps(node, "cli-state")?.className).toContain("dsu-inlineRow");
    expect(cliStatusTone(viewOf({ source: "none", path: null }))).toBe("err");
  });

  it("进行中：按钮文案换成「检测中…」并禁用（防连点起两个 ocr 进程）", () => {
    const node = buildCliStatusRow(depsWith(tZh, { busy: "probe" }));
    const props = fieldProps(node, "probe");

    expect(props?.disabled).toBe(true);
    expect(textOf(node)).toContain("检测中…");
    expect(textOf(fieldProps(node, "probe"))).not.toContain("检测版本");
    expect(progressLabels(node)).toStrictEqual(["检测中…"]);

    const idleRow = buildCliStatusRow(depsWith(tZh, {}));

    expect(progressLabels(idleRow)).toStrictEqual([]);
  });

  it("文案只跟着**自己**那条动作走：探测在飞时「应用」不许读成「应用中…」", () => {
    // 四条动作共用一个在飞旗标（一个传输口 + 一份回执，本就只跑一条），所以「有没有
    // 动作在飞」和「是哪一条」必须分开判——只看布尔，按下「检测版本」就会把「应用」
    // 按钮念成「应用中…」，而什么都没被应用过。
    const probing = buildProviderSection(
      depsWith(tZh, { data: READY_DATA, ready: true, busy: "probe" }),
    );

    expect(textOf(probing)).not.toContain("应用中");
    expect(fieldProps(probing, "apply")?.disabled).toBe(true);

    const applying = buildProviderSection(
      depsWith(tZh, { data: READY_DATA, ready: true, busy: "apply" }),
    );

    expect(textOf(applying)).toContain("应用中");
    expect(progressLabels(applying)).toStrictEqual(["应用中…"]);

    const statusRow = buildCliStatusRow(depsWith(tZh, { busy: "apply" }));

    // 别人在飞时本按钮同样禁用（同一时刻只跑一条），但文案仍是「检测版本」。
    expect(fieldProps(statusRow, "probe")?.disabled).toBe(true);
    expect(textOf(statusRow)).toContain("检测版本");
    expect(textOf(statusRow)).not.toContain("检测中");
  });

  it("回执条：有则按 ok/err 上色，无则整条不画", () => {
    const idle = buildCliStatusRow(depsWith(tZh, {}));

    expect(fieldProps(idle, PROBE_RESULT)).toBeNull();

    const failed = buildCliStatusRow(
      depsWith(tZh, { probeMsg: { ok: false, text: "未取到版本号：x" } }),
    );
    // Callout 是函数组件：树里拿到的是 tone prop，class 由 shared 按 tone 映射。
    const failedProps = fieldProps(failed, PROBE_RESULT);

    expect(failedProps?.tone).toBe("err");
    expect(textOf(failed)).toContain("未取到版本号：x");

    const passed = buildCliStatusRow(depsWith(tEn, { probeMsg: { ok: true, text: "v" } }));

    // 成功回执照设计稿走 LogPanel（原始回执可复制），失败仍走 err Callout。
    expect(fieldProps(passed, PROBE_RESULT)).not.toBeNull();
    expect(textOf(passed)).toContain("v");
    expect(textOf(passed)).toContain(tEn("copy"));
  });

  it("loadCliStatus 只读 ocrBinary 那半，读不到（含没有远程通道）都归成 null", async () => {
    const stub = readerStub([
      async () => ({ ocrBinary: { source: "path", path: PATH_LAUNCHER } }),
      // 宿主没带这个字段（旧 host）与形状不合（域外的 source）都只能算「没报」。
      async () => ({ providers: [] }),
      async () => ({ ocrBinary: { source: "installed" } }),
    ]);

    await expect(loadCliStatus(stub.reader)).resolves.toStrictEqual({
      source: "path",
      path: PATH_LAUNCHER,
      measuredVersion: null,
    });
    await expect(loadCliStatus(stub.reader)).resolves.toBeNull();
    await expect(loadCliStatus(stub.reader)).resolves.toBeNull();
    // 没有可用 Remote 读取器时，三处贡献点共用的状态读取入口返回 null；判断必须集中在入口，不能各写一份。
    await expect(loadCliStatus(undefined)).resolves.toBeNull();
    expect(stub.calls()).toBe(3);
  });

  it("loadCliStatus 传输失败也归成 null（这三处只负责显示，不叠错误条）", async () => {
    const stub = readerStub([
      async () => {
        throw new TypeError(REFUSAL);
      },
    ]);

    await expect(loadCliStatus(stub.reader)).resolves.toBeNull();
  });
});

/** 详情页 subject 的三种形态：这一条只读 kind 和 pkg.name，其余字段按官方形状填齐。
 *  整份 PluginPackageRef 手写而不 as 断言，是为了让宿主加必填字段时这里先编译红。 */
function subjectOf(over: { name: string; kind?: "bundle" | "row" | "item" }): PluginsSubject {
  const kind = over.kind ?? "bundle";
  if (kind === "item") {
    return { kind: "item", id: over.name };
  }
  const pkg: PluginPackageRef = {
    name: over.name,
    installed: true,
    availability: "profile",
    official: false,
    enabled: true,
    rows: [],
  };
  return kind === "bundle"
    ? { kind: "bundle", pkg }
    : { kind: "row", pkg, row: { rowId: "review", moduleName: "ocr-review", enabled: true } };
}

const OWN = "@jayyuen66/dsh-ocr-review";

describe("三处对外贡献：subject 过滤 + 纯渲染", () => {
  it("isOwnSubject 只认本包的 bundle 页与行页", () => {
    expect(isOwnSubject(subjectOf({ name: OWN }))).toBe(true);
    expect(isOwnSubject(subjectOf({ name: OWN, kind: "row" }))).toBe(true);
    // 别人的 bundle / 行：官方契约是「对无话可说的 subject 渲染 null」，这里必须是假。
    expect(isOwnSubject(subjectOf({ name: "@deepseek-ai/dsh-subagent-claude-code" }))).toBe(false);
    expect(isOwnSubject(subjectOf({ name: "other", kind: "row" }))).toBe(false);
    // 官方插件页没有包名可比——少这一道短路就会去读 undefined.name 并整页报错。
    expect(isOwnSubject(subjectOf({ name: "settings", kind: "item" }))).toBe(false);
  });

  it("详情页区块只在行页出现：bundle 页已有设置卡，不再把同一段状态贴第二遍", () => {
    expect(isCliDetailSubject(subjectOf({ name: OWN, kind: "row" }))).toBe(true);
    expect(isCliDetailSubject(subjectOf({ name: OWN }))).toBe(false);
    expect(isCliDetailSubject(subjectOf({ name: OWN, kind: "item" }))).toBe(false);
    expect(isCliDetailSubject(subjectOf({ name: "other", kind: "row" }))).toBe(false);
  });

  it("徽标短文案四档齐全，且英文那份不残留汉字", () => {
    expect(cliBadgeText(tZh, viewOf({ source: "bundled" }))).toBe("ocr 走随包兜底");
    expect(cliBadgeText(tZh, viewOf({ source: "path" }))).toBe(ZH_BADGE_PATH);
    expect(cliBadgeText(tZh, viewOf({ source: "none", path: null }))).toBe("未找到 ocr");
    expect(cliBadgeText(tZh, null)).toBe("ocr 状态未取到");

    for (const status of [
      viewOf({ source: "bundled" }),
      viewOf({ source: "path" }),
      viewOf({ source: "none", path: null }),
      null,
    ] satisfies (OcrBinaryView | null)[]) {
      expect(cliBadgeText(tEn, status)).not.toMatch(HAN);
    }

    // 短文案和整句状态文本共用同一份判断，但必须各说各的话（标题旁边放不下整句）。
    expect(cliBadgeText(tZh, viewOf({ source: "none", path: null }))).not.toBe(
      binaryStatusText(tZh, viewOf({ source: "none", path: null })),
    );
  });

  it("实测过且版本不一致时徽标改口说版本，来源那一档让位", () => {
    expect(cliBadgeText(tZh, viewOf({ measuredVersion: "1.12.13" }))).toBe("ocr 版本不一致");
    // 没测过时不许抢话：那时「不一致」与否根本没有依据。
    expect(cliBadgeText(tZh, viewOf({ measuredVersion: null }))).toBe(ZH_BADGE_PATH);
    expect(cliBadgeText(tZh, viewOf({ measuredVersion: VIEW_EXPECTED }))).toBe(ZH_BADGE_PATH);
    expect(cliBadgeText(tEn, viewOf({ measuredVersion: "1.12.13" }))).not.toMatch(HAN);
  });

  it("buildCliBadge 走 shared Badge，并按档位给语气与状态点", () => {
    const node = buildCliBadge(tZh, viewOf({ source: "bundled" }));

    expect(fieldProps(node, "cli-badge")?.tone).toBe("business");
    // textOf 会把 className/data-field 一起拼进来，所以按「含短文案」断言而不是整串相等。
    expect(textOf(node)).toContain("ocr 走随包兜底");
    expect(textOf(buildCliBadge(tEn, null))).toContain("ocr status unavailable");

    // PATH 是一份能用的外部 CLI：给 ok 语气与状态点，不再伪装成中性来源标签。
    const path = buildCliBadge(tZh, viewOf({ source: "path" }));

    expect(fieldProps(path, "cli-badge")?.tone).toBe("ok");
    expect(fieldProps(path, "cli-badge")?.dot).toBe("ok");
    expect(cliStatusTone(viewOf({ source: "path" }))).toBe("ok");
    expect(cliStatusTone(viewOf({ source: "none", path: null }))).toBe("err");
    expect(cliStatusTone(null)).toBe("mute");

    const diverged = buildCliBadge(tZh, viewOf({ measuredVersion: "1.12.13" }));

    expect(fieldProps(diverged, "cli-badge")?.tone).toBe("warn");
    expect(cliBadgeView(tZh, viewOf({ measuredVersion: "1.12.13" })).dot).toBe("warn");
  });

  it("buildCliSection 画齐标题、状态、版本核对与「版本要去卡片点检测」的指路", () => {
    const node = buildCliSection(tZh, viewOf());

    expect(fieldProps(node, "cli-section")).not.toBeNull();

    const text = textOf(node);

    expect(text).toContain("外部 CLI（ocr）");
    expect(text).toContain(PATH_LAUNCHER);
    expect(text).toContain(ZH_VERSION_EXPECTED);
    expect(text).toContain("检测版本");
    // 详情区同样有状态行：PATH 档是可用状态，状态行存在且色调映射为 ok。
    expect(fieldProps(node, "cli-state")?.className).toContain("dsu-inlineRow");
    expect(cliStatusTone(viewOf())).toBe("ok");

    // 没装时那一句装法要在区块里看得见（详情页是用户读文档之外的第二个入口）。
    const missingZh = textOf(buildCliSection(tZh, viewOf({ source: "none", path: null })));

    expect(missingZh).toContain(VIEW_INSTALL);

    // 那句是 host 按当前语言组好的原文，卡片只原样显示：英文界面下样本也按英文给，
    // 这里断的是「卡片自己那一半文案不带汉字」，不是替 host 翻它给的那句。
    const missingEn = textOf(
      buildCliSection(tEn, viewOf({ source: "none", path: null, installHint: "brew install" })),
    );

    expect(missingEn).not.toMatch(HAN);
  });

  it("buildCliActivation 给缺失说明配上带版本的装法与两个动作", () => {
    const clicked: string[] = [];
    const node = buildCliActivation(
      tZh,
      {
        onOpenDetails: () => {
          clicked.push("details");
        },
        onDismiss: () => {
          clicked.push("dismiss");
        },
      },
      VIEW_INSTALL,
    );

    expect(fieldProps(node, "cli-activation")).not.toBeNull();
    // 装法原文来自 host（带核对版本），卡片不再自己写一遍命令：两处各写一份就会漂成
    // 「卡片教的版本与插件核对的版本不是一版」。
    expect(textOf(node)).toContain(VIEW_INSTALL);

    const details = fieldProps(node, "guide-details");
    const dismiss = fieldProps(node, "guide-dismiss");

    expect(details?.className).toContain("dsu-btn");
    expect(dismiss?.className).toContain("dsu-btn");
    expect(details?.onClick).toBeTypeOf("function");
    expect(dismiss?.onClick).toBeTypeOf("function");

    details?.onClick?.();
    dismiss?.onClick?.();

    expect(clicked).toStrictEqual(["details", "dismiss"]);
    // 英文那份同样不含汉字（指引出现在启用那一刻，是最外侧的可见文本）。
    expect(
      textOf(buildCliActivation(tEn, { onOpenDetails: noop, onDismiss: noop }, "brew install x")),
    ).not.toMatch(HAN);
  });
});

/** 一条探测回执。 */
interface ProbeMsg {
  ok: boolean;
  text: string;
}

/**
 * 跑一次 runApplySelection。回执的着色（`ok`）与文案都在这个函数里定，故两个分支都要过一遍：
 * 带 llmTest 且结论为 false 时回执必须按失败着色，不带 llmTest 时仍算成功并注明未验证。
 */
async function applyOnce(json: unknown): Promise<ProbeRun> {
  const run: ProbeRun = { actions: [], busy: [], messages: [], refreshes: 0 };
  await runApplySelection({
    t: tZh,
    effectiveProvider: "amd",
    effectiveModel: "m",
    post: async (action: string): Promise<Response> => {
      run.actions.push(action);
      // type-escape: 本条只判 post 动作被点过，替身只需 json() 一位；完整 Response（status/headers/body）与判据无关，却被被测代码按官方 Response 消费，故在此收口
      return { json: async () => json } as unknown as Response;
    },
    refresh: async (): Promise<null> => {
      run.refreshes += 1;
      return null;
    },
    setBusy: (next: CardActionKind | null): void => {
      run.busy.push(next);
    },
    setActionMsg: (message: ProbeMsg | null): void => {
      run.messages.push(message);
    },
  });
  return run;
}

describe("应用这条动作：写入成功与验证结论分开判", () => {
  it("select 成功、autoVerify 关着 ⇒ 回执成功，文案注明未验证", async () => {
    const run = await applyOnce({ ok: true });

    expect(run.actions).toStrictEqual(["select"]);
    expect(run.messages).toStrictEqual([
      null,
      { ok: true, text: "已应用：amd / m\n（未自动验证，可点「测试连接」手动验证）" },
    ]);
    expect(run.busy).toStrictEqual(["apply", null]);
    expect(run.refreshes).toBe(1);
  });

  it("select 成功但 llmTest 失败 ⇒ 回执按失败着色，文案保留失败输出", async () => {
    const run = await applyOnce({ ok: true, llmTest: { ok: false, output: "401 unauthorized" } });

    expect(run.messages).toStrictEqual([
      null,
      { ok: false, text: "已应用：amd / m\n✗ ocr llm test 失败：401 unauthorized" },
    ]);
  });

  it("select 成功且 llmTest 通过 ⇒ 回执成功", async () => {
    const run = await applyOnce({ ok: true, llmTest: { ok: true, output: "" } });

    expect(run.messages).toStrictEqual([
      null,
      { ok: true, text: "已应用：amd / m\n✓ ocr llm test 通过" },
    ]);
  });
});

/** runProbe 的落态记录：忙位依次经过哪些值、回执依次写出哪些内容、调的是哪条动作、
 *  载荷被重读了几次。 */
interface ProbeRun {
  actions: string[];
  busy: (CardActionKind | null)[];
  messages: (ProbeMsg | null)[];
  refreshes: number;
}

/**
 * 跑一次 runProbe。`post` 由注入给（与卡片里那条读取器接出来的 `post` 同一个口），
 * 替身只送 runProbe 真读的 json()。`fails` 用来模拟传输层失败。
 */
async function probeOnce(json: unknown, fails = false): Promise<ProbeRun> {
  const run: ProbeRun = { actions: [], busy: [], messages: [], refreshes: 0 };
  await runProbe({
    t: tZh,
    post: async (action: string): Promise<Response> => {
      run.actions.push(action);
      if (fails) {
        throw new TypeError(REFUSAL);
      }
      // type-escape: 失败分支同样只需一个能 await json() 的 Response 替身，其余成员不参与判据，故经 unknown 收成官方类型而不是伪造整份 Response
      return { json: async () => json } as unknown as Response;
    },
    refresh: async (): Promise<null> => {
      run.refreshes += 1;
      return null;
    },
    setBusy: (next: CardActionKind | null): void => {
      run.busy.push(next);
    },
    setProbeMsg: (message: ProbeMsg | null): void => {
      run.messages.push(message);
    },
  });
  return run;
}

describe("检测版本这条动作：动作名、回执文本与忙位回收", () => {
  it("成功带回版本 + 上游 output 时，回执是「版本行 + 原样附上的 output」", async () => {
    const run = await probeOnce({
      ok: true,
      version: "1.12.13",
      output: "npm i -g @alibaba-group/open-code-review@1.15.7",
    });

    // 动作名逐字钉：读取器的 descriptor 改了而卡片没跟上，症状正是「点了没反应」之外的那句报错。
    expect(run.actions).toStrictEqual(["probe"]);
    expect(run.messages).toStrictEqual([
      null,
      { ok: true, text: "ocr 版本：1.12.13\nnpm i -g @alibaba-group/open-code-review@1.15.7" },
    ]);
    // 忙位必须成对：先占位（按钮禁用）再在 finally 里放开，漏第二步就是永久转圈。
    expect(run.busy).toStrictEqual(["probe", null]);
    // 走完一次来回就要重读载荷：否则「刚装上 CLI 立刻点检测」会出现「版本 1.12.13」与
    // 「未找到 ocr」同屏（状态那行还是页面装载时读的）。
    expect(run.refreshes).toBe(1);
  });

  it("只有版本号时不补空行（output 缺席就只写版本行）", async () => {
    const run = await probeOnce({ ok: true, version: "1.12.13" });

    expect(run.messages[1]).toStrictEqual({ ok: true, text: "ocr 版本：1.12.13" });
  });

  it("host 给了换版命令就插在版本行与 output 之间，没给就不许多嘴", async () => {
    const withCommand = await probeOnce({
      ok: true,
      version: "1.12.13",
      changeText: "brew 那条命令：`brew upgrade open-code-review`",
      output: "open-code-review 1.12.13 darwin/arm64",
    });

    expect(withCommand.messages[1]?.text.split("\n")).toStrictEqual([
      "ocr 版本：1.12.13",
      "brew 那条命令：`brew upgrade open-code-review`",
      "open-code-review 1.12.13 darwin/arm64",
    ]);

    // 一致那一档 host 交回空串：多一行「怎么换版」是噪音。
    const without = await probeOnce({ ok: true, version: "1.15.7", changeText: "" });

    expect(without.messages[1]?.text).toBe("ocr 版本：1.15.7");
  });

  it("host 报失败时把原因写进回执，并把 ok 落成假", async () => {
    const run = await probeOnce({ ok: false, reason: "ocr version 超时" });

    expect(run.messages[1]).toStrictEqual({ ok: false, text: "未取到版本号：ocr version 超时" });
    expect(run.busy).toStrictEqual(["probe", null]);
    // 来回成了、只是没取到版本：载荷照样重读（CLI 可能刚被拆掉，那行得跟着改）。
    expect(run.refreshes).toBe(1);
  });

  it("传输层失败也归成一条错误回执，且忙位照样回收", async () => {
    const run = await probeOnce({}, true);

    expect(run.messages[1]?.ok).toBe(false);
    expect(run.messages[1]?.text).toContain("请求失败：");
    expect(run.messages[1]?.text).toContain(REFUSAL);
    expect(run.busy).toStrictEqual(["probe", null]);
    // 请求根本没成：拿不到任何新事实，就不该再发一次 Remote 请求（与 migrate 同一分工）。
    expect(run.refreshes).toBe(0);
  });
});

/** 保存动作的替身：按字段给出 true / false / reject，其余记录到 sinks。
 *  `setTouched` 的实参可能是函数式更新（保存往返期间的新编辑不覆盖），替身照 React
 *  setState 的语义结算：函数就喂入当前值，对象就整体替换。 */
function saveDeps(
  results: Record<string, boolean | Error>,
  touched: Record<string, unknown>,
  sinks: {
    setTouched: (
      next: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>),
    ) => void;
    setSaveError: (message: string | null) => void;
    setSettingsBusy: (value: boolean) => void;
    onSaved?: () => void;
  },
): SaveDraftDeps {
  return {
    t: tZh,
    value: {},
    touched,
    // 本组替身只关心「哪些字段被受理」，越界门禁由卡片层单独覆盖，这里恒为否。
    blocked: false,
    set: (field: string) => {
      // 表里没列出的字段按「宿主受理」处理：本替身只关心被点名的那些。
      const result = results[field] ?? true;
      return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
    },
    ...sinks,
  };
}

describe("saveSettingsDraft：按字段收集受理结果，不是一处失败全丢", () => {
  it("部分字段被拒 ⇒ 只把被拒的留在 touched 上，成功的算已写", async () => {
    // 函数式更新把「卡片此刻的 touched」当 prev：替身的初值就是 saveDeps 收到的那份，
    // 不是别的种子对象——否则 keepNewerEdits 的合并基准就是假的。
    let touchedAfter: Record<string, unknown> = { maxComments: 20, foregroundWaitMinutes: 30 };
    let error: string | null = null;
    let busyAfter: boolean | undefined;
    await saveSettingsDraft(
      saveDeps(
        { maxComments: true, foregroundWaitMinutes: false },
        { maxComments: 20, foregroundWaitMinutes: 30 },
        {
          setTouched: (incoming) => {
            touchedAfter = typeof incoming === "function" ? incoming(touchedAfter) : incoming;
          },
          setSaveError: (message) => {
            error = message;
          },
          setSettingsBusy: (value) => {
            busyAfter = value;
          },
        },
      ),
    );

    // 重试只会重写真正没写到磁盘的那一个；已写入的若留在 touched 上会被重复提交。
    expect(touchedAfter).toStrictEqual({ foregroundWaitMinutes: 30 });
    expect(error).toContain("foregroundWaitMinutes");
    expect(error).not.toContain("maxComments");
    expect(busyAfter).toBe(false);
  });

  it("某个 set 拒绝时其余仍在飞行 ⇒ 等全部 settle，不提前释放 busy", async () => {
    // 比检查点晚两拍才 settle：用 async IIFE 而不是 `new Promise` 手搓挂起态，
    // 后者要一个外部 resolve 变量，测试里只为制造「还在飞行」这一瞬不值得。
    const slow = (async (): Promise<boolean> => {
      await Promise.resolve();
      await Promise.resolve();
      return true;
    })();
    const seen: string[] = [];
    let busyAfter: boolean | undefined;
    const deps: SaveDraftDeps = {
      t: tZh,
      value: {},
      touched: { maxComments: 20, foregroundWaitMinutes: 30 },
      blocked: false,
      set: (field: string) => {
        seen.push(field);
        if (field === "maxComments") {
          return Promise.reject(new Error(REFUSE_REASON));
        }
        return slow;
      },
      setTouched: () => {
        /* 本用例只看 busy 与调用顺序 */
      },
      setSaveError: () => {
        /* 同上 */
      },
      setSettingsBusy: (value) => {
        busyAfter = value;
      },
    };
    const running = saveSettingsDraft(deps);
    // 第一个字段已拒绝，但第二个还没 settle：此时 busy 必须仍是 true，
    // 否则用户能再点保存，对飞行中的那个字段重复写入。
    await Promise.resolve();

    // undefined（从未置真）也要红：只在 finally 里调一次 false 的实现算漏了 busy 位。
    expect(busyAfter).toBe(true);

    await running;

    expect(busyAfter).toBe(false);
    expect(seen).toStrictEqual(["maxComments", "foregroundWaitMinutes"]);
  });

  it("全部受理 ⇒ 清空 touched 且不报错", async () => {
    // 初值与卡片真实的 touched 同源（见上一条用例的说明）。
    let touchedAfter: Record<string, unknown> | null = { maxComments: 20 };
    let error: string | null = "stale";
    await saveSettingsDraft(
      saveDeps(
        { maxComments: true },
        { maxComments: 20 },
        {
          setTouched: (incoming) => {
            touchedAfter = typeof incoming === "function" ? incoming(touchedAfter ?? {}) : incoming;
          },
          setSaveError: (message) => {
            error = message;
          },
          setSettingsBusy: () => {
            /* 本用例不看 busy */
          },
        },
      ),
    );

    expect(touchedAfter).toStrictEqual({});
    expect(error).toBeNull();
  });
});

// ── 写盘成功才重读（跨入口互斥的另一半：落盘后的远端面刷新）────────────────────

/** 只有 chatGpt/mcp/saveMcp 被点名的写盘体用例用：其余成员全是「不该被调用」的哨兵。 */
function stubReader(over: Partial<Pick<OcrReader, "chatGpt" | "mcp" | "saveMcp">>): OcrReader {
  return {
    providers: unusedReaderMethod,
    select: unusedReaderMethod,
    migrate: unusedReaderMethod,
    test: unusedReaderMethod,
    probe: unusedReaderMethod,
    mcp: unusedReaderMethod,
    saveMcp: unusedReaderMethod,
    auth: unusedReaderMethod,
    authSelect: unusedReaderMethod,
    chatGpt: unusedReaderMethod,
    ...over,
  };
}

describe("runChatGptSwitch：写成功才触发 providers 重读", () => {
  it("成功 ⇒ onSaved 一次；拒绝回执与传输失败 ⇒ 不触发；busy 两态都回收", async () => {
    const saved: number[] = [];
    const busyTrail: boolean[] = [];
    const msgs: (string | null)[] = [];
    await runChatGptSwitch({
      reader: stubReader({ chatGpt: async () => ({ ok: true, model: GPT_MODEL }) }),
      t: tZh,
      model: GPT_MODEL,
      setBusy: (value) => {
        busyTrail.push(value);
      },
      setMsg: (message) => {
        msgs.push(message);
      },
      onSaved: () => {
        saved.push(1);
      },
    });

    expect(saved).toStrictEqual([1]);
    expect(busyTrail).toStrictEqual([true, false]);
    expect(msgs).toStrictEqual([null, tZh("chatGptSaved")]);

    // 拒绝回执（判别位 status）：只进消息，不重读。
    await runChatGptSwitch({
      reader: stubReader({
        chatGpt: async () => ({ ok: false, status: 400, error: REFUSE_REASON }),
      }),
      t: tZh,
      model: GPT_MODEL,
      setBusy: (value) => {
        busyTrail.push(value);
      },
      setMsg: (message) => {
        msgs.push(message);
      },
      onSaved: () => {
        saved.push(1);
      },
    });

    expect(saved).toStrictEqual([1]);
    expect(msgs.at(-1)).toContain(REFUSE_REASON);

    // 传输失败：同上，busy 照样回收。
    await runChatGptSwitch({
      reader: stubReader({
        chatGpt: async () => {
          throw new Error(CARRIER_DOWN);
        },
      }),
      t: tZh,
      model: GPT_MODEL,
      setBusy: (value) => {
        busyTrail.push(value);
      },
      setMsg: (message) => {
        msgs.push(message);
      },
      onSaved: () => {
        saved.push(1);
      },
    });

    expect(saved).toStrictEqual([1]);
    expect(busyTrail).toStrictEqual([true, false, true, false, true, false]);
    expect(msgs.at(-1)).toContain(CARRIER_DOWN);
  });
});

describe("runMcpSave：没读成功不写盘；写成功回读盘上现值", () => {
  it('没读成功 ⇒ 不发保存请求（编辑器里的 "{}" 不是真实配置）', async () => {
    const saves: { json: string; revision: string | undefined }[] = [];
    const reloads: number[] = [];
    const msgs: (string | null)[] = [];
    await runMcpSave({
      reader: stubReader({
        saveMcp: async (json, revision) => {
          saves.push({ json, revision });
          return { ok: true, count: 2, revision: "rev-2" };
        },
      }),
      t: tZh,
      json: "{}",
      revision: undefined,
      loaded: false,
      setBusy: () => {
        /* 本用例不看 busy */
      },
      setMsg: (message) => {
        msgs.push(message);
      },
      clearDirty: () => {
        /* 本用例不看 dirty */
      },
      setRevision: () => {
        /* 同上 */
      },
      reload: () => {
        reloads.push(1);
      },
    });

    expect(saves).toStrictEqual([]);
    expect(reloads).toStrictEqual([]);
    expect(msgs).toStrictEqual([tZh("mcpNotLoaded")]);
  });

  it("成功 ⇒ 回读触发、dirty 清零、新基线写回、busy 两态回收", async () => {
    const saves: { json: string; revision: string | undefined }[] = [];
    const reloads: number[] = [];
    const dirtyCleared: number[] = [];
    const revisions: string[] = [];
    const busyTrail: boolean[] = [];
    const msgs: (string | null)[] = [];
    await runMcpSave({
      reader: stubReader({
        saveMcp: async (json, revision) => {
          saves.push({ json, revision });
          return { ok: true, count: 2, revision: "rev-2" };
        },
        mcp: async () => ({ ok: true, json: '{"normalized":true}', revision: "rev-read" }),
      }),
      t: tZh,
      json: MCP_JSON_DRAFT,
      revision: "rev-1",
      loaded: true,
      setBusy: (value) => {
        busyTrail.push(value);
      },
      setMsg: (message) => {
        msgs.push(message);
      },
      clearDirty: () => {
        dirtyCleared.push(1);
      },
      setRevision: (revision) => {
        revisions.push(revision);
      },
      reload: () => {
        reloads.push(1);
      },
    });

    expect(saves).toStrictEqual([{ json: MCP_JSON_DRAFT, revision: "rev-1" }]);
    expect(reloads).toStrictEqual([1]);
    expect(dirtyCleared).toStrictEqual([1]);
    expect(revisions).toStrictEqual(["rev-2"]);
    expect(busyTrail).toStrictEqual([true, false]);
    expect(msgs[1]).toContain(tZh("mcpSaved"));
  });

  it("拒绝回执与传输失败 ⇒ 不回读、不新基线；拒绝时 dirty 也不清", async () => {
    const reloads: number[] = [];
    const dirtyCleared: number[] = [];
    const busyTrail: boolean[] = [];
    const msgs: (string | null)[] = [];
    const refused = runMcpSave({
      reader: stubReader({
        saveMcp: async () => ({ ok: false, status: 400, error: "baseline drift" }),
      }),
      t: tZh,
      json: "{}",
      revision: "rev-1",
      loaded: true,
      setBusy: (value) => {
        busyTrail.push(value);
      },
      setMsg: (message) => {
        msgs.push(message);
      },
      clearDirty: () => {
        dirtyCleared.push(1);
      },
      setRevision: () => {
        /* 本用例不看基线 */
      },
      reload: () => {
        reloads.push(1);
      },
    });
    const carrier = runMcpSave({
      reader: stubReader({
        saveMcp: async () => {
          throw new Error(CARRIER_DOWN);
        },
      }),
      t: tZh,
      json: "{}",
      revision: "rev-1",
      loaded: true,
      setBusy: (value) => {
        busyTrail.push(value);
      },
      setMsg: (message) => {
        msgs.push(message);
      },
      clearDirty: () => {
        dirtyCleared.push(1);
      },
      setRevision: () => {
        /* 本用例不看基线 */
      },
      reload: () => {
        reloads.push(1);
      },
    });
    await refused;
    await carrier;

    expect(reloads).toStrictEqual([]);
    expect(dirtyCleared).toStrictEqual([]);
    expect(busyTrail).toStrictEqual([true, true, false, false]);

    // 两条保存各自先置 null 提示：过滤后再按顺序断言拒因。
    const texts = msgs.filter((message): message is string => message !== null);

    expect(texts.at(0)).toContain("baseline drift");
    expect(texts.at(1)).toContain(CARRIER_DOWN);
  });
});

describe("configWritesBusy 与 settingsBusy 的禁用面", () => {
  const adminBase = {
    available: true,
    mcpJson: MCP_JSON_DRAFT,
    mcpReady: true,
    mcpBusy: false,
    mcpMsg: null,
    authOutput: null,
    authBusy: false,
    authMsg: null,
    authModel: GPT_MODEL,
    authAccount: "",
    loginCommand: AUTH_LOGIN_COMMAND,
    onMcpChange: () => {
      /* 本用例只看禁用位 */
    },
    onMcpSave: () => {
      /* 同上 */
    },
    onAuthModelChange: () => {
      /* 同上 */
    },
    onAuthAccountChange: () => {
      /* 同上 */
    },
    onCheckAuth: () => {
      /* 同上 */
    },
    onUseChatGpt: () => {
      /* 同上 */
    },
  };

  it("configWritesBusy：任一写入口在飞，其余入口的按钮与编辑器全部禁用", () => {
    const admin = buildAdminSection({ ...adminBase, t: tZh, writable: true }, true);

    expect(fieldProps(admin, "mcpJson")?.disabled).toBe(true);
    expect(fieldProps(admin, "mcpSave")?.disabled).toBe(true);
    expect(fieldProps(admin, "authCheck")?.disabled).toBe(true);
    expect(fieldProps(admin, "chatGptAccount")?.disabled).toBe(true);
    expect(fieldProps(admin, "chatGptModel")?.disabled).toBe(true);
    expect(fieldProps(admin, "chatGptUse")?.disabled).toBe(true);

    const provider = buildProviderSection(
      depsWith(tZh, { data: READY_DATA, ready: true, configWritesBusy: true }),
    );

    expect(fieldProps(provider, "apply")?.disabled).toBe(true);
    expect(fieldProps(provider, "test")?.disabled).toBe(true);
    expect(fieldProps(provider, "migrate")?.disabled).toBe(true);
    expect(fieldProps(provider, "ocrProvider")?.disabled).toBe(true);
    expect(fieldProps(provider, "ocrModel")?.disabled).toBe(true);
  });

  it("busy 在飞 ⇒ 夹具的 configWritesBusy 同源推导为真（旧行为不漂移）", () => {
    const probing = buildProviderSection(
      depsWith(tZh, { data: READY_DATA, ready: true, busy: "probe" }),
    );

    expect(fieldProps(probing, "apply")?.disabled).toBe(true);
  });

  it("settingsBusy：设置与扫描字段在保存期间冻结；空闲与不可写的既有语义不变", () => {
    const touchedFields: string[] = [];
    const setField = (field: string): void => {
      touchedFields.push(field);
    };
    const frozen = buildSettingsSection(depsWith(tZh, { settingsBusy: true }), true, setField);

    expect(fieldProps(frozen, "maxComments")?.disabled).toBe(true);
    expect(fieldProps(frozen, "foregroundWaitMinutes")?.disabled).toBe(true);
    expect(fieldProps(frozen, "ocrConfigPath")?.disabled).toBe(true);

    const scan = buildScanSection(depsWith(tZh, { settingsBusy: true }), true, setField);

    expect(fieldProps(scan, "scanMaxTokens")?.disabled).toBe(true);
    expect(fieldProps(scan, "scanConcurrency")?.disabled).toBe(true);

    const open = buildSettingsSection(depsWith(tZh, {}), true, setField);

    expect(fieldProps(open, "maxComments")?.disabled).toBe(false);

    // 不可写照旧禁用（与 settingsBusy 无关的那一支仍生效）。
    const readOnlyCard = buildSettingsSection(depsWith(tZh, {}), false, setField);

    expect(fieldProps(readOnlyCard, "maxComments")?.disabled).toBe(true);
  });
});

describe("saveSettingsDraft 补充：onSaved 与保存窗口内的新编辑", () => {
  it("全部受理 ⇒ onSaved 一次；已提交键摘除、窗口内的新编辑保留", async () => {
    // touched 快照演的是「settle 时刻」的状态：maxComments 在保存窗口内被改成 24
    // （未冻结控件/另一客户端），foregroundWaitMinutes 没动；effort 是本轮提交之外的新编辑。
    let touchedAfter: Record<string, unknown> = {
      maxComments: 24,
      foregroundWaitMinutes: 30,
      effort: "high",
    };
    let savedCalls = 0;
    await saveSettingsDraft(
      saveDeps(
        { maxComments: true, foregroundWaitMinutes: true },
        { maxComments: 20, foregroundWaitMinutes: 30 },
        {
          setTouched: (incoming) => {
            touchedAfter = typeof incoming === "function" ? incoming(touchedAfter) : incoming;
          },
          setSaveError: () => {
            /* 本用例不看错误位 */
          },
          setSettingsBusy: () => {
            /* 本用例不看 busy */
          },
          onSaved: () => {
            savedCalls += 1;
          },
        },
      ),
    );

    // 提交值 20 已落盘摘除（显示回落快照）；窗口内改的 24 与提交之外的新键保住。
    expect(touchedAfter).toStrictEqual({ maxComments: 24, effort: "high" });
    expect(savedCalls).toBe(1);
  });

  it("部分被拒 ⇒ 被拒键按提交值保留（重试写当初那份）；窗口内的新编辑不丢", async () => {
    let touchedAfter: Record<string, unknown> = { maxComments: 24, foregroundWaitMinutes: 31 };
    await saveSettingsDraft(
      saveDeps(
        { maxComments: true, foregroundWaitMinutes: false },
        { maxComments: 20, foregroundWaitMinutes: 30 },
        {
          setTouched: (incoming) => {
            touchedAfter = typeof incoming === "function" ? incoming(touchedAfter) : incoming;
          },
          setSaveError: () => {
            /* 本用例不看错误位 */
          },
          setSettingsBusy: () => {
            /* 本用例不看 busy */
          },
        },
      ),
    );

    expect(touchedAfter).toStrictEqual({ foregroundWaitMinutes: 30, maxComments: 24 });
  });
});

describe("document 桩的进出平衡（文件收尾）", () => {
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("桩存活到文件末尾", () => {
    expect(globalThis.document).toBe(stubDocument);
  });
});
