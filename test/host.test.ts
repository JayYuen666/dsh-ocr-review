// host.ts 的集成测试：工具注册 + 7 个工具的执行路径 + 10 条 ocrReview Remote 方法。
//
// 关键约束：**绝不触碰外部 ocr 二进制与网络**。shell.execute 全是替身，
// 断言的是「下发给宿主的命令串形态」与「结果映射」；--output 写到磁盘文件由替身按
// 命令里的路径反写（这正是真实 OCR 的契约：exit 0 ⇒ 该路径有 JSON）。
//
// provider 清单与 key 状态同样走替身：本包不读宿主的私有配置文件与凭据文件，
// 宿主替身给出 settings.describe() 的返回值与 ctx.credentials
// 的 describe/resolve 回答。替身的 resolve 返回**明文样本**，用来断言它不会出现在
// 任何 HTTP 回执 / 写到磁盘配置里（官方通道的安全不变式）。
// HOME 指向临时目录之后才 import host.ts：插件按 os.homedir() 派生外部 ocr CLI 的
// 默认配置位置，端点读写的就是那个沙箱路径（含原子写 + .bak 回归）。
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  truncateSync,
} from "node:fs";
import { once } from "node:events";
import { symlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Context } from "@deepseek-ai/cordis";
import { LocalJobRegistry } from "@deepseek-ai/dsh-jobs-local";
import type { JobId, JobKind } from "@deepseek-ai/dsh-jobs";
import { SessionId as brandSessionId } from "@deepseek-ai/dsh-session";
import { PI_AI_SETTINGS_VALUE, descriptorsWithValue } from "./fixtures/settings-fixture.ts";
import { pinPlatform, restorePlatform } from "./fixtures/platform-stub.ts";
import { MESSAGES } from "../lib/messages.ts";
import { SKILL_NAME } from "../lib/skill.ts";
import { resolveOcrAvailability, EXPECTED_OCR_CLI_VERSION } from "../lib/cli.ts";
import type { OcrAvailabilityProbe } from "../host.ts";
import { sweepStaleSessionExports } from "../lib/tmp-cleanup.ts";
import { rebaseScanScope } from "../lib/scan-scope.ts";
import { OCR_REMOTE_NAMESPACE } from "../lib/remote-shape.ts";
import { shq } from "../lib/argv-guard.ts";

const OCR_DIR_NAME = ".opencodereview";
const OCR_CONFIG_NAME = "config.json";
/** 部署级 `ocrSandbox` 的两档与一个刻意的错字（loader 行手写 config 时可能出现的形态）。 */
const OCR_SANDBOX_INHERIT = "inherit";
const OCR_SANDBOX_INVALID = "inherit-and-more";
/** 宿主执行器自报的沙箱模式（`ShellService.sandboxMode` 的三种取值）。 */
const SANDBOX_FULL_ACCESS = "danger-full-access";
const SANDBOX_WORKSPACE_WRITE = "workspace-write";
const SANDBOX_READ_ONLY = "read-only";
/** inherit 用例临时 HOME 的目录名前缀（三条用例各建一次）。 */
const SANDBOX_HOME_PREFIX = "ocr-sandbox-home-";
/** 只在“原始目录不在 git 顶层内”的用例里用的仓库路径。 */
const OUTSIDE_REPO = "/elsewhere";
/** session export 产物文件名（多处以它为路径尾段）。 */
const EXPORT_HTML = "review.html";

/**
 * 临时 home 沙箱：宿主侧 `.dsh/` 与外部 ocr CLI 的 `.opencodereview/` 都在这里，
 * 且必须在 `await import("../host.ts")` 之前就位（插件按 os.homedir() 派生配置位置）。
 * @returns 已建好两个子目录的临时 home 根
 */
function makeSandboxHome(): string {
  const home = mkdtempSync(path.join(tmpdir(), "ocr-review-host-"));
  mkdirSync(path.join(home, ".dsh"), { recursive: true });
  mkdirSync(path.join(home, OCR_DIR_NAME), { recursive: true });
  return home;
}

const HOME = makeSandboxHome();
process.env["HOME"] = HOME;
// Windows 的 os.homedir() 读 USERPROFILE；host.ts 在导入期按它派生配置位置，两枚都要在
// import 之前指向同一个沙箱，否则那一格会去读 runner 的真实家目录。
process.env["USERPROFILE"] = HOME;

const HOST_MODULE = await import("../host.ts");
const {
  default: plugin,
  apply: applyWithProbe,
  assertOcrPresent,
  createGateway,
  ocrRepo,
  productionProbe,
  requiredKeys,
} = HOST_MODULE;

// host 侧双语：直接被单测调到的两个纯函数按「host 注入哪一份」显式传表，
// 其余文案走 apply 的官方 locale 偏好替身（makeHost({ locale: { preference } })）。
const { zh } = MESSAGES;
const { format } = await import("../lib/messages.ts");

const OCR_CONFIG = path.join(HOME, OCR_DIR_NAME, OCR_CONFIG_NAME);
/** cordis.patch.yml 里本包那一行的裸条目 id（0.1.7 起也就是设置命名空间）。host.ts 里那份
 *  是私有常量，测试这边独立声明：命名空间和 schema 不一致时这一条才拦得住。 */
const PLUGIN_ENTRY_ID = "ocr-review";
/** 官方作业注册表里本包作业的 kind（宿主据此签发的 id 形如 `ocr-review-N`）。与条目 id
 *  同字但是两件事：一位是注册表的分类键，一位是 cordis 装配的行 id，各自独立漂移。
 *  类型吃官方 `JobKind`（host.ts 的 JobKindMap 合并项）而不是写成字面量：object literal 的
 *  属性类型会被拓宽成 string，`jobs.start(spec)` 那道官方名义闸就白装了。 */
const OCR_JOB_KIND: JobKind = "ocr-review";
/** 明文 key 的样本：在任何对外输出（HTTP 回执、工具返回的文本）里出现都算测试失败。 */
const PLAIN_KEY = "sk-abcdefghijklmnopqrstuvwxyz012345";
/** ctx.credentials 替身回答的活 key：同样绝不出宿主。 */
const LIVE_KEY = "sk-live-from-credential-service-0001";
/** fixture 里声明了 apiKeyEnv 的全部 ref（替身默认全都能解析）。 */
const ALL_REFS = ["SENSENOVA_API_KEY", "XKIRO_API_KEY", "AMD_API_KEY", "ANTDIGITAL_API_KEY"];
/** 👨‍👩‍👧‍👦 = 11 枚码元（4 对代理 + 3 枚 ZWJ）。截断用例的切点是照着这个长度算的，
 *  故 ZWJ 写成显式转义而不是写成实际字符：实际字符会被编辑器/格式化悄悄改掉，一改掉长度就
 *  从 11 变 8，切点落回合法配对边界，用例便对着空靶子打还一路绿灯。 */
const FAMILY = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}";

// ── shell 替身 ──────────────────────────────────────────────────────────────
//
// host.ts 的 shell、webServer、systemPrompt 这三个服务已绑官方声明（`Pick<ShellExecutor,
// "resolve" | "execute">` 等），但官方那三个服务都是带 private/protected 成员的 `Service` 子类
// → 名义比 → 结构替身根本满足不了整个类类型，故替身经 applyPlugin 的 `as unknown as`
// 边界接进去，只带本包真正读到的那几个字段（result() 交回 ShellRunResult 的子集）。
// 断言的是「下发给宿主的请求形态」与「结果映射」，官方字段一变，编译错误落在 host.ts。

interface RunScript {
  exitCode?: number | null;
  timedOut?: boolean;
  aborted?: boolean;
  stdoutText?: string;
  stdoutTruncated?: boolean;
  stdoutSpillPath?: string;
  stderrText?: string;
  stderrTruncated?: boolean;
  /** --output 文件正文：给出即按命令里的路径反写；缺省则不写（ENOENT 分支）。 */
  output?: string;
  /** --output 文件按这个字节数截成**稀疏**文件：造「超上限」那一档而不真写这么多字节。 */
  sparseBytes?: number;
  /** 把 --output 指到一个**目录**：让插件读回写到磁盘结果时抛错（失败路径的降级分支）。 */
  outputDirectory?: boolean;
  /** 前台 result() 直接抛出的值（含非 Error，覆盖 shared 的 errorText 两支）。 */
  throws?: unknown;
}

interface ResolveCall {
  command: string;
  workdir?: string;
  timeoutMs?: number;
  /** 0.1.7 resolve 的宿主 deadline 策略（缺省 'kill'）；后台通道显式取 'none'。 */
  onExpiry?: string;
  stdoutMaxBytes?: number;
  signal?: AbortSignal;
  /** 按调用携带的沙箱策略（官方 `SandboxExecutionPolicy`，照抄的形状以免测试引运行期包）。
   *  `additionalWritableRoots` 只有 `inherit` 档会带（放行 OCR 状态目录与系统临时区）。 */
  sandboxPolicy?: {
    mode: string;
    workspaceRoot: string;
    additionalWritableRoots?: readonly string[];
  };
  /** 按调用携带的普通环境变量（官方 `ShellExecRequest.env`，在凭据净化之后合并）。
   *  状态探测靠它带 `OCR_NO_UPDATE=1`，这条断言钉的就是不许产生那条副作用。 */
  env?: Record<string, string>;
}

/** dsh-shell 的非消费按偏移读者（官方作业注册表的 pull source 直接吃它）。 */
interface FakeReader {
  readFrom: (fromByte: number) => { text: string; nextOffset: number; lossy: boolean };
}

interface FakeProc {
  status: "running" | "completed" | "killed";
  exitCode: number | null;
  /** 0.1.7 ShellProcess 的信号名（自然退出为 null）：官方作业 detail 用它。 */
  signal: string | null;
  killCount: number;
  kill: () => boolean;
  done: Promise<void>;
  settle: () => void;
  /** 0.1.7 ShellExecution 的前台投影（旧 run() 的返回结构）；后台 job 从不 await 它。 */
  result: () => Promise<unknown>;
  /** 往某条流上追加输出（等价于子进程又吐了一段）。 */
  emit: (channel: "stdout" | "stderr", text: string) => void;
  /** 让某条流的读者从此抛错（复刻执行器侧读者坏掉这一档边角）。 */
  failRead: (channel: "stdout" | "stderr") => void;
  /** 某条流的读者被敲了几次——用来证明"坏一次之后就不该再敲"。 */
  readCount: (channel: "stdout" | "stderr") => number;
  observed: { stdout: FakeReader; stderr: FakeReader };
}

/** 会话根归一化那一步的环境查询（`git rev-parse --show-toplevel`）要匹配的命令。 */
const GIT_TOPLEVEL_RE = /git\s+rev-parse\s+--show-toplevel/u;

interface FakeShell {
  resolveCalls: ResolveCall[];
  scripts: RunScript[];
  procs: FakeProc[];
  /** 模拟 shell 执行器自己那个 maxTimeoutMs 设置项的宿主上限：resolve 按
   *  min(请求, 上限) 收敛（官方 shell 的契约：resolve「apply implementation-owned
   *  defaults and caps」）。缺省 = 不设限，替身原样回传。 */
  maxTimeoutMs?: number;
  /** `git rev-parse --show-toplevel` 的应答：字符串 = 顶层在别处；null = 非 git
   *  仓库（exit 128）；缺省 = 原样回显 workdir（该目录本身就是顶层）。 */
  gitTopLevel?: string | null;
  /** 执行器自报的沙箱模式（官方 `ShellService.sandboxMode`）；缺省 undefined = 该执行器不沙箱
   *  （bash-local 就是这一档）。`inherit` 档的用例把它置成 'workspace-write' / 'read-only'。 */
  sandboxMode: string | undefined;
  /** dsh 0.3.0-rc.2 的 `ShellExecutor.program`；缺省模拟旧宿主/不提供。 */
  program?: { dialect: "bash" | "pwsh"; executable: string };
  resolve: (spec: ResolveCall) => unknown;
  /** 0.1.7 唯一的执行入口（旧 run/start 合并）：前台取 handle.result()，后台留句柄。 */
  execute: (spec: unknown) => Promise<FakeProc>;
}

/** 从（被宿主回收守护二次转义的）命令串里取 --output 路径。 */
function outputPathOf(command: string): string | undefined {
  const normalized = command.replaceAll(String.raw`'\''`, "'");
  return /(?:--output|-o) '(?<path>[^']+)'/u.exec(normalized)?.groups?.["path"];
}

function withResolvers(): { promise: Promise<void>; resolve: () => void } {
  // oxfmt-ignore
  return (
    // type-escape: 本处只需要 { promise, resolve } 这一最小形状，且 resolve 要以零参函数身份被传递；直接取原生返回类型会把整个 PromiseWithResolvers 签名带进断言面
    Promise as unknown as {
      withResolvers: () => { promise: Promise<void>; resolve: () => void };
    }
  ).withResolvers();
}

function deferredProc(result: () => Promise<unknown>): FakeProc {
  const box = withResolvers();
  // 两条流的"已捕获全文"：observed 的读者按 **UTF-8 字节**偏移切，与官方件一致。
  const captured: Record<"stdout" | "stderr", string> = { stdout: "", stderr: "" };
  const broken: Record<"stdout" | "stderr", boolean> = { stdout: false, stderr: false };
  const reads: Record<"stdout" | "stderr", number> = { stdout: 0, stderr: 0 };
  const reader = (channel: "stdout" | "stderr"): FakeReader => ({
    readFrom: (fromByte) => {
      reads[channel] += 1;
      if (broken[channel]) {
        throw new Error("already reaped");
      }
      const bytes = Buffer.from(captured[channel], "utf8");
      const text = bytes.subarray(Math.min(fromByte, bytes.length)).toString("utf8");
      return { text, nextOffset: bytes.length, lossy: false };
    },
  });
  const proc: FakeProc = {
    status: "running",
    exitCode: null,
    signal: null,
    killCount: 0,
    done: box.promise,
    // 真执行器在 `done` resolve 之后 `status` 只剩 completed / killed 两态，替身必须同形：
    // 只 resolve 不改状态的话，`jobOutcomeOf` 的运行期闸门（shared 0.3.3 的 `assertSettled`）
    // 会收到 status=running 并当场拒绝，作业在名册里落成 failed —— 那正是它要挡的假成功。
    // killed 优先：`kill()` 已经写过终态时不再被 settle 抹成 completed。
    settle: () => {
      if (proc.status === "running") {
        proc.status = "completed";
      }
      box.resolve();
    },
    result,
    emit: (channel, text) => {
      captured[channel] += text;
    },
    failRead: (channel) => {
      broken[channel] = true;
    },
    readCount: (channel) => reads[channel],
    observed: { stdout: reader("stdout"), stderr: reader("stderr") },
    kill: () => {
      proc.killCount += 1;
      proc.status = "killed";
      return true;
    },
  };
  return proc;
}

/** 官方注册表的宿主默认值（经它自己的 `~standard.validate` 现解，不抄字面量）。 */
interface RegistryDefaults {
  maxConcurrentJobsPerOwner: number;
  retainBytes: number;
  settledRetainBytes: number;
  pumpPollMs: number;
}

/**
 * 宿主装载期怎么解析 `LocalJobRegistry.Config`，这里就怎么取默认值（实测
 * `validate({})` ⇒ `{10, 262144, 16384, 150}`，给部分覆盖会与默认合并）。照抄字面量的毛病
 * 是"抄来的值印证抄来的行为"：宿主改了默认，测试仍绿而真宿主已经变了。
 */
function registryDefaults(row: Partial<RegistryDefaults> = {}): RegistryDefaults {
  // oxfmt-ignore
  const parsed = (
    // type-escape: Schemastery 的 schema 对象在静态类型上不暴露 ~standard 这一标准校验口（cordis 装载期实际调的正是它），要复刻默认值合并只能在此收成该最小接口
    LocalJobRegistry.Config as unknown as {
      "~standard": {
        validate: (value: unknown) => { issues?: unknown; value: RegistryDefaults };
      };
    }
  )["~standard"].validate(row);

  expect(parsed.issues).toBeUndefined();

  return parsed.value;
}

/** 本仓默认泵拍（宿主是 150ms，实测）：压小它让每条输出用例都真走一遍周期泵。 */
const PUMP_MS = 25;

/** host.ts 的 `OCR_JOB_HISTORY_MAX`：本 kind 在册的已落定记录上限（本包政策，非宿主默认）。 */
const HISTORY_MAX = 10;
const CORDIS_SERVICES: unique symbol = Symbol.for("cordis.services") as never;

/** 官方作业 id 的字形：kind 前缀 + 注册表按 randomUUID 截短的 16 位 hex。
 *  用例靠它钉「宿主换了发号方式我们立刻知道」，而断「哪几条在册」靠
 *  `startBackgroundRuns` 当场交回的 id，不拼字面量。 */
const OCR_JOB_ID = /^ocr-review-[0-9a-f]{16}$/u;

/**
 * 官方注册表的**实现本身**，不是假件：替身若按"我以为的官方语义"写，测的就是我的理解。
 * 真件让"后台评审可被 job_list/job_output/job_kill 观察"这条契约钉在真行为上；
 * 逐条实测语义见 plugins/docs/harness/f3-equiv/probe-jobs.mjs。
 */
function makeJobRegistry(pumpPollMs = PUMP_MS): LocalJobRegistry {
  return new LocalJobRegistry(new Context(), registryDefaults({ pumpPollMs }));
}

/** 官方 `registry.resolveOwner` 读的 agent 注册表面：会话 id → 活 Agent 的 ctx。 */
interface AgentRegistryStub {
  get: (session: string) => { ctx: Context } | undefined;
}

/** 带 agent 注册表的注册表实例：有 owner 的作业要在 start 时查到这条活 Agent。
 *  @param agents 会话 id → 活 Agent 的 ctx（官方 `resolveOwner` 读的那一面）
 *  @param pumpPollMs 泵拍；兜底窗口的用例推进的是分钟级假时钟，用默认拍会白刷几十万拍 */
function makeOwnedJobRegistry(
  agents: AgentRegistryStub,
  pumpPollMs: number = PUMP_MS,
): LocalJobRegistry {
  const ctx = new Context();
  ctx.provide("agents", agents);
  return new LocalJobRegistry(ctx, registryDefaults({ pumpPollMs }));
}

/**
 * 评审进行中 `ctx.jobs` 那一行被重载/关掉的那一档：读侧全部转给真件，只有 `kill` 照官方
 * 对陌生 id 的字形抛（dsh-jobs-local 里 `expect` 那一处，文本就是 `unknown job <id>`）。
 * 不复用真注册表来造这一档，是因为"我们不认这条 id"只在**另一枚实例**的名册里成立，
 * 而 `startBackground` 闭包攥着的是起作业那一枚——换 `host.jobs` 换不进闭包，只能在这一位兜一手。
 * @param real 真件（除 kill 外七个方法都原样转给它）
 * @returns 只坏掉 `kill` 的注册表面
 */
function registryWithThrowingKill(real: LocalJobRegistry): LocalJobRegistry {
  // type-escape: LocalJobRegistry 是 class，store/layers/hub 等私有成员不在结构类型面上，手写替身不可能满足它；这里只需要它的公开方法面供被测代码按实例消费
  return {
    start: (...args: Parameters<LocalJobRegistry["start"]>) => real.start(...args),
    list: () => real.list(),
    get: (...args: Parameters<LocalJobRegistry["get"]>) => real.get(...args),
    kill: () => {
      throw new Error("unknown job ocr-review-0000000000000000");
    },
    remove: (...args: Parameters<LocalJobRegistry["remove"]>) => {
      real.remove(...args);
    },
    wait: (...args: Parameters<LocalJobRegistry["wait"]>) => real.wait(...args),
    attachController: (...args: Parameters<LocalJobRegistry["attachController"]>) =>
      real.attachController(...args),
  } as unknown as LocalJobRegistry;
}

/**
 * 「剪枝时注册表已经不认这批记录」那一档：除 `list` 抛错外全部转给真件
 * （重载/换枚实例之后，startBackground 会在剪枝那一步就撞上）。
 * @param real 真件（除 list 外六个方法原样转给它）
 * @returns 只坏掉 `list` 的注册表面
 */
function registryWithThrowingList(real: LocalJobRegistry): LocalJobRegistry {
  // type-escape: 同上：替身只坏掉 list、其余转给真件，class 的私有面注定凑不齐，故收成公开方法面
  return {
    start: (...args: Parameters<LocalJobRegistry["start"]>) => real.start(...args),
    list: () => {
      throw new Error("registry reloaded");
    },
    get: (...args: Parameters<LocalJobRegistry["get"]>) => real.get(...args),
    kill: (...args: Parameters<LocalJobRegistry["kill"]>) => real.kill(...args),
    remove: (...args: Parameters<LocalJobRegistry["remove"]>) => {
      real.remove(...args);
    },
    wait: (...args: Parameters<LocalJobRegistry["wait"]>) => real.wait(...args),
    attachController: (...args: Parameters<LocalJobRegistry["attachController"]>) =>
      real.attachController(...args),
  } as unknown as LocalJobRegistry;
}

/**
 * 只抄 `wait` 的入参、其余读侧原样转给真件的那一枚注册表面：enforceOcrDeadline
 * 的兜底窗口现在来自行 config，测试需要一个不复刻注册表行为、只看「传进去几毫秒」的位置。
 * @param real 真件
 * @returns 替身注册表 + 每次 wait 收到的第二个实参（毫秒，未给时为 undefined）
 */
function registryRecordingWaits(real: LocalJobRegistry): {
  registry: LocalJobRegistry;
  waits: (number | undefined)[];
} {
  const waits: (number | undefined)[] = [];
  // type-escape: 同上：这枚只抄 wait 入参的替身同样满足不了 class 的私有成员，只能按公开方法面收口
  const registry = {
    start: (...args: Parameters<LocalJobRegistry["start"]>) => real.start(...args),
    list: () => real.list(),
    get: (...args: Parameters<LocalJobRegistry["get"]>) => real.get(...args),
    kill: (...args: Parameters<LocalJobRegistry["kill"]>) => real.kill(...args),
    remove: (...args: Parameters<LocalJobRegistry["remove"]>) => {
      real.remove(...args);
    },
    wait: (...args: Parameters<LocalJobRegistry["wait"]>) => {
      waits.push(args[1]);
      return real.wait(...args);
    },
    attachController: (...args: Parameters<LocalJobRegistry["attachController"]>) =>
      real.attachController(...args),
  } as unknown as LocalJobRegistry;
  return { registry, waits };
}

/** 等过一拍注册表的周期泵（pull source 的增量是由泵搬进环的，不等它就只测到最后一次排水）。 */
async function pumpTick(): Promise<void> {
  const box = withResolvers();
  setTimeout(box.resolve, PUMP_MS * 3);
  return box.promise;
}

/**
 * 取回本用例那一枚作业的身份。测试替身不保证 list() 非空，判空后抛出比
 * `as never` 断言诚实——它会在契约破掉的第一行就指出是"作业没登记"。
 * @param job 从注册表 list() 出来的可选投影
 * @returns {JobId}
 */
function onlyJob(job: { id: JobId } | undefined): JobId {
  if (job === undefined) {
    throw new Error("作业未登记（ctx.jobs 里没有记录）");
  }
  return job.id;
}

/** 给事件循环一次宏任务：官方落定链（收尾排水 → settle）全在微任务上。 */
async function settledTick(): Promise<void> {
  // oxfmt-ignore
  const gate = (
    // type-escape: 与 withResolvers 同因：只要最小形状（零参 resolve）来做宏任务闸门，原生签名会把多余的泛型面带进断言
    Promise as unknown as { withResolvers: () => { promise: Promise<void>; resolve: () => void } }
  ).withResolvers();
  setImmediate(gate.resolve);
  return gate.promise;
}

/**
 * 跑一段并收集这期间冒出来的**未捕获异常**。装监听器不是为了吞掉问题，是为了把它变成
 * 一条可断言的事实：AbortSignal 监听器里抛出的错误由 Node 以
 * `process.nextTick(() => { throw err })` 重抛 ⇒ 未捕获 ⇒ 默认直接终止进程（本机实测
 * EXIT=1）。不装就是整个测试进程跟着宿主一起没，断言都轮不到跑。
 * @param body 要在监视下跑完的段落
 * @returns 该段落期间落到未捕获处理器上的异常
 */
async function collectUncaught(body: () => Promise<void> | void): Promise<unknown[]> {
  const seen: unknown[] = [];
  const capture = (error: unknown): void => {
    seen.push(error);
  };
  process.on("uncaughtException", capture);
  try {
    await body();
    // Node 的重抛排在 nextTick 上，而 nextTick 队列先于宏任务 ⇒ 一次 setImmediate 就够。
    await settledTick();
  } finally {
    process.removeListener("uncaughtException", capture);
  }
  return seen;
}

/**
 * 同 collectUncaught，但收的是**未处理 rejection**：fire-and-forget 的 Promise 漏了
 * catch 时，Node ≥22 默认把它升成未捕获异常并终止宿主进程。这里把它变成一条可断言的
 * 事实，而不是让整个测试进程跟着宿主一起没。
 * @param body 要在监视下跑完的段落
 * @returns 该段落期间落到 unhandledRejection 上的理由
 */
async function collectUnhandledRejections(body: () => Promise<void> | void): Promise<unknown[]> {
  const seen: unknown[] = [];
  const capture = (reason: unknown): void => {
    seen.push(reason);
  };
  process.on("unhandledRejection", capture);
  try {
    await body();
    // 未处理 rejection 在微任务排空后的那一轮才上报，一次 setImmediate 足够。
    await settledTick();
  } finally {
    process.removeListener("unhandledRejection", capture);
  }
  return seen;
}

/**
 * 占桶用的活作业 promise：永不落定 ⇒ 官方件按"未拥有桶里有一条活的"计数，
 * 桶满（实测 10）时新 start 被拒。
 */
async function voidPending(): Promise<never> {
  const box =
    // type-escape: 本处刻意永不 resolve，只借 promise 当闸门；要的是 Promise<never> 这一最小形状，取原生泛型返回会把 resolve 一起带进类型面
    (Promise as unknown as { withResolvers: () => { promise: Promise<never> } }).withResolvers();
  return box.promise;
}

function makeShell(): FakeShell {
  const shell: FakeShell = {
    resolveCalls: [],
    scripts: [],
    procs: [],
    sandboxMode: undefined,
    resolve: (spec) => {
      // resolveCalls 的语义是「本包下发给 OCR CLI 的请求形态」，每个既有断言都按这个
      // 读它（索引 0 = 第一个 ocr 调用）。会话根归一化那条 `git rev-parse` 是宿主环境
      // 查询、不是 ocr 调用，另记一笔，免得所有按索引取的断言整体错位。
      if (!GIT_TOPLEVEL_RE.test(spec.command)) {
        shell.resolveCalls.push(spec);
      }
      // 宿主收敛：min(请求, shell.maxTimeoutMs)。请求值原样留在 resolveCalls 里
      // （那里断言的是「下发给宿主的请求形态」），收敛只体现在返回的 spec 上。
      const cap = shell.maxTimeoutMs;
      if (cap !== undefined && spec.timeoutMs !== undefined && spec.timeoutMs > cap) {
        return { ...spec, timeoutMs: cap };
      }
      return spec;
    },
    // 0.1.7：execute 是前台和后台唯一的入口。怎么分流沿用宿主自己的分工——前台带
    // timeoutMs（deadline），后台（wait=false）不带、且从不 await result()。
    // result() 即旧 run() 的返回结构：脚本队列仍按发起序 shift，抛点与输出写到磁盘都不变。
    async execute(spec) {
      const call = spec as ResolveCall;
      // `git rev-parse --show-toplevel` 是宿主环境查询，不是被测的 ocr 调用：
      // 单独应答、不消费脚本队列，否则每个工具测试的脚本都会错位一格。
      // 缺省（undefined）回显 workdir，即「这个目录本身就是顶层」——既有测试的
      // 既有语义原样保留；给字符串表示顶层在别处；给 null 表示不是 git 仓库。
      if (GIT_TOPLEVEL_RE.test(call.command)) {
        const top = shell.gitTopLevel;
        return deferredProc(async () =>
          top === null
            ? {
                exitCode: 128,
                timedOut: false,
                aborted: false,
                stdout: { text: "", truncated: false },
                stderr: { text: "not a git repository", truncated: false },
              }
            : {
                exitCode: 0,
                timedOut: false,
                aborted: false,
                stdout: { text: top ?? call.workdir ?? "", truncated: false },
                stderr: { text: "", truncated: false },
              },
        );
      }
      const proc = deferredProc(async () => {
        const script = shell.scripts.shift() ?? {};
        if (script.throws !== undefined) {
          // oxlint-disable-next-line typescript/only-throw-error -- 负向用例要的就是非 Error 抛出值：只有它能走通 shared 的 errorText 那条 String(error) 支（真实 shell 服务异常时并不保证抛 Error），换成 new Error(…) 就测不到那一位
          throw script.throws;
        }
        const outPath = outputPathOf(call.command);
        if (outPath !== undefined && script.outputDirectory === true) {
          // 建成目录：后续 readFileSync 会抛 EISDIR，走插件那条「读不到就原样交回」的分支。
          mkdirSync(outPath, { recursive: true });
        }
        if (outPath !== undefined && script.output !== undefined) {
          writeFileSync(outPath, script.output);
        }
        if (outPath !== undefined && script.sparseBytes !== undefined) {
          // 稀疏：只落一页元数据，不真占这么多盘。truncateSync 直接吃路径，
          // 不必为建空文件再开一枚同步 fd。
          writeFileSync(outPath, "");
          truncateSync(outPath, script.sparseBytes);
        }
        return {
          // 显式给了 null 就保留 null：那是「进程被墙钟/信号收走」的真实形状（执行器交回
          // 的 exitCode 本就是 number|null），`?? 0` 会把它糊成一次成功退出，让「超时」那一档
          // 在替身里永远测不到。
          exitCode: script.exitCode === undefined ? 0 : script.exitCode,
          timedOut: script.timedOut ?? false,
          aborted: script.aborted ?? false,
          stdout: {
            text: script.stdoutText ?? "",
            truncated: script.stdoutTruncated ?? false,
            ...(script.stdoutSpillPath === undefined ? {} : { spillPath: script.stdoutSpillPath }),
          },
          stderr: { text: script.stderrText ?? "", truncated: script.stderrTruncated ?? false },
        };
      });
      if (call.timeoutMs === undefined) {
        shell.procs.push(proc);
      }
      return proc;
    },
  };
  return shell;
}

// ── 宿主替身 ────────────────────────────────────────────────────────────────

interface FakeTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** 官方 `ToolDefinition.isConcurrencySafe?(args)`：调度阶段宿主会调它决定串行还是并行。 */
  isConcurrencySafe?: (args: unknown) => boolean;
  /** 官方 `ToolDefinition.timeoutMs`：宿主 timeout 策略按它给每次调用套墙钟截止。 */
  timeoutMs?: number;
  /** 官方 `ToolDefinition.presentCall?(args)`：调用态卡片，宿主在 execute 之前画。 */
  presentCall?: (args: unknown) => { card?: string; kind?: string; title?: string } | undefined;
  output: {
    schema: Record<string, unknown>;
    render: (args: unknown, value: unknown) => { type: string; text: string }[];
  };
  execute: (args: unknown, exec: unknown) => Promise<unknown>;
}

interface FakeRoute {
  kind: string;
  path: string;
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

/** describe() 的替身项（只用到 ns/value 两个字段，与官方 SettingsDescriptor 一致）。 */
interface FakeDescriptor {
  ns: string;
  value: unknown;
}

/** 一次 settings.configure() 的调用记录（页面策略断言用）。 */
interface ConfigureCall {
  presentation: { auto?: boolean };
  owner: unknown;
}

/**
 * ctx.credentials 替身。describe 只回存在性，resolve 回**明文样本** LIVE_KEY：
 * 断言 LIVE_KEY 不出现在任何 HTTP 回执里，验的就是「宿主侧 resolve 的值绝不出门」。
 */
interface FakeCredentials {
  describe: (ref: string) => Promise<{ configured: boolean; writable: boolean }>;
  resolve: (ref: string) => Promise<{ value: string; source: string } | undefined>;
}

interface FakeHost {
  registeredTools: FakeTool[];
  registeredRoutes: FakeRoute[];
  sections: { name: string; order: number; text: string }[];
  /** settings.configure 的调用记录（页面策略断言用）。0.1.7 里本包对 settings 只做
   *  这一件事 + describe() 读，命名空间注册已从插件侧拿走（宿主隐式投影 Config）。 */
  configureCalls: ConfigureCall[];
  /** 设置卡当前值：volatile 引用背后的可变宿主，改它即等价于「用户改了设置」。 */
  settingsValue: Record<string, unknown>;
  /** 本插件 fiber 的替身：configure 的 owner 必须原样带回它（身份断言用）。 */
  fiber: unknown;
  shell: FakeShell;
  /** 官方注册表的实现本身（见 makeJobRegistry）；后台评审作业的真身都在它里面。 */
  jobs: LocalJobRegistry;
  /** 会话 id → 该会话的 Agent ctx（`jobs.start` 的 owner 校验要查这一位）。 */
  agents: Map<string, Context>;
  /** ctx.effect 登记的释放器（卸载用例要手动跑一遍）。 */
  effectDisposers: (() => void)[];
  /** 服务注册口收到的服务（Remote 的读取接口是否上线、它的依赖能不能取到数据）。 */
  provided: Map<string, unknown>;
  /** 注册进 skill 服务的条目（顺序即注册顺序）：条目形状是官方 SkillRegistration 的子集。 */
  skillsRegistered: { name: string; description: string; content: string }[];
  /** cordis 旧 reflect 别名；alpha.2 的 Service 构造与单实例锁使用符号服务注册表。 */
  reflect: { provide: (name: string, service: unknown) => void };
  readonly [CORDIS_SERVICES]: { provide: (name: string, service: unknown) => void };
  /** `inject(...)` 子 fiber 的 effect 登记的释放器。与上面**分开存**：混在一队就分不出
   *  「释放器挂在谁身上」。本包当前只有页面策略的 `settings.configure` 挂在子 fiber
   *  （webServer 换实例时子 fiber 先卸后装，主 fiber 的效应那时还没轮到）。 */
  injectEffectDisposers: (() => void)[];
  /** ctx.on 注册的事件监听器（按事件名分组）：用例经 emit 触发，验证会话回收接合。 */
  listeners: Map<string, Set<(payload?: unknown) => void>>;
  /** 被问过存在性的 ref（卡片侧）。 */
  describedRefs: string[];
  /** 被问过「能否解析」的 ref（应用侧）。 */
  resolvedRefs: string[];
  settings: {
    /** 页面策略登记：宿主用它决定要不要自动生成表单页。 */
    configure: (presentation: { auto?: boolean }, owner?: unknown) => () => void;
    /** 跨命名空间读的唯一官方入口：provider 清单与 locale 偏好都从这里挑。 */
    describe: () => FakeDescriptor[];
  };
  tools: { register: (def: FakeTool) => () => void };
  systemPrompt: { section: (section: { name: string; order: number; text: string }) => () => void };
  /** ctx.inject(deps, fn)：cordis 立即用带齐依赖的子上下文回调一次。 */
  inject: (
    deps: readonly string[],
    callback: (child: {
      settings: FakeHost["settings"];
      effect: (factory: () => (() => void) | undefined) => unknown;
    }) => void,
  ) => unknown;
  get: (name: string) => unknown;
  /** ctx.effect(factory)：立即执行并把返回的释放器收进 effectDisposers。 */
  effect: (factory: () => (() => void) | undefined) => void;
  /** ctx.on(event, listener)：cordis 返回释放器；替身记录监听器供用例触发。 */
  on: (event: string, listener: (payload?: unknown) => void) => () => void;
  /** 用例侧触发：按注册顺序调用该事件的监听器（复刻 cordis emit）。 */
  emit: (event: string, payload?: unknown) => void;
}

/** 宿主替身的可选项：两个官方通道的装配状态与回答。 */
interface FakeHostOptions {
  webServer?: boolean;
  /** false ⇒ get("settings") 拿不到服务（未装配 settings 的 profile）。 */
  settingsService?: boolean;
  /** false ⇒ get("credentials") 缺席（非 web profile / 精简 bundle）。 */
  credentialsService?: boolean;
  /** describe() 的命名空间清单。 */
  descriptors?: FakeDescriptor[];
  /** 视为已配置 key 的 ref 名单。 */
  configured?: string[];
  /** false ⇒ get("jobs") 交不出注册表（宿主没装 dsh-jobs-local 的那一档）。 */
  jobs?: boolean;
  /** false ⇒ get("skills") 交不出注册表（精简 profile 没装 dsh-skill 的那一档）。 */
  skills?: boolean;
  /** true ⇒ describe/resolve 直接 reject（宿主侧凭据服务故障，不该把卡片打成 500）。 */
  credentialsReject?: boolean;
  /** false ⇒ get("llm") 缺席；true ⇒ listConfigurableProviders 抛错。 */
  llmService?: boolean;
  llmReject?: boolean;
  /** true ⇒ resolve 命中但值是空串（凭据层的「空值即不存在」规则）。 */
  emptyValue?: boolean;
  /**
   * describe() 里 locale 那条的 value（官方 locale 插件的解析值）；
   * 缺省 = 该命名空间未被投影出来 → 文案按中文默认（与同批插件的替身同款）。
   */
  locale?: { preference?: string };
}

/** hint 的第一行。
 *  review/scan 的 hint 现在是「摘要 + 前台耗时」两段（以换行分隔），所以「摘要一字不多」这类
 *  断言要落到第一行上；拿整条 hint 去比会随耗时那一句一起红，而它测的本来不是耗时。 */
function firstLineOf(hint: string): string {
  return hint.split("\n")[0] ?? "";
}

function noop(): () => void {
  return (): void => {
    void 0;
  };
}

/** 会话被停止/关闭的宿主事件名：三处用例共用，避免重复字面量。 */
const SESSION_DISPOSED = "session/disposed";

/** 建过的测试替身先记下来，文件级的 `afterEach` 统一收尾（依据写在那里）。 */
const HOSTS: FakeHost[] = [];

function makeHost(options: FakeHostOptions = {}): FakeHost {
  const configured = options.configured ?? ALL_REFS;
  // 两个问答记录先声明：credentials 替身与 host 门面互相引用，避免用到未定义的 host。
  const describedRefs: string[] = [];
  const resolvedRefs: string[] = [];
  const credentials: FakeCredentials = {
    describe: async (ref: string) => {
      describedRefs.push(ref);
      if (options.credentialsReject === true) {
        throw new Error("credentials provider unavailable");
      }
      return { configured: configured.includes(ref), writable: true };
    },
    resolve: async (ref: string) => {
      resolvedRefs.push(ref);
      if (options.credentialsReject === true) {
        throw new Error("credentials provider unavailable");
      }
      return configured.includes(ref)
        ? { value: options.emptyValue === true ? "" : LIVE_KEY, source: "file" }
        : undefined;
    },
  };
  const agents = new Map<string, Context>();
  const provided = new Map<string, unknown>();
  const reflectRegistry = {
    provide: (name: string, service: unknown): void => {
      provided.set(name, service);
    },
  };
  const host: FakeHost = {
    registeredTools: [],
    registeredRoutes: [],
    sections: [],
    listeners: new Map(),
    configureCalls: [],
    fiber: { id: "ocr-review-fiber" },
    jobs: makeOwnedJobRegistry({
      get: (session) => {
        const ctx = agents.get(session);
        return ctx === undefined ? undefined : { id: session, ctx };
      },
    }),
    agents,
    effectDisposers: [],
    provided,
    skillsRegistered: [],
    reflect: reflectRegistry,
    [CORDIS_SERVICES]: reflectRegistry,
    injectEffectDisposers: [],
    describedRefs,
    resolvedRefs,
    settingsValue: {
      effort: "medium",
      language: "中文",
      autoVerify: true,
      maxComments: 12,
      foregroundWaitMinutes: 0,
      // 装载期自检默认关：它会起一次 `ocr version` 子进程，而本文件大量用例断言
      // 「apply 不产生子进程」。要测自检的用例自己把它置 true（见「装载期自检」组）。
      // 上游端点不在装载期验，所以这里没有第二个开关。
      startupVerify: false,
    },
    shell: makeShell(),
    settings: {
      /** 页面策略登记（0.1.7 起命名空间由宿主隐式投影，插件不再 register）。 */
      configure: (presentation: { auto?: boolean }, owner?: unknown) => {
        host.configureCalls.push({ presentation, owner });
        return noop();
      },
      describe: () => [
        ...(options.descriptors ?? descriptorsWithValue(PI_AI_SETTINGS_VALUE)),
        // 官方 locale 插件拥有的命名空间：卡片侧语言由宿主驱动，host 侧只读这一份偏好。
        // 未注册（options.locale 缺省）时这条根本不在 describe() 的结果里。
        ...(options.locale === undefined ? [] : [{ ns: "locale", value: options.locale }]),
      ],
    },
    tools: {
      register: (def) => {
        host.registeredTools.push(def);
        return noop();
      },
    },
    systemPrompt: {
      section: (section) => {
        host.sections.push(section);
        return noop();
      },
    },
    inject: (_deps, attach) => {
      // 子 fiber 的 effect 与主 fiber 同构（cordis：立即执行 factory、释放器随子 fiber 回收），
      // 但**另存一队**：页面策略 configure 的释放器必须挂在子 fiber 上，混队就测不出挂错了地方。
      attach({
        settings: host.settings,
        effect: (factory: () => (() => void) | undefined) => {
          const dispose = factory();
          if (dispose !== undefined) {
            host.injectEffectDisposers.push(dispose);
          }
        },
      });
    },
    // ctx.effect(factory)：cordis 立即执行 factory 并把返回的释放器挂上 fiber。
    // 替身照此执行，卸载用例再手动跑 effectDisposers 即可复刻回收顺序。
    effect: (factory: () => (() => void) | undefined) => {
      const dispose = factory();
      if (dispose !== undefined) {
        host.effectDisposers.push(dispose);
      }
    },
    // ctx.on(event, listener)：cordis 把监听器挂到 fiber 上并交回摘除函数。
    // 替身照此记录；用例经 host.emit(event) 触发，验证「会话 dispose 才回收」。
    on: (event, listener) => {
      const set = host.listeners.get(event) ?? new Set<() => void>();
      set.add(listener);
      host.listeners.set(event, set);
      return () => {
        set.delete(listener);
      };
    },
    emit: (event, payload) => {
      for (const listener of host.listeners.get(event) ?? []) {
        listener(payload);
      }
    },
    get: (name: string) => {
      let service: unknown;
      if (name === "webServer" && options.webServer !== false) {
        service = {
          // 逐字复刻官方件（installed dsh-host-webserver/lib/index.js）：同路径再注册
          // 当场抛 `webserver: duplicate <kind> route "<path>"`，返回的 disposer 必须**调用方
          // 自己调**才摘得掉。替身若只 push 再回一枚 noop，"路由从不摘"这类缺陷就只在
          // 编译器里存在（早前复核正是这么漏过去的）。
          register: (route: FakeRoute) => {
            if (host.registeredRoutes.some((one) => one.path === route.path)) {
              throw new Error(`webserver: duplicate ${route.kind} route "${route.path}"`);
            }
            host.registeredRoutes.push(route);
            return () => {
              const index = host.registeredRoutes.findIndex((one) => one.path === route.path);
              if (index !== -1) {
                host.registeredRoutes.splice(index, 1);
              }
            };
          },
          // 官方 `Config['host']` 是**必有**的具体 IP 字面量（config 层拒绝通配与
          // 非字面量），替身给回环 127.0.0.1 与默认部署一致。
          host: "127.0.0.1",
        };
      } else if (name === "settings" && options.settingsService !== false) {
        service = host.settings;
      } else if (name === "llm" && options.llmService !== false) {
        service = {
          listConfigurableProviders: () => {
            if (options.llmReject === true) {
              throw new Error("llm provider catalog unavailable");
            }
            return [
              {
                provider: "deepseek-official",
                displayName: "DeepSeek API",
                settingsNs: "llm-deepseek-api-key",
              },
            ];
          },
        };
      } else if (name === "jobs" && options.jobs !== false) {
        service = host.jobs;
      } else if (name === "skills" && options.skills !== false) {
        // 官方 SkillRegistry 的最小替身：只实现 register，把实参收进记录。
        // 官方签名是 `register(skill: SkillRegistration): () => void`。
        service = {
          register: (skill: { name: string; description: string; content: string }) => {
            host.skillsRegistered.push(skill);
            return noop();
          },
        };
      } else if (name === "agents") {
        // 官方 agent 注册表：只给 owner 判定读的那一位（会话 id → 活 Agent）。
        service = {
          // 官方 Agent 的 `id` 就是会话 id（注册表按它写 view.owner 与 Lifecycle 记录）。
          get: (session: string) => {
            const ctx = host.agents.get(session);
            return ctx === undefined ? undefined : { id: session, ctx };
          },
        };
      } else if (name === "credentials" && options.credentialsService !== false) {
        service = credentials;
      } else {
        // 经服务注册口注册的服务（Remote 读取接口、单实例锁）也要能从 get 读到：
        // 真 cordis 里这两条是同一个 store，替身若只写不读，「后到者让路」这条判据在单测
        // 里就永远看不见第一份留下的锁（真机是能看见的）。
        service = host.provided.get(name);
      }
      return service;
    },
  };
  HOSTS.push(host);
  return host;
}

// ── 0.1.7 设置服务的测试替身：Config schema → volatile 引用 ───────────────────────────
//
// 旧替身是 `settings.register(ns, schema, { base })` 交回一个 scope，本包再 scope.get()。
// 0.1.7 三处都变了：命名空间由宿主按 profile 条目 id 隐式定、可编辑字段由 schema 上的
// `.volatile()` 声明、行 config 与默认的合并发生在 cordis 装载期。下面这组 helper 就是
// 按宿主真实的规则（settings/src/schema.ts 的 volatileForm 加 fiber.ts 的 resolveConfig）
// 复刻出来的测试替身；不复刻这套语义的测试会在真实宿主上漏报。

/** 导出 Config schema 的字段节点（读 meta/type/dict 用，不复制 schema 结构）。 */
interface SchemaNode {
  type?: string;
  meta?: Record<string, unknown>;
  dict?: Record<string, SchemaNode>;
}

/** 导出 Config schema 的 dict（唯一来源：字段名与元数据都从宿主实际读的那份来）。 */
function configDict(): Record<string, SchemaNode> {
  // type-escape: Config 是 Schemastery 实例，dict 是运行期挂上去的字段表而公开类型不含它；断言要逐字段读 meta/default，只能在此收成 SchemaNode
  return (plugin.Config as unknown as SchemaNode).dict ?? {};
}

/** 逐字段 schema 默认 —— 等价于 0.1.6 交给 `settings.register(ns, schema, { base })`
 *  的那份底座，0.1.7 把它搬到了 schema 的 `.default()` 上（少一层「底座」）。 */
function schemaDefaults(): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(configDict()).map(([key, field]) => [key, field.meta?.["default"]]),
  );
}

/** 配置卡中的八个 volatile 字段；provider/model 由 Remote 表单管理，不在此列。 */
const EDITABLE = [
  "autoVerify",
  "effort",
  "foregroundWaitMinutes",
  "language",
  "maxComments",
  "ocrConfigPath",
  // ocr_scan 的两个常用旋钮：模型调用本身就在探「该多深/多快」，改完下一次调用就生效。
  "scanConcurrency",
  "scanMaxTokens",
];

/** 字段化的部署值：在 Config 里但**不标** volatile ⇒ 只在行 config 上改。 */
const DEPLOYMENT = [
  "llmTestTimeoutMs",
  "ocrSandbox",
  "ocrBackgroundMaxMs",
  "ocrInstallHint",
  "ocrNoAutoUpdate",
  "startupVerify",
  "stdoutMaxBytes",
  // 工具级墙钟预算：宿主只读注册时那一份，所以必须是部署值而不是 volatile 设置项。
  "toolTimeoutMs",
  // scan 的另三个旋钮：maxTools 自 OCR 1.15.1 起与 review 同为上限语义（1-49 抬到 50），
  // noPlan/noDedup 关掉的是整条流水线的一环——三枚都不是「随手调一下」的量。
  "scanMaxTools",
  "scanNoDedup",
  "scanNoPlan",
];

/** 旧设置名的迁移面：不在表单、不是部署调优值，但必须留在 schema 里供旧 profile 读取。 */
const LEGACY = ["timeoutMinutes"];

/**
 * 复刻 cordis 交进 apply 的那份 Config：**volatile** 字段是稳定引用、其 get() 现读
 * host.settingsValue（与真实 Volatile 的「引用不变、值可变」同构，cosmokit
 * createVolatile 也只有一个 get()，见 vendor/cosmokit/src/volatile.ts）；
 * **非 volatile** 字段是装载期定值（部署调优字段走这一分支：行 config 改值要重启，
 * 与 cordis 对非 volatile 的语义一致，故这里快照而不是给引用）。
 */
function liveConfig(host: Partial<FakeHost> | null | undefined): Record<string, unknown> {
  // 类型在说谎：契约守卫用例喂的就是空壳（`{} as unknown as FakeHost`）与 null
  // （`null as unknown as FakeHost`，见"apply 的契约守卫"那组），构 Config 不许先于
  // apply 的守卫炸。所以入参类型按**运行时真相**声明成可缺省，`?.` 守卫保留。
  const values: Record<string, unknown> = host?.settingsValue ?? {};
  return Object.fromEntries(
    Object.entries(configDict()).map(([key, field]) =>
      field.meta?.["volatile"] === true
        ? [key, { get: () => values[key] }]
        : [key, values[key] ?? field.meta?.["default"]],
    ),
  );
}

/** 真·cordis 装载期解析（fiber.ts resolveConfig 走的就是 `~standard`.validate）：
 *  行 config 交进来 → 按 Config 校验 + 填 schema 默认 → volatile 引用。用它而不是在
 *  测试里自己合并，才能证明「显式缺省的字段落回底座」这件事仍然只在 schema 一处成立。 */
function resolveRowConfig(row: Record<string, unknown>): Record<string, { get: () => unknown }> {
  // type-escape: 复刻 fiber resolveConfig 的 ~standard.validate 调用：该口不在 schema 的静态类型里，但宿主装载期真的按它合并默认值，故最小接口收口
  const schema = plugin.Config as unknown as {
    "~standard": { validate: (value: unknown) => { issues?: unknown; value: unknown } };
  };
  const result = schema["~standard"].validate(row);

  expect(result.issues).toBeUndefined();

  return result.value as Record<string, { get: () => unknown }>;
}

/**
 * 复刻宿主 packages/settings/settings/src/schema.ts 的 volatileForm()：
 * 「自身标了 volatile」或「是 object 且子树里有可编辑字段」的字段才进表单。
 * @returns 顶层 object 时给表单字段名清单；叶子可编辑时给 []；
 *  null = 该子树没有任何可编辑字段 → 宿主 describe() 会整条跳过本条目
 *  （settings/src/index.ts），写入则抛 `has no volatile fields`（同文件）。
 *  （用 null 而不是 undefined 表「没有」：本仓 lint 的 consistent-return 配了
 *  `treatUndefinedAsUnspecified`，`return undefined` 记作无值返回、与 `return []` 冲突。）
 */
function volatileFormOf(node: SchemaNode): string[] | null {
  if (node.meta?.["volatile"] === true) {
    return [];
  }
  if (node.type !== "object") {
    return null;
  }
  const kept = Object.entries(node.dict ?? {}).flatMap(([key, child]) =>
    volatileFormOf(child) === null ? [] : [key],
  );
  return kept.length === 0 ? null : kept;
}

/** cordis.patch.yml 里的裸条目 id —— 0.1.7 的 settings 命名空间就是它。
 *  读文件而不是抄常量：卡片/端点/命名空间三处都按它对齐，写死会让测试与包体漂移。 */
function patchEntryId(): string {
  const yml = readFileSync(fileURLToPath(new URL("../cordis.patch.yml", import.meta.url)), "utf8");
  const ids = Array.from(
    yml.matchAll(/^\s*-\s+id:\s*(?<id>\S+)\s*$/gmu),
    (row) => row.groups?.["id"] ?? "",
  );
  if (!ids.includes("dsh-plugin-shared")) {
    throw new Error("shared 供应行必须使用固定 id");
  }
  const id = ids.find((candidate) => candidate !== "" && candidate !== "dsh-plugin-shared");
  if (typeof id !== "string" || id.length === 0) {
    throw new Error("cordis.patch.yml 里没有本包只写 `- id:` 的条目");
  }
  return id;
}

/** 默认的现场读取替身：本文件绝大多数用例只关心命令构造和输出的契约，不该被「这台机器
 *  装没装 ocr」这件事左右。前置短路那一档由专门的用例显式注入 `none` 来验。 */
const presentProbe: OcrAvailabilityProbe = () => ({
  source: "bundled",
  path: "/fake/node_modules/@alibaba-group/open-code-review/bin/ocr.js",
  channel: "npm",
});

/** 前置短路那一档的现场读取替身：两条路都没有候选。 */
const noneProbe: OcrAvailabilityProbe = () => ({ source: "none" });

/** PATH 命中那一档的现场读取替身：随包入口不在，PATH 上有候选。 */
const pathProbe: OcrAvailabilityProbe = () => ({
  source: "path",
  path: "/usr/local/bin/ocr",
  channel: "unknown",
});

function applyPlugin(host: FakeHost, probe: OcrAvailabilityProbe = presentProbe): void {
  // oxfmt-ignore
  (
    // type-escape: applyWithProbe 的形参是真实宿主类型（Context/Fiber），而用例手里是 FakeHost 替身；要把三参签名整体收成 unknown 形参，这是本文件唯一的按位置绕开宿主类型的入口
    applyWithProbe as unknown as (
      ctx: unknown,
      config: unknown,
      availability: OcrAvailabilityProbe,
    ) => void
  )(host, liveConfig(host), probe);
}

/** 自建一个「部署级字段已落定」的宿主：`ocrSandbox`/`ocrConfigPath` 是装载期定值，
 *  必须先写进 `settingsValue` 再 apply，否则 liveConfig 快照到的还是 schema 默认值。
 *  刻意不复用外层 beforeEach 那份宿主（它的部署值已经由 schema 默认值定死了）。 */
function makeSandboxHost(
  ocrSandbox: string,
  sandboxMode: string | undefined,
  ocrConfigPath?: string,
): FakeHost {
  const sandboxHost = makeHost();
  sandboxHost.settingsValue["ocrSandbox"] = ocrSandbox;
  if (ocrConfigPath !== undefined) {
    sandboxHost.settingsValue["ocrConfigPath"] = ocrConfigPath;
  }
  sandboxHost.shell.sandboxMode = sandboxMode;
  applyPlugin(sandboxHost);
  return sandboxHost;
}

/** 在 POSIX 判定下跑一段：`inherit` + `workspace-write` 的接线用例要验「放行根交下去了」，
 *  而判定层在 Windows 上会先拒绝这一档（rc.2 起放行根不下发给受限进程）。Windows CI 上
 *  因此把宿主平台钉成 POSIX——这条用例验的是接线，平台判据由 test/sandbox-policy.test.ts 钉。 */
async function onPosix<Result>(body: () => Promise<Result>): Promise<Result> {
  pinPlatform("linux");
  try {
    return await body();
  } finally {
    restorePlatform();
  }
}

/** brew 那条装法命令的原文（多处断言共用）。 */
const BREW_INSTALL = "brew install open-code-review";
/** `ocr version` 跑通且与核对版本同版那份回执。 */
const VERSION_OK_OUT = `open-code-review ${EXPECTED_OCR_CLI_VERSION} darwin/arm64\n`;

/**
 * 装载期自检开着、且版本探测交出 `versionOut` 的宿主：apply 里只有这一次 `ocr version`
 * 调用（上游端点不在装载期验），所以脚本队列只喂一条。
 * 版本核对相关的用例共用它，队列里剩下的余量留给工具调用本身。
 */
async function hostWithMeasuredVersion(versionOut: string): Promise<FakeHost> {
  const host = makeHost();
  host.settingsValue["startupVerify"] = true;
  // 装载期只跑版本测量：这里只留它消费的那条脚本。
  host.shell.scripts.push({ exitCode: 0, stdoutText: versionOut });
  applyPlugin(host);
  await settledTick();
  return host;
}

function toolOf(host: FakeHost, name: string): FakeTool {
  const found = host.registeredTools.find((tool) => tool.name === name);
  if (found === undefined) {
    throw new Error(`tool not registered: ${name}`);
  }
  return found;
}

/** 工具注册项的 output schema（canonical 输出契约的钉子用）。 */
function outputSchemaOf(host: FakeHost, name: string): Record<string, unknown> {
  return toolOf(host, name).output.schema;
}

/** host.ts 的 ToolExec 投影（官方 `ToolRunContext` 的 signal/agent 两处）。
 *  从 `ocrRepo` 的参数位取类型，而不是在测试里再抄一份执行上下文形状——抄了就又会漂。 */
type HostExec = Parameters<typeof ocrRepo>[1];

/** 执行上下文替身：`agent` 给的是官方契约之外的脏数据（null、缺 session / 缺 header 的半装配）。 */
function fakeExec(signal: AbortSignal, agent: unknown): HostExec {
  return { signal, agent } as HostExec;
}

function makeExec(cwd?: string, sessionId?: string): HostExec {
  if (sessionId !== undefined) {
    return {
      signal: new AbortController().signal,
      agent: { session: { id: sessionId, header: cwd === undefined ? {} : { cwd } } },
    } as HostExec;
  }
  return {
    signal: new AbortController().signal,
    agent: cwd === undefined ? {} : { session: { header: { cwd } } },
  } as HostExec;
}

/** 把一个会话登记成活 Agent（owner 校验用），并返回该会话的 exec。 */
function ownExec(host: FakeHost, sessionId: string, cwd?: string): HostExec {
  host.agents.set(sessionId, new Context());
  return makeExec(cwd, sessionId);
}

/**
 * 起 count 条后台评审（并发起是安全的：容量闸只管活的，count <= 10）。
 */
async function startBackgroundRuns(host: FakeHost, count: number): Promise<string[]> {
  const before = new Set(host.jobs.list().map((job) => String(job.id)));
  const runs: Promise<unknown>[] = [];
  for (let index = 0; index < count; index += 1) {
    runs.push(toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec()));
  }
  await Promise.all(runs);
  return host.jobs
    .list()
    .map((job) => String(job.id))
    .filter((id) => !before.has(id));
}

/**
 * 把 `procs[from..]` 全部自然落定。`settle()` 是同步的、注册表的落定链全是微任务
 * ⇒ 整批只需一次宏任务，不必一条条等。
 * @param host 宿主替身
 * @param from procs 的下标起点
 * @returns {Promise<void>}
 */
async function settleBackgroundRuns(host: FakeHost, from: number): Promise<void> {
  for (const proc of host.shell.procs.slice(from)) {
    proc.settle();
  }
  await settledTick();
}

// ── 顶层 describe 与文件级钩子 ────────────────────────────────────────────
//
// 下面三条钩子（沙箱复位 / mock 进程结算 / 临时 home 清理）对整个文件生效，而
// vitest(require-top-level-describe) 要求钩子必须在 describe 里，故本文件的全部
// suite 收进同一层 describe（钩子的作用域与顺序因此不变）。
const REVIEW_JSON = JSON.stringify({
  status: "success",
  session_id: "sess-1",
  summary: { files_reviewed: 2, comments: 1, total_tokens: 900, elapsed: "12s" },
  comments: [
    {
      path: "src/a.ts",
      content: "空指针风险",
      start_line: "42",
      end_line: 44,
      category: "bug",
      severity: "critical",
    },
  ],
});

/** review/scan `--preview` 交回的 model.Preview 本身（键 files，不是摘要对象）。 */
const PREVIEW_JSON = JSON.stringify({
  files: [
    { path: "src/a.ts", status: "modified", insertions: 2, deletions: 1, will_review: true },
    {
      path: "src/a.test.ts",
      status: "modified",
      insertions: 1,
      deletions: 0,
      will_review: false,
      exclude_reason: "default_path",
    },
  ],
  total_insertions: 3,
  total_deletions: 1,
  total_files: 2,
  reviewable_count: 1,
  excluded_count: 1,
});

/** session compare 的四桶回执（键名按 CLI 的 CompareResult）。 */
const COMPARE_JSON = JSON.stringify({
  before: { session_id: "b", review_mode: "range", range: "main..x" },
  after: { session_id: "a", review_mode: "range", range: "main..x" },
  new: [
    {
      path: "src/new.ts",
      content: "new issue",
      start_line: 1,
      end_line: 1,
      category: "bug",
      severity: "high",
    },
  ],
  persisting: [],
  resolved: [
    {
      path: "src/old.ts",
      content: "fixed",
      start_line: 2,
      end_line: 2,
      category: "bug",
      severity: "medium",
    },
  ],
  not_reviewed: [],
});

/** 失败覆盖度样本：`failed` 里一条真实的预算失败条目（多处用例共用同一形状）。 */
const FAILED_ITEM_BUDGET = {
  path: "src/b.ts",
  classification: "budget",
  reason: "token budget",
};

describe("host.ts（工具注册 + 7 个工具的执行路径 + 10 条 ocrReview Remote 方法）", () => {
  // ── 沙箱复位（每个用例只清外部 ocr CLI 的配置；宿主侧已无文件）────────────────

  beforeEach(() => {
    rmSync(OCR_CONFIG, { force: true });
    rmSync(`${OCR_CONFIG}.bak`, { force: true });
    // 官方件写的临时名是 `<目标>.<随机 hex>.tmp`、锁名是 `<目标>.lock`，都不是固定后缀，
    // 所以按前缀清扫整目录里的兄弟文件：一次中途崩溃留下的残骸否则会跨用例存在，
    // 而锁残骸会让后续写入等满 2s 才失败（假失败）。
    const dir = path.dirname(OCR_CONFIG);
    if (existsSync(dir)) {
      for (const name of readdirSync(dir)) {
        if (
          name.startsWith(`${path.basename(OCR_CONFIG)}.`) &&
          (name.endsWith(".tmp") || name.endsWith(".lock"))
        ) {
          rmSync(`${dir}/${name}`, { force: true });
        }
      }
    }
  });

  /**
   * 每条用例离场时把它做过的 mock 进程全部落定。
   *
   * 为什么必须有这一位：官方注册表的周期泵只在**名册里有活作业**时按 `pumpPollMs` 自续
   * （本仓的测试替身是 25 毫秒），而「兜底 deadline」那条用例要 `vi.useFakeTimers()` 之后一次性推进
   * 2 小时。别条用例留下的活作业，它的泵**正好在假时间窗里重新挂上**时就会被当成那条用例
   * 自己的拍白刷掉整段假时间窗；挂不挂上看调度 ⇒ 整文件耗时跳档甚至判超时
   * （本机实测）。用例里的断言都在落定之前跑完，这一项不改变判断，只负责收尾。
   */
  afterEach(async () => {
    for (const one of HOSTS.splice(0)) {
      for (const proc of one.shell.procs) {
        proc.settle();
      }
    }
    await settledTick();
  });

  afterAll(() => {
    rmSync(HOME, { recursive: true, force: true });
  });

  // ── 工具注册 ──────────────────────────────────────────────────────────────────

  describe("apply 的注册", () => {
    it("登记页面策略、7 个工具、技能条目与 Remote 服务", () => {
      const host = makeHost();
      applyPlugin(host);

      // 0.1.7 隐式注册：本包不再向 settings 登记命名空间，只登记一次页面策略
      // （{ auto: false } = 自带卡片，别让宿主再生成一份自动页）。
      expect(host.configureCalls).toHaveLength(1);
      expect(host.configureCalls[0]?.presentation).toStrictEqual({ auto: false });
      expect(host.configureCalls[0]?.owner).toBe(host.fiber);
      expect(host.registeredTools.map((tool) => tool.name).toSorted()).toStrictEqual([
        "ocr_delegate_preview",
        "ocr_delegate_rule",
        "ocr_llm",
        "ocr_review",
        "ocr_rules_check",
        "ocr_scan",
        "ocr_session",
      ]);
      expect(host.sections).toHaveLength(1);
      expect(host.sections[0]?.order).toBe(1555);
      expect(host.registeredRoutes, "HTTP 数据面已迁到官方 Remote").toStrictEqual([]);
      // Remote 的读取接口无条件上线：它存不存在只由 apply 决定，和 webServer 到不到位无关。
      expect(host.provided.has(OCR_REMOTE_NAMESPACE)).toBe(true);
      // 路由**全文**不是丢了，而是搬进虚拟 skill：常驻提示词只剩摘要。
      expect(host.skillsRegistered).toHaveLength(1);
      // 名字的字面量由 test/skill.test.ts 钉住；这里只验「注册的是本包那枚 skill」。
      expect(host.skillsRegistered[0]?.name).toBe(SKILL_NAME);
      expect(host.skillsRegistered[0]?.content).toBe(MESSAGES.zh.routingText);
      expect(host.sections[0]?.text).toBe(MESSAGES.zh.routingSummary);
    });

    it("宿主没装 skill 服务时照常装配（可选依赖，不进 inject）", () => {
      const host = makeHost({ skills: false });
      applyPlugin(host);

      expect(host.skillsRegistered).toStrictEqual([]);
      // 摘要段与七个工具一个都不能少：缺 skill 服务只意味着「全文按需加载不了」。
      expect(host.sections).toHaveLength(1);
      expect(host.sections[0]?.text).toBe(MESSAGES.zh.routingSummary);
      expect(host.registeredTools).toHaveLength(7);
    });

    it("七个工具都声明并发分类器，且只有 ocr_session 判不安全", () => {
      // 期望表独立写死（不从实现派生）：rc.2 起宿主按 `isConcurrencySafe` 决定同批工具
      // 串行还是并行，**只认恰好 true**；未声明一律 exclusive。所以「声明了没有」与
      // 「声明成什么」是两件事，这里两件都盯。
      // 判据是「并行会不会改变可观察结果」：review/scan 各自用 mkdtempSync 的私有临时目录、
      // finally 回收；preview/rule/rules_check/llm 只读规则与配置、不起 LLM 会话；
      // 唯有 ocr_session 会写 ~/.opencodereview/sessions/<repo>/<id>.jsonl，同 repo 的两次
      // 调用共用父目录而写入端用 O_TRUNC ⇒ 并行会截断前一次正在写的记录。
      const expected = new Map<string, boolean>([
        ["ocr_review", true],
        ["ocr_scan", true],
        ["ocr_delegate_preview", true],
        ["ocr_delegate_rule", true],
        ["ocr_rules_check", true],
        ["ocr_llm", true],
        ["ocr_session", false],
      ]);
      const host = makeHost();
      applyPlugin(host);
      for (const [name, safe] of expected) {
        const classifier = toolOf(host, name).isConcurrencySafe;

        expect(classifier, `${name} 没声明 isConcurrencySafe`).toBeTypeOf("function");
        // 宿主按调度阶段的入参调它：分类器必须吃任意入参而不抛错，返回反布尔就退回串行。
        expect(classifier?.({}), `${name} 的分类器结果`).toBe(safe);
      }

      // 反向钉子：把上面那张表当成全集核对，工具面多一个少一个这里就红。
      expect(host.registeredTools.map((tool) => tool.name).toSorted()).toStrictEqual(
        [...expected.keys()].toSorted(),
      );
    });

    it("七个工具都声明调用态卡片，且参数不是对象时也画得出来", () => {
      const host = makeHost();
      applyPlugin(host);
      const names = [
        "ocr_review",
        "ocr_scan",
        "ocr_delegate_preview",
        "ocr_delegate_rule",
        "ocr_session",
        "ocr_rules_check",
        "ocr_llm",
      ];
      for (const name of names) {
        const presenter = toolOf(host, name).presentCall;

        expect(presenter, `${name} 没声明 presentCall`).toBeTypeOf("function");
        expect(presenter?.({ repo: "/tmp/repo" })?.card, `${name} 的卡片类型`).toBe("generic");

        // 宿主把模型交的 arguments 原样递进来：顶层可能不是对象，那时也必须给出标题
        // 而不是抛——画不出卡片比画得朴素代价大得多。
        for (const bogus of [null, [], "text", 42]) {
          expect(
            presenter?.(bogus)?.title,
            `${name} 面对 ${JSON.stringify(bogus)} 应回落工具名`,
          ).toBe(name);
        }
      }

      // 反向钉子：卡片表就是全集。
      expect(host.registeredTools.map((tool) => tool.name).toSorted()).toStrictEqual(
        names.toSorted(),
      );
    });

    it("七个工具的工具级墙钟是兜底天花，不是 OCR 的时长预算", () => {
      // 期望值独立写死（不从实现派生）。
      //
      // foregroundWaitMinutes 非 0 时本包使用 onExpiry: "none" 和自管截止
      // （lib/run-scope.ts 的 runExpiry），不依赖宿主 shell 的命令超时；大型仓库的
      // 全仓扫描可能持续较久。工具级超时若按普通短命令上限设置，可能在正常长审查中途
      // 终止调用，使本包的超时归因无法返回。
      //
      // 因此这里只保留一个足以避免永久挂死、又不参与正常时长判断的兜底值。
      const FLOOR = 1 * 60 * 60_000;
      const host = makeHost();
      applyPlugin(host);
      const names = [
        "ocr_review",
        "ocr_scan",
        "ocr_delegate_preview",
        "ocr_delegate_rule",
        "ocr_session",
        "ocr_rules_check",
        "ocr_llm",
      ];
      for (const name of names) {
        const declared = toolOf(host, name).timeoutMs;

        expect(declared, `${name} 没声明 timeoutMs`).toBeTypeOf("number");
        expect(Number.isFinite(declared) && (declared ?? 0) > 0, `${name} 的预算非正`).toBe(true);
        expect(declared ?? 0, `${name} 的兜底天花太小，会掐掉正常的长审查`).toBeGreaterThanOrEqual(
          FLOOR,
        );
      }

      // 反向钉子：预算表就是全集。
      expect(host.registeredTools.map((tool) => tool.name).toSorted()).toStrictEqual(
        names.toSorted(),
      );
    });

    it("行 config 的 undefined 字段落回 schema 默认（0.1.6 内置底座的等价）", () => {
      // 0.1.7 里这层合并已归 cordis 装载期（fiber.ts resolveConfig 用导出的 Config 校验
      // 并填默认），插件只读引用。旧断言盯的是「插件把行 config 合进 BUILTIN_BASE 后交给
      // settings.register 的那份 base」，现在盯的是**真解析**出来的引用当前值。
      const resolved = resolveRowConfig({ effort: "high", language: undefined, maxComments: 3 });

      expect(resolved["effort"]?.get()).toBe("high");
      expect(resolved["maxComments"]?.get()).toBe(3);
      expect(resolved["foregroundWaitMinutes"]?.get()).toBeUndefined();
      expect(resolved["ocrConfigPath"]?.get()).toBeUndefined();
    });

    it("无 webServer 服务时不注册宿主 HTTP 路由（工具、技能与 Remote 照常）", () => {
      const host = makeHost({ webServer: false });
      applyPlugin(host);

      expect(host.registeredTools).toHaveLength(7);
      expect(host.registeredRoutes).toHaveLength(0);
    });

    it("remote 的读取接口没有 webServer 也上线，providers 用 apply 交进去的那组依赖", async () => {
      const host = makeHost({ webServer: false });
      applyPlugin(host);
      const service = host.provided.get(OCR_REMOTE_NAMESPACE) as
        | { providers: () => Promise<Record<string, unknown>> }
        | undefined;

      expect(service).toBeDefined();

      const body = await service?.providers();

      expect(body?.["ok"]).toBeUndefined();
      expect(Array.isArray(body?.["providers"])).toBe(true);
      // 读取接口不再下发会话内的 token：卡片走官方网关，鉴权由网关负责。
      expect(body !== undefined && "csrf" in body).toBe(false);
    });

    it("宿主的服务缺一个就抛（这个检查名副其实，不会运行到一半才崩）", () => {
      const baseHost = makeHost();
      applyPlugin(baseHost);
      const missingGet = { ...baseHost } as Record<string, unknown>;
      delete missingGet["get"];

      expect(() => {
        // type-escape: 删掉 get 之后的对象已不是 FakeHost（该成员必填），而装载期守卫要认的正是运行时缺 get 这一档——不逃逸就造不出这个负例
        applyPlugin(missingGet as unknown as FakeHost);
      }).toThrow(/缺少所需的/u);

      const brokenShell = { ...baseHost, shell: { resolve: baseHost.shell.resolve } };

      expect(() => {
        // type-escape: shell 只剩 resolve 的残缺对象在类型上不成立（execute 必填），它正是守卫要当场拒掉的形状
        applyPlugin(brokenShell as unknown as FakeHost);
      }).toThrow(/缺少所需的/u);

      // settings 只够 configure 不够 describe：provider 清单与 locale 这条官方通道直接
      // 没有，守卫必须在装载期就说清楚，而不是等卡片打开后显示空列表。
      const noDescribe = { ...baseHost, settings: { configure: baseHost.settings.configure } };

      expect(() => {
        // type-escape: settings 只留 configure ⇒ describe 缺席，类型上已不是 FakeHost；这条负例验的就是守卫当场点名缺 describe
        applyPlugin(noDescribe as unknown as FakeHost);
      }).toThrow(/缺少所需的/u);

      // 缺 configure 同样当场拒：页面策略登记不上，宿主会替本包再生成一份自动表单页。
      const noConfigure = { ...baseHost, settings: { describe: baseHost.settings.describe } };

      expect(() => {
        // type-escape: settings 只留 describe ⇒ configure 缺席，同样只能经 unknown 交给守卫验证拒绝
        applyPlugin(noConfigure as unknown as FakeHost);
      }).toThrow(/缺少所需的/u);

      // 缺 inject：页面策略那条 effect 挂不上（守卫里点名了它，就必须当场拒）。
      const missingInject = { ...baseHost } as Record<string, unknown>;
      delete missingInject["inject"];

      expect(() => {
        // type-escape: 删掉 inject 的宿主在类型上不成立（FakeHost 必填），这一档验的就是装载期点名缺 inject
        applyPlugin(missingInject as unknown as FakeHost);
      }).toThrow(/缺少所需的/u);
      expect(() => {
        // type-escape: 空对象冒充宿主：类型层不允许，运行期守卫必须回可读的缺少所需而不是在属性访问上崩
        applyPlugin({} as unknown as FakeHost);
      }).toThrow(/缺少所需的/u);
      expect(() => {
        // type-escape: null 冒充宿主同样只能经 unknown 传入，判据是守卫给出可读错而非 TypeError
        applyPlugin(null as unknown as FakeHost);
      }).toThrow(/缺少所需的/u);
    });
  });

  // ── 隐式注册验收：volatileForm(Config) 的字段集 = 设置卡的可编辑字段集 ──
  //
  // 为什么单独要这一条：当前宿主的命名空间与可编辑字段都是**从 schema 反推**的，漏写一个
  // `.volatile()` 不会报错，只会让那一项从设置卡上**静默消失**（宿主 describe() 只投影
  // volatileForm 的结果）；全漏则整条被跳过（settings/index.ts）、写入抛
  // `has no volatile fields`（同文件）。这类退化在本文件其它用例里全绿——它们改的是
  // host.settingsValue，测试替身根本不看 schema 的 meta。只有按宿主的同一条判断回头看 schema
  // 才拦得住。
  //
  // ⚠ 它能拦住的：字段级 volatile 漏标/多标、字段名漂移、条目 id 与 schema 不同源。
  // 它**拦不住**的（仍靠真实宿主启动或人工核对）：
  //   1. 行 id 接线 —— 命名空间取的是 profile 条目 `options.id`，即 ~/.dsh 里那份**已装配
  //      的** profile 文档，本包 cordis.patch.yml 只是它的来源；profile 被手工改过、或
  //      别处也 insert 了同名条目时，这里断言的 id 与实际 ns 依然会错开。
  //   2. `fiber.runtime.Config` —— 宿主读的是装载后 runtime 上那份 Config
  //      （settings/index.ts `'toJSON' in schema` 才算数）。本包导出的是同一个对象
  //      引用，但"cordis 真的把它挂上了 runtime"这一步不在单测射程内。
  describe("隐式注册验收", () => {
    it("命名空间 = cordis.patch.yml 的条目 id", () => {
      expect(patchEntryId()).toBe(PLUGIN_ENTRY_ID);
    });

    it("schema 逐字段默认 = 0.1.6 交给 register 的内置底座", () => {
      // 0.1.7 删了 settings.register(ns, schema, { base })：默认值改由 schema 自己带
      // （cordis 装载期用同一份 schema 填默认，fiber.ts resolveConfig）。少一个默认就会
      // 在真实宿主上变样，故逐字段对齐旧 BUILTIN_BASE。
      expect(schemaDefaults()).toStrictEqual({
        effort: "auto",
        language: "中文",
        autoVerify: true,
        maxComments: 12,
        // 新字段不写 schema 默认：undefined 才能让旧设置名作为迁移值被读到。
        // 运行期 undefined 与 0 都表示「请求宿主上限」，卡片显示 0。
        foregroundWaitMinutes: undefined,
        // 0.1.22 及更早的旧名，保留供迁移读取；非 volatile，不进设置卡。
        timeoutMinutes: undefined,
        // 路径**不给**默认：内置底座一旦写死绝对路径就又回到「作者机器布局」。
        ocrConfigPath: undefined,
        // 部署级那一组：llmTestTimeoutMs / stdoutMaxBytes 与原常量同值，
        // ocrBackgroundMaxMs 的默认改成 0（没有兜底窗口）。
        // 这里手写字面值而不引 host.ts 的常量——引常量就成了自证，常量改了该先红。
        llmTestTimeoutMs: 90_000,
        ocrBackgroundMaxMs: 0,
        stdoutMaxBytes: 400_000,
        // 装载期版本测量默认开（只读本地 CLI，不联网）。
        startupVerify: true,
        // 装载期自检只量本地 CLI 版本，不碰 provider 接口（端点检查归「测试连接」/autoVerify）。
        // 自动更新默认不抑制：维持被封装 CLI 的既有行为，要关是部署的决定。
        ocrNoAutoUpdate: false,
        // 装法默认两条都给：替他选装法是部署的决定，不是本包的偏好。
        ocrInstallHint: "both",
        // 1 小时：兜底天花，不是 OCR 的预算（理由见上面「七个工具的工具级墙钟」那条用例）。
        // 手写字面值，不引常量——期望值一旦引用实现，实现改了它就跟着改，等于没断言。
        toolTimeoutMs: 3_600_000,
        // 围栏默认 full：0.1.14 起每个 ocr 子进程都请求 danger-full-access，换默认
        // 会静默改变既有部署的权限面（要收窄是部署显式写 inherit 的决定）。
        ocrSandbox: "full",
        // scan 深度五位的默认全是「0 / false = 交回 OCR 自己的模板默认」：
        // 本插件不替它选一套更浅或更深的算法，部署没要求就一个 flag 都不多传。
        scanMaxTokens: 0,
        scanConcurrency: 0,
        scanMaxTools: 0,
        scanNoDedup: false,
        scanNoPlan: false,
      });
    });

    it("ocrConfigPath 无默认：undefined 哨兵不被默认值永久掩掉", () => {
      const field = configDict()["ocrConfigPath"];

      expect(field?.meta?.["default"]).toBeUndefined();
      expect(field?.meta?.["volatile"]).toBe(true);
    });

    it("volatileForm(Config) 的字段集恰为八项可编辑字段", () => {
      // type-escape: volatileFormOf 吃的是 schema 的运行期形状（dict/meta），Schemastery 公开类型不暴露 dict，故与 configDict 同法收成 SchemaNode
      const form = volatileFormOf(plugin.Config as unknown as SchemaNode);

      expect(form).not.toBeNull();
      expect(form?.toSorted()).toStrictEqual(EDITABLE);
      // Config 的字段全集 = 八个 volatile 配置字段 + 部署值 + 旧设置名迁移位；
      // 部署值和旧设置名不进设置卡表单。provider/model 属于 Remote 表单，不在这里。
      expect(Object.keys(configDict()).toSorted()).toStrictEqual(
        [...EDITABLE, ...DEPLOYMENT, ...LEGACY].toSorted(),
      );
    });
  });

  describe("define 的入参闸与必填闸", () => {
    let host: FakeHost;

    beforeEach(() => {
      host = makeHost();
      applyPlugin(host);
    });

    it("非对象入参当场拒绝（不静默跑一次真实评审）", async () => {
      const review = toolOf(host, "ocr_review");

      await expect(review.execute(null, makeExec("/tmp"))).rejects.toThrow(/必须是 JSON 对象/u);
      await expect(review.execute(["repo"], makeExec("/tmp"))).rejects.toThrow(/array/u);
      expect(host.shell.resolveCalls).toHaveLength(0);
    });

    it("parameters.required 缺项即拒，且不带任何副作用", async () => {
      const rule = toolOf(host, "ocr_delegate_rule");

      await expect(rule.execute({}, makeExec("/tmp"))).rejects.toThrow(/缺少必填参数 paths/u);
      expect(host.shell.resolveCalls).toHaveLength(0);
    });

    it("requiredKeys 只接受字符串数组形态", () => {
      expect(requiredKeys({ required: ["a"] }, zh)).toStrictEqual(["a"]);
      expect(requiredKeys({}, zh)).toStrictEqual([]);
      expect(() => requiredKeys({ required: "a" }, zh)).toThrow(/必须是字符串数组/u);
      expect(() => requiredKeys({ required: [1] }, zh)).toThrow(/元素必须是字符串/u);
    });

    it("output schema 与 render 一致（pretty-print 的正常分支和三条退化后的兜底都覆盖到）", () => {
      const { render } = toolOf(host, "ocr_review").output;

      // canonical 值直返后 ocr_review 的根是四分支 oneOf：后台回执 / 摘要对象 / 文件预览 / 解析失败字符串。
      expect(toolOf(host, "ocr_review").output.schema["oneOf"]).toHaveLength(4);
      // 正常分支：能 JSON 化的结构化值按两层缩进 pretty-print 成 model-facing 文本（不是 String(value)）。
      expect(render({}, { jobId: "j-1", files: ["a.ts"] })[0]?.text).toBe(
        '{\n  "jobId": "j-1",\n  "files": [\n    "a.ts"\n  ]\n}',
      );
      expect(render({}, undefined)[0]?.text).toBe("undefined");

      const circular: Record<string, unknown> = {};
      circular["self"] = circular;

      expect(render({}, circular)[0]?.text).toBe("[object Object]");

      const unrenderable = {
        toString() {
          throw new Error("nope");
        },
      };
      Object.defineProperty(unrenderable, "boom", {
        enumerable: true,
        get() {
          throw new Error("boom");
        },
      });

      expect(render({}, unrenderable)[0]?.text).toBe("[unrenderable value]");
    });

    it("七个工具各自声明真实的 output schema（canonical 直返，不再是统一 {text}）", () => {
      // review / scan：oneOf[后台回执对象, 摘要对象, 文件预览对象, 解析失败字符串]；两个工具共用同一份。
      const reviewBranches = outputSchemaOf(host, "ocr_review")["oneOf"] as Record<
        string,
        unknown
      >[];

      expect(reviewBranches).toHaveLength(4);
      expect(reviewBranches[2]).toMatchObject({ type: "object" });
      expect(reviewBranches[3]).toStrictEqual({ type: "string" });

      const receiptProps = (reviewBranches[0] as { properties: Record<string, unknown> })
        .properties;

      expect(Object.keys(receiptProps).toSorted()).toStrictEqual([
        "jobId",
        "mode",
        "polling",
        "processStatus",
        "repo",
        "started",
        "tool",
      ]);

      const summaryRequired = (reviewBranches[1] as { required: string[] }).required;

      expect(summaryRequired).toContain("topComments");
      expect(outputSchemaOf(host, "ocr_scan")["oneOf"]).toStrictEqual(reviewBranches);
      // preview / rule 是两分支 oneOf（对象 / 解析失败字符串）。
      expect(outputSchemaOf(host, "ocr_delegate_preview")["oneOf"]).toHaveLength(2);
      expect(outputSchemaOf(host, "ocr_delegate_rule")["oneOf"]).toHaveLength(2);

      // session：raw 字符串、结构化投影对象或 compare 结构化对象。
      const session = outputSchemaOf(host, "ocr_session")["oneOf"] as Record<string, unknown>[];

      expect(session).toHaveLength(3);
      expect(
        Object.keys((session[0] as { properties: object }).properties).toSorted(),
      ).toStrictEqual(["hint", "sessionOutput"]);
      expect(
        Object.keys((session[1] as { properties: object }).properties).toSorted(),
      ).toStrictEqual(["hint", "sessionOutput"]);
      expect(
        (session[1] as { properties: { sessionOutput: { type: string } } }).properties.sessionOutput
          .type,
      ).toBe("object");
      expect((session[2] as { required: string[] }).required).toContain("persisting");
    });
  });

  // ── repo 解析 ───────────────────────────────────────────────────────────────

  describe("ocrRepo / sessionHeaderCwd 回落", () => {
    it("显式绝对路径优先，缺省回落到会话工作区", () => {
      expect(ocrRepo({ repo: "/explicit" }, makeExec("/session"), zh)).toBe("/explicit");
      expect(ocrRepo({}, makeExec("/session"), zh)).toBe("/session");
      expect(ocrRepo({ repo: "  " }, makeExec("/session"), zh)).toBe("/session");
    });

    it("活目录优先于 header 快照；活值非法时回落快照", () => {
      const { signal } = new AbortController();
      const snapshot = { session: { header: { cwd: "/snapshot" } } };
      const live = fakeExec(signal, {
        ...snapshot,
        ctx: { get: () => ({ get: () => "/live" }) },
      });

      expect(ocrRepo({}, live, zh)).toBe("/live");

      const empty = fakeExec(signal, {
        ...snapshot,
        ctx: { get: () => ({ get: () => "" }) },
      });

      expect(ocrRepo({}, empty, zh)).toBe("/snapshot");

      const nonString = fakeExec(signal, {
        ...snapshot,
        ctx: { get: () => ({ get: () => 42 }) },
      });

      expect(ocrRepo({}, nonString, zh)).toBe("/snapshot");

      // 服务只递来空壳（get 缺席）也是合法形状，但给不出活值 ⇒ 回落 header。
      const shapeOnly = fakeExec(signal, {
        ...snapshot,
        ctx: { get: () => ({}) },
      });

      expect(ocrRepo({}, shapeOnly, zh)).toBe("/snapshot");
    });

    it("无显式值且会话缺位/非字符串/非绝对 ⇒ 抛错要求显式传入", () => {
      expect(() => ocrRepo({}, makeExec(), zh)).toThrow(/repo 必填/u);
      expect(() => ocrRepo({}, makeExec("relative/path"), zh)).toThrow(/绝对路径/u);

      const headerless = fakeExec(new AbortController().signal, { session: {} });

      expect(() => ocrRepo({}, headerless, zh)).toThrow(/repo 必填/u);

      const nullAgent = fakeExec(new AbortController().signal, null);

      expect(() => ocrRepo({}, nullAgent, zh)).toThrow(/repo 必填/u);
    });
  });

  // ── review 工具 ─────────────────────────────────────────────────────────────

  describe("会话根归一化：review 与 ocr_session 必须落在同一个根", () => {
    // 模型给的 monorepo 子目录，与它对应的 git 顶层。
    const MONO_SUB = "/mono/pkg/foo";
    const MONO_TOP = "/mono";
    // 这一组里有一条真实盘符的软链用例；Windows 上不能桩 linux，否则 assertAbsoluteRoot
    // 会按 POSIX 分支拒掉 C:\…。其余用例用 /mono 字面量，两种平台语义下同形。
    const realPlatform = Object.getOwnPropertyDescriptor(process, "platform");
    const pretendPosix = realPlatform?.value !== "win32";
    let host: FakeHost;

    beforeEach(() => {
      if (pretendPosix) {
        Object.defineProperty(process, "platform", { value: "linux", configurable: true });
      }
      host = makeHost();
      applyPlugin(host);
    });

    afterEach(() => {
      if (pretendPosix) {
        Object.defineProperty(process, "platform", realPlatform ?? {});
      }
    });

    it("monorepo 子目录 ⇒ 两侧都提升到 git 顶层", async () => {
      // OCR 内部把 review 的 RepoDir 锚定在 git 顶层，会话目录又由 RepoDir 编码而来。
      // 模型给的若是子目录，不归一化就是「review 写进顶层、session 查子目录」，
      // 查询侧命中目录不存在分支、静默返回空（缺陷 1）。
      host.shell.gitTopLevel = MONO_TOP;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: MONO_SUB }, makeExec());
      const reviewWorkdir = host.shell.resolveCalls.at(-1)?.workdir;

      host.shell.scripts.push({ stdoutText: "null" });
      await toolOf(host, "ocr_session").execute({ repo: MONO_SUB }, makeExec());
      const sessionCommand = String(host.shell.resolveCalls.at(-1)?.command);

      expect(reviewWorkdir).toBe(MONO_TOP);
      expect(sessionCommand).toContain(`--repo '${MONO_TOP}'`);
      // 两处都不得回落到模型给的子目录。
      expect(reviewWorkdir).not.toBe(MONO_SUB);
      expect(sessionCommand).not.toContain(MONO_SUB);
    });

    it("ocr_scan 也提升：workdir 用顶层，原目录作为 --path 补回，扫描范围不变", async () => {
      // scan 的会话目录也按 RepoDir 编码（scan.NewAgent 自动建会话）；保留 CWD 会让
      // ocr_session（总按顶层查询）永远列不到子目录发起的 scan。范围改由 --path 保持。
      host.shell.gitTopLevel = MONO_TOP;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_scan").execute({ repo: MONO_SUB, wait: true }, makeExec());
      const scanCall = host.shell.resolveCalls.at(-1);

      expect(scanCall?.workdir).toBe(MONO_TOP);

      const command = String(scanCall?.command);

      expect(command).toContain("--path");
      expect(command).toContain("pkg/foo");
    });

    it("ocr_scan 重基 path/exclude 与 rule：范围与规则仍按原始 repo", async () => {
      const top = mkdtempSync(path.join(tmpdir(), "ocr-scan-top-"));
      const realTop = realpathSync(top);
      const sub = path.join(realTop, "pkg", "foo");
      mkdirSync(sub, { recursive: true });
      writeFileSync(path.join(sub, "rule.json"), "{}");
      try {
        host.shell.gitTopLevel = realTop;
        host.shell.scripts.push({ output: REVIEW_JSON });
        await toolOf(host, "ocr_scan").execute(
          {
            repo: sub,
            path: ["src", "../bar"],
            exclude: ["vendor/**", "/root.lock"],
            rule: "rule.json",
            wait: true,
          },
          makeExec(),
        );
        const call = host.shell.resolveCalls.at(-1);
        const command = String(call?.command);

        expect(call?.workdir).toBe(realTop);
        // 相对 path 重基到顶层；../bar 仍落在顶层内，变成 pkg/bar。
        expect(command).toContain("--path");
        expect(command).toContain("pkg/foo/src,pkg/bar");
        // exclude 与路径同时加同一前缀，doublestar 的匹配语义不变。
        expect(command).toContain("pkg/foo/vendor/**,pkg/foo/root.lock");
        // rule 仍按模型给的原始 repo 解析，不能落到顶层下的同名文件。
        expect(command).toContain(path.join(sub, "rule.json"));
      } finally {
        rmSync(top, { recursive: true, force: true });
      }
    });

    it("ocr_scan 原始目录不在 git 顶层内 ⇒ 不提升，避免改范围", async () => {
      host.shell.gitTopLevel = MONO_TOP;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_scan").execute({ repo: OUTSIDE_REPO, wait: true }, makeExec());
      const scanCall = host.shell.resolveCalls.at(-1);

      expect(scanCall?.workdir).toBe(OUTSIDE_REPO);
      expect(String(scanCall?.command)).not.toContain("--path");
    });

    it("每条 ocr 调用都显式带 danger-full-access：否则会话写不进 ~/.opencodereview", async () => {
      // 回归钉的是**下发给宿主的请求形态**（本文件既有断言一律读 resolveCalls）：
      // 宿主围栏的 workspace-write 只放行 workspaceRoot 与后端临时区，而 ocr 的状态目录
      // 是 $HOME/.opencodereview（在 workspace 之外），漏掉这一栏的后果不是"少个功能"
      // 而是**跑完的评审被丢掉**——同步调用在 finalize session 失败、对外整体报错。
      // 宿主侧确实采纳调用方的值（dsh-bash-sandbox 的 resolve 是
      // `request.sandboxPolicy ?? 默认`，且 execute 对 danger-full-access 直接绕过围栏），
      // 所以这一栏写在这里就够了，插件这边不需要再做任何兜底处理。
      host.shell.gitTopLevel = MONO_TOP;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: MONO_SUB }, makeExec());
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_scan").execute({ repo: MONO_SUB, wait: true }, makeExec());

      // 覆盖 review 与 scan 两条执行路径（前台）；background 那条由 startBackground 另发。
      expect(host.shell.resolveCalls.length).toBeGreaterThanOrEqual(2);

      for (const call of host.shell.resolveCalls) {
        expect(call.sandboxPolicy).toStrictEqual({
          mode: SANDBOX_FULL_ACCESS,
          workspaceRoot: call.workdir,
        });
      }
    });

    it("ocrSandbox=inherit + 执行器 workspace-write：放行 OCR 状态目录与系统临时区", async () => {
      await onPosix(async () => {
        const home = mkdtempSync(path.join(tmpdir(), SANDBOX_HOME_PREFIX));
        try {
          const sandboxHost = makeSandboxHost(
            OCR_SANDBOX_INHERIT,
            SANDBOX_WORKSPACE_WRITE,
            path.join(home, OCR_DIR_NAME, OCR_CONFIG_NAME),
          );
          sandboxHost.shell.scripts.push({ output: REVIEW_JSON });
          await toolOf(sandboxHost, "ocr_review").execute({ repo: "/repo" }, makeExec());

          const call = sandboxHost.shell.resolveCalls.at(-1);

          expect(call?.sandboxPolicy).toStrictEqual({
            mode: SANDBOX_WORKSPACE_WRITE,
            workspaceRoot: call?.workdir,
            // 两根都由插件自己 mkdir+realpath：macOS 的 /var → /private/var 折法在这里生效，
            // 所以期望值不能用 mkdtemp 的原样串。fs/promises 的 realpath 走 libuv 原生实现，
            // Windows 上会把 8.3 短名（RUNNER~1）折成长名，而 realpathSync 的 JS 实现不解短名，
            // 期望值必须用 .native 才与实现同口径。
            additionalWritableRoots: [
              realpathSync.native(path.join(home, OCR_DIR_NAME)),
              realpathSync.native(tmpdir()),
            ],
          });
        } finally {
          rmSync(home, { recursive: true, force: true });
        }
      });
    });

    it("ocrSandbox=inherit + 任意目录 config.json：放行该目录并只注入 OCR_HOME", async () => {
      await onPosix(async () => {
        const root = mkdtempSync(path.join(tmpdir(), SANDBOX_HOME_PREFIX));
        const stateDir = path.join(root, "custom-ocr-state");
        mkdirSync(stateDir, { recursive: true });
        try {
          const sandboxHost = makeSandboxHost(
            OCR_SANDBOX_INHERIT,
            SANDBOX_WORKSPACE_WRITE,
            path.join(stateDir, OCR_CONFIG_NAME),
          );
          sandboxHost.shell.scripts.push({ output: REVIEW_JSON });
          await toolOf(sandboxHost, "ocr_review").execute({ repo: "/repo" }, makeExec());

          const call = sandboxHost.shell.resolveCalls.at(-1);

          expect(call?.sandboxPolicy).toStrictEqual({
            mode: SANDBOX_WORKSPACE_WRITE,
            workspaceRoot: call?.workdir,
            additionalWritableRoots: [realpathSync.native(stateDir), realpathSync.native(tmpdir())],
          });
          expect(String(call?.command)).not.toContain("HOME=");
          expect(call?.env).toMatchObject({ OCR_HOME: stateDir });
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });
    });

    it("ocrSandbox=inherit 的后台作业同样带放行根（策略在 startBackground 期解析）", async () => {
      await onPosix(async () => {
        const home = mkdtempSync(path.join(tmpdir(), SANDBOX_HOME_PREFIX));
        try {
          const sandboxHost = makeSandboxHost(
            OCR_SANDBOX_INHERIT,
            SANDBOX_WORKSPACE_WRITE,
            path.join(home, OCR_DIR_NAME, OCR_CONFIG_NAME),
          );
          await toolOf(sandboxHost, "ocr_review").execute(
            { repo: "/repo", wait: false },
            makeExec(),
          );

          const call = sandboxHost.shell.resolveCalls.at(-1);

          expect(call?.sandboxPolicy).toStrictEqual({
            mode: SANDBOX_WORKSPACE_WRITE,
            workspaceRoot: call?.workdir,
            additionalWritableRoots: [
              realpathSync.native(path.join(home, OCR_DIR_NAME)),
              realpathSync.native(tmpdir()),
            ],
          });
        } finally {
          rmSync(home, { recursive: true, force: true });
        }
      });
    });

    it("ocrSandbox=inherit + 执行器 read-only：拒绝执行、点名它写不了的状态目录", async () => {
      const home = mkdtempSync(path.join(tmpdir(), SANDBOX_HOME_PREFIX));
      try {
        const sandboxHost = makeSandboxHost(
          OCR_SANDBOX_INHERIT,
          SANDBOX_READ_ONLY,
          path.join(home, OCR_DIR_NAME, OCR_CONFIG_NAME),
        );

        await expect(
          toolOf(sandboxHost, "ocr_review").execute({ repo: "/repo" }, makeExec()),
        ).rejects.toThrow(
          format(MESSAGES.zh.ocrSandboxReadOnly, {
            path: path.join(home, OCR_DIR_NAME),
          }),
        );
        // 拒绝发生在 resolve 之前：一个进程都不该起来。
        expect(sandboxHost.shell.procs).toHaveLength(0);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it("ocrSandbox=inherit + Windows + 执行器 workspace-write：拒绝执行、不起进程", async () => {
      pinPlatform("win32");
      try {
        const home = mkdtempSync(path.join(tmpdir(), SANDBOX_HOME_PREFIX));
        try {
          const sandboxHost = makeSandboxHost(
            OCR_SANDBOX_INHERIT,
            SANDBOX_WORKSPACE_WRITE,
            path.join(home, OCR_DIR_NAME, OCR_CONFIG_NAME),
          );

          await expect(
            toolOf(sandboxHost, "ocr_review").execute({ repo: "/repo" }, makeExec()),
          ).rejects.toThrow(
            format(MESSAGES.zh.ocrSandboxWindowsUnsupported, {
              path: path.join(home, OCR_DIR_NAME),
            }),
          );
          // 拒绝发生在 resolve 之前：一个进程都不该起来。
          expect(sandboxHost.shell.procs).toHaveLength(0);
        } finally {
          rmSync(home, { recursive: true, force: true });
        }
      } finally {
        restorePlatform();
      }
    });

    it("ocrSandbox 认不出的值回落 full（loader 行手写错字不该改变围栏）", async () => {
      const sandboxHost = makeSandboxHost(OCR_SANDBOX_INVALID, SANDBOX_WORKSPACE_WRITE);
      sandboxHost.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(sandboxHost, "ocr_review").execute({ repo: "/repo" }, makeExec());

      expect(sandboxHost.shell.resolveCalls.at(-1)?.sandboxPolicy).toStrictEqual({
        mode: SANDBOX_FULL_ACCESS,
        workspaceRoot: sandboxHost.shell.resolveCalls.at(-1)?.workdir,
      });
    });

    it("非 git 目录 + 符号链接前缀 ⇒ 回退 realpath（缺陷 1 的触发条件②）", async () => {
      const real = mkdtempSync(path.join(tmpdir(), "ocr-real-"));
      const linkParent = mkdtempSync(path.join(tmpdir(), "ocr-link-"));
      try {
        const link = path.join(linkParent, "repo-link");
        await symlink(real, link);
        host.shell.gitTopLevel = null;
        host.shell.scripts.push({ output: REVIEW_JSON });
        await toolOf(host, "ocr_review").execute({ repo: link }, makeExec());

        expect(host.shell.resolveCalls.at(-1)?.workdir).toBe(realpathSync(real));
      } finally {
        rmSync(linkParent, { recursive: true, force: true });
        rmSync(real, { recursive: true, force: true });
      }
    });

    it("路径不存在 ⇒ 原样返回，不因 realpath 失败而让评审失败", async () => {
      host.shell.gitTopLevel = null;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/no/such/dir" }, makeExec());

      expect(host.shell.resolveCalls.at(-1)?.workdir).toBe("/no/such/dir");
    });
  });

  describe("ocr_review 前台执行", () => {
    // POSIX 分支的判断：先钉住平台再判（做法同 dsh-danger-guard 的平台测试替身）——Windows CI 上
    // 这些用例会跑进 win32 轨道、以假理由红；win32 轨道由各 win32 桩用例自证。
    const realPlatform = Object.getOwnPropertyDescriptor(process, "platform");
    let host: FakeHost;

    beforeEach(() => {
      Object.defineProperty(process, "platform", { value: "linux", configurable: true });
      host = makeHost();
      applyPlugin(host);
    });

    afterEach(() => {
      Object.defineProperty(process, "platform", realPlatform ?? {});
    });

    it("命令构造：守护包装 + --output 临时文件；评论摘要锚定数字字符串行号", async () => {
      host.shell.scripts.push({ output: REVIEW_JSON });
      const view = (await toolOf(host, "ocr_review").execute(
        {
          repo: "/repo",
          wait: true,
          background: "登录改造",
          exclude: ["**/gen/*"],
          effort: "high",
        },
        makeExec(),
      )) as {
        status: string;
        sessionId: string;
        aggregation: { bySeverity: Record<string, number> };
        topComments: { location: string }[];
      };
      const [spec] = host.shell.resolveCalls;

      expect(spec?.workdir).toBe("/repo");
      expect(String(spec?.command).startsWith("bash -c '")).toBe(true);

      const outPath = outputPathOf(String(spec?.command));

      expect(outPath).toMatch(/ocr-review-.{6,}[\\/]out\.json$/u);
      expect(view.status).toBe("success");
      expect(view.sessionId).toBe("sess-1");
      expect(view.topComments[0]?.location).toBe("src/a.ts:42-44");
      expect(view.aggregation.bySeverity["critical"]).toBe(1);
    });

    it("shell.program.dialect 覆盖平台默认：pwsh 不套守护，bash 套守护", async () => {
      host.shell.program = { dialect: "pwsh", executable: "pwsh" };
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      expect(String(host.shell.resolveCalls.at(-1)?.command).startsWith("bash -c '")).toBe(false);

      host.shell.program = { dialect: "bash", executable: "bash" };
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      expect(String(host.shell.resolveCalls.at(-1)?.command).startsWith("bash -c '")).toBe(true);
    });

    it("execute 直返 canonical 对象（不再把结果 stringify 进 {text} 双重编码）", async () => {
      host.shell.scripts.push({ output: REVIEW_JSON });
      const result = await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      );

      // 双重编码回归钉：值本身就是结构化对象，而不是「JSON 字符串里再包一份 JSON」；
      // 也不再有包着字符串的 text 字段（PTC 的 await tools.ocr_review(...) 拿到的就是它）。
      expect(result).toBeTypeOf("object");
      expect(result).not.toHaveProperty("text");

      const view = result as { status: string; sessionId: string; topComments: unknown[] };

      expect(view.status).toBe("success");
      expect(view.sessionId).toBe("sess-1");
      expect(Array.isArray(view.topComments)).toBe(true);
    });

    it("partial（部分文件失败但整体有覆盖，exit 0）⇒ 正常返回摘要而不是解析失败", async () => {
      // 回归断言：此前 status 的白名单漏了 partial，整场已经花掉 token 的评审被报成
      // 「status 非法」并丢弃全部评论（输出 schema 的 enum 同步收 partial）。
      // 同一场里 coverage.failed 与 tool_calls 必须一起到模型手上：带 manifest 时 CLI
      // 会把子任务失败从 warnings 摘掉，只读 warnings 就看不见是哪个文件没审成。
      host.shell.scripts.push({
        output: JSON.stringify({
          status: "partial",
          message: "Some files could not be reviewed.",
          session_id: "sess-p",
          comments: [{ path: "src/a.ts", content: "空指针风险", start_line: 42, end_line: 44 }],
          warnings: [{ file: "src/c.ts", message: "skip: no rule", type: "note" }],
          summary: { files_reviewed: 2, budget_exceeded: true },
          tool_calls: {
            total: 3,
            failure: 1,
            failure_details: [
              { tool_name: "code_comment", file_path: "src/b.ts", error: "bad args" },
            ],
          },
          manifest: {
            coverage: {
              selected: [{}],
              completed: [{}],
              reused: [],
              failed: [FAILED_ITEM_BUDGET],
              waived: [],
            },
          },
        }),
      });
      const view = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as {
        status: string;
        totalCommentCount: number;
        warnings: string[];
        budgetExceeded: boolean;
        toolCalls: { total: number; failure: number; failures: string[] };
        coverage: { selected: number; failed: number; failedItems: string[] };
      };

      expect(view.status).toBe("partial");
      expect(view.totalCommentCount).toBe(1);
      expect(view.warnings).toStrictEqual(["src/c.ts：skip: no rule [note]"]);
      expect(view.budgetExceeded).toBe(true);
      expect(view.toolCalls).toStrictEqual({
        total: 3,
        failure: 1,
        failures: ["code_comment @ src/b.ts: bad args"],
      });
      expect(view.coverage).toStrictEqual({
        selected: 1,
        completed: 1,
        reused: 0,
        failed: 1,
        waived: 0,
        failedItems: ["src/b.ts [budget] token budget"],
      });
    });

    it("ocrConfigPath 布局内自定义 ⇒ spawn 的命令带 HOME=<X>，env 带 OCR_HOME（重定向生效通道）", async () => {
      // 端到端钉：设置层（端点读写）与执行层（HOME 注入）吃的是同一个设置值——
      // 卡片把 provider 应用到 <X>/.opencodereview/config.json 后，评审进程就在 X
      // 的家目录里读它，两侧 world 自洽。
      const customHome = path.join(HOME, "elsewhere");
      const custom = path.join(customHome, OCR_DIR_NAME, OCR_CONFIG_NAME);
      mkdirSync(path.dirname(custom), { recursive: true });
      host.settingsValue["ocrConfigPath"] = custom;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());
      const command = String(host.shell.resolveCalls[0]?.command);
      // withHomeEnv 的 shq 引号被守护的 shq 二次转义成 '\''——按真实落串形态断言。
      const homeAssignment = shq(customHome).replaceAll("'", String.raw`'\''`);

      expect(command).toContain(`HOME=${homeAssignment} `);
      expect(host.shell.resolveCalls[0]?.env).toMatchObject({
        OCR_HOME: path.join(customHome, OCR_DIR_NAME),
      });

      // 未设置时命令不含 HOME=、env 不带 OCR_HOME：默认路径零重定向。
      host.settingsValue["ocrConfigPath"] = undefined;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      expect(String(host.shell.resolveCalls[1]?.command)).not.toContain("HOME=");
      expect(host.shell.resolveCalls[1]?.env).toBeUndefined();
    });

    it("任意目录 config.json ⇒ spawn 不带 HOME 前缀，env 注入该目录作为 OCR_HOME", async () => {
      const customDir = path.join(HOME, "custom-ocr-state");
      const custom = path.join(customDir, OCR_CONFIG_NAME);
      mkdirSync(customDir, { recursive: true });
      host.settingsValue["ocrConfigPath"] = custom;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      const call = host.shell.resolveCalls.at(-1);

      expect(String(call?.command)).not.toContain("HOME=");
      expect(call?.env).toMatchObject({ OCR_HOME: customDir });
    });

    it("临时目录解析后即删", async () => {
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());
      const outPath = String(outputPathOf(String(host.shell.resolveCalls[0]?.command)));

      expect(existsSync(outPath)).toBe(false);
      expect(existsSync(path.dirname(outPath))).toBe(false);
    });

    it("输出解析失败 ⇒ 回显脱敏后的原文片段，不报假干净", async () => {
      host.shell.scripts.push({ output: `{"error":"auth failed api_key=${PLAIN_KEY}"}` });
      // 解析失败分支的诚实值就是一段说明字符串（不再包 { text }）。
      const message = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as string;

      expect(message).toMatch(/status 非法或缺失/u);
      expect(message).toContain("已脱敏");
      expect(message).not.toContain(PLAIN_KEY);
    });

    it("exit 0 却没写出 --output 文件 ⇒ 可行动错误，而不是一句没有路径的 ENOENT", async () => {
      host.shell.scripts.push({});

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/未写出 --output 文件/u);
    });

    it("非零退出但 CLI 已写出 --output ⇒ 失败详情带上哪些文件没审成", async () => {
      // 上游退出契约：只有 run-level 失败或「每个被选中的文件都失败」才非零，而那份
      // manifest 照发（review_cmd.go 的 reviewResultError）。只回 stderr 的话模型看到
      // 「2 of 2 selected item(s) failed」却不知道是哪些文件、哪一类失败。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "review failed: 2 of 2 selected item(s) failed",
        output: JSON.stringify({
          status: "failed",
          comments: [],
          manifest: {
            coverage: {
              selected: [{}],
              completed: [],
              reused: [],
              waived: [],
              failed: [FAILED_ITEM_BUDGET],
            },
          },
        }),
      });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(
        /2 of 2 selected item\(s\) failed[\s\S]*src\/b\.ts \[budget\] token budget/u,
      );
    });

    it("ocr_scan 也走同一条失败详情路径（两处调用点各要一份回执）", async () => {
      // withCoverageDetail 在 review 与 scan 各挂一次。只测 review 这一条，scan 的接线就没有覆盖——改错了没有任何用例会红。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "scan failed: 1 of 1 selected item(s) failed",
        output: JSON.stringify({
          status: "failed",
          comments: [],
          manifest: {
            coverage: {
              selected: [{}],
              completed: [],
              reused: [],
              waived: [],
              failed: [{ path: "src/c.ts", classification: "budget", reason: "token budget" }],
            },
          },
        }),
      });

      await expect(
        toolOf(host, "ocr_scan").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(
        /1 of 1 selected item\(s\) failed[\s\S]*src\/c\.ts \[budget\] token budget/u,
      );
    });

    it("非零退出但 --output 里没有失败明细 ⇒ 原样交回错误，不追加空说明", async () => {
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "boom",
        output: JSON.stringify({
          status: "failed",
          comments: [],
          manifest: {
            coverage: { selected: [], completed: [], reused: [], waived: [], failed: [] },
          },
        }),
      });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/^ocr 执行失败（exit=1）：boom$/u);
    });

    it("非零退出但 --output 落在读不回来的位置 ⇒ 原样交回错误，不把「读不到」说成 OCR 的失败", async () => {
      // 裁剪分支：readFileSync 抛错时 withCoverageDetail 必须原样返回原错误。这条保证失败
      // 详情里不会冒出第二层「读不到写到磁盘结果」，把真正的 exit 原因盖住。
      // 制造方式：让 --output 指向一个**目录**——writeFileSync 会静默失败（替身里那句
      // 写在 try 外，所以这里改用 shell 替身的 throws 之外的手段：把目录预先建好）。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "boom",
        outputDirectory: true,
      });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/^ocr 执行失败（exit=1）：boom$/u);
    });

    it("非零退出但 --output 里没有 manifest ⇒ failedItems 落到空集，原样交回错误", async () => {
      // 覆盖 `coverage?.failedItems ?? []` 的**空值分支**：回执存在但没有 manifest（上游在
      // run-level 失败时可能什么都不写），此时没有可附的明细，错误必须原样交回。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "boom",
        output: JSON.stringify({ status: "failed", comments: [] }),
      });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/^ocr 执行失败（exit=1）：boom$/u);
    });

    it("非零退出且没写出 --output ⇒ 失败详情原样，不凭空加一句", async () => {
      host.shell.scripts.push({ exitCode: 1, stderrText: "boom" });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/^ocr 执行失败（exit=1）：boom$/u);
    });

    it("非零退出但 --output 是有可用覆盖的 partial ⇒ 交回摘要而不是丢弃评论（1.13.12 退出契约）", async () => {
      // OCR 1.13.12 起（review_cmd.go 的 reviewManifestRequiresNonZeroExit）partial 带运营性
      // 失败（provider/timeout 等）也退非零，而结果照常发布。旧路径把这种情况整个抛错，
      // 已审出文件的评论全部丢失——「1 of 2 failed」现在必须带着那条评论一起回。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "review incomplete: 1 of 2 selected item(s) failed",
        output: JSON.stringify({
          status: "partial",
          session_id: "sess-p2",
          comments: [{ path: "src/a.ts", content: "空指针风险", start_line: 42, end_line: 44 }],
          manifest: {
            coverage: {
              selected: [{}, {}],
              completed: [{}],
              reused: [],
              waived: [],
              failed: [{ path: "src/d.ts", classification: "provider", reason: "provider 429" }],
            },
          },
        }),
      });
      const view = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as { status: string; topComments: { location: string }[]; hint: string };

      expect(view.status).toBe("partial");
      expect(view.topComments).toHaveLength(1);
      // partial 尾注带计数与失败明细；不走耗时句——runForeground 抛错退出，没有计时可交。
      expect(view.hint).toContain("评审不完整");
      expect(view.hint).toContain("1/2");
      expect(view.hint).toContain("src/d.ts [provider] provider 429");
      expect(view.hint).not.toContain("墙钟耗时");
    });

    it("ocr_scan 走同一条 partial 收尾路径（两处调用点各要一份回执）", async () => {
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "scan incomplete: 1 of 2 selected item(s) failed",
        output: JSON.stringify({
          status: "partial",
          session_id: "sess-p3",
          comments: [{ path: "src/a.ts", content: "空指针风险", start_line: 7, end_line: 9 }],
          manifest: {
            coverage: {
              selected: [{}, {}],
              completed: [{}],
              reused: [],
              waived: [],
              failed: [{ path: "src/e.ts", classification: "timeout", reason: "deadline" }],
            },
          },
        }),
      });
      const view = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as { status: string; hint: string };

      expect(view.status).toBe("partial");
      expect(view.hint).toContain("评审不完整");
      expect(view.hint).toContain("src/e.ts [timeout] deadline");
    });

    it("非零退出、有覆盖但零评论 ⇒ 仍交回摘要（完成的文件没有发现是合法结果）", async () => {
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "review incomplete: 1 of 2 selected item(s) failed",
        output: JSON.stringify({
          status: "partial",
          session_id: "sess-p4",
          comments: [],
          manifest: {
            coverage: {
              selected: [{}, {}],
              completed: [{}],
              reused: [],
              waived: [],
              failed: [{ path: "src/d.ts", classification: "provider", reason: "provider 429" }],
            },
          },
        }),
      });
      const view = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as { status: string; topComments: unknown[]; hint: string };

      expect(view.status).toBe("partial");
      expect(view.topComments).toHaveLength(0);
      expect(view.hint).toContain("评审不完整");
    });

    it("非零退出、partial 但没有 manifest（coverage 缺席）⇒ 维持错误路径，不把无据的覆盖说成可用", async () => {
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "boom",
        output: JSON.stringify({
          status: "partial",
          comments: [{ path: "src/a.ts", content: "x", start_line: 1, end_line: 1 }],
        }),
      });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/^ocr 执行失败（exit=1）：boom$/u);
    });

    it("非零退出、partial 标签但完成条目为零 ⇒ 维持错误路径（可用覆盖看 coverage 计数，不看 status 标签）", async () => {
      // 「可用覆盖」的判据与上游成功口径同源（completed+reused > 0）：全场失败那一场即便
      // 标签写着 partial，也没有任何已审文件可交——按摘要回「0 条评论」会把全场失败
      // 说成审完没发现，这层防护必须有自己这条用例。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "boom",
        output: JSON.stringify({
          status: "partial",
          session_id: "sess-p5",
          comments: [],
          manifest: {
            coverage: {
              selected: [{}],
              completed: [],
              reused: [],
              waived: [],
              failed: [{ path: "src/f.ts", classification: "panic", reason: "agent panic" }],
            },
          },
        }),
      });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/boom[\s\S]*src\/f\.ts \[panic\] agent panic/u);
    });

    it("非零退出、有覆盖但 failedItems 为空 ⇒ 失败明细位给「（无）」，不给空括号", async () => {
      // statusNone 兜底分支：退出码与可用覆盖在、failedItems 却是空集（上游契约之外的
      // 形态）——明细位必须是显式的「（无）」，不能让模型读到一个空槽位当没发生。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "boom",
        output: JSON.stringify({
          status: "partial",
          session_id: "sess-p6",
          comments: [{ path: "src/a.ts", content: "x", start_line: 1, end_line: 1 }],
          manifest: {
            coverage: {
              selected: [{}],
              completed: [{}],
              reused: [],
              waived: [],
              failed: [],
            },
          },
        }),
      });
      const view = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as { status: string; hint: string };

      expect(view.status).toBe("partial");
      expect(view.hint).toContain("评审不完整");
      expect(view.hint).toContain("0/1");
      expect(view.hint).toContain("（无）");
    });

    it("--output 超过读取上限 ⇒ 点名文件与上限，不整份读进内存", async () => {
      // 稀疏文件：truncate 立刻给出这个大小，而插件在 readFileSync 之前就该拒掉。
      // 512 MiB 刻意远大于任何合理上限：这条断言不绑定 OUT_FILE_MAX_BYTES 的具体取值。
      const oversize = 512 * 1024 * 1024;
      host.shell.scripts.push({ sparseBytes: oversize });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/--output 文件过大/u);
    });

    it("非零退出且 --output 超过读取上限 ⇒ 原错误原样，失败详情路径同样不整份读", async () => {
      // partial 收尾对超限文件的正确反应与「读不到」一致：维持原错误。withCoverageDetail
      // 的 size 闸保证这一条，护栏意图（OUT_FILE_MAX_BYTES）不分成败两条路。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: "boom",
        sparseBytes: 512 * 1024 * 1024,
      });

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/^ocr 执行失败（exit=1）：boom$/u);
    });

    it("maxComments 0（不截断）与非法值（回退 12）都按条数兑现", async () => {
      // 评论数必须超过兜底值 12，否则按 0 和按 12 截断会输出同一份清单，
      // 「回退到 12」这条标题就只剩永远通过。所有评论都锚定到行号，免得 includeZeroLine
      // 的默认设置先把它们滤掉。
      const many = JSON.stringify({
        status: "success",
        session_id: "sess-many",
        summary: { files_reviewed: 2, comments: 15, total_tokens: 900, elapsed: "12s" },
        comments: Array.from({ length: 15 }, (_item, index) => ({
          path: "src/a.ts",
          content: `问题 ${index + 1}`,
          start_line: index + 1,
          end_line: index + 1,
          category: "bug",
          severity: "low",
        })),
      });
      host.settingsValue["maxComments"] = 0;
      host.shell.scripts.push({ output: many });
      const unlimited = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as { topComments: unknown[]; droppedCount: number };

      expect(unlimited.topComments).toHaveLength(15);
      expect(unlimited.droppedCount).toBe(0);

      host.settingsValue["maxComments"] = "many";
      host.shell.scripts.push({ output: many });
      const fallback = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as { topComments: unknown[]; droppedCount: number };

      expect(fallback.topComments).toHaveLength(12);
      expect(fallback.droppedCount).toBe(3);
    });

    it("effort 缺省取设置卡值（auto 不传，low/high 直通，其它归 medium）", async () => {
      host.settingsValue["effort"] = "auto";
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      expect(String(host.shell.resolveCalls[0]?.command)).not.toContain("--effort");

      host.settingsValue["effort"] = "low";
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      expect(String(host.shell.resolveCalls[1]?.command)).toContain("--effort low");

      host.settingsValue["effort"] = "high";
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      expect(String(host.shell.resolveCalls[2]?.command)).toContain("--effort high");

      host.settingsValue["effort"] = "ultra";
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      expect(String(host.shell.resolveCalls[3]?.command)).toContain("--effort medium");
    });

    it("模型传了认不出的 effort ⇒ 按「未指定」处理，回落设置卡值（不静默改成 medium）", async () => {
      host.settingsValue["effort"] = "high";
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute(
        { repo: "/repo", effort: "deeper", wait: true },
        makeExec(),
      );

      expect(String(host.shell.resolveCalls[0]?.command)).toContain("--effort high");

      host.settingsValue["effort"] = "auto";
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute(
        { repo: "/repo", effort: "ultra", wait: true },
        makeExec(),
      );

      // auto = 跟随 OCR 自己的配置 ⇒ 不传 --effort；旧实现会在这里下发 --effort medium，
      // 等于模型打错一个字就把用户的 auto 深度改成了 medium。
      expect(String(host.shell.resolveCalls[1]?.command)).not.toContain("--effort");
    });

    it("effort/wait 错类型一律抛错（静默回落会改变审查深度或等待语义），null 仍按缺省", async () => {
      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", effort: 3, wait: true }, makeExec()),
      ).rejects.toThrow(/effort 必须是字符串（收到 3）/u);
      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: "false" }, makeExec()),
      ).rejects.toThrow(/wait 必须是布尔值（true\/false），收到 false/u);

      // null 和 undefined 一样：按**缺省**处理，不抛。缺省现在是后台（见 waitOf），
      // 所以这条走后台通道：没有 --output，但 --effort 仍按缺省 medium 下发。
      const bg = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", effort: null, wait: null },
        makeExec(),
      )) as { jobId?: string };

      expect(bg.jobId).toBeDefined();
      expect(bg.jobId === undefined ? 0 : bg.jobId.length).toBeGreaterThan(0);
      expect(String(host.shell.resolveCalls[0]?.command)).toContain("--effort medium");
      expect(String(host.shell.resolveCalls[0]?.command)).not.toContain("--output");
    });

    it("wait=false 走后台通道：无 --output、无 timeoutMs、宿主 deadline 关闭", async () => {
      const receipt = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: false },
        makeExec(),
      )) as { started: boolean; mode: string; tool: string; processStatus: string };

      expect(receipt.started).toBe(true);
      expect(receipt.mode).toBe("background");
      expect(receipt.tool).toBe("ocr_review");
      expect(receipt.processStatus).toBe("running");
      expect(host.shell.procs).toHaveLength(1);
      expect(outputPathOf(String(host.shell.resolveCalls[0]?.command))).toBeUndefined();
      expect(host.shell.resolveCalls[0]?.timeoutMs).toBeUndefined();
      // 回归护栏：0.1.7 的 bash-local resolve 缺省 onExpiry='kill'，后台漏传 'none'
      // 就会被宿主缺省 timeoutMs（Config.timeoutMs 缺省 120s）杀掉长评审。
      expect(host.shell.resolveCalls[0]?.onExpiry).toBe("none");
    });

    it("前台执行不得关闭宿主 deadline（onExpiry 只在后台通道下发）", async () => {
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

      expect(host.shell.resolveCalls[0]?.onExpiry).toBeUndefined();
      expect(host.shell.resolveCalls[0]?.timeoutMs).toBeTypeOf("number");
    });

    it("后台回执带上官方作业 id ⇒ 模型有必有结果的 job_output 句柄", async () => {
      const receipt = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: false },
        makeExec(),
      )) as { jobId: unknown; polling: string };

      // 回执里必须有一个模型能直接喂给 job_output 的作业 id：polling 原本只把
      // 模型导向 ocr_session(action=list)，而那条路要会话已写到磁盘、--repo 又对得上，
      // 启动早期两件事都可能还没成立。
      expect(receipt.jobId).toBeTypeOf("string");
      expect(String(receipt.jobId)).not.toBe("");
      // 且轮询文案真的把这条路线说出来了。
      expect(receipt.polling).toContain("job_output");
    });
  });

  // ── 后台取消接合 ────────────────────────────────────────────────────────────

  describe("startBackground 的生命周期接合", () => {
    it("工具调用中止不停后台进程，也不把 signal 交给 shell spec", async () => {
      const host = makeHost();
      applyPlugin(host);
      const controller = new AbortController();
      await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: false },
        { signal: controller.signal, agent: {} },
      );
      const [proc] = host.shell.procs;

      // program 模式在程序结束时会 abort 活跃调用；后台评审若接了这枚 signal，
      // 就变成「随一次程序执行结束而停」，与后台语义矛盾。
      expect(host.shell.resolveCalls[0]?.signal).toBeUndefined();
      expect(proc?.killCount).toBe(0);

      controller.abort();

      expect(proc?.killCount, "abort 不再杀后台进程").toBe(0);
      expect(host.jobs.list()[0]?.status).toBe("running");

      proc?.settle();
      await settledTick();
    });

    it("剪枝抛错（注册表被重载换掉）⇒ 已起的进程先被收掉，不留无主 OCR", async () => {
      const host = makeHost();
      const real = host.jobs;
      host.jobs = registryWithThrowingList(real);
      applyPlugin(host);

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec()),
      ).rejects.toThrow(/registry reloaded/u);

      const [proc] = host.shell.procs;

      // 进程已经在 execute 那时起来了：剪枝/取文案抛错若不先 killProc，留下的是一条
      // 谁也看不见、谁也停不掉的 OCR 在烧 token。
      expect(proc?.killCount, "execute 之后的抛错必须先收进程").toBe(1);
      expect(real.list()).toStrictEqual([]);
    });

    it("默认没有兜底窗口（0）⇒ 不向注册表登记 jobs.wait", async () => {
      const host = makeHost();
      const spy = registryRecordingWaits(host.jobs);
      host.jobs = spy.registry;
      applyPlugin(host);
      await toolOf(host, "ocr_scan").execute({ repo: "/repo", wait: false }, makeExec());

      expect(spy.waits).toStrictEqual([]);

      host.shell.procs[0]?.settle();
      await settledTick();
    });

    it("会话 dispose ⇒ 经注册表回收在跑的后台评审，reason 落进 detail", async () => {
      const host = makeHost();
      applyPlugin(host);
      const exec = ownExec(host, "s1");
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, exec);
      const [proc] = host.shell.procs;
      const [job] = host.jobs.list(brandSessionId("s1"));

      expect(job?.status).toBe("running");
      expect(job?.owner, "会话发起的作业带 owner").toBe("s1");

      host.emit(SESSION_DISPOSED, { id: "s1" });

      // 经 registry.kill 而不是裸 proc.kill：名册里那条必须立刻显出"正在收"，
      // 否则观察者会一直以为它还在跑（实测这条曾经就是停在 running 的）。
      expect(host.jobs.get(onlyJob(job), brandSessionId("s1")).status).toBe("stopping");
      expect(proc?.killCount, "会话回收那一臂仍要把进程杀掉").toBe(1);

      proc?.settle();
      await settledTick();
      const [settled] = host.jobs.list(brandSessionId("s1"));

      expect(settled?.status).toBe("killed");
      // detail 的组成固定（生产者的结局在前、注册表追加 reason），reason 本身取自文案表：
      // 字典改文案不该让这条契约用例红，改**拼接次序**才该。
      expect(settled?.detail).toBe(`killed before exit; ${zh.jobReasonSessionStopped}`);
    });

    it("会话 dispose 只收自己的作业：别的会话与 agentless 都不动", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, ownExec(host, "s1"));
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, ownExec(host, "s2"));
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());

      expect(host.shell.procs).toHaveLength(3);

      const s1Job = host.jobs.list(brandSessionId("s1")).find((job) => job.owner === "s1");
      const s2Job = host.jobs.list(brandSessionId("s2")).find((job) => job.owner === "s2");
      const agentless = host.jobs.list().find((job) => job.owner === undefined);
      if (s1Job === undefined || s2Job === undefined || agentless === undefined) {
        throw new Error("三条作业都在册");
      }
      host.emit(SESSION_DISPOSED, { id: "s1" });

      expect(host.jobs.get(s1Job.id, brandSessionId("s1")).status, "s1 的作业被收").toBe(
        "stopping",
      );
      expect(host.jobs.get(s2Job.id, brandSessionId("s2")).status, "s2 的作业不动").toBe("running");
      expect(host.jobs.get(agentless.id).status, "agentless 作业不动").toBe("running");

      for (const proc of host.shell.procs) {
        proc.settle();
      }
      await settledTick();
    });

    it("agentless 作业不随任何会话 dispose 回收，随插件卸载一起收", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());
      const [proc] = host.shell.procs;
      const [job] = host.jobs.list();
      host.emit(SESSION_DISPOSED, { id: "s1" });

      expect(host.jobs.get(onlyJob(job)).status, "agentless 不归这条会话").toBe("running");
      expect(proc?.killCount).toBe(0);

      for (const dispose of host.effectDisposers) {
        dispose();
      }

      expect(host.jobs.get(onlyJob(job)).status, "卸载时统一收").toBe("stopping");
      expect(proc?.killCount).toBe(1);

      proc?.settle();
      await settledTick();
    });

    it("卸载收掉有主作业：别的会话起的后台评审也随插件卸载结束", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, ownExec(host, "s1"));
      const [proc] = host.shell.procs;
      const [job] = host.jobs.list(brandSessionId("s1"));
      for (const dispose of host.effectDisposers) {
        dispose();
      }

      expect(
        host.jobs.get(onlyJob(job), brandSessionId("s1")).status,
        "台账里有主人的作业也要收",
      ).toBe("stopping");
      expect(proc?.killCount).toBe(1);

      proc?.settle();
      await settledTick();
    });

    it("卸载也移除有主作业的已落定记录", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, ownExec(host, "s1"));
      const [proc] = host.shell.procs;
      proc?.settle();
      await settledTick();

      expect(host.jobs.list(brandSessionId("s1"))).toHaveLength(1);

      for (const dispose of host.effectDisposers) {
        dispose();
      }

      expect(host.jobs.list(brandSessionId("s1")), "已落定记录随卸载移除").toStrictEqual([]);
    });

    it("会话 dispose 也移除该会话已落定的记录", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, ownExec(host, "s1"));
      const [proc] = host.shell.procs;
      proc?.settle();
      await settledTick();
      host.emit(SESSION_DISPOSED, { id: "s1" });

      expect(host.jobs.list(brandSessionId("s1")), "会话的记录随会话回收").toStrictEqual([]);
      expect(proc?.killCount).toBe(0);
    });

    it("卸载不碰别的插件（别的 kind）的无主作业", async () => {
      const host = makeHost();
      const detach = host.jobs.attachController("test");
      const foreignGate = Promise.withResolvers<{ status: "completed" }>();
      const foreign = host.jobs.start({
        kind: "bash",
        label: "foreign",
        run: () => ({ cancel: noop(), done: foreignGate.promise }),
      });
      detach();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());
      const [proc] = host.shell.procs;
      for (const dispose of host.effectDisposers) {
        dispose();
      }

      expect(host.jobs.get(foreign).status, "别的 kind 的作业不动").toBe("running");

      foreignGate.resolve({ status: "completed" });
      proc?.settle();
      await settledTick();
    });

    it("session/disposed 载荷认不出会话 ⇒ 一条作业都不动", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, ownExec(host, "s1"));
      const [proc] = host.shell.procs;
      const [job] = host.jobs.list(brandSessionId("s1"));
      host.emit(SESSION_DISPOSED, {});

      expect(host.jobs.get(onlyJob(job), brandSessionId("s1")).status).toBe("running");

      host.emit(SESSION_DISPOSED, { id: "" });

      expect(host.jobs.get(onlyJob(job), brandSessionId("s1")).status).toBe("running");
      expect(proc?.killCount).toBe(0);

      proc?.settle();
      await settledTick();
    });

    it("注册表已经不认这些记录 ⇒ 会话回收就地收敛，不把异常抛给事件总线", async () => {
      const host = makeHost();
      const real = host.jobs;
      host.jobs = registryWithThrowingKill(real);
      applyPlugin(host);
      const exec = ownExec(host, "s1");
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, exec);
      const [proc] = host.shell.procs;
      const uncaught = await collectUncaught(async () => {
        host.emit(SESSION_DISPOSED, { id: "s1" });
      });

      // 事件处理器里抛出的错误由 Node 以 `process.nextTick(() => { throw err })` 重抛 ⇒ 未捕获
      // 异常 ⇒ **整个宿主进程退出**（本机实跑复现）。会话结束时再炸一次宿主没有任何补救价值，
      // 所以这一分支必须自己处理。
      expect(uncaught, "会话回收链不许把异常交给 Node").toStrictEqual([]);
      // 注册表不认这些记录 ⇒ 手里没有进程句柄可杀，如实记录不假装收过。
      expect(proc?.killCount).toBe(0);
      expect(real.list(brandSessionId("s1"))[0]?.status, "名册归别人管时不假装收过了").toBe(
        "running",
      );

      // 收尾把这条还在跑的作业落定，别把泵留给别人（依据统一写在文件级的 `afterEach` 那一处）。
      proc?.settle();
      await settledTick();
    });

    it("proc.kill 自己抛（ESRCH 那一类）⇒ 被 cancel 覆盖，名册照样推到 stopping", async () => {
      const host = makeHost();
      applyPlugin(host);
      const exec = ownExec(host, "s1");
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, exec);
      const [proc] = host.shell.procs;
      if (proc === undefined) {
        throw new Error("后台评审没起出进程");
      }
      proc.kill = () => {
        throw new Error("ESRCH: no such process");
      };
      const [job] = host.jobs.list(brandSessionId("s1"));
      const uncaught = await collectUncaught(async () => {
        host.emit(SESSION_DISPOSED, { id: "s1" });
      });

      expect(uncaught).toStrictEqual([]);
      // 这条断言针对 `killProc` 自身的错误处理，而不是 `stop` 层 catch 顺带兜底：
      // 官方 `killJob` 先调用 `job.cancel()`，再把记录更新为 stopping；若 cancel 抛错，
      // 记录不能停留在 running。
      expect(
        host.jobs.get(onlyJob(job), brandSessionId("s1")).status,
        "cancel 抛错不能把记录留在 running",
      ).toBe("stopping");

      // 收尾落定（依据统一写在文件级的 `afterEach` 那一处）。
      proc.settle();
      await settledTick();
    });
  });

  // ── 后台评审登记为官方 ctx.jobs 作业 ─────────────────────────────────────

  describe("后台评审的官方作业面", () => {
    it("作业进注册表：kind/id/label 与两条流的环", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());
      const [job] = host.jobs.list();

      expect(String(job?.id)).toMatch(OCR_JOB_ID);
      expect(job?.kind).toBe(OCR_JOB_KIND);
      // label 是给 job_list 看的一行字：哪个工具 + 哪个仓库（命令串本身不外销）。
      expect(job?.label).toBe("ocr_review /repo");
      expect(job?.status).toBe("running");

      const [proc] = host.shell.procs;
      proc?.emit("stdout", "reviewing 12 files\n");
      proc?.emit("stderr", "warn: rate limit\n");
      proc?.settle();
      await settledTick();
      const read = host.jobs.readAt(onlyJob(job), 0);
      const byChannel = new Map<string, string>();
      for (const chunk of read.chunks) {
        byChannel.set(
          chunk.channel ?? "(none)",
          (byChannel.get(chunk.channel ?? "(none)") ?? "") + chunk.text,
        );
      }

      expect(byChannel.get("stdout")).toBe("reviewing 12 files\n");
      expect(byChannel.get("stderr")).toBe("warn: rate limit\n");

      const settled = host.jobs.get(onlyJob(job));

      // 注册表面的 `get()` 返回的就是记录本身（官方 d.ts 非可选，本文件别处也是直接取
      // 成员），且 `onlyJob` 已经先把「作业没登记」拦成响亮失败 ⇒ 这里不写 `?.`。
      expect(settled.status).toBe("completed");
      expect(settled.detail).toBe("exit code: 0");
    });

    it("历史窗口有界：每次登记前剪掉本 kind 最老的已落定记录", async () => {
      const host = makeHost();
      applyPlugin(host);
      // 铺场顺序受两处闸约束：容量闸只管"活的"（一次并发起 10 条到顶），窗口裁剪又只看
      // 已落定的条数 ⇒ 先并发起满 10 条并落定，再单起两条各次触发一次裁剪。
      const firstBatch = await startBackgroundRuns(host, 10);
      await settleBackgroundRuns(host, 0);
      // 剪枝跑在 `start` **之前**，剪到 HISTORY_MAX-1 条 ⇒ 起完正好 HISTORY_MAX 条在册。
      // 按 HISTORY_MAX 剪就是 HISTORY_MAX+1 条：README 的"只留最近 10 条"与卡片 404 文案
      // 说的都是在册上限，那一格是实现与文案的分歧（此前修的是剪枝边界，这条用例回到不变量）。
      const eleventh = await startBackgroundRuns(host, 1);

      expect(host.jobs.list().map((job) => String(job.id))).toStrictEqual([
        ...firstBatch.slice(1),
        ...eleventh,
      ]);

      await settleBackgroundRuns(host, 10);
      // 第 12 条登记时最老那条才走。注册表只在显式 remove 前保留落定记录 ⇒ 本包不剪就是
      // 每次评审永久留一条记录外加一只最多 256 KiB 的环。
      const twelfth = await startBackgroundRuns(host, 1);
      await settleBackgroundRuns(host, 11);
      const ids = host.jobs.list().map((job) => String(job.id));

      expect(ids).toStrictEqual([...firstBatch.slice(2), ...eleventh, ...twelfth]);
      expect(ids.length, "在册条数任何时刻都不越界").toBeLessThanOrEqual(HISTORY_MAX);
    });

    it("剪窗口只剪已落定的：正在跑与正在收的记录一条都不动", async () => {
      const host = makeHost();
      applyPlugin(host);
      await startBackgroundRuns(host, 1);
      const [running] = host.shell.procs;
      const [firstJob] = host.jobs.list();
      if (firstJob === undefined) {
        throw new Error("第一条评审作业未登记");
      }

      expect(host.jobs.kill(firstJob.id, undefined, "先停第一条")).toBe("requested");

      // 第一条停在 stopping（done 故意不落定）。此后并发起 10 条（1 stopping + 9 running
      // 正好到容量闸的 10），落定后再单起两条 ⇒ 两次裁剪都只能挑已落定的。
      await startBackgroundRuns(host, 9);
      await settleBackgroundRuns(host, 1);
      await startBackgroundRuns(host, 1);
      await settleBackgroundRuns(host, 10);
      await startBackgroundRuns(host, 1);
      await settleBackgroundRuns(host, 11);
      const ids = host.jobs.list().map((job) => `${String(job.id)}:${job.status}`);

      expect(ids).toContain(`${String(firstJob.id)}:stopping`);
      expect(running?.killCount, "取消只发过一次，裁剪不许再杀它").toBe(1);
    });

    it("宿主没装 ctx.jobs ⇒ 点名缺件，且绝不起进程", async () => {
      const host = makeHost({ jobs: false });
      applyPlugin(host);

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec()),
      ).rejects.toThrow(/no ctx\.jobs/u);
      expect(host.shell.procs).toHaveLength(0);
      expect(host.shell.resolveCalls).toHaveLength(0);
    });

    it("宿主没装 ctx.jobs 不影响前台评审（wait:true 不经过注册表）", async () => {
      // 准入条件若按「有没有 jobs」写，会把一条本来能跑的前台路径关掉。
      const host = makeHost({ jobs: false });
      applyPlugin(host);
      host.shell.scripts.push({ output: REVIEW_JSON });
      const result = await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      );

      expect((result as { status: string }).status).toBe("success");
    });

    it("注册表拒收（并发满员）⇒ 刚起的进程立刻被杀，错误照原样抛出", async () => {
      const host = makeHost();
      applyPlugin(host);
      // 用**别的 kind**把未拥有那一桶占满（容量按 owner 桶计，未拥有共用一桶）：
      // 本包的 start 会被官方件在 preflight 阶段拒掉。宿主 bash 生产者自己挂 controller
      // （本包起完就摘，不再替别人保持放行），故这里也照它的样子挂一枚再摘。
      const detachBash = host.jobs.attachController("test: host bash tool");
      for (let index = 0; index < 10; index += 1) {
        host.jobs.start({
          kind: "bash",
          label: "filler",
          run: () => ({
            cancel: () => {
              noop();
            },
            done: voidPending(),
          }),
        });
      }
      detachBash();

      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec()),
      ).rejects.toThrow(/background job limit reached/u);
      expect(host.shell.procs, "进程起在注册之前").toHaveLength(1);
      expect(host.shell.procs[0]?.killCount, "被拒的那条不能留在后台烧 token").toBe(1);
      expect(host.jobs.list().some((job) => job.kind === OCR_JOB_KIND)).toBe(false);
    });

    it("controller 只挂在 start 那一瞬：起完即摘，不给别的 caller 留大门", async () => {
      const host = makeHost();
      applyPlugin(host);
      const spec = {
        kind: OCR_JOB_KIND,
        label: "bare start",
        run: () => ({ cancel: noop, done: Promise.resolve({ status: "completed" as const }) }),
      };

      // 未经本包端点、也没有任何 controller 的裸 start 先被拒（官方那道闸）。
      expect(() => host.jobs.start(spec)).toThrow(/no job controller serves this agent/u);

      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());

      // 起完之后再裸 start 仍是拒：留一枚常驻 token 的后果是"宿主故意没装 job 工具"的
      // 组成里替全宿主开着 start 的大门。
      expect(() => host.jobs.start(spec)).toThrow(/no job controller serves this agent/u);
    });

    it("卸载 effect 收掉仍在跑的评审：名册推到 stopping 并留下理由", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());
      const [proc] = host.shell.procs;
      const [job] = host.jobs.list();

      expect(host.jobs.list()).toHaveLength(1);

      for (const dispose of host.effectDisposers) {
        dispose();
      }

      expect(host.jobs.get(onlyJob(job)).status, "注册表随宿主活着，不杀它就永远停在 running").toBe(
        "stopping",
      );
      expect(proc?.killCount, "取消经 cancel() 落到 proc.kill").toBe(1);

      proc?.settle();
      await settledTick();

      // 理由取字典而不是复述中文串：改文案不该让这条契约用例红（zvec 同位早已如此）。
      expect(host.jobs.get(onlyJob(job)).detail).toContain(zh.jobReasonUnload);
    });

    it("卸载理由跟随官方 locale 偏好：en 会话里模型读到的是英文理由", async () => {
      // 这一分支的理由在**效应里**现取（`localeMessages(ctx).jobReasonUnload`，在 `host.ts` 的 `ocr-review: background jobs` 卸载效应里现取），
      // 不是注册表自己造的 ⇒ 前面那条只覆盖了中文默认值，语言接线没人钉：把 `localeMessages`
      // 换成固定 `MESSAGES.zh` 时全套件仍全绿，而英文会话的模型会收到中文理由。
      const host = makeHost({ locale: { preference: "en" } });
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());
      const [proc] = host.shell.procs;
      const [job] = host.jobs.list();
      for (const dispose of host.effectDisposers) {
        dispose();
      }
      proc?.settle();
      await settledTick();

      expect(host.jobs.get(onlyJob(job)).detail).toContain(MESSAGES.en.jobReasonUnload);
    });

    it("卸载也 remove 已落定的记录：用户直接禁用本包时没有下一次 apply 来剪窗口", async () => {
      const host = makeHost();
      applyPlugin(host);
      const settledRun = await startBackgroundRuns(host, 1);
      await settleBackgroundRuns(host, 0);
      const liveRun = await startBackgroundRuns(host, 1);
      const [liveId] = liveRun;
      if (liveId === undefined) {
        throw new Error("第二条评审作业未登记");
      }

      // 卸载前的名册：一条已落定 + 一条在跑（窗口剪枝在登记前跑，1 条远没到上限）。
      expect(host.jobs.list().map((job) => String(job.id))).toStrictEqual([
        ...settledRun,
        ...liveRun,
      ]);

      for (const dispose of host.effectDisposers) {
        dispose();
      }

      // 两件事都做才叫回收：活着的经注册表 kill（推到 stopping、理由进 detail），已落定的
      // remove（连带那只最多 256 KiB 的环）。只 kill 不 remove 的后果——本包不留常驻
      // 状态，禁用后再没有 apply，留下的记录就是永久的。
      expect(host.jobs.list().map((job) => `${String(job.id)}:${job.status}`)).toStrictEqual([
        `${liveId}:stopping`,
      ]);
      expect(host.shell.procs[1]?.killCount, "在跑那条由 cancel() 收到进程").toBe(1);
      expect(host.shell.procs[0]?.killCount, "自然落定的那条不该被再杀一遍").toBe(0);

      // 收尾把停在 stopping 的那条落定（依据统一写在文件级的 `afterEach` 那一处）。
      host.shell.procs[1]?.settle();
      await settledTick();
    });

    it("卸载时宿主已经没有 ctx.jobs ⇒ 效应安静跳过，不抛穿卸载", () => {
      // 服务被关掉那一档：卸载效应读到的就是 undefined。没有这条用例，那半个分支
      // 只在编译器里存在，v8 的块覆盖也看不见它。
      const host = makeHost({ jobs: false });

      // 前提钉子：这一档替身交不出注册表，用例走的才确实是「安静跳过」那一分支。
      expect(host.get("jobs")).toBeUndefined();

      applyPlugin(host);

      // 释放器确实登记了，主 fiber 上是四位：生命周期取消、作业回收、会话停止回收，
      // 以及**虚拟 skill 的撤销权**（shared 的 `registerSkill` 拿到 disposer 后交给调用方
      // fiber —— 不交的话插件卸载后 skill 仍留在模型目录里）；页面策略的 configure 释放器
      // 另挂在注入子 fiber 的 injectEffectDisposers 上；否则下面的循环没有实际校验、覆盖率是假象。
      expect(host.effectDisposers).toHaveLength(4);

      for (const dispose of host.effectDisposers) {
        dispose();
      }

      // 没有注册表可读 ⇒ 回收整条跳过：名册里一条记录都没被写过（真回收会留下 stopping/detail）。
      expect(host.jobs.list()).toStrictEqual([]);
    });

    it("会话 dispose 时宿主已经没有 ctx.jobs ⇒ 安静跳过，不抛穿事件总线", () => {
      const host = makeHost({ jobs: false });

      expect(host.get("jobs")).toBeUndefined();

      applyPlugin(host);

      // 监听器确实挂上了：否则下面的 emit 没有实际校验作用、覆盖是假象。
      expect(host.listeners.has(SESSION_DISPOSED)).toBe(true);
      expect(() => {
        host.emit(SESSION_DISPOSED);
      }).not.toThrow();
      expect(host.jobs.list()).toStrictEqual([]);
    });

    it("兜底 deadline 到点：挂死的评审经注册表被收掉，理由进 detail", async () => {
      // 假定时器必须**在起作业之前**装好：`wait` 的内部定时器是 start 那一刻建的，晚装
      // 就追不上它。泵拍顺带拉长到一小时，否则推进两小时会把它白刷几万拍。
      const host = makeHost();
      // 默认窗口已经是 0（不设时限），这条测的是「显式配了窗口之后的兜底回收」，
      // 故显式把两小时写进 settingsValue。
      host.settingsValue["ocrBackgroundMaxMs"] = 120 * 60_000;
      host.jobs = makeJobRegistry(60 * 60_000);
      applyPlugin(host);
      vi.useFakeTimers();
      let proc: FakeProc | undefined;
      let job: { id: JobId } | undefined;
      try {
        await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());
        [proc] = host.shell.procs;
        [job] = host.jobs.list();
        await vi.advanceTimersByTimeAsync(120 * 60_000 + 10);

        expect(host.jobs.get(onlyJob(job)).status, "到点应经注册表收，而不是绕过它杀进程").toBe(
          "stopping",
        );
        expect(proc?.killCount).toBe(1);
      } finally {
        vi.useRealTimers();
      }
      proc?.settle();
      await settledTick();

      // 和上面「取消经注册表收」那条形状相同：整串固定（生产者结局 + 注册表追加的 reason），reason
      // 按实际的兜底窗口换算（这条用例自己配的 120 分钟，不把文案里的「2 小时」写死）。原先只
      // `toContain(...)` 是字典值的一段 ⇒ 拼接次序坏了也不会红。
      expect(host.jobs.get(onlyJob(job)).detail).toBe(
        `killed before exit; ${format(MESSAGES.zh.jobReasonTimeout, { minutes: "120" })}`,
      );
    });

    it("有主作业：兜底到点也必须经注册表收（wait/kill 不传 caller 会被 owner 闸拒）", async () => {
      // 官方 `assertAccess` 的原话：`job ${id} belongs to another session`，且注释写明
      // "a caller-less view can never match an owned one"。`enforceOcrDeadline` 原先调
      // `jobs.wait(id, ms)` / `jobs.kill(id, undefined, reason)`（都不带 caller），而有主作业
      // 在 start 时就写了 owner ⇒ 这两步都抛，又被该函数的 `catch {}` 就地接住 ⇒
      // 部署里把 ocrBackgroundMaxMs 配成非零也永远不 kill。工具调用永远带会话 id，
      // 所以真实后台评审几乎全是有主作业，这条路径不测就没人咬得住。
      const host = makeHost();
      host.settingsValue["ocrBackgroundMaxMs"] = 120 * 60_000;
      // 换同一枚真注册表，但带 agent 名册与长泵拍：泵拍不拉长，推进两小时会白刷
      // 120*60000/PUMP_MS 拍（默认 25 毫秒，约 29 万拍）。
      const { agents } = host;
      host.jobs = makeOwnedJobRegistry(
        {
          get: (session) => {
            const ctx = agents.get(session);
            return ctx === undefined ? undefined : { id: session, ctx };
          },
        },
        60 * 60_000,
      );
      applyPlugin(host);
      vi.useFakeTimers();
      const session = brandSessionId("s-1");
      let proc: FakeProc | undefined;
      let job: { id: JobId } | undefined;
      try {
        await toolOf(host, "ocr_review").execute(
          { repo: "/repo", wait: false },
          ownExec(host, "s-1"),
        );
        [proc] = host.shell.procs;
        // 有主作业对无 caller 的视图不可见（同一道 owner 闸）⇒ 枚举也要带会话。
        [job] = host.jobs.list(session);
        await vi.advanceTimersByTimeAsync(120 * 60_000 + 10);

        expect(
          host.jobs.get(onlyJob(job), session).status,
          "有主作业到点必须经注册表收，窗口不能形同虚设",
        ).toBe("stopping");
        expect(proc?.killCount).toBe(1);
      } finally {
        vi.useRealTimers();
      }
      proc?.settle();
      await settledTick();
    });

    it("周期泵真的在搬增量：两次 emit 不重不漏（readFrom 的游标算错就会红）", async () => {
      // 复核点出的盲区：若 emit 完就 settle，注册表只会跑"落定前最后一次排水"，
      // 把 readFrom(fromByte) 写成 readFrom(0)（每拍重灌全文）或 +1（每拍吞一字节）
      // 都能全绿。这条用例让泵带着内容跑两拍，直接把那种变异咬住。
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());
      const [proc] = host.shell.procs;
      const [job] = host.jobs.list();
      proc?.emit("stdout", "alpha ");
      await pumpTick();
      proc?.emit("stdout", "beta");
      await pumpTick();
      const read = host.jobs.readAt(onlyJob(job), 0);

      expect(read.chunks.map((chunk) => chunk.text)).toStrictEqual(["alpha ", "beta"]);

      proc?.settle();
      await settledTick();

      expect(
        host.jobs
          .readAt(onlyJob(job), 0)
          .chunks.map((chunk) => chunk.text)
          .join(""),
        "落定前最后一次排水不许把已搬过的字节再来一遍",
      ).toBe("alpha beta");
    });

    it("执行器读者抛错 → 模型侧看到一次性说明，且不反复敲坏掉的读者", async () => {
      const host = makeHost();
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());
      const [proc] = host.shell.procs;
      const [job] = host.jobs.list();
      proc?.emit("stdout", "before the reader broke");
      await pumpTick();
      proc?.failRead("stdout");
      await pumpTick();
      // 断"latch 之后一次都不再敲"，而不是"总共不超过 N 次"：N 那一档量的是**坏掉之前**
      // 拍了几次，而拍数随负载漂（本仓加过几条用例之后它就从 4 漂到 5 判红）。latch 在
      // host.ts 的 `if (failed) return`，它真正可观测的地方是"撞坏之后读数不再增长"。
      const knocked = proc?.readCount("stdout") ?? 0;
      await pumpTick();
      await pumpTick();
      const texts = host.jobs
        .readAt(onlyJob(job), 0)
        .chunks.map((chunk) => chunk.text)
        .join("");

      expect(texts).toContain("before the reader broke");
      expect(texts).toContain("输出读取失败");
      expect(texts.match(/输出读取失败/gu), "说明只写一次，别每拍灌一条").toHaveLength(1);
      expect(proc?.readCount("stdout"), "坏掉的读者不该被继续敲").toBe(knocked);
    });
  });

  // ── review / scan 的文件预览 ────────────────────────────────────────────────

  describe("文件和扫描预览", () => {
    let host: FakeHost;

    beforeEach(() => {
      host = makeHost();
      applyPlugin(host);
    });

    it("review preview：走 --preview、返回拆分后的清单，不生成摘要", async () => {
      host.shell.scripts.push({ output: PREVIEW_JSON });
      const result = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", preview: true },
        makeExec(),
      )) as { totalFiles: number; reviewableFiles: unknown[]; excludedFiles: unknown[] };

      expect(String(host.shell.resolveCalls[0]?.command)).toContain(
        "review --audience agent --format json --preview",
      );
      expect(result.totalFiles).toBe(2);
      expect(result.reviewableFiles).toHaveLength(1);
      expect(result.excludedFiles).toHaveLength(1);
    });

    it("review preview + 无效参数：ignoredParams 点名，hint 说明它们只在实跑生效", async () => {
      host.shell.scripts.push({ output: PREVIEW_JSON });
      const result = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", preview: true, effort: "high", provider: "p", concurrency: 4 },
        makeExec(),
      )) as { ignoredParams: string[]; hint: string };

      expect(result.ignoredParams).toStrictEqual(["effort", "provider", "concurrency"]);
      expect(result.hint).toContain("effort, provider, concurrency");
    });

    it("review preview + wait=false 直接拒绝；preview 错类型也拒绝；预览回执坏掉时回显说明", async () => {
      await expect(
        toolOf(host, "ocr_review").execute(
          { repo: "/repo", preview: true, wait: false },
          makeExec(),
        ),
      ).rejects.toThrow(/preview 是秒级前台操作/u);
      await expect(
        toolOf(host, "ocr_review").execute({ repo: "/repo", preview: "yes" }, makeExec()),
      ).rejects.toThrow(/preview 必须是布尔值/u);

      host.shell.scripts.push({ output: "not json" });
      const result = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", preview: true },
        makeExec(),
      )) as string;

      expect(result).toContain("preview 回执");
    });

    it("scan preview + 无效参数：ignoredParams 按 scan 的清单点名", async () => {
      host.shell.scripts.push({ output: PREVIEW_JSON });
      const result = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", preview: true, batch: "none", noPlan: true, maxTokens: 100 },
        makeExec(),
      )) as { ignoredParams: string[] };

      expect(result.ignoredParams).toStrictEqual(["batch", "noPlan"]);
    });

    it("scan preview 不把设置里的缺省值算成「显式给出的无效参数」", async () => {
      // 缺省值只服务于实跑；若在 preview 判完之前就补进 args，那句「以下参数已忽略」
      // 会把设置里的 maxTokens/concurrency 误报成模型这次传的参数。
      host.settingsValue["scanMaxTokens"] = 30_000;
      host.settingsValue["scanConcurrency"] = 4;
      host.shell.scripts.push({ output: PREVIEW_JSON });
      const result = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", preview: true },
        makeExec(),
      )) as { ignoredParams: string[]; hint: string };

      expect(result.ignoredParams).toStrictEqual([]);
      expect(result.hint).not.toContain("已忽略");
    });

    it("scan preview：同一份解析器；正常扫描的 no-* 开关进命令", async () => {
      host.shell.scripts.push({ output: PREVIEW_JSON });
      const result = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", preview: true, path: ["src"] },
        makeExec(),
      )) as { totalFiles: number };

      expect(result.totalFiles).toBe(2);
      expect(String(host.shell.resolveCalls[0]?.command)).toContain("--preview");
      await expect(
        toolOf(host, "ocr_scan").execute({ repo: "/repo", preview: true, wait: false }, makeExec()),
      ).rejects.toThrow(/preview 是秒级前台操作/u);

      host.shell.scripts.push({ output: "not json" });
      const bad = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", preview: true },
        makeExec(),
      )) as string;

      expect(bad).toContain("preview 回执");

      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", wait: true, noPlan: true, noDedup: true, noSummary: true },
        makeExec(),
      );
      const command = String(host.shell.resolveCalls.at(-1)?.command);

      expect(command).toContain("--no-plan");
      expect(command).toContain("--no-dedup");
      expect(command).toContain("--no-summary");
    });
  });

  // ── scan 工具 ───────────────────────────────────────────────────────────────

  describe("ocr_scan", () => {
    let host: FakeHost;

    beforeEach(() => {
      host = makeHost();
      applyPlugin(host);
    });

    it("前台扫描：--path 合并、结果聚合", async () => {
      host.shell.scripts.push({ output: REVIEW_JSON });
      const result = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", path: ["src", "test"], wait: true },
        makeExec(),
      )) as { totalCommentCount: number };
      // 命令词可能是不带路径的 `ocr`（靠 PATH 解析），也可能是随包 launcher 的绝对路径；
      // 而 reaper 还要对整条内层再转义一次。故这里只钉子命令骨架与合并后的 path 列表，
      // 命令词的解析形态由 lib/cli.ts 自己的用例覆盖。
      const command = String(host.shell.resolveCalls[0]?.command);

      expect(command).toMatch(/scan --audience agent/u);
      expect(command).toContain("src,test");
      expect(result.totalCommentCount).toBe(1);
    });

    it("设置里的 scan 缺省值进命令；模型显式给的值优先", async () => {
      // 设置卡那两枚 volatile 位是「缺省值」，不是硬覆盖：这条从工具入口一路走到命令行，
      // 验的是接线（applyScanDefaults 自己的逐格判据在 test/scan-defaults.test.ts）。
      host.settingsValue["scanMaxTokens"] = 30_000;
      host.settingsValue["scanConcurrency"] = 4;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_scan").execute({ repo: "/repo", wait: true }, makeExec());
      const fills = String(host.shell.resolveCalls.at(-1)?.command);

      expect(fills).toContain("--max-tokens 30000");
      expect(fills).toContain("--concurrency 4");

      // 模型显式传了就用它的：设置里的 30000 不许压回来。
      host.settingsValue["scanMaxTokens"] = 30_000;
      host.shell.scripts.push({ output: REVIEW_JSON });
      await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", wait: true, maxTokens: 12_000 },
        makeExec(),
      );
      const explicit = String(host.shell.resolveCalls.at(-1)?.command);

      expect(explicit).toContain("--max-tokens 12000");
      expect(explicit).not.toContain("--max-tokens 30000");
    });

    it("解析失败 ⇒ 回显脱敏原文；未写出文件 ⇒ 抛错且临时目录已清", async () => {
      host.shell.scripts.push({ output: "not json at all" });
      const failed = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as string;

      expect(failed).toMatch(/合法 JSON/u);

      const outPath = String(outputPathOf(String(host.shell.resolveCalls[0]?.command)));
      host.shell.scripts.push({});

      await expect(
        toolOf(host, "ocr_scan").execute({ repo: "/repo", wait: true }, makeExec()),
      ).rejects.toThrow(/未写出 --output 文件/u);
      expect(existsSync(path.dirname(outPath))).toBe(false);
    });

    it("wait=false 后台：tool 字段为 ocr_scan", async () => {
      const receipt = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", wait: false },
        makeExec(),
      )) as { tool: string };

      expect(receipt.tool).toBe("ocr_scan");
    });
  });

  // ── shell 错误映射 ──────────────────────────────────────────────────────────

  describe("runForeground 错误映射", () => {
    let host: FakeHost;
    let preview: FakeTool;

    beforeEach(() => {
      host = makeHost();
      applyPlugin(host);
      preview = toolOf(host, "ocr_delegate_preview");
    });

    it("超时 ⇒ 点名实际生效分钟数与行动建议", async () => {
      host.settingsValue["foregroundWaitMinutes"] = 3;
      host.shell.scripts.push({ exitCode: null, timedOut: true });

      await expect(preview.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /实际生效 3 分钟/u,
      );
    });

    it("宿主收敛之后 ⇒ 报收敛后的值，不报请求值", async () => {
      // 请求 60 分钟，宿主按 shell.maxTimeoutMs 收敛到 10 分钟：文案自称
      // 「实际生效」，就得打印收敛后的那个数——请求值只会把上限说成天文数字
      // （foregroundWaitMinutes 留空时请求值是 2^31-1 ms，即 35791 分钟）。
      host.settingsValue["foregroundWaitMinutes"] = 60;
      host.shell.maxTimeoutMs = 600_000;
      host.shell.scripts.push({ exitCode: null, timedOut: true });

      await expect(preview.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /实际生效 10 分钟/u,
      );
      // 下发给宿主的仍然是请求值本身（收敛是宿主 resolve 的事）。
      expect(host.shell.resolveCalls[0]?.timeoutMs).toBe(3_600_000);
    });

    it("请求值不超过上限时 ⇒ 原样报请求值", async () => {
      host.settingsValue["foregroundWaitMinutes"] = 10;
      host.shell.maxTimeoutMs = 600_000;
      host.shell.scripts.push({ exitCode: null, timedOut: true });

      await expect(preview.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /实际生效 10 分钟/u,
      );
    });

    it("aborted ⇒ 被中止；exit 127 ⇒ 安装指引", async () => {
      host.shell.scripts.push({ exitCode: null, aborted: true });

      await expect(preview.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /被中止/u,
      );

      host.shell.scripts.push({ exitCode: 127 });

      await expect(preview.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /命令不存在/u,
      );
    });

    it("其它退出码 ⇒ stderr（空则退 stdout）、超 800 字符走中间省略、全空只报退出码", async () => {
      host.shell.scripts.push({ exitCode: 1, stderrText: "boom: provider 未配置" });

      await expect(preview.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /exit=1）：boom: provider 未配置/u,
      );

      host.shell.scripts.push({ exitCode: 2, stderrText: "", stdoutText: "y".repeat(900) });

      await expect(preview.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /中间省略/u,
      );

      host.shell.scripts.push({ exitCode: 3, stderrText: "", stdoutText: "" });

      await expect(preview.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /^ocr 执行失败（exit=3）$/u,
      );
    });

    it("workspace 恢复被拒 ⇒ 翻成本包的说明并附上 OCR 原文", async () => {
      // 1.13.10 起 workspace 也允许 --resume，是否接受由 OCR 按 identity 判（基准 commit
      // 或未提交改动变了就拒）。它回的是英文长句，模型读到只会照着抄；本包把这一族翻成
      // 中文说明，原文附在后面供排障。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText:
          'resume rejected: the workspace changed since session "s-1" — resume requires the same uncommitted changes; start a new review instead of resuming',
      });

      await expect(
        toolOf(host, "ocr_review").execute(
          { repo: "/repo", resume: "s-1", wait: true },
          makeExec(),
        ),
      ).rejects.toThrow(/恢复被拒：该会话的评审对象与当前工作区不再一致[\s\S]*resume rejected:/u);
    });

    it("不认识的英文报错原样带回：翻译只做 resume 那一族", async () => {
      // 把不该翻译的也翻译掉，等于让模型读不到真因（与上一条互为对照）。
      host.shell.scripts.push({ exitCode: 1, stderrText: "something else broke: exit 2" });

      await expect(
        toolOf(host, "ocr_review").execute(
          { repo: "/repo", resume: "s-1", wait: true },
          makeExec(),
        ),
      ).rejects.toThrow(/something else broke: exit 2/u);
    });

    it("失败详情里的明文 key 先脱敏再截断", async () => {
      // key 摆在头部截断边界上：截断后头部只剩 key 的前 20 个码元，碎片不满足
      // STANDALONE_KEY 的 20 字符下限，先截断再脱敏时会原样留下；先脱敏时留下的是
      // 完整的 ***REDACTED*** 标记。
      host.shell.scripts.push({
        exitCode: 1,
        stderrText: `HEAD ${"y".repeat(374)} ${PLAIN_KEY} ${"z".repeat(500)} tail`,
      });
      const error = (await preview
        .execute({ repo: "/repo", wait: true }, makeExec())
        .catch((error_: unknown) => error_ as Error)) as Error;

      expect(error.message).toMatch(/REDACTED/u);
      expect(error.message).not.toContain("sk-");
    });

    it("stdout 截断 ⇒ 追加截断说明，有写到磁盘路径时一并给出", async () => {
      host.shell.scripts.push({ stdoutText: "partial", stdoutTruncated: true });
      // "partial" 不是合法 JSON ⇒ preview 走解析失败分支，诚实值就是那段说明字符串。
      const result = (await preview.execute({ repo: "/repo", wait: true }, makeExec())) as string;

      expect(result).toContain("已截断");
      expect(result).not.toContain("完整输出已落盘");

      host.shell.scripts.push({
        stdoutText: "partial",
        stdoutTruncated: true,
        stdoutSpillPath: "/tmp/spill.txt",
      });
      const spilled = (await preview.execute({ repo: "/repo", wait: true }, makeExec())) as string;

      expect(spilled).toContain("/tmp/spill.txt");
    });

    it("foregroundWaitMinutes 非法 ⇒ 按 0 处理并请求宿主上限", async () => {
      host.settingsValue["foregroundWaitMinutes"] = "soon";
      host.shell.scripts.push({ stdoutText: "{}" });
      await preview.execute({ repo: "/repo", wait: true }, makeExec());

      expect(host.shell.resolveCalls[0]?.timeoutMs).toBe(2_147_483_647);
    });

    it("stdout 含 emoji 且被截断 ⇒ 工具结果不留孤立代理（会话日志会被永久毒化）", async () => {
      // 上游同缺陷：一个孤立高代理会让该会话之后的每次 Messages 请求都失败。
      // 这里是按码点逐个走的（for...of 迭代器）：配对成功的代理对交出的是合成的码点
      // （>0xFFFF，必在代理区之外），被切开的孤枚半代理才以 D800–DFFF 的原值现形。
      // 代理区写成十进制分隔符形态：十六进制字面量在本仓被 oxfmt 判小写、被 oxlint
      // 的 number-literal-case 判大写，两条 gate 互斥（shared/lib/text.ts 同款处置）。
      const cjkEmoji =
        "审查结论：此处需修正\u{1F6D1}并补充测试\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}".repeat(60);

      // 自守一：那 3 枚 ZWJ 是实际字符（上面这条是 brief 的逐字 fixture），它们撑着
      // 「周期 28 码元 ⇒ 500 = 17×28 + 24 正好切在 👧 的高代理上」这块地基。ZWJ 一旦被
      // 编辑器/format/sed 抹掉，周期变 25、500 % 25 === 0 ⇒ 切点落在合法对边界
      // （实测末枚变成配好的低代理 U+DC66），本用例就再也咬不住任何东西。
      expect(cjkEmoji).toHaveLength(1680);
      // 自守二：直接钉「裸 slice 在这儿确实切开了代理对」（500 = RAW_ECHO_LIMIT），
      // 与上一条互为备份。
      expect(cjkEmoji.slice(0, 500).isWellFormed()).toBe(false);

      host.shell.scripts.push({ stdoutText: cjkEmoji });
      const result = (await preview.execute({ repo: "/repo", wait: true }, makeExec())) as string;

      // 自守三：另两条无效通道——回显原文这条路真走了吗？真截断了吗？（parseDelegatePreview
      // 哪天收下这份输入就不进 echoRaw 分支；上限哪天形同不设也不留孤立代理。两种都白过。）
      expect(result).toContain("输出解析失败");
      expect(result.length).toBeLessThan(cjkEmoji.length);

      for (const char of result) {
        const point = char.codePointAt(0) ?? 0;

        expect(point >= 55_296 && point <= 57_343, `结果含孤立代理 U+${point.toString(16)}`).toBe(
          false,
        );
      }
    });

    it("失败详情（exit=2）的头尾两切各咬住一枚代理：不留孤立代理、省略号两侧都还在", async () => {
      // failureDetail 的 400/400 两处切点：1122 = 14 + 11×100 + 8，第 400 码元正好是 👨
      // 的高代理（裸前切留下它），倒数第 400 码元正好是 👩 的低代理（裸后切留下它）。
      // 两条裸 slice 的 isWellFormed 自守就是本用例的牙齿：切点哪天不咬代理对了，当场红。
      const detail = `头部哨兵${"·".repeat(10)}${FAMILY.repeat(100)}${"·".repeat(4)}尾部哨兵`;

      expect(detail).toHaveLength(1122);
      expect(detail.slice(0, 400).isWellFormed()).toBe(false);
      expect(detail.slice(-400).isWellFormed()).toBe(false);

      host.shell.scripts.push({ exitCode: 2, stderrText: detail });
      // 拒绝消息就是进会话日志的那一条，要的是全串而不是正则命中的一截。
      const message = String(
        await preview
          .execute({ repo: "/repo", wait: true }, makeExec())
          .catch((error: unknown) => error),
      );

      expect(message.isWellFormed()).toBe(true);

      const halves = message.split(zh.middleEllipsis);

      // 省略号只有一枚 ⇒ 头切与尾切都真的跑了。
      expect(halves).toHaveLength(2);

      const [headHalf = "", tailHalf = ""] = halves;

      // 两半的归属：把 truncateEnd 与 truncateStart 对调同样不留孤立代理（两个函数各自
      // 都是安全的），只会让前后内容掉头 ⇒ 这两条是那次对调的捕手。
      expect(headHalf).toContain("头部哨兵");
      expect(tailHalf).toContain("尾部哨兵");
      // 399 = 400 减掉 truncateStart 丢掉的那枚孤低代理。
      expect(tailHalf).toHaveLength(399);
    });
  });

  describe("delegate 与 session 的输出映射", () => {
    let host: FakeHost;

    beforeEach(() => {
      host = makeHost();
      applyPlugin(host);
    });

    it("preview：正常清单与不合契约的 JSON 两路", async () => {
      const preview = toolOf(host, "ocr_delegate_preview");
      host.shell.scripts.push({
        stdoutText: JSON.stringify({
          mode: "workspace",
          repository: "/repo",
          total_files: 1,
          merge_base: "abc",
          reviewable_files: [
            { path: "a.ts", status: "M", insertions: "3", deletions: 1 },
            "not-an-object",
            { status: "M", insertions: 1 },
          ],
          excluded_files: [{ path: "b.lock" }, "nope", { path: "" }],
        }),
      });
      const result = (await preview.execute({ repo: "/repo", wait: true }, makeExec())) as {
        mergeBase: string | null;
        totalFiles: number;
        reviewableCount: number;
        excludedCount: number;
        insertions: number;
        deletions: number;
        excludedFiles: unknown[];
      };

      expect(result.mergeBase).toBe("abc");
      expect(result.totalFiles).toBe(1);
      expect(result.reviewableCount).toBe(1);
      expect(result.excludedCount).toBe(1);
      expect(result.insertions).toBe(3);
      expect(result.deletions).toBe(1);
      expect(result.excludedFiles).toHaveLength(1);

      host.shell.scripts.push({ stdoutText: '{"error":"nope"}' });
      const bad = (await preview.execute({ repo: "/repo", wait: true }, makeExec())) as string;

      expect(bad).toMatch(/preview 输出解析失败/u);
    });

    it("preview：merge_base 缺席（omitempty）⇒ null，而不是缺字段", async () => {
      const preview = toolOf(host, "ocr_delegate_preview");
      host.shell.scripts.push({
        stdoutText: JSON.stringify({
          mode: "workspace",
          repository: "/repo",
          total_files: 0,
          reviewable_files: [],
        }),
      });
      const result = (await preview.execute({ repo: "/repo", wait: true }, makeExec())) as {
        mergeBase: string | null;
      };

      expect(result.mergeBase).toBeNull();
    });

    it("rule：分组结果与不合契约的 JSON 两路", async () => {
      const rule = toolOf(host, "ocr_delegate_rule");
      host.shell.scripts.push({
        stdoutText: JSON.stringify({
          schema_version: 1,
          groups: [
            { group_id: 1, source: "builtin", pattern: "*.ts", files: ["a.ts"], rule: "看空值" },
            { group_id: 2, source: "builtin", pattern: "*.go", files: [], rule: "空组丢弃" },
            "not-an-object",
          ],
        }),
      });
      const ok = (await rule.execute({ repo: "/repo", paths: ["a.ts"] }, makeExec())) as {
        groupCount: number;
      };

      expect(ok.groupCount).toBe(1);

      host.shell.scripts.push({ stdoutText: "[1,2]" });
      const bad = (await rule.execute({ repo: "/repo", paths: ["a.ts"] }, makeExec())) as string;

      expect(bad).toMatch(/rule 输出解析失败/u);
    });

    it("session：空会话的提示、list 走结构化投影、action 的白名单", async () => {
      const session = toolOf(host, "ocr_session");
      host.shell.scripts.push({ stdoutText: "null" });
      const empty = (await session.execute({ repo: "/repo" }, makeExec())) as {
        sessionOutput: string;
      };

      expect(empty.sessionOutput).toMatch(/暂无历史评审会话/u);

      // comments 的空数组是「该会话没有评论」，不是「没有任何历史会话」；投影必须
      // 保留 kind/total，否则一次成功的查询会被说成没跑过评审。
      host.shell.scripts.push({ stdoutText: "[]" });
      const noComments = (await session.execute(
        { repo: "/repo", action: "comments", id: "s" },
        makeExec(),
      )) as { sessionOutput: Record<string, unknown> };

      expect(noComments.sessionOutput).toMatchObject({ kind: "comments", total: 0 });

      // 超过旧 12KB 闸的 list：投影只保留摘要字段，未知的大字段（这里是 filler）被丢掉，
      // 因此既不会把 payload 截成假完整，也不会把明文 key 带出去。
      host.shell.scripts.push({
        stdoutText: JSON.stringify([
          {
            session_id: "s",
            file_path: "/repo/a.jsonl",
            repo_dir: "/repo",
            review_mode: "workspace",
            selected_files: 2,
            total_comments: 3,
            filler: `${PLAIN_KEY}${"x".repeat(12_500)}`,
          },
        ]),
      });
      const long = (await session.execute({ repo: "/repo", action: "list" }, makeExec())) as {
        sessionOutput: Record<string, unknown>;
      };

      expect(long.sessionOutput).toMatchObject({ kind: "list" });
      expect(JSON.stringify(long.sessionOutput)).toContain('"sessionId":"s"');
      expect(JSON.stringify(long.sessionOutput)).not.toContain(PLAIN_KEY);
      expect(JSON.stringify(long.sessionOutput)).not.toContain("[截断]");

      host.shell.scripts.push({ stdoutText: `[{"session_id":"s","note":"${PLAIN_KEY}"}]` });
      const shown = (await session.execute(
        { repo: "/repo", action: "show", id: "s" },
        makeExec(),
      )) as { sessionOutput: Record<string, unknown> };

      expect(JSON.stringify(shown.sessionOutput)).toContain("s");
      expect(JSON.stringify(shown.sessionOutput)).not.toContain(PLAIN_KEY);

      // session_end 的 retry report 不在 show --json 里：显式 show 时读会话 JSONL 末行，
      // 缺失时保持 null，不能伪造「零重试」。
      const sessionFile = path.join(HOME, "session-retry.jsonl");
      writeFileSync(
        sessionFile,
        `${JSON.stringify({ type: "session_start" })}\n${JSON.stringify({
          type: "session_end",
          llm_retry_report: {
            schema_version: "1",
            total_requests: 5,
            retried_requests: 2,
            total_retries: 3,
            recovered_requests: 1,
            failed_requests: 1,
            cancelled_requests: 0,
          },
        })}\n`,
      );
      host.shell.scripts.push({
        stdoutText: JSON.stringify({
          summary: { session_id: "s", file_path: sessionFile },
          items: [],
        }),
      });
      const withReport = (await session.execute(
        { repo: "/repo", action: "show", id: "s" },
        makeExec(),
      )) as {
        sessionOutput: {
          kind: string;
          retryReport: Record<string, unknown> | null;
        };
      };

      expect(withReport.sessionOutput.retryReport).toMatchObject({
        schemaVersion: "1",
        totalRequests: 5,
        retriedRequests: 2,
        totalRetries: 3,
        failedRequests: 1,
      });

      // 报告缺失/空文件/坏 JSON/末条不是 session_end：一律 null，不伪造零重试。
      const noReportCases: { path: string; body: string }[] = [
        { path: "", body: "" },
        { path: path.join(HOME, "session-empty.jsonl"), body: " \n\n" },
        { path: path.join(HOME, "session-bad.jsonl"), body: "{not-json}\n" },
        {
          path: path.join(HOME, "session-wrong-tail.jsonl"),
          body: `${JSON.stringify({ type: "session_start" })}\n`,
        },
        {
          path: path.join(HOME, "session-end-no-report.jsonl"),
          body: `${JSON.stringify({ type: "session_end" })}\n`,
        },
        {
          path: path.join(HOME, "session-end-empty-report.jsonl"),
          body: `${JSON.stringify({ type: "session_end", llm_retry_report: {} })}\n`,
        },
      ];
      const noReportExecutions = await Promise.all(
        noReportCases.map(async (entry) => {
          if (entry.path !== "") {
            writeFileSync(entry.path, entry.body);
          }
          host.shell.scripts.push({
            stdoutText: JSON.stringify({
              summary: { session_id: "s", file_path: entry.path },
              items: [],
            }),
          });
          return session.execute({ repo: "/repo", action: "show", id: "s" }, makeExec());
        }),
      );
      for (const execution of noReportExecutions) {
        const missing = execution as { sessionOutput: { retryReport: unknown } };

        expect(missing.sessionOutput.retryReport).toBeNull();
      }

      await expect(
        session.execute({ repo: "/repo", action: "rm -rf /" }, makeExec()),
      ).rejects.toThrow(/action 非法/u);

      host.shell.scripts.push({ stdoutText: "" });
      const removed = (await session.execute(
        { repo: "/repo", action: "rm", id: "s1", yes: true },
        makeExec(),
      )) as { hint: string; sessionOutput: string };

      expect(removed.sessionOutput).toBeTypeOf("string");
      expect(removed.hint).toContain("删除命令已成功执行");
      expect(host.shell.resolveCalls.at(-1)?.command).toContain(" session rm ");
      expect(host.shell.resolveCalls.at(-1)?.command).toContain("--yes");
    });

    it("session comments：stdout 被截断时从 spill 读回完整 JSON，默认省略 thinking", async () => {
      const session = toolOf(host, "ocr_session");
      const spill = path.join(HOME, "session-comments-spill.json");
      writeFileSync(
        spill,
        JSON.stringify([
          {
            path: "a.ts",
            content: "正文",
            thinking: `推理${"x".repeat(8000)}`,
            severity: "high",
            category: "bug",
            start_line: 3,
            end_line: 4,
          },
          { path: "b.ts", content: "第二条", severity: "low" },
        ]),
      );
      // 宿主只交回被截断的 stdout，完整 JSON 在 spillPath；插件必须读回后者。
      host.shell.scripts.push({
        stdoutText: '[{"path":"a.ts","content":"截断',
        stdoutTruncated: true,
        stdoutSpillPath: spill,
      });
      const result = (await session.execute(
        { repo: "/repo", action: "comments", id: "s" },
        makeExec(),
      )) as {
        sessionOutput: {
          kind: string;
          total: number;
          comments: { content: string; thinking?: string }[];
          thinkingOmitted: number;
        };
      };
      const projected = result.sessionOutput;

      expect(projected.kind).toBe("comments");
      expect(projected.total).toBe(2);
      expect(projected.comments).toHaveLength(2);
      expect(projected.comments[0]?.content).toBe("正文");
      expect(projected.comments[0]?.thinking).toBeUndefined();
      expect(projected.thinkingOmitted).toBe(1);
      expect(JSON.stringify(result.sessionOutput)).not.toContain("推理");

      // 结构化投影仍是模型可见输出：评论正文/代码片段里出现密钥形态时必须脱敏，
      // 不能因为从 raw 改成 JSON 投影就绕过 output.ts 那道闸。
      host.shell.scripts.push({
        stdoutText: JSON.stringify([{ path: "a.ts", content: `正文 ${PLAIN_KEY}` }]),
      });
      const redacted = (await session.execute(
        { repo: "/repo", action: "comments", id: "s" },
        makeExec(),
      )) as { sessionOutput: Record<string, unknown> };

      expect(JSON.stringify(redacted.sessionOutput)).not.toContain(PLAIN_KEY);
    });

    it("session 参数守卫、spill 读回失败与 export 缺文件都走可读错误", async () => {
      const session = toolOf(host, "ocr_session");

      await expect(
        session.execute(
          { repo: "/repo", action: "comments", id: "s", includeThinking: "yes" },
          makeExec(),
        ),
      ).rejects.toThrow(/includeThinking 必须/u);
      await expect(
        session.execute(
          { repo: "/repo", action: "comments", id: "s", commentLimit: 0 },
          makeExec(),
        ),
      ).rejects.toThrow(/commentLimit 需要/u);

      host.shell.scripts.push({ stdoutText: '[{"path":"a.ts","content":"正文"}]' });
      const ok = (await session.execute(
        { repo: "/repo", action: "comments", id: "s", includeThinking: true, commentLimit: 2 },
        makeExec(),
      )) as { sessionOutput: Record<string, unknown> };

      expect(ok.sessionOutput).toMatchObject({ kind: "comments" });

      // stdout 被截断但 spill 文件读不回来：退回截断原文，不能把整次调用打成失败。
      host.shell.scripts.push({
        stdoutText: '[{"path":"a.ts","content":"trunc',
        stdoutTruncated: true,
        stdoutSpillPath: path.join(HOME, "missing-spill.json"),
      });
      const fallback = (await session.execute(
        { repo: "/repo", action: "comments", id: "s" },
        makeExec(),
      )) as { sessionOutput: string };

      expect(fallback.sessionOutput).toContain("trunc");

      // export exit 0 但 SQLite 没写出 HTML：拒绝而不是把半成品路径交出去。
      host.shell.scripts.push({ stdoutText: "[]" });

      await expect(
        session.execute({ repo: "/repo", action: "export", id: "s" }, makeExec()),
      ).rejects.toThrow(/预期 HTML 没有出现/u);
    });

    it("preview：backgroundFile / rule / maxGitProcs 都接线，rule 也进 delegate rule", async () => {
      const repo = mkdtempSync(path.join(tmpdir(), "ocr-delegate-params-"));
      writeFileSync(path.join(repo, "rule.json"), "{}");
      writeFileSync(path.join(repo, "bg.md"), "background");
      const preview = toolOf(host, "ocr_delegate_preview");
      host.shell.scripts.push({
        stdoutText: JSON.stringify({
          mode: "workspace",
          repository: repo,
          total_files: 0,
          reviewable_files: [],
          excluded_files: [],
        }),
      });
      await preview.execute(
        {
          repo,
          backgroundFile: "bg.md",
          rule: "rule.json",
          maxGitProcs: 4,
        },
        makeExec(),
      );
      const previewCommand = String(host.shell.resolveCalls.at(-1)?.command);

      expect(previewCommand).toContain("--background-file");
      expect(previewCommand).toContain("--rule");
      expect(previewCommand).toContain("--max-git-procs 4");

      const rule = toolOf(host, "ocr_delegate_rule");
      host.shell.scripts.push({
        stdoutText: JSON.stringify({ schema_version: 1, groups: [] }),
      });
      await rule.execute({ repo, paths: ["a.ts"], rule: "rule.json" }, makeExec());

      expect(String(host.shell.resolveCalls.at(-1)?.command)).toContain("--rule");

      rmSync(repo, { recursive: true, force: true });
    });

    it("preview：完整 JSON 超过桶上限时分桶保留 1000 条，并如实报 dropped", async () => {
      const preview = toolOf(host, "ocr_delegate_preview");
      const reviewable = Array.from({ length: 1001 }, (_entry, index) => ({
        path: `f${index}.ts`,
        status: "modified",
        insertions: 1,
        deletions: 0,
      }));
      const excluded = Array.from({ length: 1001 }, (_entry, index) => ({
        path: `e${index}.lock`,
        exclude_reason: "binary",
      }));
      host.shell.scripts.push({
        stdoutText: JSON.stringify({
          mode: "workspace",
          repository: "/repo",
          total_files: 2002,
          reviewable_files: reviewable,
          excluded_files: excluded,
        }),
      });
      const result = (await preview.execute({ repo: "/repo" }, makeExec())) as {
        reviewableFiles: unknown[];
        excludedFiles: unknown[];
        reviewableDropped: number;
        excludedDropped: number;
        reviewableCount: number;
        excludedCount: number;
      };

      expect(result.reviewableFiles).toHaveLength(1000);
      expect(result.excludedFiles).toHaveLength(1000);
      expect(result.reviewableDropped).toBe(1);
      expect(result.excludedDropped).toBe(1);
      expect(result.reviewableCount).toBe(1001);
      expect(result.excludedCount).toBe(1001);
    });

    it("session compare：结构化四桶，compare 子命令带两个 -- 后的位置参数", async () => {
      const session = toolOf(host, "ocr_session");
      host.shell.scripts.push({ stdoutText: COMPARE_JSON });
      const result = (await session.execute(
        { repo: "/repo", action: "compare", before: "b", after: "a" },
        makeExec(),
      )) as { before: { sessionId: string }; counts: { new: number; resolved: number } };

      expect(result.before.sessionId).toBe("b");
      expect(result.counts).toStrictEqual({ new: 1, persisting: 0, resolved: 1, notReviewed: 0 });
      expect(String(host.shell.resolveCalls[0]?.command)).toContain(
        "session compare --json --repo '/repo' -- 'b' 'a'",
      );
      await expect(
        session.execute({ repo: "/repo", action: "compare", before: "b" }, makeExec()),
      ).rejects.toThrow(/需要同时给出 before 与 after/u);

      // 退出 0 但回执不是四桶 JSON：原样回显，不把坏回执说成「没有变化」。
      host.shell.scripts.push({ stdoutText: "not json" });
      const bad = (await session.execute(
        { repo: "/repo", action: "compare", before: "b", after: "a" },
        makeExec(),
      )) as { sessionOutput: string; hint: string };

      expect(bad.sessionOutput).toContain("not json");
      expect(bad.hint).toContain("new");
    });

    it("session export：返回 HTML 路径；comments 的 severity/category 进命令", async () => {
      const session = toolOf(host, "ocr_session");
      // 替身按命令里的 --output 写文件：导出路径必须真的存在，插件才会交回它。
      host.shell.scripts.push({ output: "<html>review</html>" });
      const exported = (await session.execute(
        { repo: "/repo", action: "export", id: "s1" },
        makeExec(),
      )) as { sessionOutput: string; hint: string };

      expect(exported.sessionOutput.endsWith(path.join(EXPORT_HTML))).toBe(true);
      // 导出的 HTML 是给用户看的成品，不是喂回模型的正文：hint 必须点出交付路径（present），
      // 否则模型多半只把它当一条日志，用户永远看不到那份报告。
      expect(exported.hint).toContain("present");
      expect(String(host.shell.resolveCalls[0]?.command)).toContain("session export");

      rmSync(path.dirname(exported.sessionOutput), { recursive: true, force: true });
      host.shell.scripts.push({ stdoutText: "[]" });
      await session.execute(
        {
          repo: "/repo",
          action: "comments",
          id: "s1",
          severity: ["high"],
          category: ["bug"],
        },
        makeExec(),
      );
      const command = String(host.shell.resolveCalls.at(-1)?.command);

      expect(command).toContain("--severity 'high'");
      expect(command).toContain("--category 'bug'");
      expect(command).toContain("-- 's1'");

      // export 子进程失败：拒绝并且不把半成品路径交出去。
      host.shell.scripts.push({ exitCode: 1, stderrText: "export failed" });

      await expect(
        session.execute({ repo: "/repo", action: "export", id: "s1" }, makeExec()),
      ).rejects.toThrow(/export failed/u);
    });
  });

  describe("规则诊断与 LLM 诊断", () => {
    let host: FakeHost;

    beforeEach(() => {
      host = makeHost();
      applyPlugin(host);
    });

    it("rules check：走 --repo 与 -- 后的文件路径，原样回显", async () => {
      host.shell.scripts.push({ stdoutText: "File: src/a.ts\nSource: System built-in\n" });
      const result = (await toolOf(host, "ocr_rules_check").execute(
        { repo: "/repo", path: "src/a.ts" },
        makeExec(),
      )) as { output: string; hint: string };

      expect(result.output).toContain("Source: System built-in");
      expect(result.hint).toContain("Source");
      expect(String(host.shell.resolveCalls[0]?.command)).toContain(
        "rules check --repo '/repo' -- 'src/a.ts'",
      );

      host.shell.scripts.push({ stdoutText: "x".repeat(12_001) });
      const long = (await toolOf(host, "ocr_rules_check").execute(
        { repo: "/repo", path: "src/a.ts" },
        makeExec(),
      )) as { output: string };

      expect(long.output).toContain("[截断]");
    });

    it("llm：providers 走 --json 并解析目录；坏 JSON 回退；models 保持文本", async () => {
      const rows = [
        {
          name: "anthropic",
          displayName: "Anthropic Claude API",
          protocol: "anthropic",
          baseUrl: "https://api.anthropic.com",
          models: ["claude-a"],
        },
      ];
      host.shell.scripts.push({ stdoutText: JSON.stringify(rows) });
      const providers = (await toolOf(host, "ocr_llm").execute(
        { action: "providers" },
        makeExec(),
      )) as { output: string };

      expect(JSON.parse(providers.output)).toStrictEqual(rows);
      expect(String(host.shell.resolveCalls[0]?.command)).toContain(
        "llm providers --json --color never",
      );

      // 旧 CLI 或警告混进 stdout 时，形状闸回 null，诊断工具退回原文本而不硬失败。
      host.shell.scripts.push({ stdoutText: "Built-in providers:\n" });
      const fallback = (await toolOf(host, "ocr_llm").execute(
        { action: "providers" },
        makeExec(),
      )) as { output: string };

      expect(fallback.output).toContain("Built-in providers");

      host.shell.scripts.push({ stdoutText: "gpt-6\n" });
      await toolOf(host, "ocr_llm").execute({ action: "models" }, makeExec());

      expect(String(host.shell.resolveCalls.at(-1)?.command)).toContain("llm models --color never");

      host.shell.scripts.push({ stdoutText: "y".repeat(12_001) });
      const long = (await toolOf(host, "ocr_llm").execute({ action: "providers" }, makeExec())) as {
        output: string;
      };

      expect(long.output).toContain("[截断]");
      await expect(toolOf(host, "ocr_llm").execute({ action: "test" }, makeExec())).rejects.toThrow(
        /action 非法/u,
      );
      await expect(toolOf(host, "ocr_llm").execute({ action: 3 }, makeExec())).rejects.toThrow(
        /action 非法/u,
      );
    });
  });

  // ── 官方配置通道（createGateway） ───────────────────────────────────────────

  describe("createGateway 的官方通道门面", () => {
    type GatewayArg = Parameters<typeof createGateway>[0];

    it("health 如实报告两个服务的装配状态", () => {
      // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是两服务都装配的基线。
      expect(createGateway(makeHost() as unknown as GatewayArg).health()).toStrictEqual({
        settings: true,
        credentials: true,
      });
      expect(
        createGateway(
          // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是settings 与 credentials 双双缺席这一档。
          makeHost({ settingsService: false, credentialsService: false }) as unknown as GatewayArg,
        ).health(),
      ).toStrictEqual({ settings: false, credentials: false });
    });

    it("descriptors() 原样透传 settings.describe()（不做任何 YAML 再解析）", () => {
      // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是基线（descriptors 原样透传）。
      const gateway = createGateway(makeHost() as unknown as GatewayArg);

      expect(gateway.descriptors().map((descriptor) => descriptor.ns)).toContain("llm-pi-ai");
    });

    it("descriptors() 在 settings 服务缺席时抛可读错，不返回空表", () => {
      // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是settings 服务缺席这一档。
      const gateway = createGateway(makeHost({ settingsService: false }) as unknown as GatewayArg);

      expect(() => gateway.descriptors()).toThrow(/设置服务/u);
    });

    it("configurableProviders 透传 llm 目录；服务缺席与抛错都降级为空表", () => {
      expect(
        // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是基线（configurableProviders 透传）。
        createGateway(makeHost() as unknown as GatewayArg).configurableProviders?.(),
      ).toStrictEqual([
        {
          provider: "deepseek-official",
          displayName: "DeepSeek API",
          settingsNs: "llm-deepseek-api-key",
        },
      ]);
      expect(
        createGateway(
          // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是llm 服务缺席这一档。
          makeHost({ llmService: false }) as unknown as GatewayArg,
        ).configurableProviders?.(),
      ).toStrictEqual([]);
      expect(
        createGateway(
          // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是llm 目录读取抛错这一档。
          makeHost({ llmReject: true }) as unknown as GatewayArg,
        ).configurableProviders?.(),
      ).toStrictEqual([]);
    });

    it("credentialConfigured 走 describe、credentialSource 走 resolve，只回存在性/层 id", async () => {
      const host = makeHost();
      // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是基线（凭据问答）。
      const gateway = createGateway(host as unknown as GatewayArg);

      await expect(gateway.credentialConfigured("AMD_API_KEY")).resolves.toBe(true);
      await expect(gateway.credentialSource("AMD_API_KEY")).resolves.toBe("file");
      await expect(gateway.credentialConfigured("MISSING_KEY")).resolves.toBe(false);
      await expect(gateway.credentialSource("MISSING_KEY")).resolves.toBeUndefined();
      expect(host.describedRefs).toStrictEqual(["AMD_API_KEY", "MISSING_KEY"]);
      expect(host.resolvedRefs).toStrictEqual(["AMD_API_KEY", "MISSING_KEY"]);
    });

    it("服务缺席时两个凭据问题一律降级（false / undefined，不抛）", async () => {
      const gateway = createGateway(
        // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是credentials 服务缺席这一档。
        makeHost({ credentialsService: false }) as unknown as GatewayArg,
      );

      await expect(gateway.credentialConfigured("AMD_API_KEY")).resolves.toBe(false);
      await expect(gateway.credentialSource("AMD_API_KEY")).resolves.toBeUndefined();
    });

    it("不合 ref 语法的名不去烦凭据服务（官方 isCredentialRefName 的语义）", async () => {
      const host = makeHost();
      // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是基线（非法 ref 名不打扰凭据服务）。
      const gateway = createGateway(host as unknown as GatewayArg);

      await expect(gateway.credentialConfigured("9BAD-KEY")).resolves.toBe(false);
      await expect(gateway.credentialSource("")).resolves.toBeUndefined();
      expect(host.describedRefs).toStrictEqual([]);
      expect(host.resolvedRefs).toStrictEqual([]);
    });

    it("resolve 命中但值为空串 ⇒ 按未配置处理（凭据层「空值即不存在」的同款规则）", async () => {
      // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是resolve 命中但值为空串这一档。
      const gateway = createGateway(makeHost({ emptyValue: true }) as unknown as GatewayArg);

      await expect(gateway.credentialSource("AMD_API_KEY")).resolves.toBeUndefined();
    });

    it("凭据服务 describe 抛错 ⇒ 与「未配置」同一降级面，不外抛成 500", async () => {
      // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是credentials.describe 抛错这一档。
      const gateway = createGateway(makeHost({ credentialsReject: true }) as unknown as GatewayArg);

      await expect(gateway.credentialConfigured("AMD_API_KEY")).resolves.toBe(false);
    });

    it("凭据服务 resolve 抛错 ⇒ 按未配置处理（应用据此拒绝，热路径不炸）", async () => {
      // type-escape: createGateway 的形参是官方 HostCtx（含 Context/Fiber 等宿主侧类型），FakeHost 只是按被调用面手写的结构替身，要让替身进被测门面只能在这一处收口；本条替换的是credentials.resolve 抛错这一档。
      const gateway = createGateway(makeHost({ credentialsReject: true }) as unknown as GatewayArg);

      await expect(gateway.credentialSource("AMD_API_KEY")).resolves.toBeUndefined();
    });
  });

  // ── 前台耗时 ────────────────────────────────────────────────────────────────

  describe("前台长任务在回执里报墙钟耗时（后台不报）", () => {
    let host: FakeHost;

    beforeEach(() => {
      host = makeHost();
      applyPlugin(host);
    });

    it("review 前台成功 ⇒ hint 尾部多一句耗时，前缀仍是摘要", async () => {
      host.shell.scripts.push({ output: REVIEW_JSON });
      const ok = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as { hint: string };
      const lines = ok.hint.split("\n");

      expect(lines[0]).toBe(zh.reviewSummaryHint);
      // 第二行是耗时：stub 的 shell 立刻返回，所以这里只能钉形态（`…为 <数字+单位>（…）`），
      // 精确数字由 test/duration.test.ts 独立钉住。
      expect(lines[1]).toMatch(/^本次前台执行的实际墙钟耗时为 \d+[a-z]+/u);
      // 文案里点明了口径（含子进程起停、不含排队），否则模型会把这段墙钟当成 OCR 的净耗时。
      expect(lines[1]).toContain("排队");
    });

    it("scan 前台同样带耗时（两条长任务走同一个 runForeground）", async () => {
      host.shell.scripts.push({ output: REVIEW_JSON });
      const ok = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as { hint: string };

      expect(ok.hint.split("\n")[0]).toBe(zh.reviewSummaryHint);
      expect(ok.hint).toMatch(/本次前台执行的实际墙钟耗时为 \d+[a-z]+/u);
    });

    it("后台启动回执不带耗时（耗时属于作业记录，模型用 job_output 看）", async () => {
      const receipt = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: false },
        makeExec(),
      )) as Record<string, unknown>;

      // 后台回执是结构化对象：既没有 hint 位，也不许把耗时塞进别的字段。
      expect(receipt["hint"]).toBeUndefined();
      expect(JSON.stringify(receipt)).not.toContain("墙钟");

      const [proc] = host.shell.procs;
      proc?.settle();
      await settledTick();
    });

    it("解析失败分支不受影响：那条回执是说明字符串，本来就没有 hint 位", async () => {
      host.shell.scripts.push({ output: `{"error":"auth failed"}` });
      const failed = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as string;

      expect(failed).toBeTypeOf("string");
      expect(failed).toContain("输出解析失败");
      expect(failed).not.toContain("墙钟");
    });
  });

  describe("外部 CLI 版本核对：实测值让模型也看得见", () => {
    it("实测与核对版本不同 ⇒ 摘要的 hint 尾部多出那一句，并把两个数字都写出来", async () => {
      const host = await hostWithMeasuredVersion("open-code-review 9.9.9 darwin/arm64\n");
      host.shell.scripts.push({ output: REVIEW_JSON });
      const ok = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as {
        hint: string;
      };

      expect(ok.hint.startsWith(zh.reviewSummaryHint)).toBe(true);
      expect(ok.hint).toContain("9.9.9");
      expect(ok.hint).toContain(EXPECTED_OCR_CLI_VERSION);
    });

    it("实测就是核对的那一版 ⇒ 不给模型编一个没发生过的版本问题", async () => {
      const host = await hostWithMeasuredVersion(VERSION_OK_OUT);
      host.shell.scripts.push({ output: REVIEW_JSON });
      const ok = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as {
        hint: string;
      };

      // hint 现在是两段：摘要 + 前台耗时（见「前台耗时」那一组用例）。这条只钉版本那一段——
      // 版本一致时不许出现任何版本结论，耗时是另一条独立的信息，不是「编出来的问题」。
      expect(firstLineOf(ok.hint)).toBe(zh.reviewSummaryHint);
      expect(ok.hint).not.toContain(EXPECTED_OCR_CLI_VERSION);
    });

    it("没测过（自检关着又没点检测）⇒ 不报任何版本结论，也不因此少给一份摘要", async () => {
      const host = makeHost();
      applyPlugin(host);
      host.shell.scripts.push({ output: REVIEW_JSON });
      const ok = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as {
        hint: string;
      };

      expect(firstLineOf(ok.hint)).toBe(zh.reviewSummaryHint);
      expect(host.shell.resolveCalls).toHaveLength(1);
    });

    it("装载期自检的 shell 基础设施故障不产生未处理 rejection（自检失败不许杀宿主）", async () => {
      const host = makeHost();
      host.settingsValue["startupVerify"] = true;
      // 版本探测消费一条脚本，在 result() 上抛。
      host.shell.scripts.push({ throws: new Error("shell down") });
      const rejections = await collectUnhandledRejections(async () => {
        applyPlugin(host);
        await settledTick();
      });

      expect(
        rejections,
        "fire-and-forget 自检漏 catch 会把未处理 rejection 交给 Node",
      ).toStrictEqual([]);
      // 探测真发起了：否则上面的空数组只是「没跑」而不是「跑过且没漏」。
      expect(host.shell.resolveCalls).toHaveLength(1);
    });

    it("ocr_scan 走同一句：两个自驱 LLM 的工具都吃同一份实测值", async () => {
      const host = await hostWithMeasuredVersion("open-code-review 0.0.1 linux/amd64\n");
      host.shell.scripts.push({ output: REVIEW_JSON });
      const ok = (await toolOf(host, "ocr_scan").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as {
        hint: string;
      };

      expect(ok.hint).toContain("0.0.1");
    });
  });

  // ── i18n：host 半文案随官方 locale 偏好切换（zh 为默认，en 为补齐）────────────
  describe("host 文案双语（describe() 里 locale 那条的偏好）", () => {
    it("preference=en-US：工具 description 与参数说明整份是英文，不残留中文", () => {
      const host = makeHost({ locale: { preference: "en-US" } });
      applyPlugin(host);
      const review = toolOf(host, "ocr_review");

      expect(review.description).toBe(MESSAGES.en.reviewToolDescription);
      expect(JSON.stringify(review.parameters)).not.toMatch(/[\u4E00-\u9FFF]/u);

      // tuningParams 的 {unit} 插值在两语下都被换成实际量词（不留下未替换的占位符）。
      const concurrency = (
        review.parameters as { properties: { concurrency: { description: string } } }
      ).properties.concurrency.description;

      expect(concurrency).toBe("Concurrent group count (OCR --concurrency; unset = OCR native 8)");
      expect(toolOf(host, "ocr_scan").description).toBe(MESSAGES.en.scanToolDescription);
      expect(JSON.stringify(toolOf(host, "ocr_scan").parameters)).toContain("Per-file tool-call");
      expect(host.sections[0]?.text).toBe(MESSAGES.en.routingSummary);
      // 全文不是丢了，而是搬进 skill：语言必须跟着同一份偏好走。
      expect(host.skillsRegistered[0]?.content).toBe(MESSAGES.en.routingText);
    });

    it("工具说明明确 maxComments 是设置项，不是调用参数，且两语都写", () => {
      const zhHost = makeHost();
      applyPlugin(zhHost);
      const zhReview = toolOf(zhHost, "ocr_review");
      const zhScan = toolOf(zhHost, "ocr_scan");

      expect(zhReview.description).toContain(
        "maxComments 是设置卡里的全局设置项，不是 ocr_review 的调用参数",
      );
      expect(zhScan.description).toContain(
        "maxComments 是设置卡里的全局设置项，不是 ocr_scan 的调用参数",
      );
      expect(
        Object.keys((zhReview.parameters as { properties: Record<string, unknown> }).properties),
      ).not.toContain("maxComments");

      const enHost = makeHost({ locale: { preference: "en-US" } });
      applyPlugin(enHost);
      const enReview = toolOf(enHost, "ocr_review");
      const enScan = toolOf(enHost, "ocr_scan");

      expect(enReview.description).toContain(
        "maxComments is a global setting on the settings card, not an ocr_review parameter",
      );
      expect(enScan.description).toContain(
        "maxComments is a global setting on the settings card, not an ocr_scan parameter",
      );
      expect(
        Object.keys((enReview.parameters as { properties: Record<string, unknown> }).properties),
      ).not.toContain("maxComments");
    });

    it("工具说明明确 timeoutMinutes 是 OCR --timeout，不是设置项 foregroundWaitMinutes", () => {
      const zhHost = makeHost();
      applyPlugin(zhHost);
      const zhReview = toolOf(zhHost, "ocr_review");
      const zhScan = toolOf(zhHost, "ocr_scan");

      expect(zhReview.description).toContain(
        "timeoutMinutes 是本次调用透传给 OCR 的每任务 --timeout",
      );
      expect(zhScan.description).toContain(
        "timeoutMinutes 是本次调用透传给 OCR 的每任务 --timeout",
      );
      expect(zhReview.description).toContain("foregroundWaitMinutes");
      expect(zhScan.description).toContain("foregroundWaitMinutes");
      expect(
        Object.keys((zhReview.parameters as { properties: Record<string, unknown> }).properties),
      ).toContain("timeoutMinutes");
      expect(
        Object.keys((zhReview.parameters as { properties: Record<string, unknown> }).properties),
      ).not.toContain("foregroundWaitMinutes");

      const enHost = makeHost({ locale: { preference: "en-US" } });
      applyPlugin(enHost);
      const enReview = toolOf(enHost, "ocr_review");
      const enScan = toolOf(enHost, "ocr_scan");

      expect(enReview.description).toContain("timeoutMinutes is the per-task OCR --timeout");
      expect(enScan.description).toContain("timeoutMinutes is the per-task OCR --timeout");
      expect(enReview.description).toContain("foregroundWaitMinutes");
      expect(enScan.description).toContain("foregroundWaitMinutes");
    });

    it("locale 未注册或 preference 为中文系 ⇒ 中文默认（未注册不抛）", () => {
      const unset = makeHost();
      applyPlugin(unset);

      expect(toolOf(unset, "ocr_review").description).toBe(MESSAGES.zh.reviewToolDescription);
      expect(unset.sections[0]?.text).toBe(MESSAGES.zh.routingSummary);
      expect(unset.skillsRegistered[0]?.content).toBe(MESSAGES.zh.routingText);

      const explicit = makeHost({ locale: { preference: "zh-Hans-CN" } });
      applyPlugin(explicit);

      expect(toolOf(explicit, "ocr_session").description).toBe(MESSAGES.zh.sessionToolDescription);

      const bogus = makeHost({ locale: { preference: "klingon" } });
      applyPlugin(bogus);

      expect(toolOf(bogus, "ocr_scan").description).toBe(MESSAGES.zh.scanToolDescription);
    });

    it("执行期回显按当前语言：超时、解析失败（脱敏与截断次序不变）、hint 全英文", async () => {
      const host = makeHost({ locale: { preference: "en" } });
      applyPlugin(host);
      const review = toolOf(host, "ocr_review");
      host.settingsValue["foregroundWaitMinutes"] = 2;
      host.shell.scripts.push({ exitCode: null, timedOut: true });

      await expect(review.execute({ repo: "/repo", wait: true }, makeExec())).rejects.toThrow(
        /^ocr timed out \(effective 2 min = min\(request, shell\.maxTimeoutMs\)\)/u,
      );

      host.shell.scripts.push({ output: `{"error":"auth failed api_key=${PLAIN_KEY}"}` });
      const failed = (await review.execute({ repo: "/repo", wait: true }, makeExec())) as string;

      expect(failed).toMatch(
        /ocr output parsing failed: OCR output has an invalid or missing status: \(none\)/u,
      );
      // 先把单位对齐：{limit} 插进去的是 RAW_ECHO_LIMIT=500，而 echoRaw 到 truncateEnd 那一刀按
      // **UTF-16 码元**数计（一张 emoji 占 2 枚）——写 "characters"/"字符" 会把给模型的说明
      // 夸大约一倍。故这里钉的是单位词本身：换成"码元"以外的任何写法这条就红。
      expect(failed).toContain("first 500 UTF-16 code units of the raw output (redacted)");
      expect(failed).not.toContain(PLAIN_KEY);

      host.shell.scripts.push({ output: REVIEW_JSON });
      const ok = (await review.execute({ repo: "/repo", wait: true }, makeExec())) as {
        hint: string;
      };

      expect(firstLineOf(ok.hint)).toBe(MESSAGES.en.reviewSummaryHint);
    });

    it("命令构造层的拒绝理由也随 en（绝对路径 / 错类型 / 空清单三类闸判定不变）", async () => {
      const host = makeHost({ locale: { preference: "en" } });
      applyPlugin(host);
      const review = toolOf(host, "ocr_review");

      await expect(review.execute({ repo: "relative" }, makeExec())).rejects.toThrow(
        "repo must be an absolute path: relative",
      );
      await expect(review.execute({ repo: "/repo", commit: 12_345 }, makeExec())).rejects.toThrow(
        "commit must be a string (got 12345)",
      );
      await expect(
        toolOf(host, "ocr_delegate_rule").execute({ repo: "/repo", paths: [] }, makeExec()),
      ).rejects.toThrow("paths is required");

      // 同一份入参在中文那份下同判同抛，只是文案不同。
      const zhHost = makeHost();
      applyPlugin(zhHost);

      await expect(
        toolOf(zhHost, "ocr_review").execute({ repo: "relative" }, makeExec()),
      ).rejects.toThrow("repo 必须是绝对路径：relative");
    });

    it("后台回执 / delegate / session 的回显同样按 en，且明文 key 绝不出门", async () => {
      const host = makeHost({ locale: { preference: "en" } });
      applyPlugin(host);
      const receipt = (await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: false },
        makeExec(),
      )) as { polling: string };

      expect(receipt.polling).toBe(MESSAGES.en.backgroundPolling);

      const preview = toolOf(host, "ocr_delegate_preview");
      host.shell.scripts.push({ stdoutText: '{"error":"nope"}' });
      const badPreview = (await preview.execute(
        { repo: "/repo", wait: true },
        makeExec(),
      )) as string;

      expect(badPreview).toMatch(/^ocr delegate preview output parsing failed/u);

      const rule = toolOf(host, "ocr_delegate_rule");
      host.shell.scripts.push({
        stdoutText: JSON.stringify({ groups: [{ files: ["a.ts"], rule: "r" }] }),
      });
      const goodRule = (await rule.execute({ repo: "/repo", paths: ["a.ts"] }, makeExec())) as {
        hint: string;
      };

      expect(goodRule.hint).toBe(MESSAGES.en.ruleHint);

      const session = toolOf(host, "ocr_session");
      host.shell.scripts.push({ stdoutText: "null" });
      const empty = (await session.execute({ repo: "/repo" }, makeExec())) as {
        sessionOutput: string;
        hint: string;
      };

      expect(empty.sessionOutput).toBe(MESSAGES.en.sessionEmpty);
      expect(empty.hint).toBe(MESSAGES.en.sessionResumeHint);
    });
  });

  describe("部署值：stdoutMaxBytes / llmTestTimeoutMs / ocrBackgroundMaxMs", () => {
    it("默认：前台 stdout 上限 400k，截断说明报同一个数", async () => {
      const host = makeHost();
      applyPlugin(host);
      host.shell.scripts.push({ stdoutText: "partial", stdoutTruncated: true });
      const text = (await toolOf(host, "ocr_delegate_preview").execute(
        { repo: "/repo" },
        makeExec(),
      )) as string;

      expect(host.shell.resolveCalls[0]?.stdoutMaxBytes).toBe(400_000);
      expect(text).toContain("400000");
    });

    it("行 config 覆盖：resolve 的 stdoutMaxBytes 与截断说明都按行值走", async () => {
      const host = makeHost();
      host.settingsValue["stdoutMaxBytes"] = 1234;
      applyPlugin(host);
      host.shell.scripts.push({ stdoutText: "partial", stdoutTruncated: true });
      const text = (await toolOf(host, "ocr_delegate_preview").execute(
        { repo: "/repo" },
        makeExec(),
      )) as string;

      expect(host.shell.resolveCalls[0]?.stdoutMaxBytes).toBe(1234);
      // 报数失真 = 模型按错的余量规划检索：说明里必须是配置值，而不是写死的 400k。
      expect(text).toContain("1234");
      expect(text).not.toContain("400000");
    });

    it("行 config 的覆盖：后台缓冲上限与 enforceOcrDeadline 的兜底窗口来自同一处", async () => {
      const host = makeHost();
      host.settingsValue["stdoutMaxBytes"] = 4321;
      host.settingsValue["ocrBackgroundMaxMs"] = 5000;
      const spy = registryRecordingWaits(host.jobs);
      host.jobs = spy.registry;
      applyPlugin(host);
      await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: false }, makeExec());

      expect(host.shell.resolveCalls[0]?.stdoutMaxBytes).toBe(4321);
      expect(spy.waits[0]).toBe(5000);
    });

    it("三个新字段都不标 volatile ⇒ 不进设置卡表单", () => {
      // type-escape: volatileFormOf 读的是 schema 运行期的 dict/meta，公开类型不暴露 dict，故与 configDict 同法收成 SchemaNode
      const form = volatileFormOf(plugin.Config as unknown as SchemaNode);

      expect(form?.toSorted()).toStrictEqual(EDITABLE);

      for (const key of DEPLOYMENT) {
        expect(configDict()[key]?.meta?.["volatile"]).toBeUndefined();
      }
    });
  });

  describe("外部 CLI 可用性前置：两条路都没有候选时不起进程", () => {
    /** 七个工具各自的必填形态（与它们各自的入参闸一致，只为了让 run 走到前置这一行）。 */
    const TOOL_ARGS: Record<string, Record<string, unknown>> = {
      ocr_review: { repo: "/repo" },
      ocr_scan: { repo: "/repo" },
      ocr_delegate_preview: { repo: "/repo" },
      ocr_delegate_rule: { repo: "/repo", paths: ["src/a.ts"] },
      ocr_session: { repo: "/repo", action: "list" },
      ocr_rules_check: { repo: "/repo", path: "src/a.ts" },
      ocr_llm: { action: "providers" },
    };

    it("none ⇒ 七个工具一律拒绝，且连一次 resolve 都没发生", async () => {
      const host = makeHost();
      applyPlugin(host, noneProbe);
      // 七个调用并发跑（测试文件里的 no-await-in-loop：串行 await 只是把同一批断言排成
      // 一条更慢的链），失败原因逐个收成消息串再整体比对，免掉逐条 try/catch 留下的分支。
      const reasons = await Promise.all(
        Object.entries(TOOL_ARGS).map(([name, args]) =>
          toolOf(host, name)
            .execute(args, makeExec())
            .catch((error: unknown): string => (error as Error).message),
        ),
      );

      expect(
        reasons.every((message) => message === reasons[0]),
        "七处拒绝理由该是同一句",
      ).toBe(true);

      // 拒绝里必须带着**能照着敲**的装法，而且 npm 那条带版本：用户（或模型）拿到这句话
      // 就能装对，不必再去翻文档核对「哪个版本才是插件按着写的」。
      const npm = `npm i -g @alibaba-group/open-code-review@${EXPECTED_OCR_CLI_VERSION}`;

      expect(reasons[0]).toContain(npm);
      expect(reasons[0]).toContain(BREW_INSTALL);
      // 钉的是这条短路自己的契约：没找到候选就不该有 shell 请求。
      expect(host.shell.resolveCalls).toStrictEqual([]);
    });

    it("path 命中那一档照常执行（短路只认 none）", async () => {
      const host = makeHost();
      applyPlugin(host, pathProbe);
      host.shell.scripts.push({ output: REVIEW_JSON });
      const result = await toolOf(host, "ocr_review").execute(
        { repo: "/repo", wait: true },
        makeExec(),
      );

      expect(result).toBeTypeOf("object");
      expect(host.shell.resolveCalls).toHaveLength(1);
    });

    it("assertOcrPresent：bundled 与 path 放行，none 抛并把装法原文带进消息", () => {
      const install = BREW_INSTALL;

      expect(() => {
        assertOcrPresent({ source: "bundled", path: "/x", channel: "npm" }, zh, install);
      }).not.toThrow();
      expect(() => {
        assertOcrPresent({ source: "path", path: "/x", channel: "brew" }, zh, install);
      }).not.toThrow();
      expect(() => {
        assertOcrPresent({ source: "none" }, zh, install);
      }).toThrow(format(zh.ocrBinaryMissing, { install }));
    });

    it("生产环境的现场读取逐字等于 lib/cli.ts 那份 fs 判断", () => {
      // 两次独立调用在同一个进程里必须给出同一个判定：这一条既把「默认用的就是那份判断」
      // 钉住下来，又不需要用例去判断这台机器恰好装没装 ocr。
      expect(productionProbe()).toStrictEqual(resolveOcrAvailability());
    });

    it("入口的形状：cordis 给两个参数，现场读取在入口这一层接上", () => {
      const host = makeHost();

      expect(plugin.apply).toHaveLength(2);

      // type-escape: 默认导出的 apply 形参是真实 Context/Config，用例手里是 FakeHost 与已解析的行 config 替身；要按宿主只给两个参数这一事实调用它，只能在此收口
      (plugin as unknown as { apply: (ctx: unknown, config: unknown) => void }).apply(
        host,
        liveConfig(host),
      );

      // 注册期不问可用性（装载不该被一个外部 CLI 拖下线），所以到这里仍没有任何 shell 请求。
      expect(host.registeredTools.map((tool) => tool.name)).toStrictEqual([
        "ocr_review",
        "ocr_scan",
        "ocr_delegate_preview",
        "ocr_delegate_rule",
        "ocr_session",
        "ocr_rules_check",
        "ocr_llm",
      ]);
      expect(host.shell.resolveCalls).toStrictEqual([]);
    });

    it("同一作用域第二次装配让路：不重复注册、不抛错（market 热挂 + bundle 层双路径的现场）", () => {
      // 现场：dshmarket 运行期热装会在 `.dsh-market/` 下造一棵 `mkt-*` 子树，把**同一份
      // host.js** 再挂一次；bundle 层那条行也还在。于是同一进程里 apply 跑两遍，第二遍的
      // 工具 / prompt section / Remote 服务 / skill 注册全部撞「同名已注册」而抛 —— 抛错
      // 穿出 apply ⇒ fiber 落 failed，插件页显示「启动失败」。
      // 判据：第二次装配**不抛**，且**不新增**任何注册。
      const host = makeHost();
      applyPlugin(host);
      const toolsAfterFirst = host.registeredTools.length;
      const remoteAfterFirst = host.provided.get(OCR_REMOTE_NAMESPACE);

      expect(toolsAfterFirst).toBeGreaterThan(0);
      expect(remoteAfterFirst).toBeDefined();

      // 让路那一支会 console.warn 一行（真机上那是给用户看的告知）。这里捕获它：
      // 一是本仓 `pnpm check` 的噪点表把「测试期间漏出的 console 输出」判成噪点，
      // 二是顺带把「让路时确实说了一声」变成断言，而不是只看它不抛。
      const warned: string[] = [];
      const warn = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]): void => {
        warned.push(args.map(String).join(" "));
      });
      try {
        expect(() => {
          applyPlugin(host);
        }).not.toThrow();
      } finally {
        warn.mockRestore();
      }

      expect(warned).toHaveLength(1);
      expect(warned[0]).toMatch(/本次装配让路/u);
      expect(host.registeredTools).toHaveLength(toolsAfterFirst);
      expect(host.provided.get(OCR_REMOTE_NAMESPACE)).toBe(remoteAfterFirst);
    });
  });
});

describe("session export 临时目录清理", () => {
  it("只删超过 TTL 的本包目录；近期目录、别的前缀与同名文件都不动", async () => {
    const base = mkdtempSync(path.join(tmpdir(), "ocr-export-sweep-"));
    try {
      const old = path.join(base, "ocr-session-export-old");
      const recent = path.join(base, "ocr-session-export-recent");
      const foreign = path.join(base, "other-export-old");
      const file = path.join(base, "ocr-session-export-file");
      for (const dir of [old, recent, foreign]) {
        mkdirSync(dir);
      }
      writeFileSync(path.join(old, EXPORT_HTML), "old");
      writeFileSync(file, "x");
      const now = Date.now();
      const eightDaysAgo = new Date(now - 8 * 24 * 60 * 60 * 1000);
      await Promise.all(
        [old, foreign, file].map(async (target) => {
          await utimes(target, eightDaysAgo, eightDaysAgo);
        }),
      );

      await expect(sweepStaleSessionExports(base, now, 7 * 24 * 60 * 60 * 1000)).resolves.toBe(1);
      expect(existsSync(old)).toBe(false);
      expect(existsSync(recent)).toBe(true);
      expect(existsSync(foreign)).toBe(true);
      expect(existsSync(file)).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("目录不存在 ⇒ 清理静默跳过（绝不挡住导出）", async () => {
    const missing = path.join(tmpdir(), `ocr-no-such-${process.pid}`);

    await expect(sweepStaleSessionExports(missing)).resolves.toBe(0);
  });

  it("单条目录删不掉 ⇒ 静默跳过，不影响本次导出", async () => {
    const base = mkdtempSync(path.join(tmpdir(), "ocr-export-locked-"));
    const locked = path.join(base, "ocr-session-export-locked");
    mkdirSync(locked);
    writeFileSync(path.join(locked, EXPORT_HTML), "x");
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await utimes(locked, old, old);
    try {
      // 注入「删除必失败」而不是靠权限位：Windows 没有 POSIX 权限语义，用真实
      // 删除失败制造这条分支会让同一段代码在两种平台上覆盖到不同的分支。
      await expect(
        sweepStaleSessionExports(base, Date.now(), 7 * 24 * 60 * 60 * 1000, async () => {
          throw new Error("EBUSY");
        }),
      ).resolves.toBe(0);
      expect(existsSync(locked)).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("rebaseScanScope：scan 的 path/exclude 重基", () => {
  const top = path.resolve("/top");
  const from = path.join(top, "pkg", "foo");

  it("from 与 repo 相同 ⇒ 原样返回（无需重基）", () => {
    const args = { repo: top };

    expect(rebaseScanScope(args, top, top)).toBe(args);
  });

  it("未给/空 path ⇒ 补原目录；空 exclude 保留为空数组", () => {
    const out = rebaseScanScope({ path: null, exclude: [] }, from, top);

    expect(out["fileRoot"]).toBe(from);
    expect(out["path"]).toStrictEqual(["pkg/foo"]);
    expect(out["exclude"]).toStrictEqual([]);

    // 空数组与只有空白/逗号的字符串同样补回原目录。
    const emptyArrayPath = rebaseScanScope({ path: [] }, from, top)["path"];

    expect(emptyArrayPath).toStrictEqual(["pkg/foo"]);

    const blankStringPath = rebaseScanScope({ path: " , " }, from, top)["path"];

    expect(blankStringPath).toStrictEqual(["pkg/foo"]);
    // 没给 exclude 时不凭空造一个键。
    expect("exclude" in rebaseScanScope({}, from, top)).toBe(false);
  });

  it("数组 path：普通项、根、逃逸项；空白项被滤掉", () => {
    const out = rebaseScanScope(
      {
        path: ["src", "../..", "../../../etc", " ", path.join(from, "abs")],
        exclude: ["vendor/**", "/root.lock", " "],
      },
      from,
      top,
    );

    expect(out["path"]).toStrictEqual([
      "pkg/foo/src",
      ".",
      path.resolve(from, "../../../etc"),
      "pkg/foo/abs",
    ]);
    expect(out["exclude"]).toStrictEqual(["pkg/foo/vendor/**", "pkg/foo/root.lock"]);
  });

  it("逗号串 path 与各形态 exclude 原样/逐项处理", () => {
    const stringPath = rebaseScanScope({ path: "src,../bar" }, from, top)["path"];

    expect(stringPath).toStrictEqual(["pkg/foo/src", "pkg/bar"]);
    expect(rebaseScanScope({ path: 42 }, from, top)["path"]).toBe(42);
    expect(rebaseScanScope({ path: ["ok", 42] }, from, top)["path"]).toStrictEqual(["ok", 42]);
    expect(rebaseScanScope({ exclude: "vendor/**" }, from, top)["exclude"]).toBe(
      "pkg/foo/vendor/**",
    );
    expect(rebaseScanScope({ exclude: ["ok", 42] }, from, top)["exclude"]).toStrictEqual([
      "ok",
      42,
    ]);
    expect(rebaseScanScope({ exclude: 42 }, from, top)["exclude"]).toBe(42);
  });

  it("原始目录不在顶层内 ⇒ 原样返回（不做会改变范围的重基）", () => {
    const args = { path: ["x"] };

    expect(rebaseScanScope(args, path.resolve(OUTSIDE_REPO), top)).toBe(args);
  });
});

// ── 宿主状态分支的接线测试（装载自检、前台超时、卸载取消）────────────
//
// 这些路径不在工具回执面上：装载自检只在装载期运行，前台超时只在显式超时发生时触发，
// 卸载取消只在宿主卸载时触发。缺少对应测试时，相关分支不会进入覆盖率统计。

/** 让这次 execute 的 result 一直等到 spec.signal 断开才回执（`git rev-parse` 除外：
 *  那是宿主环境查询，被 gated 住会让整条用例挂死，而不是测到想测的那件事）。 */
function abortGatedShell(host: FakeHost): ResolveCall[] {
  const calls: ResolveCall[] = [];
  host.shell.execute = async (spec) => {
    const call = spec as ResolveCall;
    if (GIT_TOPLEVEL_RE.test(call.command)) {
      return deferredProc(async () => ({
        exitCode: 0,
        timedOut: false,
        aborted: false,
        stdout: { text: call.workdir ?? "", truncated: false },
        stderr: { text: "", truncated: false },
      }));
    }
    calls.push(call);
    const { signal } = call;
    const proc = deferredProc(async () => {
      if (signal !== undefined && !signal.aborted) {
        await once(signal, "abort");
      }
      return {
        exitCode: null,
        timedOut: false,
        aborted: true,
        stdout: { text: "", truncated: false },
        stderr: { text: "", truncated: false },
      };
    });
    return proc;
  };
  return calls;
}

describe("装载期自检：只量本地 CLI 版本，上游端点不在装载期验", () => {
  it("startupVerify 只跑版本测量，端点探测不在装载期发生", async () => {
    const host = makeHost();
    host.settingsValue["startupVerify"] = true;
    host.shell.scripts.push({ exitCode: 0, stdoutText: VERSION_OK_OUT });
    applyPlugin(host);
    await settledTick();

    expect(host.shell.resolveCalls).toHaveLength(1);
    expect(String(host.shell.resolveCalls[0]?.command)).toContain("version");

    const service = host.provided.get(OCR_REMOTE_NAMESPACE) as
      | { providers: () => Promise<Record<string, unknown>> }
      | undefined;
    // 载荷里不再有端点自检那一格：端点结论只由「测试连接」/autoVerify 产生。
    const providers = await service?.providers();

    expect(providers).not.toHaveProperty("endpointVerify");
  });
});

describe("前台超时：显式分钟数由本包自管", () => {
  it("旧设置名 timeoutMinutes 仍可迁移；新字段显式 0 覆盖旧值", async () => {
    const host = makeHost();
    delete host.settingsValue["foregroundWaitMinutes"];
    host.settingsValue["timeoutMinutes"] = 30;
    host.shell.scripts.push({ output: REVIEW_JSON });
    applyPlugin(host);
    await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

    expect(host.shell.resolveCalls[0]?.timeoutMs).toBe(30 * 60_000);

    const explicitZero = makeHost();
    explicitZero.settingsValue["foregroundWaitMinutes"] = 0;
    explicitZero.settingsValue["timeoutMinutes"] = 30;
    explicitZero.shell.scripts.push({ output: REVIEW_JSON });
    applyPlugin(explicitZero);
    await toolOf(explicitZero, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

    expect(explicitZero.shell.resolveCalls[0]?.timeoutMs).toBe(2_147_483_647);
  });

  it("foregroundWaitMinutes=30 ⇒ 请求值直给、onExpiry 关掉（不被宿主 10 分钟上限截短）", async () => {
    const host = makeHost();
    host.settingsValue["foregroundWaitMinutes"] = 30;
    host.shell.scripts.push({ output: REVIEW_JSON });
    applyPlugin(host);
    await toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());

    expect(host.shell.resolveCalls[0]?.timeoutMs).toBe(30 * 60_000);
    expect(host.shell.resolveCalls[0]?.onExpiry).toBe("none");
  });

  it("到点自行 abort：按配置的那几分钟报错，不等宿主的 deadline", async () => {
    vi.useFakeTimers();
    const host = makeHost();
    host.settingsValue["foregroundWaitMinutes"] = 30;
    const calls = abortGatedShell(host);
    applyPlugin(host);
    const run = toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());
    // 先把拒绝的处理器挂上再推时钟：定时器一响这条 promise 就 reject，晚一步挂
    // 断言会让它先成为未处理 rejection（Vitest 会把它记成整份文件的红）。
    await Promise.all([
      expect(run).rejects.toThrow(format(zh.execTimedOutExplicit, { minutes: "30" })),
      vi.advanceTimersByTimeAsync(30 * 60_000),
    ]);

    expect(calls[0]?.onExpiry).toBe("none");

    vi.useRealTimers();
  });

  it.each([
    ["execute 抛错（spawn 失败）", "execute"],
    ["result() 抛错（执行器基础设施失败）", "result"],
  ])("前台在%s时撤掉自管截止，不留到点 abort 回调", async (_label, point) => {
    const host = makeHost();
    host.settingsValue["foregroundWaitMinutes"] = 30;
    if (point === "result") {
      // 脚本队列在 result() 里抛：execute 已正常交回句柄，失败发生在等待结果阶段。
      host.shell.scripts.push({ throws: new Error("shell down") });
    } else {
      const originalExecute = host.shell.execute.bind(host.shell);
      host.shell.execute = async (spec) => {
        // 会话根探测那条 git 命令走默认实现；只让 OCR 执行入口在 spawn 阶段失败。
        const command = (spec as { command?: string }).command ?? "";

        if (!GIT_TOPLEVEL_RE.test(command)) {
          throw new Error("spawn failed");
        }

        return originalExecute(spec);
      };
    }

    applyPlugin(host);
    // 假定时器在装载之后装：装载期的自检/校验不参与这次推进（与「到点自行 abort」用例一致）。
    vi.useFakeTimers();

    // 装载期不发起 OCR 子进程；这里的计数是这次前台调用前的基线（含可能的其它假定时器）。
    const timersBefore = vi.getTimerCount();
    const run = toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());
    const expectedMessage = point === "result" ? /shell down/u : /spawn failed/u;

    await expect(run).rejects.toThrow(expectedMessage);

    // 截止定时器是本次调用新增的唯一待触发定时器；异常出口的 finally 应把它 clear 掉。
    expect(vi.getTimerCount()).toBe(timersBefore);

    const foregroundSignal = host.shell.resolveCalls.at(-1)?.signal;

    expect(foregroundSignal?.aborted).toBe(false);

    // 推进超过显式窗口：若定时器残留，到点回调会 abort 下发给 shell 的合并 signal。
    await vi.advanceTimersByTimeAsync(30 * 60_000 + 10);

    expect(foregroundSignal?.aborted).toBe(false);

    vi.useRealTimers();
  });
});

describe("插件卸载：在跑的前台调用一起断", () => {
  it("卸载释放器断掉 signal ⇒ 在跑的前台评审按 aborted 收尾", async () => {
    const host = makeHost();
    const calls = abortGatedShell(host);
    applyPlugin(host);
    const run = toolOf(host, "ocr_review").execute({ repo: "/repo", wait: true }, makeExec());
    await vi.waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    for (const dispose of host.effectDisposers) {
      dispose();
    }

    await expect(run).rejects.toThrow(zh.execAborted);
    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});
