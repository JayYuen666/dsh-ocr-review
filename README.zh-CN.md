<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/JayYuen666/dsh-ocr-review@main/icon.svg" width="96" height="96" alt="dsh-ocr-review logo" />
</p>

<h1 align="center">dsh-ocr-review</h1>

<p align="center"><em>把外部 `ocr`（open-code-review）CLI 封装成 dsh 的七个模型工具与一张设置卡片——CLI 由你自己装，插件只发现、核对并驱动它。</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-ocr-review"><img src="https://img.shields.io/npm/v/@jayyuen66/dsh-ocr-review?style=flat-square&logo=npm&logoColor=white" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-ocr-review"><img src="https://img.shields.io/npm/d18m/@jayyuen66/dsh-ocr-review?style=flat-square" alt="npm downloads (total)" /></a>
  <a href="https://github.com/JayYuen666/dsh-ocr-review/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JayYuen666/dsh-ocr-review/ci.yml?branch=main&style=flat-square&label=ci" alt="ci" /></a>
  <img src="https://img.shields.io/badge/license-MIT-4c1?style=flat-square" alt="MIT" />
  <img src="https://img.shields.io/badge/node-%5E24.22.3%7C%7C%3E%3D26.13.1-4c1?style=flat-square&logo=nodedotjs&logoColor=white" alt="node" />
  <img src="https://img.shields.io/badge/dsh-%5E0.2.3--alpha.3-658EFF?style=flat-square" alt="dsh" />
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/powered_by_dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white" alt="powered by dsh" /></a>
</p>

<p align="center">
  <img src="https://skillicons.dev/icons?i=typescript,nodejs,react,vitest,githubactions" alt="tech stack" />
</p>

<p align="center">
  <a href="https://github.com/JayYuen666"><img src="https://img.shields.io/badge/GitHub-JayYuen666-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub" /></a>
  <a href="mailto:cqwkkj@gmail.com"><img src="https://img.shields.io/badge/Email-cqwkkj@gmail.com-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email" /></a>
  <a href="https://twitter.com/JayYuen666"><img src="https://img.shields.io/badge/Twitter-X%2FJayYuen666-000000?style=flat-square&logo=x&logoColor=white" alt="Twitter/X" /></a>
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-658EFF?style=flat-square" alt="English" /></a>
</p>

**一个 [dsh](https://github.com/deepseek-ai/deepseek-harness) 代码审查桥：七个模型工具（`ocr_review`、`ocr_scan`、`ocr_delegate_preview`、`ocr_delegate_rule`、`ocr_session`、`ocr_rules_check`、`ocr_llm`）加一张设置卡片，把宿主的 provider/model 选择落到外部 CLI 自己的配置里——写进去的是运行期命令，绝不是明文 key。**

## <img src="https://api.iconify.design/lucide/file-text.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 目录

- [ 目录](#-目录)
- [ 它做什么](#-它做什么)
- [ 安装](#-安装)
  - [ shared 的版本下限](#-shared-的版本下限)
- [ 外部 CLI](#-外部-cli)
- [ 确认它真的在工作](#-确认它真的在工作)
- [ 它不提供什么](#-它不提供什么)
- [ 在 dsh 里启用](#-在-dsh-里启用)
- [ 提供给模型的工具](#-提供给模型的工具)
- [ 设置项](#-设置项)
- [ 对外接口](#-对外接口)
- [ 凭据与 OCR 配置文件](#-凭据与-ocr-配置文件)
- [ 后台运行与官方作业](#-后台运行与官方作业)
- [ 数据与隐私](#-数据与隐私)
- [ 已知边界](#-已知边界)
- [ 常见问题](#-常见问题)
- [ 开发](#-开发)
- [ 反馈](#反馈)
- [ 许可](#-许可)

## <img src="https://api.iconify.design/lucide/shield.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 它做什么

- **设置卡还承载两块管理区**：可校验的 MCP servers JSON 编辑器（保存只改 `mcp_servers`），以及报告 `ocr auth` 登录态并切换 OCR provider/model 的 ChatGPT 区。两块都由人操作，不是模型工具（stdio MCP server 会执行命令，OAuth 登录需要浏览器与本地回调）。
- **把外部 `ocr`（open-code-review）CLI 封装成七个模型工具，Web Client 里用 shared v3 工具行。** 七个 wire 名各注册一条 keyed `tool.call.toolview` 槽；每行是 shared `ToolRow` + `ToolRowGrid`，只画宿主真实投射的字段（参数与结果 JSON），不把原始大输出再复制一遍。宿主不校验工具的入参，形状、类型和枚举的关卡全在本包里：用户可控的字符串一律做单引号转义，枚举一律按白名单取值，类型不对直接报错——不会静默缩小或扩大审查范围。
- **一张设置卡片**（client 半）从宿主模型命名空间取 provider/model 清单（`llm-pi-ai`、alpha.3 的 provider row，外加单 section 的 `llm-deepseek-api-key` 里的 `deepseek-official`），从宿主凭据服务取 key 状态。目录里的 `defaultBaseURL` 会补齐 settings 省略的端点；目录没有模型时改用模型 ID 自由输入，不画空下拉。服务缺席时卡片显示降级原因，工具与设置照常可用。
- **应用一次选择写的是 CLI 自己的 `~/.opencodereview/config.json`**——写进去的是 `api_key_cmd` 命令，OCR 运行期经它读宿主凭据 ref；本包不把明文 key 写进 `config.json`，但首次改写前复制的 `.bak` 保留改写前的整份内容，其中可能有迁移前的明文 key（权限 0600），迁移后自行删除该备份。
- **评审结果是一份结构化摘要，字段分两组含义**：OCR 审出了什么（`status`/`aggregation`/`topComments`/`warnings`），以及这一场有没有真把选中的文件审完（`coverage`/`budgetExceeded`/`toolCalls`）。CLI 以 `--audience agent` 调用，进度输出被它压掉——后一组只能从这些字段里读出来。
- **CLI 的可得性只有一处判断**（`lib/cli.ts` 的 `resolveOcrAvailability`）：只读文件系统、绝不起进程、每次调用重新读一遍。设置卡的状态行、插件详情页的徽标和启用指引显示的都是这同一份结论，「用的是哪一份」不许有三种说法。
- **后台运行（`wait: false`）是官方宿主作业**：`job_list` / `job_output` / `job_kill` 看得见、读得到、也停得掉一场超出工具调用生命周期的评审。

## <img src="https://api.iconify.design/lucide/package.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 安装

```sh
dsh plugin --profile web add @jayyuen66/dsh-ocr-review
```

卸载用 `dsh plugin --profile web remove @jayyuen66/dsh-ocr-review`。包在公共 npm 上，安装不需要凭据。

- **升级已装的那一份要「先 remove 再 add」。** profile 跑着 HMR（出厂那几个都跑）时，`add` 一个 profile 已经依赖着的包会在 pnpm 动手之前就被拒（`already-installed`）——先 `remove` 再 `add` 目标版本，新版不必重启就起跑。没跑 HMR 时同一个 `add` 照样走 pnpm，报 `restart-required`。
- **要求 Node.js `^24.22.3 || >=26.13.1`，宿主 dsh 在 `0.2.3-alpha.3` 这条宿主线上。** 宿主只读 `engines.dsh`（`^0.2.3-alpha.3`）并独立裁决，预发布号参与比较。不合的宿主要显式登记风险豁免：`dsh plugin --profile <p> allow-version @jayyuen66/dsh-ocr-review@<版本> --dsh-version <确切运行版本> --accept-risk`。支持窗口是滚动的：本包在发布时把窗口内的每个已发布宿主版本逐版取证，窗口滚动后重新取证，不把这一句里的版本号当长期承诺。
- **`dependencies` 里不放任何 `@deepseek-ai/*`，这是契约**（`test/publish-manifest.test.ts` 钉着）。消费方 profile 用 `nodeLinker: hoisted` 与 `autoInstallPeers: false` 安装，宿主包进了那张表就会落成真实目录，与宿主进程已加载的那份并存。`@deepseek-ai/dsh-tools` 的调度器键曾在宿主 `0.2.2` 线是普通 `Symbol`（不是 `Symbol.for`），符号身份按实例计算（该键在 `0.2.3` 源码里已移除）——那个 profile 里**每一次原生工具调用都抛**，而本包的构建、类型检查与覆盖率门在此前一路绿。
- **`host.js` 以值导入的六枚宿主包是非 optional 的 peer**：`@deepseek-ai/schemastery`（宿主 fork——`.volatile()` 的解析只在它有实现）、`@deepseek-ai/dsh-credentials`、`@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-atomic-write`、`@deepseek-ai/dsh-error`（`HarnessError` 基类）与 `@deepseek-ai/dsh-typert-protocol`（Remote 的 Service 基类）。六枚同时以同一钉版另列进 `devDependencies`，本仓自己的类型检查才解析得到；构建对 manifest 三张表一律外部化，产物里保持裸说明符。
- **发布清单**（以 `package.json` 的 `files` 为准）：`host.js`、`client.js`、`cordis.patch.yml`、`scripts/`、`locale/*.json`、`docs/`、`icon.svg`、`CHANGELOG.md` 与 `THIRD_PARTY_NOTICES.md`。`prepare` 重建两个 bundle，发出去的永远是当前源码的产物。

### <img src="https://api.iconify.design/lucide/arrow-down-to-line.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> shared 的版本下限

如果你的 profile 用 pnpm `overrides` 把 `@jayyuen66/dsh-plugin-shared` 钉在某个版本，那个钉住的值必须不低于本包声明的版本。钉得更低就会装到一份缺少本包运行期所导入的名字的产物，宿主起来时报 `N entries did not activate` 加 `does not provide an export named ...`——包装得上、永远不生效，而各仓单仓 CI 看不见这一类。

bundle 顺序也会影响这件事：alpha.3 起，多个 bundle 可能插入同名 `dsh-plugin-shared` 行；不要依赖哪一次插入最终生效，请让每一份被插入的副本都不低于本包声明的版本，混装新旧插件时先统一升级。本包声明 `^0.3.3`：客户端样式表（`meta.stylesheets`）与 `ProgressBar` 不在 `0.3.1` 里，保存回路的 `useInvalidFields.clear({ guard })` 也不在 `0.3.2` 里，不要把范围往下调——那会静默丢掉设置卡样式或在途保存的守卫。发布与单仓 CI 请以 `0.3.3` 作为实际下限。

## <img src="https://api.iconify.design/lucide/terminal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 外部 CLI

本包只 spawn `ocr`，从不安装或升级它。命令契约按 **1.14.6** 核对（`lib/cli.ts` 的 `EXPECTED_OCR_CLI_VERSION`，版本号只在 package.json 的 `ocrCliVersion` 声明一次——测试把 manifest、代码常量与两侧 README 钉成同一个串）。

```sh
brew install open-code-review                        # formula 只跟上游最新版
npm i -g @alibaba-group/open-code-review@1.14.6      # 钉在本包核对的那一版
```

- **brew 钉不住版本。** `homebrew/core` 里只有一份 stable formula、没有版本化变体，`brew install` / `brew upgrade` 拿到的永远是上游最新。带得上核对版本的只有 npm 那条。
- **PATH 优先，拒绝也说人话。** 命令词解析先取 PATH 上第一个 `ocr`，其次才是本包依赖树里的那一份（Windows 整体跳过——shebang 脚本 pwsh 和 cmd 执行不了）；两处都没有时，工具在起进程之前就拒绝，并把带版本的装法交给模型。「怎么装上的」看 bin 软链真正指向的文件：落在 `node_modules` 下是 npm 一类，落在 `Cellar` / `Homebrew` 下是 formula，都不是就报「未识别」而不猜。
- **版本是量出来的，不是猜出来的。** 读版本要 spawn 一次 `ocr version`（15 秒墙钟，恒定带 `OCR_NO_UPDATE=1`）——两处会跑：卡片上的「检测版本」按钮，以及 `startupVerify` 开着时装载期那一次。页面渲染绝不起进程：卡片只显示最近一次测量，没测过就不显示。版本对不上时两个数字并列、徽标改口、摘要 `hint` 加一句说明；从不当成硬失败，本包也不执行任何安装动作。
- **上游会自己升级。** npm 包装层会在调用过程中自行执行 `npm i -g @alibaba-group/open-code-review@<latest>`。版本探测恒定拦住这条路；`ocrNoAutoUpdate` 再把拦截扩到本包起的每一条命令（见「设置项」）。
- **从随包分发过 CLI 的版本升上来**（`optionalDependencies`，0.1.5-rc 及更早）：什么都不必做——现在 PATH 优先，旧的那份不再遮蔽你自装的。想清掉 profile 依赖树里那份，在该 profile 目录下移除该包，并删掉当初写在它 `pnpm-workspace.yaml` 里的 `allowBuilds` 条目。
- **平台。** 目标是 macOS 与 Linux：进程收割与自定义 `ocrConfigPath` 背后的 `HOME=` 注入都是 POSIX 专属。Windows 按裸命令执行、不收割（宿主硬退出可能留下孤儿 OCR 进程），且要求 PATH 上有全局 `ocr`。

## <img src="https://api.iconify.design/lucide/circle-check.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 确认它真的在工作

1. **层已挂载**：`dsh --profile web --dump-config` 末尾有本包的层行（`# == @jayyuen66/dsh-ocr-review`）。
   - 这条命令是唯一被认可的「层进了栈」的证据，而且它**不是只读的**——会把该 profile 的根装配文件重写一遍。层行从 stdout 读，stderr 另外检查：没匹配上的 patch 目标只出现在 stderr，只看退出码什么也证明不了。`# == <层>` 与 `# == <层>, patched by <路径>` 两种形态都要认。
2. **卡片渲染**：设置页出现本包卡片，外部 CLI 那一行写明用的是哪一份、什么装法、本插件按哪一版核对。
3. **检测版本可用**：按下后跑一次 `ocr version`，把实测版本填进那一行——失败时点名是哪一档（找不到命令词、非零退出、超时、读不出版本号）。
4. **没有 CLI 时工具答得诚实**：机器上没有 `ocr` 时，`ocr_review` 在起进程之前就拒绝，并返回带核对版本的装法命令——而不是让模型去反推一个 exit 127。

## <img src="https://api.iconify.design/lucide/circle-slash.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 它不提供什么

- **它不安装、不升级 CLI。** brew/npm 命令只展示、不执行；没有更新动作，也不接剪贴板 API（非安全上下文会静默失败，看上去像按钮没反应）。
- **没有自己的 HTTP 路由。** 数据走一个官方 Typert Remote 命名空间（`ocrReview`），经宿主的 `/api` 网关到达；认证、Host / DNS 重绑定 / Origin 的判断和请求体上限都由网关负责。本包没有 CSRF token、没有 body 上限，也没有路由的释放函数。
- **没有 CLI 子命令。** 不存在 `dsh ocr …`。
- **本插件自己不读以下范围之外的文件**：CLI 配置路径、宿主凭据文档与 `$DSH_HOME/.env`（经 `scripts/get-cred.mjs`）、为找 `ocr` 二进制而探测的 PATH 目录、`ocr_session` 列出的会话存储、自己创建的临时文件，以及宿主交给它的设置 / 凭据服务。被审查仓库的内容由 `ocr` 子进程作为评审输入读取。
- 它*确实*消费的：宿主 `settings` 与 `credentials` 服务（provider 清单、key 状态）、`shell`（每一条 `ocr` 子进程）、`jobs`（后台运行）与 `systemPrompt`（一段路由）。settings 或 credentials 缺席只降级卡片——工具照常可用。

## <img src="https://api.iconify.design/lucide/plug.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 在 dsh 里启用

- `package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，里面有一条 `- id: dsh-plugin-shared` 供应行（必须保持开启；停用后卡片会失去 shared 组件供应），再加一条 `- id: ocr-review`、`name` 为裸包名——宿主只按裸包名扫描 client 半。卡片组件来自 shared 的客户端行，以 `@jayyuen66/dsh-plugin-shared/client` 外置；宿主模块表提供 `react`、`zod` 与这条 shared 供应。
- 卡片要 web profile（`dsh.client.platform: web`、`immediately: true`）。九个 `ocrReview` 方法由 apply fiber 无条件注册，宿主的 web 层从不起（如 TUI）时工具与设置照常在。
- 网关只把方法暴露给本 profile 的客户端；本包不在它前面再加一层。
- 部署默认写在注册行的 `config:` 上（cordis 按导出的 `Config` schema 校验）；优先级：设置卡运行时值 > 行 config > 内置默认。

## <img src="https://api.iconify.design/lucide/hammer.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 提供给模型的工具

| 工具 | 入参与约束 |
| --- | --- |
| `ocr_review` | repo（绝对路径，缺省=当前会话工作区）、scope workspace/commit/branch（branch 必须给 from；to 可省略——OCR 1.13.10 起只给 from 时默认以 HEAD 收尾——且与 commit 互斥）、effort、background、exclude、provider/model/resume——workspace/commit/branch 三种都支持 resume（OCR 1.13.10 起）；能不能恢复由 OCR 自己按 identity 判，被拒时插件把英文原文转成中文提示。analysis / analysisMaxTokensBudget（OCR 1.14 的行为/影响分析；仅 commit 或 branch，不能与 preview/resume 同用；wait=true 时报告以 `analysis` 返回，后台模式的结果在会话的 `analysis/` 目录；分析失败不改变 review 结果）。preview（只做文件选择）、noFilter、maxGitProcs、rule/backgroundFile（仅 repo 根内文件）、wait |
| 数值参数组（review 与 scan） | concurrency / timeoutMinutes / maxTools / maxTokens / maxTokensBudget，落 `--concurrency` `--timeout` `--max-tools` `--max-tokens` `--max-tokens-budget`。这里的 `timeoutMinutes` 是**工具参数**（OCR 的 `--timeout`），不是设置卡里的 `foregroundWaitMinutes`；取值忠实透传，下限 concurrency 为 1、其余为 0，非整数或低于下限直接报错，不钳制 |
| `ocr_scan` | repo、path、exclude、batch none/by-language/by-directory、provider/model（CLI 原生共享旗标）、同一组数值参数、maxTools（只升不降：低于模板默认 60 完全无效）、maxTokens（模板默认 58888 会撞 80% 提示词闸门）、preview、noPlan/noDedup/noSummary、resume、maxGitProcs、rule（repo 根内文件）、wait。扫描深度这几个旋钮缺省会取设置卡里的值（scanMaxTokens / scanConcurrency / scanMaxTools / scanNoPlan / scanNoDedup），模型显式传参优先。repo 规范到 git 顶层（path/exclude 从原目录重基，扫描范围不变），这样子目录发起的扫描会话也能被 `ocr_session` 查到。整仓扫描，无需 git diff |
| `ocr_delegate_preview` / `ocr_delegate_rule` | preview：repo、scope/commit/from/to、exclude、background、backgroundFile/rule/maxGitProcs；返回每个桶最多 1000 条文件清单（`reviewableDropped` / `excludedDropped` 报告省略条数），`totalFiles` / `reviewableCount` / `excludedCount` 仍按完整清单计数。rule：repo 加 paths——必填、最多 200 条、经 `--` 分隔作位置参数、逐条转义——外加 rule（repo 根内 JSON）。OCR 端零 LLM 消耗：只回文件清单与规则分组 |
| `ocr_session` | repo、action list/show/comments/compare/export、id、before/after（compare）、severity/category（comments 过滤）、branch（list 过滤；精确匹配、先过滤后 limit——show/comments 带 id 时拒绝）、limit（list，缺省 10；1–100——show/comments 带 id 时拒绝）、commentLimit（comments，缺省 100；1–500）、includeThinking（comments，缺省 false——thinking 往往是最大字段）。list/show/comments 返回结构化投影：摘要带身份、`scope`（`diffFrom`/`diffTo`/`diffCommit`/`resumedFrom`/`resumeLineage`）、计数、`run_manifest`（`runId`/`parentRunId`/`input` 的 resolved base/head/exact range）终态/失败归因/覆盖度，以及启用 analysis 时的 `analysisDir`；`show` 另带 `retryReport`（schema 版本与总请求/重试/恢复/失败/取消计数），从 `session_end.llm_retry_report` 读取，文件或字段缺失时为 `null`；comments 默认省略 `thinking`。compare 返回四桶；export 返回 HTML 路径并核对文件确实存在（旧导出目录按 TTL 由后续导出自动清理） |
| `ocr_rules_check` | repo、path（必填）、rule（repo 根内文件）：打印命中的规则层、glob 与正文；不调 LLM |
| `ocr_llm` | action providers/models：只读查询 LLM 清单；不评审、不测连通性 |
| 清单上限 | exclude 和 path 各收 2000 条；超过上限直接拒绝整次调用。条目绝不静默丢掉——「比清单少审了几份」不许报成成功 |

`wait: false` 起后台运行、不挂宿主 deadline（用 `ocr_session` 轮询；该子进程同时是一枚官方作业，见[后台运行与官方作业](#后台运行与官方作业)）；POSIX 上 dsh 以任何方式退出时，收割守护把 OCR 进程树收走（Windows 没有收割，见「已知边界」）。取消工具调用**不会**停掉后台运行：它不接调用方的中止信号，只在宿主退出、所属会话停止、插件卸载、显式 `job_kill`，或可选的 `ocrBackgroundMaxMs` 兜底窗口到点时结束。

## <img src="https://api.iconify.design/lucide/sliders-horizontal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 设置项

命名空间是条目 id `ocr-review`；卡片上的字段是 `.volatile()` 的那几枚。带行内提示的控件自行说明取值、默认值、范围与影响；这一节只保留例外与部署契约。

Provider 与 Model 投影宿主模型命名空间与凭据状态，不是持久化的 OCR 设置。没有可用 key 的条目会被禁用。目录有模型时 Model 显示解析出的 base URL，目录为空时显示自由输入提示。**迁移明文 key** 只替换运行期可达的明文 `api_key`；无法处理的条目会列出来并保持原样。

`autoVerify` 只有标签，默认 true：provider/model 成功应用后还会跑一次 `ocr llm test`，上限由 `llmTestTimeoutMs` 控制。关掉它后仍可手动点「测试连接」。`language` 随这次应用一起写入。自定义 `ocrConfigPath` 只在 POSIX 上通过 `HOME=<X>` 重定向配置与会话；Windows 仍读 OCR 默认路径。旧设置名 `timeoutMinutes` 只在 `foregroundWaitMinutes` 缺席时读取，与同名工具参数无关。

**四个 timeout 不要混用：**

- `foregroundWaitMinutes`（设置卡）：只影响 `wait=true` 时宿主 shell 等 ocr 的墙钟；0/未设置 = 请求宿主上限。不是 OCR 的 `--timeout`。
- `timeoutMinutes`（`ocr_review` / `ocr_scan` 的工具参数）：本次调用透传给 OCR 的 `--timeout`，按每组/每文件任务计；与设置卡无关。
- `toolTimeoutMs`（部署键）：宿主 `ToolDefinition.timeoutMs` 的兜底天花，超时归因是 `TOOL_TIMEOUT`；默认后台不经过它。
- `ocrBackgroundMaxMs`（部署键）：`wait=false` 后台作业的兜底回收窗口；0 = 不设窗口。

卡上的扫描深度值是 `ocr_scan` 的默认值，工具显式传参优先。MCP 与 ChatGPT 输入管理的是 OCR 自己的配置，不是本插件对外提供的 MCP 服务，也都不是模型工具。写入与登录边界见「对外接口」和「凭据与 OCR 配置文件」。

下面这些**部署键**刻意不进设置卡——它们是导出 `Config` 上的普通（非 volatile）字段，只能写在 profile 注册行的 `config:` 上，改值随重启生效：

| 键 | 默认 | 用途 |
| --- | --- | --- |
| `llmTestTimeoutMs` | `90000` | `ocr llm test` 的墙钟，autoVerify 与卡片「测试连接」共用；评审机慢就调大 |
| `startupVerify` | `true` | 装载期只量一次 CLI 版本（本地执行，不联网）。要求装载过程零进程的部署把它关掉；上游端点在装载期永远不打——那是一次真实且计费的请求，只在你点「测试连接」或应用 provider/model 选择时由 `autoVerify` 触发 |
| `ocrBackgroundMaxMs` | `0` | 后台评审的兜底回收窗口（注册表等到 deadline 就 kill）；0 = 不设窗口——有主作业还会在所属会话停止时结束，无主作业则只在宿主退出、插件卸载或作业被杀时结束 |
| `stdoutMaxBytes` | `400000` | shell 执行器的 stdout 缓冲上限，前台与后台共用（评审结果走 `--output` 临时文件，正是为了绕开它） |
| `scanMaxTools` | `0` | `ocr_scan` 的 `--max-tools` 缺省值；0 = 不传、用模板的 60。scan 侧**只升不降**：小于 60 完全无效（把 1-49 抬到 50 的是 review 那条链） |
| `scanNoPlan` | `false` | 缺省就给 `--no-plan`：跳过逐文件的 plan 预检（不足 200 行的文件本来就会跳过） |
| `scanNoDedup` | `false` | 缺省就给 `--no-dedup`：跳过批内去重那道任务 |
| `toolTimeoutMs` | `3600000` | 交给宿主的兜底天花（`ToolDefinition.timeoutMs`，rc.2 的 timeout 策略按它截止、超时报 `TOOL_TIMEOUT`）。它**不是**一次评审的时长预算，也只兜前台工具调用（`wait=true`）；默认 `wait=false` 的后台启动即返回，不经过它。`foregroundWaitMinutes` 大于 0 时本包走 `onExpiry: "none"` 加自管截止，刻意绕开 `shell.maxTimeoutMs`。默认 1 小时只约束前台调用；几小时级审查请用后台，或同步抬高 `foregroundWaitMinutes` 与这一枚——只压这一枚会在正常长审查中途由宿主掐断，而痕迹只有宿主那句 `tool call timed out`，本包自己的超时归因根本没机会说话。与 `foregroundWaitMinutes` 不同，它不能是 volatile：宿主在 `tools.register` 时校验一次，之后从不重算 |
| `ocrNoAutoUpdate` | `false` | 置真时本包起的每条命令都带 `OCR_NO_UPDATE=1`，拦住上游在评审中途把新版 `npm i -g` 装上；置假保持上游行为。版本探测不受本开关影响，恒定带上该变量 |
| `ocrInstallHint` | `both` | 还没装时先推哪条装法：`both` / `brew` / `npm`。只是兜底而不是强制——机器上已经有一份时按那份自己的来源说，因为对着 brew 用户端出 `npm i -g` 会多出第二份、PATH 上还是旧的。npm 那条恒带核对版本，brew 那条恒带不了 |
| `ocrSandbox` | `full` | ocr 子进程的文件围栏。`full` 一律请求 `danger-full-access`（0.1.14 起的既有行为：ocr 的状态在 `$HOME/.opencodereview`、落在工作区之外，收窄后跑完的评审会在 `finalize session` 处丢掉）。`inherit` 改为跟随宿主执行器自报的沙箱模式：`workspace-write` 收窄到工作区根，另加 OCR 状态目录与系统临时区的 `additionalWritableRoots`；`read-only` 与认不出的模式直接拒绝；Windows 上的 `workspace-write` 也直接拒绝——dsh 0.2.2-rc.2 起 Windows 的额外可写目录只作用于文件工具、不下发给受限子进程，OCR 的状态目录放不进去。继承档不带上部署自己配的 `additionalWritableRoots`——要放行更多路径的部署请用 `full` |

## <img src="https://api.iconify.design/lucide/network.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 对外接口

一枚官方 Typert Remote 命名空间 `ocrReview`（`lib/remote-shape.ts` 的 `OCR_REMOTE_NAMESPACE`），九个方法在 `host.ts` 里以程序化方式打标记。服务在构造时注册、随所属 fiber 撤回，热重载留不下没人撤的旧命名空间。

| 方法 | 入参 | 成功回执 |
| --- | --- | --- |
| `providers()` | — | `{providers（每条附 hasKey 布尔）, current, getCredReady, source, ocrBinary}`，不含任何明文 key。`ocrBinary` 是那份纯文件系统的可得性判定再补上版本上下文（`source`、`channel`、`expectedVersion`、`measuredVersion: string \| null`、`installHint`）；读这个方法不起进程 |
| `select(request)` | `{provider, model}`，两者必须命中 `describe()` 给的清单 | `{ok, applied, llmTest}`（`autoVerify` 关闭时 `llmTest` 为 null） |
| `migrate()` | — | `{ok, migrated, skippedUnknown}` |
| `test()` | — | `{ok, output}`——`ok` 是**测试结论**，不是这次调用成没成；output 先脱敏再截前 8000 个 UTF-16 码元 |
| `probe()` | — | `{ok, version, expectedVersion, consistent, output, reason, changeText}`——15 秒墙钟内跑一次 `ocr version`，恒定带 `OCR_NO_UPDATE=1`。`consistent` 是三态（`null` = 没量到，此时宣称「不一致」就是把没证据的事说成结论）；`reason` 点名失败那一档；`changeText` 只在真有一条该给的命令时非空 |
| `mcp()` | — | `{ok, json, revision}`——只回 `mcp_servers` 对象（pretty JSON），不含 providers/keys；`revision` 是这一支的摘要 |
| `saveMcp(request)` | `{json, revision?}`——原始 JSON 文本，上限 64 KiB；stdio/remote 条目逐字段校验；`revision` 取 `mcp()` 交回的那一枚 | `{ok, count, revision, warnings}`——只写 `mcp_servers`，其他配置原样保留。基线过期时整笔拒绝（盘上不动）并回可读的「读取之后已被改动」；不带基线则沿用原来的后写覆盖。`warnings` 是非阻断提示：保存已成功，但某个 remote header 引用的环境变量在当前进程里为空，OCR 连接时会展开成空串并拒绝连接 |
| `auth()` | — | `{ok, output, loginCommand}`——只读 `ocr auth status --provider chatgpt`；登录本身要浏览器与本地回调，仍留在终端执行 |
| `chatGpt(request)` | `{model}` | `{ok, model}`——写 `provider: "chatgpt"` 与 `providers.chatgpt.model`，不写 key |

被拒时答 `{ok: false, error, status}`，其中 `status` 是**保留下来的语义码、不是 HTTP 状态**（选择为空或不在清单上是 400，写失败或凭据脚本缺失是 500）——那个数字的作用是让测试能钉住是哪条规则拦下来的，客户端只显示 `error`。这些调用刻意不带客户端墙钟：超时归网关管，卡片再设一枚就是「写得慢的那次被判成丢了，而它其实落了」。

## <img src="https://api.iconify.design/lucide/key-round.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 凭据与 OCR 配置文件

| 面 | 事实 |
| --- | --- |
| 写进 config 的是什么 | 命令不是明文：`api_key_cmd` = `node '<本包 scripts/get-cred.mjs 的路径>' '<REF>' '<dsh 数据目录>'`——POSIX 单引号转义，Windows 双引号转义（CLI 在那边经 `cmd.exe` 跑凭据命令）。数据目录是宿主此刻解析出的 home，HOME 被重定向时 get-cred 的兜底层不会跑偏；REF 名必须满足官方 ref 名规则，否则拒绝构造 |
| provider 落在哪个桶 | 选择写盘时，名字命中 CLI 内置 provider 清单（trim + 小写比较）就写 `providers.<name>`，否则写 `custom_providers.<name>`——CLI 按名字分桶，把内置名写进 `custom_providers` 会在解析端点时报 "not configured in providers section"。读当前配置、`migrate()` 与悬空脚本重指向都覆盖两个桶，旧版本写下的配置照常可用 |
| 取值层序 | get-cred 三层的先后照抄官方 credentials-local：托管凭据文件里的 `refs.<REF>` 优先，其次继承来的进程环境，再次 `$DSH_HOME/.env`。宿主认「托管文件里那一份才是有效的」，排错一位不会报错——OCR 打的是另一个 key，而卡片与 OCR 两边都显示成功 |
| 可达性检查 | select 和 migrate 拒绝「CLI 运行时取不到」的 key：dsh 起 shell 会剥掉名字含 `KEY`/`PASSWORD`/`SECRET`/`TOKEN` 或 `DSH_` 前缀的变量，被审查仓库的 `.env` 也刻意不读。只存在于 dsh 进程环境或工作区 `.env` 的 key 在宿主侧解析得到、CLI 运行时却取不到——旧行为是「select 成功、OCR 401」这种漏报。拒绝发生在写到磁盘之前，错误文本写明补救方式 |
| 写入方式 | 走官方原子替换：同目录随机后缀临时文件 → rename，新 inode 携带 0600；`.bak` 备份由本包在 rename 之前复制。整段「读→判→写」由官方文件锁串行化——`config.json.lock` 短暂出现、`finally` 里删除。现有 config 是坏 JSON 或顶层非对象时中止写入，绝不「按空配置覆盖」 |
| `migrate()` | 把 provider 条目（`providers` 与 `custom_providers` 两个桶）里的明文 `api_key` 换成 `api_key_cmd` 并删除明文；key 所在层在 CLI 运行时不可达（与 select 同一道闸）或 settings 里查不到 `apiKeyEnv` 的条目原样不动、列进 `skippedUnknown`；一条都没迁移成功时不写盘 |
| `scripts/get-cred.mjs` | 由 CLI 自己起进程调用，是本包唯一还在读宿主凭据文件的地方。三层全落空时非零退出，并把查过的位置一并报出 |

## <img src="https://api.iconify.design/lucide/hourglass.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 后台运行与官方作业

| 面 | 事实 |
| --- | --- |
| 模型多看到的 | `job_list` 列得出这场评审、`job_output` 读得到它的 stdout/stderr（非消费式——不会从会话读取器那里抢字节）、`job_kill` 停得掉它。评审结果仍以 `ocr_session` 会话记录为准 |
| 没注册表就没后台 | 宿主没有 jobs 服务时，`wait: false` 直接抛错点名缺件，而不是起一个没人看得见的子进程；前台运行不受影响 |
| 归属 | 调用方能解析到活会话时，作业以该会话为 `owner` 登记；此后只有那个会话能经 `job_list` / `job_output` / `job_kill` 碰到它。解析不到活 Agent 的调用起的是无主作业 |
| 容量桶 | 有主作业计入各自 owner 的桶；无主作业共用全宿主的未拥有桶。满员都直接拒绝新 start，一条挂死的 CLI 会占住一格——`ocrBackgroundMaxMs` 那个可选的兜底窗口就是为它设的，用注册表自己的 wait 加 kill，不用宿主的 timer |
| 清理 | 每次登记前，把该 caller 可见面（无主桶 + 自己的）里本 kind 的已落定记录剪到固定窗口；在跑与正在收的一条不剪（注册表对超额的答法是拒绝，不是替人杀评审）。会话销毁只回收该会话的作业；卸载时统一回收全部，有主人的作业的 id 靠一份最小的「id → owner」记录来枚举，因为注册表会向别的 owner 隐藏它们 |
| 暴露面 | 有主作业只对所属会话可见、也只由它可 kill。无主作业仍对所有 caller 可见——这是残留暴露面，只发生在解析不到活 Agent 的时候 |
| 取消链里不许抛 | 宿主事件处理器里抛出的错误会把整个宿主进程带下来，官方件也不替生产者兜——取消链在两层各兜一次，每层各有一条用例钉着 |

## <img src="https://api.iconify.design/lucide/lock.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 数据与隐私

| 面 | 事实 |
| --- | --- |
| 进程边界 | 被审查仓库的路径与 diff 内容进 `ocr` 子进程，CLI 再把它们发给自己在 config.json 里配置的 LLM 端点——这条外发是审查功能本身，不经 dsh 宿主。明文 key 不进工具返回、也不进 Remote 应答；宿主侧解析到的值只用于确认「现在解析得到」，当场丢弃 |
| 原始输出脱敏 | 本包出去的 CLI 原始 stdout/stderr（失败详情、llm test、解析失败回显、session 透传）统一过 `redactKeyMaterial()`：Bearer 与赋值形态从严抹除，独立 key 形态额外要求随机串特征，免得把要交给模型的文件路径一起抹掉 |
| 写盘范围 | CLI 的 `config.json`（含临时文件、`.bak` 备份与短暂的锁）、系统临时目录下的 `ocr-review-*` / `ocr-scan-*`（读完即删），以及 `ocr-session-export-*` 目录——那是 `ocr_session` 的 `export` 返回的 HTML。导出目录保留 7 天，之后的每次导出会顺手清掉过期的旧目录；清理失败不挡本次导出。迁移前的明文可能留在那次写入产生的 `.bak` 里（权限 0600）——要彻底清掉需自行删除该备份。这些之外，`ocrNoAutoUpdate` 没置真时唯一的写者就是 CLI 自己那层 npm 包装 |

## <img src="https://api.iconify.design/lucide/triangle-alert.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 已知边界

- **Windows 没有收割、也没有自定义配置路径。** 两者都立在 POSIX 工具链上（bash trap、进程组语义、`HOME=` 赋值前缀）；Windows 上本包按裸命令执行、不收割，宿主硬退出可能留下孤儿 OCR 进程。
- **版本对不上从不当硬失败。** 新版 CLI 通常照样能用；两个数字并列显示、徽标改口、摘要 `hint` 加一句。本包从不执行安装动作。
- **读版本要起一次进程**，页面渲染绝不触发；卡片只显示最近一次测量或什么都不显示——渲染一页装不了、更不了、也探不了任何东西。
- **原子写的锁超时以英文出现。** 争用超过官方等待上限时抛的是官方件自己的超时文本——这是本包唯一一条绕过双语消息表的用户可见错误。
- **`partial` 是终态里的成功档。** 部分文件失败但覆盖仍成立、评论仍有效；既不被抬成成功，也不被折进失败。OCR 1.13.12 起含运营性失败（超时、provider 错误等）的 partial 以非零码退出、结果照常发布——本包前台路径读到有可用覆盖的 partial 时交回摘要并在 `hint` 标注「评审不完整」，拿不出可用覆盖才按错误抛。
- **无主的后台作业对所有会话可见**（见「后台运行与官方作业」）。解析不到活 Agent 的调用会起这种作业；有主作业则被围栏在自己的会话里。

## <img src="https://api.iconify.design/lucide/circle-help.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 常见问题

| 现象 / 问题 | 结论 |
| --- | --- |
| 把 exit 0 当成评审成功 | exit 0 不等于成功：`status` 不在 success / complete / partial / completed_with_warnings / completed_with_errors / skipped / failed 这份白名单里就按失败报。`failed` 在名单里但**单独判成不成功**——它是 CLI 非零退出时照发的那份回执，覆盖明细（哪些文件没审成）由它承载，不与「解析失败、回显原文」混同。`partial` 指部分文件失败、但覆盖与评论仍有效。解析失败时回显脱敏后原文的前 500 个 UTF-16 码元 |
| 摘要有没有覆盖全部产出？ | 两件不同的事，不能互相替代。`droppedCount` / `invalidCommentCount` 只说明**本摘要**有没有列全评论（调大 `maxComments` 或置 0 再复核）。**这一场**有没有把选中的文件审完看 `coverage`（`selected` 是分母，`failedItems` 给出文件名与原因）、`budgetExceeded` 与 `toolCalls` |
| `add` 被拒，报 `already-installed` | HMR profile 对已装包的 `add` 在 pnpm 动手之前就拒——先 `remove` 再 `add` 目标版本（见「安装」） |
| dsh 退出时后台进程怎么办？ | 收割守护在任何宿主退出方式下（含 kill -9 后被收养）以 TERM→1s→KILL 收走 review/scan 的进程树；取消工具调用不停后台运行——它只在宿主退出、所属会话停止、插件卸载、显式 `job_kill` 或可选的 `ocrBackgroundMaxMs` 兜底窗口到点时结束 |
| 明文 key 还可能留在哪？ | 本包写盘的地方没有它。迁移前配置里的明文可能留在迁移后第一次写入产生的 `.bak` 里（权限 0600）；删掉那份备份即彻底清除 |

## <img src="https://api.iconify.design/lucide/wrench.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 开发

```sh
pnpm install
pnpm run check   # typecheck（两侧）→ lint → client 构建 → host 构建 → 带 coverage 的测试 → 格式检查
```

- 覆盖率阈值**四项 100%**，统计范围是 `vitest.config.ts` 里 `coverageInclude` 选定的那部分（`host.ts` 加 `lib/**`）；有两块刻意不在统计范围里：客户端那一半（`src/**`）由 bundle 和设置卡的用例覆盖，`scripts/get-cred.mjs` 由进程级用例另起一个进程去驱动（v8 覆盖率看不到子进程），对它的行为门禁在 `test/get-cred.test.ts`。
- 往 profile 加本包的**本地目录**（`pnpm add <路径>`）需要 pnpm ≥ 12.3.0：更早的 pnpm 12 把无别名的本地路径当 registry 包名解析（上游 #14437，12.3.0 修复）。从 registry 装不受影响。
- 产物是否最新由 `test/build-host.test.ts` 固定着：`host.js` / `client.js` 落后于源码就红。发布物不手改；`prepare` 重建。
- 插件源码是 TypeScript，由宿主的 cordis Loader 直接加载（Node ≥ 22.18 类型剥离）；bundle 只为 npm 发布清单存在。从本地目录安装（`pnpm add <路径>`）读的是源码，因此需要 Node ≥ 22.18，而本包自己声明的下限是 `engines.node`（`^24.22.3 || >=26.13.1`）。

## 反馈

欢迎提 issue 和 PR：[https://github.com/JayYuen666/dsh-ocr-review/issues](https://github.com/JayYuen666/dsh-ocr-review/issues)。

插件启动失败时，请附上 dsh 宿主版本、profile 安装形态和浏览器控制台原文。`missed the module table` 这一行尤其有用：它能直接说明 shared 客户端供应行有没有被物化。

## <img src="https://api.iconify.design/lucide/scale.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 许可

MIT，源码在 [github.com/JayYuen666/dsh-ocr-review](https://github.com/JayYuen666/dsh-ocr-review)，问题提该仓的 tracker。

运行时依赖各有自己的许可证；[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) 记录这一产物边界与复核方法。
