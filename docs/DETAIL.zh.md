# 代码评审（open-code-review）

![两岸一桥：七个模型工具桥墩连接宿主岸与 ocr CLI 岸，桥下写明只驱动不安装。](images/capability-map.zh.svg)

![五步主线与前台、后台对照，交回覆盖度台账。](images/review-flow.zh.svg)

![ocr_session 六个动作与规则三工具；仓根闸与零模型标注。](images/sessions-rules.zh.svg)

![provider 四步链：可达性、应用、校验迁移、运行期查找；MCP/ChatGPT 管理与后台宿主作业。](images/providers-jobs.zh.svg)

![设置卡包含模型、审查参数和扫描深度控件；ChatGPT 区包含 provider、模型、可选账号和登录状态，下方为 MCP 管理区；密钥只写 api_key_cmd。](images/settings-card.zh.svg)

![十一个部署值分时间与输出、启动与安装、扫描与沙箱三组；外部 CLI 期望 1.15.7，只从 PATH 发现；凭据与十方法 Remote。](images/deployment-boundary.zh.svg)

- ChatGPT 区提供可选账号输入。非空账号先去除首尾空白，再作为 `ocr auth status` 的全局 `--account` 旗标；纯空白账号省略该旗标，查询活动账号。非字符串、含换行或 NUL 等 C0 控制字符、长度超过 1024 个字符（按 JavaScript UTF-16 长度计数）的账号，会在读取帮助和执行命令前被拒绝；客户端与宿主使用同一套归一化边界。使用前宿主读取 `ocr auth status --help`；成功取得的帮助中没有 `--account` 注册行时，返回本地化升级提示，不继续执行状态查询。版本恰为 `1.15.1` 且帮助探测失败、退出码非零或输出为空时，按已知基线继续；其他版本探测为未知时也不阻断实际状态命令。
- 第十个 Remote 方法 `authSelect(request)` 接收非空 `{ clientId }`，执行 `ocr auth select --provider chatgpt --color never -- <clientId>`。纯空白 ID 会被拒绝；与 `auth status` 不同，空 ID 不表示活动账号。该方法只有 Remote 入口，没有设置卡按钮或模型工具包装。
- 委托预览和规则参数对应 OCR `1.15.7` 旗标面（与 `1.15.2` 相同；委托参数自 `1.15.1` 引入）：`commit` 对应 `-c/--commit`，`from`/`to` 对应 `--from`/`--to`，`background` 对应 `-b/--background`，`backgroundFile` 对应 `-B/--background-file`，`exclude` 对应 `--exclude`，`maxGitProcs` 对应 `--max-git-procs`。上游默认并发数为 16，源码没有插件侧最小值 1，因此显式 `0` 也会接受并透传。
- `ocr_review` 只在精确布尔值 `true` 时传 `--plan`；缺省或 `false` 不传，非布尔值在校验阶段报错。插件不钳制 `--max-tools`：`1`–`49` 原样传给 OCR，由 OCR 抬到 50 并可能输出 stderr 警告；`50` 及以上原样传递。
- `ocr_session` 新增 `rm` 动作和 `yes` 参数。只有严格 `yes === true` 才追加 `--yes`；`rm` 必须提供 `id`，并拒绝 before/after、过滤条件、branch 和 output 等不适用参数。`category` 是逗号集合过滤，不是枚举：字符串按逗号拆分；数组中的每个元素作为一个原始分类项保留，数组元素内部的逗号不会被插件拆开；仍执行类型、空项、NUL 和最多 50 项限制。
- 运行时能力探测保留“支持、不支持、未知”三态。版本恰为 `1.15.1` 且有效探测文本缺失时，用发布基线补齐：委托旗标和 `auth status --account` 为支持，`scan --branch`、`llm.max_retries` 与 Claude 5.6 模型 ID 为不支持。版本恰为 `1.15.2` 时，基线把 `llm.max_retries` 和 Claude 5.6 模型识别标为支持，并继承此前基线。版本恰为 `1.15.6` 或 `1.15.7` 时，基线继承 `1.15.2` 的能力值，因为 1.15.3–1.15.7 未新增 CLI 旗标或配置能力。已解析出的正向结果，或成功取得但缺少正向证据的帮助、配置、模型输出，都会覆盖基线；其他版本缺少探测结果时保持 `null`。`scan --branch` 仍只在真实 CLI 输出证明可用时进入对外 schema。`llm.max_retries` 只作为配置能力和 ChatGPT 写回保留项，不新增工具参数、设置字段或 `ocr_health` 字段。Claude 5.6 标识包括 `claude-opus-5-6`、`claude-sonnet-5-6`、点号/下划线形态以及 `anthropic.`、`bedrock/`、`aws/` 前缀变体，均由模型识别覆盖。探测回执包含 `health.status`、`health.executable`、`health.version`、`health.detail`，字段形状与上游 `ocr_health` 集成一致。
- OCR `1.15.2` 引入、`1.15.7` 仍提供的 `ocr config unset`，可处理顶层 `provider`、`max_tokens`、`effort`，`llm.<field>`，`providers.<name>` 与 `custom_providers.<name>` 下仅限 `timeout_sec`、`extra_body`、`extra_headers`、`retry_codes`、`max_retries` 的辅助字段，整项 `custom_providers.<name>`，以及 `mcp_servers.<name>`。本包不暴露通用删除操作。ChatGPT 切换仍采用配置锁内的读—改—原子写，只删除活动桶 `providers.chatgpt` 下的 `url`、`protocol`、`api_key`、`api_key_cmd`、`auth_header`。上游在 `provider` 已设置时不读取 `llm.*` 或 `custom_providers.chatgpt`；因此本包保留旧版 `llm` 字段（包括 URL、token、协议和重试配置）、顶层 `model`、`max_tokens`、`effort` 与同名 custom 桶。活动 provider 级辅助字段也保留；写入的 `providers.chatgpt.model` 优先于顶层 `model`，顶层旧模型值不被删除。本包不自动删除 `custom_providers.chatgpt`。
- 上游当前源码的 DSH 包注册 `ocr_health` 与 `ocr_review` 工具，以及 `ocr-health` 与 `ocr-review` 斜杠命令；没有 `ocrReview` Remote 命名空间和 `/ocr-health` HTTP 路由。它的 `ocr_review` 工具名与本包的 `ocr_review` 重叠。上游 manifest 声明的引擎窗口仍是 `0.2.2-rc.5 || 0.3.0-rc.4`，`0.4.1-alpha.2` 宿主的兼容门会拒绝它；本包声明 `^0.4.1-alpha.2`，尚未在 `0.4.1-alpha.2` 上实测两者的同时激活。本包没有为了兼容旧官方包改动 `engines.dsh`。上游放宽引擎窗口后，若要同时启用两个包，必须先解决同名 `ocr_review` 工具冲突。

外部 CLI：`npm i -g @alibaba-group/open-code-review@1.15.7`。

问题与 PR：https://github.com/JayYuen666/dsh-ocr-review/issues
