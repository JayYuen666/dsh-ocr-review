# Open code review

![Two banks, one bridge: seven tool piers connect the host bank to the external ocr CLI bank; the plugin drives it without installing it.](images/capability-map.svg)

![Five-step main path with foreground and background modes, returning a coverage ledger.](images/review-flow.svg)

![Five ocr_session actions and three rule tools; repo-root gate and zero-LLM labels.](images/sessions-rules.svg)

![Provider chain: availability, apply, verify and migrate, runtime lookup; MCP/ChatGPT admin and background host jobs.](images/providers-jobs.svg)

![Settings card with model, review-parameter and scan-depth controls; the ChatGPT block includes provider, model, optional account and login status; MCP administration sits below; keys are written only as api_key_cmd.](images/settings-card.svg)

![Eleven deployment values in time and output, startup and install, and scan and sandbox groups; the external CLI is expected at 1.15.1 and found only on PATH; credentials and the nine-method Remote.](images/deployment-boundary.svg)

- The ChatGPT section has an optional account field. A non-empty value is trimmed and passed as the global `--account` flag of `ocr auth status`; whitespace-only values omit the flag and query the active account. Non-string values, embedded C0 control characters (including line breaks and NUL), and values longer than 1024 characters (JavaScript UTF-16 length) are rejected before help probing or command execution. The client and host use the same normalization boundary. Before using the flag, the host reads `ocr auth status --help`; a successfully parsed help text without a `--account` registration returns a localized upgrade message and does not execute the status command. Help probe failure or blank output on exactly OCR 1.15.1 falls back to the verified baseline and continues; for other versions the unknown state does not block the actual status command.
- Delegate rule and preview arguments map to OCR 1.15.1 flags as follows: `commit` → `-c/--commit`, `from` and `to` → `--from` and `--to`, `background` → `-b/--background`, `backgroundFile` → `-B/--background-file`, `exclude` → `--exclude`, and `maxGitProcs` → `--max-git-procs`. The upstream default is 16 and the upstream source has no plugin-side minimum of 1, so explicit `0` is accepted.
- Runtime capability detection keeps three states: supported, unsupported and unknown. For exactly OCR 1.15.1, unavailable help probes are filled from the verified release baseline: delegate flags and `auth status --account` are supported, while `scan --branch`, `llm.max_retries` and the Claude 5.6 model ID are unsupported. A parsed positive result or a successful help/config/model result that lacks positive evidence overrides that baseline; for other versions, missing probes remain `null`. The `scan --branch`, `llm.max_retries` and Claude 5.6 model ID surfaces still stay out of exposed schemas and preset lists unless real CLI output proves them. The probe response includes `health.status`, `health.executable`, `health.version` and `health.detail`, matching the fields exposed by the upstream `ocr_health` integration.
- The upstream source's current DSH package registers only `ocr_health` and the `ocr-health` slash command. It has no `ocrReview` Remote namespace or `ocr_*` review tools, and its source does not expose an HTTP `/ocr-health` route. This package does not register those names, so tool, slash-command and Remote-namespace surfaces do not overlap. Coexistence in one dependency tree is statically possible, but simultaneous activation on the `^0.4.0-alpha.1` host line is not covered by a live profile test: the upstream package's declared engine window is `0.2.2-rc.5 || 0.3.0-rc.4`.

External CLI: `npm i -g @alibaba-group/open-code-review@1.15.1`.

Issues and PRs: https://github.com/JayYuen666/dsh-ocr-review/issues
