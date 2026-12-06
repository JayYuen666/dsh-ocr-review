// test/platform/posix/ocr-config-perms.test.ts —— POSIX 权限位与符号链接语义的专属面。
//
// 这些用例的前提是 POSIX：Windows 的 stat.mode 不含权限位，symlink 还要求
// SeCreateSymbolicLinkPrivilege。门控只放在配置层（vitest.config.ts 在 win32 上
// test.exclude 整个 test/platform/posix/**），用例正文不自报跳过。
import { afterEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { lstat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { makeGateway } from "../../fixtures/gateway-fixture.ts";
import {
  applyProviderSelection,
  ensureKeyScriptPointer,
  migratePlaintextKeys,
  resolveOcrConfigPath,
} from "../../../lib/ocr-config.ts";
import { buildApiKeyCmd, writeConfigAtomic } from "../../../lib/config-store.ts";
import type { OcrPaths } from "../../../lib/config-store.ts";
import { MESSAGES } from "../../../lib/messages.ts";

const { zh } = MESSAGES;
const OCR_CONFIG_FILE = "config.json";
const GET_CRED_FILE = "get-cred.mjs";
const PLAINTEXT_KEY = "sk-aaaaaaaaaaaaaaaaaaaaaaaaaa";
/** 造过的沙箱全部留着：同一用例可能多次 makePaths()，只记最后一个会把前几个留在 /tmp。 */
const sandboxes: string[] = [];

function makePaths(): OcrPaths {
  const tmp = mkdtempSync(path.join(tmpdir(), "ocr-posix-test-"));
  sandboxes.push(tmp);
  const pluginDir = path.join(tmp, "plugin");
  mkdirSync(path.join(pluginDir, "scripts"), { recursive: true });
  writeFileSync(path.join(pluginDir, "scripts", GET_CRED_FILE), "#!/usr/bin/env node\n");
  return {
    ocrConfigJson: path.join(tmp, OCR_CONFIG_FILE),
    homeOverride: undefined,
    pluginDir,
    getCredScript: path.join(pluginDir, "scripts", GET_CRED_FILE),
  };
}

function removeSandboxes(): void {
  for (const dir of sandboxes.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 每个用例独立的沙箱目录；返回值兼作清理入口。 */
function atomicSandbox(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "ocr-posix-atomic-"));
  return {
    dir,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

// 标题写成模板字面量：POSIX 是全大写术语，而 prefer-lowercase-title 只检查字符串字面量标题。
describe(String.raw`POSIX 权限位与链接语义（window 名收集面在配置层）`, () => {
  afterEach(() => {
    removeSandboxes();
  });

  it("平台为 posix 时 `~\\x` 不是家目录形态：仍按相对路径报错", () => {
    expect(() => resolveOcrConfigPath(String.raw`~\notes.txt`, zh)).toThrow(/必须是绝对路径/u);
  });

  it("迁移成功时主文件与 .bak 都是 0600", async () => {
    const paths = makePaths();
    const before = JSON.stringify({ custom_providers: { sensenova: { api_key: PLAINTEXT_KEY } } });
    writeFileSync(paths.ocrConfigJson, before);
    await migratePlaintextKeys(makeGateway(), paths, zh);

    expect(statSync(paths.ocrConfigJson).mode % 0o1000).toBe(0o600);
    expect(statSync(`${paths.ocrConfigJson}.bak`).mode % 0o1000).toBe(0o600);
    expect(readFileSync(`${paths.ocrConfigJson}.bak`, "utf8")).toBe(before);
  });

  it("旧文件权限比 0600 宽时写回去仍是 0600（靠新 inode 带 mode，不靠事后 chmod）", async () => {
    const paths = makePaths();
    const before = JSON.stringify({ custom_providers: { sensenova: { api_key: PLAINTEXT_KEY } } });
    writeFileSync(paths.ocrConfigJson, before, { mode: 0o644 });

    expect(statSync(paths.ocrConfigJson).mode % 0o1000).toBe(0o644);

    await migratePlaintextKeys(makeGateway(), paths, zh);

    expect(statSync(paths.ocrConfigJson).mode % 0o1000).toBe(0o600);
    expect(readFileSync(`${paths.ocrConfigJson}.bak`, "utf8")).toBe(before);
  });

  it("应用 provider 成功时落盘 0600", async () => {
    const paths = makePaths();
    await applyProviderSelection(
      makeGateway(),
      paths,
      { provider: "sensenova", model: "deepseek-v4-flash", language: "English" },
      zh,
    );

    expect(statSync(paths.ocrConfigJson).mode % 0o1000).toBe(0o600);
  });

  it("ensureKeyScriptPointer 改写指针后仍是 0600", async () => {
    const paths = makePaths();
    writeFileSync(
      paths.ocrConfigJson,
      `${JSON.stringify(
        {
          provider: "opencodego",
          custom_providers: {
            opencodego: {
              api_key_cmd: buildApiKeyCmd(
                "/stale/get-cred.mjs",
                "OPENCODEGO_API_KEY",
                undefined,
                zh,
              ),
            },
          },
        },
        null,
        2,
      )}\n`,
    );

    await expect(ensureKeyScriptPointer(paths, zh)).resolves.toStrictEqual({
      repointed: ["opencodego"],
      checked: true,
    });

    expect(statSync(paths.ocrConfigJson).mode % 0o1000).toBe(0o600);
  });

  it("原子写：备份按 0600 创建（源文件 0644 时也不留宽权限窗口）", async () => {
    const box = atomicSandbox();
    try {
      const target = path.join(box.dir, OCR_CONFIG_FILE);
      writeFileSync(target, "old", { mode: 0o644 });
      await writeConfigAtomic(target, "new", zh);
      const backup = `${target}.bak`;

      expect(readFileSync(backup, "utf8")).toBe("old");
      expect(statSync(backup).mode % 0o1000).toBe(0o600);
      expect(statSync(target).mode % 0o1000).toBe(0o600);
    } finally {
      box.cleanup();
    }
  });

  it("目标是指向 dotfiles 的符号链接：写穿链接，链接本身不被替换", async () => {
    const box = atomicSandbox();
    const realDir = mkdtempSync(path.join(tmpdir(), "ocr-posix-real-"));
    try {
      const real = path.join(realDir, OCR_CONFIG_FILE);
      writeFileSync(real, "old");
      const link = path.join(box.dir, OCR_CONFIG_FILE);
      await symlink(real, link);
      await writeConfigAtomic(link, "new", zh);
      const linkStats = await lstat(link);

      expect(linkStats.isSymbolicLink()).toBe(true);
      expect(readFileSync(real, "utf8")).toBe("new");
    } finally {
      box.cleanup();
      rmSync(realDir, { recursive: true, force: true });
    }
  });

  it("悬空链接按链接指向的位置创建目标；文件不存在时没有 .bak", async () => {
    const box = atomicSandbox();
    const realDir = mkdtempSync(path.join(tmpdir(), "ocr-posix-dangling-"));
    try {
      const real = path.join(realDir, OCR_CONFIG_FILE);
      const link = path.join(box.dir, OCR_CONFIG_FILE);
      await symlink(real, link);
      await writeConfigAtomic(link, "new", zh);
      const linkStats = await lstat(link);

      expect(linkStats.isSymbolicLink()).toBe(true);
      expect(readFileSync(real, "utf8")).toBe("new");
      expect(existsSync(`${link}.bak`)).toBe(false);

      const fresh = path.join(box.dir, "fresh.json");
      await writeConfigAtomic(fresh, "first", zh);

      expect(readFileSync(fresh, "utf8")).toBe("first");
      expect(existsSync(`${fresh}.bak`)).toBe(false);
    } finally {
      box.cleanup();
      rmSync(realDir, { recursive: true, force: true });
    }
  });
});
