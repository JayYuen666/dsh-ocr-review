// lib/provider-presets.ts —— OCR 内置 provider 名的唯一清单。
//
// 为什么这枚表是必需的：OCR 的 provider 解析是**按名字**分桶的（resolver.go 的
// tryProviderConfig：`LookupProvider(name)` 命中就读 `providers.<name>`，否则读
// `custom_providers.<name>`）。把内置名（openai/deepseek/anthropic…）写进
// custom_providers 时，配置看着完整，OCR 却在解析端点时直接报
// "provider … is not configured in providers section"。
//
// 清单按 OCR 1.15.1 的 `ocr llm providers` 实际输出核对；名字比较按 OCR 的
// LookupProvider 同款（trim + 小写）。升级 OCR 后新增的内置名要在这里补一格。
// `test/e2e/real-cli.e2e.test.ts` 会拿真 CLI 的 `llm providers --json` 与这张表
// 做集合比对，避免未来只靠注释提醒、漏掉新增 provider 时把内置名写进
// custom_providers 桶。

export const OCR_PRESET_PROVIDERS: ReadonlySet<string> = new Set([
  "anthropic",
  "baidu-qianfan",
  "bedrock",
  "chatgpt",
  "dashscope",
  "dashscope-tokenplan",
  "deepseek",
  "edenai",
  "gemini",
  "hy-tokenplan",
  "iflytek",
  "kimi",
  "kimi-global",
  "litellm",
  "mimo",
  "minimax",
  "minimax-cn",
  "mistral",
  "novita",
  "ollama-cloud",
  "openai",
  "openai-responses",
  "openrouter",
  "qwen-cloud",
  "siliconflow",
  "siliconflow-cn",
  "tencent-tokenhub",
  "volcengine",
  "xai",
  "z-ai",
  "z-ai-coding",
]);

/** 该名字是否命中 OCR 内置 provider（大小写/首尾空白按 OCR LookupProvider 归一）。 */
export function isPresetProvider(name: string): boolean {
  return OCR_PRESET_PROVIDERS.has(name.trim().toLowerCase());
}
