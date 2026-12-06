// test/e2e/real-ocr.ts —— 「真 ocr 二进制可用」的唯一判断，配置层与用例共用。
//
// 为什么单独一层：config 要在收集前决定 test/e2e/real-cli.e2e.test.ts 收不收，
// 用例自己要拿定位结果去 spawn；两处若各写一份判断就会漂成「配置说在、用例说没有」。
// 候选必须**普通文件**且 `version` 能真跑通、输出能被本包解析——PATH 上同名文件不等于可用。
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";

import { parseOcrVersion } from "../../lib/cli.ts";

/** 环境：真 CLI 的 `version` 不允许顺带触发自更新，颜色输出也不会混进比对的字节里。 */
export const PROBE_ENV = {
  FORCE_COLOR: "0",
  NO_COLOR: "1",
  CLICOLOR: "0",
  OCR_NO_UPDATE: "1",
} as const;

/** spawn 失败时子进程的流在运行期可能为 null，类型上却写成 string；统一按字节读。 */
export function readText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isRunnableRealOcr(candidate: string): boolean {
  if (candidate.includes("dsh-ocr-review")) {
    return false;
  }
  const entry = statSync(candidate, { throwIfNoEntry: false });
  if (entry === undefined || !entry.isFile()) {
    return false;
  }
  // oxlint-disable-next-line node/no-sync -- 收集期判据：vitest 配置要在收集前同步决定 e2e 文件收不收，异步探测在这里接不上钩子
  const probe = spawnSync(candidate, ["version"], {
    encoding: "utf8",
    timeout: 15_000,
    env: { ...process.env, ...PROBE_ENV },
  });
  return (
    probe.error === undefined &&
    probe.status === 0 &&
    parseOcrVersion(readText(probe.stdout)) !== null
  );
}

/** 真 CLI 定位：PATH 逐目录探测，win32 补常见后缀；候选必须真能跑通 `version`。 */
export function locateRealOcr(): string | undefined {
  const dirs = (process.env["PATH"] ?? "").split(path.delimiter).filter((dir) => dir.length > 0);
  const suffixes = process.platform === "win32" ? ["", ".exe", ".cmd"] : [""];
  return dirs
    .flatMap((dir) => suffixes.map((suffix) => path.join(dir, `ocr${suffix}`)))
    .find((candidate) => isRunnableRealOcr(candidate));
}
