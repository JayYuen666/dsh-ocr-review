// SPDX-License-Identifier: Apache-2.0
// OCR CLI 运行时能力探测。
//
// 版本号只能说明发布时间，不能证明当前二进制仍保留某个旗标或配置键；插件需要在
// 实际读到对应命令帮助、配置键清单或模型清单时，才把未发布能力视为可用。无法取得
// 证据时由 detect 返回 null（未探测），不要把“旧版本不支持”和“探测失败”混为同一个
// false；resolve 仅在版本精确匹配已核实基线时，用基线补齐缺失证据。

export type CapabilitySupport = boolean | null;

export interface OcrCapabilityFlags {
  readonly authStatusAccount: CapabilitySupport;
  readonly delegateRuleScope: CapabilitySupport;
  readonly delegateRuleBackground: CapabilitySupport;
  readonly delegateRuleBackgroundFile: CapabilitySupport;
  readonly delegateRuleExclude: CapabilitySupport;
  readonly delegateRuleMaxGitProcs: CapabilitySupport;
  readonly scanBranch: CapabilitySupport;
  readonly configMaxRetries: CapabilitySupport;
  readonly claudeFivePointSixModel: CapabilitySupport;
}

export interface OcrCapabilityReport extends OcrCapabilityFlags {
  readonly version: string | null;
}

export interface DetectOcrCapabilitiesInput {
  readonly version?: string | null;
  readonly authStatusHelp?: string | null;
  readonly delegateRuleHelp?: string;
  readonly scanHelp?: string;
  readonly configOutput?: string;
  readonly modelOutput?: string;
}

const LINE_BREAK_PATTERN = /\r?\n/u;
const CONFIG_SECTIONS = ["Supported keys:", "Provider fields:"] as const;
const MAX_RETRIES_PATTERN = /(?:^|[\s,{"])max_retries(?=$|[\s,:"'])/u;
const CLAUDE_FIVE_POINT_SIX_PATTERN =
  /(?:^|[^a-z0-9])claude(?:[-_](?:sonnet|opus|haiku))?[-_]5[._-]6(?=$|\D)/iu;

type CapabilityKey = keyof OcrCapabilityFlags;
type ConfigSection = (typeof CONFIG_SECTIONS)[number] | null;

/** 本机已核实的 1.15.1 能力基线；仅用于有效探测文本缺失时的已知事实兜底。 */
export const OCR_1_15_1_CAPABILITIES: OcrCapabilityFlags = {
  authStatusAccount: true,
  delegateRuleScope: true,
  delegateRuleBackground: true,
  delegateRuleBackgroundFile: true,
  delegateRuleExclude: true,
  delegateRuleMaxGitProcs: true,
  scanBranch: false,
  configMaxRetries: false,
  claudeFivePointSixModel: false,
};

/** 1.15.2 新增全局与 provider 级重试配置、Claude 5.6 模型标识和 config unset 支持。 */
export const OCR_1_15_2_CAPABILITIES: OcrCapabilityFlags = {
  ...OCR_1_15_1_CAPABILITIES,
  configMaxRetries: true,
  claudeFivePointSixModel: true,
};

/** 1.15.6 未新增 CLI 旗标或配置能力；精确版本基线继承 1.15.2。 */
export const OCR_1_15_6_CAPABILITIES: OcrCapabilityFlags = {
  ...OCR_1_15_2_CAPABILITIES,
};

/** 1.15.7 未新增 CLI 旗标或配置能力；精确版本基线继承 1.15.6。 */
export const OCR_1_15_7_CAPABILITIES: OcrCapabilityFlags = {
  ...OCR_1_15_6_CAPABILITIES,
};

function isCapabilityKey(value: string): value is CapabilityKey {
  return value in OCR_1_15_2_CAPABILITIES;
}

const COBRA_FLAG_NAME = /[A-Za-z0-9][A-Za-z0-9-]*/u;
const COBRA_FLAG_DEFINITION = new RegExp(
  String.raw`^[ \t]+(?:-[A-Za-z0-9],[ \t]+)?--(${COBRA_FLAG_NAME.source})` +
    String.raw`(?:=[^\s]*)?` +
    String.raw`(?:` +
    String.raw`[ \t]+[A-Za-z0-9_][\w.-]*[ \t]{2,}\S.*` +
    String.raw`|[ \t]{2,}\S.*` +
    String.raw`|[ \t]+[A-Za-z0-9_][\w.-]*$` +
    String.raw`)?$`,
  "u",
);
const COBRA_EQUALS_FLAG = new RegExp(
  String.raw`^[ \t]+(?:-[A-Za-z0-9],[ \t]+)?--(${COBRA_FLAG_NAME.source})=[^\s]*$`,
  "u",
);

/** 解析 Cobra 帮助中的长旗标定义；说明文字和命令示例不会被当成注册行。 */
export function hasCliFlag(helpText: string, flag: string): boolean {
  return helpText.split(LINE_BREAK_PATTERN).some((line) => {
    const match = line.match(COBRA_FLAG_DEFINITION) ?? line.match(COBRA_EQUALS_FLAG);
    return match?.[1] === flag.slice(2);
  });
}

function helpEvidence(helpText: string | null | undefined): string | null {
  if (helpText === undefined || helpText === null || helpText.trim() === "") {
    return null;
  }
  return helpText;
}

function configSection(line: string): ConfigSection {
  for (const heading of CONFIG_SECTIONS) {
    if (line.startsWith(heading)) {
      return heading;
    }
  }
  return null;
}

function appendConfigValues(keys: Set<string>, values: string[], section: ConfigSection): void {
  if (section === null) {
    return;
  }
  for (const rawLine of values) {
    for (const rawValue of rawLine.split(",")) {
      const value = rawValue.trim();
      if (value !== "") {
        keys.add(section === "Provider fields:" ? `providers.<name>.${value}` : value);
      }
    }
  }
}

/** 从 `ocr config set` 报错或配置输出中提取上游列出的配置键。 */
export function parseConfigSupportedKeys(configOutput: string): ReadonlySet<string> {
  const keys = new Set<string>();
  let section: ConfigSection = null;
  let values: string[] = [];

  const flush = (): void => {
    appendConfigValues(keys, values, section);
    values = [];
  };

  for (const line of configOutput.split(LINE_BREAK_PATTERN)) {
    const trimmed = line.trim();
    const nextSection = configSection(trimmed);
    if (nextSection !== null) {
      flush();
      section = nextSection;
      values = [trimmed.slice(nextSection.length)];
    } else if (trimmed === "") {
      flush();
      section = null;
    } else if (section !== null) {
      values.push(line);
    }
  }
  flush();
  return keys;
}

/** 1.15.2 起，`llm.max_retries` 与 `providers.<name>.max_retries` 均受支持。 */
export function configSupportsMaxRetries(configOutput: string): boolean {
  const keys = parseConfigSupportedKeys(configOutput);
  if (keys.has("llm.max_retries") || keys.has("providers.<name>.max_retries")) {
    return true;
  }
  return MAX_RETRIES_PATTERN.test(configOutput);
}

/** 模型清单按行解析；只接受明确的 Claude 5.6 模型标识，不把显示名称中的版本号当作别名。 */
export function isClaudeFivePointSixModel(modelId: string): boolean {
  return CLAUDE_FIVE_POINT_SIX_PATTERN.test(modelId.trim());
}

export function modelsContainClaudeFivePointSix(modelOutput: string): boolean {
  return modelOutput
    .split(LINE_BREAK_PATTERN)
    .map((line) => line.trim())
    .some((line) => isClaudeFivePointSixModel(line));
}

function flagFromHelp(helpText: string | null | undefined, flag: string): CapabilitySupport {
  const evidence = helpEvidence(helpText);
  return evidence === null ? null : hasCliFlag(evidence, flag);
}

/** 基于实际命令输出生成能力报告；未提供的探测文本保持 null。 */
export function detectOcrCapabilities(input: DetectOcrCapabilitiesInput): OcrCapabilityReport {
  const delegateHelp = helpEvidence(input.delegateRuleHelp);
  const config = input.configOutput;
  const models = input.modelOutput;
  return {
    version: input.version ?? null,
    authStatusAccount: flagFromHelp(input.authStatusHelp, "--account"),
    delegateRuleScope:
      delegateHelp === null
        ? null
        : ["--from", "--to", "--commit"].every((flag) => hasCliFlag(delegateHelp, flag)),
    delegateRuleBackground: flagFromHelp(delegateHelp, "--background"),
    delegateRuleBackgroundFile: flagFromHelp(delegateHelp, "--background-file"),
    delegateRuleExclude: flagFromHelp(delegateHelp, "--exclude"),
    delegateRuleMaxGitProcs: flagFromHelp(delegateHelp, "--max-git-procs"),
    scanBranch: flagFromHelp(input.scanHelp, "--branch"),
    configMaxRetries: config === undefined ? null : configSupportsMaxRetries(config),
    claudeFivePointSixModel: models === undefined ? null : modelsContainClaudeFivePointSix(models),
  };
}

export function baselineOcrCapabilities(version: string | null): OcrCapabilityFlags | null {
  if (version === "1.15.1") {
    return { ...OCR_1_15_1_CAPABILITIES };
  }
  if (version === "1.15.2") {
    return { ...OCR_1_15_2_CAPABILITIES };
  }
  if (version === "1.15.6") {
    return { ...OCR_1_15_6_CAPABILITIES };
  }
  if (version === "1.15.7") {
    return { ...OCR_1_15_7_CAPABILITIES };
  }
  return null;
}

/** 实际输出优先；探测缺失时才用精确版本的已核实基线补齐。 */
export function resolveOcrCapabilities(input: DetectOcrCapabilitiesInput): OcrCapabilityReport {
  const detected = detectOcrCapabilities(input);
  const baseline = baselineOcrCapabilities(detected.version);
  if (baseline === null) {
    return detected;
  }

  const merged: Record<CapabilityKey, CapabilitySupport> = { ...baseline };
  for (const key of Object.keys(baseline)) {
    if (isCapabilityKey(key) && detected[key] !== null) {
      merged[key] = detected[key];
    }
  }
  return { ...detected, ...merged };
}
