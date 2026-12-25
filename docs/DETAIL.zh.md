# 代码评审（open-code-review）

![两岸一桥：七个模型工具桥墩连接宿主岸与 ocr CLI 岸，桥下写明只驱动不安装。](images/capability-map.zh.svg)

![五步主线与前台、后台对照，交回覆盖度台账。](images/review-flow.zh.svg)

![ocr_session 五动作与规则三工具；仓根闸与零模型标注。](images/sessions-rules.zh.svg)

![provider 四步链：可达性、应用、校验迁移、运行期查找；MCP/ChatGPT 管理与后台宿主作业。](images/providers-jobs.zh.svg)

![设置卡包含模型、审查参数和扫描深度控件；ChatGPT 区包含 provider、模型、可选账号和登录状态，下方为 MCP 管理区；密钥只写 api_key_cmd。](images/settings-card.zh.svg)

![十一个部署值分时间与输出、启动与安装、扫描与沙箱三组；外部 CLI 期望 1.15.1，只从 PATH 发现；凭据与九方法 Remote。](images/deployment-boundary.zh.svg)

- ChatGPT 区提供可选账号输入。非空账号先去除首尾空白，再作为 `ocr auth status` 的全局 `--account` 旗标；纯空白账号省略该旗标，查询活动账号。非字符串、含换行或 NUL 等 C0 控制字符、长度超过 1024 个字符（按 JavaScript UTF-16 长度计数）的账号，会在读取帮助和执行命令前被拒绝；客户端与宿主使用同一套归一化边界。使用前宿主读取 `ocr auth status --help`；成功取得的帮助中没有 `--account` 注册行时，返回本地化升级提示，不继续执行状态查询。版本恰为 1.15.1 且帮助探测失败、退出码非零或输出为空时，按已知基线继续；其他版本探测为未知时也不阻断实际状态命令。
- 委托预览和规则参数与 OCR 1.15.1 旗标的对应关系为：`commit` 对应 `-c/--commit`，`from`/`to` 对应 `--from`/`--to`，`background` 对应 `-b/--background`，`backgroundFile` 对应 `-B/--background-file`，`exclude` 对应 `--exclude`，`maxGitProcs` 对应 `--max-git-procs`。上游默认并发数为 16，源码没有插件侧最小值 1，因此显式 `0` 也会接受并透传。
- 运行时能力探测保留“支持、不支持、未知”三态。版本恰为 1.15.1 且有效探测文本缺失时，用发布基线补齐：委托旗标和 `auth status --account` 为支持，`scan --branch`、`llm.max_retries` 与 Claude 5.6 模型 ID 为不支持。已解析出的正向结果，或成功取得但缺少正向证据的帮助、配置、模型输出，都会覆盖基线；其他版本缺少探测结果时保持 `null`。`scan --branch`、`llm.max_retries` 与 Claude 5.6 模型 ID 仍只有在真实 CLI 输出证明可用时才进入对外 schema 或预设清单。探测回执包含 `health.status`、`health.executable`、`health.version`、`health.detail`，字段形状与上游 `ocr_health` 集成一致。
- 上游当前源码的 DSH 包只注册 `ocr_health` 工具和 `ocr-health` 斜杠命令，没有 `ocrReview` Remote 命名空间或本包的 `ocr_*` 评审工具，源码中也没有 HTTP `/ocr-health` 路由。本包不注册同名工具、命令或 Remote 命名空间。两者可在同一依赖树共存，但未在 `^0.4.0-alpha.1` 宿主线上做真实 profile 同时激活验证；上游包声明的引擎窗口是 `0.2.2-rc.5 || 0.3.0-rc.4`。

外部 CLI：`npm i -g @alibaba-group/open-code-review@1.15.1`。

问题与 PR：https://github.com/JayYuen666/dsh-ocr-review/issues
