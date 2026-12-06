// test/platform/posix/cli-symlink-escape.test.ts —— 符号链接逃逸那条拒绝面。
//
// symlink 在 Windows 上要 SeCreateSymbolicLinkPrivilege（管理员/开发者模式），非提权环境
// 会 EPERM。门控只放在配置层：vitest.config.ts 在 win32 上 test.exclude 整个
// test/platform/posix/**，用例正文不自报跳过。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { buildReviewCommand } from "../../../lib/cli.ts";
import type { ReviewScopeArgs } from "../../../lib/cli.ts";
import { MESSAGES } from "../../../lib/messages.ts";

const { zh } = MESSAGES;
const root = mkdtempSync(path.join(tmpdir(), "ocr-posix-cli-"));
const outside = mkdtempSync(path.join(tmpdir(), "ocr-posix-cli-outside-"));
const outsideFile = path.join(outside, "outside.json");
const reviewCmd = (args: ReviewScopeArgs): ReturnType<typeof buildReviewCommand> =>
  buildReviewCommand(args, "/o", zh);

describe("rule/background-file 拒绝符号链接逃逸", () => {
  beforeAll(() => {
    writeFileSync(outsideFile, "{}");
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("指向 repo 根之外的链接被拒", async () => {
    const link = path.join(root, "escape.json");
    await symlink(outsideFile, link);

    expect(() => reviewCmd({ repo: root, rule: "escape.json" })).toThrow(/repo 根目录内/u);
  });
});
