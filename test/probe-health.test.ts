// 健康面纯映射：对齐上游 ocr_health 的 status/executable/version/detail 四字段。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { ocrProbeHealth } from "../lib/probe-health.ts";
import { MESSAGES } from "../lib/messages.ts";
import { EXPECTED_OCR_CLI_VERSION } from "../lib/cli.ts";

const messages = MESSAGES.zh;
const INSTALL_TEXT = "install ocr";
const EXECUTABLE_PATH = "/usr/local/bin/ocr";

describe("ocrProbeHealth", () => {
  it("把未找到二进制映射为 unavailable 和安装指引", () => {
    const health = ocrProbeHealth({
      status: { source: "none" },
      probe: { ok: false, version: null, reason: "not found", output: "" },
      consistent: null,
      installText: INSTALL_TEXT,
      messages,
    });

    assert.deepEqual(health, {
      status: "unavailable",
      executable: "",
      version: "",
      detail: "install ocr",
    });
  });

  it("把执行失败映射为 error，并保留原因与输出", () => {
    const health = ocrProbeHealth({
      status: { source: "path", path: EXECUTABLE_PATH },
      probe: { ok: false, version: null, reason: "exit 1", output: "bad" },
      consistent: null,
      installText: INSTALL_TEXT,
      messages,
    });

    assert.equal(health.status, "error");
    assert.equal(health.executable, EXECUTABLE_PATH);
    assert.equal(health.detail, "exit 1：bad");
  });

  it("版本不一致时保留实际版本和期望版本提示", () => {
    const health = ocrProbeHealth({
      status: { source: "path", path: EXECUTABLE_PATH },
      probe: { ok: true, version: "1.15.0", reason: "", output: "" },
      consistent: false,
      installText: INSTALL_TEXT,
      messages,
    });

    assert.equal(health.status, "ok");
    assert.equal(health.version, "1.15.0");
    assert.match(health.detail, /1\.15\.0/u);
    assert.ok(health.detail.includes(EXPECTED_OCR_CLI_VERSION));
  });

  it("版本无法解析但探测结论为不一致时，仍输出版本核对文案", () => {
    const health = ocrProbeHealth({
      status: { source: "path", path: EXECUTABLE_PATH },
      probe: { ok: false, version: null, reason: "exit 1", output: "bad" },
      consistent: false,
      installText: INSTALL_TEXT,
      messages,
    });

    assert.equal(health.status, "error");
    assert.match(health.detail, /版本核对/u);
    assert.ok(health.detail.includes(EXPECTED_OCR_CLI_VERSION));
  });

  it("版本一致时给出可用详情", () => {
    const health = ocrProbeHealth({
      status: { source: "path", path: "/opt/ocr" },
      probe: { ok: true, version: EXPECTED_OCR_CLI_VERSION, reason: "", output: "" },
      consistent: true,
      installText: INSTALL_TEXT,
      messages,
    });

    assert.deepEqual(health, {
      status: "ok",
      executable: "/opt/ocr",
      version: EXPECTED_OCR_CLI_VERSION,
      detail: `OCR 可执行文件可用，版本 ${EXPECTED_OCR_CLI_VERSION}。`,
    });
  });
});
