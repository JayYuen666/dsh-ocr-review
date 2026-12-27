import { describe, expect, it } from "vitest";
import { prepareAuthSelectRequest } from "../lib/auth-request.ts";
import { MESSAGES } from "../lib/messages.ts";

describe("prepareAuthSelectRequest", () => {
  it("拒绝非对象请求和非字符串 client id，且不把空白解释成活动账号", () => {
    const messages = MESSAGES.zh;

    expect(prepareAuthSelectRequest(undefined, messages).ok).toBe(false);
    expect(prepareAuthSelectRequest(null, messages).ok).toBe(false);
    expect(prepareAuthSelectRequest(42, messages).ok).toBe(false);
    expect(prepareAuthSelectRequest({ clientId: 42 }, messages).ok).toBe(false);
    expect(prepareAuthSelectRequest({ clientId: null }, messages).ok).toBe(false);
    expect(prepareAuthSelectRequest({ clientId: "   " }, messages)).toMatchObject({
      ok: false,
      error: messages.authSelectClientRequired,
    });
  });

  it("接受 clientId，并兼容内部 account 字段与首尾空白", () => {
    expect(prepareAuthSelectRequest({ clientId: " acct-1 " }, MESSAGES.en)).toStrictEqual({
      ok: true,
      clientId: "acct-1",
    });
    expect(prepareAuthSelectRequest({ account: "acct-2" }, MESSAGES.zh)).toStrictEqual({
      ok: true,
      clientId: "acct-2",
    });
  });
});
