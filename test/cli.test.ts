// cli 的纯函数测试：命令构造、转义、scope 互斥、防注入（白名单 + 转义的骨架）。
//
// 拒绝理由已随 host 语言走（messages 是 lib/cli.ts 每个函数的最后一个入参）。
// 本文件主体走「host 注入中文那份」的等价路径（断言里的中文串与 i18n 迁移前完全
// 一致），末尾一组用例注入 en 那份，证明同一批校验闸换语言只是换文案、不改判定。
// 取值闸（转义/绝对路径/逗号列表/钳制）按这层边界直接取用 lib/argv-guard.ts，
// 命令构造走 lib/cli.ts——与生产侧的引用关系一致。
import { afterEach, beforeEach, afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pinPlatform, restorePlatform } from "./fixtures/platform-stub.ts";
import {
  shq,
  assertAbsoluteRoot,
  clampEffort,
  commaList,
  categoryList,
  resolveOutputFormat,
  resolveRepoFile,
} from "../lib/argv-guard.ts";
import {
  BACKGROUND_FILE_FLAG,
  resolveRoot,
  wrapWithHostReaper,
  ocrCommand,
  locateLauncher,
  buildReviewCommand,
  buildScanCommand,
  buildDelegatePreviewCommand,
  buildDelegateRuleCommand,
  buildSessionCommand,
  buildRulesCheckCommand,
  buildLlmCommand,
  buildLlmTestCommand,
  buildAuthStatusCommand,
  buildAuthSelectCommand,
  buildOcrHelpCommand,
  buildVersionCommand,
  parseOcrVersion,
  withHomeEnv,
  resolveOcrAvailability,
  inferOcrInstallChannel,
  ocrCommandsFor,
  EXPECTED_OCR_CLI_VERSION,
} from "../lib/cli.ts";
import type {
  BuiltCommand,
  DelegatePreviewArgs,
  DelegateRuleArgs,
  ReviewScopeArgs,
  ScanScopeArgs,
  SessionArgs,
} from "../lib/cli.ts";
import { MESSAGES } from "../lib/messages.ts";
import type { OcrReviewMessages } from "../lib/messages.ts";

const { zh } = MESSAGES;

const REPO_ABS = "/Users/me/repo";
const runsOnWindows = process.platform === "win32";
/** brew 那条装法命令的原文（多处断言共用）。 */
const BREW_INSTALL = "brew install open-code-review";
const ANALYSIS_FLAG = "--analysis";

/** 随包那一份的入口是否在磁盘上，这个开关可以切换：lib/cli.ts 定位入口时经 existsSync 判断，
 *  缺了它就只有「在盘上」这一档分支——而那取决于这台机器的依赖树里有没有那枚包。 */
const fsStub = vi.hoisted(() => ({ exists: true }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const patched = {
    ...actual,
    existsSync: (target: string): boolean =>
      // 收窄到随包入口的确切形状（…/bin/ocr.js）：只按后缀匹配会把 myocr.js 之类的
      // 无关路径也拐进桩里。
      target.endsWith(path.join("bin", "ocr.js")) ? fsStub.exists : actual.existsSync(target),
  };
  return { ...patched, default: patched };
});

/** 解析出的命令词：随包入口的绝对路径，或不带路径的 `ocr`。测试与生产同源。 */
const OCR = ocrCommand();
/** 命令词在骨架里占一个 ⟦Q⟧ 当且仅当它解析成了绝对路径（未安装时只有 `ocr` 这个名字本身）。 */
const OCR_QUOTED = OCR.startsWith("'") ? 1 : 0;
/** 可控槽位数（决定命令里应有几段 shq 引号）：命令词另占一段。 */
const REVIEW_SLOTS = 7;
const SCAN_SLOTS = 5;

/** 降级回落的目标子命令（action=show/comments 缺 id 时命令必须落回这一条）。 */
const SESSION_LIST_CMD = `${OCR} session list`;

/* ── 注入中文文案的薄封装（下面的用例因此与迁移前逐字同形）──────────────── */

const rootOf = (root: unknown, messages: OcrReviewMessages = zh): string =>
  assertAbsoluteRoot(root, messages);
const rootOfFallback = (
  value: unknown,
  fallback: string | undefined,
  messages: OcrReviewMessages = zh,
): string => resolveRoot(value, fallback, messages);
const listOf = (
  value: unknown,
  name: string,
  limit: number,
  messages: OcrReviewMessages = zh,
): string[] => commaList(value, name, limit, messages);
const reviewCmd = (
  args: ReviewScopeArgs,
  out: string | undefined,
  messages: OcrReviewMessages = zh,
): BuiltCommand => buildReviewCommand(args, out, messages);
const scanCmd = (
  args: ScanScopeArgs,
  out: string | undefined,
  messages: OcrReviewMessages = zh,
): BuiltCommand => buildScanCommand(args, out, messages);
const previewCmd = (args: DelegatePreviewArgs, messages: OcrReviewMessages = zh): BuiltCommand =>
  buildDelegatePreviewCommand(args, messages);
const ruleCmd = (args: DelegateRuleArgs, messages: OcrReviewMessages = zh): BuiltCommand =>
  buildDelegateRuleCommand(args, messages);
const sessionCmd = (args: SessionArgs, messages: OcrReviewMessages = zh): BuiltCommand =>
  buildSessionCommand(args, messages);
const rulesCheckCmd = (
  args: { repo: unknown; path?: unknown; rule?: unknown },
  messages: OcrReviewMessages = zh,
): BuiltCommand => buildRulesCheckCommand(args, messages);

/** delegate preview 不认的两枚 flag：在多条断言里复用，避免重复字面量。 */
const PROVIDER_FLAG = "--provider";
const MODEL_FLAG = "--model";

function shqUnwrap(quoted: string): string {
  if (!quoted.startsWith("'") || !quoted.endsWith("'")) {
    throw new Error(`not shq-quoted: ${quoted.slice(0, 40)}`);
  }
  return quoted.slice(1, -1).replaceAll(String.raw`'\''`, "'");
}
/** 反向还原守护包装内的原始命令（wrapWithHostReaper 的逆，仅测试用）。 */
function unwrapReaper(wrapped: string): string {
  const prefix = "bash -c ";
  if (!wrapped.startsWith(prefix)) {
    throw new Error(`not reaper-wrapped: ${wrapped.slice(0, 40)}`);
  }
  return shqUnwrap(wrapped.slice(prefix.length));
}

/* ── 临时目录的夹具（可用性和安装方式都只问文件系统）─────────────────── */

const tempDirs: string[] = [];

describe("临时目录回收（挂在文件顶层：按 `-t` 过滤掉某套件时照样执行）", () => {
  afterAll(async () => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    // 子目录都删掉后，把 makeTempDir 用过的 .tmp 空壳也收走（非空时忽略）。
    // 非空或不存在都算正常：静默吞掉，错误对象不留名。
    await rm(path.join(process.cwd(), ".tmp"), { force: true }).catch(() => null);
  });

  it("临时目录登记表可读（本 describe 只承载 afterAll 的作用域）", () => {
    expect(Array.isArray(tempDirs)).toBe(true);
  });
});

/** 仓内忽略目录 `/ .tmp/` 下造临时目录：PATH 语义的用例在 Windows 上不能传绝对路径
 *  （盘符里的 `:` 会被 POSIX 分支当成路径分隔符），相对 cwd 的形态可以两平台通用。 */
function makeTempDir(prefix: string): string {
  const root = path.join(process.cwd(), ".tmp");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(path.join(root, prefix));
  tempDirs.push(dir);
  return dir;
}

/** 给 PATH 用的相对写法；空串按 `.` 处理（mkdtemp 的结果里不会出现，这里仍显式统一处理）。 */
function pathEntry(dir: string): string {
  const rel = path.relative(process.cwd(), dir);
  return rel === "" ? "." : rel;
}

/** 造一只临时目录，在里面放几个普通文件（名字逐个给）。 */
function makeBinDir(names: string[]): string {
  const dir = makeTempDir("ocr-avail-");
  for (const name of names) {
    writeFileSync(path.join(dir, name), "#!/bin/sh\n");
  }
  return dir;
}

/** 按 `/` 分隔的相对段落建一棵目录树，末端是普通文件；返回该文件的绝对路径。
 *  安装方式的判断读的是路径里 `node_modules`、`Cellar` 这些段落，只能用真实的目录树构造。 */
function makeNestedFile(segments: string[]): string {
  const dir = makeTempDir("ocr-chan-");
  const target = path.join(dir, ...segments);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, "#!/bin/sh\n");
  return target;
}

function makeEmptyDir(): string {
  return makeTempDir("ocr-avail-");
}

/** 命令串里的 `--format json`：多处以断言与拼接两种方式出现，抽一份免得字面量散落。 */
const FORMAT_JSON_FLAG = "--format json";

describe("commaList 的边界闸", () => {
  it("数组项自身含逗号 ⇒ 拒绝（join 后与「两项数组」无法区分）", () => {
    // ["a,b"] 与 ["a","b"] join 后都是 "a,b"，而 glob 花括号（{ts,tsx}）恰好含逗号：
    // 静默拆开就把一个模式变成两个，审查/过滤范围被无声改变。
    expect(() => listOf(["src/**/*.{ts,tsx}"], "exclude", 50)).toThrow(/含逗号/u);
    expect(listOf(["a", "b"], "exclude", 50)).toStrictEqual(["a", "b"]);
    // 字符串形态仍按逗号拆——花括号外的逗号拆分语义不变。
    expect(listOf("a,b", "exclude", 50)).toStrictEqual(["a", "b"]);
  });

  it("字符串形式里花括号内含逗号 ⇒ 同样拒绝（split 会撕出无效模式）", () => {
    // "src/**/*.{ts,tsx}" 按 split(",") 拆成 "src/**/*.{ts" 与 "tsx}" 两个无效模式，
    // 过滤条件失效但表面上照样成功——和数组那条分支的拒绝方式一致。
    expect(() => listOf("src/**/*.{ts,tsx}", "exclude", 50)).toThrow(/花括号内含逗号/u);
    expect(() => listOf("a{b,c},d", "exclude", 50)).toThrow(/花括号内含逗号/u);
    // 花括号外逗号照常拆；成对花括号内没有逗号不受影响。
    expect(listOf("a{b}c,d", "exclude", 50)).toStrictEqual(["a{b}c", "d"]);
    expect(listOf("**/*.{ts}", "exclude", 50)).toStrictEqual(["**/*.{ts}"]);
  });

  it("limit 非法（NaN / ≤0）回落到保守默认，而不是静默放开上限", () => {
    const many = Array.from(Array.from({ length: 260 }).keys(), (index) => `f${index}.ts`);

    // out.length >= NaN 恒为 false ⇒ 修复前上限完全失效。回落默认后 260 条超限 ⇒ 抛错，
    // 而不是悄悄只留 200 条（默认 200 仍在，只是超限从静默丢变成明说拒绝）。
    expect(() => listOf(many, "paths", Number.NaN)).toThrow(/超过 200 条上限（多出 60 条）/u);
    expect(() => listOf(many, "paths", 0)).toThrow(/命令未构造/u);
    expect(() => listOf(many, "paths", -1)).toThrow(/超过 200 条上限/u);
    // 恰好不超限时照常放行（上限仍是上限，只是不静默丢）。
    expect(listOf(many.slice(0, 200), "paths", 200)).toHaveLength(200);
    expect(listOf(many, "paths", 260)).toHaveLength(260);
  });
});

describe("shq", () => {
  it("普通字符串原样进入单引号", () => {
    expect(shq("main")).toBe("'main'");
  });

  it("单引号被转义（注入防护）", () => {
    expect(shq("a'b")).toBe(String.raw`'a'\''b'`);
  });

  it("含 $() 反引号等 shell 元字符安全", () => {
    expect(shq("$(rm -rf /)")).toBe("'$(rm -rf /)'");
    expect(shq("`id`; echo hi")).toBe("'`id`; echo hi'");
  });

  it("含 NUL 字节直接拒绝：POSIX 命令串无法表示它，放行会静默截断 argv", () => {
    // 此前这条不变量靠各调用点先做 NUL 检查维持；放进 shq 自身后，
    // 「转义后的串一定能被 shell 完整读回」由实现保证，而不是靠调用顺序。
    expect(() => shq("a\u0000b")).toThrow(/NUL/u);
  });
});

describe("assertAbsoluteRoot / resolveRoot", () => {
  it("拒绝相对路径、空值、NUL", () => {
    expect(() => rootOf("relative/path")).toThrow(/绝对路径/u);
    expect(() => rootOf("")).toThrow(/必填/u);
    expect(() => rootOf("a\u0000b")).toThrow(/NUL/u);
    // 非字符串入参（模型传参经 PTC 可到任何类型）：与空串同义，报「必填」而不是
    // 让它掉进「必须是绝对路径」那条误导性文案。
    expect(() => rootOf(123)).toThrow(/必填/u);
    expect(() => rootOf(null)).toThrow(/必填/u);
    expect(() => rootOf(undefined)).toThrow(/必填/u);
    // 全空白同样按未提供处理
    expect(() => rootOf("   ")).toThrow(/必填/u);
  });

  it("接受绝对路径（含首尾空白，trim 后判定）", () => {
    expect(rootOf(REPO_ABS)).toBe(REPO_ABS);
    // 带首尾空白：此前会被「必须是绝对路径」拦下，读起来像路径格式写错，实际只是多了空格
    expect(rootOf(`  ${REPO_ABS}  `)).toBe(REPO_ABS);
  });

  it("win32 分支接受盘符与 UNC 绝对路径，并归一尾随分隔符（平台桩覆盖）", () => {
    const real = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    try {
      const winSep = path.win32.sep;

      expect(rootOf(String.raw`C:\repo\sub${winSep}`)).toBe(String.raw`C:\repo\sub`);
      expect(rootOf(String.raw`\\server\share\repo${winSep}`)).toBe(
        String.raw`\\server\share\repo`,
      );
      expect(() => rootOf("C:relative")).toThrow(/绝对路径/u);
      // 盘符根与 UNC 共享根同样拒绝：根形态不止 "/" 一种，比较必须用 win32.parse 解出的根，
      // 只比字面量会放过这两种（C:\ 与 \\server\share\ 都不是 "/"）。
      expect(() => rootOf(String.raw`C:${winSep}`)).toThrow(/不能是文件系统根/u);
      expect(() => rootOf(String.raw`\\server\share${winSep}`)).toThrow(/不能是文件系统根/u);
    } finally {
      if (real === undefined) {
        Reflect.deleteProperty(process, "platform");
      } else {
        restorePlatform();
      }
    }
  });

  it("交出前归一成唯一形态：尾随斜杠、重复分隔符与点段化简", () => {
    // 同一目录的几种写法收成一种——会话目录等按路径派生的键不再随写法分叉。
    expect(rootOf("/repo/")).toBe("/repo");
    expect(rootOf("/repo//sub/")).toBe("/repo/sub");
    expect(rootOf("/repo/./a")).toBe("/repo/a");
    // 「..」段按词法化简落到实际目标；越过根的形状由下一条用例单独拒绝。
    expect(rootOf("/repo/../other")).toBe("/other");
  });

  it("归一后落在文件系统根一律拒绝：根下任何文件都会被当成仓内文件（--rule 越界读）", () => {
    // 要判断的不是「能不能归一」，而是**归一的结果不能是根**：resolveRepoFile 的边界条件是
    // path.relative(rootReal, real) 不以 .. 开头，根为 / 时它对 /etc/passwd 给出
    // etc/passwd、恒成立，于是 --rule /etc/passwd 会被当成仓内文件读进 OCR 并送给 LLM。
    // `..` 越过根在归一阶段就拒绝，不会先折叠成 `/` 再报「不能是根」。
    expect(() => rootOf("/repo/../..")).toThrow(/越出文件系统根/u);
    expect(() => rootOf("/a/../../b")).toThrow(/越出文件系统根/u);
    expect(() => rootOf("/")).toThrow(/不能是文件系统根/u);
    expect(() => rootOf("//")).toThrow(/不能是文件系统根/u);
    expect(() => rootOf("/repo/..")).toThrow(/不能是文件系统根/u);
    // 报错点名收到的那一串（用户要能看出是哪次调用给的），而不是归一后的结果
    expect(() => rootOf("/repo/../..")).toThrow(/\/repo\/\.\.\/\.\./u);
    // 反例：根下的具体目录仍然接受，别把整条路径族误伤
    expect(rootOf("/repo/../other")).toBe("/other");
  });

  it("显式值优先，空串回退 fallback，都没有时报错", () => {
    expect(rootOfFallback("/a/b", "/work")).toBe("/a/b");
    expect(rootOfFallback("  ", "/work")).toBe("/work");
    expect(() => rootOfFallback(undefined, undefined)).toThrow(/repo 必填/u);
  });

  it("repo 错类型不落进 fallback：指定了仓库却被换成另一个仓库，回执里不留痕迹", () => {
    // 与 idValue 的错类型契约一致：空串/缺省才是「没指定」，数字/对象是「指定错了」。
    expect(() => rootOfFallback(123, "/work")).toThrow(/repo 必须是字符串/u);
    expect(() => rootOfFallback({ path: "/a" }, "/work")).toThrow(/repo 必须是字符串/u);
    expect(rootOfFallback(null, "/work")).toBe("/work");
    expect(rootOfFallback(undefined, "/work")).toBe("/work");
  });
});

describe("clampEffort / commaList", () => {
  it("effort 非法回默认", () => {
    expect(clampEffort("high", "medium")).toBe("high");
    expect(clampEffort("ultra", "medium")).toBe("medium");
    expect(clampEffort(42, "low")).toBe("low");
  });

  it("exclude 兼容数组与逗号字符串，过滤空串", () => {
    expect(listOf(["a", "  ", "b"], "exclude", 10)).toStrictEqual(["a", "b"]);
    expect(listOf("**/gen/*,node_modules", "exclude", 10)).toStrictEqual([
      "**/gen/*",
      "node_modules",
    ]);
    expect(listOf(undefined, "exclude", 10)).toStrictEqual([]);
  });
});

/** 守护包装用例共用的最小命令（字面量散在多处改一处就漏）。 */
const REVIEW_CMD = "ocr review --audience agent";

describe("命令词的合法形态", () => {
  it("要么是 shq 转义的绝对路径，要么是未安装时刻意留下的不带路径的 `ocr`", () => {
    const legal = OCR === "ocr" || /^'\/.*'$/u.test(OCR);

    expect(legal, `命令词形态不认识：${OCR}`).toBe(true);
  });
});

describe("ocrCommand：命令词的解析（与 resolveOcrAvailability 用同一份判断）", () => {
  // POSIX 分支的判断：先钉住平台再判（做法同 dsh-danger-guard 的平台测试替身）——Windows CI 上
  // 这些用例会跑进 win32 轨道、以假理由红；win32 轨道由各 win32 桩用例自证。
  beforeEach(() => {
    pinPlatform("linux");
  });

  afterEach(() => {
    restorePlatform();
  });

  it("PATH 上有候选 ⇒ 命令词是它的绝对路径，随包入口不再抢在它前面", () => {
    // 这条顺序就是「卡片报的版本 = 用户终端里跑的那一份」的全部保障：反过来的时候，
    // 用户升级了 PATH 上的 CLI，插件仍跑随包那份旧版，两处永远对不上。
    const bin = makeBinDir(["ocr"]);
    const launcher = makeBinDir(["ocr.js"]);
    const memo = {};

    expect(ocrCommand(() => path.join(launcher, "ocr.js"), memo, { PATH: pathEntry(bin) })).toBe(
      shq(path.join(bin, "ocr")),
    );
  });

  it("PATH 没有候选才取随包 launcher；两处都没有 ⇒ 不带路径的 ocr", () => {
    const launcher = makeBinDir(["ocr.js"]);
    const empty = makeEmptyDir();
    const memo = {};

    expect(ocrCommand(() => path.join(launcher, "ocr.js"), memo, { PATH: pathEntry(empty) })).toBe(
      shq(path.join(launcher, "ocr.js")),
    );

    const bare = {};

    expect(ocrCommand(() => null, bare, { PATH: pathEntry(empty) })).toBe("ocr");
  });

  it("解析结果每个进程记一次：第二次即便判断给出别的答案也不重新解析", () => {
    const bin = makeBinDir(["ocr"]);
    const other = makeBinDir(["ocr"]);
    const memo = {};

    expect(ocrCommand(() => null, memo, { PATH: pathEntry(bin) })).toBe(shq(path.join(bin, "ocr")));
    expect(ocrCommand(() => null, memo, { PATH: pathEntry(other) })).toBe(
      shq(path.join(bin, "ocr")),
    );
  });

  it("生产那一档解析出的命令词可直接执行两种装法之一", () => {
    // 不注入定位口、传全新记忆槽：模块顶部的 OCR 常量已经把默认槽填满了，再调
    // ocrCommand() 只会读缓存、什么都没验。全新槽 + 真实 PATH 才是「默认解析」。
    expect(ocrCommand(undefined, {}, undefined)).toMatch(/^(?:'.*'|ocr)$/u);
  });

  it("win32 恒用不带路径的 ocr：绝对路径带反斜杠与空格在 cmd 里不可靠，随包 launcher 又是 shebang 脚本", () => {
    // 与 resolveOcrAvailability 的 win32 分支同一口径；README 的平台承诺（Windows 跑裸命令）
    // 由此兑现。platform 换成 stub，记忆槽用局部盒。
    const real = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    try {
      const bin = makeBinDir(["ocr"]);
      const memo = {};

      expect(ocrCommand(() => null, memo, { PATH: pathEntry(bin) })).toBe("ocr");
      expect(ocrCommand(() => null, {})).toBe("ocr");
    } finally {
      if (real === undefined) {
        Reflect.deleteProperty(process, "platform");
      } else {
        restorePlatform();
      }
    }
  });

  it("定位口三档：入口在盘上给出绝对路径，不在盘上或解析抛错都给 null", () => {
    // 默认那一档（createRequire）在此不可测——它取决于这台机器装没装那枚依赖；注入解析口
    // 才能把三条分支都摆出来。「依赖装了一半」（package.json 在、bin 入口不在）正是
    // 当初 optionalDependencies 平台上二进制装不上时的那个形态。
    const pkgDir = mkdtempSync(path.join(tmpdir(), "ocr-pkg-"));
    tempDirs.push(pkgDir);
    writeFileSync(path.join(pkgDir, "package.json"), "{}");
    const binDir = path.join(pkgDir, "bin");
    mkdirSync(binDir);
    const launcher = path.join(binDir, "ocr.js");
    writeFileSync(launcher, "#!/usr/bin/env node\n");
    const resolveEntry = (): string => path.join(pkgDir, "package.json");

    expect(locateLauncher(resolveEntry)).toBe(launcher);

    fsStub.exists = false;
    try {
      expect(locateLauncher(resolveEntry)).toBeNull();
    } finally {
      fsStub.exists = true;
    }

    expect(
      locateLauncher(() => {
        throw new Error("cannot find module");
      }),
    ).toBeNull();
  });

  it("生产那一档：本包不再随包分发 CLI，默认定位口恒给 null", () => {
    // 和 test/publish-manifest.test.ts 里那条「没有 optionalDependencies」的门禁说的是同一件事，
    // 从代码侧再钉一次：这里若哪天不再是 null，就说明随包那份又回来了、PATH 上的用户自装
    // 那份又要被它遮蔽。
    expect(locateLauncher()).toBeNull();
  });
});

describe("wrapWithHostReaper", () => {
  // POSIX 分支的判断：先钉住平台再判（做法同 dsh-danger-guard 的平台测试替身）——Windows CI 上
  // 这些用例会跑进 win32 轨道、以假理由红；win32 轨道由各 win32 桩用例自证。
  beforeEach(() => {
    pinPlatform("linux");
  });

  afterEach(() => {
    restorePlatform();
  });

  it("外层 bash -c，内部命令完整保留且 ppid 监视带可用性探测", () => {
    const wrapped = wrapWithHostReaper(REVIEW_CMD, zh);

    expect(wrapped.startsWith("bash -c '")).toBe(true);

    const inner = unwrapReaper(wrapped);

    expect(inner).toContain(REVIEW_CMD);
    expect(inner).toContain(`{ ${REVIEW_CMD} ; } & ocr=$!`);
    expect(inner).toContain(
      `p0=$(ps -o ppid= -p $$ 2>/dev/null | tr -d ' '); [ -n "$p0" ] && HAVEPS=1 || HAVEPS=0`,
    );
    expect(inner).toContain("trap 'reap; exit 143' TERM INT");
    expect(inner).toContain('killmPid "$ocr"');
    expect(inner).toContain("isl && kill -KILL -- -$$");
    expect(inner).toContain('wait "$ocr"; exit $?');
  });

  it("ps 不可用时监视的条件短路：不再每轮 fork ps，而且 ppid 的比对有显式的旁路", () => {
    // 这条回归断言固定两件事：HAVEPS=0 那条分支真的存在（否则一个永远成立的条件会冒充看护在位），
    // 以及 ps 在该分支下不被调用（否则围栏里每 2 秒刷一次 EPERM）。
    const inner = unwrapReaper(wrapWithHostReaper(REVIEW_CMD, zh));

    expect(inner).toContain(`[ "$HAVEPS" = 0 ] ||`);
    expect(inner).toContain(`isl() { [ "$HAVEPS" = 1 ] &&`);
    expect(inner).toContain(
      `while kill -0 "$ocr" 2>/dev/null && { [ "$HAVEPS" = 0 ] || [ "$(ps -o ppid= -p $$ 2>/dev/null | tr -d ' ')" = "$p0" ]; }; do sleep 2; done`,
    );
    // 探测只发生一次（起始行），另一处是监视循环里的短路求值点——两处，别更多。
    expect(inner.match(/ps -o ppid=/gu)).toHaveLength(2);
  });

  it("进程平台为 win32 时不套守护：POSIX 工具链缺席就放行裸命令（否则 execNotFound）", () => {
    // 守护整条链是 bash + ps/pgrep/kill 的进程组语义，Windows 上一样都不成立。
    // 这里把 process.platform 钉成 win32，断言返回的就是原命令、没有任何包装。
    const real = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    try {
      const command = REVIEW_CMD;

      expect(wrapWithHostReaper(command, zh)).toBe(command);
      expect(wrapWithHostReaper(command, zh)).not.toContain("bash -c");
    } finally {
      if (real === undefined) {
        Reflect.deleteProperty(process, "platform");
      } else {
        restorePlatform();
      }
    }
  });

  it("ps 与 pgrep 都探测；任一不可用就整条不挂守护（残缺 reap 只会杀中间 bash 壳）", () => {
    const inner = unwrapReaper(wrapWithHostReaper(REVIEW_CMD, zh));

    // ps 的探测：永远成立的 ppid 比对会把「硬退出的看护没生效」伪装成在位
    expect(inner).toContain("HAVEPS");
    // pgrep 探测：它只出现在后代快照 desc() 里，漏探时 cs 恒空 ⇒ 真 ocr 进程全部泄漏。
    // 退出码 1 是「没有匹配」（PID 1 在单进程命名空间里没有子进程），不是不可用。
    expect(inner).toContain("HAVEPG");
    expect(inner).toContain("pgrep -P 1");
    expect(inner).toContain("[ $? -lt 2 ]");
    // 降级分支在两个探针之后、启动子进程之前，不可用时直接原样跑并退出
    expect(inner).toContain("exit $?");
    expect(inner.indexOf("HAVEPG")).toBeLessThan(inner.indexOf("ocr=$!"));
  });

  it("降级说明走 messages 注入：换语言只换文案，两个探针不变", () => {
    const zhInner = unwrapReaper(wrapWithHostReaper(REVIEW_CMD, zh));
    const enInner = unwrapReaper(wrapWithHostReaper(REVIEW_CMD, MESSAGES.en));

    expect(zhInner).not.toBe(enInner);
    expect(zhInner).toContain("宿主回收守护已降级");
    expect(enInner).toContain("host reaper degraded");

    for (const probe of ["HAVEPS", "HAVEPG", "pgrep -P 1"]) {
      expect(zhInner).toContain(probe);
      expect(enInner).toContain(probe);
    }
  });

  it("原命令含单引号时二次转义，可精确还原（注入防护）", () => {
    const cmd = "ocr review --exclude 'a; rm -rf /' --background 'it''s ok'";
    const wrapped = wrapWithHostReaper(cmd, zh);
    const inner = unwrapReaper(wrapped);

    expect(inner).toContain("{ ocr review --exclude 'a; rm -rf /' --background 'it''s ok' ; }");
  });
});

/** 透传断言的固定 session_id 与它拼出来的旗标（三处断言共用，避免重复字面量）。 */
const RESUME_ID = "abc";
const RESUME_FLAG = `--resume '${RESUME_ID}'`;

describe("buildReviewCommand", () => {
  it("workspace 默认形态：--audience agent --format json --output", () => {
    const { command, workdir } = reviewCmd({ repo: "/r" }, "/tmp/out.json");

    expect(workdir).toBe("/r");
    expect(command).toContain(`${OCR} review --audience agent --format json`);
    expect(command).toContain("--output '/tmp/out.json'");
    expect(command).toContain("--effort medium");
  });

  it("commit 模式携带 -c 且与 from/to 互斥", () => {
    const { command } = reviewCmd({ repo: "/r", scope: "commit", commit: "abc123" }, "/o");

    expect(command).toContain("--commit 'abc123'");
    expect(() =>
      reviewCmd({ repo: "/r", scope: "commit", commit: "a", from: "main", to: "f" }, "/o"),
    ).toThrow(/互斥/u);
    expect(() => reviewCmd({ repo: "/r", scope: "commit" }, "/o")).toThrow(/需要 commit/u);
  });

  it("branch 模式 require from；to 可省略（OCR 对只给 from 的默认以 HEAD 收尾）", () => {
    const { command } = reviewCmd(
      { repo: "/r", scope: "branch", from: "main", to: "feature", effort: "high" },
      "/o",
    );

    expect(command).toContain("--from 'main' --to 'feature'");
    expect(command).toContain("--effort high");

    // from 单给：透传 --from，不自己补 --to——基准点的默认语义归 CLI
    //（shared_flags.go 的 normalizeDiffTarget），插件写死会在上游改默认时各说一套。
    const fromOnly = reviewCmd({ repo: "/r", scope: "branch", from: "main" }, "/o");

    expect(fromOnly.command).toContain("--from 'main'");
    expect(fromOnly.command).not.toContain("--to");
    // to 单给仍非法：上游 validateDiffMode 的「--from is required when --to is specified」。
    expect(() => reviewCmd({ repo: "/r", scope: "branch", to: "feature" }, "/o")).toThrow(
      /必须提供 from/u,
    );
  });

  it("exclude/background 经 shq 转义且多值合并为逗号（String 型 flag，实测多实例不生效）", () => {
    const { command } = reviewCmd(
      { repo: "/r", exclude: ["a; rm -rf /", "b/c"], background: "需求：$API 与 `x`" },
      "/o",
    );

    expect(command).toContain("--exclude 'a; rm -rf /,b/c'");
    expect(command).not.toContain("--exclude 'a; rm -rf /' --exclude");
    expect(command).toContain("--background '需求：$API 与 `x`'");
  });

  it("windows 上 exclude 反斜杠提前拒绝，POSIX 原样透传", () => {
    pinPlatform("win32");
    try {
      expect(() => reviewCmd({ repo: "/r", exclude: [String.raw`src\gen\*`] }, "/o")).toThrow(
        /反斜杠|路径分隔符/u,
      );
      expect(reviewCmd({ repo: "/r", exclude: ["src/gen/*"] }, "/o").command).toContain(
        "--exclude 'src/gen/*'",
      );
    } finally {
      restorePlatform();
    }
    pinPlatform("linux");
    try {
      expect(reviewCmd({ repo: "/r", exclude: [String.raw`src\gen\*`] }, "/o").command).toContain(
        String.raw`--exclude 'src\gen\*'`,
      );
    } finally {
      restorePlatform();
    }
  });

  it("maxTokensBudget 透传 --max-tokens-budget", () => {
    const { command } = reviewCmd({ repo: "/r", maxTokensBudget: 200_000 }, "/o");

    expect(command).toContain("--max-tokens-budget 200000");
  });

  it("analysis 支持 workspace/commit/branch，且带自己的预算旗标", () => {
    const workspace = reviewCmd({ repo: "/r", analysis: true }, "/o").command;

    expect(workspace).toContain(ANALYSIS_FLAG);
    expect(workspace).not.toContain("--commit");
    expect(workspace).not.toContain("--from");

    const commit = reviewCmd(
      { repo: "/r", scope: "commit", commit: "abc", analysis: true },
      "/o",
    ).command;

    expect(commit).toContain("--commit 'abc'");
    expect(commit).toContain(ANALYSIS_FLAG);
    expect(commit).not.toContain("--analysis-max-tokens-budget");

    const branch = reviewCmd(
      { repo: "/r", from: "main", to: "feature", analysis: true, analysisMaxTokensBudget: 0 },
      "/o",
    ).command;

    expect(branch).toContain("--from 'main' --to 'feature'");
    expect(branch).toContain("--analysis --analysis-max-tokens-budget 0");

    const budget = reviewCmd(
      { repo: "/r", commit: "abc", analysis: true, analysisMaxTokensBudget: 300_000 },
      "/o",
    ).command;

    expect(budget).toContain("--analysis --analysis-max-tokens-budget 300000");
  });

  it("analysis 的组合闸：preview、resume、单独给预算都当场拒绝", () => {
    expect(() => reviewCmd({ repo: "/r", analysis: true, preview: true }, "/o")).toThrow(
      /--analysis 不能与 preview 或 resume/u,
    );
    expect(() =>
      reviewCmd({ repo: "/r", commit: "abc", analysis: true, preview: true }, "/o"),
    ).toThrow(/--analysis 不能与 preview 或 resume/u);
    expect(() =>
      reviewCmd({ repo: "/r", commit: "abc", analysis: true, resume: RESUME_ID }, "/o"),
    ).toThrow(/--analysis 不能与 preview 或 resume/u);
    expect(() => reviewCmd({ repo: "/r", analysisMaxTokensBudget: 1000 }, "/o")).toThrow(
      /analysisMaxTokensBudget 必须与 analysis=true/u,
    );
    expect(() =>
      reviewCmd({ repo: "/r", commit: "abc", analysis: true, analysisMaxTokensBudget: -1 }, "/o"),
    ).toThrow(/--analysis-max-tokens-budget/u);
    // 显式 false 与缺省一样不带旗标（布尔闸只认 true）。
    expect(reviewCmd({ repo: "/r", commit: "abc", analysis: false }, "/o").command).not.toContain(
      ANALYSIS_FLAG,
    );
  });

  it("数值 flag 忠实透传、无钳制（0 语义：timeout 不限时 / 其余模板默认或不限）", () => {
    const { command } = reviewCmd(
      {
        repo: "/r",
        timeoutMinutes: 0,
        maxTools: 0,
        maxTokens: 3_000_000,
        maxTokensBudget: 0,
        concurrency: 100,
      },
      "/o",
    );

    expect(command).toContain("--timeout 0");
    expect(command).toContain("--max-tools 0");
    expect(command).toContain("--max-tokens 3000000");
    expect(command).toContain("--max-tokens-budget 0");
    expect(command).toContain("--concurrency 100");
  });

  it("数值 flag 缺省省略（跟随 OCR flag 默认）；非法值当场拒绝", () => {
    const base = reviewCmd({ repo: "/r" }, "/o");

    expect(base.command).not.toContain("--timeout");
    expect(base.command).not.toContain("--max-tools");
    expect(base.command).not.toContain("--max-tokens");
    expect(base.command).not.toContain("--concurrency");
    expect(() => reviewCmd({ repo: "/r", maxTokens: -1 }, "/o")).toThrow(/--max-tokens/u);
    expect(() => reviewCmd({ repo: "/r", concurrency: 0 }, "/o")).toThrow(/--concurrency/u);
  });

  it("max-tools 只做整数与下限校验：1–49 原样传给 OCR，由上游抬到 50 并告警", () => {
    const low = reviewCmd({ repo: "/r", maxTools: 49 }, "/o").command;
    const boundary = reviewCmd({ repo: "/r", maxTools: 50 }, "/o").command;

    expect(low).toContain("--max-tools 49");
    expect(low).not.toContain("--max-tools 50");
    expect(boundary).toContain("--max-tools 50");
    expect(() => reviewCmd({ repo: "/r", maxTools: -1 }, "/o")).toThrow(/--max-tools/u);
  });

  it("plan 仅在严格 true 时透传；缺省、false 和其他真值都不传", () => {
    expect(reviewCmd({ repo: "/r", plan: true }, "/o").command).toContain("--plan");
    expect(reviewCmd({ repo: "/r", plan: false }, "/o").command).not.toContain("--plan");
    expect(() => reviewCmd({ repo: "/r", plan: "yes" }, "/o")).toThrow(/必须是布尔值/u);
    expect(reviewCmd({ repo: "/r" }, "/o").command).not.toContain("--plan");
  });

  it("outputPath 缺省（后台模式）省略 --output：结果以 OCR 会话记录为准", () => {
    const review = reviewCmd({ repo: "/r" }, undefined).command;
    const scan = scanCmd({ repo: "/r", path: ["a.mjs"] }, undefined).command;

    expect(review).not.toContain("--output");
    expect(scan).not.toContain("--output");
  });

  it("workspace 也透传 --resume（1.13.10 起支持工作区恢复，是否接受由 OCR 按 identity 判）", () => {
    // 旧契约（≤1.13.9）在 review_cmd.go 前置拒绝 workspace resume，本包曾据此提前抛错。
    // 1.13.10 删掉那条拒绝后，提前拦反而会拦住一个本来能恢复的会话：identity 不匹配时
    // OCR 自己会回 `resume rejected: …`，由 host.ts 翻成中文——那是唯一该拒的地方。
    const workspace = reviewCmd({ repo: "/r", resume: RESUME_ID }, "/o");

    expect(workspace.command).toContain(RESUME_FLAG);
    // workspace 档不带区间旗标：恢复的对象就是当前工作区。
    expect(workspace.command).not.toContain("--from");

    // commit/branch 模式下 resume 合法，原样透传。
    const commit = reviewCmd(
      { repo: "/r", scope: "commit", commit: "abc", resume: RESUME_ID },
      "/o",
    );

    expect(commit.command).toContain(RESUME_FLAG);

    const branch = reviewCmd({ repo: "/r", from: "main", to: "f", resume: RESUME_ID }, "/o");

    expect(branch.command).toContain(RESUME_FLAG);
  });
});

describe("buildScanCommand", () => {
  it("path 多值合并为单个逗号分隔 --path（String 型 flag，实测多实例不生效）", () => {
    const { command } = scanCmd(
      { repo: "/r", path: ["internal/a", "internal/b.go"], batch: "by-directory" },
      "/o",
    );

    expect(command).toContain("--path 'internal/a,internal/b.go'");
    expect(command).not.toContain("--path 'internal/a' --path");
    expect(command).toContain("--batch 'by-directory'");
  });

  it("scan 同样透传 timeout/max-tools/max-tokens/max-tokens-budget（shared_flags.go 的 registerScanFlags 原生支持）", () => {
    const { command } = scanCmd(
      {
        repo: "/r",
        path: ["scripts/a.mjs"],
        timeoutMinutes: 0,
        maxTools: 0,
        maxTokens: 0,
        maxTokensBudget: 0,
      },
      "/o",
    );

    expect(command).toContain("--timeout 0");
    expect(command).toContain("--max-tools 0");
    expect(command).toContain("--max-tokens 0");
    expect(command).toContain("--max-tokens-budget 0");
  });

  it("provider/model 透传 --provider/--model（shared_flags.go 的 registerScanFlags，与 review 对齐）", () => {
    const { command } = scanCmd({ repo: "/r", provider: "p1", model: "m1" }, "/o");

    expect(command).toContain("--provider 'p1'");
    expect(command).toContain("--model 'm1'");
    // 缺省省略，跟随 OCR 全局配置。
    expect(scanCmd({ repo: "/r" }, "/o").command).not.toContain(PROVIDER_FLAG);
  });
});

describe("buildSessionCommand", () => {
  it("list 缺省：--json --repo --limit 钳制", () => {
    const { command } = sessionCmd({ repo: "/r" });

    expect(command).toContain(`${OCR} session list --json`);
    expect(command).toContain("--repo '/r' --limit 10");
  });

  it("id 存在 → show；action=comments → comments", () => {
    expect(sessionCmd({ repo: "/r", id: "abc" }).command).toContain(
      `${OCR} session show --json --repo '/r' -- 'abc'`,
    );
    // `--` 不是可省的装饰：cobra 在位置参数之前就解析 flag，以 `-` 开头的 id 会被当成
    // flag 消化掉（实测 `ocr session show --json --repo /tmp -abc` 报
    // "unknown shorthand flag: 'a'"）。这条断言钉的是命令骨架，`shq()` 管不到这一层。
    expect(sessionCmd({ repo: "/r", id: "abc" }).command).toMatch(
      / session (?:show|comments) .* -- /u,
    );
    expect(sessionCmd({ repo: "/r", action: "comments", id: "abc" }).command).toContain(
      `${OCR} session comments --json --repo '/r' -- 'abc'`,
    );
  });

  it("limit 显式给出必须是 1-100 整数：0/101/浮点/布尔/非数字串抛错（0 不再静默钳成 1）", () => {
    expect(sessionCmd({ repo: "/r", limit: 50 }).command).toContain("--limit 50");
    // 数字字符串和 pushIntFlag 一样：接受。
    expect(sessionCmd({ repo: "/r", limit: "25" }).command).toContain("--limit 25");

    for (const bad of [0, 101, 1.5, true, "abc"]) {
      expect(() => sessionCmd({ repo: "/r", limit: bad })).toThrow(/1-100/u);
    }
  });

  it("session rm 必须显式 yes=true，且只接受 id 与 repo 等删除所需参数", () => {
    expect(sessionCmd({ repo: "/r", action: "rm", id: "s1", yes: true }).command).toBe(
      `${OCR} session rm --repo '/r' --yes -- 's1'`,
    );

    expect(() => sessionCmd({ repo: "/r", action: "rm", id: "s1" })).toThrow(
      /yes=true 才追加 --yes/u,
    );
    expect(() => sessionCmd({ repo: "/r", action: "rm", id: "s1", yes: "true" })).toThrow(
      /yes=true 才追加 --yes/u,
    );
    expect(() => sessionCmd({ repo: "/r", action: "rm", yes: true })).toThrow(/会话 id/u);
    expect(() =>
      sessionCmd({
        repo: "/r",
        action: "rm",
        id: "s1",
        yes: true,
        output: "/tmp/x",
      }),
    ).toThrow(/output 等参数/u);
    expect(() =>
      sessionCmd({
        repo: "/r",
        action: "comments",
        id: "s1",
        yes: true,
      }),
    ).toThrow(/yes 只能用于 action=rm/u);
  });

  it("category 是逗号集合：保留任意分类文本、数组内嵌逗号和标点，只限制条数与 NUL", () => {
    expect(categoryList("bug,security,{a,b}", "category", 50, zh)).toStrictEqual([
      "bug",
      "security",
      "{a",
      "b}",
    ]);
    expect(categoryList(["bug, security", "性能/回归", "a:b;c"], "category", 50, zh)).toStrictEqual(
      ["bug, security", "性能/回归", "a:b;c"],
    );

    const many = Array.from({ length: 51 }, (_item, index) => `cat-${index}`);

    expect(() => categoryList(many, "category", 50, zh)).toThrow(/50 条上限/u);
    expect(() => categoryList("a\u0000b", "category", 50, zh)).toThrow(/NUL/u);
    expect(() => categoryList([1], "category", 50, zh)).toThrow(/category/u);
    expect(() => categoryList({ name: "bug" }, "category", 50, zh)).toThrow(/category/u);
  });

  it("action=list 与 id 同给 ⇒ 抛错（不再静默改写成 show）", () => {
    expect(() => sessionCmd({ repo: "/r", action: "list", id: "abc" })).toThrow(
      /action=list 不接受 id/u,
    );
  });

  it("limit 只随 list 出现；带 id 的 show/comments 拒绝而不是静默忽略", () => {
    // 缺 id 的 comments/show 回退成 list，limit 在那一支仍有效。
    expect(sessionCmd({ repo: "/r", action: "comments", limit: 3 }).command).toContain("--limit 3");
    expect(sessionCmd({ repo: "/r", action: "show", limit: 3 }).command).toContain("--limit 3");
    expect(() => sessionCmd({ repo: "/r", id: "abc", limit: 3 })).toThrow(/limit 只适用于/u);
    expect(() => sessionCmd({ repo: "/r", action: "comments", id: "abc", limit: 3 })).toThrow(
      /limit 只适用于/u,
    );
  });

  it("branch 透传 --branch（list）；带 id 的 show/comments、compare、export 拒绝", () => {
    // OCR 1.13.11 起 session list 注册 --branch（session_cmd.go）：精确匹配、先过滤后 limit。
    expect(sessionCmd({ repo: "/r", branch: "feature/x" }).command).toContain(
      "--branch 'feature/x'",
    );
    // comments/show 缺 id 回退成 list：branch 在回退后依然生效（同一支 list 逻辑）。
    expect(sessionCmd({ repo: "/r", action: "comments", branch: "b" }).command).toContain(
      "--branch 'b'",
    );
    expect(() => sessionCmd({ repo: "/r", id: "abc", branch: "b" })).toThrow(/branch 只适用于/u);
    expect(() => sessionCmd({ repo: "/r", action: "comments", id: "abc", branch: "b" })).toThrow(
      /branch 只适用于/u,
    );
    expect(() =>
      sessionCmd({ repo: "/r", action: "compare", before: "a", after: "b", branch: "b" }),
    ).toThrow(/不接受.*branch/u);
    expect(() => sessionCmd({ repo: "/r", action: "export", branch: "b" })).toThrow(
      /不接受.*branch/u,
    );
  });
});

describe("withHomeEnv / buildLlmTestCommand", () => {
  // POSIX 分支的判断：先钉住平台再判（做法同 dsh-danger-guard 的平台测试替身）——Windows CI 上
  // 这些用例会跑进 win32 轨道、以假理由红；win32 轨道由各 win32 桩用例自证。
  beforeEach(() => {
    pinPlatform("linux");
  });

  afterEach(() => {
    restorePlatform();
  });

  it("home 未设原样返回；设置时加 HOME= 赋值前缀且路径经 shq", () => {
    expect(withHomeEnv(`${OCR} review`, undefined)).toBe(`${OCR} review`);
    expect(withHomeEnv(`${OCR} review`, "/data/ocr")).toBe(`HOME='/data/ocr' ${OCR} review`);
    // 路径里的空格/元字符必须过 shq，否则赋值前缀就成了注入位。
    expect(withHomeEnv(`${OCR} review`, "/da ta; x")).toBe(`HOME='/da ta; x' ${OCR} review`);
  });

  it("llm test 与七个工具同一命令词解析源（随包装法下 PATH 上解析不到 ocr）", () => {
    // OCR 常量就是 ocrCommand() 的记忆值：两条必须同源，否则 autoVerify/测试连接
    // 在「只随包装了 npm 包」的机器上永远 exit 127。
    expect(buildLlmTestCommand()).toBe(`${OCR} llm test --color never`);
  });
});

describe("version 探测：命令词与版本解析", () => {
  it("与七个工具同一解析源，且不套宿主回收守护（秒级本地打印）", () => {
    expect(buildVersionCommand()).toBe(`${OCR} version`);
  });

  it("两种真实自述形态都读得出来：随包构建带 v，包管理器装到 PATH 上那份不带", () => {
    // 随包的 Go 构建把 git tag 整个塞进 Version，还夹一段 commit（这句是本机实跑取回的原文）。
    expect(
      parseOcrVersion("open-code-review v1.12.13 (fabbdb29) darwin/arm64\nbuilt at: x\n"),
    ).toBe("1.12.13");
    expect(parseOcrVersion("open-code-review v1.12.13 darwin/arm64\n")).toBe("1.12.13");
    expect(parseOcrVersion("open-code-review 1.12.13 darwin/arm64")).toBe("1.12.13");
    expect(parseOcrVersion("open-code-review v1.13.0-rc.1+build.7 linux/amd64")).toBe(
      "1.13.0-rc.1+build.7",
    );
    expect(parseOcrVersion("open-code-review v1.14 darwin/arm64")).toBe("1.14");
    expect(
      parseOcrVersion(
        [
          "open-code-review 1.15.7 (6b811e1e) darwin/arm64",
          "built at: 2026-12-27T00:00:00Z",
          "github: https://example.invalid/open-code-review",
        ].join("\n"),
      ),
    ).toBe("1.15.7");
  });

  it("读不出即 null，不猜：dev、空串、以及只有升级提示的那句", () => {
    // 未发布构建的 Version 就是 "dev"。
    expect(parseOcrVersion("open-code-review dev linux/amd64")).toBeNull();
    expect(parseOcrVersion("")).toBeNull();
    // launcher 的升级提示里也带一个版本号，但那是**可用的新版本**、不是本机装的这份；
    // 判断锚在产品名上，所以这里必须是 null，不能把建议读成现状。
    expect(
      parseOcrVersion(
        "[ocr] A new version (v1.14.0) is available. Run to update:\n" +
          "  npm i -g @alibaba-group/open-code-review@1.14.0\n",
      ),
    ).toBeNull();
  });
});

describe("delegate 命令", () => {
  it("preview：不拼 --provider/--model（delegate 原生 flag 没有它们）", () => {
    // 直连调用方仍可能塞进这两个键；拼出来就是 cobra 的 unknown flag。
    const args = {
      repo: "/r",
      background: "ctx",
      provider: "p",
      model: "m",
    } as DelegatePreviewArgs;
    const { command } = previewCmd(args);

    expect(command).toContain("--background 'ctx'");
    expect(command).not.toContain(PROVIDER_FLAG);
    expect(command).not.toContain(MODEL_FLAG);
  });

  it("preview：workspace 缺省、branch 带 merge-base 对", () => {
    const { command } = previewCmd({
      repo: "/r",
      scope: "branch",
      from: "main",
      to: "f",
    });

    expect(command).toContain(`${OCR} delegate preview --format json`);
    expect(command).toContain("--from 'main' --to 'f'");
  });

  it("rule：位置参数逐条转义、-- 分隔防 dash 开头", () => {
    const { command } = ruleCmd({ repo: "/r", paths: ["-weird.ts", "src/a.ts"] });

    expect(command).toContain(`${OCR} delegate rule --format json -- '-weird.ts' 'src/a.ts'`);
    expect(() => ruleCmd({ repo: "/r", paths: [] })).toThrow(/至少传一个/u);

    // 位置参数逐个进 argv，上限与 scan 的 --path（逗号串）分开一枚常量；超限整条拒绝。
    const tooMany = Array.from({ length: 201 }, (_unused, index) => `src/f${index}.ts`);

    expect(() => ruleCmd({ repo: "/r", paths: tooMany })).toThrow(/超过 200 条上限/u);
  });
});

/* ── 注入防线（回归钉）─────────────────────────────────────────────────────
 * 这些用例逐字锁死「值只能以整段 shq 引号形态进入命令」这一条不变式：
 * 未来任何一次改成裸拼接 / 改成转义 format 的编辑都会让它们变红。 */

/** 从开引号下标起找该 shq 段的闭引号下标（-1 = 未闭合）。
 *  shq 的 `'…'\''…'` 形态里 '\'' 只是续段，闭引号必须继续向后找。 */
function scanQuoted(command: string, openAt: number): number {
  let cursor = openAt;
  for (;;) {
    const close = command.indexOf("'", cursor + 1);
    if (close === -1) {
      return -1;
    }
    const escaped =
      command.charAt(close + 1) === "\\" &&
      command.charAt(close + 2) === "'" &&
      command.charAt(close + 3) === "'";
    if (escaped) {
      cursor = close + 3;
    } else {
      return close;
    }
  }
}

/** 剥掉所有 shq 单引号段后的「命令骨架」。
 *  逐段吃掉后骨架里不残留任何引号/反斜杠痕迹，因此骨架应当只剩固定字面量。 */
function skeleton(command: string): string {
  let out = "";
  let index = 0;
  while (index < command.length) {
    if (command.charAt(index) === "'") {
      const closed = scanQuoted(command, index);
      if (closed === -1) {
        return `${out}⟦UNCLOSED⟧`;
      }
      out += "⟦Q⟧";
      index = closed + 1;
    } else {
      out += command.charAt(index);
      index += 1;
    }
  }
  return out;
}

/** 用户可控值注入 shell 元字符的候选（PoC 原型见 review finding 1）。 */
const PAYLOADS = [
  "json; touch /tmp/PWNED; echo",
  "a$(id)",
  "a`id`b",
  "a|b&&c",
  "a>b<c",
  "a'b\"c",
  "a\nb",
  "--output /etc/passwd",
] as const;

/** 除 ⟦Q⟧ 占位与固定字面量外，骨架里不允许出现任何 shell 元字符。 */
const METACHARS = /[;&|`$<>*\n\\"'{}[\]()!#~%]/u;

describe("防注入：所有插值的槽位都必须经 shq 或白名单", () => {
  // POSIX 分支的判断：先钉住平台再判（做法同 dsh-danger-guard 的平台测试替身）——Windows CI 上
  // 这些用例会跑进 win32 轨道、以假理由红；win32 轨道由各 win32 桩用例自证。
  beforeEach(() => {
    pinPlatform("linux");
  });

  afterEach(() => {
    restorePlatform();
  });

  it("format 的白名单：非枚举值（含注入的 PoC）退回 json，绝不进命令串", () => {
    expect(resolveOutputFormat("json")).toBe("json");
    expect(resolveOutputFormat("text")).toBe("text");
    expect(resolveOutputFormat("sarif")).toBe("sarif");

    for (const payload of PAYLOADS) {
      expect(resolveOutputFormat(payload)).toBe("json");

      const review = reviewCmd({ repo: "/r", format: payload }, "/o").command;
      const scan = scanCmd({ repo: "/r", format: payload }, "/o").command;

      expect(review).toContain(FORMAT_JSON_FLAG);
      expect(scan).toContain(FORMAT_JSON_FLAG);
      expect(review).not.toContain("touch");
      expect(skeleton(review)).not.toMatch(METACHARS);
      expect(skeleton(scan)).not.toMatch(METACHARS);
    }

    // 非字符串同样进不了命令串
    expect(resolveOutputFormat({ toString: () => "text" })).toBe("json");
    expect(resolveOutputFormat(42)).toBe("json");
  });

  it("白名单放行的 text 和 sarif 在执行那一层被拒：本包只解析 JSON，交下去只会把自身契约没做到的事说成 OCR 的错", () => {
    // 三层的分工不同是刻意的：resolveOutputFormat 管**注入**（只放行枚举值，挡住字符串拼接），
    // 而 buildReviewCommand 和 buildScanCommand 管**下游能做什么**（解析层只解析 JSON）。白名单里
    // 留着 text/sarif 是为了让"传了非法值"与"传了本包不支持的合法值"给出不同的错，
    // 这一条钉的正是后面那句。
    for (const format of ["text", "sarif"] as const) {
      expect(() => reviewCmd({ repo: "/r", format }, "/o")).toThrow(/只支持 --format json/u);
      expect(() => scanCmd({ repo: "/r", format }, "/o")).toThrow(/只支持 --format json/u);
    }

    // 反向：json 与缺省都必须照常出命令，别把正常档一起拦掉。
    expect(reviewCmd({ repo: "/r", format: "json" }, "/o").command).toContain(FORMAT_JSON_FLAG);
    expect(reviewCmd({ repo: "/r" }, "/o").command).toContain(FORMAT_JSON_FLAG);
  });

  it("review：每个可控槽位喂注入载荷，命令骨架仍全是固定字面量", () => {
    for (const payload of PAYLOADS) {
      const { command } = reviewCmd(
        {
          repo: "/r",
          scope: "commit",
          commit: payload,
          background: payload,
          exclude: [payload],
          provider: payload,
          model: payload,
          resume: payload,
          effort: payload,
          format: payload,
        },
        "/tmp/out file.json",
      );
      const stripped = skeleton(command);

      expect(stripped).not.toMatch(METACHARS);
      // 载荷必须整段落在引号里：⟦Q⟧ 个数 = 可控槽位数（commit/background/
      // exclude/provider/model/resume/output）+ 命令词本身。命令词只在解析到绝对路径时
      // 是 shq 转义的（未安装 ocr 的机器上是刻意保留的光一个名字 `ocr`），所以按当场实测加。
      expect(stripped.split("⟦Q⟧").length - 1).toBe(REVIEW_SLOTS + OCR_QUOTED);
    }
  });

  it("scan：path/exclude/batch/background 槽位同样闭合", () => {
    for (const payload of PAYLOADS) {
      const { command } = scanCmd(
        {
          repo: "/r",
          path: [payload],
          exclude: payload,
          batch: payload,
          background: payload,
          format: payload,
        },
        "/o",
      );
      const stripped = skeleton(command);

      expect(stripped).not.toMatch(METACHARS);
      expect(stripped.split("⟦Q⟧").length - 1).toBe(SCAN_SLOTS + OCR_QUOTED);
    }
  });

  it("delegate preview/rule 与 session：可控槽位同样闭合", () => {
    for (const payload of PAYLOADS) {
      const preview = previewCmd({
        repo: "/r",
        scope: "branch",
        from: payload,
        to: payload,
        background: payload,
        exclude: [payload],
      }).command;

      expect(skeleton(preview)).not.toMatch(METACHARS);

      const rule = ruleCmd({ repo: "/r", paths: [payload, "b.ts"] }).command;

      expect(skeleton(rule)).not.toMatch(METACHARS);

      const session = sessionCmd({ repo: "/r", id: payload, action: "show" }).command;

      expect(skeleton(session)).not.toMatch(METACHARS);
    }
  });

  it("数值 flag：任何形态的注入都到不了命令串（要么纯数字、要么抛错）", () => {
    const values: unknown[] = ["5", 5, true, [6], "1; touch /tmp/PWNED", {}, "1e+21", Number.NaN];
    const accepted: string[] = [];
    let rejected = 0;
    for (const value of values) {
      try {
        accepted.push(reviewCmd({ repo: "/r", maxTokens: value }, "/o").command);
      } catch {
        // gates-allow: 非法 flag 的抛错就是本用例的被测证据，捕获后计入 rejected
        rejected += 1;
      }
    }

    expect(rejected).toBeGreaterThan(0);

    for (const command of accepted) {
      expect(/--max-tokens \d+(?:\s|$)/u.test(command)).toBe(true);
      expect(skeleton(command)).not.toMatch(METACHARS);
    }
  });

  it("wrapWithHostReaper 后仍然是「一段 bash -c 参数」：二次转义不破功", () => {
    for (const payload of PAYLOADS) {
      const { command } = reviewCmd({ repo: "/r", commit: payload }, "/o");
      const wrapped = wrapWithHostReaper(command, zh);

      expect(wrapped.startsWith("bash -c '")).toBe(true);
      expect(unwrapReaper(wrapped)).toContain(command);
      // 整段 inner 必须只算「一个」shq 参数：骨架里除 ⟦Q⟧ 外什么都不剩，
      // 说明载荷没有任何机会跑到引号外面（= bash -c 的 argv 只有一个 token）。
      expect(skeleton(wrapped.slice("bash -c ".length))).toBe("⟦Q⟧");
    }
  });
});

describe("错类型参数：静默回落会扩大审查范围，一律抛错", () => {
  it("commit/from/to/scope 非字符串（键存在时）拒绝", () => {
    expect(() => reviewCmd({ repo: "/r", commit: 12_345 }, "/o")).toThrow(/commit 必须是字符串/u);
    expect(() => reviewCmd({ repo: "/r", from: 12_345, to: "x" }, "/o")).toThrow(
      /from 必须是字符串/u,
    );
    expect(() => reviewCmd({ repo: "/r", to: {} }, "/o")).toThrow(/to 必须是字符串/u);
    expect(() => reviewCmd({ repo: "/r", scope: ["commit"] }, "/o")).toThrow(/scope 必须是字符串/u);
    expect(() => reviewCmd({ repo: "/r", provider: 7 }, "/o")).toThrow(/provider 必须是字符串/u);
    // null / undefined 仍按缺省处理（workspace）
    expect(reviewCmd({ repo: "/r", commit: undefined }, "/o").command).toContain("--effort medium");
  });

  it("NUL 字节在字符串参数上早拒（不等 spawn 时报错）", () => {
    expect(() => reviewCmd({ repo: "/r", commit: "a\u0000b" }, "/o")).toThrow(/NUL/u);
  });

  it("commaList 元素类型严格：对象不会变成 [object Object] 混进模式串", () => {
    expect(() => listOf([{ a: 1 }], "exclude", 5)).toThrow(/数组元素必须是字符串/u);
    expect(() => listOf(42, "exclude", 5)).toThrow(/必须是字符串或字符串数组/u);
    expect(() => listOf(["a\u0000b"], "path", 5)).toThrow(/NUL/u);
    expect(listOf("a,b", "path", 5)).toStrictEqual(["a", "b"]);
    // 超过上限就整条拒绝：不构造命令、一条都不审，文案明说「没有开始」。
    expect(() => listOf(["a", "b"], "path", 1)).toThrow(/超过 1 条上限（多出 1 条）/u);
  });

  it("session 的 action 走白名单、id 的类型严格", () => {
    expect(() => sessionCmd({ repo: "/r", action: "rm -rf /" })).toThrow(/action 非法/u);
    expect(() => sessionCmd({ repo: "/r", id: 9 })).toThrow(/id 必须是字符串/u);
    // action=list 与 id 同给不再静默改写成 show（自相矛盾的入参一律抛错）。
    expect(() => sessionCmd({ repo: "/r", action: "list", id: "abc" })).toThrow(
      /action=list 不接受 id/u,
    );
  });
});

describe("session --limit 的数值闸", () => {
  it("越界/错类型抛错而非静默钳制（0=「想看全部」钳成 1 是最坏读法）", () => {
    expect(() => sessionCmd({ repo: "/r", limit: 500 })).toThrow(/1-100/u);
    expect(() => sessionCmd({ repo: "/r", limit: true })).toThrow(/1-100/u);
  });
});

describe("scope 组合：branch 先判，commit 非空不再静默吞掉 branch", () => {
  it("scope=branch + commit ⇒ 明确互斥错误（不再降级成 commit 审查）", () => {
    expect(() =>
      reviewCmd({ repo: "/r", scope: "branch", commit: "c", from: "a", to: "b" }, "/o"),
    ).toThrow(/与 commit 互斥/u);
    expect(() => reviewCmd({ repo: "/r", scope: "nope" }, "/o")).toThrow(/未知 scope/u);
    // 白名单那条必须排在「按 from/to 反推模式」之前：否则 scope=nope 配上一组合法的
    // from/to 会被当成 branch 静默放行，那条 unknownScope 永不可达。
    expect(() => reviewCmd({ repo: "/r", scope: "nope", from: "a", to: "b" }, "/o")).toThrow(
      /未知 scope：nope/u,
    );
  });

  it("显式 scope 与另一种范围参数冲突时明确拒绝（不再被后者静默覆盖）", () => {
    // 缺省 scope 时给 commit 是合法用法，所以只拦「显式声明了 workspace」这一支。
    expect(() => reviewCmd({ repo: "/r", scope: "workspace", commit: "abc" }, "/o")).toThrow(
      /scope=workspace 与 commit 不能同时给/u,
    );
    expect(() => reviewCmd({ repo: "/r", scope: "workspace", from: "a", to: "b" }, "/o")).toThrow(
      /scope=workspace 与 from\/to 不能同时给/u,
    );
    expect(reviewCmd({ repo: "/r", commit: "abc" }, "/o").command).toContain("--commit");
    expect(reviewCmd({ repo: "/r", scope: "workspace" }, "/o").command).not.toContain("--commit");
    expect(() => previewCmd({ repo: "/r", scope: "unknown" })).toThrow(/未知 scope/u);
  });

  it("scope 大小写不敏感；仅给 commit 仍按 commit 模式", () => {
    expect(reviewCmd({ repo: "/r", scope: "COMMIT", commit: "c" }, "/o").command).toContain(
      "--commit 'c'",
    );
    expect(reviewCmd({ repo: "/r", commit: " " }, "/o").command).not.toContain("--commit");
  });
});

describe("session：action 不在白名单时怎么降级", () => {
  it("action=show/comments 缺 id ⇒ 回落 list，绝不构造空 id 的 show", () => {
    expect(sessionCmd({ repo: "/r", action: "show" }).command).toContain(SESSION_LIST_CMD);
    expect(sessionCmd({ repo: "/r", action: "comments" }).command).toContain(SESSION_LIST_CMD);
    expect(sessionCmd({ repo: "/r", action: "" }).command).toContain(SESSION_LIST_CMD);
  });

  it("action 缺省但有 id ⇒ show；limit 只在 list 下出现", () => {
    expect(sessionCmd({ repo: "/r", id: "s1" }).command).toContain(`${OCR} session show`);
    expect(sessionCmd({ repo: "/r", id: "s1" }).command).not.toContain("--limit");
  });
});

/* ── i18n：拒绝理由取自注入的那份文案（换语言不换判定，也不换 argv）───────── */

describe("拒绝理由双语（注入 en 那份）", () => {
  const { en } = MESSAGES;

  it("repo 的四类拒绝在 en 下是英文，且把收到的值原样点名", () => {
    expect(() => rootOf("", en)).toThrow("repo is required and must be the absolute path");
    expect(() => rootOf("a\u0000b", en)).toThrow("repo must not contain NUL bytes");
    expect(() => rootOf("relative/x", en)).toThrow("repo must be an absolute path: relative/x");
    expect(() => rootOfFallback(undefined, undefined, en)).toThrow(
      "repo is required: the current session workspace is unknown",
    );
  });

  it("类型把关 / 数值把关 / scope 与 action 的白名单：整批拒绝的文案都跟着语言切换", () => {
    expect(() => reviewCmd({ repo: "/r", commit: 12_345 }, "/o", en)).toThrow(
      "commit must be a string (got 12345)",
    );
    expect(() => listOf(["a\u0000b"], "path", 5, en)).toThrow("path must not contain NUL bytes");
    expect(() => listOf([{ obj: 1 }], "exclude", 5, en)).toThrow(
      "the items of exclude must be strings",
    );
    expect(() => listOf(42, "exclude", 5, en)).toThrow(
      "exclude must be a string or an array of strings",
    );
    expect(() => reviewCmd({ repo: "/r", maxTokens: -1 }, "/o", en)).toThrow(
      "--max-tokens must be an integer ≥ 0, got -1",
    );
    expect(() => reviewCmd({ repo: "/r", concurrency: 0 }, "/o", en)).toThrow(
      "--concurrency must be an integer ≥ 1, got 0",
    );

    const mixed = { repo: "/r", scope: "branch", commit: "c", from: "a", to: "b" };

    expect(() => reviewCmd(mixed, "/o", en)).toThrow(
      "scope=branch/from/to and commit are mutually exclusive",
    );
    // from 单给如今合法（OCR 把 --to 折成 HEAD）；to 单给仍拒绝，双语断言换到这一侧。
    expect(() => reviewCmd({ repo: "/r", scope: "branch", to: "main" }, "/o", en)).toThrow(
      "branch mode requires from; to is optional (OCR defaults it to HEAD when only from is given); " +
        "to without from is invalid",
    );
    expect(() => reviewCmd({ repo: "/r", scope: "commit" }, "/o", en)).toThrow(
      "scope=commit requires the commit parameter",
    );
    expect(() => reviewCmd({ repo: "/r", scope: "nope" }, "/o", en)).toThrow(
      "unknown scope: nope (workspace/commit/branch)",
    );
    expect(() => previewCmd({ repo: "/r", scope: "unknown" }, en)).toThrow(
      "unknown scope: unknown (workspace/commit/branch)",
    );
    expect(() => ruleCmd({ repo: "/r", paths: [] }, en)).toThrow("paths is required");
    expect(() => sessionCmd({ repo: "/r", action: "rm -rf /" }, en)).toThrow(
      "invalid action: rm -rf / (expected list/show/comments/compare/export/rm)",
    );
    expect(() => sessionCmd({ repo: "/r", id: 9 }, en)).toThrow("id must be a string (got 9)");
  });

  it("合法入参下两语构造出的命令逐字相同（文案进不了 argv）", () => {
    const reviewArgs: ReviewScopeArgs = {
      repo: "/r",
      scope: "branch",
      from: "main",
      to: "feature/x",
      exclude: ["a", "b"],
      background: "上下文",
    };

    expect(reviewCmd(reviewArgs, "/o", en).command).toBe(reviewCmd(reviewArgs, "/o", zh).command);

    const scanArgs: ScanScopeArgs = { repo: "/r", path: ["x.ts"], batch: "by-directory" };

    expect(scanCmd(scanArgs, "/o", en).command).toBe(scanCmd(scanArgs, "/o", zh).command);

    const previewArgs: DelegatePreviewArgs = { repo: "/r", exclude: "a,b" };

    expect(previewCmd(previewArgs, en).command).toBe(previewCmd(previewArgs, zh).command);

    const ruleArgs = { repo: "/r", paths: ["src/a.ts"] };

    expect(ruleCmd(ruleArgs, en).command).toBe(ruleCmd(ruleArgs, zh).command);

    const sessionArgs: SessionArgs = { repo: "/r", action: "comments", id: "s1" };

    expect(sessionCmd(sessionArgs, en).command).toBe(sessionCmd(sessionArgs, zh).command);
  });
});

/* ── 只问文件系统、不 spawn 的可用性判断 ─────────────────────────────────── */

describe("只问文件系统、不 spawn 的判断：装没装、哪一份、谁装的", () => {
  describe("resolveOcrAvailability：来源三档与它的假命中防线", () => {
    // POSIX 分支的判断：先钉住平台再判（做法同 dsh-danger-guard 的平台测试替身）——Windows CI 上
    // 这些用例会跑进 win32 轨道、以假理由红；win32 轨道由各 win32 桩用例自证。
    beforeEach(() => {
      pinPlatform("linux");
    });

    afterEach(() => {
      restorePlatform();
    });

    it("PATH 上有候选 ⇒ path，且随包入口在盘也不抢在它前面", () => {
      // 反序是缺陷形态：随包绝对路径先命中的话，用户升级了自己装在 PATH 上的 CLI，
      // 插件却仍跑随包那份，卡片报的版本与他终端里跑的永远对不上。
      const bin = makeBinDir(["ocr"]);
      const launcher = path.join(makeBinDir(["ocr.js"]), "ocr.js");

      expect(
        resolveOcrAvailability({ PATH: pathEntry(bin) }, () => launcher, "darwin"),
      ).toStrictEqual({
        source: "path",
        path: path.join(bin, "ocr"),
        channel: "unknown",
      });
    });

    it("PATH 上没有候选、随包入口在磁盘上 ⇒ bundled（这一档只剩兜底的意义）", () => {
      const empty = makeEmptyDir();
      const launcher = path.join(makeBinDir(["ocr.js"]), "ocr.js");

      expect(
        resolveOcrAvailability({ PATH: pathEntry(empty) }, () => launcher, "darwin"),
      ).toStrictEqual({
        source: "bundled",
        path: launcher,
        channel: "unknown",
      });
    });

    it("假命中不算数：PATH 里那个 ocr 是目录，或那段目录里根本没有", () => {
      const dirAsBin = makeEmptyDir();
      mkdirSync(path.join(dirAsBin, "ocr"));
      const nothing = makeEmptyDir();

      expect(
        resolveOcrAvailability({ PATH: pathEntry(dirAsBin) }, () => null, "darwin").source,
      ).toBe("none");
      expect(
        resolveOcrAvailability({ PATH: pathEntry(nothing) }, () => null, "darwin").source,
      ).toBe("none");
    });

    it("PATH 的空段不当 cwd：滤掉之后在真实目录里命中", () => {
      // shell 把空段解释成**当前工作目录**，跟着这条语义走就会把被审查仓库里恰好叫
      // ocr 的文件报成「PATH 上有」——而工作目录正是本包每次评审都在用的那个。
      const bin = makeBinDir(["ocr"]);

      expect(
        resolveOcrAvailability({ PATH: `:${pathEntry(bin)}` }, () => null, "linux"),
      ).toStrictEqual({
        source: "path",
        path: path.join(bin, "ocr"),
        channel: "unknown",
      });
      expect(resolveOcrAvailability({ PATH: ":" }, () => null, "linux").source).toBe("none");
    });

    it("按 PATH 顺序找：前一个目录没有就继续往下一个", () => {
      const empty = makeEmptyDir();
      const bin = makeBinDir(["ocr"]);

      expect(
        resolveOcrAvailability(
          { PATH: `${pathEntry(empty)}:${pathEntry(bin)}` },
          () => null,
          "darwin",
        ),
      ).toStrictEqual({
        source: "path",
        path: path.join(bin, "ocr"),
        channel: "unknown",
      });
    });

    it("PATH 与 Path 都缺席 ⇒ 空串回落、判 none，不抛（也没了来源可报）", () => {
      expect(resolveOcrAvailability({}, () => null, "darwin")).toStrictEqual({ source: "none" });
    });

    it("win32 即便定位口给得出入口也只走 PATH，并按 PATHEXT 命中", () => {
      // 和 ocrCommand() 在 win32 上的跳过是同一种处理：两处不一致时，状态说「随包可用」而命令
      // 却走另一条路，用户按状态做的决定就落在空处。后缀按字面比，大小写不敏感是 Windows
      // 文件系统的事，在 POSIX 上照着做就错了，这一条不替平台改写含义。
      const bin = makeBinDir(["ocr.cmd"]);
      const launcher = makeBinDir(["ocr.js"]);

      expect(
        resolveOcrAvailability(
          { PATH: bin, PATHEXT: ".COM;.cmd" },
          () => path.join(launcher, "ocr.js"),
          "win32",
        ),
      ).toStrictEqual({ source: "path", path: path.join(bin, "ocr.cmd"), channel: "unknown" });
    });

    it("win32 的 PATHEXT 缺席时认不带可执行后缀的名字；Path 这种环境变量名也读", () => {
      const bin = makeBinDir(["ocr"]);

      expect(resolveOcrAvailability({ Path: bin }, () => null, "win32")).toStrictEqual({
        source: "path",
        path: path.join(bin, "ocr"),
        channel: "unknown",
      });
    });

    it("win32 的 PATHEXT 里空段与重复段都不生出多余候选", () => {
      const bin = makeBinDir(["ocr"]);

      expect(
        resolveOcrAvailability({ PATH: bin, PATHEXT: ";;.cmd;" }, () => null, "win32").source,
      ).toBe("path");
    });
  });

  describe("inferOcrInstallChannel：那份是谁装上的", () => {
    it("真身在 Cellar 下 ⇒ brew", () => {
      expect(
        inferOcrInstallChannel(
          makeNestedFile(["opt", "homebrew", "Cellar", "open-code-review", "1.13.0", "bin", "ocr"]),
        ),
      ).toBe("brew");
    });

    it("真身在 node_modules 下 ⇒ npm（nvm、brew 装的 node、Windows 的 npm 全局目录都算）", () => {
      expect(
        inferOcrInstallChannel(
          makeNestedFile(["root", ".nvm", "versions", "node", "v24", "lib", "node_modules", "ocr"]),
        ),
      ).toBe("npm");
    });

    it("brew 前缀下的 npm 全局包判 npm：node_modules 先判，否则 homebrew 那段把它抢成 brew", () => {
      // 这条测的是两个判断的**先后**，不是它们的内容：用 brew 装的 node 跑 `npm i -g` 时，
      // 路径同时含 homebrew 与 node_modules。判反了，用户拿到的就是一条动他包管理器的命令。
      expect(
        inferOcrInstallChannel(
          makeNestedFile(["opt", "homebrew", "lib", "node_modules", "@alibaba-group", "ocr.js"]),
        ),
      ).toBe("npm");
    });

    it("bin 目录里那条软链要按真身判：只看链接路径时 brew 与 npm 长得一模一样", async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "ocr-link-"));
      tempDirs.push(dir);
      const cellar = makeNestedFile([
        "homebrew",
        "Cellar",
        "open-code-review",
        "1.13.0",
        "bin",
        "ocr",
      ]);
      const link = path.join(dir, "ocr");
      await symlink(cellar, link);

      expect(inferOcrInstallChannel(link)).toBe("brew");
    });

    it("两种典型布局都不命中 ⇒ unknown（手工 cp / npx / 别的前缀，不猜）", () => {
      expect(inferOcrInstallChannel(makeNestedFile(["Users", "me", "bin", "ocr"]))).toBe("unknown");
    });

    it("路径已经不在盘上 ⇒ 退回字面值判，不抛", () => {
      // 解不开符号链接这一档在真实机器上是「候选刚被移走」：这时退化成按字面路径读，
      // 结果仍指向正确的装法，而不是因为一次 ENOENT 就没有来源。
      expect(inferOcrInstallChannel("/opt/homebrew/Cellar/open-code-review/9.9.9/bin/ocr")).toBe(
        "brew",
      );
      expect(inferOcrInstallChannel("/Users/me/nowhere/ocr")).toBe("unknown");
    });
  });

  describe("ocrCommandsFor：给人照抄的两条命令", () => {
    it("npm 那条恒带核对版本，且与 install/upgrade 无关（覆盖安装即换版）", () => {
      const npm = `npm i -g @alibaba-group/open-code-review@${EXPECTED_OCR_CLI_VERSION}`;

      expect(ocrCommandsFor("npm", false).npm).toBe(npm);
      expect(ocrCommandsFor("npm", true).npm).toBe(npm);
      expect(ocrCommandsFor("brew", true).npm).toBe(npm);
    });

    it("brew 那条按装没装过换 install/upgrade，但恒不带版本（formula 只有一份 stable）", () => {
      expect(ocrCommandsFor("brew", false).brew).toBe(BREW_INSTALL);
      expect(ocrCommandsFor("brew", true).brew).toBe("brew upgrade open-code-review");
      // 来源判不出来时不赌：`brew upgrade` 对没装过的包名会直接报错，install 才是幂等那条。
      expect(ocrCommandsFor("unknown", true).brew).toBe(BREW_INSTALL);
      expect(ocrCommandsFor("npm", true).brew).toBe(BREW_INSTALL);
    });
  });
});

describe("1.13.3 新增参数：preview / noFilter / scan 开关 / max-git-procs / 路径守卫", () => {
  // POSIX 分支的判断：先钉住平台再判（做法同 dsh-danger-guard 的平台测试替身）——Windows CI 上
  // 这些用例会跑进 win32 轨道、以假理由红；win32 轨道由各 win32 桩用例自证。
  const realPlatform = Object.getOwnPropertyDescriptor(process, "platform");

  beforeEach(() => {
    // Windows 上不桩平台：这里的 root 是真实盘符路径，assertAbsoluteRoot 必须走 win32 分支。
    if (!runsOnWindows) {
      Object.defineProperty(process, "platform", { value: "linux", configurable: true });
    }
  });

  afterEach(() => {
    if (!runsOnWindows) {
      Object.defineProperty(process, "platform", realPlatform ?? {});
    }
  });

  const root = mkdtempSync(path.join(tmpdir(), "ocr-cli-flags-"));
  const outside = mkdtempSync(path.join(tmpdir(), "ocr-cli-outside-"));
  const outsideFile = path.join(outside, "outside.json");

  beforeAll(() => {
    writeFileSync(path.join(root, "rule.json"), "{}");
    writeFileSync(path.join(root, "bg.md"), "# context");
    writeFileSync(path.join(root, "big.md"), Buffer.alloc(300 * 1024));
    writeFileSync(outsideFile, "{}");
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("review preview：只带 --preview，不带 --effort；与 resume 互斥", () => {
    const { command } = reviewCmd({ repo: root, preview: true }, "/o");

    expect(command).toContain(" review --audience agent --format json --preview ");
    expect(command).not.toContain("--effort");
    expect(command).toContain("--output '/o'");
    expect(() => reviewCmd({ repo: root, preview: true, resume: "s" }, "/o")).toThrow(
      /preview 不读写会话/u,
    );
    // 预览也可以不落 --output（直连调用方读 stdout）。
    expect(reviewCmd({ repo: root, preview: true }, undefined).command).not.toContain("--output");
  });

  it("preview 转发 --max-tokens：预览的 will_review 集合同样受每文件 prompt 上限影响", () => {
    // OCR 的 agent.Preview 用模板 MaxTokens 把超限文件标成不审（scan 的 selectScanItems
    // 同一种处理）；不转发会让预览和同参数的实际运行给出两份不同的清单。
    const review = reviewCmd({ repo: root, preview: true, maxTokens: 3000 }, "/o").command;

    expect(review).toContain("--max-tokens 3000");

    const scan = scanCmd({ repo: root, preview: true, maxTokens: 5000 }, "/o").command;

    expect(scan).toContain("--max-tokens 5000");
    // 类型不对仍然按数值槽位那条规则抛错，不能因为是 preview 就默默吞掉。
    expect(() => reviewCmd({ repo: root, preview: true, maxTokens: "abc" }, "/o")).toThrow(
      /--max-tokens 需要为 ≥0 的整数/u,
    );
    expect(() => scanCmd({ repo: root, preview: true, maxTokens: -1 }, "/o")).toThrow(
      /--max-tokens 需要为 ≥0 的整数/u,
    );
  });

  it("review noFilter / maxGitProcs / rule / backgroundFile 透传", () => {
    const { command } = reviewCmd(
      {
        repo: root,
        noFilter: true,
        maxGitProcs: "4",
        rule: "rule.json",
        backgroundFile: "bg.md",
      },
      "/o",
    );

    expect(command).toContain("--no-filter");
    expect(command).toContain("--max-git-procs 4");
    expect(command).toContain("--rule");
    expect(command).toContain("rule.json");
    expect(command).toContain(BACKGROUND_FILE_FLAG);
    expect(command).toContain("bg.md");
  });

  it("scan preview 不带 LLM/provider 参数；scan 的 no-* / resume / maxGitProcs 透传", () => {
    const preview = scanCmd({ repo: root, preview: true, provider: "p" }, "/o").command;

    expect(preview).toContain(" scan --audience agent --format json --preview ");
    expect(preview).not.toContain(PROVIDER_FLAG);
    expect(() => scanCmd({ repo: root, preview: true, resume: "s" }, "/o")).toThrow(
      /preview 不读写会话/u,
    );

    const normal = scanCmd(
      {
        repo: root,
        noPlan: true,
        noDedup: true,
        noSummary: true,
        resume: "s",
        maxGitProcs: 3,
        rule: "rule.json",
      },
      "/o",
    ).command;

    expect(normal).toContain("--no-plan");
    expect(normal).toContain("--no-dedup");
    expect(normal).toContain("--no-summary");
    expect(normal).toContain("--resume 's'");
    expect(normal).toContain("--max-git-procs 3");
    expect(normal).toContain("--rule");
  });

  it("rule/background-file 只能指向 repo 根内普通文件；越界、目录与超大都拒绝", () => {
    // 这三条只读文件系统、与平台无关；符号链接那一段另有 test/platform/posix/ 用例，
    // 所以 argv-guard 的「非普通文件」与「超限」两条拒绝分支在任何平台矩阵里都有覆盖。
    expect(() => reviewCmd({ repo: root, rule: outsideFile }, "/o")).toThrow(/repo 根目录内/u);
    expect(() => reviewCmd({ repo: root, rule: "big.md" }, "/o")).toThrow(/文件过大/u);
    expect(() => reviewCmd({ repo: root, rule: "." }, "/o")).toThrow(/普通文件/u);
  });

  // 符号链接逃逸用例已移入 test/platform/posix/cli-symlink-escape.test.ts：
  // symlink 在 win32 上要求 SeCreateSymbolicLinkPrivilege，平台门控在配置层。

  it("session compare：两个位置参数走 --，缺一/夹带 id 都拒绝", () => {
    const { command } = sessionCmd({
      repo: root,
      action: "compare",
      before: "old",
      after: "new",
    });

    expect(command).toBe(`${OCR} session compare --json --repo '${root}' -- 'old' 'new'`);
    expect(() => sessionCmd({ repo: root, action: "compare", before: "old" })).toThrow(
      /需要同时给出 before 与 after/u,
    );
    expect(() =>
      sessionCmd({ repo: root, action: "compare", before: "old", after: "new", id: "x" }),
    ).toThrow(/不接受 id/u);
    expect(() =>
      sessionCmd({
        repo: root,
        action: "compare",
        before: "old",
        after: "new",
        severity: ["high"],
      }),
    ).toThrow(/不接受 id/u);
    expect(() =>
      sessionCmd({ repo: root, action: "compare", before: "old", after: "new", limit: 3 }),
    ).toThrow(/不接受 id/u);
  });

  it("resolveRepoFile：类型/空串/NUL/根不可读/文件缺失都拒绝；空串在 flag 槽位视为未给", () => {
    expect(() => resolveRepoFile(root, 3, "rule", 1024, zh)).toThrow(/必须是字符串/u);
    expect(() => resolveRepoFile(root, "", "rule", 1024, zh)).toThrow(/文件不存在/u);
    expect(() => resolveRepoFile(root, "a\u0000b", "rule", 1024, zh)).toThrow(/NUL/u);
    expect(() => resolveRepoFile("/no/such/root", "a", "rule", 1024, zh)).toThrow(/根目录不可读/u);
    expect(() => resolveRepoFile(root, "missing.json", "rule", 1024, zh)).toThrow(/文件不存在/u);

    const emptyFlag = reviewCmd({ repo: root, rule: "  " }, "/o").command;

    expect(emptyFlag).not.toContain("--rule");
  });

  it("布尔闸：preview/noFilter 错类型直接拒绝", () => {
    expect(() => reviewCmd({ repo: root, preview: "yes" }, "/o")).toThrow(/preview 必须是布尔值/u);
    expect(() => reviewCmd({ repo: root, noFilter: "true" }, "/o")).toThrow(
      /noFilter 必须是布尔值/u,
    );
  });

  it("session 的推断与互斥分支：compare 推断、list/show 冲突、非法 severity", () => {
    const inferred = sessionCmd({ repo: root, before: "a", after: "b" }).command;

    expect(inferred).toContain("session compare");
    expect(() => sessionCmd({ repo: root, action: "list", before: "a" })).toThrow(
      /before\/after 只适用于/u,
    );
    expect(() => sessionCmd({ repo: root, action: "list", severity: ["high"] })).toThrow(
      /只适用于 action=comments/u,
    );
    expect(() => sessionCmd({ repo: root, action: "comments", id: "s", before: "a" })).toThrow(
      /before\/after 只适用于/u,
    );
    expect(() => sessionCmd({ repo: root, action: "show", id: "s", before: "a" })).toThrow(
      /before\/after 只适用于/u,
    );
    expect(() =>
      sessionCmd({ repo: root, action: "comments", id: "s", severity: ["urgent"] }),
    ).toThrow(/severity 过滤值/u);
    expect(() =>
      sessionCmd({ repo: root, action: "export", output: "/tmp/x", severity: ["high"] }),
    ).toThrow(/只适用于 action=comments/u);
  });

  it("delegate preview/rule 接受范围、后台、排除、规则和并发参数", () => {
    const preview = previewCmd({
      repo: root,
      scope: "branch",
      from: "main",
      to: "feature/x",
      background: "业务上下文",
      backgroundFile: "bg.md",
      exclude: ["*.tmp", "build/**"],
      rule: "rule.json",
      maxGitProcs: 2,
    }).command;

    expect(preview).toContain("--from 'main'");
    expect(preview).toContain("--to 'feature/x'");
    expect(preview).toContain("--background '业务上下文'");
    expect(preview).toContain(BACKGROUND_FILE_FLAG);
    expect(preview).toContain("--exclude '*.tmp,build/**'");
    expect(preview).toContain("--rule");
    expect(preview).toContain("--max-git-procs 2");

    const rule = ruleCmd({
      repo: root,
      paths: ["a.ts"],
      commit: "abc123",
      backgroundFile: "bg.md",
      exclude: ["*.tmp"],
      rule: "rule.json",
      maxGitProcs: 0,
    }).command;

    expect(rule).toContain("--commit 'abc123'");
    expect(rule).toContain(BACKGROUND_FILE_FLAG);
    expect(rule).toContain("--exclude '*.tmp'");
    expect(rule).toContain("--max-git-procs 0");
    expect(rule).toContain("--rule");
    expect(rule.indexOf("--rule")).toBeLessThan(rule.indexOf(" -- "));
    expect(rule.indexOf("--commit")).toBeLessThan(rule.indexOf(" -- "));
  });

  it("auth status 仅在账号非空时追加全局 --account", () => {
    expect(buildAuthStatusCommand("", zh)).toBe(
      `${OCR} auth status --provider chatgpt --color never`,
    );
    expect(buildAuthStatusCommand("acct-1", zh)).toBe(
      `${OCR} auth status --provider chatgpt --color never --account 'acct-1'`,
    );
    expect(buildAuthStatusCommand(" a@b ", zh)).toContain("--account 'a@b'");
    expect(() => buildAuthStatusCommand("a\u0000b", zh)).toThrow(/NUL/u);
    expect(() => buildAuthStatusCommand("a\nb", zh)).toThrow(/account/u);
    expect(() => buildAuthStatusCommand("a".repeat(1025), zh)).toThrow(/1024/u);
    expect(() => buildAuthStatusCommand(123, zh)).toThrow(/account/u);
    expect(buildAuthStatusCommand(" \n\t ", zh)).not.toContain("--account");
  });

  it("auth select 把注册 ID 作为位置参数传给 ChatGPT provider，并复用账号校验", () => {
    expect(buildAuthSelectCommand("client-1", zh)).toBe(
      `${OCR} auth select --provider chatgpt --color never -- 'client-1'`,
    );
    expect(buildAuthSelectCommand("a b", zh)).toContain("-- 'a b'");
    expect(() => buildAuthSelectCommand("   ", zh)).toThrow(/client id/u);
    expect(() => buildAuthSelectCommand("a\u0000b", zh)).toThrow(/NUL/u);
    expect(() => buildAuthSelectCommand("a\nb", zh)).toThrow(/client id/u);
    expect(() => buildAuthSelectCommand("a".repeat(1025), zh)).toThrow(/1024/u);
    expect(() => buildAuthSelectCommand(123, zh)).toThrow(/clientId/u);
  });

  it("能力探测使用静态白名单子命令的 --help", () => {
    expect(buildOcrHelpCommand("authStatus")).toBe(`${OCR} auth status --help`);
    expect(buildOcrHelpCommand("delegateRule")).toBe(`${OCR} delegate rule --help`);
    expect(buildOcrHelpCommand("scan")).toBe(`${OCR} scan --help`);
  });

  it("rules check：文件路径走 -- 之后；rule 同样受 repo 根路径闸", () => {
    const { command } = rulesCheckCmd({ repo: root, path: "src/a.ts" });

    expect(command).toBe(`${OCR} rules check --repo '${root}' -- 'src/a.ts'`);

    const withRule = rulesCheckCmd({ repo: root, path: "src/a.ts", rule: "rule.json" }).command;

    expect(withRule).toContain("--rule");
    expect(withRule).toContain("-- 'src/a.ts'");
    expect(() => rulesCheckCmd({ repo: root, path: "" })).toThrow(/path 必填/u);
    expect(() => rulesCheckCmd({ repo: root, path: "src/a.ts", rule: outsideFile })).toThrow(
      /repo 根目录内/u,
    );
    expect(() => rulesCheckCmd({ repo: root, path: 3 })).toThrow(/path 必须是字符串/u);
  });

  it("llm 只读命令：providers 走 JSON，models 保持文本", () => {
    expect(buildLlmCommand("providers")).toBe(`${OCR} llm providers --json --color never`);
    expect(buildLlmCommand("models")).toBe(`${OCR} llm models --color never`);
  });

  it("session comments 过滤与 export 输出路径", () => {
    const comments = sessionCmd({
      repo: root,
      action: "comments",
      id: "s1",
      severity: ["HIGH"],
      category: ["bug", "security"],
    }).command;

    expect(comments).toContain("--severity 'high'");
    expect(comments).toContain("--category 'bug,security'");
    expect(comments).toContain("-- 's1'");

    // 重复值在合法输入里很常见：上限按「防失控输入」取值，不拿枚举个数当上限，归一后去重。
    // 拿 4 当上限时 `critical,high,medium,low,low` 会误报超限。
    const repeated = sessionCmd({
      repo: root,
      action: "comments",
      id: "s1",
      severity: "critical,high,medium,low,low",
    }).command;

    expect(repeated).toContain("--severity 'critical,high,medium,low'");
    expect(
      sessionCmd({ repo: root, action: "comments", id: "s1", severity: ["HIGH", "high"] }).command,
    ).toContain("--severity 'high'");
    expect(() => sessionCmd({ repo: root, action: "comments", severity: ["high"] })).toThrow(
      /需要同时给出会话 id/u,
    );
    expect(() => sessionCmd({ repo: root, action: "show", id: "s1", severity: ["high"] })).toThrow(
      /只适用于 action=comments/u,
    );

    const exported = sessionCmd({
      repo: root,
      action: "export",
      id: "s1",
      output: "/tmp/review.html",
    }).command;

    expect(exported).toBe(`${OCR} session export --repo '${root}' -o '/tmp/review.html' -- 's1'`);
    expect(() => sessionCmd({ repo: root, action: "export" })).toThrow(/输出路径/u);
    expect(() =>
      sessionCmd({ repo: root, action: "export", output: "/tmp/x", before: "a" }),
    ).toThrow(/不接受 before/u);
    expect(() => sessionCmd({ repo: root, action: "export", output: "/tmp/x", limit: 2 })).toThrow(
      /不接受 before/u,
    );

    // 无 id = 导出最新一场，命令里不应出现位置参数。
    const newest = sessionCmd({ repo: root, action: "export", output: "/tmp/x" }).command;

    expect(newest).toBe(`${OCR} session export --repo '${root}' -o '/tmp/x'`);
  });
});
