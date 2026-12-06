// 动作纯函数与 tone 的边界分支：这些路径不依赖渲染，但都是用户能看到的回执语义。
import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";
import {
  cliStatusTone,
  readerPost,
  runApplySelection,
  saveSettingsDraft,
} from "../../src/client-entry.ts";
import type { ApplySelectionDeps } from "../../src/client-entry.ts";
import { UI_MESSAGES } from "../../src/ui-messages.ts";
import type { Translate } from "../../src/ui-messages.ts";

const noop = (): void => {
  // 测试占位：只要求回调存在。
};

const t = ((key: string, params?: Record<string, string>): string => {
  const template = (UI_MESSAGES.zh as Record<string, string>)[key] ?? key;
  return template.replaceAll(/\{(?<key>\w+)\}/gu, (_all, name: string) => params?.[name] ?? "");
  // type-escape: 测试替身按官方 Translate 的调用面收口，参数表只承载本文件用到的字符串键
}) as Translate;

function applyDeps(over: Partial<ApplySelectionDeps> = {}): {
  deps: ApplySelectionDeps;
  busy: (string | null)[];
  messages: ({ ok: boolean; text: string } | null)[];
} {
  const busy: (string | null)[] = [];
  const messages: ({ ok: boolean; text: string } | null)[] = [];
  const deps: ApplySelectionDeps = {
    t,
    effectiveProvider: "alpha",
    effectiveModel: "m1",
    post: async () => ({ json: async () => ({ ok: true, llmTest: null }) }),
    refresh: async () => null,
    setBusy: (value) => {
      busy.push(value);
    },
    setActionMsg: (value) => {
      messages.push(value);
    },
    ...over,
  };
  return { deps, busy, messages };
}

describe("ocr 设置卡动作边界", () => {
  it("cliStatusTone 覆盖缺失、偏离、未安装与正常四态", () => {
    assert.equal(cliStatusTone(null), "mute");
    assert.equal(
      cliStatusTone({ source: "path", expectedVersion: "1", measuredVersion: "2" }),
      "warn",
    );
    assert.equal(cliStatusTone({ source: "none", measuredVersion: null }), "err");
    assert.equal(
      cliStatusTone({ source: "path", expectedVersion: "1", measuredVersion: "1" }),
      "ok",
    );
    assert.equal(cliStatusTone({ source: "bundled", measuredVersion: null }), "ok");
  });

  it("apply 缺 provider/model 时不发请求，直接给出选择提示", async () => {
    const post = vi.fn<ApplySelectionDeps["post"]>();
    const { deps, busy, messages } = applyDeps({
      effectiveProvider: "",
      effectiveModel: "",
      post,
    });
    await runApplySelection(deps);
    assert.equal(post.mock.calls.length, 0);
    assert.deepEqual(busy, []);
    assert.deepEqual(messages, [{ ok: false, text: t("pickProviderModel") }]);
  });

  it("apply 拒绝回执优先用 error，空 error 回落固定文案", async () => {
    await Promise.all(
      [
        [{ ok: false, error: "host says no" }, "host says no"],
        [{ ok: false, error: "" }, t("applyFailed")],
      ].map(async ([reply, expected]) => {
        const { deps, busy, messages } = applyDeps({
          post: async () => ({ json: async () => reply }),
        });
        await runApplySelection(deps);
        assert.deepEqual(messages.at(-1), { ok: false, text: expected });
        assert.deepEqual(busy, ["apply", null]);
      }),
    );
  });

  it("apply 传输异常落到 requestFailed，llmTest 三态决定成功色与文案", async () => {
    const thrown = applyDeps({
      post: async () => {
        throw new Error("wire down");
      },
    });
    await runApplySelection(thrown.deps);
    assert.match(thrown.messages.at(-1)?.text ?? "", /wire down/u);
    assert.equal(thrown.messages.at(-1)?.ok, false);

    const unverified = applyDeps();
    await runApplySelection(unverified.deps);
    assert.equal(unverified.messages.at(-1)?.ok, true);
    assert.match(unverified.messages.at(-1)?.text ?? "", /未自动验证|not verified/u);

    const failedTest = applyDeps({
      post: async () => ({
        json: async () => ({ ok: true, llmTest: { ok: false, output: "401 bad key" } }),
      }),
    });
    await runApplySelection(failedTest.deps);
    assert.equal(failedTest.messages.at(-1)?.ok, false);
    assert.match(failedTest.messages.at(-1)?.text ?? "", /401 bad key/u);

    const passed = applyDeps({
      post: async () => ({ json: async () => ({ ok: true, llmTest: { ok: true, output: "ok" } }) }),
    });
    await runApplySelection(passed.deps);
    assert.equal(passed.messages.at(-1)?.ok, true);
  });

  it("saveSettingsDraft 空差异与越界阻断都不进入保存窗口", async () => {
    await Promise.all(
      (
        [
          [{}, false],
          [{ maxComments: 20 }, true],
        ] satisfies (readonly [Record<string, unknown>, boolean])[]
      ).map(async ([touched, blocked]) => {
        const setSettingsBusy = vi.fn<(busy: boolean) => void>();
        const set = vi.fn<(field: string, value: unknown) => boolean | Promise<boolean>>();
        await saveSettingsDraft({
          t,
          value: {},
          touched,
          blocked,
          setTouched: noop,
          setSettingsBusy,
          setSaveError: noop,
          set,
        });
        assert.equal(setSettingsBusy.mock.calls.length, 0);
        assert.equal(set.mock.calls.length, 0);
      }),
    );
  });

  it("readerPost 对封闭联合之外的动作拒绝，不静默当成 probe", async () => {
    const calls: string[] = [];
    const post = readerPost(
      // type-escape: 替身只实现 readerPost 会调用的动作面，官方 OcrReader 还带宿主读取器字段
      {
        providers: async () => ({ ok: true, providers: [] }),
        select: async () => ({ ok: true }),
        migrate: async () => ({ ok: true, migrated: [], skippedUnknown: [] }),
        test: async () => ({ ok: true, output: "ok" }),
        probe: async () => {
          calls.push("probe");
          return { ok: true, output: "probe" };
        },
        mcp: async () => ({ ok: true, json: "{}" }),
        saveMcp: async () => ({ ok: true }),
        auth: async () => ({ ok: true }),
        chatGpt: async () => ({ ok: true }),
      } as unknown as Parameters<typeof readerPost>[0],
      t,
    );
    await assert.rejects(
      // type-escape: 宿主 wire 漂移才会出现的非法动作，静态联合里没有这一支
      post("bogus" as unknown as Parameters<typeof post>[0]),
      /unknown remote action/u,
    );
    assert.deepEqual(calls, []);
  });

  it("touched 值为 undefined 时写 null（清回 schema 默认），不是跳过", async () => {
    const set = vi.fn<(field: string, value: unknown) => Promise<boolean>>(async () => true);
    await saveSettingsDraft({
      t,
      value: { maxComments: 1 },
      touched: { maxComments: undefined },
      blocked: false,
      setTouched: noop,
      setSettingsBusy: noop,
      setSaveError: noop,
      set,
    });
    assert.deepEqual(set.mock.calls, [["maxComments", null]]);
  });

  it("非 Error 抛出也给出原文，不落成 [object Object]", async () => {
    const thrown = applyDeps({
      post: async () => {
        const reason: unknown = "plain string failure";
        throw reason;
      },
    });
    await runApplySelection(thrown.deps);
    assert.match(thrown.messages.at(-1)?.text ?? "", /plain string failure/u);
  });
});
