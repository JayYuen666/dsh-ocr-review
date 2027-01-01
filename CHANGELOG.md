# Changelog

本文件遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的格式，版本号遵循
[语义化版本](https://semver.org/lang/zh-CN/)，最新版本在最上。这里的偏离是刻意的：版本标题不写
发布日期（各版发布时间以 npm registry 为准，`npm view <包名> time` 取得到），并按需增设标准六类
之外的小节（如 `Docs`、`Verification`）。条目自 0.1.0 起；更早的
1.0.0 / 0.6.x 是作用域迁移前的历史编号，npm 已永久记录，不在本文件重建。

## 0.2.5

### dsh `0.4.1-alpha.2` 宿主线适配

#### Changed

- **宿主线前移到 `0.4.1-alpha.2`。** `engines.dsh`、dsh 家族 peer 与精确 devDependencies 统一到 `0.4.1-alpha.2`，cordis 与 schemastery 同步到 `alpha.3` 线；锁文件、工作区生成物与发布断言同步。中英文 README、`docs/DETAIL*.md` 与 `THIRD_PARTY_NOTICES.md` 的宿主基线和 shared 下限叙述同步更新。
- **无状态宿主工具迁入 `dependencies`。** 按官方「无状态 dsh 工具放 dependencies、仅共享实例放 peerDependencies」口径，将 `@deepseek-ai/schemastery`、`@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-atomic-write` 与 `@deepseek-ai/dsh-typert-protocol` 移入 `dependencies`；移除不再直接导入的 `dsh-output-retention` peer（shared 自带普通依赖），peer 表保留共享实例契约 `dsh-credentials`、`dsh-error` 与可选 `react`。`test/publish-manifest.test.ts`、`test/readme-parity.test.ts`、双语文档与 `THIRD_PARTY_NOTICES.md` 同步。
- **OCR 契约升到 `1.15.7`。** `lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION` 与 `package.json` 的 `ocrCliVersion` 改为 `1.15.7`；`lib/capabilities.ts` 增加 `1.15.7` 精确基线，继承 `1.15.6`（1.15.3–1.15.7 的上游差异只涉及审查行为、会话摘要缓存与文档生成，未新增 CLI 旗标、配置能力或 provider 目录项）；中英文 README、`docs/DETAIL*.md`、`THIRD_PARTY_NOTICES.md` 与静态说明图同步，真实 CLI e2e 与能力基线测试补 `1.15.7`。
- **适配 `ctx.get` 单参与服务注册表契约。** `src/remote.ts` 与 `src/client-entry.ts` 去掉 `remoteMounterOf(ctx, false)` 与 `ctx.get(name, false)` 的第二参；`host.ts` 的 `installOcrRemote` 改用 `hasCordisServiceRegistry(ctx)`，`claimInstance` 直接接收原始上下文，保留公开 `provide` 与符号服务注册表宿主。`test/host.test.ts` 的替身与断言同步。

## 0.2.4

### dsh `0.4.1-alpha.1` 与 OCR 1.15.6 契约适配

#### Changed

- **宿主线前移到 `0.4.1-alpha.1`。** `engines.dsh`、dsh 家族 peer 与精确 devDependencies 统一到 `0.4.1-alpha.1`；`@deepseek-ai/cordis` 到 `4.3.1-alpha.1`、`@deepseek-ai/schemastery` 到 `3.21.1-alpha.1`；`devDependencies` 补 `@deepseek-ai/dsh-shell-local`（`dsh-bash-local` 0.4.1-alpha.1 的必填 peer，端到端执行器测试依赖）；`@jayyuen66/dsh-plugin-shared` 下限抬到 `^0.3.11`。生成的工作区配置、锁文件与 `.gates/baseline.json` 同步。
- **OCR 契约升到 `1.15.6`。** `lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION` 与 `package.json` 的 `ocrCliVersion` 改为 `1.15.6`；`lib/capabilities.ts` 增加 `1.15.6` 精确基线，继承 `1.15.2` 的旗标与配置能力（1.15.3–1.15.6 未新增 CLI 旗标或配置能力）；中英文 README、`docs/DETAIL*.md`、`THIRD_PARTY_NOTICES.md` 与静态说明图同步；测试补 `1.15.6` 基线与真 CLI 版本断言。
- **Cordis 测试 API 迁移。** `test/e2e/stub-ocr.e2e.test.ts` 的 `ctx.plugin(...)` 改为 `ctx.use(...)`。
- **上游官方 DSH 插件共存说明更新。** 上游当前源码已注册 `ocr_review`、`ocr_health` 工具与 `/ocr-review`、`/ocr-health` 命令；其 `engines.dsh` 窗口仍为 `0.2.2-rc.5 || 0.3.0-rc.4`，会被 `0.4.1-alpha.1` 宿主跳过。本包不改 `engines.dsh` 去兼容旧官方包；若上游放宽引擎窗口，需先解决同名 `ocr_review` 工具冲突再同时启用。

#### Docs

- 中英文 README、`docs/DETAIL*.md`、`THIRD_PARTY_NOTICES.md` 与静态说明图同步宿主线、shared 下限和 OCR 1.15.6 契约。

## 0.2.3

### OCR 1.15.2 契约适配

#### Added

- **会话删除与显式删除参数。** `ocr_session` 增加 `rm` action；只有传入严格布尔值 `yes: true` 时才追加 `--yes`。缺少 id、携带过滤器、branch、before/after 或 output 等不适用参数时在构造命令前报错；`yes` 仅允许用于 `rm`。
- **ChatGPT 账号选择 Remote 入口。** 新增第十个 `ocrReview` 方法 `authSelect(request)`，接收非空 `clientId`，执行 `ocr auth select --provider chatgpt --color never -- <clientId>`。客户端 schema、读取器、宿主校验、中英文错误文案和测试同步；纯空白 ID 不按活动账号处理。该方法没有设置卡按钮或模型工具入口。
- **1.15.2 能力基线。** 精确版本 `1.15.2` 的能力基线把 `configMaxRetries` 与 `claudeFivePointSixModel` 标为支持，其他键继承 `1.15.1` 基线；真实 `ocr config`、模型输出和帮助解析仍优先于静态基线。

#### Changed

- **版本契约升到 1.15.2。** `EXPECTED_OCR_CLI_VERSION` 与 `package.json` 的 `ocrCliVersion` 改为 `1.15.2`，顶层 `version` 保持 `0.2.3`；解析测试覆盖 `open-code-review 1.15.2 (42808948) darwin/arm64` 后续版本行，以及旧版输出形态。
- **ChatGPT 配置写回保留新字段与非活动布局。** `applyChatGptModel` 仍只清理活动 `providers.chatgpt` 桶中的固定端点和凭据覆盖字段，并保留 `llm.*`、顶层 `model`、provider 级 `max_retries`、timeout、headers、retry codes 与 `custom_providers.chatgpt`。上游在活动 provider 模式下不读取 `llm.*` 和同名 custom 桶，独立测试固定这些旧布局不被跨桶删除；插件没有暴露通用 `ocr config unset`、`max_retries` 工具参数、设置字段或新的 `ocr_health` 字段。
- **模型标识与过滤参数对齐。** Claude 5.6 的 `claude-opus-5-6`、`claude-sonnet-5-6` 及点号/下划线、`anthropic.`、`bedrock/`、`aws/` 前缀形态纳入识别测试。`session --category` 保持逗号集合语义：字符串按逗号拆分，数组元素原样保留，不增加枚举白名单；只保留类型、空项、NUL 和 50 条上限。
- **`--plan` 与 `--max-tools` 透传边界明确。** `ocr_review` 仅在 `plan` 严格为 `true` 时传 `--plan`，缺省或 `false` 不传，非布尔值报错。`--max-tools` 不做插件侧 clamp：`1`–`49` 原样传入，由 OCR 抬到 50 并可能输出警告，`50` 及以上原样传入。
- **文档与 locale 同步。** 中英文 README、`docs/DETAIL*.md`、`THIRD_PARTY_NOTICES.md`、静态说明图和 locale 描述更新到 1.15.2，并说明 `auth select` 仅 Remote 暴露、`config unset` 无通用入口、`max_retries` 无独立参数以及会话删除所需的显式 `yes` 参数。

### dsh `0.4.0-rc.1` 与 OCR 1.15.1 契约修复

#### Changed

- **宿主线前移到 `0.4.0-rc.1`。** `engines.dsh`、dsh 家族 peer 与精确 devDependencies 统一到 `0.4.0-rc.1`，`@deepseek-ai/cordis` 到 `4.3.0`；锁文件、两份 README、`THIRD_PARTY_NOTICES.md` 与 `docs/DETAIL*.md` 同步。
- **`host.ts` 的前台任务 deadline 清理改为 `try/finally`。** 正常返回、execute reject、result reject 等出口都会清理 deadline；`test/host.test.ts` 新增两类拒绝路径断言。

#### Fixed

- **切换到 ChatGPT 时清理会被 OCR 1.15.1 拒绝的 provider 覆盖键。** `lib/mcp-config.ts` 的 `applyChatGptModel` 在同一把配置锁内删除 `url`、`protocol`、`api_key`、`api_key_cmd`、`auth_header`，再写入 `model` 与顶层 `provider="chatgpt"`；`base_url`、`extra_headers`、`extra_body` 等其他字段按原始 JSON 保留。`test/mcp-config.test.ts` 独立断言五个禁止字段消失且其余配置不变，`THIRD_PARTY_NOTICES.md` 同步说明。
- **审批与认证请求形状保持 rc.1 兼容。** `auth(request?)` 继续接受缺省请求，`lib/auth-request.ts` 将 `undefined` 归一为省略账号、将非对象请求判为非法；客户端生产路径始终传 `{}` 或 `{ account }`。

## 0.2.2

### dsh `0.4.0-alpha.1` 宿主适配

工作区已有的宿主依赖移动沿用 `0.4.0-alpha.1` 范围；本版不改版本号，也不改变该支持窗口。

#### Added

- **补齐 OCR 1.15.1 委托参数。** `ocr_delegate_rule` 与 `ocr_delegate_preview` 的 schema、参数校验、命令拼装、中英文说明、README/DETAIL 与测试覆盖 `--from`、`--to`、`-c/--commit`、`-b/--background`、`-B/--background-file`、`--exclude` 和 `--max-git-procs`。上游 `delegate_cmd.go` 只设置 `--max-git-procs` 默认值 16，没有插件侧最小值 1；本包因此接受显式 `0` 并原样透传。
- **ChatGPT 账号查询。** 设置卡新增可选账号输入；`auth status` Remote 请求改为 `{ account }`，空账号或纯空白归一为 `{}`。非字符串、包含换行/NUL 等 C0 控制字符或超过 1024 个 JavaScript 字符的账号，会在客户端和宿主 Remote 层被拒绝。账号非空时先读取 `ocr auth status --help`，成功帮助中没有 `--account` 注册行时返回中文或英文版本提示且不执行状态命令；帮助缺失且版本恰为 1.15.1 时按已核实基线继续，其他版本保持未知且不阻断实际状态查询。
- **运行时能力探测。** 新增零外部依赖的 `lib/capabilities.ts`，解析委托、认证、scan、配置键和模型输出，保留 `supported`、`unsupported`、`unknown` 三态及 1.15.1 基线。空白帮助视为没有有效探测文本；成功解析出的正反结果优先于基线。上游尚未发布的 `scan --branch`、`llm.max_retries` 与 Claude 5.6 模型标识没有被加入当前工具 schema 或预设清单；新增解析、基线合并和不支持分支测试。
- **与官方 OCR 健康面的字段对齐。** 版本探测成功回执新增 `health` 对象，字段为 `status`、`executable`、`version`、`detail`，状态映射与上游当前 DSH 集成的 `ocr_health` 一致。本包不注册 `ocr_health` 工具或 `ocr-health` 命令。

#### Changed

- **Remote 客户端键收口。** 删除 `lib/remote-shape.ts` 中的模板字符串常量 `OCR_REMOTE_CLIENT_SERVICE_KEY`，由 `src/remote.ts` 调用 shared 导出的 `remoteServiceKey(OCR_REMOTE_NAMESPACE)` 构造；`remote:ocrReview` 期望在读取器边界测试中独立写死。`lib/remote-shape.ts` 继续作为无外部导入的共享类型叶子，只保留命名空间常量和请求/回执类型。该导出由 shared 0.3.8 首次提供；shared 0.3.8 已发布，伞根 catalog 现为 `^0.3.8`。
- **peerDependencies 精确化。** `react-dom` 只被客户端测试的 `createRoot` 使用，从 peer 与 `peerDependenciesMeta` 移除，仍保留在 devDependencies。`@deepseek-ai/dsh-fs-patch` 没有被本仓运行期直接导入；当前 shared manifest 将它作为普通依赖，因此也从本包 peer 移除，devDependencies 保留用于类型和工具链对齐。`@deepseek-ai/dsh-output-retention` 仍由 shared 的运行期文本模块值导入，保留为非可选 peer；`dsh-jobs`、`dsh-tools`、`dsh-shell`、`dsh-settings` 等仅类型或由宿主注入服务的包不新增运行期 peer。
- **官方 bundle 共存文档。** README 中英文、两份 DETAIL 和 locale 元信息说明：上游当前源码的 DSH 集成只暴露 `ocr_health` 与 `ocr-health` 斜杠命令，不暴露本包的 `ocrReview` 命名空间或七个评审工具；同时如实记录其声明的宿主窗口为 `0.2.2-rc.5 || 0.3.0-rc.4`，与当前 `^0.4.0-alpha.1` 装载线的真实同时激活尚未做 profile 实测，本版没有修改 `engines.dsh`。
- **文档与测试同步。** 委托参数映射、账号字段、能力探测边界、Remote 键和依赖口径同步到中英文 README、DETAIL、locale 与测试夹具；删除“并发数最小为 1”等与上游源码不一致的描述。

- **第三方依赖与 CI 工具链升级。** `js-yaml` 5.6.0→5.6.1、`fast-check` 5.0.0→5.0.1；`THIRD_PARTY_NOTICES.md` 同步 js-yaml 版本；根 catalog 工具链与 overrides 同步到 registry 最新；pnpm 版本升到 12.30.1，CI Node 矩阵覆盖 24.22.3 与 26.15.1，`engines.node` 对齐宿主支持范围 `^24.22.3 || >=26.13.1`（24.x 线为 24.22.3 及以上，或 26.13.1 及以上），workflow 的 `codeql-action` 锁版升到 v4.39.7。

## 0.2.1

### rc.3 宿主线与工具链同步

本版跟随 dsh `0.3.0-rc.3` 宿主线，并同步共享 oxfmt 基线、fast-check 5 与 `js-yaml` 5.6.0。

#### Changed

- **宿主线前移到 `0.3.0-rc.3`。** `engines.dsh`、`@deepseek-ai/dsh-*` peer 与精确 devDependencies 统一到 `0.3.0-rc.3`，`@deepseek-ai/cordis` 4.2.1、`@deepseek-ai/schemastery` 3.20.1；两份 README 的宿主窗口与依赖核对说明同步。
- **`js-yaml` 精确钉版升到 `5.6.0`。** `scripts/get-cred.mjs` 的凭据文档读取随之验证，`THIRD_PARTY_NOTICES.md` 的版本同步。
- **工具链与共享配置。** `oxfmt.config.ts` 改用 `@jayyuen66/dsh-plugin-shared/config/oxfmt`；`fast-check` 升到 `5.0.0`，属性测试改为具名导入、`property` 与异步 `await fc.assert`；锁文件与 `.gates/baseline.json` 随根 catalog 重算。

## 0.2.0

### dsh `0.3.0-rc.2` 宿主适配

本版把宿主支持窗口抬到 dsh `0.3.0-rc.2`，并把外部 OCR 契约同步到 `1.14.14`。

### Added

- **新宿主契约。** `engines.dsh`、`@deepseek-ai/dsh-*` peer 与 devDependencies 统一到 `0.3.0-rc.2`，cordis / schemastery 随宿主族到 `4.2.0` / `3.20.0`；`@jayyuen66/dsh-plugin-shared` 下限抬到 `^0.3.5`。
- **shell 方言感知。** `ShellService` 投影新增可选 `program`，`wrapWithHostReaper` 按 `host.shell.program.dialect` 决定是否套 POSIX 回收守护，旧宿主或测试替身缺 `program` 时按平台回退；工具说明同步说明 pwsh 不套守护。
- **`ocrConfigPath` 支持任意 `<dir>/config.json`。** OCR 1.14.5 起通过 `OCR_HOME` 指定状态目录；插件把 `config.json` 所在目录作为 `OCR_HOME` 注入所有 OCR 子进程（含版本探测、`llm test`、auth 与后台作业），传统 `<X>/.opencodereview/config.json` 布局保留 POSIX `HOME=<X>` 兼容前缀。沙箱放行根与提示文案改按实际状态目录计算；`basename` 不是 `config.json` 的路径仍被拒绝。
- **OCR 1.14.14 契约。** `EXPECTED_OCR_CLI_VERSION` / `ocrCliVersion` 抬到 `1.14.14`；`OCR_PRESET_PROVIDERS` 补 `qwen-cloud`；`--analysis` 放开到 workspace 范围（移除仅 commit/range 的拒绝分支与文案），并同步 workspace 快照、`snapshot_size_limit` 与 `run_manifest.input.workspace_snapshot` 投影；工具说明与双语文案更新。
- **Windows exclude 校验。** Windows 上含反斜杠的 `--exclude` glob 模式在构造命令前直接拒绝并给出可读错误；POSIX 行为不变，README 与参数说明同步。
- **设置卡与文档资源。** 更新设置卡分区位次说明、工具行 React key、各 SVG 版本与部署边界内容；中文评审流程海报改为新版 `1344×816` 版式，`docs-assets` 测试兼容单/双引号属性与不低于 1180 的宽度并继续校验 viewBox 同源、可访问性外壳与内部引用。
- **CI 打包探针。** 新增 `probe-install.mjs`（由根真源投影），CI 的 tarball 安装探针改经 `node probe-install.mjs --prod ...` 按 lockfile 做 `npm ci` 校验；`.gates/baseline.json` 同步 lockfile 哈希。

### Tests

- `typecheck`、`lint`、`fmt:check`、`build:client`、`build` 通过；全量 `vitest run --coverage` 通过且行/语句/函数/分支覆盖率均为 100%；`check:pre` / `check:post` 与真实宿主装配记录通过。
- 以 `/Users/yuanjiang/.dsh/profiles/web` 真实 profile 启动 dsh `0.3.0-rc.2` 验证：设置命名空间 `ocr-review`、客户端模块图与 `ocrReview` 只读 Remote（`providers` / `probe` / `mcp` / `auth`）均正常，启动无插件激活告警。

## 0.1.26

### alpha.4 宿主适配

本版把发布口径抬到 dsh `0.2.3-alpha.4`，并同步外部 OCR `1.14.9` 的 provider 目录与会话版本字段。

### Added

- **门禁入口与三枚脚本。** `scripts/gates.mjs` 调 `gatesCli()`；`package.json` 增 `check:gates`（`node scripts/gates.mjs run --all`）、`check:close`（`run --close`，另跑 tests 与 lockfile）与 `check:report`（`run --report`，只报不阻塞），`check` 链改成两段式：`check:pre`（`run --pre`，16 道只要源码的门）排在 `build` 之前，所以带类型错误、lint 违规或格式差异的树不会先被打成产物；`check:post`（`run --post`，coverage 与 assembly-smoke）排在 `test` 之后——覆盖率门读的是 `test` 写出的 `coverage/coverage-summary.json`，排在它之前会把「产物旧于源码」判成红。`check:gates`（`run --all`）保留为一次跑全 18 道门的入口。
- **检查器表。** `typecheckChecks` 逐条 `presetTsc`，覆盖五个程序（`tsconfig.json` / `tsconfig.client.json` / `src/tsconfig.json` / `test/client/tsconfig.json` / `tsconfig.build-scripts.json`）；`lintChecks` 为 `presetOxlint()` + `presetMarkdownlint(markdownlintConfigPath())` + `presetSvglint()`；`formatChecks` 为 `presetOxfmt()`。`unchecked` 白名单逐条写 `checkedBy` 与 `reason`：`.gitattributes` / `.gitignore` / `.npmrc` / `LICENSE` / `pnpm-lock.yaml`。
- **`.gates/baseline.json` 入库，装配证据改为运行时生成。** 前者是 13 道门的棘轮基线（`lint` 不落条目，四道报告门只报不阻塞；本仓逐门为 0）。装配冒烟的证据（真实宿主启动、探针 HTTP 200 且 JSON `ok` 为真、子进程存活）现在由 `node scripts/gates.mjs record --live` 现场取证写进 `.gates/assembly.json`，该路径已进 `.gitignore`、不再入库——证据证明的是「这台机器上的这一次」，提交进来只会让别人继承一份与自己产物无关的读数。CI 不跑这一段：它跑的是 `check:ci`（`check` 去掉末尾 `check:post`），装配证据由本机 `record --live` 现取现写。
- **`devDependencies` 增 `markdownlint-cli2` 与 `svglint`**（走根 catalog）。

### Changed

- **发布 workflow 与 CI 同口径。** `publish.yml` 的验证步从完整 `check` 改为 `check:ci` + `node scripts/gates.mjs run --only coverage`：干净检出没有 `.gates/assembly.json`，完整 `check` 会在 assembly-smoke 判「无证据」而挡住发布；覆盖率仍由 coverage 门在打包前把关。
- **Node.js 下限统一为 `>=24.22.3`。** `engines.node` 从 `^24.22.3 || >=26.13.1` 改为 `>=24.22.3`，两份 README 与生成物口径同步；宿主自身仍按自己的 `engines.node` 决定能否启动。
- **OCR 外部契约抬到 `1.14.9`，并接入同名新增面。** `ocrCliVersion`、`EXPECTED_OCR_CLI_VERSION`、两侧 README、`docs/DETAIL*.md`、两张部署边界 SVG 与 `THIRD_PARTY_NOTICES.md` 同步；`ocr_llm` 的 `providers` 改走 `ocr llm providers --json`，输出为上游 JSON 目录（`name`/`displayName`/`protocol`/`baseUrl`/`models`）；`ocr_session` 的 `run_manifest` 带出 `execution.ocr_version`。`OCR_PRESET_PROVIDERS` 抽成独立清单，并由真实 CLI e2e 与 `ocr llm providers --json` 做集合比对。
- **上游 1.14.7–1.14.9 的内部修复不复制进本包**：`log.showSignature` 背景污染、Git 懒拉取、analysis raw 捕获、Antigravity、`code_search`/`file_read`、H3/H4 报告标题、opencode SDK、llmloop 无工具重试上下文限制与 scan binary sniff buffer 都在外部 CLI 内部；`analysis_meta` 移除的 `template_version`/`tools_version` 本包从未读取，不需要兼容分支。
- **Markdown 首次进 lint 面，存量 5 条清零。** `CHANGELOG.md` 的 MD022 / MD032 与 `README.md` / `README.zh-CN.md` 三条 MD051（目录锚点对不上标题）就地改到 0；`markdownlint-cli2` 现在与 oxlint、svglint 并列在 `lint` 门里。
- **类型逃逸逐处写理由。** 72 处 `as unknown as` 在同一行注释里补 `type-escape: <理由>`；`type-escapes` 门四类各自计数、各自只降不升，缺理由即红。
- **静默吞异常的豁免显式化。** 19 处 catch 补 `gates-allow: <理由>`，写明为什么这里不处置异常；被免掉的命中仍进 `facts`，不再无声放过。
- **用例体内的自报跳过全部改到配置层。** 三处 `skipIf` 从用例里消失：符号链接逃逸与权限位那批 POSIX 专属用例搬到 `test/platform/posix/{cli-symlink-escape,ocr-config-perms}.test.ts`，真 CLI 端到端那一组留在 `test/e2e/real-cli.e2e.test.ts` 但改由收集面决定是否纳入。`vitest.config.ts` 用 `POSIX_PLATFORM_SUITE` 与 `REAL_OCR_SUITE` 决定整份文件收不收集；后者的判据只有一个来源——新增的 `test/e2e/real-ocr.ts` 导出 `locateRealOcr()`，要求候选是**普通文件**且 `version` 子命令真能跑通、输出能被本包解析（PATH 上同名目录或 `.cmd` shim 不算）。配置与用例共用这一份判断，避免漂成「配置说在、用例说没有」。报告里的 `skipped` 因此恒为 0：不满足前置是「没跑」，不是「跑了并跳过」。
- **宿主支持窗口与开发基线同步。** `engines.dsh`、`@deepseek-ai/dsh-*` peer 与 devDependencies 统一到 `0.2.3-alpha.4`；cordis / schemastery 随宿主族到 `4.2.0-alpha.3` / `3.20.0-alpha.3`。两份 README、徽章与第三方声明同步。

#### Tests

- `typecheck` 与单元测试通过；真实 OCR CLI 版本固定契约按仓内 `1.14.9` 判读，本机若装的是更高补丁版，e2e 的版本一致性用例会按契约报差异，不随宿主升级放宽。真 CLI e2e 同时覆盖 `llm providers --json` 的目录形状，并把 provider 名字集合与 `OCR_PRESET_PROVIDERS` 对齐。

本轮接入统一的仓库门禁体系。新增 `scripts/gates.mjs` 作为仓内唯一入口，类型检查、lint、格式、依赖环、密钥、静默跳过、静默吞异常、覆盖率、运行期 DDL、相对引用越界、I/O 容错、类型逃逸与装配冒烟统一交给 `@jayyuen66/dsh-plugin-shared/tool/gates` 的引擎，本仓只声明检查器表与白名单。

### Docs

- **README 精简。** 删除与设置卡重复的字段清单、内部装配细节与重复的 shared 下限段落；目录（TOC）退役，章节按「它做什么 → 安装 → 验证 → 不提供什么 → 用法/边界 → 设置 → 数据与隐私 → 已知边界 → 开发」收敛。
- **设置段与部署表压缩。** 四个超时的分工保留，逐字段长文改为短句；`docs/images/capability-map*.svg` 的版本核对从 `1.14.x` 改为 `1.14.9`。

## 0.1.25

shared 经 catalog 抬到 `^0.3.3`（两份 README 与第三方声明同步）；开发工具链 catalog 与 CI 同步到当期现量（oxfmt 0.81.0 / oxlint 1.96.0 / vite 8.4.1，pnpm 12.25.1）。

本版只抬外部 OCR 契约：`ocrCliVersion` 由 `1.14.4` 抬到 `1.14.6`，命令形态与回执 envelope 在上游 `v1.14.4..v1.14.6` 之间没有影响本包的变化（`session show --json` 仍只回 `summary` / `items`，`session_end` 仍写 `llm_retry_report`；这三点按上游源码 v1.14.6 逐条复核，本机真二进制 1.14.6 的 `version` / `review --help` / `delegate rule` / `session list` 四个免凭据子命令的 e2e 全绿）。

### Changed

- **OCR 契约抬到 `1.14.6`**：`package.json` 的 `ocrCliVersion`、`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION`、两侧 README、随包 `docs/DETAIL*.md` 与两张部署边界 SVG、`THIRD_PARTY_NOTICES.md` 统一到 `1.14.6`（`readme-parity` / `publish-manifest` / `docs-assets` 三门禁对齐）；`lib/session-view.ts` 与 `lib/session-tool.ts` 里「按 1.14.4 核对」的行为注释同步更正。
- 不做硬失败：实测版本与本常量不一致时仍只提示（两侧数字都显示、徽标翻转、摘要 hint 说明），本包始终不安装也不升级外部 CLI。

### Tests

- 补 `host` / `cli` / `ocr-config` / `mcp-config` / `output` / `parse` / `session-view` 等用例，覆盖配置分流与门禁分支（本版行为不变）。

## 0.1.24

本版把宿主契约抬到 `0.2.3-alpha.3`、外部 OCR 契约抬到 `1.14.4`，并修掉三处契约问题：provider row 被 pi-ai 字典遮蔽、`ocr_session` 的 scope/lineage 未进模型视野、`sessionOutput` 双层 JSON。发布前提仍是 shared `0.3.2` 先发布：本包声明 `^0.3.2`，锁文件必须在发布后重新生成。

### Changed

- **shared 版本线抬到 `^0.3.2`**：运行期入口收敛为 `./tool` / `./client`，本仓导入全部迁移；`host` 构建经 `toolImportTransform` 拆分 `/tool`，`client` 仍按 `dsh.client.external` 外置 `/client`。`shq` 改用 shared 的 POSIX 实现；`assertAbsoluteRoot` 改由 shared 的严格路径判据提供（`..` 越过文件系统根直接拒绝并新增 `repoRootEscapesFs` 文案）；`str` / `strOf` / `unknownArray` 等本地副本删除，改用 shared 的 `asText` / `asDisplayText` / `arrayOf`。设置卡接入 `useCardDraft`，Remote 读取器接入 `parseOrThrow` / `remoteMounterOf`。devDependencies 补 `dsh-fs-patch`、`dsh-output-retention` 与 `@rolldown/plugin-transform-imports`（peer 同步）。
- **provider row 按宿主 last-wins 语义生效**：目录里 `settingsPath: []` 的 route 只读 row，`["providers", <p>]` 的才读 pi-ai 字典；同名 route 被 row 覆盖时不再读回旧字典值。providers 去重改为后声明者胜，pi-ai 适配器行改名后由目录 `settingsNs` 反推命名空间。
- **`ocr_session` 补齐 scope/lineage**：`summary.scope` 带 `diffFrom`/`diffTo`/`diffCommit`/`resumedFrom`/`resumeLineage`；`run_manifest` 带 `runId`/`parentRunId` 与 `input` 的 `resolvedBase`/`resolvedHead`/`exactRange`/`sourceArtifactSha256`。
- **`sessionOutput` 改为结构化对象**：list/show/comments 不再在字符串里再套一层 JSON；脱敏改为递归作用在对象上，comments 的正文/代码片段与 items 的 error 仍经过同一道 key 闸。
- **`ocr_session show` 带出冻结的重试报告**：从会话 JSONL 末行 `session_end.llm_retry_report` 读取 `retryReport` 计数（总请求/重试/恢复/失败/取消）；文件或字段缺失时为 `null`，list 不扫盘。
- **`limit` 口径收紧**：只随 list（含 show/comments 缺 id 的回退）出现；带 id 的 show/comments 显式拒绝，不再静默忽略。
- **工具说明补默认等待**：`wait=true` 且 `foregroundWaitMinutes=0/unset` 时，前台等待落到宿主 shell 执行器（`bash-local`/`pwsh-local`）的 `maxTimeoutMs`（默认 10 分钟）；路由段同时写明本插件不按 PR 号拉远端，审 PR 需先 checkout 或传 from/to，按 PR 号直接审走上游 skill 的 PR 模式。
- **文档与客户端**：客户端样式注入迁到 `meta.stylesheets`，不再自行追加 `<style>` 节点；发布面不再随包发 `types/` 声明；README 双语与 `CHANGELOG` 统一到 `^0.3.2`。

### Fixed

- 修复 provider row 覆盖 pi-ai 字典时设置卡读旧值、`select` 写错 OCR `baseURL`/`apiKeyEnv` 的问题；补充“字典 + row 覆盖”“row 在字典之前”“适配器行改名”“同名 row last-wins”四组用例。
- 修复 provider 目录声明了 row、但 `settings.describe()` 没有对应 section 时把同名 pi-ai 字典项也遮蔽的边界：原实现会落到 `ready` + 空清单；现在只有 describe 里真有该 section 才启用 row 投影，否则回退字典并新增对应用例。
- 修复 `ocr_session` list/show 只能看到 `review_mode`、看不到具体 commit/range/父会话与 resolved 范围的问题；`test/session-view.test.ts` 增加 scope/lineage/缺字段归零用例。
- 修复 `ocr_session` 结构化结果仍是字符串、PTC/模型需二次解析的问题。

### Verification

- 本机 `npm run check` 全链通过：`typecheck`、`lint`（79 文件、785 规则，0 error）、`build:client`（53,415 B）、`build`（176,264 B）、`vitest run --coverage`（31 文件 / 862 条）与 `fmt:check`。覆盖率四项均为 100%；新增的重试报告缺失/空文件/坏 JSON/末条非 session_end 分支都纳入用例，递归脱敏也有数组/嵌套对象/非字符串叶子的直接断言。
- `pnpm install --lockfile-only --frozen-lockfile --ignore-scripts` 仍会因 shared `0.3.2` 未发布而 `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`；这是发布顺序阻塞，不是代码回归。发布 shared `0.3.2` 后重新生成 `pnpm-lock.yaml`，再跑 `verify:published` 与 `smoke --tarball`。

## 0.1.23

本版把外部 `ocr` 契约抬到 `1.14.3`，并把审查中发现的「装得上但看不全 / 参数够不到」问题落成实现。`ocr_session` 不再把实测 764–828KB 的 comments JSON 截成 12KB 假完整：`runForeground` 的 spill 文件会被读回，list/show/comments 走结构化投影；comments 默认不返回 OCR 的 `thinking`（它占 707KB/828KB），新增 `commentLimit`（1-500，缺省 100）和 `includeThinking`（缺省 false）。`ocr_session` 的 list/show 摘要带出 `analysisDir`（由 `summary.file_path` 推导）、`run_manifest.terminal_state/run_failure/coverage` 与 `run_manifest` 计数；`action=export` 在 exit 0 后核对 HTML 是否存在。`analysis` 摘要补齐 `submission_status` / `artifact_dir` / cache tokens / `session_id` / `tool_failures` / `retry`，并把 Markdown 的截断改成代理对安全的 `truncateEnd`。

`ocr_delegate_preview` 补上 `backgroundFile` / `rule` / `maxGitProcs` 三个已由 builder 支持的参数；实测 5000 文件仓库输出 820KB，现从 spill 读回完整 JSON，再按每个桶最多 1000 条交给模型，`reviewableDropped` / `excludedDropped` 如实报告省略条数，不再把截断写成「完整清单」。`ocr_delegate_rule` 补上 `rule`，与 repo 内文件校验接线。

### Changed

- **外部 OCR 契约 1.14.3**：`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION`、`package.json` 的 `ocrCliVersion`、两份 README、随包文档与 `THIRD_PARTY_NOTICES` 同步；1.14.3 的 commit `f6379f7` 只改 code_search / tools.json / fixture / 文档，review/scan/session 的 flag 与 JSON 输出形状未变。
- **`ocr_session` 投影**：新增 `lib/session-view.ts`；list/show 摘要只保留身份、范围、计数、终态与失败归因，`comments` 保留正文并默认丢弃 `thinking`；不认识的顶层形状仍回退到脱敏原文。
- **`ocr_delegate_preview` 输出上限**：完整 JSON 先经 spill 读回，再按 `PREVIEW_FILE_LIMIT=1000` 分桶截断；`reviewableCount` / `excludedCount` / `insertions` / `deletions` 仍按完整清单计算。
- **analysis 摘要**：`ANALYSIS_VIEW_SCHEMA` 与 `analysisViewOf` 同步新增字段；`projectSummary` 与 `analysis.markdown` 改用 shared 的 `truncateEnd`，切点不再留孤立代理。
- **provider 面**：`lib/provider-source.ts` 同时读取 `llm-pi-ai` 与单 section 的 `llm-deepseek-api-key`（`deepseek-official`）；目录里的 `defaultBaseURL` 会补齐 settings 省略的端点，单 section profile 也能投影成可选 provider；`markKeyFlags` 改问 `credentialConfigured` + `credentialSource`，与 apply 的 `keyReachableAtOcrRuntime` 同一判据。`renderSelectedConfig` 对内置 provider 的空 baseURL 省略 `url`，交给 OCR preset 的默认端点。模型目录为空时卡片改用 `TextField` 自由输入模型 ID，不再画空下拉。
- **Web Client 工具行**：新增 `src/toolview.ts`，七个 wire 名各注册一条 keyed `tool.call.toolview` 槽；行内用 shared 的 `ToolRow` / `ToolRowGrid` / `ToolRowItem` / `Badge`，只从 `ToolCallViewProps` 的 `phase`、`argsRaw`、`content`、`isError` 取摘要，不读会话状态、不发请求、不重放原始大输出。`ocr_session` 的 `sessionOutput` JSON 字串会被二次解开；`ocr_delegate_preview` 的 `reviewableDropped` / `excludedDropped` 非零才显示。样式由 shared 的 `ensureCardUiCss` 供应，本包只保留设置卡自己的 `CARD_CSS`。
- **工具说明明确设置项边界**：`ocr_review` / `ocr_scan` 的中英文 description 都写明 `maxComments` 是设置卡里的全局设置项、不是调用参数；README 与随包 DETAIL 同步，避免模型把设置项当工具入参。同时写明 `timeoutMinutes` 是 OCR `--timeout` 的调用参数，不是设置卡里的 `foregroundWaitMinutes`。
- **`timeoutMinutes` 设置项更名为 `foregroundWaitMinutes`**：设置卡只影响 `wait=true` 时宿主 shell 等 ocr 的墙钟，工具参数 `timeoutMinutes` 才透传 OCR `--timeout`；两者过去同名，造成“设置项是否等于 `--timeout`”的混淆。旧 profile 的 `timeoutMinutes` 值仍会在新字段缺席时被读取；把 `foregroundWaitMinutes` 改动并保存后写入新名，不动它时旧值继续生效；旧字段不再投影到设置卡。README / DETAIL 增加四个 timeout 字段的分层说明。

### Fixed

- **provider 目录读取失败不再连坐整张卡**：`configurableProviders` 是可选的附加目录，单独 try；它抛错时只按空目录继续投影，`descriptors()` 已给出的 pi-ai provider 仍会显示。
- **DeepSeek profile 读不出可用行时不再假装 ready**：section 存在但每条 profile 都缺 baseURL/形状坏时，返回 `settings-failed` 并点名**实际命中**的 section（默认 `llm-deepseek-api-key`，目录改成 `renamed-deepseek` 时也一样），不再给空白选择器，也不再误导用户去查一个不存在的默认命名空间。
- **目录行缺 `displayName` 不再打穿设置卡**：`providerFromProfile` 只在字符串上 trim，缺字段回退 provider 名；DeepSeek 目录缺席时的显示名移入 UI 文案表。
- **自定义 provider 的空 baseURL 不再覆盖既有 `url`**：只有非空 baseURL 才写 `url`，与注释里「不写空串覆盖」一致。
- **`analysis_meta.tool_failures` 的 total 与可见条目对齐**：坏形状条目不再让 `total` 比实际可渲染的失败行多。
- **两处 spill 读回逻辑收进一处**：`lib/output-file.ts` 的 `completeOutputText` 由 host 与 session 工具共用，删掉逐字重复。
- **会话空评论与投影脱敏**：`ocr_session(action=comments)` 的空数组现在投影成 `kind=comments,total=0`，不再被回成「暂无历史评审会话」；`sessionOutput` 的 JSON 投影统一过 `redactKeyMaterial`，评论正文/代码片段里的密钥形态不会因换结构化形状而绕过脱敏。
- **工具行的 compare 与重复键**：`ocr_session(action=compare)` 的平铺 `counts` 现在能被工具行读到；`ToolRowItem` 的 key 加索引，避免 `ocr_delegate_rule` 的「规则」标签重复时 React 复用错行；规则分组标签改为「规则分组」。
- **工具行评论数改用 `total`**：`ocr_session(action=comments)` 的 `comments` 数组是 `commentLimit` 截断后的展示面，工具行原先把数组长度当总数；现在优先读投影里的 `total`，缺失才回退数组长度，`commentLimit=1` 时不会把 87 条评论显示成 1 条。
- **`toolTimeoutMs` 的默认说明收窄**：1 小时只兜 `wait=true` 的前台工具调用，默认 `wait=false` 的后台启动即返回、不经过它；文档不再把“1 小时”说成覆盖“几小时”的审查预算，几小时级长审查走后台或同步抬高 `foregroundWaitMinutes` 与 `toolTimeoutMs`。
- 透传凭据的 `credentialConfigured` / `credentialSource` 两问并行发出，同一 provider 的 key 探测不再串行等待。

### Verification

- `./node_modules/.bin/vitest run`：30 个文件、828 条全通过（含新增 review 反馈、工具行 total、provider 改名坏 profile、设置名迁移与 timeout 工具说明的回归用例）；`npm run typecheck`、`npm run lint`、`npm run fmt:check` 通过；`npm run test` 的四项覆盖率均为 100%；`node build-host.mjs` 与 `node build-client.mjs` 已按最终源码重建（host.js 391,667 B、client.js 53,592 B），产物新鲜度门禁绿。
- 真 CLI 版本核对：本机 `ocr 1.14.3` 与 `EXPECTED_OCR_CLI_VERSION` 相等。真 `ocr delegate preview --rule … --background-file … --max-git-procs 4 --format json` 对 5000 文件仓库退 0、输出 820,388 B；真 `ocr delegate rule --rule …` 退 0。`/tmp/sess-*.json` 真实会话经 `lib/session-view.ts` 投影：list 27,891→855 B、show 39,437→7,237 B、comments 764,154→48,413 B（87 条、thinking 全量省略）。
- 真实宿主沙箱（`/Users/yuanjiang/.dsh/profiles/tmp`，dsh 0.2.3-alpha.2，link 安装）：`--dump-config` 命中 `@jayyuen66/dsh-ocr-review` 层；web 宿主在 127.0.0.1:4318 启动后，设置卡渲染实时 provider（ARK / deepseek-v4.1-flash，5 字段）、`共 2 个 · 2 运行中`，`/api/ocrReview/providers` 与 `/api/ocrReview/mcp` 均 200，控制台零消息；`检测版本` 回执 `ocr 版本：1.14.3`。会话里实际触发 `ocr_review` / `ocr_session(list/show/comments)`，工具行用 shared 的 `ToolRow` 渲染出状态、仓库、范围、会话数与评论数；OCR 自身因 provider `context canceled` 在 9/16 文件处中止（7 文件未审完，已产出 8 条评论、225 次工具调用），这不是本包工具失败，也未续跑。

## 0.1.22

`dsh-ocr-review` 补上 OCR 1.14 的行为/影响分析（`--analysis`）与它自己的预算（`--analysis-max-tokens-budget`）。`ocr_review` 新增 `analysis` / `analysisMaxTokensBudget` 两个参数；解析层把顶层 `analysis`（人读 Markdown）与 `analysis_meta`（`execution_status` / `submission_accepted` / `usage` / `errors` / `warnings` / 范围与引用计数）收成摘要里的 `analysis` 字段，报告截到 6000 字符并单列 `markdownTruncated`。`wait=true` 时报告随摘要返回；后台模式的结果落在会话自身的 `analysis/` 目录（`ocr_session(action=show)` 显示路径）。分析是 Review 之外的一趟独立任务：失败或跳过只体现在自己的 `analysis.status` 与 `errors`，不改写 Review 的 `ok`/`status`。`--analysis` 只支持 commit/range，不能与 preview/resume 同用；单独给预算而无 `analysis=true` 会在起进程前拒绝，而不是让 OCR 静默忽略。

外部 `ocr` 契约抬到 `1.14.2`（`package.json` 的 `ocrCliVersion`、`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION`、两份 README、随包文档与 `THIRD_PARTY_NOTICES` 统一）。本机与 npm `@alibaba-group/open-code-review` 最新版均为 1.14.2；真二进制 e2e 逐条核对版本、`review --help` 的两条 Analysis 旗标、`delegate rule` 的 JSON 结构与 `session list` 空态。分析报告本身只用 fixture 验证解析链（未实跑一次带 `--analysis` 的评审，避免消耗模型额度）。

## 0.1.21

外部 `ocr` 契约抬到 `1.13.13`（`package.json` 的 `ocrCliVersion`、`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION`、两份 README、随包文档与 `THIRD_PARTY_NOTICES` 统一；`test/remote.test.ts` 的版本 fixture 改从契约常量派生，契约抬版时不再出现「契约已是 A、fixture 还在报 B」的假红）。flag 面与 1.13.10 的差异只有 `session list --branch` 一处新增与两条帮助文案（`--to`、`--max-tokens-budget`）。对外工具名单不变，`ocr_session` 多一位 `branch`。

### Added

- **`ocr_session` 的分支过滤**：list 透传 OCR 1.13.11 的 `--branch`（session_cmd.go：与会话记录的分支精确匹配、先过滤后 limit；`--json` 空结果回 `[]`）。show/comments 带 id 时拒绝（`branchOnlyForList`），缺 id 回退成 list 的两支照样生效；compare/export 与 limit/severity 同闸拒绝。

### Changed

- **Typert 读取器骨架收编 shared**：`src/remote.ts` 的 `RemoteHost` / `RemoteMounter` / `isRemoteMounter`（七仓逐字副本）改从 `@jayyuen66/dsh-plugin-shared/lib/typert-client` 取用；行为不变（输入全为 JSON 记录，守卫判据逐字同）。shared 经 catalog 抬到 `^0.2.12`，`pnpm-lock.yaml` 经 `pnpm install --lockfile-only` 重解到 registry 现量；devDependencies 补 `react-dom`（`^19.3.0`，与 react 相邻）——shared 0.2.12 的 card-ui 经 `createPortal` 引 `react-dom`，本仓客户端测试经 ESM 链解析到它（与 danger-guard / dir-prep / session-rescue 的既有供应同形）。
- **非零退出不再丢 partial 结果（OCR 1.13.12 退出契约）**：上游 review_cmd.go 的 `reviewManifestRequiresNonZeroExit` 把「partial 带运营性失败（timeout/provider/config/panic/unknown 任一）」从退 0 改成退非零，结果照常发布。本包前台路径照旧会整份丢弃已审出的评论；现在 `foregroundSummaryOf` 收编这一收尾（`error` 入参）：有可用覆盖（解析 ok 且 coverage 的 completed+reused > 0）就交回摘要，hint 尾部标注「评审不完整」并附失败计数与明细；拿不出可用覆盖才走原错误路径（coverage.failed 明细附在失败详情上，行为不变）。`lib/parse.ts` 的退出码注释随新契约改写。
- **branch 模式放开 from-only**：scopeFlags 不再要求 from+to 同给——OCR 1.13.10 起（shared_flags.go 的 `normalizeDiffTarget`）对只给 `--from` 的 review/delegate 把 `--to` 折成 HEAD。只给 `--to` 仍拒绝（`branchNeedsFrom`），与上游 `--from is required when --to is specified` 对齐。
- **`withCoverageDetail` 补上 size 闸**：非零退出且 `--output` 超过 `OUT_FILE_MAX_BYTES` 时原样交回原错误，不再整份读进内存——护栏意图不分成败两条路。

### Verification

- `pnpm run check dsh-ocr-review` 全绿（typecheck、oxlint 0/0、两个 bundle 重建、`vitest run --coverage` 四项 100、oxfmt，噪点 0）。
- 变异测试逐条命中：partial 判据去掉 coverage 计数闸 → 只「partial 标签但完成条目为零」那条红；scopeFlags 恢复强制 from+to → 只 from-only 用例红；摘掉 show 的 branch 拒绝 → 只 branch 用例红。
- 真机（brew 装的 `open-code-review 1.13.13`）：分叉仓库 `review --from main --preview` 退 0 且只列 feature 侧文件；`session list --branch` 空结果回 `[]`；`review --to main`（缺 from）仍被 CLI 拒绝。
- 根上 `verify:link` 9/9 与新鲜度绿。

## 0.1.20

将 `@jayyuen66/dsh-plugin-shared` 抬到 `^0.2.10`。设置卡吸底保存条的旧固定 id 冲突与底色随 shared 修复；shared 的 `registerSkill` 在 effect 挂不上时立即撤销注册并回 `false`，本包 skill 不会再在卸载后留在目录里（`lib/skill.ts` 的入参类型随之收紧为 shared 的 `SkillRegistryContext`，让 `effect` 撤销权这条契约在类型上可见）。设置卡组件改回由 shared 供应：`cordis.patch.yml` 显式插入固定 id `dsh-plugin-shared` 的供应行（停用后卡片失去 shared 组件供应），`package.json` 的 `dsh.client.external` 声明 `@jayyuen66/dsh-plugin-shared/client`，client bundle 外置该行并开启 minify（实测 45,781 B，shared card-ui 的字节不再计入本产物；`verifyName` 的包名同源判据随之从产物文本计数改为读源码声明）。工具、Remote 方法与配置项不变。

## 0.1.19

market 热挂与 bundle 层双路径装载时第二份 `apply` 整份让路（此前第二遍会撞「同名已注册」把 fiber 打成 failed）；设置卡接「有字段越界就不许保存」那道门禁；卡片样式改用 shared 的共享 `<style>`；shared 抬到 `^0.2.9`，输入框不再撑出容器、小节内补上纵向间距；外部 `ocr` 契约抬到 `1.13.10`，工作区也能恢复评审，设置卡补上扫描深度那组旋钮。对外工具与 Remote 方法名单不变。

### Added

- **单实例锁**：`apply` 在 `resolveHost(ctx)` 之后用 shared 的 `claimInstance` 抢 `INSTANCE_LOCK_KEY = "@jayyuen66/dsh-ocr-review/instance"`，抢不到就 `console.warn` 一行「本次装配让路，工具与设置卡由在册的那一份提供」并直接返回。成因是 dshmarket 运行期热装会在 `<profile>/.dsh-market/` 下造一棵它自己的 Include 子树（`mkt-*`，`file://` 直连 `host.js`），与 profile 的 bundle 层解析到同一份模块却各起一个 fiber ⇒ 同一进程里 `apply` 跑两遍，第二遍的工具、prompt section 与 Typert Remote 服务注册全部撞名。锁随在册那一份的 fiber 卸载自动释放；双挂只发生在用户经 market 现场启用插件的那一次会话里（`hot-*.yml` 每次 boot 被 wipe），下一次启动只剩 bundle 层一条，自己就会恢复。
- **设置卡的扫描深度（`ocr_scan` 缺省值）**：卡片新增「扫描深度」小节两枚 volatile 键 —— `scanMaxTokens`（`--max-tokens`，0 = 不传、用 CLI 模板的 58888；它在提示词超过这个数的 80%（47110）时告警并收敛）与 `scanConcurrency`（`--concurrency`，0 = 不传、用模板的 8）。另三枚进部署段、不进卡：`scanMaxTools`（0 = 模板的 60；scan 侧**只升不降**，小于 60 完全无效）、`scanNoPlan`、`scanNoDedup`（默认为假）。缺省值的补入由新增的 `lib/scan-defaults.ts` 承担，**模型显式传的值一律优先**，且 0/假一律**不落键**（落成 0 会被下游 `pushFlag` 当成「模型传了 0」，`--concurrency` 的下限是 1，当场抛错）。
- **回归测试 `test/scan-defaults.test.ts`（8 条）**：只补缺的、0/假不落键、部署值非零时确实补进去、模型给 0 也算给了、不改入参；`test/host.test.ts` 的两条契约表（`EDITABLE` 加两位、`DEPLOYMENT` 加三位）与 `schemaDefaults()` 的五个字面值同步。
- **回归测试 `test/instance-lock.test.ts`（6 条）**：空作用域抢到且锁名落进服务表 / 已有一份在册时让路且**不再尝试 provide** / `provide` 抛错时让路、不把异常抛给调用方 / 没有注册口时放行（能力缺席不是重复）/ `reflect` 在但没有 `provide` 时放行 / 两个不同键互不影响。`test/host.test.ts` 另加一条装配级用例。

### Changed

- **两处逐字重复收进 shared**：`lib/skill.ts` 的注册正文换成 shared 的 `registerSkill(ctx, spec)`，本文件只剩 `SKILL_NAME` 与收 spec 的那一层；`lib/messages.ts` 的 `format()` 换成 shared 的 `fillPlaceholders`。
- **`format()` 的缺值语义从「替空串」改成「保留原文」**：漏传参数时原样留着的 `{xxx}` 一眼可见。`test/i18n.test.ts` 那条断言随之改判。
- **卡片样式改用 shared 的 `ensureCardUiCss()`**：不再把 `CARD_UI_CSS` 整段拼进本仓的 `<style>`，改为固定 id `dsh-card-ui-css` 的幂等注入 + 引用计数。
- **`OcrCard` 抽出 `useSettingsDrafts(value)`**：把 `touched` / `settingsBusy` / `saveError` / 越界三件与 `setField` / `discard` 收进一个 hook。抽出的直接原因是把越界那两位塞进 `OcrCard` 之后它达到 125 行，撞 `eslint/max-lines-per-function`（120）。
- **OCR 契约抬到 `1.13.10`**：`package.json` 的 `ocrCliVersion`、`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION`、两份 README、随包文档与 `THIRD_PARTY_NOTICES` 统一到 `1.13.10`。flag 集合与 1.13.9 逐格相同（`git diff` 确认 `registerReviewFlags` / `registerScanFlags` 零变化），新增的四条 Features 里只有 workspace resume 影响本包（见下条）；`1.13.10` 的 Markdown 摘要渲染只动 CLI 人读输出，`--format json --audience agent` 这条机器路径不受影响。
- **workspace 也能恢复评审**：删掉 `buildReviewCommand` 里「workspace 不许带 `--resume`」的前置拒绝。1.13.10 删掉了上游那条硬拒（`review_cmd.go` 的 `loadReviewResumeState`），提前拦反而会拦住一个本来能恢复的会话——能不能恢复改由 OCR 自己按 identity 判（基准 commit 与未提交改动都没变才放行）。`test/cli.test.ts` 那条用例随之改判。
- **`effort` 的标签写明只对 review 生效**：改成「评审深度 (effort，仅 review)」/「Review depth (effort, review only)」，hint 补一句解释 —— 上游只在 `review` 上注册 `--effort`，而它唯一改变的 `MaxReviewRounds` 在 `scan_template.json` 里根本不存在（`effort.go` 的 `ApplyEffort` 只有一行赋值），所以调它不会让扫描更深。扫描深度看「扫描深度」小节。
- **运行时依赖 shared 抬到 `^0.2.9`**；`THIRD_PARTY_NOTICES.md` 里那一行同步改成 `catalog（伞根 ^0.2.9）`。

### Fixed

- **越界数字草稿会被静默丢掉**：`NumberField` 对越界草稿**不调 `onChange`**，于是它根本不进 `touched`。两个数字字段（`maxComments` / `timeoutMinutes`）现在都接 `onInvalidChange` 上报，卡片据此灰掉保存并在保存条上点名「有字段超出范围，先修正或撤销后再保存。」（`src/ui-messages.ts` 的 `invalidFields`）；`resetToken` 在保存/撤销后把框里的非法草稿清回已提交值。
- **越界时连撤销都点不动**：上一版把「有未保存改动」与「有越界字段」混成保存条的一个 `disabled`。现在 `SaveBar` 分开算：保存被 `blocked` 拦下，撤销保持可点。
- **输入控件撑出容器**（shared 侧）：MCP servers 的 textarea 与 ChatGPT（OCR auth）的输入框原先右边缘顶到卡片外——`.dsu-input` 是 `width:100%` + 左右各 12px padding + 1px 边框，默认 `content-box` 让它比容器宽 26px（1280px 视口实测 1258 vs 1232）。`.dsu-form` 整棵子树现在统一 `border-box`。
- **小节内相邻元素间距为 0**（shared 侧）：MCP servers 小节里 textarea 的下边框直接贴着「保存 MCP」按钮。现在 `.dsu-form .dsu-section>*+*` 给 10px，`.dsu-sectionHint` 4px，`.dsu-field` 之间仍 0。

- **workspace 恢复被拒时模型只能读到英文长句**：OCR 回的是 `resume rejected: …` 一族（`resume_identity.go` 十余处），原文对模型没有行动价值。`host.ts` 的 `failureDetail` 现在只认这一族前缀并换成本包的说明（附中文与原文，原文供排障），其余英文错误一律原样带回——把不认识的失败也翻译掉等于让模型读不到真因。`test/host.test.ts` 加两条互为对照的用例。
- **scan 缺省值会污染 preview 的「已忽略参数」清单**：设置里的 `scanMaxTokens` / `scanConcurrency` 曾在 preview 判完之前就补进参数，于是预览回执把这两个设置缺省误报成模型显式传的参数。现在缺省值留到 preview 分支之后才补（`host.ts` 的 `registerScanTool`），与 `lib/preview-params.ts` 里「只列显式给出的」判据一致；`test/host.test.ts` 加一条对照用例。

## 0.1.18

外部 `ocr` 契约抬到 `1.13.9`；设置页多出一级分区与官方图标；工具结果带上可判的错误码、调用态卡片与前台耗时；常驻提示词缩成摘要、规则全文改为按需加载的虚拟 skill。对外工具与 Remote 方法名单不变。

### Added

- **工具错误码**：新增 `lib/tool-error.ts` 的 `OcrToolError extends HarnessError` 与七枚码（`OCR_BINARY_MISSING` / `OCR_TIMED_OUT` / `OCR_ABORTED` / `OCR_COMMAND_FAILED` / `OCR_BAD_ARGUMENTS` / `OCR_OUTPUT_SHAPE` / `OCR_JOBS_UNAVAILABLE`），`host.ts` 的抛错点逐处换成它（唯一保留 `new Error` 的是 `resolveHost` 的装载期守卫——那不是工具失败）。理由：宿主 `errorInfo()` 判的是 `error instanceof HarnessError`，判不中时 `ToolFailure.info` 整块消失且静默；类身份按模块实例算，所以 `@deepseek-ai/dsh-error` 必须走 `peerDependencies` 才与宿主同一份，写进 `devDependencies` 会被 rolldown 内联成第二个类。`lib/output.ts` 的两处校验失败记 `OCR_OUTPUT_SHAPE` 而不是 `OCR_BAD_ARGUMENTS`：错在本包自己的出口，模型改参数救不了。
- **调用态卡片**：新增 `lib/present.ts`，七个工具各声明 `presentCall`（review/scan/delegate_preview 是 `search`，delegate_rule/session/rules_check 是 `read`，llm 是 `other`），标题取参数里已有的值、取不到回落工具名。此前七个工具在时间线上都是同一种默认卡片。
- **虚拟 skill `ocr-review`**：`lib/skill.ts` 把路由规则的**全文**注册成虚拟 skill，常驻 system prompt 只留摘要（`routingSummary`）。规则原文中文由 2694 B 缩到 1215 B、英文 3028 B 缩到 1388 B。`ctx.skills` 是可选服务（不进 `inject`）：精简 profile 没装 `dsh-skill` 时照常装配，只是全文按需加载不了。
- **前台作业耗时**：新增 `lib/duration.ts` 的 `formatDuration` 与 `lib/foreground-summary.ts` 的 `foregroundSummaryOf`，`ocr_review` / `ocr_scan` 的前台回执多一句实测墙钟（`elapsedNote`）。**后台作业不加**：后台的时长由 `job_output` 的轮询节奏决定，写进回执只会误导。
- **设置页一级分区与图标**：`settings.section` 注册 `id: "ocr-review"`、`order: 32`（排在宿主既有的 account/general/models/plugins/agent-presets 之后），`settings.section.icon` 用同一 id 挂官方标记。两个 id 必须逐字相同——对不上时宿主一条都不渲染，症状是分区还在、图标一直是默认齿轮。`plugins.bundle.config` 那一份保留：插件详情页与设置页两处都显示同一张卡片。

### Changed

- **OCR 契约抬到 `1.13.9`**：`package.json` 的 `ocrCliVersion`、`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION`、两份 README、随包文档与 `THIRD_PARTY_NOTICES` 统一到 `1.13.9`（readme-parity 门禁对齐）。逐条核对上游 `v1.13.7..v1.13.9` 后确认本包不受破坏性变更影响：1.13.8 移除 `--tools`（本包从未使用）、`session list --json` 的 `null` 改 `[]`（本包两种都认）、manifest 新增 `coverage.excluded` 键（本包只读五个既有键，多出的被忽略）、MiniMax 模型名单收缩（provider 名单零变化，本包那张表逐名相同）、scan 的 `PLAN_TASK` 预检实现搬家（200 行语义未变）。真二进制实测：`session list --json` 对无 sessions 目录的仓库答 `[]`，`review --help` / `scan --help` 都不再有 `--tools`。
- **工具级墙钟改成部署值**：新增 `toolTimeoutMs`（非 volatile，默认 3600000），由宿主 `tools.register` 时读一次。**它是兜底天花，不是 OCR 的时长预算**——`timeoutMinutes > 0` 时本包走 `onExpiry: "none"` 加自管截止、刻意绕开 `shell.maxTimeoutMs`，一次整仓 `ocr_scan` 跑几个小时是正常的。此前按「宿主 shell 上限 10 分钟 + git 探测 10 秒」算出的 15 分钟会在一次正常的长审查中途掐断，而模型只看得到宿主那句 `tool call timed out after Nms`、看不到本包的归因。
- **会话导出的回执改成 present 指引**：`sessionExportHint` 不再只说「路径在 sessionOutput 里，直接用浏览器打开」，而是点名 `present` 工具（把路径写进 `present` 的 `files`，用户才能在回合结束后一键打开）。
- **宿主开发基线抬到 `0.2.2-rc.2`**：`devDependencies` 整组 `@deepseek-ai/dsh-*` 抬到 `0.2.2-rc.2`，补 `@deepseek-ai/dsh-skill`；`peerDependencies` 与 `engines.dsh` 的支持窗口由 `^0.2.2-rc.1` 收到 `^0.2.2-rc.2`，并新增 `@deepseek-ai/dsh-error` 为 optional peer。

### Fixed

- **两处注释与数值过期**：两份 README 的部署表把 `toolTimeoutMs` 默认值写成 `21600000`（6 小时，是更早一版的取值），与 `host.ts` 的 1 小时不符，已改正；`test/host.test.ts` 里同时留着「默认 15 分钟」和「1 小时」两段互相矛盾的注释，已删掉前者。
- **过期时间戳的 pnpm-lock 与 catalog**：`pnpm-workspace.yaml` 由根 `sync` 重新投影，`pnpm-lock.yaml` 随 `pnpm install --lockfile-only` 重解（+18 行，只有 `@deepseek-ai/dsh-error` 与 `@deepseek-ai/dsh-skill` 两条新依赖）。

### Verification

- `pnpm run check dsh-ocr-review` 全绿（typecheck × 5 project、oxlint 0/0、oxfmt、两个 bundle 重建、`vitest run --coverage` 四项 100、噪点 0）。
- 变异测试逐条命中：图标与分区 id 改成不同值 → 门禁红；`host.js` 的 `@deepseek-ai/dsh-error` 说明符改成不存在的名字 → 门禁红；工具级墙钟改回 15 分钟 → 期望表红。
- OCR 侧三条行为变更用真二进制核对（构建 `v1.13.9` 源码树后 `session list --json` 答 `[]`、`--tools` 已不存在）；版本不符只作为提示报出，从不中断评审。

## 0.1.17

设置卡的下拉候选与说明浮层不再漂到浏览器最左边；shared 抬到 `^0.2.8`（含运行时几何自检），CI 的 action 钉版升到最新。对外工具与 Remote 方法名单不变。

### Fixed

- **下拉候选与说明浮层被钉在视口左边缘**：`.dsu-menu` 与 `.dsu-tip` 的 `position-area: block-end span-inline-start` 选中的是「行内起始列 + 中间列」，而 `position: fixed` 下该区域的起始边是**视口左边缘**、不是触发器左边缘，再叠一条 `justify-self: start`，浮层就落在 `x=0`。改为 `block-end span-inline-end`——真实 Chromium（patchright headless，156.0.8078.4）实测：1440px 视口、触发器左边缘 860px，改前浮层左边缘 0，改后 860；触发器贴到右侧时 `flip-inline` 会改成右边缘对齐，贴到视口底部时 `flip-block` 翻到上方。
- **锚定没兑现时改回 JS 矩形定位**：`select.ts` 与 `field.ts` 的 `place()` 此前只要 `CSS.supports("position-area: block-end")` 为真就直接 `return`，方向性错误没有任何兜底。现在锚定后先量一次浮层矩形，用 shared 0.2.8 的 `anchorPlacementOff` 判它是否真贴在触发器上（行内起始边或结束边任一在 2px 容差内贴住，且块向落在触发器下方或上方），不通过才把 `position-area` 显式置 `none` 再写 `left` / `top`。顺序是承重的：实测同时留着 `position-area` 只写坐标时块向仍由锚定决定（浮层 `y` 落在 314 而不是 160），必须先关。回退是单向的——同一个浮层一旦走过 JS 路径，后续 `resize` 不再尝试锚定，避免两个定位源来回抢。
- **回归测试**：`test/card-ui.test.ts` 新增 `anchorPlacementOff` 的四种对齐形态（左边缘对齐、`flip-inline` 右对齐、`flip-block` 翻上方、两轴都不沾）与容差边界，以及三条锚定用例（浮层真贴住时不写 JS 坐标、被钉到视口左侧时改写坐标并关掉 `position-area`、回退过的浮层不再重试锚定）。

### Changed

- **运行时依赖 shared 抬到 `^0.2.8`**：`pnpm-workspace.yaml` 的 catalog 由根 `sync` 投影，`pnpm-lock.yaml` 随 `sync:lock` 重解；`client.js` 按新 shared 重建，内联的 `CARD_UI_CSS` 逐字节等于已装 shared 导出的那一份。0.2.8 新增的 `anchorPlacementOff` / `ANCHOR_PLACEMENT_TOLERANCE` 只被卡片内部使用，本包对外工具与 Remote 方法名单不变。
- **CI 的 action 钉版升到最新**：`github/codeql-action` 的 `init` / `analyze` / `upload-sarif` 由 `v4.39.2` 升到 `v4.39.3`（`33d7b85da1a04171e211befe2c739303b9a4c066`）。钉版仍是 40 位 commit SHA + 版本注释，由根 `scripts/upgrade-actions.mjs` 现量比对上游 tag 后改写，`--check` 可复跑。

## 0.1.16

外部 `ocr` 契约抬到 `1.13.7`；宿主开发基线抬到 `0.2.2-rc.2`，支持窗口收到 `^0.2.2-rc.1`。对外工具与 Remote 方法名单不变。

### Changed

- **OCR 契约抬到 `1.13.7`**：`package.json` 的 `ocrCliVersion`、`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION`、两份 README、随包文档与 `THIRD_PARTY_NOTICES` 统一到 `1.13.7`（readme-parity 门禁对齐）。1.13.7 的命令形态与回执 envelope 与 1.13.6 兼容（真二进制 e2e 取证）；`--no-plan` 文案补出 1.13.7 起不足 200 行的文件已自动跳过 PLAN_TASK 预检。上游移除 `--tools` 的破坏性变更在 1.13.7 之后的未发布 master，本包不用该旗标，不受影响。
- **宿主开发基线抬到 `0.2.2-rc.2`**：`devDependencies` 整组 `@deepseek-ai/dsh-*` 抬到 `0.2.2-rc.2`，并补上 rc.2 新增的 `@deepseek-ai/dsh-error`（`dsh-llm` 的精确 peer，`autoInstallPeers: false` 下须显式声明）。
- **支持窗口收到 `^0.2.2-rc.1`**：`engines.dsh` 与 `@deepseek-ai/dsh*` peer 由 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 改为 `^0.2.2-rc.1`（单条 0.2.2 线）；`@deepseek-ai/schemastery` peer 由 `^3.18.5 || ^3.18.6-alpha.1` 收到 `^3.19.0`。devDependencies 仍精确钉版。

### Fixed

- **Windows + `ocrSandbox=inherit` 不再静默跑不通**：dsh 0.2.2-rc.2 起，Windows 的
  `additionalWritableRoots` 只作用于宿主的文件工具、不再下发给受限子进程（rc.1 是直接抛
  `SANDBOX_UNSUPPORTED_POLICY`）。`inherit` + `workspace-write` 在 Windows 上现在与
  `read-only` 同样在起进程前拒绝，并点名 OCR 写不了的状态目录、让部署改用 `full`；
  `platform` 由 `hostSandboxPolicy` 从 `process.platform` 注入判定层，中英文案、两份 README
  与两份详情文档同步。测试：`test/sandbox-policy.test.ts` 两条平台判决（win32 拒绝、
  win32 + `full` 照常放开）+ `test/host.test.ts` 一条接线用例（拒绝且不起进程；POSIX 的
  两条放行用例把宿主平台钉成 POSIX，Windows CI 上仍验接线而不是平台判据）。

## 0.1.15

跟随 open-code-review 上游 `1.13.6`（npm latest）：版本核对契约抬到 1.13.6，`--max-tools`
的帮助文案按 1.13.5 起的精确语义纠正，`ocr_review` 的工具描述补出 workspace 模式不再套
`.gitignore` 这条行为；上游其余变化随 CLI 生效，本包只透传并在此记清。对外工具与 Remote
方法名单不变。

### Added

- **部署级开关 `ocrSandbox`**（默认 `full`）：`full` 保持 0.1.14 起的行为——每个 ocr
  子进程都按 `danger-full-access` 请求；`inherit` 改为跟随宿主执行器自报的
  `ShellService.sandboxMode`，`workspace-write` 时只放行工作区根，另把 OCR 状态目录
  （`$HOME/.opencodereview`，随 `ocrConfigPath` 重定向）与系统临时区作为
  `additionalWritableRoots` 交下去，`read-only` 与认不出的模式直接拒绝并报出它写不了的那个
  路径。判定与放行根的 mkdir+realpath 收在 `lib/sandbox-policy.ts`；三条新报错文案（中英）
  进 `lib/messages.ts`；`README.md`/`README.zh-CN.md` 的部署键表与两份详情文档的清单各加
  `ocrSandbox` 一行。测试：`test/sandbox-policy.test.ts`（9 条判定表）+ `test/host.test.ts`
  四条接线用例（前台/后台带放行根、`read-only` 拒绝且不起进程、认不出的值回落 `full`）。
  默认取 `full` 是刻意的：收窄会改变既有部署的权限面，想要围栏的部署显式写那一行。

### Changed

- **OCR 契约抬到 `1.13.6`**：`package.json` 的 `ocrCliVersion`、`lib/cli.ts` 的
  `EXPECTED_OCR_CLI_VERSION` 与代码里那处注释样例、`test/remote.test.ts` 的 stub 回执与断言、
  两份 README、`docs/DETAIL.md` 与 `docs/DETAIL.zh.md` 的期望版本和钉版本的装法行、
  `THIRD_PARTY_NOTICES.md` 的验证版本行，统一到 1.13.6；`lib/config-store.ts` 的内置 provider
  名注释随同一版更新。此前停在 1.13.5，而 `ocr version` 自述不带 `v` 前缀，用户装完 1.13.6
  会在每次评审时收到「实测与核对版本不一致」的提示（只是提示，不中断评审）。
- **`maxTools` 文案按精确语义纠正**（`lib/messages.ts`、`host.ts`）：1.13.5 起 review 的
  `--max-tools` 正值是**精确设置**——`1-49` 仍由 OCR 抬到 50，`≥50` 直接生效（review 模板默认
  100，所以 `50-99` 会把上限从 100 压到该值，超过 100 才往上抬）；scan 侧不变，只在大于模板
  默认（60）时生效、`1-49` 也不抬。旧文案「1-49 会被抬到 50，帮助文本 min 50」会让 `50-99`
  看起来无效，而它从 1.13.5 起就是能生效的（上游 #1118）。
- **`ocr_review` 描述补出 workspace 的忽略规则**（`lib/messages.ts`）：1.13.5 起 workspace
  模式不再套 `.gitignore`（上游 #1837），被 ignore 的**跟踪**文件同样计入审查范围；描述里
  写明这句，模型不会再按旧印象认为它们被排除。

- **`timeoutMinutes` 的正值改由本包自管**（`lib/run-scope.ts` + `host.ts` 的 `runForeground`）：
  宿主 `bash-local` 把 `shell.maxTimeoutMs` 默认钉在 60 万毫秒，且 `ShellService` 不暴露这个
  上限，所以插件原先「0 = 请求宿主上限」的写法让所有请求都在 10 分钟被截短。现在：0/未设置
  仍是「请求宿主上限」（语义不变，确实由宿主收敛）；**大于 0 的分钟数由本包自己计时**
  （请求宿主时 `onExpiry: "none"`，到点由插件 abort 并按配置的分钟数报错）。超时文案也分开：
  原 `execTimedOut` 说明「= min(请求, 宿主上限)」，新增 `execTimedOutExplicit` 只说
  timeoutMinutes 与「宿主的 maxTimeoutMs 不参与」，不让用户去调错那一格。
- **`startupVerify` 只做本地版本测量**：装载期不再真跑 `ocr llm test`——那是一次真实的
  provider 请求，付费 provider 每次宿主装载都会计费一次调用。端点检查改由卡片既有的
  「测试连接」与「应用」时的 `autoVerify` 触发；`GET providers` 载荷里也不再带
  `endpointVerify` 那一格（卡片没有可显示的装载期结论）。探针本身仍经 `lib/probe-guard.ts`
  的 `containedProbe` 兜住异常，并随插件卸载一起 abort。

### Docs

- `README.md` 的验收清单里一处包名笔误（`@jayyuen666/dsh-ocr-review`，三个 6）改回
  `@jayyuen66/dsh-ocr-review`，与 `package.json` 的 `name` 一致。

### Fixed

- **`ocrBackgroundMaxMs` 兜底窗口对有主作业真的生效了**（`host.ts` 的
  `enforceOcrDeadline`）：走查宿主 `dsh-jobs-local` 的 `assertAccess` 发现，作业一旦带
  owner，`wait`/`kill` 就必须带同一个 caller，否则抛 `job … belongs to another session`；
  原实现两处都不传 caller，异常又被就地接住，于是这个部署级开关在有主作业上**配了也不触发**
  （工具调用永远带会话 id，真实后台评审几乎全是有主作业）。现在把作业 owner 当 caller 传下去，
  并新增一条用例钉住这条路径；README 里「到点经注册表 kill」的描述这才与实现一致。

- **卸载/热重载会取消在跑的前台评审**（`lib/run-scope.ts`）：此前前台只接调用方的
  `exec.signal`，插件卸载时 `ctx.effect` 只回收后台作业，一条跑到一半的 `ocr review` 会继续
  占着进程直到宿主上限。现在插件在 `apply` 里绑定一个生命周期 `AbortController`，前台请求的
  signal 是 `AbortSignal.any([调用方取消, 插件卸载])`；`shell.maxTimeoutMs` 之外的那条自管截止
  也接在同一张取消域里。用例：卸载后断言 rejects `execAborted` 且执行器收到的 signal 已 aborted。
- **跨进程写 `config.json` 不再静默丢更新**（`lib/config-store.ts`）：上游 `ocr config` 是
  非原子截断写、没有 flock，插件的 `withFileLock` 只串行化自己。现在 `writeConfigAtomic`
  写完立即回读，不一致即抛 `ConfigWriteConflict`；`updateConfigLocked` 对这类冲突把
  「锁内重读→改→写」整段重试三次，仍不一致才报 `configWriteConflict`（点名路径、明说这次
  改动没有落盘）。回读可注入（`ConfigWriteIo`）以便测试这一档；非冲突错误立刻上抛不重试。
- **显式超时到点的报错不再归因于宿主**：见 Changed 第一条——那条 `= min(请求, 宿主上限)`
  的文案在自管路径上会误导用户去调 `shell.maxTimeoutMs`，现由独立的 `execTimedOutExplicit` 说清楚。

### Upstream

以下随上游 `1.13.5`/`1.13.6` 生效，本包未改码、只透传——用户看到的评审范围与回执会变：

- 新增文件类型覆盖：`.jsonc`、`.ejs`/`.liquid`/`.njk`、`.haml`/`.slim`、`.erb`、`.scala`
  （1.13.5）；`.cs`（1.13.6）；`.bzl`/`.bazel`/`.star` 与无扩展名的 `BUILD`/`WORKSPACE`（1.13.6）。
- diff 解析两处修复：裸 `diff --git` 头在分隔符处切开；hunk 在 new-side 去空行后再匹配一轮。
- LLM 客户端对 `extra_body.stream` 的显式 `false` 改为一律放行（给默认为 SSE 的网关可回
  JSON），`true` 与非布尔值丢弃。
- manifest 的 `execution` 段新增 `max_tool_request_times`；本包只读 `coverage`/`status`，
  解析不受影响。

### Verification

- `pnpm run check`：typecheck、lint、双构建、**709 用例**、四项 100% 覆盖率与 oxfmt 全绿。
- Windows 门禁根因修复：`fs/promises` 的 `realpath` 走 libuv 原生实现，会把 runner 临时区的
  8.3 短名（`RUNNER~1`）折成长名（`runneradmin`）；`realpathSync` 的 JS 实现不解短名，
  两条放行根断言的期望值改用 `realpathSync.native` 与实现同口径（macOS 的
  `/var → /private/var` 折叠两口径一致，本机全量复核通过）。

## 0.1.14

一轮审计收口：provider 写入按 OCR 的内置名分桶、key 状态改按「静态 `api_key` 优先」判定，
`ocr_scan` 会话可见性、preview 无效参数、导出目录 TTL、delegate preview 回执与 MCP
URL/header 校验一并修正。对外工具与 Remote 方法名单不变；`saveMcp` 成功回执新增
`warnings`（旧客户端忽略即可）。

### Fixed

- **provider 按名字分桶**（`lib/config-store.ts`、`lib/ocr-config.ts`）：OCR 的 resolver
  先查内置名表 `providers.<name>`，未命中才读 `custom_providers.<name>`。此前一律写
  `custom_providers`，dsh 的 provider 名只要命中内置名（`deepseek`、`openai`…），OCR
  解析端点就直接报 "provider … is not configured in providers section"（`ocr llm test`
  真机复现）。现在按 1.13.5 的 30 个内置名（trim + 小写比较）选桶；读当前配置、明文迁移
  与悬空 `api_key_cmd` 重指向都覆盖两个桶，旧版本写错桶的配置仍能显示与自愈。
- **key 状态按文档优先级**（`lib/config-store.ts`）：静态 `api_key` 优先于 `api_key_cmd`，
  旧卡片只看后者，已配静态 key 的条目会被误报成「动态 key」。`keyIsDynamic` 现在要求
  「有命令且无明文」；迁移写命令时同时删除明文，避免命令永远不生效。
- **`ocr_scan` 会话可见性**（`host.ts`、`lib/scan-scope.ts`、`lib/cli.ts`）：scan 也会
  经 `session.New` 落会话，而 `ocr_session` 总按 git 顶层查询；此前保留 CWD，子目录发起的
  scan 会话永远列不出来。现在 workdir 规范到 git 顶层，`path`/`exclude` 从原始目录重基，
  `rule` 仍按原始 repo 解析（`fileRoot`），扫描范围不变；重基后的相对 `path` 统一用 `/`
  （Windows 也一致，与 `exclude` 模式同一表示）。
- **preview 忽略参数回执**（`lib/preview-params.ts`、`host.ts`）：preview 不运行 LLM，
  显式传入的 `provider`/`model`/`effort` 等参数现在回在 `ignoredParams` 里并附提示，
  不再静默丢弃。
- **delegate preview 回执与旗标**（`lib/cli.ts`、`host.ts`）：回执补
  `totalFiles`/`excludedCount`（清单保持完整）；命令构建不再拼 `--provider`/`--model`
  ——OCR 的 delegate flag 组只注册了 `--background`，传了会变成 cobra unknown flag。
- **MCP URL 跨解析器歧义**（`lib/mcp-config.ts`）：`http:///nohost`、反斜杠、空白/控制
  字符此前能过 WHATWG `new URL()`，Go 侧 `url.Parse` 却给出空 Host。现在先要求显式
  authority、拒绝反斜杠与空白，再交 `URL.canParse` 复核。
- **MCP header 环境变量**（`lib/mcp-config.ts`、`lib/remote-shape.ts`、`src/client-entry.ts`）：
  remote header 里 `$VAR` 在 OCR 运行时展开为空会直接连接失败。保存成功时回非阻断
  `warnings`，设置卡在「已保存」后逐条显示，不再把保存成功当成连接一定成功。
- **导出目录 TTL**（`lib/tmp-cleanup.ts`、`host.ts`）：`ocr-session-export-*` 保留 7 天，
  每次导出前按 mtime 清掉过期目录；只删本包前缀、只删真实目录，清理失败不挡导出。
- **状态契约补 `failed`**（`lib/parse.ts`、`lib/tool-schemas.ts`）：摘要枚举补齐 OCR
  manifest 的完整状态集；解析层对 `failed` 仍判 `ok=false`，不进摘要。

### Verification

- `npm run check`：typecheck、lint、双构建、**681 用例**、四项 100% 覆盖率与 oxfmt 全绿。
- 真机核对：隔离 profile 启动 dsh 并成功调用 `ocr_llm`；`ocr llm test` 复现内置 provider
  分桶报错后验证修复；scan 子目录会话不可见由真实 OCR + mock LLM 复现后验证修复。

## 0.1.13

修复 0.1.12 引入的 web 启动失败：设置卡组件收回 `client.js` 内联，移除对 `@jayyuen66/dsh-plugin-shared/client` 的模块表外置与 `cordis.patch.yml` 里的 shared 供应行。对外工具与 Remote 方法名单不变；0.1.12 里遇到「应用无法启动或已意外停止」的用户升级本版即可，不需要再把 shared 装成 profile 的直接依赖。

### Fixed

- **设置卡组件内联进 `client.js`，产物自足**：0.1.12 把 `@jayyuen66/dsh-plugin-shared/client` 外置给宿主模块表，靠 `cordis.patch.yml` 插入的一条**不写 id** 的 shared 组件行把 shared 装载成供应方。这份供应链在 shared 只作为传递依赖装进 profile 时（`dsh plugin add @jayyuen66/dsh-ocr-review` 的正常结果）没有保证——宿主侧可以既不报错也不把 shared 的 client 产物排进启动图，页面启动时 `require("@jayyuen66/dsh-plugin-shared/client")` 落进 `missed the module table`，整窗报「应用无法启动或已意外停止」（GitHub issue #2，宿主 0.2.2-rc.1 dsh desktop；把 shared 装成 profile 直接依赖可绕过，回归 0.1.11 也可绕过）。`build-client.mjs` 的外置清单收回 react / zod 两族（宿主 `PLATFORM_MODULES` 供给，内联反而会产生第二份身份），卡片组件、`claimApply`/`diffTouched`/`isRecord` 等工具全部内联；`package.json` 的 `dsh.bundle.client.external` 与 patch 里的 shared 供应行随之移除，`cordis.patch.yml` 回到只声明本包一行。`client.js` 体积由 73.5 KB 增至 96.4 KB，仍在 `test/dist-size.test.ts` 的 116 KB 预算内；`test/build-client.test.ts` 新增两条产物自足判据（零 shared/client 请求、单层 ModuleLoader 外壳），工厂替身对未知请求的抛出把外置回流挡在装配层。

## 0.1.12

外部 `ocr`契约抬到 `1.13.5`，宿主开发基线抬到 `0.2.2-rc.1`、支持窗口由 `^0.2.1-rc.3 || ^0.2.2-alpha.2` 滚到 `^0.2.1-rc.5 || ^0.2.2-alpha.3`，`engines.node` 下限抬到 `>=24.9.0`；卡片组件改由 shared 的 `./client` 供。对外工具与 Remote 方法名单不变，需要留意的是 `engines.node` 抬高后 node 22 装不上本包。

### Changed

- **shared 抬到 0.2.4**：catalog、生成物与 lockfile 随之同步；shared 新增的 `apply_patch` 目标解析由它自己的普通依赖 `@deepseek-ai/dsh-fs-patch` 提供，本包不需要重复声明。
- **OCR 契约抬到 `1.13.5`**：`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION` 与 `package.json` 的 `ocrCliVersion` 同值，两份 README、四份安装文档里钉版本的装法行、`THIRD_PARTY_NOTICES.md` 的验证版本与运行期依赖行都由 `test/readme-parity.test.ts` 核到同一枚数字——期望版本改了而装法行停在旧版时，用户照着装完会永远收到「实测与核对版本不一致」，而两侧文档各自自洽。
- **宿主开发基线**：`devDependencies` 的 dsh 家族抬到 `0.2.2-rc.1`，`@deepseek-ai/cordis` 抬到 `4.1.0`，cordis 插件组两枚抬到 `1.1.0`，`@deepseek-ai/schemastery` 抬到 `3.19.0`；`@deepseek-ai/dsh-ptc-runtime` 从 devDependencies 移除（源码与测试都不再引用它）。根 catalog 与 overrides 的投影同步，`pnpm-lock.yaml` 随之重解。
- **支持窗口与 Node 下限**：`engines.dsh` 与四枚 `@deepseek-ai/dsh*` peer 由 `^0.2.1-rc.3 || ^0.2.2-alpha.2` 改为 `^0.2.1-rc.5 || ^0.2.2-alpha.3`；`@deepseek-ai/schemastery` 的 peer 放宽为 `^3.18.5 || ^3.18.6-alpha.1`，与两条宿主线各自的实装版本对齐；`engines.node` 由 `>=22.12.0` 抬到 `>=24.9.0`（宿主 `0.2.2` 线自己声明的下限）。
- **卡片组件改由 shared 的 `./client` 供**：`src/client-entry.ts` 与 `src/remote.ts` 的运行期值导入迁到 `./client`，`package.json` 新增 `dsh.bundle.client.external`，`build-client.mjs` 的外置清单同步；`cordis.patch.yml` 因此插入一条**不写 id** 的 `@jayyuen66/dsh-plugin-shared` 组件行（写 id 会在插件页多出一个可关闭的组件，关掉后设置卡失去组件供应）。
- **`js-yaml` 抬到 5.5.0**：本包唯一直接消费它的解析路径不变，取值随伞根 catalog 与 overrides 同源。
- **CI 的 node 矩阵收敛**：`ci.yml` 的 `node: [22, 24]` 加 macOS 排除改为单格 `node: [24.9]`，两份 workflow 的 `node-version` 由 `24` 改为 `24.9`，与 `engines.node` 同值。
- **文档纠偏**：dsh 徽章由 `^0.2.1-rc.3` 抬到 `^0.2.1-rc.5`，与 `engines.dsh` 首条同值；`cordis.patch.yml` 的注册行由「唯一一行」改写为「两条条目」并说明 shared 那行为何不写 id；「本地目录安装需要 Node ≥ 22.18」那句原文推论成「`>= 24.9` 只约束发布产物」，而 `engines.node` 是 manifest 字段、不分安装路线，改为两条并列陈述（读源码需 ≥22.18，本包声明的下限是 `>=24.9.0`），中文侧此前完全没有这一句；`THIRD_PARTY_NOTICES.md` 指向的 README 小节名 `External CLI status and version` 在两份 README 里都不存在，改为实际标题 “The external CLI”；`docs/DETAIL.zh.md` 的 `startupVerify` 补上「同时门控版本测量」那半，此前只有英文侧写了。

## 0.1.11

这一版把宿主开发基线抬到 `0.2.2-alpha.3`，同步 shared `0.2.3`，并把外部 `ocr`
对外声明抬到 `1.13.4`；随包文档里的版本声明改由一条门禁与 manifest、catalog 对齐，测试补上
平台桩与几处会随环境变脸的断言。对外工具与 Remote 方法名单不变。

### Changed

- **宿主开发基线与支持窗口**：`devDependencies` 的 dsh 家族抬到 `0.2.2-alpha.3`，
  cordis 抬到 `4.0.6-alpha.2`，schemastery fork 抬到 `3.18.6-alpha.2`；`engines.dsh`
  与 dsh 家族 peer 保持 `^0.2.1-rc.3 || ^0.2.2-alpha.2` 并集窗口，同时覆盖 rc 线与
  alpha 线。
- **shared 抬到 `0.2.3`**：catalog、单仓 overrides 与 lockfile 同源到 0.2.3；
  THIRD_PARTY_NOTICES 的依赖表同步。
- **OCR 契约抬到 `1.13.4`**：`package.json` 的 `ocrCliVersion`、`lib/cli.ts` 的
  `EXPECTED_OCR_CLI_VERSION`、两侧 README、两份 DETAIL 与 THIRD_PARTY_NOTICES 的验证
  版本和运行期依赖那几行都由同一条核对检查对上同一个数字。
- **发布链**：CI 与 publish 的 pnpm 固定到 `12.11.2`；registry 预检的包名与 shared
  依赖名改从 `package.json` 读取，不再维护第二份字面量。
- **测试**：新增 `test/fixtures/platform-stub.ts`，平台相关用例统一走它；Windows
  非提权环境跳过符号链接越界用例（跳过的是 symlink 前提，不是用例意图）；CLI
  默认解析改用全新记忆槽；临时目录回收移到文件顶层；飞行中的 `busy` 断言收紧为必须
  为 `true`。
- **随包文档**：图标来源补上上游 path 的几何取值；README 说明本地目录安装需要
  Node ≥ 22.18；DETAIL 明确 `startupVerify` 同时门控装载期的端点自检与版本测量。

### Verification

- `npm run check`：typecheck、lint、双构建、全套用例、四项 100% 覆盖率与 oxfmt 全绿。
- `pnpm install --frozen-lockfile --ignore-scripts`（pnpm `12.11.2`）通过；
  `pnpm run sync --check` 与 `node scripts/bump-manifests.mjs` 无漂移。
- `smoke dsh-ocr-review --tarball` 在 dsh `0.2.2-alpha.3` 沙箱命中本包层；tarball
  含 `host.js`、`client.js`、`docs/`、`locale/`、`CHANGELOG.md` 与
  `THIRD_PARTY_NOTICES.md`。

## 0.1.10

一轮跨模块的审查修复：路径的把关、MCP 配置的写入与并发覆盖、provider 数据与解析后的统一处理处理；设置卡和工具出口同步加固。对外的工具与 Remote 方法名单不变。

### Changed

- **MCP 写入增加 revision 基线**：`mcp()` 的回执新增 `revision`，`saveMcp` 的入参增加可选的 `revision`——带基线时在锁内比对，过期就整笔拒绝并返回 `mcpSaveConflict`；不带基线沿用原来的后写覆盖行为（兼容旧客户端）。同时开着两张卡或手改 config.json 时，后保存的人不再静默抹掉别人的更新。
- **发布链加固**（`.github/workflows/publish.yml`）：发布步 `pnpm install --ignore-scripts`、构建移至无凭据步、`pnpm publish --ignore-scripts`，生命周期脚本不再能接触发布凭据；`prepack` 删除改 `prepare`（同为双构建）。
- **依赖与元数据**：js-yaml 改精确钉 `5.4.3`；`@deepseek-ai/schemastery` peer 放宽为 `^3.18.6-alpha.1`；catalog 的 shared 抬到 0.2.2；author 改对象形（name+url）。

### Fixed

- **路径闸**（`lib/argv-guard.ts`）：归一后落在文件系统根（`/`、盘符根、UNC 根）一律拒绝，堵 `--rule /etc/passwd` 被当仓内文件读进 OCR；`statSync` 改 `throwIfNoEntry: false`；会话根判定改 `path.isAbsolute`（Windows `C:/…` 不再落相对分支）。
- **Remote 拒绝回执的判断条件**（`lib/remote-shape.ts`）：`isRemoteRefused` 接受 `unknown`，要同时满足 `ok===false`、`error` 非空、`status` 是整数，null、NaN 和原始值不再误判；状态码集中成导出常量 `OCR_REFUSE_STATUS`。
- **MCP 配置**（`lib/mcp-config.ts`）：写失败独立文案；输出容器改 null 原型（`__proto__` 键不再丢失/污染）；写入那侧把磁盘上同一条目里的未知字段接回来；providers.chatgpt 不合法时改成显式报错；读取那侧加 64 KiB 上限；URL 的判断会拒绝空主机。
- **OCR config 迁移**（`lib/ocr-config.ts`）：不覆写已有非空 `api_key_cmd`；provider/model 入口一次 trim；空白 `language` 不落键；迁移写回统一走 `renderConfigDoc`。
- **provider 面**（`lib/provider-projection.ts`、`lib/provider-source.ts`）：baseURL 禁内嵌 `user:pass@`、空白/控制字符与无主机；`apiKeyEnv` 按导出的白名单统一处理，非法的 ref 单独暴露出来；health 和探测的异常统一处理，失败的出口都走 `settingsFailed()`。
- **解析与聚合**（`lib/parse.ts`、`lib/severity.ts`）：`isCount` 限制在安全整数范围、`toolCallsOf` 统一总数的算法、warnings 限流；`hitsContract` 只认可审查的文件和分组，`{"error":…}` 的载荷不再误报成 0 个文件；`byCategory` 用 null 原型。
- **工具出口守卫**（`lib/output.ts`）：新增容器形状闸；违规收集改 `ViolationSink`，收集期截断 20 条/2000 字，不再先攒几十万条。
- **host**（`host.ts`）：后台作业剪枝与取文案包 try 并先 killProc（不留无主 OCR 进程）；saveMcp/chatGpt 加外层 try 回可读回执；装载期 fire-and-forget 自检包 try（防未处理 rejection 终止宿主）；effort 未知值回落设置卡值。
- **设置卡**（`src/client-entry.ts`）：channel 改逐值比对；MCP 未读成功时禁编辑/保存；llmTest 失败按失败着色；refresh 并发只认最后一次。
- **CLI 与凭据脚本**（`lib/cli.ts`、`scripts/get-cred.mjs`）：pgrep 探针退出码 1（无匹配）不再算被拒；preview 也转发 `--max-tokens`；YAML 报错不再读 message/toString，防明文 snippet 外泄。

### Added

- **测试三层**：`test/e2e/stub-ocr.e2e.test.ts`（官方执行器真 spawn stub 全链路）、`test/e2e/real-cli.e2e.test.ts`（真 ocr 二进制对照，缺席显式跳过）、`test/platform/guards.platform.test.ts`、`test/property/parse-chain.property.test.ts`（fast-check）、`test/ref-syntax-parity.test.ts`、`test/write-surface.test.ts`；devDependencies 新增 fast-check 4.10.2 与 `@deepseek-ai/dsh-bash-local` / `@deepseek-ai/dsh-subprocess-local`。

## 0.1.9

这一版把后台评审的作业归属绑到发起它的会话，并把设置卡与读取结果的校验统一到 shared 组件和 zod；
插件页展示进包，宿主开发线抬到 0.2.2-alpha.2。对外工具与 Remote 方法名单不变，后台作业的可见性按发起会话收紧。

### Changed

- **后台作业按会话归属**：能解析到活 Agent 时，`jobs.start` 带 `owner`；`job_list` / `job_output` /
  `job_kill` 对该作业只在所属会话可见。会话销毁只回收它自己的作业（活的 kill、已落定的 remove），
  不再按 kind 全量回收别的会话的评审；解析不到活 Agent 的调用仍起无主作业，只在插件卸载时统一收。
- **作业记录**：新增一份 id → 发起会话的最小记录。注册表会向没有 caller 的视图隐藏有主人的作业，卸载时靠它
  枚举；已落定记录的裁剪按 caller 可见面（无主桶 + 自己的）计算。
- **设置卡迁到 shared 组件与 zod**：`src/remote.ts` 的三个 strict codec 改由 zod schema 生成；
  `src/client-entry.ts` 的枚举、计数与 providers 载荷改 zod 逐层校验，控件改用 shared 的
  `CARD_UI_CSS` / `CardForm` / `Field` 等。`zod` 进 `dependencies`，client 产物按宿主
  `PLATFORM_MODULES` 外置。
- **插件页展示进包**：新增 `locale/en.json`、`locale/zh.json` 与 `docs/DETAIL.md`、
  `docs/DETAIL.zh.md`；`exports` 增加 `./locale/*.json`，`files` 收进 locale 与 docs。
- **宿主开发线抬到 `0.2.2-alpha.2`**：devDependencies 与 catalog/overrides 同值；`engines.dsh`
  与 peer 写支持窗口 `^0.2.1-rc.3`，README 补滚动窗口说明。
- **正则常量提升**：argv-guard / config-store / mcp-config / output / parse / provider-projection
  的内联正则提取成命名常量，行为不变，满足 lint 的重复字面量检查。

### Fixed

- **脱敏不再误伤路径段**：独立 key 形态的匹配落在 `/` 或 `\` 两侧时按路径段保留，不再把带大写
  组件的仓库路径（例如 `Documents/...`）抹成 `***REDACTED***`。
- **会话销毁的回收范围**：`session/disposed` 过去按 kind 回收全部 OCR 作业，会把别的会话正在读的
  评审一并杀掉；现在只收 payload 那条会话的作业，认不出会话就什么都不做。

### Docs

- README 双语补后台作业的归属、容量桶、清理与残留暴露面，改正 `ocrReview` 方法数与 peer 枚数；
  DETAIL 改正了没有 key 的 provider（列出但禁用）和 `timeoutMinutes` 的取值规则；`THIRD_PARTY_NOTICES`
  同步 zod 依赖与 dsh 0.2.2-alpha.2 的核对基线。

## 0.1.8

这一版把外部 OCR 约定从 1.13.0 抬到 **1.13.3**，并把模型工具清单从「审查/扫描/委托/会话」扩到
文件预览、会话比较、规则与 LLM 诊断；设置卡同时补上 MCP servers 与 ChatGPT 两块人工管理区。
所有新增参数仍遵守原有纪律：错类型、越界与互斥组合在起进程之前拒绝，不静默改范围。

### Added

- **review/scan 的 `preview`**：只列文件选择与排除原因，不调用 LLM、不创建会话；与 `resume`、
  `wait=false` 互斥。预览回执与 review/scan 摘要分开解析，坏形状要如实报解析失败。
- **scan 降本与续扫**：`noPlan` / `noDedup` / `noSummary` 跳过对应的 LLM 阶段，`resume` 从
  中断的 scan 会话继续。
- **review/scan 的 `maxGitProcs`**：透传 `--max-git-procs`，控制 git 子进程并发。
- **review 的 `noFilter`**：透传 `--no-filter`，保留全部评论并跳过 LLM 后过滤。
- **`rule` 与 `backgroundFile`**：只接受 repo 根内的普通文件；写侧经 `realpath` 防止符号链接
  逃逸，并限制规则 256 KiB、背景 1 MiB。`--rule` 同时接入 delegate preview/rule 与 rules check。
- **`ocr_session` 的 `compare` / `export` 与 comments 过滤**：compare 返回
  new/persisting/resolved/not_reviewed 四桶与计数；export 写出自包含 HTML 并返回路径；
  comments 支持按 severity/category 过滤。
- **`ocr_rules_check` 与 `ocr_llm`**：前者打印单文件命中的规则层、glob 与正文，后者只读查询
  providers/models；两者都不评审、不建会话。
- **摘要字段**：`limitReached`、`llm`、`projectSummary`（4000 字符上限）、`resume`、
  cache tokens、`groupCount`、`retry`、`traceId`；`review_limit_reached` 与
  `token_budget_reached` 不再只藏在 warnings 文本里。
- **MCP 管理区**：设置卡新增 `mcp_servers` 编辑器，Remote 新增 `mcp()` / `saveMcp({json})`。
  写侧只改 `mcp_servers`，整体 64 KiB、最多 100 个 server；stdio/remote 按各自字段校验，
  未知字段、非法 URL、坏 `KEY=VALUE` 与超长数组都拒绝。
- **ChatGPT 管理区**：Remote 新增 `auth()`（只读 `ocr auth status --provider chatgpt`）与
  `chatGpt({model})`（写 provider/model、清理同条目 key、不写明文）。卡片显示登录命令与模型
  输入；OAuth 登录本身仍留在终端，因为需要浏览器与本地回调。
- **`effort` 新增 `auto`**：auto 时不传 `--effort`，让 OCR 自己的配置生效；卡片默认改为 auto。

### Changed

- **外部 OCR 契约从 1.13.0 抬到 1.13.3**：`ocrCliVersion`、代码常量、双语 README 与
  `THIRD_PARTY_NOTICES` 同步；1.13.3 的 scan path、provider 点号、grace round 与
  `review_limit_reached` 的行为纳入夹具。
- **宿主开发线从 rc.2 抬到 rc.3**：`engines.dsh`、peer/dev 依赖与 README 徽标/正文一致。
- **工具数 5 → 7，Remote 方法 5 → 9**：README、routing、parity 和 publish 那几条检查与包描述同步；
  输出 schema 抽到 `lib/tool-schemas.ts`，`host.ts` 只保留注册与执行。
- **写配置统一走严格读**：`readExistingText` 把 ENOENT 与 EACCES/EIO 分开，读不动时中止写入，
  不再用空文档覆盖既有 providers/keys/mcp_servers。
- **provider 名校验对齐 OCR 1.13.3**：点号分段不能为空/全空白；`__proto__` 等危险键继续丢弃。
- **列表超限从静默截断改为整条拒绝**：`exclude`/`path` 上限 2000，delegate rule 的 paths 上限
  200；超出时命令不构造，一条都不审。

### Fixed

- **`status:"failed"` 被认出来但仍判失败**：非零退出时 manifest 里的失败明细仍可读取，而 exit 0
  的 failed 不会被摘要成「0 条评论」。
- **小数不再被截断成整数**：`start_line: 3.7` 与 `tool_calls.total: 2.5` 按无效值处理，避免行号
  与统计被静默改写。
- **显式 scope 与范围参数冲突时报错**：`scope=workspace` 加 commit/from-to、未知 scope 配
  from/to 都不再被静默降级成另一种审查。
- **repo 类型与路径归一**：非字符串 repo 报错而不是回退到当前工作区；重复分隔符、`.`/`..` 与
  尾随斜杠归一成同一形态。
- **session id 作为位置参数时加 `--`**：以 `-` 开头的 id 不再被 cobra 当成 flag。
- **glob 花括号内的逗号显式拒绝**：字符串与数组两种列表形式都不再把 `{ts,tsx}` 撕成无效模式。
- **脱敏补齐环境变量与 GitHub token**：`DEEPSEEK_API_KEY=` 这类下划线形态与 `ghp_` /
  `github_pat_` 都会被抹掉，同时保留 kebab 路径可读性。
- **output schema 守卫校验取值形态**：`type` 数组、单分支 `oneOf`、`enum` 字符串等写法在
  插件侧当场报错，而不是拿一份过时的判据继续校验模型数据。
- **大数组违规不再爆调用栈**：守卫改为逐条 push，几十万条违规也能给出可读结论。
- **Windows 矩阵首跑暴露的平台假设**：工具根路径现在接受盘符/UNC 绝对路径（POSIX 形
  仍按 `/` 归一）；POSIX 分支的 PATH 候选改用相对 cwd 的目录，避免 Windows 盘符里的
  `:` 被当成 PATH 分隔符；`stat.mode` 与 `~\` 前缀用例按真实平台判；`get-cred` 路径
  断言先归一分隔符；输出临时文件正则接受 `\\`。win32 轨道仍由既有的 win32 桩用例覆盖。

### Verification

- `npm run check`：typecheck、lint、build、全部用例、四项覆盖率 100%、`oxfmt --check` 全绿。
- 伞根 `pnpm --config.verify-deps-before-run=false run check dsh-ocr-review`：噪点 0 条、
  零输出腿 0 条、没跑到的腿 0 条，两仓全绿。
- 本机 `ocr` 升级到 1.13.3；伞根 `verify:env` 报实测与期望一致。
- 没有在真实 dsh 宿主里点开设置卡（需要 profile 与登录态）；卡片由纯渲染测试覆盖标签、
  禁用态、回调与双语文案。

## 0.1.7

### Fixed

- **被排除文件清单读错键名**：`toExcludedFiles` 改读 CLI 侧的 `exclude_reason`
  （`delegate_cmd.go` 的 `json:"exclude_reason,omitempty"`）。旧代码读 `reason`——真回执里
  那个键不存在，`str()` 把缺失读成空串，于是「被排除文件及原因」永远只有文件没有原因，
  而 schema 与工具描述都在承诺后者。`reason` 留作旧形态回退。
- **REVIEW_STATUSES 补 `failed`**：真回执里有这个状态，漏了它会让整份回执判为不可解析。
- CLI 参数校验、argv 转义和消息表统一整理。

## 0.1.6

### Changed

- **数据那一栏迁移收尾**：五条 `/_dsh/ocr-review/*` HTTP 端点改为官方 Typert Remote 的
  `ocrReview` 命名空间（providers/select/migrate/test/probe）；README 的「Public endpoints」
  改为「Public methods」，readme-parity 门从端点路径改为方法名 + 命名空间。

### Fixed

- **脱敏正则的二次方回溯**：`STANDALONE_KEY` 前瞻对每个候选起点回溯整段 run，长小写串上是
  O(n²)——默认 400 KB 上限实测 51.7 秒同步阻塞宿主事件循环。把随机串特征移进替换回调后
  1.3 ms；120,024 条输入与旧实现逐条一致，两个轴各做过变异实测。
- 注释里的上游行号引用漂移（含一处指向另一个文件）改为按符号命名；迁移残留的 HTTP 文案与
  随包 `cordis.patch.yml` 的过期描述清理。

## 0.1.5

### Changed

- **外部 ocr CLI 改由用户自己安装**：先看 PATH，其次才是随包那一份，装法由用户自选；版本声明
  一处（package.json 的 `ocrCliVersion`，初值 1.13.0；此前的随包 CLI 不记版本），代码里的镜像常量和两侧 README 由同一条门禁对齐。按安装来源
  （brew / npm）给对应的那条安装命令；来源判不出来时退回部署项 `ocrInstallHint` 的偏好。
- **实测版本与声明不符时不只说给人听**：probe 端点回 `expectedVersion`/`consistent`，工具回执
  的 hint 也带上那句不一致说明。
- **依赖同步 dsh 0.2.1-alpha.3**（含 cordis / schemastery 的 alpha.2 fork）。peer 的精确钉
  就是安装闸：宿主按运行时版本逐条比对。
- **get-cred 的取值层序改回与官方同源**：alpha.3 把「继承环境」从最高降到托管文件之后，
  排错一位不会报错，只会让 OCR 打的 key 与卡片认的那一份分叉。
- **跟上上游形状变化**：`ConfigFormSnapshot` 去掉 `mode`；作业 id 是 `<kind>-<16 hex>` 而非
  序号，用例握住当场登记的 id 断言，不再拼字面量。
- **publishConfig 不再写 dist-tag**：留着 `tag: "next"` 会让稳定发布落到 next；去掉后稳定版
  走 npm 默认的 latest，预发布版缺旗标即拒绝发布。

## 0.1.5-rc

### Added

- **外部 ocr CLI 的可得性与版本状态**：判断只有一处（`resolveOcrAvailability` 只读文件系统
  事实回答「装没装、从哪条路来」，绝不起进程）；五个工具起任何进程之前现读它并短路，四处
  界面显示共用同一条 `ocrBinary`。版本号只在按下「检测版本」时经 probe 端点跑一次
  `ocr version`（15 秒墙钟、恒定带 `OCR_NO_UPDATE=1`），回执把上游原文附在版本行之下供
  选中复制。部署级开关 `ocrNoAutoUpdate` 拦住上游 npm 包装层在评审中途执行的 `npm i -g`。

### Fixed

- 两轮 review + 真机验证的缺陷：`parseOcrVersion` 只认带 `v` 的自述（brew 装的那份没有
  `v`，检测按钮对 PATH 装法永久失败）、探测超时被写成「执行失败（exit=null）」、四条动作
  共用一个布尔在飞旗标导致「应用」按钮读成「应用中…」、检测完成后状态行不重读载荷、
  回执里的 ANSI 颜色码。另归位数处文档注释错位与端点/载荷计数漂移。

## 0.1.4

0.1.4-rc / 0.1.4-rc.1 转正。

### Fixed

- **select/migrate 按 `credentials.resolve` 的 source 层判定 OCR 运行时可达性**：
  env 和 project-env 层的 key 在写到磁盘之前就拒绝，消掉「select 成功 → OCR 401」这种漏报；get-cred 与
  双语 README 的「继承环境层」说法一并纠正。
- **webserver host 判定改为非回环 IP 字面量**：宿主 config 拒绝通配地址，旧的
  `=== "0.0.0.0"` 是永假死分支，LAN IP 绑定此前被信任闸整批 403。
- **后台兜底回收的理由按 `ocrBackgroundMaxMs` 的实际窗口换算**，不再写死 2 小时；
  delegate/session 回显补上 spill 写到磁盘路径。
- **Windows**：`ocrCommand` 恒取不带路径的 `ocr`（shebang launcher 不可直执行）；
  `api_key_cmd` 双引号转义（ocr 经 cmd.exe 跑凭据命令）；`parseApiKeyCmd` 双形态反解。

### Changed

- 依赖升级 `@deepseek-ai/*` alpha.2、`@alibaba-group/open-code-review` ^1.12.13、
  `@jayyuen66/dsh-plugin-shared` ^0.1.4；工具链 catalog 同步（rolldown 1.2.13 /
  vitest 5.0.3 / oxlint 1.87 / oxfmt 0.72 等）。

### Added

- `THIRD_PARTY_NOTICES.md`：随包分发的第三方内容边界（图标改绘归属 / ocr CLI 接口 /
  运行期依赖许可表 / dsh peer 不随包分发）。
- `test/readme-parity.test.ts`：双语 README 结构闸（互链/章节/工具/部署键/声明）。
- `publish.yml`：action 钉 commit SHA，发布步 `--provenance` 与 `--publish-wait-timeout`
  （OIDC 优先、静态 token 回落）。

## 0.1.4-rc.1

OCR 全文件审查发现的确认缺陷。

### Fixed

- **脱敏只认 bearer 一种认证方案**：Basic / Token / Digest / proxy-authorization 以及
  `token: Basic <base64>` 全部原样进入模型输出与 session log——改为认 authorization 头名
  （覆盖任意 scheme，避开正文里 token based 这类措辞被误抹），并给赋值形态加可选 scheme 词
  与 `{4,}` 下限。另修：`additionalProperties:false` 被原型链绕过（constructor/toString 取到
  `Object.prototype` 上的成员）、`oneOf` 命中后跳过同级 const/enum、违规清单无上限且未脱敏
  就进 session log。
- **迁移删明文前从不确认新命令解析得到值**：凭据服务缺席时一条本来能用的明文 key 被换成
  解析不出值的命令；缺 get-cred 脚本时端点给 200 ok:true，把「没做」报成「没有」，明文其实
  还在盘上。两处改为抛错与「解析不到就不删」，并给 apply 侧补形状闸（空串 model 会写进
  config.json）。
- **`pushIntFlag` 用 `Number()` 收任意类型**：`true` / `[]` 被静默强转，`{timeoutMinutes:
  false}` 变成 `--timeout 0`，而 OCR 侧 0 的语义是「不限时」——错类型悄悄改掉的是有没有
  超时上限。只接受 number 与纯十进制串。
- **非负整数闸只挡 `isFinite`**（`1e300` 原样传播）、`num()` 走 `Number()` 会把 `0x10`
  读成 16——改用 `isSafeInteger` 且只认十进制串。delegate 两个解析器：源数组非空却一条都
  解析不出来时仍报 ok:true + 空清单（「0 个文件可审」比解析失败更难察觉），改为判失败。
- **`get-cred.mjs`**：CRLF 的 `.env` 让整层查找对所有 key 静默失配；YAML 引号内空白值跳过
  本来可用的 `.env` 回退；引号未配对时无条件砍首尾字符，凭据被改短一位后拿错 key。错误兜底
  不再走带 `mark.snippet`（邻近行的明文 key）的 message，改为 reason + 行列自拼。

## 0.1.4-rc

OCR 自审缺陷修复。

### Fixed

- **P0 凭据泄漏（`scripts/get-cred.mjs`）**：js-yaml 的 YAMLException 有两条路会把
  `mark.snippet`（出错点邻域的原文，含明文 key）附在文本后面；实测只有 `toString(true)`
  干净，定位信息（line:column）完整保留。
- **P1 收割器 pgrep 盲区（`lib/cli.ts`）**：此前只探测 ps，而 pgrep 只出现在后代快照里——
  它不可用时 reap 只杀得掉中间 bash 壳，真 ocr 命令与其孙进程全部存活。补 `pgrep -P 1`
  探测，并改成任一不可用即整条不挂守护：挂一个残缺版本比不挂更危险。
- **P0 `api_key_cmd` 指针自愈**：该命令烤的是写那一刻的插件安装绝对路径，插件重装/换
  profile 即悬空，五个工具一起挂且错误与真因毫无关系。执行前校验并重建指向已不存在目录的
  路径，路径一律取自 `PLUGIN_DIR`；当前脚本自己缺失、旧脚本还活着、命令串读不懂这三种
  不越界。
- **约定闸假阴性**：preview/rule 的清单此前只查「键在不在」，类型不对时一律放过并产出
  ok:true + 空清单；warnings 条目被 `filter(Boolean)` 静默丢弃。argv 闸收紧（NUL 拒绝、
  数组项含逗号拒绝、limit NaN 回落保守默认）；severity 与协议映射表的原型污染改走 Map。
- **`build-client.mjs` 包名缺失改为 fail loud**：退化成 `unknown` 会让产物 id 与宿主模块表
  键对不上——设置卡静默不渲染，而产物一致性检查用同一段退化逻辑做比对，检查照样报通过。

### Changed

- 依赖迁移至 dsh 0.2.1-alpha.1。

## 0.1.3

### Fixed

- **会话根归一化**：OCR 内部把 review 的 RepoDir 锚定在 git 顶层，插件此前原样透传模型给的
  子目录，于是 review 写进顶层、`ocr_session` 查子目录——两个不同的 `sessions/<encoded>`
  目录，「写得出会话却永远列不出来」。回退链 git 顶层 → realpath → 原值，任一环失败都不让
  评审挂掉。刻意不接 `ocr_scan`：scan 靠 workdir 限定子目录，一并提升会把扫描范围扩到整个
  monorepo。
- **超时文案报实际生效值**：改报 `spec.timeoutMs` 而非请求值——后者留空时是 2^31-1，照它算
  会把「实际生效 N 分钟」印成 35791 这种天文数字。
- **后台回执带上官方作业 id**：此前回执无任何句柄，polling 把模型导向可能还没写到磁盘的
  session list。jobId 按 id 寻址、启动即可读且一定有结果。

## 0.1.2

### Fixed

对照 ocr 1.12.10 与 dsh 0.2.0-rc.2 源码逐条核对后的修复：

- **status 白名单收 `partial`**：manifest 终态以 exit 0 输出，此前整场部分成功的评审被误报
  「status 非法」并丢弃全部评论；输出 schema enum 与摘要 hint 同步。
- **provider 协议映射改三值**：llm-pi-ai 的 anthropic-messages 映射为 OCR 的 anthropic
  （此前一律写成 openai，按 OpenAI 线协议打 Anthropic 端点必失败）；api 缺省按上游
  openai-completions 兜底；表外值透传给写侧白名单拒绝，绝不静默降级。
- **`ocr llm test` 与五个工具同一命令词解析源**：随包 launcher 装法下 PATH 上解析不到 ocr，
  autoVerify/测试连接不再恒 exit 127。
- **`ocrConfigPath` 真正生效**：自定义值须呈 `<X>/.opencodereview/config.json` 布局（OCR
  无文件级路径覆盖），插件给 ocr 子进程注入 `HOME=<X>`（POSIX 赋值前缀，win32 放行）；
  `api_key_cmd` 增加宿主 `resolveDshHome()` 第三段；布局外路径在设置层直接报错。
- **入参闸严格化**：resume+workspace 前置拒绝（OCR 约定 workspace 禁恢复）；effort/wait
  错类型抛错；session limit 越界抛错而非静默钳制（0 不再钳成 1）；action=list+id 抛错而非
  静默改写 show。

### Changed

- README 拆分为英文主文档与 `README.zh-CN.md`（顶部互链、14 节对照），补部署级调优值
  （llmTestTimeoutMs / ocrBackgroundMaxMs / stdoutMaxBytes）、「开发」与「许可证」两节；
  中文版不进 npm 发布清单。

## 0.1.1

### Added

- **安装节说明依赖脚本放行**：上游 postinstall 的 `ERR_PNPM_IGNORED_BUILDS` 报错原文与
  放行写法、宿主自带的审批流程（Web 插件页的「允许并重试」/ install_bundle 的
  approvedBuilds），以及这个 postinstall 实际不做事的实测依据——平台二进制由上游平台包
  提供，install.js 检测到就跳过下载直接返回。同时写明 false 与 true 的取舍：false 同样可用
  且不执行安装期脚本，但宿主 `readPendingBuilds()` 只认值为 `true or false` 的条目，改成
  false 后官方审批流程不再能代为授权。

## 0.1.0

首个发布版本。1.0.0 与更早的 0.6.x 已被 npm 永久记录（删除也不回收），本组统一以 0.1.0 为
首个发布版本号。

### Changed

- **发布凭据改走 `NODE_AUTH_TOKEN`**：setup-node 配了 registry-url 后会设
  `NPM_CONFIG_USERCONFIG` 指向它自己生成的那份 .npmrc，npm 只读那一份，写 `$HOME/.npmrc`
  等于没写。token 形态校验保留（空值、GitHub token 前缀、混入非 token 字符），改成只读
  不写盘。
