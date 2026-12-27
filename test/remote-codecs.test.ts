// 客户端 strict codec 的直接契约：descriptor 上挂的 parser 真能解析合法入参、拒绝非法入参。
// 这些 parser 只在 $mount 的贡献校验里被宿主调用；不起宿主时它们是纯函数，直接钉住形状。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { OCR_DESCRIPTORS } from "../src/remote.ts";

interface StrictParser {
  parse: (value: unknown) => unknown;
}
interface StrictCodec {
  create: () => StrictParser;
}

function codecOf(method: string): StrictParser {
  const descriptor = OCR_DESCRIPTORS.find((entry) => entry.method === method);
  assert.ok(descriptor, `${method} descriptor 存在`);
  // type-escape: codec 是 strict 与 src-json 的判别联合，验证这条路径只认带 create 的 strict 支
  const codec = descriptor.parameters[0]?.codec as unknown as StrictCodec | undefined;
  assert.ok(codec?.create, `${method} 带 strict codec`);
  return codec.create();
}

describe("ocr 客户端 strict codec", () => {
  it("select / saveMcp / chatGpt 的合法入参原样通过", () => {
    assert.deepEqual(codecOf("select").parse({ provider: "p", model: "m" }), {
      provider: "p",
      model: "m",
    });
    assert.deepEqual(codecOf("saveMcp").parse({ json: "{}", revision: "r1" }), {
      json: "{}",
      revision: "r1",
    });
    assert.deepEqual(codecOf("saveMcp").parse({ json: "{}" }), { json: "{}" });
    assert.deepEqual(codecOf("chatGpt").parse({ model: "gpt-6" }), { model: "gpt-6" });
    assert.deepEqual(codecOf("authSelect").parse({ clientId: "acct-1" }), {
      clientId: "acct-1",
    });
  });

  it("auth 允许空请求、空白账号和可裁剪账号，非法值被拒绝", () => {
    const parseAuth = codecOf("auth").parse;
    assert.deepEqual(parseAuth({}), {});
    assert.deepEqual(parseAuth({ account: "   " }), { account: "" });
    assert.deepEqual(parseAuth({ account: " acct-1 " }), {
      account: "acct-1",
    });

    for (const account of [1, true, null, {}, [], "a\nb", "a\tb", "a\u0000b", "a".repeat(1025)]) {
      assert.throws(
        () => parseAuth({ account }),
        /account/u,
        `account=${JSON.stringify(account)} 应被拒绝`,
      );
    }

    const unicodeAccount = parseAuth({
      account: "😀".repeat(512),
    }) as { account: string };
    assert.equal(unicodeAccount.account.length, 1024);
  });

  it("缺字段 / 错类型都被拒绝，并给出字段路径", () => {
    assert.throws(() => codecOf("select").parse({ provider: "p" }), /model/u);
    assert.throws(() => codecOf("select").parse("not-an-object"), /object/u);
    assert.throws(() => codecOf("saveMcp").parse({ json: 1 }), /json/u);
    assert.throws(() => codecOf("chatGpt").parse({}), /model/u);
    assert.throws(() => codecOf("authSelect").parse({}), /clientId/u);
    assert.throws(() => codecOf("authSelect").parse({ clientId: 1 }), /clientId/u);
  });
});
