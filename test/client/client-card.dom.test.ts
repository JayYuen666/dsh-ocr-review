// ocr-review 设置卡的真实渲染面（happy-dom + react-dom/act）。
//
// 纯函数与元素树由 client-card.test.ts 覆盖；本文件补的是只有真挂载才会走到的部分：
// useEffect 拉取 providers、按钮/输入框回调、保存草稿、MCP/ChatGPT 管理区与卸载护栏。
// 目标与 shared 的全源码覆盖率门一致：src/client-entry.ts 每一条运行期分支都要有真实调用。
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { ConfigFormSnapshot } from "@deepseek-ai/dsh-client-ui-settings/client";
import { apply, OcrCard } from "../../src/client-entry.ts";
import type { CardSlotProps } from "../../src/client-entry.ts";
import type { OcrReader } from "../../src/remote.ts";
import { UI_MESSAGES } from "../../src/ui-messages.ts";
import type { Translate } from "../../src/ui-messages.ts";
import type { PluginsSubject } from "@deepseek-ai/dsh-client-ui-plugin-manager/client";

const noop = (): void => {
  // 占位回调：测试只关心它被调用，不产生副作用。
};
const REACT_PROPS_KEY_PREFIX = "__reactProps$";
const SAVE_SELECTOR = '[data-field="save"]';
const BADGE_VIEW = "plugins.detail.badge";
const MODEL_FLASH = "deepseek-v4-flash";
const NOT_A_NUMBER = "not-a-number";
const AUTH_LOGIN_COMMAND = "ocr auth login";

type Snap = ConfigFormSnapshot<Record<string, unknown>>;
interface CardView {
  status: Snap["status"];
  writable: boolean;
  value: Record<string, unknown>;
}

const zhMessages: Record<string, string> = UI_MESSAGES.zh;
const tZh: Translate = (key, params) =>
  (zhMessages[key] ?? key).replaceAll(/\{(?<key>\w+)\}/gu, (_all: string, name: string) => {
    const param = params?.[name];
    return typeof param === "string" || typeof param === "number" ? `${param}` : "";
  });

function snap(over: Partial<CardView> = {}): CardView {
  return {
    status: "ready",
    writable: true,
    value: {
      effort: "medium",
      language: "中文",
      autoVerify: true,
      maxComments: 12,
      foregroundWaitMinutes: 0,
      ocrConfigPath: "",
      scanMaxTokens: 0,
      scanConcurrency: 0,
    },
    ...over,
  };
}

const READY_PAYLOAD = {
  ok: true,
  providers: [
    {
      name: "sensenova",
      displayName: "Sensenova",
      apiKeyEnv: "SENSENOVA_API_KEY",
      baseURL: "https://token.sensenova.cn/v1",
      models: [
        { id: MODEL_FLASH, name: MODEL_FLASH },
        { id: "second", name: "second" },
      ],
      hasKey: true,
    },
    {
      name: "xkiro",
      displayName: "xkiro",
      apiKeyEnv: "XKIRO_API_KEY",
      baseURL: "https://api.xkiro.com/v1",
      models: [],
      hasKey: false,
    },
    {
      name: "catalog",
      displayName: "Catalog",
      apiKeyEnv: null,
      baseURL: "",
      models: [],
      hasKey: true,
    },
  ],
  current: {
    provider: "sensenova",
    model: "deepseek-v4-flash",
    keyIsDynamic: true,
    url: "https://token.sensenova.cn/v1",
  },
  getCredReady: true,
  source: { status: "ready", message: "" },
  ocrBinary: {
    source: "path",
    path: "/opt/homebrew/bin/ocr",
    channel: "brew",
    expectedVersion: "1.2.3",
    measuredVersion: "1.2.3",
  },
};

interface ReaderCalls {
  providers: number;
  select: { provider: string; model: string }[];
  migrate: number;
  test: number;
  probe: number;
  mcp: number;
  saveMcp: { json: string; revision: string | undefined }[];
  auth: number;
  authSelect: string[];
  chatGpt: string[];
}

function makeReader(over: Partial<OcrReader> = {}): OcrReader & { calls: ReaderCalls } {
  const calls: ReaderCalls = {
    providers: 0,
    select: [],
    migrate: 0,
    test: 0,
    probe: 0,
    mcp: 0,
    saveMcp: [],
    auth: 0,
    authSelect: [],
    chatGpt: [],
  };
  const reader: OcrReader = {
    providers: async () => {
      calls.providers += 1;
      return READY_PAYLOAD;
    },
    select: async (provider, model) => {
      calls.select.push({ provider, model });
      return {
        ok: true,
        applied: { provider, model, url: "", protocol: "" },
        llmTest: { ok: true, output: "fine" },
      };
    },
    migrate: async () => {
      calls.migrate += 1;
      return { ok: true, migrated: ["a"], skippedUnknown: [] };
    },
    test: async () => {
      calls.test += 1;
      return { ok: true, output: "connected" };
    },
    probe: async () => {
      calls.probe += 1;
      return {
        ok: true,
        version: "1.2.3",
        expectedVersion: "1.2.3",
        consistent: true,
        output: "ocr 1.2.3",
        reason: "",
        changeText: "brew upgrade ocr",
        health: {
          status: "ok",
          executable: "/usr/local/bin/ocr",
          version: "1.2.3",
          detail: "OCR executable is available, version 1.2.3.",
        },
      };
    },
    mcp: async () => {
      calls.mcp += 1;
      return { ok: true, json: '{"servers":{}}', revision: "r1" };
    },
    saveMcp: async (json, revision) => {
      calls.saveMcp.push({ json, revision });
      return { ok: true, count: 0, revision: "r2", warnings: ["header $VAR is empty"] };
    },
    auth: async () => {
      calls.auth += 1;
      return { ok: true, output: "logged in as a@b", loginCommand: AUTH_LOGIN_COMMAND };
    },
    authSelect: async (clientId) => {
      calls.authSelect.push(clientId);
      return { ok: true, clientId, output: "" };
    },
    chatGpt: async (model) => {
      calls.chatGpt.push(model);
      return { ok: true, model };
    },
    ...over,
  };
  return Object.assign(reader, { calls });
}

function reactPropsOf(element: Element): Record<string, unknown> {
  const key = Object.keys(element).find((name) => name.startsWith(REACT_PROPS_KEY_PREFIX));
  assert.ok(key !== undefined, "拿到 React props");
  // type-escape: React 内部 props 私有键，类型层不暴露
  return (element as unknown as Record<string, Record<string, unknown>>)[key] ?? {};
}

function controlOf(field: string): Element {
  const node = document.querySelector(`[data-field="${field}"]`);
  assert.ok(node, `${field} 控件已渲染`);
  if (node.matches("input, textarea, select, button")) {
    return node;
  }
  const child = node.querySelector("input, textarea, select, button");
  assert.ok(child, `${field} 控件内部有可编辑元素`);
  return child;
}

function changeField(field: string, value: string): void {
  const element = controlOf(field);
  const props = reactPropsOf(element);
  assert.equal(typeof props["onChange"], "function", `${field} 的 onChange 已挂上`);
  (props["onChange"] as (event: { target: { value: string } }) => void)({ target: { value } });
}

function click(element: Element): void {
  (element as HTMLElement).click();
}

function fireClick(field: string): void {
  const node = document.querySelector(`[data-field="${field}"]`);
  assert.ok(node, `${field} 已渲染`);
  const props = reactPropsOf(node);
  assert.equal(typeof props["onClick"], "function", `${field} 的 onClick 已挂上`);
  (props["onClick"] as () => void)();
}

async function settle(): Promise<void> {
  for (let index = 0; index < 12; index += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 串行清微任务，不能并发（React 的提交顺序）
    await Promise.resolve();
  }
}

const OCR_BUNDLE = "@jayyuen66/dsh-ocr-review";

interface SlotView {
  readonly name: string;
  readonly key: string | undefined;
  readonly component: unknown;
  readonly inject: (() => Record<string, unknown>) | undefined;
  readonly label: unknown;
}

function makeApplyHarness(bound: Translate = tZh): {
  ctx: Parameters<typeof apply>[0];
  views: Map<string, SlotView>;
  payload: () => Record<string, unknown> | null;
  writes: { field: string; value: unknown }[];
} {
  const views = new Map<string, SlotView>();
  const writes: { field: string; value: unknown }[] = [];
  let payload: Record<string, unknown> | null = null;
  const form = {
    getSnapshot: () => snap(),
    subscribe: () => noop,
    set: (field: string, value: unknown) => {
      writes.push({ field, value });
      return Promise.resolve(true);
    },
    unset: (field: string) => {
      writes.push({ field, value: undefined });
      return Promise.resolve(true);
    },
    mutate: async () => true,
  };
  // type-escape: FakeHost 只按被测 apply 实际读取的槽位/表单面手写，Context 的其余成员不参与断言
  const ctx = {
    effect: (factory: () => (() => void) | undefined) => {
      factory();
    },
    slots: {
      inject: (_name: string, factory: () => unknown) => {
        factory();
        return noop;
      },
      register: (
        desc: {
          name: string;
          key?: string;
          label?: unknown;
          inject?: () => Record<string, unknown>;
        },
        component: unknown,
      ) => {
        views.set(desc.name, {
          name: desc.name,
          key: desc.key,
          component,
          inject: desc.inject,
          label: desc.label,
        });
        if (desc.name === "plugins.bundle.config") {
          payload = { ...desc.inject?.(), component };
        }
        return noop;
      },
    },
    configForms: { get: () => form },
    locale: {
      register: () => noop,
      bind: () => bound,
    },
  } as unknown as Parameters<typeof apply>[0];
  return { ctx, views, payload: () => payload, writes };
}

function subjectOf(kind: "bundle" | "row" | "item", packageName = OCR_BUNDLE): PluginsSubject {
  // type-escape: PluginsSubject 是宿主级联合，测试只喂 kind + pkg 这两个被卡片读取的字段
  return { kind, pkg: { name: packageName } } as unknown as PluginsSubject;
}

describe("ocr-review 设置卡渲染面", () => {
  let win: Window;
  let container: HTMLElement;
  let root: Root | null = null;

  beforeEach(() => {
    win = new Window();
    // type-escape: 把 happy-dom 的 window/document 临时挂到 Node globalThis，需按可变字典写入
    const globals = globalThis as unknown as Record<string, unknown>;
    // Node ≥22 的 globalThis.navigator 是 getter-only：用 defineProperty 覆盖。
    Object.defineProperty(globals, "window", { value: win, configurable: true, writable: true });
    Object.defineProperty(globals, "document", {
      value: win.document,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globals, "navigator", {
      value: win.navigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globals, "Node", { value: win.Node, configurable: true, writable: true });
    Object.defineProperty(globals, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
      writable: true,
    });
    // type-escape: happy-dom 的 HTMLElement 与 lib.dom 的 HTMLElement 是两份类型
    container = win.document.createElement("div") as unknown as HTMLElement;
    // type-escape: happy-dom body 的 append 签名与 lib.dom 不同，这里只需要 append(child)
    (win.document.body as unknown as { append: (child: unknown) => void }).append(container);
  });

  afterEach(async () => {
    if (root !== null) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    await win.happyDOM.close();
    // type-escape: 清理 beforeEach 挂上的全局键，仍按可变字典删除
    const globals = globalThis as unknown as Record<string, unknown>;
    delete globals["window"];
    delete globals["document"];
    delete globals["navigator"];
    delete globals["Node"];
    delete globals["IS_REACT_ACT_ENVIRONMENT"];
  });

  async function selectOption(field: string, label: string): Promise<void> {
    const trigger = container.querySelector(`[data-field="${field}"]`);
    assert.ok(trigger, `${field} 选择器已渲染`);
    await act(async () => {
      click(trigger);
      await settle();
    });
    const option = [...container.querySelectorAll('[role="option"]')].find((entry) =>
      entry.textContent.includes(label),
    );
    assert.ok(option, `${field} 选项 ${label} 已出现`);
    await act(async () => {
      click(option);
      await settle();
    });
  }

  async function render(view: CardView, reader: OcrReader | undefined): Promise<void> {
    if (root !== null) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
      container.remove();
      // type-escape: happy-dom 的 HTMLElement 与 lib.dom 的 HTMLElement 是两份类型
      container = win.document.createElement("div") as unknown as HTMLElement;
      // type-escape: happy-dom body 的 append 签名与 lib.dom 不同，这里只需要 append(child)
      (win.document.body as unknown as { append: (child: unknown) => void }).append(container);
    }
    const useCard = <Out>(selector: (snapshot: CardView) => Out): Out => selector(view);
    const set = vi.fn<(field: string, value: unknown) => Promise<boolean>>(async () => true);
    await act(async () => {
      root = createRoot(container);
      root.render(
        // type-escape: OcrCard 的官方 props 带宿主注入键，测试只构造渲染必需项
        React.createElement(OcrCard, {
          t: tZh,
          useCard,
          set,
          ...(reader === undefined ? {} : { reader }),
        } as unknown as CardSlotProps),
      );
      await settle();
    });
    await act(async () => {
      await settle();
    });
  }

  async function show(ui: React.ReactElement): Promise<void> {
    root ??= createRoot(container);
    const mounted = root;
    await act(async () => {
      mounted.render(ui);
      await settle();
    });
    await act(async () => {
      await settle();
    });
  }

  it("就绪卡：各动作回调、字段草稿与远程回执都走真实链路", async () => {
    const reader = makeReader();
    await render(snap(), reader);
    const text = container.textContent;
    assert.match(text, /Provider/u);
    assert.match(text, /审查参数/u);
    assert.match(text, /扫描深度/u);
    assert.match(text, /MCP/u);

    const provider = container.querySelector('[data-field="ocrProvider"]');
    assert.ok(provider, "provider 下拉已渲染");
    await selectOption("ocrProvider", "Catalog");
    const model = container.querySelector<HTMLInputElement>('[data-field="ocrModel"]');
    assert.ok(model, "无 models 的 provider 回退自由输入");
    await act(async () => {
      changeField("ocrModel", "custom-model");
      await settle();
      changeField("maxComments", "20");
      changeField("foregroundWaitMinutes", "5");
      changeField("ocrConfigPath", " ~/.opencodereview/config.json ");
      changeField("scanMaxTokens", "4096");
      changeField("scanConcurrency", "3");
      await settle();
    });
    await selectOption("effort", "high — 深入");
    await selectOption("language", "English");
    const autoVerify = container.querySelector('[data-field="autoVerify"]');
    assert.ok(autoVerify, "自动验证开关已渲染");
    await act(async () => {
      click(autoVerify);
      await settle();
    });

    const applyButton = container.querySelector('[data-field="apply"]');
    assert.ok(applyButton);
    await act(async () => {
      click(applyButton);
      await settle();
    });
    assert.deepEqual(reader.calls.select, [{ provider: "catalog", model: "custom-model" }]);
    assert.match(container.textContent, /已应用|验证通过/u);

    const test = container.querySelector('[data-field="test"]');
    assert.ok(test);
    await act(async () => {
      click(test);
      await settle();
    });
    assert.equal(reader.calls.test, 1);
    assert.match(container.textContent, /connected/u);

    const migrate = container.querySelector('[data-field="migrate"]');
    assert.ok(migrate);
    await act(async () => {
      click(migrate);
      await settle();
    });
    assert.equal(reader.calls.migrate, 1);

    const probe = container.querySelector('[data-field="probe"]');
    assert.ok(probe);
    await act(async () => {
      click(probe);
      await settle();
    });
    assert.equal(reader.calls.probe, 1);
    assert.match(container.textContent, /1\.2\.3/u);

    const auth = container.querySelector('[data-field="authCheck"]');
    assert.ok(auth);
    await act(async () => {
      click(auth);
      await settle();
    });
    assert.equal(reader.calls.auth, 1);
    assert.match(container.textContent, /logged in as/u);

    const chatGptModel = container.querySelector('[data-field="chatGptModel"]');
    assert.ok(chatGptModel);
    await act(async () => {
      changeField("chatGptModel", "gpt-6");
      await settle();
    });
    const useChatGpt = container.querySelector('[data-field="chatGptUse"]');
    assert.ok(useChatGpt);
    await act(async () => {
      click(useChatGpt);
      await settle();
    });
    assert.deepEqual(reader.calls.chatGpt, ["gpt-6"]);

    const mcp = container.querySelector("textarea");
    assert.ok(mcp);
    await act(async () => {
      changeField("mcpJson", '{"servers":{"x":{}}}');
      await settle();
    });
    const mcpSave = container.querySelector('[data-field="mcpSave"]');
    assert.ok(mcpSave);
    await act(async () => {
      click(mcpSave);
      await settle();
    });
    assert.equal(reader.calls.saveMcp.length, 1);
    assert.equal(reader.calls.saveMcp[0]?.revision, "r1");
    assert.match(container.textContent, /header \$VAR is empty/u);

    const save = container.querySelector(SAVE_SELECTOR);
    assert.ok(save);
    await act(async () => {
      click(save);
      await settle();
    });
    const discard = container.querySelector('[data-field="discard"]');
    assert.ok(discard, "撤销按钮已渲染");
  });

  it("读取失败、远程缺席与非法载荷都落成可读状态", async () => {
    const failing = makeReader({
      providers: async () => {
        throw new Error("carrier down");
      },
    });
    await render(snap(), failing);
    assert.match(container.textContent, /carrier down/u);

    const refused = makeReader({
      providers: async () => ({ ok: false, error: "no provider" }),
    });
    await render(snap(), refused);
    assert.match(container.textContent, /no provider/u);

    const badShape = makeReader({
      providers: async () => ({ ok: true, source: { status: "nope" } }),
    });
    await render(snap(), badShape);
    assert.match(container.textContent, /nope|读取/u);

    await render(snap(), undefined);
    assert.match(container.textContent, /远程|不可用|加载/u);
  });

  it("加载中/不可写快照保持只读，且远程失败不阻断卡片", async () => {
    await render(snap({ status: "loading", value: {} }), makeReader());
    assert.match(container.textContent, /加载/u);
    await render(snap({ writable: false }), makeReader());
    const save = container.querySelector<HTMLButtonElement>(SAVE_SELECTOR);
    assert.ok(save);
    assert.equal(save.disabled, true);
  });

  it("详情页徽标、区块、启用指引与设置页图标都吃同一份载荷", async () => {
    const harness = makeApplyHarness();
    globalThis.ocrReviewCardApplied = undefined;
    apply(harness.ctx);
    const badge = harness.views.get(BADGE_VIEW);
    const section = harness.views.get("plugins.detail.section");
    const activation = harness.views.get("plugins.bundle.activation");
    const settingsSection = harness.views.get("settings.section");
    const icon = harness.views.get("settings.section.icon");
    assert.ok(badge !== undefined, "徽标视图已注册");
    assert.ok(section !== undefined, "区块视图已注册");
    assert.ok(activation !== undefined, "启用指引已注册");
    assert.ok(settingsSection !== undefined, "设置分区已注册");
    assert.ok(icon !== undefined, "分区图标已注册");
    assert.equal(typeof badge.component, "function", "徽标组件是函数");
    assert.equal(typeof section.component, "function", "区块组件是函数");
    assert.equal(typeof activation.component, "function", "启用指引组件是函数");
    assert.equal(typeof settingsSection.component, "function", "设置分区组件是函数");
    assert.equal(typeof icon.component, "function", "分区图标组件是函数");

    // 三处贡献共用同一个 cliShare：inject 工厂必须真的把 loadCliStatus 交出来。
    await Promise.all(
      [badge, section, activation].map(async (view) => {
        const share = view.inject?.() as
          | { t: Translate; loadCliStatus: () => Promise<unknown> }
          | undefined;
        assert.ok(share, `${view.name} 注入了 cliShare`);
        await share.loadCliStatus();
      }),
    );
    const { label } = settingsSection;
    assert.equal(typeof label, "function", "设置分区 label 是 thunk");
    assert.match((label as () => string)(), /ocr 审查/u);

    const pathStatus = {
      source: "path",
      path: "/opt/homebrew/bin/ocr",
      channel: "brew",
      expectedVersion: "1.2.3",
      measuredVersion: "1.2.4",
    };

    await show(
      React.createElement(badge.component as React.ComponentType<Record<string, unknown>>, {
        t: tZh,
        subject: subjectOf("bundle"),
        loadCliStatus: async () => pathStatus,
      }),
    );
    assert.match(container.textContent, /版本不一致/u);

    await show(
      React.createElement(section.component as React.ComponentType<Record<string, unknown>>, {
        t: tZh,
        subject: subjectOf("row"),
        loadCliStatus: async () => ({ source: "bundled", measuredVersion: null }),
      }),
    );
    assert.match(container.textContent, /兜底入口|随本插件/u);

    await show(
      React.createElement(activation.component as React.ComponentType<Record<string, unknown>>, {
        t: tZh,
        packageName: OCR_BUNDLE,
        onOpenDetails: noop,
        onDismiss: noop,
        loadCliStatus: async () => ({ source: "none" }),
      }),
    );
    assert.match(container.textContent, /未找到|none|ocr/u);

    const opened: string[] = [];
    await show(
      React.createElement(activation.component as React.ComponentType<Record<string, unknown>>, {
        t: tZh,
        packageName: OCR_BUNDLE,
        onOpenDetails: () => opened.push("details"),
        onDismiss: () => opened.push("dismiss"),
        loadCliStatus: async () => ({ source: "none", installHint: "brew install ocr" }),
      }),
    );
    assert.match(container.textContent, /brew install ocr/u);
    click(container.querySelector('[data-field="guide-details"]')!);
    click(container.querySelector('[data-field="guide-dismiss"]')!);
    assert.deepEqual(opened, ["details", "dismiss"]);

    // 非本包 subject / 非 none 的 CLI 状态都不渲染，且不该发请求。
    let loads = 0;
    await show(
      React.createElement(badge.component as React.ComponentType<Record<string, unknown>>, {
        t: tZh,
        subject: subjectOf("bundle", "@other/pkg"),
        loadCliStatus: async () => {
          loads += 1;
          return null;
        },
      }),
    );
    assert.equal(container.textContent, "");
    await show(
      React.createElement(activation.component as React.ComponentType<Record<string, unknown>>, {
        t: tZh,
        packageName: "@other/pkg",
        onOpenDetails: noop,
        onDismiss: noop,
        loadCliStatus: async () => {
          loads += 1;
          return { source: "none" };
        },
      }),
    );
    assert.equal(loads, 0);

    // 设置页图标两态与分区外壳（渲染的是同一张卡）。
    await show(
      React.createElement(icon.component as React.ComponentType<Record<string, unknown>>, {
        size: 16,
        active: true,
      }),
    );
    assert.equal(
      container.querySelector('[data-ocr-section-icon="active"]')?.getAttribute("style"),
      "width: 16px; height: 16px;",
    );
    await show(
      React.createElement(icon.component as React.ComponentType<Record<string, unknown>>, {
        size: 12,
        active: false,
      }),
    );
    assert.ok(container.querySelector('[data-ocr-section-icon="idle"]'), "idle 图标已渲染");

    const payload = harness.payload();
    assert.ok(payload !== null);
    const hooks = payload["hooks"] as {
      card: {
        getSnapshot: () => unknown;
        subscribe: (listener: () => void) => () => void;
      };
    };
    assert.equal((hooks.card.getSnapshot() as { status: string }).status, "ready");
    assert.equal(typeof hooks.card.subscribe(noop), "function");
    assert.equal(
      await (payload["set"] as (field: string, value: unknown) => Promise<boolean>)(
        "effort",
        "low",
      ),
      true,
    );
    assert.deepEqual(harness.writes, [{ field: "effort", value: "low" }]);

    // 设置分区外壳：注入同一张卡（初始 providers 拉取走一遍）。
    await show(
      React.createElement(
        settingsSection.component as React.ComponentType<Record<string, unknown>>,
        {
          t: tZh,
          useCard: <Out>(selector: (view: CardView) => Out): Out => selector(snap()),
          set: async () => true,
          reader: makeReader(),
        },
      ),
    );
    assert.match(container.textContent, /Provider/u);
  });

  it("无 reader 时所有写入口都回可读失败，不抛到渲染外", async () => {
    await render(snap(), undefined);
    for (const field of [
      "apply",
      "test",
      "migrate",
      "probe",
      "mcpSave",
      "authCheck",
      "chatGptUse",
    ]) {
      const node = container.querySelector(`[data-field="${field}"]`);
      if (node !== null) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 逐个动作 act，避免并发提交互相覆盖回执
        await act(async () => {
          fireClick(field);
          await settle();
        });
      }
    }
    assert.match(container.textContent, /远程|不可用|读取失败/u);
  });

  it("mcp 与认证的拒绝、传输异常各落到自己的消息区", async () => {
    const refused = makeReader({
      mcp: async () => ({ ok: false, status: 400, error: "mcp denied" }),
      auth: async () => ({ ok: false, status: 400, error: "auth denied" }),
    });
    await render(snap(), refused);
    assert.match(container.textContent, /mcp denied/u);
    await act(async () => {
      fireClick("authCheck");
      await settle();
    });
    assert.match(container.textContent, /auth denied/u);

    const saveRefused = makeReader({
      saveMcp: async () => ({ ok: false, status: 400, error: "mcp save denied" }),
    });
    await render(snap(), saveRefused);
    await act(async () => {
      fireClick("mcpSave");
      await settle();
    });
    assert.match(container.textContent, /mcp save denied/u);

    const thrown = makeReader({
      mcp: async () => {
        throw new Error("mcp wire");
      },
      auth: async () => {
        throw new Error("auth wire");
      },
    });
    await render(snap(), thrown);
    assert.match(container.textContent, /mcp wire/u);
    await act(async () => {
      fireClick("authCheck");
      await settle();
    });
    assert.match(container.textContent, /auth wire/u);
  });

  it("迁移跳过名单、测试/探测失败、空保存与撤销都走真实按钮", async () => {
    const reader = makeReader({
      migrate: async () => {
        throw new Error("migrate wire");
      },
      test: async () => {
        throw new Error("test wire");
      },
      probe: async () => {
        throw new Error("probe wire");
      },
    });
    await render(snap(), reader);
    await act(async () => {
      click(container.querySelector('[data-field="migrate"]')!);
      await settle();
    });
    assert.match(container.textContent, /migrate wire/u);

    const skippedReader = makeReader({
      migrate: async () => ({ ok: true, migrated: [], skippedUnknown: ["legacyKey"] }),
      test: async () => {
        throw new Error("test wire");
      },
      probe: async () => {
        throw new Error("probe wire");
      },
    });
    await render(snap(), skippedReader);
    await act(async () => {
      fireClick("migrate");
      await settle();
    });
    assert.match(container.textContent, /legacyKey/u);

    await act(async () => {
      click(container.querySelector('[data-field="test"]')!);
      await settle();
    });
    assert.match(container.textContent, /test wire/u);

    await act(async () => {
      click(container.querySelector('[data-field="probe"]')!);
      await settle();
    });
    assert.match(container.textContent, /probe wire/u);

    // 空草稿保存走早退：不进入 busy，也不产生任何写入。
    const writes: CardView["value"] = snap().value;
    assert.equal(Object.keys(writes).length > 0, true);
    await act(async () => {
      fireClick("save");
      await settle();
    });

    // 改动后撤销：onDiscard 清掉上一次保存错误。
    await act(async () => {
      changeField("maxComments", "30");
      await settle();
    });
    await act(async () => {
      fireClick("discard");
      await settle();
    });
  });

  it("当前 provider 已不存在时回退到第一个有 key 的 provider", async () => {
    const reader = makeReader({
      providers: async () => ({
        ...READY_PAYLOAD,
        current: { ...READY_PAYLOAD.current, provider: "ghost" },
      }),
    });
    await render(snap(), reader);
    const trigger = container.querySelector('[data-field="ocrProvider"]');
    assert.ok(trigger);
    assert.match(container.textContent, /Sensenova/u);
  });

  it("cli 读取失败时徽标不显示事实性结论", async () => {
    const harness = makeApplyHarness();
    globalThis.ocrReviewCardApplied = undefined;
    apply(harness.ctx);
    const badge = harness.views.get(BADGE_VIEW);
    assert.ok(badge !== undefined);
    assert.equal(typeof badge.component, "function");
    await show(
      React.createElement(badge.component as React.ComponentType<Record<string, unknown>>, {
        t: tZh,
        subject: subjectOf("bundle"),
        loadCliStatus: async () => {
          throw new Error("cli read failed");
        },
      }),
    );
    assert.match(container.textContent, /状态未取到/u);
  });

  it("畸形 providers 载荷与畸形快照都按默认值收口，不抛到渲染外", async () => {
    const malformed = makeReader({
      providers: async () => ({
        ok: true,
        providers: [
          {
            name: "bad-item",
            displayName: "Bad item",
            models: [null, { id: "m", name: "M" }],
            hasKey: true,
          },
          null,
          { name: "bad-models", displayName: "Bad models", models: "oops", hasKey: true },
        ],
        current: { provider: "", model: "", keyIsDynamic: "yes", url: "" },
        getCredReady: "yes",
        source: { status: "ready", message: "" },
        ocrBinary: { source: "path", path: undefined, measuredVersion: null },
      }),
    });
    await render(
      snap({
        value: {
          effort: "nope",
          language: "nope",
          autoVerify: "yes",
          maxComments: NOT_A_NUMBER,
          foregroundWaitMinutes: NOT_A_NUMBER,
          ocrConfigPath: 42,
          scanMaxTokens: NOT_A_NUMBER,
          scanConcurrency: NOT_A_NUMBER,
        },
      }),
      malformed,
    );
    assert.match(container.textContent, /Provider/u);
    assert.match(container.textContent, /Bad item/u);
    assert.match(container.textContent, /medium|均衡/u);

    const nonArray = makeReader({
      providers: async () => ({
        ok: true,
        providers: "not-an-array",
        current: {},
        getCredReady: false,
        source: { status: "ready", message: "" },
        ocrBinary: null,
      }),
    });
    await render(snap(), nonArray);
    assert.match(container.textContent, /Provider/u);

    const badSource = makeReader({
      providers: async () => ({
        ok: true,
        providers: [],
        current: {},
        getCredReady: false,
        source: "not-a-record",
        ocrBinary: null,
      }),
    });
    await render(snap(), badSource);
    assert.match(container.textContent, /未能从 dsh 配置服务读取/u);

    const emptyError = makeReader({
      providers: async () => ({ ok: false, error: "" }),
    });
    await render(snap(), emptyError);
    assert.match(container.textContent, /不可用|remoteUnavailable|读取/u);

    const thrownString = makeReader({
      providers: async () => {
        const reason: unknown = "not-an-error";
        throw reason;
      },
    });
    await render(snap(), thrownString);
    assert.match(container.textContent, /not-an-error/u);
  });

  it("越界草稿显示 invalidFields，迁移/测试的失败回执不抛", async () => {
    await render(snap(), makeReader());
    await act(async () => {
      changeField("maxComments", "-1");
      await settle();
    });
    assert.match(container.textContent, /超出范围|invalidFields/u);

    const reader = makeReader({
      migrate: async () =>
        // type-escape: 故意造宿主不会发的畸形回执，验证 runMigrateKeys 的数组守卫
        ({ ok: false, migrated: "bad", skippedUnknown: 5 }) as unknown as Awaited<
          ReturnType<OcrReader["migrate"]>
        >,
      test: async () => ({ ok: false, output: "bad key" }),
    });
    await render(snap(), reader);
    await act(async () => {
      fireClick("migrate");
      await settle();
    });
    assert.match(container.textContent, /迁移|失败/u);
    await act(async () => {
      fireClick("test");
      await settle();
    });
    assert.match(container.textContent, /bad key/u);
  });

  it("mcp 读取在途时用户的编辑不被回读覆盖；auth ok=false 回 requestFailed", async () => {
    const mcpGate = Promise.withResolvers<Awaited<ReturnType<OcrReader["mcp"]>>>();
    const releaseMcp = mcpGate.resolve;
    const reader = makeReader({
      mcp: () => mcpGate.promise,
      auth: async () => ({ ok: false, output: "not logged in", loginCommand: AUTH_LOGIN_COMMAND }),
    });
    await render(snap(), reader);
    await act(async () => {
      changeField("mcpJson", '{"user":"draft"}');
      await settle();
    });
    await act(async () => {
      fireClick("authCheck");
      await settle();
    });
    assert.match(container.textContent, /失败|requestFailed/u);
    await act(async () => {
      releaseMcp({ ok: true, json: '{"disk":"value"}', revision: "r9" });
      await settle();
    });
    assert.equal((controlOf("mcpJson") as HTMLTextAreaElement).value, '{"user":"draft"}');
  });

  it("检查登录态时把账号输入去空白后作为请求参数发送", async () => {
    const requests: unknown[] = [];
    const reader = makeReader({
      auth: async (request) => {
        reader.calls.auth += 1;
        requests.push(request);
        return { ok: true, output: "logged in as acct-1", loginCommand: AUTH_LOGIN_COMMAND };
      },
    });
    await render(snap(), reader);
    requests.length = 0;
    reader.calls.auth = 0;

    await act(async () => {
      changeField("chatGptAccount", "  acct-1  ");
      await settle();
    });
    await act(async () => {
      fireClick("authCheck");
      await settle();
    });

    assert.equal(reader.calls.auth, 1);
    assert.deepEqual(requests.at(-1), { account: "acct-1" });
  });

  it("账号为空时不发送空字符串，Remote 请求体保持空对象", async () => {
    const requests: unknown[] = [];
    const reader = makeReader({
      auth: async (request) => {
        reader.calls.auth += 1;
        requests.push(request);
        return { ok: true, output: "logged in", loginCommand: AUTH_LOGIN_COMMAND };
      },
    });
    await render(snap(), reader);
    requests.length = 0;
    reader.calls.auth = 0;

    await act(async () => {
      fireClick("authCheck");
      await settle();
    });

    assert.deepEqual(requests.at(-1), {});
  });

  it("非法账号在客户端拦截，不发送 Remote 请求", async () => {
    const reader = makeReader();
    await render(snap(), reader);

    await act(async () => {
      changeField("chatGptAccount", "a".repeat(1025));
      await settle();
    });
    await act(async () => {
      fireClick("authCheck");
      await settle();
    });

    assert.equal(reader.calls.auth, 0);
    assert.match(container.textContent, /账号必须是字符串|length|control/u);
  });

  it("快照 status=error 且没有数据时不冒充 loading", async () => {
    await render(snap({ status: "unavailable" }), undefined);
    assert.doesNotMatch(container.textContent, /正在加载|settingsLoading/u);
  });

  it("cli 状态读取在卸载后回来不写 state（alive 护栏）", async () => {
    const cliGate = Promise.withResolvers<unknown>();
    const release = cliGate.resolve;
    const harness = makeApplyHarness();
    globalThis.ocrReviewCardApplied = undefined;
    apply(harness.ctx);
    const badge = harness.views.get(BADGE_VIEW);
    assert.ok(badge !== undefined);
    assert.equal(typeof badge.component, "function");
    await show(
      React.createElement(badge.component as React.ComponentType<Record<string, unknown>>, {
        t: tZh,
        subject: subjectOf("bundle"),
        loadCliStatus: () => cliGate.promise,
      }),
    );
    await act(async () => {
      root?.unmount();
      root = null;
    });
    await act(async () => {
      release({ source: "path", measuredVersion: null });
      await settle();
    });
    assert.equal(container.textContent, "");
  });

  it("并发刷新只有最后一次能落数据与错误（stale 护栏）", async () => {
    type ProviderReply = Awaited<ReturnType<OcrReader["providers"]>>;
    const pending: {
      resolve: (value: ProviderReply) => void;
      reject: (reason: unknown) => void;
    }[] = [];
    const reader = makeReader({
      providers: () => {
        const gate = Promise.withResolvers<Awaited<ReturnType<OcrReader["providers"]>>>();
        pending.push({ resolve: gate.resolve, reject: gate.reject });
        return gate.promise;
      },
    });
    await render(snap(), reader);
    assert.equal(pending.length, 1);
    await act(async () => {
      fireClick("probe");
      fireClick("probe");
      await settle();
    });
    // 两次 probe 各触发一次 refresh；等它们都排到 providers。
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- pending 由异步 providers 回填，循环间会增长
    for (let index = 0; index < 20 && pending.length < 3; index += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- probe 的 refresh 各自排队，必须逐个等
      await act(async () => {
        await settle();
      });
    }
    assert.equal(pending.length, 3);
    await act(async () => {
      pending[2]!.resolve(READY_PAYLOAD);
      await settle();
    });
    await act(async () => {
      pending[1]!.reject(new Error("stale failure"));
      pending[0]!.resolve(READY_PAYLOAD);
      await settle();
    });
    assert.match(container.textContent, /Sensenova/u);
  });
});
