# Third-party notices

本包自身编写的代码以 MIT 发布，见 [`LICENSE`](./LICENSE)。本文件记录**与第三方的边界**：
哪一部分来自第三方、在什么意义上「来自」，以及本包自身代码与第三方代码的分界在哪里。

## 结论：随包分发的第三方内容只有一处

`host.ts`、`lib/`、`src/`、`scripts/` 下全部是本仓原创代码，不含任何第三方源码或文案。
`@alibaba-group/open-code-review`（外部 `ocr` CLI）与 `js-yaml` 都是**运行期才涉及的东西**——
本包通过它们的公开入口调用它们，许可文本随各自的包走，本文件不重复其文本；见下面的运行期依赖表。
外部 CLI 尤其如此：它**不在本包的依赖表里**，由用户自己装（brew formula 或 npm 全局包），
本包只 spawn 它的可执行体。

唯一随包分发的第三方内容是**图标**（`icon.svg`），见下节。

## 图标：open-code-review 官方标记

- 上游项目：`open-code-review`
- 上游仓库：https://github.com/alibaba/open-code-review
- 上游资源：https://open-codereview.ai/dbd8996c7419925db8e3.svg（64×64 SVG）
- 上游许可：Apache-2.0

`icon.svg` 保留上游图标的绿底、圆角、眼睛图形和路径走向；本地整理了坐标精度、路径分段和
XML 格式，并加入来源注释与无障碍标题，因此不是逐字节副本。设置页使用的内联资源位于
`src/ocr-icon.ts`，内容对应上游原始 SVG（仅去掉末尾换行），构建后进入 `client.js`。
两份资源的图形主体一致，XML 结构和坐标精度不同。

与另外两个仓不同，这里**不需要**按主题重新上色：官方标记自带绿底，深色与浅色主题下都看得清。
Apache-2.0 的再分发义务是保留版权与许可声明（并在修改的文件上说明）——本节即为此而设。

## 机制与接口来源：open-code-review（ocr CLI）

- 上游项目：`open-code-review`
- 上游仓库：https://github.com/alibaba/open-code-review
- 上游许可：Apache-2.0，Copyright 2026 Alibaba
- 验证版本：1.15.6（声明在 package.json 的 `ocrCliVersion`，代码里的镜像常量、两侧 README 和随包文档由一条门禁对齐到同一个数字）；版本解析同时接受旧版多行输出形态。

本包**使用**而非**包含**以下接口（`host.ts` / `lib/cli.ts` 的头注释按该版本源码逐条核对）：

| 接口 | 用途 |
| --- | --- |
| `ocr review` / `ocr scan` | diff 审查与全文件扫描（`--audience agent --format json --output` 输出机器可读的结果；`--preview`、`--no-filter`、`--plan`（仅严格布尔 `true` 时透传）、共享的 `--max-tools` 上限（插件不钳制；1–49 由 OCR 抬到 50 并可能告警，50 起精确生效）、scan 的 `--no-plan/--no-dedup/--no-summary/--resume`、`--max-git-procs`、`--rule`、`--background-file`） |
| `ocr delegate preview` / `ocr delegate rule` | 委托模式脚手架（文件清单 + 规则分组，OCR 端零 LLM 消耗；含 `--rule`/`--background-file`/`--max-git-procs`） |
| `ocr session list/show/comments/compare/export/rm` | 会话查询、四桶比较、HTML 导出和删除；`rm` 仅在插件收到严格 `yes: true` 时追加 `--yes`。`--category` 按上游逗号集合过滤，插件不做枚举校验，仅限制字符串/数组项类型、空项、NUL 与 50 条上限 |
| `ocr rules check` | 单文件规则层/glob/正文诊断 |
| `ocr llm test` / `providers` / `models` | select 后的连通性验证与 LLM 清单查询；`models` 对应 `ocr llm models`，读取当前 ChatGPT 账号模型 |
| `ocr auth status` / `ocr auth select` | 设置卡查询 ChatGPT 登录态；`auth select <client-id>` 经 Remote 方法 `authSelect({ clientId })` 调用；登录/登出仍由用户在终端执行 |
| `config.json` 的 `mcp_servers`、`providers.chatgpt.model`、`llm.max_retries` 与 `providers.<name>.max_retries` | MCP 管理区、ChatGPT provider 选择和重试配置能力探测；切换 ChatGPT 时移除活动 provider 桶中的 `api_key`、`api_key_cmd`、`url`、`protocol`、`auth_header`，保留 `model`、`max_retries`、超时、请求头、重试状态码等其他字段 |
| `ocr config unset` | 上游 1.15.2 引入、1.15.6 仍支持删除顶层 `provider/max_tokens/effort`、`llm.<field>`、`providers.<name>` 与 `custom_providers.<name>` 的五个辅助字段（`timeout_sec`、`extra_body`、`extra_headers`、`retry_codes`、`max_retries`）、整项 `custom_providers.<name>` 与 `mcp_servers.<name>`。本包未暴露通用删除入口；ChatGPT 专用写回仍使用配置锁内读—改—原子写，只清理活动 `providers.chatgpt` 桶的五个拒绝字段。`llm.*`、顶层 `model` 和 `custom_providers.chatgpt` 在上游活动 provider 解析中不被读取，本包按最小改写和保留用户配置原则不跨桶删除；`custom_providers.chatgpt` 可能保存用户自有 provider 数据。 |
| `config.json` 的 `providers.<name>` / `custom_providers.<name>.{url,protocol,model,api_key_cmd}` | provider/model 的应用配置（内置名落 `providers`，自定义名落 `custom_providers`）；key 经 `api_key_cmd` 动态读取，绝不落明文 |

这些都是 CLI 的外层面，但不是任何文档承诺过的稳定 API——本包把约定钉在上面那一版正是为了
守住这一组接口；上游变更时以本包的契约闸测试（`test/cli.test.ts`、`test/parse.test.ts`）为
首道防线，版本对不上时卡片、徽标与工具回执都会说（见 README 的 “The external CLI” 一节）。

## 运行期依赖

运行期依赖的许可由各自包随包分发，本包不重复其文本：

| 依赖 | 版本 | 许可 | 引入方 |
| --- | --- | --- | --- |
| `@alibaba-group/open-code-review` | 1.15.6（核对版本，非依赖） | Apache-2.0（Alibaba） | **不在依赖表里**：用户自选 `brew install open-code-review` 或 `npm i -g @alibaba-group/open-code-review@<版本>`，本包只 spawn 它 |
| `js-yaml` | 5.6.1（精确钉版） | MIT | `scripts/get-cred.mjs` 读 dsh 托管凭据文档 |
| `@jayyuen66/dsh-plugin-shared` | catalog（伞根 ^0.3.11） | MIT | `host.ts` / `lib/*` / `src/*` 的 job-outcome、locale、record、errors、card-* 等公共模块（值导入，构建时外部化） |
| `zod` | catalog（伞根 4.6.7） | MIT | 设置卡 `src/remote.ts` 的 strict codec 形状校验；client 产物由宿主 `PLATFORM_MODULES` 提供 |

dsh 宿主侧的包分三档：产物里由本仓直接**值**导入、且列在 `peerDependencies` 的六枚（`@deepseek-ai/schemastery` 宿主 fork、`@deepseek-ai/dsh-credentials`、`@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-atomic-write`、`@deepseek-ai/dsh-error` 与 `@deepseek-ai/dsh-typert-protocol`）由宿主在场提供、不随本包分发；`@deepseek-ai/dsh-output-retention` 经 shared 的文本模块（`lib/text.ts`）在运行期被按值导入，而当前 shared 清单将它声明为非可选 peer，因此本包也保留该 peer；仅用于类型绑定、宿主注入服务或测试的包（如 `@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-jobs`、`@deepseek-ai/dsh-shell`、`@deepseek-ai/dsh-settings`、`@deepseek-ai/cordis` 与 `react-dom`）保留在 `devDependencies`。`@deepseek-ai/dsh-fs-patch` 没有被本仓直接导入，当前 shared 清单将其作为普通运行期依赖，因此不列入本包 peer；它仍在 `devDependencies` 中供类型和版本对齐。`react` 是客户端运行期值导入，作为可选 peer；`react-dom` 只出现在客户端测试中。本包按 dsh `0.4.1-alpha.1` 逐条核对过（同版的 cordis `4.3.1-alpha.1` 与 schemastery `3.21.1-alpha.1` fork 一并核对）。

宿主侧 `peerDependencies` 的名称与声明范围如下，和 `package.json` 逐条一致；`react` 为可选 peer：

| peer 依赖 | 声明范围 | 引入方式 |
| --- | --- | --- |
| `@deepseek-ai/dsh-atomic-write` | `^0.4.1-alpha.1` | 本仓运行期值导入 |
| `@deepseek-ai/dsh-credentials` | `^0.4.1-alpha.1` | 本仓运行期值导入 |
| `@deepseek-ai/dsh-error` | `^0.4.1-alpha.1` | 本仓运行期值导入 |
| `@deepseek-ai/dsh-home-paths` | `^0.4.1-alpha.1` | 本仓运行期值导入 |
| `@deepseek-ai/dsh-output-retention` | `^0.4.1-alpha.1` | 经 `@jayyuen66/dsh-plugin-shared` 的文本模块运行期值导入 |
| `@deepseek-ai/dsh-typert-protocol` | `^0.4.1-alpha.1` | 本仓运行期值导入（`TypertRemoteService`） |
| `@deepseek-ai/schemastery` | `^3.21.1-alpha.1` | 本仓运行期值导入（宿主 fork） |
| `react` | `^19.3.1` | 客户端运行期值导入；可选 peer |
