// lib/provider-projection.ts —— 纯投影：settings 命名空间的解析值 → 本包要的 provider 形状。
//
// 为什么从 lib/ocr-config.ts 拆出来：这一层只认得「settings 那条值长什么样」，不认得
// ctx.settings 也不认得 credentials 通道（门面与降级状态在 lib/provider-source.ts），更不认得
// 外部 ocr CLI 的 config.json（在 lib/config-store.ts）。读取时宽容的判据（形状不合的条目整条
// 丢弃，卡片要能打开让用户去修）与「通道在不在」是两件事。分层依据就是
// 上面那条：**本层不认 ctx、不认 credentials、不认 config.json**，只做纯形状投影。
//
// 安全规则和 lib/ocr-config.ts 一致：投影只搬形状，`apiKeyEnv` 是凭据 ref 的名字而不是 key 的值，
// 本模块不读任何凭据，返回值里也不会出现 key。

import { fieldOf, isRecord } from "@jayyuen66/dsh-plugin-shared/tool";

/** llm-pi-ai 命名空间里 provider 表的字段名。导出给 lib/provider-source.ts：读取时判断
 *  「命名空间里有 providers 表吗」用的是同一张表，两处各写一份字面量迟早会不一致。 */
export const PROVIDERS_FIELD = "providers";

/** provider 的 baseURL 里出现空白或控制字符：URL 解析器会直接忽略换行/制表符、
 *  把空格编码进路径，畸形串因此可能变形后通过，故先按原文拒绝。 */
const RAW_SPACE_OR_CONTROL = /[\p{Cc} ]/u;

/** 可写进 config.json `api_key_cmd` 的凭据 ref 名（config-store.ts 的构造与反解共用这一枚）。
 *  收紧到「大写 + 数字 + 下划线」有两层理由：OCR 侧凭据惯例大写；把真实 key 误填进
 *  `apiKeyEnv` 时它不会被当作 ref 送进凭据查询、也不会在失败文案里被原样回显。 */
export const CREDENTIAL_ENV_KEY = /^[A-Z0-9_]+$/u;

/** 宿主 provider 目录（`ctx.llm.listConfigurableProviders()`）里本包用到的默认值。
 *  目录本身是宿主对「装了什么 catalog」的回答；settings 值里省略 baseURL 的目录项
 *  靠 `defaultBaseURL` 才画得出可用行。 */
export interface ProviderDefault {
  provider: string;
  displayName: string;
  settingsNs: string;
  /** 宿主目录交出的 section 内路径：pi-ai 字典是 `["providers", <provider>]`，
   *  provider row（整份 section 就是 profile）是 `[]`。旧宿主/旧夹具不交时按 pi-ai
   *  字典处理（由 provider-source 侧只对显式 `[]` 启用 row 投影）。 */
  settingsPath?: readonly string[];
  defaultBaseURL?: string;
}

/** provider 的单个模型（settings 值里的形状，多余字段上游加了也不影响）。 */
export interface DshModel {
  id: string;
  name: string;
}

/** settings 的 llm-pi-ai.value.providers 里一条 provider 投影出的本包需要的字段。 */
export interface DshProvider {
  name: string;
  displayName: string;
  /** 该 provider 的 key 在凭据服务里的 ref 名（apiKeyEnv）；未声明为 null。 */
  apiKeyEnv: string | null;
  /** 声明了但语法不过白名单的原始 ref（如小写 `myKey`）：select 时据此给出
   *  「改成大写」的可读错误，而不是把「声明了但非法」谎报成「未声明」。 */
  apiKeyEnvInvalid: string | null;
  /** OCR config 的 protocol 值（由下面的映射表从 llm-pi-ai 的 `api` 算出；表外
   *  值原样透传，由 apply 侧白名单拒绝——绝不静默降级成 openai）。 */
  protocol: string;
  baseURL: string;
  models: DshModel[];
}

/**
 * llm-pi-ai 的 `api` 协议 → OCR config 的 `protocol` 映射。
 *
 * 两侧枚举的对照（dsh packages/llm/llm-pi-ai/src/provider.ts 的 PROTOCOLS
 * 对 OCR config_cmd.go 的 "Protocol values: anthropic, anthropic-bedrock,
 * openai, openai-responses"）：openai-completions 与 OCR 的 openai 是同一条
 * OpenAI Chat Completions 线协议；anthropic-messages 即 OCR 的 anthropic。
 * rc.2 新增的 google-generative-ai 不在下表：OCR 1.13.10 的 protocol 白名单没有
 * Gemini 原生协议，这一档落进「表外值」由写侧拒绝，不静默降级成 openai。
 * 此前「非 openai-responses 一律 openai」的二值映射会把 anthropic-messages 的
 * 端点按 OpenAI 线协议打出去——select 成功、OCR 调不通。表外值透传，让
 * renderSelectedConfig 的白名单给出可读错误。
 */
/** Map 而非对象字面量：查表键来自用户可写的 settings 值，对象会继承 Object.prototype，
 *  于是 api="constructor" 取到 Object 这个构造函数、"__proto__" 取到 Object.prototype，
 *  `?? api` 那条原样透传的兜底就失效了——protocol 被写成函数或对象，直接违反 `DshProvider.protocol
 *  的 string 声明，还会让 apply 侧的白名单错误文案里出现 "function toString() { [native
 *  code] }"。Map.get 不查原型链，这两类键安全 miss 并落回「原样透传」这条正路。
 *  对 provider 名的同款防护见文件下方的 UNUSABLE_PROVIDER_NAMES。 */
const OCR_PROTOCOL_BY_API: ReadonlyMap<string, string> = new Map([
  ["openai-completions", "openai"],
  ["openai-responses", "openai-responses"],
  ["anthropic-messages", "anthropic"],
]);

/** 不能落进 config.json `custom_providers.<name>` 的 provider 名：`__proto__` 在普通对象
 *  上是 setter（赋值被静默忽略、写入凭空丢失），`constructor` / `prototype` 是继承属性
 *  名，和写入侧的普通对象赋值组合起来都不是普通的自有键。空名字和全空白由 trim 那一条单独拦住。 */
const UNUSABLE_PROVIDER_NAMES: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** 1.13.3 的 `validateProviderName` 的规则：按点号分出来的段不能为空或全空白。 */
function isUsableProviderName(name: string): boolean {
  if (UNUSABLE_PROVIDER_NAMES.has(name)) {
    return false;
  }
  return name.split(".").every((segment) => segment.trim() !== "");
}

/** 对象/数组形态的 `api` 的透传标记：可读，但绝不会被误认成任何合法协议名。 */
const API_UNREADABLE = "[unreadable]";

/**
 * settings 里的 `api` 字段 → 协议查表用的键；「未声明」以 null 表达。
 *
 * 四种形态必须分开，否则畸形声明会被静默降级成「能用的」配置：
 *   - 没有声明（undefined / null）⇒ null，交给 llm-pi-ai 的 openai-completions 默认行为；
 *   - 字符串 ⇒ trim 后原样，**含空串**（表外值原样透传，由写侧白名单拒绝——显式
 *     `api: ""` 在上游同样不会走 `??` 的默认值，替它补默认值等于把畸形的声明改写成可用配置）；
 *   - 数字 / 布尔 ⇒ String()，同样落进「表外值」这条正路；
 *   - 对象 / 数组 ⇒ 固定标记。用 String(raw) 会走 Object.prototype.toString 得到
 *     "[object Object]"，那既无信息量又看着像协议名；显式标记更能说明「这里读不出来」。
 */
function apiKeyOf(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw === "string") {
    return raw.trim();
  }
  if (typeof raw === "number" || typeof raw === "boolean") {
    return String(raw);
  }
  return API_UNREADABLE;
}

/** 原始 model 对象 → DshModel（缺 id 视为无效，返回 null）。 */
function modelFromRaw(modelRaw: unknown): DshModel | null {
  if (!isRecord(modelRaw)) {
    return null;
  }
  const rec = modelRaw;
  // id / name 统一 trim：全空白 id 会作为 `--model "  "` 传给外部 CLI，全空白 name 会
  // 覆盖本来有效的 id，而 `!id` 判空挡不住任何一种。
  const id = typeof rec["id"] === "string" ? rec["id"].trim() : "";
  if (!id) {
    return null;
  }
  const name = typeof rec["name"] === "string" ? rec["name"].trim() : "";
  return { id, name: name === "" ? id : name };
}

/** baseURL 的可用形态：http(s)、有主机、无内嵌凭据。
 *
 *  只用前缀正则（此前的 `/^https?:\/\//`）放行了 `https://`（无主机）、内嵌
 *  `user:pass@` 的地址与含换行/空白的串：内嵌凭据会把明文密码写进 OCR config.json，
 *  其余形态把故障拖到 OCR 调用期才暴露。`new URL` 能拒掉无主机与空白主机，
 *  但会**静默吃掉**换行/制表符并把空格编码进路径，所以原文里先禁空白与控制字符。 */
function isAcceptableBaseUrl(value: string): boolean {
  if (RAW_SPACE_OR_CONTROL.test(value)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  // http(s) 解析成功即已带主机（`https://`、`https:///` 这类直接抛 Invalid URL），
  // 故不再单判 hostname；内嵌 userinfo 才会把明文凭据带进 config.json。
  return parsed.username === "" && parsed.password === "";
}

/** settings 里的 baseURL 为空时用目录默认值补齐；两者都不合格就返回 null。 */
function baseUrlOf(rawBaseURL: unknown, fallback?: string): string | null {
  const raw = typeof rawBaseURL === "string" ? rawBaseURL.trim() : "";
  const baseURL = raw === "" ? (fallback ?? "").trim() : raw;
  return baseURL !== "" && isAcceptableBaseUrl(baseURL) ? baseURL : null;
}

/** 原始 provider 对象 → DshProvider（缺 baseURL 或形状不合视为无效，返回 null）。 */
function providerFromRaw(name: string, raw: unknown, defaultBaseURL?: string): DshProvider | null {
  if (!isRecord(raw)) {
    return null;
  }
  const entry = raw;
  // 凭据 ref 名按写入侧同一份白名单统一处理：非法形态置为 null，provider 仍然保留，让用户能在 settings
  // 修复；否则真实 key 误填进这个字段会被当作 ref 查询，并在失败文案里原样回显。
  const rawApiKeyEnv = typeof entry["apiKeyEnv"] === "string" ? entry["apiKeyEnv"].trim() : "";
  const apiKeyEnv = CREDENTIAL_ENV_KEY.test(rawApiKeyEnv) ? rawApiKeyEnv : null;
  const apiKeyEnvInvalid = apiKeyEnv === null && rawApiKeyEnv !== "" ? rawApiKeyEnv : null;
  // `api` 的「未声明」与「类型就不对 / 显式空串」必须分开：前者按 llm-pi-ai 的
  // `request.api ?? 'openai-completions'`（discovery.ts 里那一句）取到 openai；后两者
  // 字符串化后**原样透传**，让写侧白名单给出可读错误。此前空串也被兜成 ""→openai，
  // 显式写坏 `api: ""` 的 provider 会静默降级成 OpenAI 线协议——正是本文件批评过的
  // 「select 成功、OCR 调不通」。
  const api = apiKeyOf(entry["api"]);
  const protocol = api === null ? "openai" : (OCR_PROTOCOL_BY_API.get(api) ?? api);
  // baseURL 同样 trim，而且必须是可用的 http(s) URL（判据见 isAcceptableBaseUrl）：
  // 故障在读侧就暴露，不是延到 OCR 调用期。读侧宽容的落法是整条丢弃（卡片照常打开，
  // 用户去 settings 修），不是替用户猜一个修正值。
  const baseURL = baseUrlOf(entry["baseURL"], defaultBaseURL);
  if (baseURL === null) {
    return null;
  }
  // 「models 未声明（缺省/显式空数组）」与「声明了但形状不对/每条都无效」必须分开：
  // 后两种若也透传成 models=[]，写侧对空 models 是「任意 model 放行」，model 白名单
  // 就被畸形声明绕开。读侧对它们整条丢弃。
  const modelsField = entry["models"];
  if (modelsField !== undefined && modelsField !== null && !Array.isArray(modelsField)) {
    return null;
  }
  const modelsRaw = Array.isArray(modelsField) ? modelsField : [];
  const models = modelsRaw
    .map((model) => modelFromRaw(model))
    .filter((model): model is DshModel => model !== null);
  if (modelsRaw.length > 0 && models.length === 0) {
    return null;
  }
  // displayName 和 id/name/baseURL 用同一条 trim 规则：全空白也是真值，会顶掉本来可以回退的
  // provider 名，设置卡上渲染成空白项。
  const displayName = typeof entry["displayName"] === "string" ? entry["displayName"].trim() : "";
  return {
    name,
    displayName: displayName === "" ? name : displayName,
    apiKeyEnv,
    apiKeyEnvInvalid,
    protocol,
    baseURL,
    models,
  };
}

/**
 * settings 命名空间解析值 → provider 列表（纯投影，不含任何 key 值）。
 * 上游形状（settings 里 llm-pi-ai.providers.<name>）：
 *   { displayName?, apiKeyEnv?, api: openai-completions|openai-responses|anthropic-messages|google-generative-ai,
 *     baseURL, models?: [{id,name,…}] }
 * 形状不合的条目整条丢弃（读侧宽容：卡片要能打开让用户去修），写侧才 fail-loud。
 */
export function providersFromSettingsValue(
  value: unknown,
  defaults: readonly ProviderDefault[] = [],
  /** 由 provider row 生效的 route 名：宿主按 entry 顺序让后声明者胜，字典里可能仍有
   *  同名旧条目。调用方必须把这一组排除，否则卡片会读错 section。 */
  skip: ReadonlySet<string> = new Set(),
): DshProvider[] {
  const providers = fieldOf(value, PROVIDERS_FIELD);
  if (!isRecord(providers)) {
    return [];
  }
  const out: DshProvider[] = [];
  for (const [name, raw] of Object.entries(providers).filter(
    ([providerName]) => !skip.has(providerName),
  )) {
    // provider 名是写侧落 `custom_providers.<name>` 的键：空名/全空白名、原型链危险键
    // 与 1.13.3 拒绝的空点号分段在投影层整条丢弃（写侧对普通对象赋值，
    // "__proto__" 是 setter、写进去会凭空丢失）。
    const usable = isUsableProviderName(name);
    const fallback = defaults.find((entry) => entry.provider === name);
    const parsed = usable ? providerFromRaw(name, raw, fallback?.defaultBaseURL) : null;
    if (parsed !== null) {
      out.push(parsed);
    }
  }
  // 保持命名空间里的声明顺序稳定——对常规键成立；整数样键（"2"、"1"）例外，JS 引擎
  // 按数值升序枚举它们、排在字符串键之前，与 settings 里的书写顺序可能不一致。若某个
  // 下游取「首个 provider 当默认」，整数样命名可能选到声明顺序之外的那条；这是
  // Object.entries 的枚举契约，不在投影层重排。
  return out;
}
/**
 * 单 provider 命名空间（`llm-deepseek-api-key` 这类整个 section 就是一份 profile）→ DshProvider。
 *
 * 与 pi-ai 的 `providers.<name>` 表不同，这里没有外层桶；`settingsPath: []` 就是宿主
 * 目录对它的声明。`models` 既可能是对象数组（DeepSeek 的 catalog model）也可能是字符串，
 * 两种都按 id 归一；空数组留给卡片走自由输入，不伪造模型列表。
 */
export function providerFromProfile(value: unknown, profile: ProviderDefault): DshProvider | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawApiKeyEnv = typeof value["apiKeyEnv"] === "string" ? value["apiKeyEnv"].trim() : "";
  const apiKeyEnv = CREDENTIAL_ENV_KEY.test(rawApiKeyEnv) ? rawApiKeyEnv : null;
  const apiKeyEnvInvalid = apiKeyEnv === null && rawApiKeyEnv !== "" ? rawApiKeyEnv : null;
  const baseURL = baseUrlOf(value["baseURL"], profile.defaultBaseURL);
  if (baseURL === null) {
    return null;
  }
  const modelsRaw = value["models"];
  const models = (Array.isArray(modelsRaw) ? modelsRaw : []).flatMap((model) => {
    if (typeof model === "string") {
      return model.trim() === "" ? [] : [{ id: model.trim(), name: model.trim() }];
    }
    const parsed = modelFromRaw(model);
    return parsed === null ? [] : [parsed];
  });
  const displayName = typeof profile.displayName === "string" ? profile.displayName.trim() : "";
  return {
    name: profile.provider,
    displayName: displayName === "" ? profile.provider : displayName,
    apiKeyEnv,
    apiKeyEnvInvalid,
    // DeepSeek 的官方 route 走 OpenAI Chat Completions；路线目录不声明协议时按这条。
    protocol: "openai",
    baseURL,
    models,
  };
}

/**
 * 通用 provider row（`settingsPath: []`、整份 section 就是 pi-ai profile）→ DshProvider。
 *
 * 与 DeepSeek 单 section 的区别是**协议不能写死**：provider row 的 profile 允许 `api`
 * 声明，按与 pi-ai 字典同一张映射表换算；未声明时才是 pi-ai 的 openai-completions 默认。
 * 字段归一（baseURL 校验、apiKeyEnv 白名单、models 形状）全部复用 `providerFromRaw`，
 * 避免两条投影各写一套判据。displayName 优先取目录的标签（catalog 行常把它放在目录里），
 * profile 自己写了的非空值仍优先。
 */
export function providerFromRow(value: unknown, profile: ProviderDefault): DshProvider | null {
  const parsed = providerFromRaw(profile.provider, value, profile.defaultBaseURL);
  if (parsed === null) {
    return null;
  }
  const fallbackDisplayName =
    typeof profile.displayName === "string" ? profile.displayName.trim() : "";
  return {
    ...parsed,
    displayName:
      parsed.displayName === profile.provider && fallbackDisplayName !== ""
        ? fallbackDisplayName
        : parsed.displayName,
  };
}
