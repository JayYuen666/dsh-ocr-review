// host.js 构建冒烟 + 防回归锁。
//
// 各自防的回归：
//   1. shared 的 `/tool` 具名导入拆成 `internal/tool/<module>` 外部导入；其余跨包依赖仍必须保持 external；
//   2. Config schema 用的是宿主 fork 的 `@deepseek-ai/schemastery`（0.1.7 的 `.volatile()`
//      解析只在它有实现），产物里既不能被内联、也不能退回公共 schemastery；
//   3. 产物里不得残留 `from "./x.ts"`（Node 载入 node_modules 内的 .ts 直接抛
//      ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING）；
//   4. **产物落包根**这条不变式：host.ts 用 `PLUGIN_DIR = import.meta.dirname`
//      （host.ts 的常量段）定位 scripts/get-cred.mjs，而 get-cred.mjs 是 OCR
//      api_key_cmd 以 `node <绝对路径>` 另起进程执行的独立脚本——产物一旦挪进
//      dist/，PLUGIN_DIR 指向 dist/，apply 时「get-cred 脚本缺失」直接报错。
import { describe, expect, it } from "vitest";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import { buildHost } from "../build-host.mjs";
import { hostFreshnessEvidence } from "./host-freshness.ts";

/** 包根（本文件在 test/ 下）：host.js 必须与 host.ts 同目录落在这里。 */
const PKG_ROOT = path.dirname(import.meta.dirname);

/**
 * 一次内存构建、多用例共读：`buildHost()` 每调一次都完整跑一遍 rolldown（这个构建入口没有
 * 缓存），八个用例各构建一次是本文件最重的固定开销，而它们判的是同一份产物的文本。
 */
let builtHost: Promise<string> | undefined;
async function hostText(): Promise<string> {
  builtHost ??= buildHost();
  return builtHost;
}

/**
 * 官方 `dsh-credentials` 实现体里的稳定特征：`credentialRef` 抛错文案的前半段。
 * 取不到就直接失败——依赖挪了位置或被改名时，这一条不能静默放过。
 */
async function officialCredentialMarker(): Promise<string> {
  const source = await readFile(
    path.join(PKG_ROOT, "node_modules", "@deepseek-ai", "dsh-credentials", "lib", "index.js"),
    "utf8",
  );
  const marker = /throw new TypeError\(`(?<text>[^`]*must match)/u.exec(source)?.groups?.["text"];
  if (marker === undefined) {
    throw new Error("官方 dsh-credentials 里没有取到 credentialRef 的特征文案，这一条要跟着改");
  }
  return marker;
}

/** shared 的 `/tool` barrel：构建后应消失，改成 `internal/tool/<module>` 外部导入。 */
const SHARED_TOOL_SPECIFIER = "@jayyuen66/dsh-plugin-shared/tool";

describe("ocr-review host 构建", () => {
  it("host.js 与最新构建逐字节一致（改 host.ts / lib/*.ts 后必须 node build-host.mjs）", async () => {
    // 本文件其余用例读的是**内存**里构建的产物，产物过期时它们全都通过；只有逐字节比对磁盘
    // 上那一份才管得住「改了源必须重建」（判据见 test/host-freshness.ts）。
    const { pkgName, pkgDir, onDisk, built } = await hostFreshnessEvidence(import.meta.url);

    expect(
      onDisk,
      `[${pkgName}] host.js 已过期：host.ts（或其依赖）变更后未重建。请运行：cd ${pkgDir} && node build-host.mjs`,
    ).toBe(built);
  });

  it("shared /tool 已拆成 internal/tool 外部导入，其余跨包依赖保持 external", async () => {
    const text = await hostText();

    // `/tool` 在构建期被拆成 `internal/tool/<module>` 外部导入；整条 barrel 不应残留。
    // 压缩档下 import 语句没有空格（`import{a}from"x"`），所以判据一律按引号包住的说明符取。
    expect(text).not.toContain(`"${SHARED_TOOL_SPECIFIER}"`);
    expect(text).toContain('"@jayyuen66/dsh-plugin-shared/internal/tool/');
    expect(text).toContain('"node:path"');
  });

  it("host.js 保留宿主 fork schemastery裸说明符（external 未被内联）", async () => {
    const text = await hostText();

    expect(text).toMatch(/from\s*["']@deepseek-ai\/schemastery["']/u);
    // 反向锁：不得退回公共 schemastery——它没有 `.volatile()`，解析出的 volatile 字段
    // 仍是普通值，设置卡写进去的值永远读不到（0.1.7 迁移的真正的原因）。
    expect(/(?:from|import)\s*\(?\s*["']schemastery["'/]/u.test(text)).toBe(false);
  });

  it("宿主侧不再依赖 YAML 解析器：产物里不得出现 js-yaml", async () => {
    // provider 清单与 key 状态改走 ctx.settings.describe()/ctx.credentials 之后，
    // 本包唯一的 YAML 读者是独立脚本 scripts/get-cred.mjs（OCR 另起进程执行）。
    // 产物里再出现 js-yaml 就说明有人把宿主文件的解析写回来了。
    const text = await hostText();

    expect(text).not.toContain("js-yaml");
  });

  it("除宿主 fork 的 schemastery 与凭据 branded-string 构造器外，@deepseek-ai/* 只有类型", async () => {
    // 文件形态插件的运行时值导入只留两样：Config schema 用的 @deepseek-ai/schemastery，
    // 和 credentialRef / isCredentialRefName 所在的 @deepseek-ai/dsh-credentials
    // （值导入落 **peerDependencies**，绝不落 dependencies——后者会被消费方的 profile 装成
    // 真实目录、在宿主进程里多出一份，原因见 test/publish-manifest.test.ts 里那条门禁）。
    // cordis / dsh-settings / dsh-tools / dsh-shell / dsh-host-webserver / dsh-system-prompt
    // 仍必须 type-only——它们的运行时实现由 ctx 注入（服务走 ctx.credentials，不是这个包），
    // 漏一个值导入就会让本包在源码态装载失败或把宿主的服务单例复制成第二份。dsh-tools 与
    // 后三条同时钉住「服务类型绑官方声明」：绑的是类型，产物里一个字都不留。
    const text = await hostText();
    for (const name of [
      "cordis",
      "dsh-settings",
      "dsh-tools",
      "dsh-shell",
      "dsh-host-webserver",
      "dsh-system-prompt",
      // 注册表实例由宿主注入，本包只借它的类型上（连同只进 test/ 的实现件）。
      "dsh-jobs",
      "dsh-jobs-local",
    ]) {
      // 子路径值导入、`export … from`、动态 import 三种写法都会把宿主的服务变成运行期
      // 依赖，所以按包名段命中即可，不要求说明符正好等于裸包名。
      expect(
        text,
        `产物不该值导入 ${name}（裸名、子路径、export-from 与动态 import 都算）`,
      ).not.toMatch(new RegExp(`(?:from|import)\\s*\\(?\\s*["']@deepseek-ai/${name}["'/]`, "u"));
    }
  });

  it("dsh-credentials 以裸说明符形式外部化，且官方构造器不再被内联", async () => {
    // 两条要一起看：只断"说明符在"会在有人把依赖挪回 devDependencies 时被上一次构建的产物
    // 蒙过去；只断"函数体不在"则可能它压根没被用到。本包用的是两个纯 branded-string
    // 构造器（credentialRef、isCredentialRefName），凭据服务仍然走 ctx.credentials。
    const text = await hostText();

    expect(text).toMatch(/from\s*["']@deepseek-ai\/dsh-credentials["']/u);
    // 按函数名加行首判「没被内联」，在改名（credentialRef2）、折成 const 箭头或
    // `export function` 时全都匹配不到——内联了也照样绿。官方实现体里 TypeError 的那句
    // 文案是改名与换形态都带得走的特征，缺席才算没内联。
    expect(text, "产物不该内联 dsh-credentials 的实现体").not.toContain(
      await officialCredentialMarker(),
    );
    // brand 只是 credentials 的**传递**依赖（它自己的 lib/index.js 就值导入 brand）：本包不
    // 直接导入它，故产物里不该出现它的说明符。这条锁的是本包产物，锁不到"运行时同时存在插件
    // 副本与宿主副本"（realpath 与 inode 都不同）——那是 npm 的解析形状，官方自述 brand 无
    // 运行时身份与可变状态（实测其 lib/index.js 无顶层 let/var），故不为此加约束。
    expect(text).not.toMatch(/from\s*["']@deepseek-ai\/dsh-brand["']/u);
  });

  it("产物里没有本地 .ts说明符残留", async () => {
    const text = await hostText();

    // 覆盖 from / 副作用 import / 动态 import：Node 在 node_modules 里对这三种 .ts 形式的
    // 说明符都会抛 ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING。
    expect(text).not.toMatch(/(?:from|import)\s*\(?\s*["'][^"']*\.ts["']/u);
  });

  it("产物落包根：路径锚点仍是 import.meta.dirname，且包内脚本随包存在", async () => {
    const text = await hostText();

    // 压缩档会把常量名压成短名（实测产物是 `const Mo=import.meta.dirname`），所以只锁
    // 「某个 const 直接等于 import.meta.dirname」这个形状；变量叫什么都不影响这条判据。
    expect(text).toMatch(/const\s+[A-Za-z_$][\w$]*\s*=\s*import\.meta\.dirname/u);

    // 构建脚本的写入目标 = 脚本自身目录（= 包根）；改这一行必须同步改本断言。
    // 原子的写入磁盘与构建编排已经移到 @jayyuen66/dsh-plugin-shared 的统一构建实现里
    // （怎么写盘的验证由 shared 自己的测试负责）；这里只断目标路径仍然按本仓的声明。
    const builder = await readFile(path.join(PKG_ROOT, "build-host.mjs"), "utf8");

    expect(builder).toContain("const root = import.meta.dirname;");
    expect(builder).toContain('const HOST_OUTPUT = "host.js";');
    expect(builder).toContain("writeArtifact(path.join(root, HOST_OUTPUT), out);");
    expect(builder).toContain('from "@jayyuen66/dsh-plugin-shared/lib/build-host"');

    // 产物缺失时 `stat` 抛 ENOENT 会直接红在异常栈上，下面两条带提示的断言永远执行不到；
    // 折成 undefined 让断言自己说出「先跑 build」。
    const artifactStat = await stat(path.join(PKG_ROOT, "host.js")).catch(() => null);
    const credStat = await stat(path.join(PKG_ROOT, "scripts", "get-cred.mjs")).catch(() => null);

    expect(artifactStat?.isFile(), "host.js 已产出（npm run build）").toBe(true);
    expect(credStat?.isFile(), "api_key_cmd 脚本必须随包发布（files 含 scripts）").toBe(true);
  });
});

describe("remote 方法的 wire 名不被 mangle 压掉", () => {
  it("带参方法的形参名保持原名（build-host.mjs 的 mangle.reserved 生效）", async () => {
    const out = await hostText();
    const expected: readonly (readonly [method: string, params: string])[] = [
      ["select", "request"],
      ["saveMcp", "request"],
      ["chatGpt", "request"],
    ];
    for (const [method, params] of expected) {
      // 本文件只导入了 expect（没有 node:assert），所以逐条用 toMatch 断言。
      expect(out, `${method} 的形参名应保持「${params}」，实际被压缩改写了`).toMatch(
        new RegExp(String.raw`\b${method}\(${params}\)`, "u"),
      );
    }
  });
});
