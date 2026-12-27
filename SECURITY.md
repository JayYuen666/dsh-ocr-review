# Security Policy / 安全策略

## Supported versions / 受支持的版本

Only the latest published version on npm receives security fixes; the host support window (`engines.dsh`) rolls with it. / 只有 npm 上的最新发布版会收到安全修复；`engines.dsh` 声明的宿主支持窗口随它滚动。

## Reporting a vulnerability / 报告漏洞

Please report security issues privately through GitHub's private vulnerability reporting for this repository (<https://github.com/JayYuen666/dsh-ocr-review/security/advisories/new>) — do **not** open a public issue with exploit details. / 安全问题请通过本仓库的 GitHub 私密漏洞上报提交（勿带利用细节开公开 issue）。

Include: the dsh host version, the `ocr` CLI version (`ocr version`), and a minimal reproduction. / 请附上：dsh 宿主版本、`ocr` CLI 版本（`ocr version` 实测），以及最小复现。

## Scope / 范围

- The runtime coupling to the external Go CLI `ocr` ([open-code-review](https://github.com)) as invoked by this plugin: argument construction, output parsing, and what the parsed result feeds into model context.
- Credentials: anything that lets repo tokens, API keys or review content leak into logs, error text, or artifacts.
- The settings card's write path and the Typert Remote namespace (`ocrReview`).

## What is out of scope / 不在范围内

- Vulnerabilities in the upstream Go CLI itself ([open-code-review](https://github.com)) — report those upstream; this package shells out to the version declared by `ocrCliVersion` in `package.json` and enforced by `EXPECTED_OCR_CLI_VERSION` in `lib/cli.ts`.
- Host-side review orchestration beyond this plugin's own tool and remote surface.

## Hardening notes / 加固说明

The plugin invokes `ocr` as a subprocess with plugin-constructed arguments; model or review text must never become argument syntax. A reproduction where review content changes the command line is a high-priority report. / 本插件以插件构造的参数调用 `ocr` 子进程；评审文本绝不能变成参数语法。评审内容能改变命令行的复现属高优先级报告。
