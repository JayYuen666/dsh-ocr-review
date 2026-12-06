// scripts/get-cred.mjs 的进程级测试：它被写进 OCR 配置里当 api_key_cmd，
// 只能按「另起进程 → 看 stdout/exit code」的契约来验。
//
// 重点验的是**不写死路径**之后的数据目录优先级（参数 > $DSH_HOME > homedir()/.dsh）
// 与三层取值顺序（托管 .credentials.yaml > 进程环境 > $DSH_HOME/.env）。层序不是本地偏好：
// 它就是官方 credentials-local 的优先级，宿主按它认「哪个 key 是有效的」，脚本排得不一样
// 就等于同一 ref 两边取到不同的 key。
import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT = path.join(path.dirname(import.meta.dirname), "scripts", "get-cred.mjs");
const SECRET = ["sk-", "FAKE-SECRET-ABC123"].join("");
const RUN_TIMEOUT_MS = 10_000;

interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

/** 用例会读的 ref 名：宿主的同名环境变量必须先剔掉，否则会盖住 .env/空值这几层，
 *  让「从哪一层取到」的断言在开发机上偶发失真。 */
const TEST_REFS = new Set(["OCR_TEST_KEY", "OCR_BLANK_KEY", "OCR_OTHER_KEY"]);

/** 以当前环境为底，覆盖指定项（值为 undefined 即从结果里剔除该键）。 */
function envFor(overrides: Record<string, string | undefined>): Record<string, string> {
  const merged: Record<string, string | undefined> = { ...process.env, ...overrides };
  // 子进程的 os.homedir() 在 Windows 读 USERPROFILE；用例只改 HOME 时同步一份，避免
  // "测试以为改的是家目录、实际读到的仍是 runner 真实家目录"。
  if (merged["HOME"] !== undefined && overrides["USERPROFILE"] === undefined) {
    merged["USERPROFILE"] = merged["HOME"];
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(merged)) {
    if (value !== undefined && !(TEST_REFS.has(key) && !(key in overrides))) {
      result[key] = value;
    }
  }
  return result;
}

async function runCred(
  args: string[],
  env: Record<string, string | undefined>,
): Promise<RunResult> {
  const child = spawn(process.execPath, [SCRIPT, ...args], { env: envFor(env) });
  let stdout = "";
  let stderr = "";
  // 没传 `stdio` ⇒ spawn 的返回类型是 `ChildProcessWithoutNullStreams`，`stdout`/`stderr`
  // 按官方 @types/node 永远是 Readable（`?.` 在这里是一个总是成立的守卫，不是缺流时的兜底）。
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  // events.once 在子进程发 error 事件时会 reject，等价于原先显式的 error 监听。
  // 超时的兜底处理：脚本挂住时由 signal 中止等待、杀掉子进程并点名卡住的那个参数，
  // 否则要等 vitest 的整用例超时，且失败信息看不出是哪一组 args。
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, RUN_TIMEOUT_MS);
  try {
    const closeArgs: unknown[] = await once(child, "close", { signal: controller.signal });
    const [exitCode] = closeArgs;
    const code: number | null = typeof exitCode === "number" ? exitCode : null;
    return { stdout, stderr, code };
  } catch (error) {
    if (controller.signal.aborted) {
      child.kill("SIGKILL");
      throw new Error(`get-cred 超时（${String(RUN_TIMEOUT_MS)}ms）：${args.join(" ")}`, {
        cause: error,
      });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const ROOT = mkdtempSync(path.join(tmpdir(), "ocr-get-cred-"));

/** 造一个数据目录：写 .credentials.yaml / .env（传 undefined 即不写该文件）。 */
function homeWith(contents: { credentialsYaml?: string; dotEnv?: string }): string {
  const home = mkdtempSync(path.join(ROOT, "home-"));
  if (contents.credentialsYaml !== undefined) {
    writeFileSync(path.join(home, ".credentials.yaml"), contents.credentialsYaml);
  }
  if (contents.dotEnv !== undefined) {
    writeFileSync(path.join(home, ".env"), contents.dotEnv);
  }
  return home;
}

const DOC = 'version: 1\nrefs:\n  OCR_TEST_KEY: sk-from-managed-doc\n  OCR_BLANK_KEY: ""\n';

/** DOC 里 OCR_TEST_KEY 那一条按 stdout 应有的样子（脚本逐行打印 ⇒ 带换行）。
 *  三条「从哪一层取到 key」的用例都断这同一个值，抽出来免得改 DOC 时漏改断言。 */
const MANAGED_DOC_STDOUT = "sk-from-managed-doc\n";

/** 进程环境层喂给子进程的那一枚 key：两条用例（一层被压、一层顶上）都用它，
 *  所以它既出现在 env 里也出现在期望的 stdout 里。 */
const PROCESS_ENV_KEY = "sk-from-process-env";

describe("get-cred.mjs（OCR api_key_cmd 入口）", () => {
  // 每个用例从空的 ROOT 开始（用例里自建 home-*），整文件跑完再删掉整个临时目录。
  beforeEach(() => {
    rmSync(ROOT, { recursive: true, force: true });
    mkdirSync(ROOT, { recursive: true });
  });

  afterAll(() => {
    rmSync(ROOT, { recursive: true, force: true });
  });

  it("托管文档 YAML 非法 ⇒ stderr 只有 reason + 行列，不带出原文里的明文 key", async () => {
    // js-yaml 的 YAMLException 有两条路会把 mark.snippet（出错点邻域的**原文**）附在
    // 文本后面：构造函数里的 this.message，以及 compact 为假时的 toString()。而
    // refs.<REF> 里放的就是明文 key——修复前一处缩进笔误就把邻近行的真实 key 写进了
    // stderr（OCR 会记录 api_key_cmd 的 stderr，也可能进宿主日志）。
    const secret = SECRET;
    const broken = `version: 1\nrefs:\n  OCR_TEST_KEY: ${secret}\n   OCR_OTHER: oops\n`;
    const home = homeWith({ credentialsYaml: broken });
    const res = await runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/不是合法 YAML/u);
    expect(res.stderr).not.toContain(secret);
    // 定位信息不能跟着一起丢：紧凑形态仍带 line:column
    expect(res.stderr).toMatch(/\(\d+:\d+\)/u);
  });

  it("数据目录是相对路径 ⇒ 直接非零退出，不去读被审查仓库下的 .dsh", async () => {
    // 本脚本的 cwd 是 OCR 当时所在的那个仓库。相对路径会被解析成 <被审查仓库>/.dsh/…，
    // 那正是文件头声明要避免的「拿被审查仓库里的文件当用户凭据」；猜不出用户指的是
    // 哪个目录就不猜，而不是照着 cwd 拼一个出来。
    const res = await runCred(["OCR_TEST_KEY", "relative/.dsh"], {
      HOME: ROOT,
      DSH_HOME: undefined,
    });

    expect(res.code).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain("必须是绝对路径");
  });

  it("$DSH_HOME 是相对路径 ⇒ 同样非零退出（校验不只守在参数分支）", async () => {
    const res = await runCred(["OCR_TEST_KEY"], {
      HOME: ROOT,
      DSH_HOME: "relative/.dsh",
    });

    expect(res.code).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain("必须是绝对路径");
  });

  it("非法 ref 名直接拒绝，不读任何文件", async () => {
    const res = await runCred(["bad;rm -rf"], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.code).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(/非法 env key 名/u);
  });

  it("第三参数指定数据目录 ⇒ 从该目录的托管文档取 key", async () => {
    const home = homeWith({ credentialsYaml: DOC });
    const res = await runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.code).toBe(0);
    expect(res.stdout).toBe(MANAGED_DOC_STDOUT);
  });

  it("无第三参数时按 $DSH_HOME 定位数据目录", async () => {
    const home = homeWith({ credentialsYaml: DOC });
    const res = await runCred(["OCR_TEST_KEY"], { HOME: ROOT, DSH_HOME: home });

    expect(res.code).toBe(0);
    expect(res.stdout).toBe(MANAGED_DOC_STDOUT);
  });

  it("参数目录优先于 $DSH_HOME：两层各有不同 key 时取参数目录那份", async () => {
    const byArg = homeWith({ credentialsYaml: DOC });
    const byEnv = homeWith({
      credentialsYaml: "version: 1\nrefs:\n  OCR_TEST_KEY: sk-from-dsh-home\n",
    });
    const res = await runCred(["OCR_TEST_KEY", byArg], {
      HOME: ROOT,
      DSH_HOME: byEnv,
    });

    expect(res.code).toBe(0);
    expect(res.stdout).toBe(MANAGED_DOC_STDOUT);
  });

  it("参数与 $DSH_HOME 都没有 ⇒ 落到 homedir()/.dsh（不再写死 ~/.dsh）", async () => {
    const parent = homeWith({});
    const dotDsh = path.join(parent, ".dsh");
    mkdirSync(dotDsh, { recursive: true });
    writeFileSync(path.join(dotDsh, ".credentials.yaml"), DOC);
    const res = await runCred(["OCR_TEST_KEY"], { HOME: parent, DSH_HOME: undefined });

    expect(res.code).toBe(0);
    expect(res.stdout).toBe(MANAGED_DOC_STDOUT);
  });

  it("托管文档优先于进程环境（层序照抄官方：存下来的凭据才是有效的那一份）", async () => {
    const home = homeWith({ credentialsYaml: DOC });
    const res = await runCred(["OCR_TEST_KEY", home], {
      HOME: ROOT,
      DSH_HOME: undefined,
      OCR_TEST_KEY: PROCESS_ENV_KEY,
    });

    expect(res.code).toBe(0);
    expect(res.stdout).toBe(MANAGED_DOC_STDOUT);
  });

  it("托管文档没有该 ref ⇒ 进程环境顶上，且优先于 .env 的同名值", async () => {
    const home = homeWith({
      credentialsYaml: DOC,
      dotEnv: "OCR_OTHER_KEY=sk-from-dot-env\n",
    });
    const res = await runCred(["OCR_OTHER_KEY", home], {
      HOME: ROOT,
      DSH_HOME: undefined,
      OCR_OTHER_KEY: PROCESS_ENV_KEY,
    });

    expect(res.code).toBe(0);
    expect(res.stdout).toBe(`${PROCESS_ENV_KEY}\n`);
  });

  it("托管文档没有该 ref ⇒ 回退 $DSH_HOME/.env（含 export 前缀与引号）", async () => {
    const DOT_ENV_KEY = "sk-from-dot-env";
    const home = homeWith({ dotEnv: `export OCR_TEST_KEY="${DOT_ENV_KEY}"\nOTHER=1\n` });
    const viaEnv = await runCred(["OCR_TEST_KEY"], { HOME: ROOT, DSH_HOME: home });

    expect(viaEnv.code).toBe(0);
    expect(viaEnv.stdout).toBe(`${DOT_ENV_KEY}\n`);

    // 显式参数指向同一目录时走同一条回退（参数只决定数据目录，不改变层序）。
    const viaArg = await runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(viaArg.code).toBe(0);
    expect(viaArg.stdout).toBe(`${DOT_ENV_KEY}\n`);
  });

  it("空值按未配置处理，并给出查过哪几层的可行动错误", async () => {
    const home = homeWith({ credentialsYaml: DOC });
    const res = await runCred(["OCR_BLANK_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.code).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(/取不到 OCR_BLANK_KEY/u);
    expect(res.stderr).toMatch(/\.credentials\.yaml/u);
  });

  it("托管文档坏 YAML ⇒ 继续找 .env；两边都不成时把坏消息一起报出", async () => {
    const home = homeWith({ credentialsYaml: "version: 1\nrefs: [oops\n" });
    const missing = await runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(missing.code).toBe(1);
    expect(missing.stdout).toBe("");
    expect(missing.stderr).toMatch(/不是合法 YAML/u);

    writeFileSync(path.join(home, ".env"), "OCR_TEST_KEY=sk-after-bad-doc\n");
    const rescued = await runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(rescued.stdout).toBe("sk-after-bad-doc\n");
    // 回退成功也要说话：用户必须知道生效的 key 不是最高优先级那层给的。
    expect(rescued.code).toBe(0);
    expect(rescued.stderr).toMatch(/不是合法 YAML/u);
    expect(rescued.stderr).toMatch(/实际取自 .*\.env/u);
    expect(rescued.stderr).not.toContain("sk-after-bad-doc");
  });

  it("凭证文档顶层不是映射 / refs 不是映射 ⇒ 记 problem 并说明回退到哪一层", async () => {
    // 两种坏形状都解析得出、但取不到任何 ref：静默回退会让用户以为托管文档仍生效。
    const brokenShapes = ["just-a-scalar\n", "- a\n- b\n", "version: 1\nrefs:\n  - OCR_TEST_KEY\n"];
    const fallbacks = await Promise.all(
      brokenShapes.map(async (broken) => {
        const home = homeWith({
          credentialsYaml: broken,
          dotEnv: "OCR_TEST_KEY=sk-from-dot-env\n",
        });
        return runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });
      }),
    );
    for (const res of fallbacks) {
      expect(res.code).toBe(0);
      expect(res.stdout).toBe("sk-from-dot-env\n");
      expect(res.stderr).toMatch(/\{ refs: \{ … \} \} 映射/u);
      expect(res.stderr).toMatch(/实际取自 .*\.env/u);
    }
    // 只有 version、没有 refs：官方允许的可选键，不算坏形状，不该报警。
    const versionOnly = homeWith({ credentialsYaml: "version: 1\n", dotEnv: "OCR_TEST_KEY=sk\n" });
    const quiet = await runCred(["OCR_TEST_KEY", versionOnly], { HOME: ROOT, DSH_HOME: undefined });

    expect(quiet.code).toBe(0);
    expect(quiet.stderr).toBe("");
  });

  it("坏消息来自 .env 自身时，告警点名实际来源，不臆断「更低的一层」", async () => {
    const home = homeWith({ dotEnv: 'OCR_TEST_KEY=sk-good\nOCR_TEST_KEY="broken\n' });
    const res = await runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.code).toBe(0);
    expect(res.stdout).toBe("sk-good\n");
    expect(res.stderr).toMatch(/实际取自 .*\.env/u);
    expect(res.stderr).not.toMatch(/更低的一层/u);
  });

  it(".env 行内注释剥离：未加引号从「 #」剥离，# 前无空格视为值的一部分", async () => {
    const home = homeWith({ dotEnv: "OCR_TEST_KEY=sk-inline # tail comment\n" });
    const res = await runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.stdout).toBe("sk-inline\n");

    const noSpace = homeWith({ dotEnv: "OCR_TEST_KEY=sk#tag\n" });
    const res2 = await runCred(["OCR_TEST_KEY", noSpace], { HOME: ROOT, DSH_HOME: undefined });

    expect(res2.stdout).toBe("sk#tag\n");

    const quoted = homeWith({ dotEnv: 'OCR_TEST_KEY="sk-q" # tail\n' });
    const res3 = await runCred(["OCR_TEST_KEY", quoted], { HOME: ROOT, DSH_HOME: undefined });

    expect(res3.stdout).toBe("sk-q\n");
  });

  it(".env 同名 key 最后一行生效；末行空值把这层 unset", async () => {
    const lastWins = homeWith({ dotEnv: "OCR_TEST_KEY=sk-first\nOCR_TEST_KEY=sk-second\n" });
    const res = await runCred(["OCR_TEST_KEY", lastWins], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.stdout).toBe("sk-second\n");

    const lastEmpty = homeWith({ dotEnv: "OCR_TEST_KEY=sk-first\nOCR_TEST_KEY=\n" });
    const res2 = await runCred(["OCR_TEST_KEY", lastEmpty], { HOME: ROOT, DSH_HOME: undefined });

    expect(res2.code).toBe(1);
    expect(res2.stderr).toMatch(/取不到 OCR_TEST_KEY/u);
  });

  it(".env 双引号内转义成立，单引号内全字面", async () => {
    const escaped = homeWith({ dotEnv: 'OCR_TEST_KEY="a\\"b\\\\c"\n' });
    const res = await runCred(["OCR_TEST_KEY", escaped], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.stdout).toBe('a"b\\c\n');

    const literal = homeWith({ dotEnv: "OCR_TEST_KEY='a\"b'\n" });
    const res2 = await runCred(["OCR_TEST_KEY", literal], { HOME: ROOT, DSH_HOME: undefined });

    expect(res2.stdout).toBe('a"b\n');
  });

  it(".env 引号写坏 ⇒ 该行作废并记 problem，不硬砍出半个 key", async () => {
    // 单边引号：硬砍首尾等于把凭据改短一位，拿错 key 打 401 比报「未配置」难排查。
    const unpaired = homeWith({ dotEnv: 'OCR_TEST_KEY="abc\n' });
    const res = await runCred(["OCR_TEST_KEY", unpaired], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/引号未配对/u);

    // 闭引号后跟多余字符同样作废。
    const trailing = homeWith({ dotEnv: 'OCR_TEST_KEY="abc"x\n' });
    const res2 = await runCred(["OCR_TEST_KEY", trailing], { HOME: ROOT, DSH_HOME: undefined });

    expect(res2.code).toBe(1);
    expect(res2.stderr).toMatch(/多余字符/u);

    // 坏行不抹掉前面好的值；但成功路径必须带出警告。
    const mixed = homeWith({ dotEnv: 'OCR_TEST_KEY=sk-good\nOCR_TEST_KEY="broken\n' });
    const res3 = await runCred(["OCR_TEST_KEY", mixed], { HOME: ROOT, DSH_HOME: undefined });

    expect(res3.code).toBe(0);
    expect(res3.stdout).toBe("sk-good\n");
    expect(res3.stderr).toMatch(/引号未配对/u);
  });

  it(".env 引号内的纯空白按未配置处理（剥引号后 trim 判空）", async () => {
    const home = homeWith({ dotEnv: 'OCR_TEST_KEY="   "\n' });
    const res = await runCred(["OCR_TEST_KEY", home], { HOME: ROOT, DSH_HOME: undefined });

    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/取不到 OCR_TEST_KEY/u);
  });
});
