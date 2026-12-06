// 客户端读取器的一个契约边界：saveMcp 没有基线时不能把 `revision: undefined` 发上线路。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { createOcrReader } from "../src/remote.ts";
import { OCR_REMOTE_NAMESPACE } from "../lib/remote-shape.ts";

describe("ocr 客户端读取器 saveMcp", () => {
  it("revision 缺席只发 json；有基线时原样带上", async () => {
    const sent: unknown[] = [];
    const namespace = {
      providers: async () => ({ ok: true, providers: [] }),
      select: async () => ({ ok: false, status: 400, error: "unused" }),
      migrate: async () => ({ ok: false, status: 400, error: "unused" }),
      test: async () => ({ ok: false, status: 400, error: "unused" }),
      probe: async () => ({ ok: false, status: 400, error: "unused" }),
      mcp: async () => ({ ok: false, status: 400, error: "unused" }),
      saveMcp: async (payload: unknown) => {
        sent.push(payload);
        return { ok: true, count: 0, revision: "r" };
      },
      auth: async () => ({ ok: false, status: 400, error: "unused" }),
      chatGpt: async () => ({ ok: false, status: 400, error: "unused" }),
    };
    const reader = createOcrReader({
      get: (name: string): unknown => {
        if (name === "remote") {
          return { $mount: async (): Promise<void> => undefined };
        }
        return name === `remote.${OCR_REMOTE_NAMESPACE}` ? namespace : undefined;
      },
    });
    await reader.saveMcp("{}");
    await reader.saveMcp("{}", "r1");
    assert.deepStrictEqual(sent, [{ json: "{}" }, { json: "{}", revision: "r1" }]);
  });
});
