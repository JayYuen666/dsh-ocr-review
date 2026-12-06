// test/publish-manifest.test.ts —— 发布形态的门禁：入口声明必须**与用哪个发布器无关**地解析得开。
//
// 为什么值得一条测试：构建与单测都在源码这边跑绿，而真实故障发生在装出去之后。两类坑都在
// 装出去之后。其一是入口指向没随包发出去的文件；其二是入口覆盖写在 `publishConfig` 里——
// pnpm 发布时把它合并到顶层，npm 不合并（npm 会打印
// "Unknown publishConfig config main/exports" 并忽略），同一个仓库换个发布器就发出一个
// import 必失败的包。这里不模仿任何发布器的实现，而是把不变式钉成断言：**顶层入口自己就
// 完整可解析，且 publishConfig 不再承载入口字段**，于是两套发布器语义的差恒为空。
//
// 第二组门禁扫注释：日期和轮次编号在写下的当时有用，读的人只会困惑，而且没有人能从中重建
// 当时的上下文。只扫注释行和文档；夹具里的日期（modifiedAfter 这类边界值）是数据，
// 角色文档里的日期是内容，这两种都不在禁止之列。
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EXPECTED_OCR_CLI_VERSION } from "../lib/cli.ts";

const pkgDir = path.join(import.meta.dirname, "..");

/**
 * 只在注释与文档里禁的指涉：日期。
 *
 * 「轮次编号」刻意不放进这条门禁。本仓的 `本轮` 和 `第 N 轮` 绝大多数指的是**会话轮次**这个产品概念
 * （`第一轮消息不支持 fork`、gate 的「下一轮重新计数」），而不是写下这段注释时的工作轮次。
 * 两种含义在中文里写法相同，机器分不开；要禁只能靠逐条人工判断，那不是自动门禁能做到的事。
 */
const FORBIDDEN_IN_COMMENTS: readonly RegExp[] = [/\b(?:19|20)\d{2}-\d{2}-\d{2}\b/u];

/**
 * `publishConfig` 里允许出现的字段：可见性、源，与发布用的 dist-tag。三者都不是入口字段。
 *
 * `tag` 是**允许**写在这里、但本包刻意不写：npm 对带 prerelease 段的版本在既没有 `--tag`
 * 也没有 `publishConfig.tag` 时**直接拒绝发布**（installed npm/lib/commands/publish.js 的
 * isDefaultTag/isPreRelease 那道检查），所以漏旗标的后果是「发不出去」而不是「发错标签」——
 * 直接报错比把预发布版推到 latest 上更好。不带这一位时稳定版按默认走 latest，发预发布版就得
 * 显式表态。它和这条门禁负责的那类字段不同：门禁管的是「入口字段不能只写在 `publishConfig`
 * 里」（npm 不合并 main 和 exports，换一个发布器就发出一个 import 必定失败的包），`tag` 没有这个
 * 风险：npm 读它，pnpm 侧还有 `--tag` 旗标可覆盖。
 */
const ALLOWED_PUBLISH_CONFIG = new Set(["access", "registry", "tag"]);

/** 精确版本：三段数字，可带预发布后缀，整串锚定（`^`/`~`/`||` 与尾随文本都不放行）。 */
export const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

/** 遍历时跳过的目录：依赖、产物，以及这条门禁刻意不管的范围。 */
const SKIP_DIRS = new Set([
  "node_modules",
  "coverage",
  "_env",
  "dist",
  ".git",
  // 夹具里的日期和轮次编号是数据，不是注释里的干扰内容。
  "test",
  "tests",
  "__tests__",
  // 角色文档库：那里的日期是内容（例如下一份威胁报告的时间线）。
  "agents",
]);

/** package.json 里和入口声明有关的那几个字段；其余字段这条门禁不管。 */
interface Manifest {
  readonly main?: string;
  readonly types?: string;
  readonly exports?: unknown;
  readonly files?: readonly string[];
  readonly publishConfig?: Record<string, unknown>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly peerDependenciesMeta?: Record<string, { readonly optional?: boolean }>;
  readonly optionalDependencies?: Record<string, string>;
  readonly engines?: Record<string, string>;
  readonly ocrCliVersion?: unknown;
  readonly version?: string;
}

/** 一条 `files` 模式的两种形态。 */
export type PatternShape =
  /** 目录或后缀模式：列该目录下以 `extension` 结尾的文件（`extension` 为空表示不筛后缀）。 */
  | {
      readonly kind: "glob";
      readonly dir: string;
      readonly extension: string;
      readonly recursive: boolean;
    }
  /** 精确文件名：带点号又无通配的条目是**文件名**（`host.js`），不是后缀过滤。 */
  | { readonly kind: "exact"; readonly file: string };

/**
 * 把 `files` 的一条模式归类。本仓实际用到的只有三种写法：裸文件名、目录名、`dir/*.ext`。
 *
 * 「精确文件名」这一档不能和后缀过滤混为一谈：把 `host.js` 当成 `.js` 后缀过滤，于是
 * `files` 里列的每个构建产物都匹配不上任何条目——`files` 覆盖到的、这道断言要查的集合会空掉，这条
 * 检查自己先失效。实测报出来是「main 指向 host.js，但它不在 files 覆盖范围内」。
 *
 * 后缀只取通配符**之后**的点号段：`dist/*` 里最后一个点号在通配符之前（或根本不存在），
 * 那不是后缀而是模式本身的一部分；按它切片会得到 `"*"` 这类永不命中的后缀，让该条模式
 * 一个文件都列不出来——这条门禁静默失效，指向不存在文件的入口照样通过。`/` 结尾之外的空目录按包根算，
 * 且与 `dir/*` 一样只看单层，不递归扫进 node_modules。
 *
 * @param entry - `files` 数组里的一项
 * @returns 该模式要列的目录、后缀过滤与递归标记，或一个精确文件名
 */
export function shapeOf(entry: string): PatternShape {
  const star = entry.indexOf("*");
  if (star !== -1) {
    const dot = entry.lastIndexOf(".");
    return {
      kind: "glob",
      dir: entry.slice(0, star).replace(/\/$/u, "") || ".",
      extension: dot > star ? entry.slice(dot) : "",
      recursive: entry.includes("**"),
    };
  }
  if (!entry.includes(".")) {
    return { kind: "glob", dir: entry, extension: "", recursive: true };
  }
  return { kind: "exact", file: entry };
}

/**
 * 按 `files` 模式列出包内确实存在的文件（相对包根、`/` 分隔）。
 *
 * 目录不存在（`files` 写了尚未构建的产物目录，或名字写错）时返回空清单，让外层
 * 「入口不在 files 覆盖范围内」的断言点名是哪一条入口，而不是抛一句 ENOENT 堆栈。
 *
 * @param shape - 见 {@link shapeOf}
 * @param baseDir - 包根；测试用临时目录驱动
 * @returns 命中的文件清单
 */
export async function expand(shape: PatternShape, baseDir = pkgDir): Promise<string[]> {
  if (shape.kind === "exact") {
    return existsSync(path.join(baseDir, shape.file)) ? [shape.file] : [];
  }
  const dirPath = path.join(baseDir, shape.dir);
  if (!existsSync(dirPath)) {
    return [];
  }
  const names = await readdir(dirPath, { recursive: shape.recursive, withFileTypes: true });
  return names
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const rel = shape.recursive
        ? path.relative(dirPath, path.join(entry.parentPath, entry.name))
        : entry.name;
      return rel.split(path.sep).join("/");
    })
    .filter((name) => shape.extension === "" || name.endsWith(shape.extension))
    .map((name) => (shape.dir === "." ? name : path.posix.join(shape.dir, name)));
}

/**
 * 递归收集一条 `exports` 值里的具体目标文件。通配条目（值含 `*`）没有可验证的固定文件。
 *
 * `exports` 的值在 npm 里允许字符串、数组与条件对象三种形态；只按对象迭代会把
 * `"exports": "./host.js"` 拆成每个字符一项，失败信息指向 `h`、`o` 这类不存在的目标。
 *
 * @param value - `exports` 里某一键的值
 * @returns 该条目要求存在的包内路径
 */
function filesOf(value: unknown): string[] {
  if (typeof value === "string") {
    return value.includes("*") ? [] : [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap((nested) => filesOf(nested));
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value as Record<string, unknown>).flatMap((nested) => filesOf(nested));
  }
  return [];
}

/** 入口目标的相对形态（去掉 `./` 前缀）。 */
function asRelative(target: string): string {
  return target.replace(/^\.\//u, "");
}

/**
 * manifest 里全部需要落地的入口文件：main、types 与每个 exports 具体目标。
 *
 * @param manifest - 解析后的 package.json
 * @returns 目标清单，每项带来源标签以便失败时点名
 */
export function entryFiles(manifest: Manifest): readonly { label: string; file: string }[] {
  const exported = manifest.exports;
  const flat =
    typeof exported === "string" || Array.isArray(exported)
      ? filesOf(exported).map((file) => ({ label: ".", file }))
      : Object.entries(
          typeof exported === "object" && exported !== null
            ? (exported as Record<string, unknown>)
            : {},
        ).flatMap(([specifier, value]) =>
          filesOf(value).map((file) => ({ label: specifier, file })),
        );
  const scalars = [
    ...(typeof manifest.main === "string" ? [{ label: "main", file: manifest.main }] : []),
    ...(typeof manifest.types === "string" ? [{ label: "types", file: manifest.types }] : []),
  ];
  return [...scalars, ...flat];
}

/** 发布器无条件附带的文件：不受 `files` 约束，但也不该由这条门禁去断言它在 `files` 里。 */
const ALWAYS_SHIPPED = [
  "package.json",
  "README.md",
  "README.zh.md",
  "README.zh-CN.md",
  "LICENSE",
  "CHANGELOG.md",
];

/**
 * 读 manifest 与它应当发出去的文件清单。
 *
 * @returns manifest 本体与 `files` 展开后的集合（含发布器无条件附带的件）
 */
async function readSurface(): Promise<{ manifest: Manifest; shipped: Set<string> }> {
  // type-escape: package.json 由 Node 读进来是 any，发布契约的形状由本用例的 Manifest 声明负责；直接 as 会触发 no-unsafe，故经 unknown 收口
  const manifest = JSON.parse(
    await readFile(path.join(pkgDir, "package.json"), "utf8"),
  ) as unknown as Manifest;
  const groups = await Promise.all((manifest.files ?? []).map((entry) => expand(shapeOf(entry))));
  const attached = ALWAYS_SHIPPED.filter((name) => existsSync(path.join(pkgDir, name)));
  return { manifest, shipped: new Set([...groups.flat(), ...attached]) };
}

/**
 * 递归收集该纳入注释门禁的源文件和文档（相对包根、用 `/` 分隔）。
 *
 * @param dir - 当前目录的绝对路径
 * @param prefix - 相对包根的前缀
 * @returns 命中的文件清单
 */
async function collectSources(dir: string, prefix: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  // 每个条目一个 promise 再一起等：顺序无关，而顺序相关的写法（循环里 await）在这里既
  // 慢又没有对应的正确性理由——收集的是文件名集合，先返回谁都一样。
  const groups = await Promise.all(
    entries.map(async (entry) => {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) {
          return [];
        }
        const nested = await collectSources(path.join(dir, entry.name), `${prefix}${entry.name}/`);
        return nested;
      }
      if (/\.(?:ts|tsx|mjs|yml|md)$/u.test(entry.name)) {
        return [`${prefix}${entry.name}`];
      }
      return [];
    }),
  );
  return groups.flat();
}

/**
 * 取一段文本里属于注释或文档的行。文档（`.md`）整体算；代码只取注释行，免得把字符串
 * 字面量里的数据（日期类的夹具、示例路径）误判成注释里的干扰内容。
 *
 * @param file - 相对包根的文件名，用来决定按哪条规则判断
 * @param text - 文件全文
 * @returns 参与这条门禁的行
 */
function commentLines(file: string, text: string): string[] {
  if (file.endsWith(".md")) {
    return text.split("\n");
  }
  const lines: string[] = [];
  let inBlock = false;
  for (const line of text.split("\n")) {
    const opensBlock = /^\s*\/\*/u.test(line);
    if (inBlock) {
      lines.push(line);
      if (line.includes("*/")) {
        inBlock = false;
      }
    } else if (opensBlock) {
      // `/*` 开在新行时，其后直到 `*/` 的每一行也算注释。只认行首 `/*`：行中出现的 `/*`
      // 可能是字符串字面量，按它进入块态会把后续代码误判成注释。
      lines.push(line);
      inBlock = !line.includes("*/");
    } else if (/^\s*(?:\/\/|#|\*)/u.test(line)) {
      lines.push(line);
    }
  }
  return lines;
}

describe("发布形态", () => {
  it("files 覆盖全部入口目标（换个发布器也不会发出悬空入口）", async () => {
    const { manifest, shipped } = await readSurface();
    const targets = entryFiles(manifest);

    expect(targets.length, "入口面不该是空的").toBeGreaterThan(0);

    for (const target of targets) {
      expect(
        shipped.has(asRelative(target.file)),
        `${target.label} 指向 ${target.file}，但它不在 files 覆盖范围内`,
      ).toBe(true);
    }
  });

  it("locale 目录下的每份语言包都在 files 覆盖范围内", async () => {
    const { shipped } = await readSurface();
    const localeDir = path.join(pkgDir, "locale");
    const packs = existsSync(localeDir) ? await readdir(localeDir) : [];

    expect(packs.length, "locale 目录里一份语言包都没有").toBeGreaterThan(0);

    for (const name of packs) {
      expect(
        shipped.has(path.posix.join("locale", name)),
        `locale/${name} 没有被 files 覆盖：exports 的通配子路径会发布一个不存在的文件`,
      ).toBe(true);
    }
  });

  it("入口一律指向构建产物，源码目录不参与发布", async () => {
    const { manifest } = await readSurface();
    for (const target of entryFiles(manifest)) {
      expect(target.file, `${target.label} 不该指源码`).not.toMatch(/\.tsx?$/u);
    }
  });

  it("publishConfig 只留可见性、源与 dist-tag，不留入口覆盖", async () => {
    const { manifest } = await readSurface();
    for (const key of Object.keys(manifest.publishConfig ?? {})) {
      expect(ALLOWED_PUBLISH_CONFIG.has(key), `publishConfig.${key} 会被 npm 忽略`).toBe(true);
    }
  });
});

describe("外部 CLI 的版本声明与依赖边界", () => {
  it("package.json 的 ocrCliVersion 与代码里的核对常量逐字相等", async () => {
    // 版本声明只有 package.json 一处是人写的：代码常量与两侧 README 都据本条对齐。
    // 少了这道门，「README 教用户装 A 版本、插件按 B 版本核对」是自洽的——两端各自绿，
    // 用户照着装完才发现提示里那句「与核对版本不一致」永真。
    const { manifest } = await readSurface();

    expect(
      manifest.ocrCliVersion,
      "package.json 的 ocrCliVersion 必须与 lib/cli.ts 的 EXPECTED_OCR_CLI_VERSION 同值",
    ).toBe(EXPECTED_OCR_CLI_VERSION);
  });

  it("没有 optionalDependencies：外部 CLI 由用户自选安装方式", async () => {
    // 曾经那枚 @alibaba-group/open-code-review 的 consequences 有两层：装本插件顺带改了
    // 用户的全局工具链，且解析出的随包绝对路径比 PATH 上用户自装那份更先命中，于是用户
    // 升级了 CLI、插件仍跑随包那份旧版，卡片报的版本与他终端里跑的永远对不上。
    // 这里只断「这张表为空」：它防的是整类「装上本插件就顺带装别的东西」，不是某一个包名。
    const { manifest } = await readSurface();

    expect(manifest.optionalDependencies, "本包不随包分发外部 CLI").toBeUndefined();
  });
});

describe("版本与变更记录", () => {
  it("变更记录顶部版本与 package.json 的 version 一致", async () => {
    // 发布版本只从 package.json 取，但读者从 CHANGELOG 判断这一版改了什么。
    // 只改 version 不写条目时，npm 上会发出一个「没有变更记录」的新版本，而所有
    // 其余门禁都是通过的；这一条把两处的版本标题对上同一个值。
    const { manifest } = await readSurface();
    if (manifest.version === undefined) {
      throw new Error("package.json 没有 version");
    }
    const changelog = await readFile(path.join(pkgDir, "CHANGELOG.md"), "utf8");
    const top = /^## (?<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/mu.exec(changelog)?.groups?.[
      "version"
    ];
    if (top === undefined) {
      throw new Error("CHANGELOG.md 里没有任何版本标题");
    }

    expect(top, "CHANGELOG 顶部版本必须与 package.json 的 version 一致").toBe(manifest.version);
  });
});

/** 宿主 dsh 家族的包名前缀（这一组三条判断都要按它筛，所以收成常量）。 */
const DSH_PREFIX = "@deepseek-ai/dsh-";

describe("宿主依赖的版本形状（升级防线）", () => {
  it("@deepseek-ai/* 一律不进 dependencies：装出去会在宿主进程里物化第二份", async () => {
    // 钉的是「全绿但宿主瘫痪」这一类坑。本包被消费方装进 profile 用的是 `nodeLinker: hoisted`
    // 且 `autoInstallPeers: false`（见 pnpm-workspace.yaml），所以 `dependencies` 里的每一枚
    // 宿主包都会在那棵 profile 依赖树里落成**真实目录**，与宿主进程已经加载的那份并存在一起。
    // `@deepseek-ai/dsh-tools` 的 TOOL_RUNTIME_SCHEDULER 是普通 `Symbol`（不是 `Symbol.for`），
    // 符号身份按模块实例计算：宿主的 dsh-agent-loop 用自己那份的 Symbol 去读由副本挂载出来的
    // ToolRuntime，拿到 `undefined`，于是**每一次原生工具调用都抛**
    // "Cannot read properties of undefined (reading 'prepare')"，整个 profile 的工具一起失效。
    // 本包的构建、类型检查和测试在此之前全部通过，能判断的依据只能落在 manifest 上。
    // 因此运行期真要用的那几枚走**非 optional 的 peer**（宿主在场，profile 不装 peer，
    // 所以不产生副本），编译要的再另列一份 dev。别把任何 @deepseek-ai/* "恢复"回 dependencies。
    const { manifest } = await readSurface();
    const leaked = Object.keys(manifest.dependencies ?? {}).filter((name) =>
      name.startsWith("@deepseek-ai/"),
    );

    expect(leaked, "这些宿主包会随消费方装进 profile，物化出第二份实例").toStrictEqual([]);
  });

  it("devDependencies 里的 dsh-* 家族一律精确钉，不留任何范围算子", async () => {
    // registry 上的 dist-tag 是实测出来的陷阱：`latest` 可能指向远早于宿主 ABI 的版本。
    // 精确钉是让「不带版本地装成远古版本」这件事不发生的最小条件；一旦放宽成 `^`/`~`，
    // 宿主某天发新 minor 就会自动跟上去，而插件与宿主 ABI 耦合，那等于让本包在没有测试的
    // 情况下换掉编译用的宿主类型声明。
    // 只判 dev这一侧 段：它才是本包真正装下来的那一份。peer 记的是「运行期由宿主提供」，
    // 装什么版本由宿主决定，判据在下面那条。
    const { manifest } = await readSurface();
    const dshDev = Object.entries(manifest.devDependencies ?? {}).filter(([name]) =>
      name.startsWith(DSH_PREFIX),
    );

    expect(
      dshDev.length,
      "至少要有一个固定版本的 dsh-* 开发依赖，否则下面两条没有实际校验作用",
    ).toBeGreaterThan(0);

    const ranged = dshDev.filter(([, range]) => !EXACT_VERSION.test(range));

    expect(ranged, "这些 dsh-* 开发依赖没有精确钉住版本").toStrictEqual([]);
  });

  it("devDependencies 里的 dsh-* 全部同版本（不许装出第二份宿主类型）", async () => {
    // 宿主类型被这些包以 type-only 方式消费；同一次安装里出现两枚 dsh-session 的拷贝，
    // nominal 类型（带类型品牌的串、投影状态）会开始互相不认，而那不报编译错、只报运行期
    // 「认不出这个 callId」。同版本是让这件事不发生的最小条件。
    // 基准取自这张表自己，不取自 `@deepseek-ai/dsh`：本包一个符号都不从宿主主包导入
    // （用到的服务全部来自 dsh-* 子包），拿它当基准只是在 manifest 里养一条没人读的条目。
    const { manifest } = await readSurface();
    const dshDev = Object.entries(manifest.devDependencies ?? {}).filter(([name]) =>
      name.startsWith(DSH_PREFIX),
    );

    expect(
      dshDev.length,
      "至少要有一个固定版本的 dsh-* 开发依赖，否则同版本这一条无从校验",
    ).toBeGreaterThan(0);

    const baseline = dshDev[0]?.[1];
    const drifted = dshDev.filter(([, range]) => range !== baseline);

    expect(drifted, `这些 dsh-* 与 ${baseline} 不同版本`).toStrictEqual([]);
  });

  it("peerDependencies 里的 dsh 家族写支持窗口范围，与裸 dsh 逐条同一条", async () => {
    // peer 由宿主拿自己安装的那版去满足：钉成精确版本等于要求两者版本号完全相等，而滚动支持
    // 窗口本来就含三个版本。宿主侧只在 manifest 没有 engines.dsh 时才读 peer（app-boot 的
    // plugin-compatibility 里 engines.dsh 存在即独判），所以这一位是发布元数据的含义问题。
    const { manifest } = await readSurface();
    // 本包不从宿主主包导入任何符号，因此没有裸 `@deepseek-ai/dsh` 那条 peer；
    // 基准取 engines.dsh——那才是宿主用来判「装不装得下」的那一条。
    const bare = manifest.peerDependencies?.["@deepseek-ai/dsh"] ?? manifest.engines?.["dsh"] ?? "";

    expect(bare, "既没有裸 dsh 的 peer 也没有 engines.dsh：支持窗口就失去基准了").toMatch(/^\^/u);

    const offPolicy = Object.entries(manifest.peerDependencies ?? {}).filter(
      ([name, range]) => name.startsWith(DSH_PREFIX) && range !== bare,
    );

    expect(offPolicy, "这些 dsh-* peer 与裸 dsh 不是同一条范围").toStrictEqual([]);
  });
});

describe("harnessError 是宿主那一份（错误码靠 instanceof 才到得了模型）", () => {
  it("host.js 把 @deepseek-ai/dsh-error 留成外部引用", async () => {
    // 判据本体：产物里必须按**包名**引用它。
    //
    // 为什么承重：`lib/tool-error.ts` 的 `OcrToolError extends HarnessError`，而宿主
    // `packages/core/tools/src/pipeline.ts#errorInfo` 用 `error instanceof HarnessError`
    // 决定要不要把 `{ name, code }` 写进工具失败的 `ToolFailure.info`。类身份按模块实例算：
    // 声明在 **peer**（构建期外部化）时本包与宿主共享同一份；一旦挪回 devDependencies，
    // rolldown 会把整包内联，本包继承的是产物里另一个类，宿主的判据恒为 false ——
    // 错误码整块静默消失，而源码、单测、类型检查一路绿。
    const code = await readFile(path.join(pkgDir, "host.js"), "utf8");
    const specifiers = new Set(
      Array.from(code.matchAll(/\bfrom\s*"(?<spec>[^"]+)"/gu), (found) => found.groups?.["spec"]),
    );

    expect(specifiers.has("@deepseek-ai/dsh-error")).toBe(true);
  });

  it("ocrToolError 继承 HarnessError，且码表取值互不相同", async () => {
    // 这条判的是「源码这一端把关系接对了」：父类确实是 HarnessError、code 落在父类那一位上、
    // name 仍报自己的。**跨副本的 instanceof 在这里判不了** —— 单测与插件跑在同一个 node
    // 进程里，无论 `dsh-error` 解析到哪一份副本，`instanceof` 都是真，断言会退化成自证。
    // 那一环靠两条真正有牙齿的判据：上面那条产物说明符断言（形态），
    // 与宿主 `errorInfo()` 在真会话里的行为（结论）。别在这里补一条假的。
    const { OCR_TOOL_ERROR_CODES, OcrToolError } = await import("../lib/tool-error.ts");
    const { HarnessError } = await import("@deepseek-ai/dsh-error");
    const error = new OcrToolError(OCR_TOOL_ERROR_CODES.badArguments, "缺参数");

    expect(error).toBeInstanceOf(HarnessError);
    expect((error as { code?: string }).code).toBe("OCR_BAD_ARGUMENTS");
    // name 报自己的类名：宿主把它写进 ToolFailure.info.name，取父类名会让「哪个插件错的」丢失。
    expect(error.name).toBe("OcrToolError");

    // 码表里两个键给同一个串，等于「按码判读」有两个来源：消费方分不出它们。
    const values = Object.values(OCR_TOOL_ERROR_CODES);

    expect(new Set(values).size).toBe(values.length);
  });
});

describe("产物值导入的宿主包必须是非 optional 的 peer", () => {
  it("host.js 里按包名导入的每一枚宿主包，都在 peer 里且没被标 optional", async () => {
    // 判据本体：产物**静态入口** import 的每一枚宿主包，npm 装这个包时必须替我们装齐。
    //
    // 为什么承重：`peerDependenciesMeta` 里的 `optional: true` 在 npm 语义下是「这个 peer 可以
    // 不装」——实测装一个声明了非 optional peer 的 tarball，npm 会把 peer 一起装进来
    // （`added 5 packages`）；同一份声明改成 optional，干净目录里一条都不装。而 `host.js` 是
    // 静态入口，模块加载期就要解析这些说明符，没有「运行时才用到」这回事。
    //
    // 症状：本仓的门禁、构建、单测全绿，故障只在 CI 的 install-probe 里出现，报
    // `ERR_MODULE_NOT_FOUND: Cannot find package '@deepseek-ai/dsh-error'`。它在本机也不复现——
    // 伞根 node_modules 里有那份包，把问题盖住了。
    const code = await readFile(path.join(pkgDir, "host.js"), "utf8");
    const imported = new Set(
      Array.from(
        code.matchAll(
          /\b(?:from\s*|import\s*\(\s*|require\s*\(\s*)["'](?<spec>@deepseek-ai\/[^"']+)["']/gu,
        ),
        (found) => found.groups?.["spec"]?.split("/").slice(0, 2).join("/"),
      ).filter((name): name is string => name !== undefined),
    );

    expect(imported.size, "产物里一枚宿主包都没抓到：这道门在空转，判据本身要复核").toBeGreaterThan(
      0,
    );

    const { manifest } = await readSurface();
    const optional = new Set(
      Object.entries(manifest.peerDependenciesMeta ?? {})
        .filter(([, meta]) => meta.optional === true)
        .map(([name]) => name),
    );
    const offenders = [...imported].filter((name) => optional.has(name)).toSorted();

    expect(
      offenders,
      "这些包在产物里是值导入、却标了 optional peer：npm 不会替我们装，装出去就 ERR_MODULE_NOT_FOUND",
    ).toStrictEqual([]);
  });
});

describe("形状判断自身（files 通配、exports 三种形态、精确版本）", () => {
  it("无点号的通配模式不做后缀过滤，列出该目录下全部文件", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ocr-publish-shape-"));
    try {
      mkdirSync(path.join(dir, "dist", "nested"), { recursive: true });
      writeFileSync(path.join(dir, "dist", "host.js"), "");
      writeFileSync(path.join(dir, "dist", "nested", "deep.js"), "");

      // `dist/*` 只看单层：`extension` 为空（不是 `*`），`recursive` 为 false。
      expect(shapeOf("dist/*")).toStrictEqual({
        kind: "glob",
        dir: "dist",
        extension: "",
        recursive: false,
      });
      await expect(expand(shapeOf("dist/*"), dir)).resolves.toStrictEqual(["dist/host.js"]);
      // `dist/**` 递归；没有前导目录时按包根、仍不递归。
      await expect(expand(shapeOf("dist/**"), dir)).resolves.toStrictEqual([
        "dist/host.js",
        "dist/nested/deep.js",
      ]);
      expect(shapeOf("*.js")).toStrictEqual({
        kind: "glob",
        dir: ".",
        extension: ".js",
        recursive: false,
      });
      await expect(expand(shapeOf("*.js"), dir)).resolves.toStrictEqual([]);

      writeFileSync(path.join(dir, "top.js"), "");

      await expect(expand(shapeOf("*.js"), dir)).resolves.toStrictEqual(["top.js"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("files 目录不存在时给空清单，让外层断言点名入口而不是抛 ENOENT", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ocr-publish-missing-"));
    try {
      await expect(expand(shapeOf("dist"), dir)).resolves.toStrictEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exports 的字符串、数组、对象三态都归一成入口目标", () => {
    expect(entryFiles({ exports: "./host.js" })).toStrictEqual([{ label: ".", file: "./host.js" }]);
    expect(entryFiles({ exports: ["./a.js", "./b.js"] })).toStrictEqual([
      { label: ".", file: "./a.js" },
      { label: ".", file: "./b.js" },
    ]);
    expect(entryFiles({ exports: { ".": "./host.js", "./client": "./client.js" } })).toStrictEqual([
      { label: ".", file: "./host.js" },
      { label: "./client", file: "./client.js" },
    ]);
  });

  it("精确版本的判断接受稳定版、拒绝范围算子和尾随文本", () => {
    for (const pinned of ["0.3.0", "0.2.2-alpha.2"]) {
      expect(EXACT_VERSION.test(pinned), `${pinned} 应判为精确版本`).toBe(true);
    }
    for (const ranged of ["^0.2.2", "~0.2.2", "0.2.2 || ^1.0.0", "0.2.2-alpha || ^1.0.0", "12"]) {
      expect(EXACT_VERSION.test(ranged), `${ranged} 不应判为精确版本`).toBe(false);
    }
  });
});

describe("注释与文档没有内部指涉", () => {
  it("源码与文档的注释里没有日期", async () => {
    const collected = await collectSources(pkgDir, "");
    const sources = collected.toSorted();

    expect(sources.length, "至少要扫到源码文件").toBeGreaterThan(0);

    const texts = await Promise.all(
      sources.map(async (file) => ({
        file,
        text: await readFile(path.join(pkgDir, file), "utf8"),
      })),
    );
    for (const entry of texts) {
      for (const line of commentLines(entry.file, entry.text)) {
        for (const pattern of FORBIDDEN_IN_COMMENTS) {
          expect(
            pattern.test(line),
            `${entry.file} 的注释命中内部指涉 ${pattern}：${line.trim().slice(0, 80)}`,
          ).toBe(false);
        }
      }
    }
  });
});
