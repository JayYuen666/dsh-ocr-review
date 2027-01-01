// 能力探测只解析真实 CLI 文本形状；这里不 mock 子进程，输入均为上游帮助/配置错误的固定夹具。
import { describe, expect, it } from "vitest";
import {
  configSupportsMaxRetries,
  detectOcrCapabilities,
  hasCliFlag,
  isClaudeFivePointSixModel,
  modelsContainClaudeFivePointSix,
  parseConfigSupportedKeys,
  resolveOcrCapabilities,
} from "../lib/capabilities.ts";

const DELEGATE_RULE_HELP = `Usage:
  ocr delegate rule [flags] <path...>

Flags:
  -b, --background string        optional requirement/business context for the review
  -B, --background-file string   path to a background file
  -c, --commit string            single commit hash or tag to review
      --exclude string           comma-separated gitignore-style patterns
      --from string              source ref to start diff from
      --max-git-procs int        max concurrent git subprocesses (default 16)
      --repo string              root directory of the git repository
      --rule string              path to JSON file with system review rules
      --to string                target ref to end diff at`;

const AUTH_STATUS_HELP = `Usage:
  ocr auth status [flags]

Global Flags:
      --account string    ChatGPT registration client ID (default: active account)
      --provider string   authentication provider: chatgpt (default "chatgpt")`;

const SCAN_HELP_WITHOUT_BRANCH = `Flags:
      --batch string   override BATCH_STRATEGY
      --path string    comma-separated repo-relative directories or files`;

const LLM_TIMEOUT_KEY = "llm.timeout_sec";

const CONFIG_UNKNOWN_KEY = `Error: unknown configuration key: llm.max_retries

Supported keys: provider, model, ${LLM_TIMEOUT_KEY}, llm.max_tokens
Provider fields: base_url, api_key, timeout_sec, retry_codes`;

const CONFIG_WITH_RETRIES = `Supported keys: provider, model, llm.max_retries, ${LLM_TIMEOUT_KEY}
Provider fields: base_url, api_key, timeout_sec, max_retries`;

const CLAUDE_SONNET_4_6 = "claude-sonnet-4-6";

describe("ocr CLI 能力探测", () => {
  it("从 Cobra 注册行识别长旗标，不把说明、示例或前缀误判成旗标", () => {
    expect(hasCliFlag(DELEGATE_RULE_HELP, "--from")).toBe(true);
    expect(hasCliFlag(DELEGATE_RULE_HELP, "--max-git-procs")).toBe(true);
    expect(hasCliFlag(SCAN_HELP_WITHOUT_BRANCH, "--branch")).toBe(false);
    expect(hasCliFlag("--from-extra value", "--from")).toBe(false);

    const helpWithProseAndExamples = `Usage:
  ocr auth status [flags]

Pass --account to select a saved registration.

Examples:
  ocr auth status --account saved-client-id

Global Flags:
      --account string    ChatGPT registration client ID (default: active account)
      --provider string   authentication provider: chatgpt`;

    expect(hasCliFlag(helpWithProseAndExamples, "--account")).toBe(true);
    expect(hasCliFlag("  Pass --account to select a saved registration.", "--account")).toBe(false);
    expect(hasCliFlag("  ocr auth status --account saved-client-id", "--account")).toBe(false);
    expect(hasCliFlag("      --account selects a saved registration", "--account")).toBe(false);
    expect(hasCliFlag("      --account=saved-client-id", "--account")).toBe(true);
    expect(hasCliFlag("      --account-id string", "--account")).toBe(false);
    expect(hasCliFlag("  -a, --account string   ChatGPT registration client ID", "--account")).toBe(
      true,
    );
  });

  it("分别返回已支持、未支持和未探测三态", () => {
    const report = detectOcrCapabilities({
      version: "1.15.1",
      delegateRuleHelp: DELEGATE_RULE_HELP,
      authStatusHelp: AUTH_STATUS_HELP,
      scanHelp: SCAN_HELP_WITHOUT_BRANCH,
      configOutput: CONFIG_UNKNOWN_KEY,
      modelOutput: "gpt-5\nclaude-sonnet-4-6",
    });

    expect(report).toMatchObject({
      version: "1.15.1",
      authStatusAccount: true,
      delegateRuleScope: true,
      delegateRuleBackground: true,
      delegateRuleBackgroundFile: true,
      delegateRuleExclude: true,
      delegateRuleMaxGitProcs: true,
      scanBranch: false,
      configMaxRetries: false,
      claudeFivePointSixModel: false,
    });
  });

  it("缺少对应输出时保持 null，不把探测失败当成旧版本不支持", () => {
    const report = detectOcrCapabilities({
      version: "1.15.1",
      authStatusHelp: null,
    });

    expect(report.authStatusAccount).toBeNull();
    expect(report.scanBranch).toBeNull();
    expect(report.configMaxRetries).toBeNull();
    expect(report.claudeFivePointSixModel).toBeNull();

    const blankHelp = detectOcrCapabilities({
      version: "1.15.1",
      authStatusHelp: " \n\t ",
    });

    expect(blankHelp.authStatusAccount).toBeNull();
  });

  it("解析配置键和 provider 字段中的 max_retries", () => {
    expect([...parseConfigSupportedKeys(CONFIG_UNKNOWN_KEY)]).toStrictEqual([
      "provider",
      "model",
      LLM_TIMEOUT_KEY,
      "llm.max_tokens",
      "providers.<name>.base_url",
      "providers.<name>.api_key",
      "providers.<name>.timeout_sec",
      "providers.<name>.retry_codes",
    ]);
    expect(configSupportsMaxRetries(CONFIG_UNKNOWN_KEY)).toBe(false);
    expect(configSupportsMaxRetries(CONFIG_WITH_RETRIES)).toBe(true);
  });

  it("支持配置键逐行排列的输出", () => {
    const output = [
      "Supported keys:",
      "llm.max_retries",
      LLM_TIMEOUT_KEY,
      "Provider fields:",
      "base_url",
      "api_key",
    ].join("\n");

    expect([...parseConfigSupportedKeys(output)]).toStrictEqual([
      "llm.max_retries",
      LLM_TIMEOUT_KEY,
      "providers.<name>.base_url",
      "providers.<name>.api_key",
    ]);
  });

  it("只识别明确的 Claude 5.6 模型标识", () => {
    expect(isClaudeFivePointSixModel("claude-sonnet-5-6")).toBe(true);
    expect(isClaudeFivePointSixModel("claude-opus-5-6")).toBe(true);
    expect(isClaudeFivePointSixModel("claude-5.6")).toBe(true);
    expect(isClaudeFivePointSixModel("bedrock/anthropic.claude-opus-5-6-v1")).toBe(true);
    expect(isClaudeFivePointSixModel("aws/anthropic.claude-sonnet-5-6")).toBe(true);
    expect(isClaudeFivePointSixModel("anthropic.claude-opus-5-6")).toBe(true);
    expect(isClaudeFivePointSixModel(CLAUDE_SONNET_4_6)).toBe(false);
    expect(modelsContainClaudeFivePointSix("gpt-5\nclaude-sonnet-5-6\n")).toBe(true);
    expect(modelsContainClaudeFivePointSix("Claude 5.6 UI 名称")).toBe(false);
  });

  it("1.15.1 基线只补齐缺失探测，实际帮助中的 false 优先", () => {
    const baseline = resolveOcrCapabilities({ version: "1.15.1" });

    expect(baseline).toMatchObject({
      authStatusAccount: true,
      delegateRuleScope: true,
      scanBranch: false,
      configMaxRetries: false,
    });

    const blankHelpBaseline = resolveOcrCapabilities({
      version: "1.15.1",
      authStatusHelp: "",
    });

    expect(blankHelpBaseline.authStatusAccount).toBe(true);

    const oldCliHelp = `Usage:
  ocr auth status [flags]

Flags:
  -h, --help   help for status`;
    const contradicted = resolveOcrCapabilities({
      version: "1.15.1",
      authStatusHelp: oldCliHelp,
    });

    expect(contradicted.authStatusAccount).toBe(false);
  });

  it("1.15.2 精确基线开启 max_retries 与 Claude 5.6；未探测版本仍保持 null", () => {
    const baseline = resolveOcrCapabilities({ version: "1.15.2" });

    expect(baseline).toMatchObject({
      authStatusAccount: true,
      delegateRuleScope: true,
      scanBranch: false,
      configMaxRetries: true,
      claudeFivePointSixModel: true,
    });

    const realOutput = resolveOcrCapabilities({
      version: "1.15.2",
      configOutput: CONFIG_UNKNOWN_KEY,
      modelOutput: CLAUDE_SONNET_4_6,
    });

    expect(realOutput.configMaxRetries).toBe(false);
    expect(realOutput.claudeFivePointSixModel).toBe(false);
  });

  it("未核实版本不猜测未发布能力", () => {
    const report = resolveOcrCapabilities({
      version: "1.16.0",
      delegateRuleHelp: DELEGATE_RULE_HELP,
    });

    expect(report.authStatusAccount).toBeNull();
    expect(report.configMaxRetries).toBeNull();
    expect(report.scanBranch).toBeNull();
    expect(report.delegateRuleScope).toBe(true);
  });

  it("1.15.7 精确基线继承 1.15.6 的旗标与配置能力", () => {
    const baseline = resolveOcrCapabilities({ version: "1.15.7" });

    expect(baseline).toMatchObject({
      authStatusAccount: true,
      delegateRuleScope: true,
      scanBranch: false,
      configMaxRetries: true,
      claudeFivePointSixModel: true,
    });

    const realOutput = resolveOcrCapabilities({
      version: "1.15.7",
      configOutput: CONFIG_UNKNOWN_KEY,
      modelOutput: CLAUDE_SONNET_4_6,
    });

    expect(realOutput.configMaxRetries).toBe(false);
    expect(realOutput.claudeFivePointSixModel).toBe(false);
  });

  it("1.15.6 精确基线继承 1.15.2 的旗标与配置能力", () => {
    const baseline = resolveOcrCapabilities({ version: "1.15.6" });

    expect(baseline).toMatchObject({
      authStatusAccount: true,
      delegateRuleScope: true,
      scanBranch: false,
      configMaxRetries: true,
      claudeFivePointSixModel: true,
    });

    const realOutput = resolveOcrCapabilities({
      version: "1.15.6",
      configOutput: CONFIG_UNKNOWN_KEY,
      modelOutput: CLAUDE_SONNET_4_6,
    });

    expect(realOutput.configMaxRetries).toBe(false);
    expect(realOutput.claudeFivePointSixModel).toBe(false);
  });
});
