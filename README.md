<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/JayYuen666/dsh-ocr-review@main/icon.svg" width="96" height="96" alt="dsh-ocr-review logo" />
</p>

<h1 align="center">dsh-ocr-review</h1>

<p align="center"><em>The external `ocr` (open-code-review) CLI as seven dsh model tools and one settings card — you install the CLI, the plugin only discovers, verifies and drives it.</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-ocr-review"><img src="https://img.shields.io/npm/v/@jayyuen66/dsh-ocr-review?style=flat-square&logo=npm&logoColor=white" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-ocr-review"><img src="https://img.shields.io/npm/d18m/@jayyuen66/dsh-ocr-review?style=flat-square" alt="npm downloads (total)" /></a>
  <a href="https://github.com/JayYuen666/dsh-ocr-review/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JayYuen666/dsh-ocr-review/ci.yml?branch=main&style=flat-square&label=ci" alt="ci" /></a>
  <img src="https://img.shields.io/badge/license-MIT-4c1?style=flat-square" alt="MIT" />
  <img src="https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-4c1?style=flat-square&logo=nodedotjs&logoColor=white" alt="node" />
  <img src="https://img.shields.io/badge/dsh-%5E0.3.0--rc.3-658EFF?style=flat-square" alt="dsh" />
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/powered_by_dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white" alt="powered by dsh" /></a>
</p>

<p align="center">
  <img src="https://skillicons.dev/icons?i=typescript,nodejs,react,vitest,githubactions" alt="tech stack" />
</p>

<p align="center">
  <a href="https://github.com/JayYuen666"><img src="https://img.shields.io/badge/GitHub-JayYuen666-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub" /></a>
  <a href="mailto:cqwkkj@gmail.com"><img src="https://img.shields.io/badge/Email-cqwkkj@gmail.com-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email" /></a>
  <a href="https://twitter.com/JayYuen666"><img src="https://img.shields.io/badge/Twitter-X%2FJayYuen666-000000?style=flat-square&logo=x&logoColor=white" alt="Twitter/X" /></a>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/lang-简体中文-658EFF?style=flat-square" alt="简体中文" /></a>
</p>

**A code-review bridge for [dsh](https://github.com/deepseek-ai/deepseek-harness): seven model tools (`ocr_review`, `ocr_scan`, `ocr_delegate_preview`, `ocr_delegate_rule`, `ocr_session`, `ocr_rules_check`, `ocr_llm`) plus a settings card that applies the host's provider/model selection to the external CLI's own config — as a runtime command, never a plaintext key.**

## <img src="https://api.iconify.design/lucide/shield.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What it does

- **One settings card also carries the admin surfaces**: a validated MCP servers JSON editor (saving touches only `mcp_servers`) and a ChatGPT section that reports `ocr auth` status, accepts an optional ChatGPT registration client ID for `ocr auth status --account`, and switches OCR's provider/model. Both are human-managed; neither is a model tool (a stdio MCP server runs commands, and OAuth sign-in needs a browser plus a local callback).
- **Wraps the external `ocr` (open-code-review) CLI into seven model tools, with shared v3 tool rows in the Web Client.** The seven wire names register keyed `tool.call.toolview` slots; each row is shared `ToolRow` + `ToolRowGrid` and only renders fields the host actually projected (args plus result JSON), never a replayed raw payload. The host validates tool arguments not at all, so every shape, type and enum gate lives in this package: user-controlled strings are single-quote escaped, enums are whitelist-clamped, and wrong-typed values error instead of silently narrowing or widening a review.
- **One settings card** (the web client half) picks provider/model from the host's model namespace (`llm-pi-ai`, alpha.3 provider rows whose whole settings section is one profile, plus the single-section `llm-deepseek-api-key` provider `deepseek-official`) and key status from the host credentials service. Catalogue `defaultBaseURL` values fill in settings that omit a URL; a provider with no catalogue models gets a free-text model field instead of an empty dropdown. When a service is absent the card shows the degradation reason; tools and settings keep working.
- **Applying a selection writes the CLI's own `~/.opencodereview/config.json`** — as an `api_key_cmd` command that reads the host credential ref at OCR runtime. The plugin never writes a plaintext key into `config.json`; the `.bak` it copies before the first rewrite keeps whatever the file held before, which may include a pre-migration plaintext key (mode 0600) — delete that backup after migrating.
- **Results are a structured summary with two distinct notions**: what OCR found (`status`, `aggregation`, `topComments`, `warnings`) and whether the run actually covered the selected files (`coverage`, `budgetExceeded`, `toolCalls`). The CLI is invoked with `--audience agent`, which suppresses its progress output — the second notion is only reachable through those fields.
- **CLI availability is one judgement** (`resolveOcrAvailability` in `lib/cli.ts`): pure filesystem, never a spawn, re-read per call. The card status row, the detail-page badge and the activation guidance all render that one answer, so "which copy is in use" cannot be told three ways.
- **Background runs (`wait: false`) are official host jobs**: `job_list` / `job_output` / `job_kill` can observe and stop a review that outlives the tool call.

## <img src="https://api.iconify.design/lucide/package.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Install

```sh
dsh plugin --profile web add @jayyuen66/dsh-ocr-review
```

Remove with `dsh plugin --profile web remove @jayyuen66/dsh-ocr-review`. The package is on the public npm registry, so installation needs no credentials.

- **Upgrading an installed copy is remove-then-add.** On a profile running HMR (the shipped ones do), `add` on a package the profile already depends on refuses before pnpm runs (`already-installed`) — run `remove` first, then `add` the target version; the new one starts without a restart. Without HMR the same `add` runs pnpm and reports `restart-required`.
- **Requires Node.js `^24.22.3 || >=26.13.1` (24.22.3 or newer in the 24.x line, or 26.13.1 or newer) and host `dsh` on the `^0.4.0-alpha.1` line.** The host reads `engines.dsh` (`^0.4.0-alpha.1`) and decides on it alone; prereleases participate in the comparison. An incompatible host needs the explicit risk grant `dsh plugin --profile <p> allow-version @jayyuen66/dsh-ocr-review@<version> --dsh-version <exact> --accept-risk`. The support window rolls: this package is verified against every released host version inside the window at publish time and re-verified once the window moves, so the version number in this bullet is not a standing promise.
- **No `@deepseek-ai/*` under `dependencies`; runtime host imports are declared as peers and type/test-only packages stay in `devDependencies`.** Direct value imports are `@deepseek-ai/schemastery`, `@deepseek-ai/dsh-typert-protocol`, `@deepseek-ai/dsh-credentials`, `@deepseek-ai/dsh-home-paths`, `@deepseek-ai/dsh-atomic-write` and `@deepseek-ai/dsh-error`. `@deepseek-ai/dsh-output-retention` is a non-optional peer because `@jayyuen66/dsh-plugin-shared/tool` value-imports it. `react` is the optional client peer; `react-dom` remains a test-only dependency. `@deepseek-ai/dsh-fs-patch` is not directly imported by this package: the current shared manifest declares it as a regular dependency, so it stays in `devDependencies` for type alignment and is not a consumer peer. `test/publish-manifest.test.ts` pins the host package policy and built output externalization.
- **What ships** follows `files` in `package.json` (`host.js`, `client.js`, `cordis.patch.yml`, `scripts/`, `locale/`, `docs/`, `icon.svg` and the two notices); `prepare` rebuilds both bundles.

### <img src="https://api.iconify.design/lucide/arrow-down-to-line.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Shared version floor

If your profile pins `@jayyuen66/dsh-plugin-shared` with a pnpm `overrides` entry, that pin must be at least the version this package declares. A lower pin installs a copy without the names imported at runtime, and the host then reports `N entries did not activate` together with `does not provide an export named ...` at boot — the package installs fine and never loads, and no per-repository CI run can see it.

Bundle order matters too: from alpha.3 on, several bundles may insert the same `dsh-plugin-shared` row. Do not rely on which insertion wins; keep every inserted copy at or above the version this package declares, and upgrade mixed old/new plugin sets together. This package declares `^0.3.8`: its client stylesheets (`meta.stylesheets`) and `ProgressBar` are not in `0.3.1`, the save-path `useInvalidFields.clear({ guard })` is not in `0.3.2`, the gate engine entry `./tool/gates` used by this package's `scripts/gates.mjs` is not in `0.3.3`, the baseline read-only exports that entry now carries are not in `0.3.4`, and `remoteServiceKey` from `./client` is not in `0.3.7` either, so do not lower the range — that would silently drop the card styles, the in-flight-save guard, the gate baseline face, or the remote service key. Treat `0.3.8` as the effective floor for releases and single-repository CI. Shared `0.3.8` is published and the umbrella catalog carries `^0.3.8`, so `verify:published` resolves the required copy as well.

## <img src="https://api.iconify.design/lucide/terminal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> The external CLI

This package spawns `ocr`; it never installs or upgrades it. The command contract is verified against **1.15.1** (`EXPECTED_OCR_CLI_VERSION` in `lib/cli.ts`, declared once as `ocrCliVersion` in package.json — tests pin the manifest, the code constant and both READMEs to the same string).

```sh
brew install open-code-review                        # the formula tracks the newest release
npm i -g @alibaba-group/open-code-review@1.15.1      # pinned to the version this plugin verifies against
```

- **brew cannot pin.** `homebrew/core` carries one stable formula and no versioned variant, so `brew install` / `brew upgrade` always yields whatever is newest upstream. The npm command is the only one that can carry the verified version.
- **PATH wins, and the refusal is honest.** Command resolution takes the first `ocr` on `PATH`, then a copy inside this package's own dependency tree (skipped on Windows — a shebang script pwsh/cmd cannot execute); with neither, the tools refuse before spawning and hand the model the install commands above with the version filled in. "How it was installed" is read off the real target of the `bin` symlink: npm-style under `node_modules`, a formula under `Cellar` / `Homebrew`, otherwise reported as unrecognised rather than guessed.
- **Version is measured, not assumed.** Reading it spawns `ocr version` (15 s wall clock, always with `OCR_NO_UPDATE=1`) — on the card's Detect button, and once at apply when `startupVerify` is on. Rendering a page never spawns: the card shows the last measurement, or nothing measured yet. A disagreement names both numbers, flips the badge and appends a note to the review summary's `hint`; it is never a hard failure, and this package runs no installer.
- **Command capabilities combine real output with an exact-version baseline.** A successfully read, non-empty help text is parsed for Cobra flag definitions: a registered `--account` returns supported, while a successful help text without that registration returns unsupported. When the CLI version is exactly `1.15.1` and the help probe has no usable output (command failure, non-zero exit, or blank output), the verified release baseline fills the missing value: delegate scope/background/exclude/concurrency flags and `auth status --account` are supported, while `scan --branch`, `llm.max_retries` and the Claude 5.6 model ID remain unsupported. For other versions, unavailable probes stay `null`; a parsed positive or negative result still overrides the baseline. The account path is short-circuited only by parsed `false`; `null` or baseline `true` proceeds to the status command. Upstream HEAD-only `scan --branch`, `llm.max_retries` and a Claude 5.6 model ID are not added to tool schemas or preset lists unless real CLI output proves the capability; the parser and three-state result are covered by `test/capabilities.test.ts`. The probe reply also carries a `health` object with the same `status` / `executable` / `version` / `detail` shape as the upstream `ocr_health` tool.
- **Upstream self-update is real.** The npm wrapper runs `npm i -g @alibaba-group/open-code-review@<latest>` during invocations on its own. The version probe always suppresses that; `ocrNoAutoUpdate` extends the suppression to every command this package spawns (see Settings).
- **Upgrading from a release that bundled the CLI** (`optionalDependencies`, up to and including 0.1.5-rc): nothing to do — PATH now wins, so the stale copy stops shadowing yours. To clean the profile's tree, remove the package there and delete the `allowBuilds` entry that release needed in the profile's `pnpm-workspace.yaml`.
- **Platforms.** macOS and Linux are the primary targets: the process reaper is POSIX-only (it wraps only when the host shell dialect is bash). A custom `ocrConfigPath` accepts any `<dir>/config.json`; its directory is injected as `OCR_HOME` on every platform. Windows runs the bare command without reaping (a hard host exit can leave an orphaned OCR process) and requires a global `ocr` on PATH.

## <img src="https://api.iconify.design/lucide/circle-check.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Verify it is live

1. **Mounted**: `dsh --profile web --dump-config` ends with this package's layer (`# == @jayyuen66/dsh-ocr-review`).
   - That command is the only accepted "it is in the layer stack" signal, and it is **not read-only** — it rewrites the profile's root assembly file. Read layer lines from stdout **and** check stderr separately: an unmatched patch target appears only on stderr, so the exit code alone proves nothing. Accept both `# == <layer>` and `# == <layer>, patched by <path>`.
2. **The card renders**: the settings page shows the card, and its External CLI row names which copy is in use, how it was installed, and which version this plugin verifies against.
3. **Detect version works**: pressing it runs one `ocr version` and fills the measured version into the row — or names the failure arm (command missing, non-zero exit, timeout, nothing parseable).
4. **Tools answer honestly without the CLI**: on a machine with no `ocr`, `ocr_review` refuses before spawning and returns the install commands with the verified version — not an exit-127 to reverse-derive.

## <img src="https://api.iconify.design/lucide/circle-slash.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What it does not provide

- **It does not install or upgrade the CLI.** The brew/npm commands are shown, never run; there is no update action and no clipboard API (a non-secure context would fail silently, looking like a dead button).
- **No HTTP route of its own.** The data plane is one official Typert Remote namespace (`ocrReview`) through the host `/api` gateway; authentication, Host / DNS-rebinding / Origin checks and body limits are the gateway's. This package holds no CSRF token, no body cap and no route disposer.
- **Coexistence with the upstream DSH OCR integration.** The upstream source's current DSH plugin (`@alibaba-group/dsh-open-code-review`, source package version `0.1.0` at the checked HEAD) registers only the `ocr_health` tool and the `ocr-health` slash command; it does not register the `ocrReview` Typert namespace, the seven `ocr_*` review tools, or a `/ocr-health` HTTP route in that source. This package does not register `ocr_health` or `ocr-health`, so the tool and command surfaces do not overlap, and its probe `health` fields reuse the upstream field names. The packages can be present in the same dependency tree, but actual simultaneous activation on the `^0.4.0-alpha.1` host line is not verified here: the upstream manifest's declared engine window is `0.2.2-rc.5 || 0.3.0-rc.4`, so the host may skip it under its compatibility gate. This package does not change `engines.dsh` to cover that older bundle.
- **No CLI subcommand.** `dsh ocr …` does not exist.
- **The plugin itself reads no file outside** the CLI's config path, the host credential document and `$DSH_HOME/.env` (through `scripts/get-cred.mjs`), the PATH directories it probes for the `ocr` binary, the OCR session store it lists, the temp files it creates, and the host settings / credentials services it is handed. Repository contents are read by the `ocr` child process as the reviewed input.
- What it *does* consume: the host `settings` and `credentials` services (provider list, key status), `shell` (every `ocr` subprocess), `jobs` (background runs) and `systemPrompt` (one routing section). A missing settings or credentials service degrades the card only — the tools keep working.

## <img src="https://api.iconify.design/lucide/plug.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Enabling it in dsh

- `dsh.bundle.patch` in `package.json` points at `cordis.patch.yml`, which carries a `- id: dsh-plugin-shared` supplier row (keep it enabled; disabling it removes the cards' shared component supply) plus the `- id: ocr-review` entry with `name` set to the bare package name — the bare name is what makes the host scan the client half. The card components come from the shared client row, externalized as `@jayyuen66/dsh-plugin-shared/client`; the host module table provides `react`, `zod` and that shared row.
- The card needs a web profile (`dsh.client.platform: web`, `immediately: true`). The nine `ocrReview` methods — `providers()`, `select(request)`, `migrate()`, `test()`, `probe()`, `mcp()`, `saveMcp(request)`, `auth()` (the optional request is `{ account }`; omitted or whitespace-only `account` normalizes to `{}`) and `chatGpt(request)` — are installed unconditionally on the apply fiber, so a host whose web layer never comes up (a TUI) still has the tools and settings. Non-string values, embedded line breaks or other C0 control characters, and values longer than 1024 characters (JavaScript UTF-16 length) are rejected before the help probe or CLI execution. The client prevalidates the same boundary and shows a localized message; the host Remote layer repeats it. The client-side service key is constructed by shared's `remoteServiceKey("ocrReview")`, yielding `remote:ocrReview`; the reader edge test keeps that literal independently pinned.
- The gateway exposes the methods only to clients of this profile; this package adds nothing in front of it.
- Deployment defaults go on the registration line's `config:` (cordis validates through the exported `Config` schema); precedence: settings-card runtime value > line config > built-in default.

## <img src="https://api.iconify.design/lucide/hammer.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Tools exposed to the model

| Tool | Arguments and constraints |
| --- | --- |
| `ocr_review` | repo (absolute path, default = the session workspace), scope workspace/commit/branch (branch requires from; to is optional — OCR 1.13.10+ defaults it to HEAD when only `--from` is given — and is mutually exclusive with commit), effort, background, exclude, provider/model/resume — resume works for workspace/commit/branch alike (OCR 1.13.10+); whether a session can be resumed is decided by OCR itself, and a rejected resume comes back as a localized hint. analysis / analysisMaxTokensBudget (OCR 1.14 behavior/impact analysis; workspace/commit/branch supported, not with preview/resume; workspace analysis uses an isolated snapshot; with wait=true the report is returned as `analysis`, while background runs leave it under the session's `analysis/` directory; an analysis failure never changes the review result). Workspace reviews capture a shared snapshot once at startup: later edits are not included, capture failure aborts the review, and OCR MCP tools are unavailable for snapshots. preview (file-selection only; workspace previews mark untracked files above 8 MiB with reason `snapshot_size_limit`), noFilter, maxGitProcs, rule/backgroundFile (repo-root files only), wait |
| Numeric group (review and scan) | concurrency / timeoutMinutes / maxTools / maxTokens / maxTokensBudget, mapped to `--concurrency` `--timeout` `--max-tools` `--max-tokens` `--max-tokens-budget`. The `timeoutMinutes` here is the **call argument** (OCR's `--timeout`), not the settings-card `foregroundWaitMinutes`; values pass through faithfully, min floors are 1 for concurrency and 0 for the rest, and non-integers or below-floor values error instead of clamping. OCR 1.15.1 treats `--max-tools` as a cap on both review and scan: values 1-49 are raised to 50, and values from 50 apply exactly (review's template default is 100, scan's is 60, so 50-59 lowers scan's cap) |
| `ocr_scan` | repo, path, exclude, batch none/by-language/by-directory, provider/model (the CLI's native shared flags), the same numeric group, maxTokens (the 58888 template default trips the 80% prompt gate), preview, noPlan/noDedup/noSummary, resume, maxGitProcs, rule (repo-root file), wait. The scan-depth knobs default to the plugin settings (`scanMaxTokens` / `scanConcurrency` / `scanMaxTools` / `scanNoPlan` / `scanNoDedup`), and an explicit argument always wins. The repo is normalized to the git top level (path/exclude are rebased from the original directory, so the scan scope is unchanged), which makes scan sessions started in a subdirectory visible to `ocr_session`. Whole-repo scanning, no git diff required |
| `ocr_delegate_preview` / `ocr_delegate_rule` | preview: repo, scope/commit/from/to, exclude, background, backgroundFile/rule/maxGitProcs; `commit` maps to `-c/--commit`, `from`/`to` to `--from`/`--to`, `background` to `-b/--background`, `backgroundFile` to `-B/--background-file`, `exclude` to `--exclude`, and `maxGitProcs` to `--max-git-procs`. OCR 1.15.1 sets the default to 16 and the upstream source does not enforce a plugin-side minimum of 1, so explicit `0` is accepted and passed through. Returns up to 1000 files per bucket (`reviewableDropped` / `excludedDropped` report the omitted count), while `totalFiles` / `reviewableCount` / `excludedCount` still count the complete list. rule: repo plus paths — required, up to 200 entries, positional after `--`, each escaped — plus rule (repo-root JSON). Zero LLM cost on the OCR side: they return the file list and the rule groups |
| `ocr_session` | repo, action list/show/comments/compare/export, id, before/after (compare), severity/category (comments filter), branch (list filter; exact match, applied before limit — show/comments with an id reject it), limit (list, default 10; 1–100 — show/comments with an id reject it), commentLimit (comments, default 100; 1–500), includeThinking (comments, default false — thinking is usually the largest field). list/show/comments return a structured projection: the summary carries identity, `scope` (`diffFrom`/`diffTo`/`diffCommit`/`resumedFrom`/`resumeLineage`), counts, `run_manifest` (`runId`/`parentRunId`/`ocrVersion`/`input` resolved base/head/exact range and `workspaceSnapshot`) terminal state/failure cause/coverage, and `analysisDir` when analysis was enabled; `show` also carries `retryReport` (schema version plus total/retried/recovered/failed/cancelled request counts) read from `session_end.llm_retry_report`, or `null` when the file or field is absent; comments omit `thinking` by default. compare returns the four buckets; export returns an HTML path and verifies the file exists (older export directories are cleaned up by TTL on later exports) |
| `ocr_rules_check` | repo, path (required), rule (repo-root file): print the winning rule layer, glob and body; no LLM call |
| `ocr_llm` | action providers/models: read-only LLM catalogue queries; `providers` returns the built-in catalogue as JSON (`name`/`displayName`/`protocol`/`baseUrl`/`models`), `models` returns the ChatGPT account list as text; no review and no connectivity test |
| List caps | exclude and path take up to 2000 entries each; exceeding the cap rejects the call. Entries are never silently dropped — "reviewed fewer files than the list" must not be reportable as success. On Windows, exclude patterns containing backslashes are rejected before spawning; use `/` separators |

`wait: false` starts a background run with no host deadline (poll `ocr_session`; the subprocess is also an official job, see [Background runs as host jobs](#-background-runs-as-host-jobs)), and on POSIX the reaper guard takes the OCR process tree down when dsh exits in any way (Windows has no reaper, see [Platforms](#-the-external-cli)). Cancelling the tool call does **not** stop the background run: it is not wired to the caller's abort signal, and it ends only when the host exits, the session stops, the plugin unloads, an explicit `job_kill` arrives, or the optional `ocrBackgroundMaxMs` window expires.

## <img src="https://api.iconify.design/lucide/sliders-horizontal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Settings

The **ocr-review** card is the field reference: every control carries a localized hint, and the card is authoritative for defaults, ranges and effects.

Provider and Model project the host's model namespace and credential status; they are not persisted OCR settings, and keyless entries are disabled. `autoVerify` defaults to true: applying a provider/model also runs `ocr llm test`, capped by `llmTestTimeoutMs`; `language` is written with that application.

**Do not conflate the four timeouts:** `foregroundWaitMinutes` (card) only bounds the host-shell wait while `wait=true`; `timeoutMinutes` is the per-call `--timeout` passed to OCR by `ocr_review` / `ocr_scan`; `toolTimeoutMs` is the host `ToolDefinition.timeoutMs` backstop; `ocrBackgroundMaxMs` is the backstop window for `wait=false` background jobs (0 = no window).

These deployment keys are deliberately off-card, set on the profile row's `config:` and effective after restart:

| Key | Default | Use |
| --- | --- | --- |
| `llmTestTimeoutMs` | `90000` | Wall clock for `ocr llm test`, shared by autoVerify and the card's test connection. |
| `startupVerify` | `true` | Measure the CLI version once at load; turn it off if loads must stay process-free. |
| `ocrBackgroundMaxMs` | `0` | Backstop window for background reviews; 0 = no window. |
| `stdoutMaxBytes` | `400000` | Shell executor stdout cap. |
| `scanMaxTools` | `0` | Default `--max-tools` for `ocr_scan`; 0 = the template's 60; 1-49 are raised to 50 by OCR 1.15.1, and values 50-59 lower the template cap. |
| `scanNoPlan` / `scanNoDedup` | `false` | Skip the per-file plan pre-check / in-batch dedup by default. |
| `toolTimeoutMs` | `3600000` | Host-facing timeout ceiling; foreground `wait=true` calls only. |
| `ocrNoAutoUpdate` | `false` | Put `OCR_NO_UPDATE=1` on every command, stopping upstream's self-upgrade. |
| `ocrInstallHint` | `both` | Which install command to lead with when nothing is installed: `both` / `brew` / `npm`. |
| `ocrSandbox` | `full` | File fence for `ocr` subprocesses: `full` requests full access; `inherit` follows the host executor, narrowed to the workspace plus the OCR state directory and temp area. |

## <img src="https://api.iconify.design/lucide/key-round.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Credentials and the OCR config file

| Aspect | Fact |
| --- | --- |
| What lands in the config | A command, not a secret: `api_key_cmd` = `node '<path of scripts/get-cred.mjs in this package>' '<REF>' '<dsh data dir>'` — single-quote escaped on POSIX, double-quote escaped on Windows (the CLI runs credential commands through `cmd.exe` there). The data directory is the host's current resolved home, so get-cred's fallback layers stay correct when the state directory is redirected through `OCR_HOME` or the POSIX `HOME` compatibility prefix; the REF name must satisfy the official ref-name rule or the command is refused |
| Provider bucket | A selection writes `providers.<name>` when the name is in the CLI's built-in provider list (compared after trim and lowercasing) and `custom_providers.<name>` otherwise — the CLI resolves by name, and a built-in name filed under `custom_providers` fails with "not configured in providers section". Reading `current`, `migrate()` and the dangling-script repoint all cover both buckets, so a config written by an older version keeps working |
| Layer order | get-cred reads the same three layers in the same order as the official credentials-local: `refs.<REF>` in the managed credentials file first, then the inherited process environment, then `$DSH_HOME/.env`. The host treats the managed file as the effective credential, so a wrong order fails silently — OCR authenticates against a different key than the card reports while both sides show success |
| Reachability gate | select and migrate refuse a key the CLI cannot read at runtime: dsh strips `KEY`/`PASSWORD`/`SECRET`/`TOKEN`-named and `DSH_`-prefixed variables from spawned shells, and the reviewed repository's `.env` is deliberately not read. Keys living only in the dsh process environment or the workspace `.env` resolve on the host side yet fail at OCR runtime — previously a silent "select succeeded, OCR 401". The refusal happens before any write and names the fix |
| Writes | Atomic replacement through the official atomic-write helper: a random-suffixed temp sibling, then rename, with 0600 on the new inode; the `.bak` backup is copied by this package before the rename. The whole read→decide→write span runs under the official file lock — a short-lived `config.json.lock` appears and is removed in `finally`. An existing config that is invalid JSON or not an object aborts the write instead of being treated as empty |
| `migrate()` | Replaces the plaintext `api_key` of provider entries (both `providers` and `custom_providers`) with `api_key_cmd` and deletes the plaintext; entries whose key source is unreachable at CLI runtime (same gate as select) or whose `apiKeyEnv` is missing from settings are left untouched and listed in `skippedUnknown`; nothing is written when nothing migrated |
| `scripts/get-cred.mjs` | Spawned by the CLI itself; the only place in this package that still reads host credential files. When all three layers miss it exits non-zero and names every location it checked |

## <img src="https://api.iconify.design/lucide/hourglass.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Background runs as host jobs

| Aspect | Fact |
| --- | --- |
| What the model gains | `job_list` shows the review, `job_output` reads its stdout/stderr (non-consuming — it never steals bytes from the session reader), `job_kill` stops it. Results still come from the `ocr_session` record |
| No registry, no background | A host without the jobs service makes `wait: false` throw an error naming the missing piece instead of starting a subprocess nobody can observe; foreground runs are unaffected |
| Ownership | When the calling agent resolves to a live session, the job is started with that session as its `owner`; `job_list` / `job_output` / `job_kill` then only reach it from that session. A call with no live agent starts an agentless job |
| Capacity buckets | Owned jobs count against their owner's bucket; agentless jobs share the unowned bucket host-wide. Overflow refuses a new start, so one hung CLI can park a slot — the optional `ocrBackgroundMaxMs` backstop uses the registry's own wait + kill, not a host timer |
| Cleanup | Before each start, settled records of this kind visible to that caller (the shared unowned bucket plus the caller's own) are pruned to a fixed window; live and stopping records are never pruned (the registry answers overflow by refusing, not by killing somebody's review). A session disposal kills or removes only that session's jobs; unload reclaims everything, using a small id → owner ledger because the registry hides other owners' jobs |
| Exposure | An owned job is visible to, and killable by, its own session only. Agentless jobs remain visible to every caller — the residual exposure, present only when no live agent could be resolved |
| Nothing may throw | An error raised inside a host event handler takes the whole host process down, and the official package does not cover producers either — the cancel chain catches at two layers, each pinned by its own test |

## <img src="https://api.iconify.design/lucide/lock.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Data and privacy

| Aspect | Fact |
| --- | --- |
| Process boundary | The reviewed repository's paths and diff content go into the `ocr` child process, and the CLI sends them to the LLM endpoint configured in its own config.json — that egress is the review feature itself and does not pass through the dsh host. Plaintext keys never appear in tool results or Remote payloads; a value resolved by the host is used only to confirm "it resolves right now" and is discarded on the spot |
| Redaction | All raw CLI stdout/stderr leaving this package (failure details, llm test, parse-failure echoes, session passthrough) goes through `redactKeyMaterial()`: bearer and assignment forms strictly, the standalone-key form only with random-string features, so file paths handed to the model are not erased with it |
| On disk | The CLI's `config.json` (plus its temp sibling, the `.bak` backup and the short-lived lock), the `ocr-review-*` / `ocr-scan-*` temp files (deleted right after reading), and `ocr-session-export-*` directories, which hold the HTML returned by `ocr_session` `export`. Export directories are kept for 7 days; each later export sweeps older ones, and a failed sweep never blocks the export. Pre-migration plaintext may persist in that `.bak` (mode 0600) — delete the backup yourself to be rid of it. Outside these, the only writer is the CLI's own npm wrapper unless `ocrNoAutoUpdate` is on |

## <img src="https://api.iconify.design/lucide/triangle-alert.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Known boundaries

- **Windows gets no reaper.** The reaper rests on a POSIX toolchain (bash traps, process-group semantics); on Windows the package runs the bare command un-reaped, and a hard host exit can leave an orphaned OCR process. A custom `ocrConfigPath` works on Windows through the `OCR_HOME` environment variable.
- **A version mismatch is never a hard failure.** A newer CLI usually works; both numbers are shown, the badge flips, and the summary's `hint` says so. This package never runs an installer.
- **Version reads cost a spawn** and never happen on render; the card shows the last measurement or nothing — a page render cannot install, update or probe anything.
- **The atomic-write lock timeout surfaces in English.** Contention past the official wait budget throws the official package's own timeout text — the one user-visible error here that bypasses the bilingual message table.
- **`partial` is a terminal success state.** Some files failed but coverage stands and the comments are valid; it is neither upgraded to success nor folded into failure. From OCR 1.13.12 a partial with operational failures (timeouts, provider errors) exits non-zero while still publishing results — the foreground path returns the summary with an "incomplete review" note in `hint` when usable coverage is present, and only raises the error when it is not.
- **Agentless background jobs are visible to every session** (see Background runs). A call that cannot resolve a live agent starts one; owned jobs are fenced to their session.

## <img src="https://api.iconify.design/lucide/circle-help.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> FAQ

| Question / symptom | Answer |
| --- | --- |
| Exit 0 was taken as a successful review | Exit 0 is not success: a `status` of `failed` is in the schema but is judged unsuccessful on its own — it is the receipt the CLI still emits alongside a non-zero exit, carrying the coverage detail (which files were not reviewed) without being confused with a parse failure that echoes raw output. Any other `status` outside success / complete / partial / completed_with_warnings / completed_with_errors / skipped / failed also reports as failure. `partial` means some files failed while coverage and the comments stand. A parse failure echoes the first 500 redacted UTF-16 code units of the raw output |
| Did the summary cover everything? | Two notions, neither replaces the other. `droppedCount` / `invalidCommentCount` say whether **this summary** listed every comment (raise `maxComments` or set 0 and re-check). Whether **the run** covered the selected files is `coverage` (`selected` is the denominator, `failedItems` names the files with their reasons) plus `budgetExceeded` and `toolCalls` |
| `add` was refused with `already-installed` | HMR profiles refuse `add` on an already-installed package before pnpm runs — `remove` first, then `add` the target version (see Install) |
| What happens to background processes when dsh exits? | On POSIX the reaper guard takes the review/scan process tree down with TERM→1s→KILL on any host exit (including kill -9 followed by adoption); Windows has no reaper, so a hard host exit can leave an orphaned process. Cancelling the tool call does not stop the background run — it ends on host exit, session stop, plugin unload, an explicit `job_kill`, or the optional `ocrBackgroundMaxMs` window |
| Where might a plaintext key still sit? | Nowhere this package writes. A pre-migration config's plaintext may survive in the `.bak` produced by the first write after you migrate (mode 0600); delete that backup to be rid of it |

## <img src="https://api.iconify.design/lucide/wrench.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Development

```sh
pnpm install
pnpm run check   # check:pre (gates, source only) → client build → host build → tests with coverage → check:post (coverage, assembly)
pnpm run check:ci  # same chain without the trailing check:post — what CI runs; assembly evidence needs a real host (721M) and is recorded locally
```

- Coverage is held at **100%** across four metrics by the `coverage` gate over every non-test TypeScript source (shared's `COVERAGE_ALL_SOURCE`), so the client half (`src/**`) is inside the measured surface as well; `coverageInclude` is only an emphasis list. `scripts/get-cred.mjs` is a `.mjs` script outside the TS target, and its behavioral gate remains `test/get-cred.test.ts`.
- Adding this package's **local directory** to a profile (`pnpm add <path>`) needs pnpm ≥ 12.3.0: earlier pnpm 12 releases resolve an unaliased local path as a registry package name (upstream #14437, fixed in 12.3.0). Installing from the registry is unaffected.
- Bundle freshness is pinned by `test/build-host.test.ts`: a stale `host.js` / `client.js` fails the suite. Never hand-edit the bundles; `prepare` rebuilds them.
- The plugin source is TypeScript loaded directly by the host's cordis loader (Node ≥ 22.18 type stripping); the bundles exist for the published npm surface. Installing from a local path (`pnpm add <path>`) therefore reads the source and needs Node ≥ 22.18, while this package's own declared range is `engines.node` (`^24.22.3 || >=26.13.1`).

## Feedback

Issues and pull requests are welcome: [https://github.com/JayYuen666/dsh-ocr-review/issues](https://github.com/JayYuen666/dsh-ocr-review/issues).

If a plugin fails to boot, include the dsh host version, the profile install shape, and the browser console line. The `missed the module table` line is especially useful: it tells us whether the shared client row was materialized.

## <img src="https://api.iconify.design/lucide/scale.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> License

MIT. Source at [github.com/JayYuen666/dsh-ocr-review](https://github.com/JayYuen666/dsh-ocr-review). Issues go to that repository's tracker.

Runtime dependencies carry their own licenses; [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) records that artifact boundary and how to re-check it.
