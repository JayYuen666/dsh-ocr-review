// lib/argv-guard.ts —— 交给 `ocr` CLI 的 argv 的**唯一把关处**：转义、绝对路径校验、
// 逗号列表规范化、枚举与数值钳制。
//
// 为什么从 lib/cli.ts 拆出来：这几族东西共同回答一个问题——「这串用户可控输入能不能进最终
// 命令」。这条判断本身与「命令长什么样」无关（cli.ts 里七条工具命令的构造和回收守护只是逐个槽位来问一
// 次），故与 cli.ts 分家。
//
// 报错文案两种语言：和 lib/cli.ts 用同一种做法——文案表（lib/messages.ts 里那一份）由调用点作为参数
// 注入，纯函数不读设置；本模块的校验文本原样回显给模型（工具失败信息）。

import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import {
  assertAbsoluteRoot as sharedAssertAbsoluteRoot,
  isPathInside as sharedIsPathInside,
  shq as sharedShq,
} from "@jayyuen66/dsh-plugin-shared/tool";

import { format } from "./messages.ts";
import type { OcrReviewMessages } from "./messages.ts";

/**
 * POSIX sh 单引号转义：' → '\''。把任意字符串安全放进单引号内，防注入。
 *
 * 实现已收进 shared `lib/cli-safety`：那里把「函数内拒 NUL」变成实现自身的保证，而不是
 * 靠每个调用点记得先查一遍。本仓只做 POSIX，故显式传 "posix"，不让平台默认值漂移。
 */
export function shq(value: string): string {
  return sharedShq(value, "posix");
}

/**
 * 绝对路径校验：非空、trim 后是绝对路径、无 NUL 字节；交出前按路径形态归一成唯一形态。
 *
 * 校验与归一走 shared `lib/path-scope` 的严格实现：`..` 越过文件系统根即拒绝，而不是
 * 先 `normalize` 再判结果。形态优先于平台：`/repo` 在 Windows 上也按 POSIX 形归一，
 * Windows 盘符/UNC 只在 win32 上接受；反过来（POSIX 上放行 `C:\repo`）会把一个 shell
 * 解释不了的字符串当成已校验的根交给下游，所以不跨平台放宽。
 *
 * 归一的目的：同一个仓库只允许一种字符串形态到达下游（`/repo//sub`、`/repo/./a`、
 * `/repo/` 都是同一个目录）；归一后落在根上必须拒绝，否则下游 `relative(root, file)`
 * 的边界条件对根恒成立，仓外文件会被当成仓内文件。
 */
export function assertAbsoluteRoot(root: unknown, messages: OcrReviewMessages): string {
  const shapeIsPosix = typeof root === "string" && root.trim().startsWith("/");
  const platform = process.platform === "win32" && !shapeIsPosix ? "win32" : "posix";
  return sharedAssertAbsoluteRoot(root, platform, {
    mustBeAbsolute: (input: string): string => format(messages.repoMustBeAbsolute, { root: input }),
    escapesRoot: (input: string): string => format(messages.repoRootEscapesFs, { root: input }),
    typeError: (): string => messages.repoRequired,
    required: messages.repoRequired,
    nul: format(messages.noNulBytes, { name: "repo" }),
    filesystemRoot: (input: string): string =>
      format(messages.repoMustNotBeFilesystemRoot, { root: input }),
  });
}

/**
 * `--rule` / `--background-file` 的路径闸：只允许 repo 根内的普通文件。
 *
 * 这两个 flag 会把文件内容读进 OCR 并可能送给 LLM；OCR 子进程以
 * `danger-full-access` 运行，若放任 `../../.ssh/id_rsa` 之类的路径，一次工具调用就能
 * 把仓库外的文件送进模型。realpath 先解开符号链接再比较，`path.resolve` 的文本前缀
 * 这个比较挡不住指向仓库外的软链接。
 *
 * @param root - 已校验为绝对路径的 repo 根
 * @param value - 模型给的路径（相对 repo 或绝对）
 * @param name - 参数名（报错点名）
 * @param maxBytes - 允许的字节上限
 * @param messages - 双语文案
 * @returns 归一后的绝对路径
 */
export function resolveRepoFile(
  root: string,
  value: unknown,
  name: string,
  maxBytes: number,
  messages: OcrReviewMessages,
): string {
  if (typeof value !== "string") {
    throw new TypeError(format(messages.mustBeString, { name, received: typeof value }));
  }
  const text = value.trim();
  if (text === "") {
    throw new Error(format(messages.repoFileMissing, { name, path: "" }));
  }
  if (text.includes("\u0000")) {
    throw new Error(format(messages.noNulBytes, { name }));
  }
  let rootReal: string;
  try {
    rootReal = realpathSync(root);
  } catch (error) {
    throw new Error(format(messages.repoRootUnreadable, { path: root }), { cause: error });
  }
  let real: string;
  try {
    real = realpathSync(path.resolve(rootReal, text));
  } catch (error) {
    throw new Error(format(messages.repoFileMissing, { name, path: text }), { cause: error });
  }
  // 包含性判据走 shared `lib/path-scope`（等值、`..cache`、跨盘符、Windows 分隔符
  // 四个边界与其余仓同源）。两边都已 realpath ⇒ 比较的是同一路径世界里的形。
  if (!sharedIsPathInside(rootReal, real, path)) {
    throw new Error(format(messages.repoFileOutside, { name, path: text }));
  }
  // 两次路径解析之间文件可能被删掉/换掉（TOCTOU）：realpath 已经成功、stat 却拿到 ENOENT
  // 时，不带 throwIfNoEntry 的 statSync 抛的是带绝对路径与 errno 的 fs 错误——用户看到的既不是双语文案，也
  // 不说明「哪个参数坏了」。用 throwIfNoEntry: false 把它折成同一个「必须是普通文件」
  // 拒绝，既不起一条测不到的 catch 分支（本包覆盖率是四项 100%，写进去就是一条永远
  // 不执行的死语句），也把文案留在双语表里。
  //
  // 这里仍用 stat（而不是 lstat）：real 已由 realpath 解到最终目标，stat 跟随的那一层软链
  // 在 real 里不存在；真正的「最后一段被换成软链」窗口在两次系统调用之间，本函数之后 OCR
  // 子进程还会按 real 重新打开文件，换 lstat 只能把窗口挪个位置、关不掉（见 REPORT 里 #69）。
  const stat = statSync(real, { throwIfNoEntry: false });
  if (stat?.isFile() !== true) {
    throw new Error(format(messages.repoFileNotFile, { name, path: text }));
  }
  const { size } = stat;
  if (size > maxBytes) {
    throw new Error(
      format(messages.repoFileTooLarge, {
        name,
        path: text,
        limit: String(maxBytes),
      }),
    );
  }
  return real;
}

/** limit 不合法（NaN、≤0、非整数）时保守使用的兜底上限：宁可比调用方想要的更严。 */
const DEFAULT_LIST_LIMIT = 200;

/** `auto` = 不传 `--effort`，让 OCR 自己的配置决定；工具 schema 仍只暴露三档。 */
const EFFORTS = ["auto", "low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];

/** effort 参数：非法值回默认（配置/medium 由调用方决定回退），此处只钳到合法集。 */
export function clampEffort(value: unknown, fallback: Effort): Effort {
  const matched = EFFORTS.find((level) => level === value);
  return matched ?? fallback;
}

// clampPositiveInt（concurrency/timeout/maxTokens 的数值钳制）已删除：生产侧从无
// 调用方——lib/cli.ts 的对应槽位全部走 ocr 自身的默认值或 clampEffort。一个无人调用的
// 导出留着，它的"契约"只会误导后来人以为已有人在用。

/** 字符串里第一个落在 glob 花括号内的逗号位置（没有则 -1）。 */
function firstCommaInsideBraces(text: string): number {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
    } else if (ch === "," && depth > 0) {
      return index;
    }
  }
  return -1;
}

/** 入参 → 原始项序列（commaList 的第一段：只判「值从哪来」，不判内容）。
 *  数组分支保留逐元素 for-of 而不是 `value.map`：map 会跳过稀疏数组的空洞，
 *  空洞本是「非字符串元素」这一条该拦的形态，跳过就等于静默少一项过滤条件。 */
function listSourceItems(value: unknown, name: string, messages: OcrReviewMessages): string[] {
  if (typeof value === "string") {
    // 和数组那条分支用同一条规则：花括号里的逗号是 glob 语义的一部分，split(",") 会把它拆成
    // 多个无效模式（"src/**/*.{ts,tsx}" → "src/**/*.{ts" 与 "tsx}"），过滤条件失效、
    // 审查范围被无声扩大。逗号字符串形式同样表达不了这类模式，两条路径都明确拒绝。
    if (firstCommaInsideBraces(value) >= 0) {
      throw new TypeError(format(messages.commaInStringBraces, { name, item: value }));
    }
    return value.split(",");
  }
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") {
        throw new TypeError(format(messages.listItemsMustBeString, { name }));
      }
      // 数组元素自身含逗号 ⇒ 拒绝，而不是等 join(",") 之后再拆。两条路径对同一语义输入
      // 会产出无法区分的命令行 token：["a,b"] 与 ["a","b"] join 后都是 "a,b"。而 glob
      // 花括号（{ts,tsx}）恰好含逗号，模型用数组传一个模式会被当成两个独立模式——
      // 审查或过滤范围被静默改变且不报错。这里宁可拒绝：静默改范围比报错危险得多。
      if (item.includes(",")) {
        throw new TypeError(format(messages.commaInListItem, { name, item }));
      }
      items.push(item);
    }
    return items;
  }
  throw new TypeError(format(messages.mustBeStringOrList, { name }));
}

/** 原始项 → 取值（commaList 的第二段：只判内容，NUL 抛错、trim、丢空串，满 limit 即止）。 */
function takeTrimmedItems(
  items: string[],
  name: string,
  limit: number,
  messages: OcrReviewMessages,
): string[] {
  // limit 是本模块的内部常量，但这一层是**专门防绕过**的闸，参数被传成 NaN 时静默放开
  // 上限是最危险的形态（out.length >= NaN 恒为 false ⇒ 完全不设限）。非法值回落到
  // 一个保守默认，而不是让它悄悄失效。
  const cap = Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_LIST_LIMIT;
  const out: string[] = [];
  let dropped = 0;
  for (const item of items) {
    if (item.includes("\u0000")) {
      throw new Error(format(messages.noNulBytes, { name }));
    }
    const trimmed = item.trim();
    // 超出上限不静默丢：审查范围会因此小于模型给的清单，而"少审了几份"在回执上
    // 看不出任何线索。空串与非空串分别处理，条件写在一起以避免 continue（本包 lint 禁它）。
    const skipForCap = trimmed.length > 0 && out.length >= cap;
    if (skipForCap) {
      dropped += 1;
    } else if (trimmed.length > 0) {
      out.push(trimmed);
    }
  }
  if (dropped > 0) {
    throw new Error(
      format(messages.listOverLimit, { name, dropped: String(dropped), limit: String(cap) }),
    );
  }
  return out;
}

/** 入参 → 规范化条目数组（--exclude/--path 契约）。返回值是**条目数组**；把数组按逗号
 *  拼接成 flag 值由调用点负责（lib/cli.ts 的 `shq(excludes.join(","))`）。
 *  元素类型严格：`value.map(String)` 会把对象变成 `[object Object]` 静默混入
 *  模式串（过滤条件失效 = 审查范围被扩大），所以非字符串元素一律抛错。
 *  防注入由调用点的 shq() 负责。 */
export function commaList(
  value: unknown,
  name: string,
  limit: number,
  messages: OcrReviewMessages,
): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  return takeTrimmedItems(listSourceItems(value, name, messages), name, limit, messages);
}

/**
 * `--category` 的逗号集合解析。category 是 OCR 按逗号切分的普通字符串集合，不是 glob；
 * 因此不套用 `commaList` 对花括号和数组元素内嵌逗号的限制。这里只保留类型、条数和
 * 进程参数无法承载的 NUL 边界，不做取值枚举。
 */
export function categoryList(
  value: unknown,
  name: string,
  limit: number,
  messages: OcrReviewMessages,
): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  const items: string[] = [];
  if (typeof value === "string") {
    items.push(...value.split(","));
  } else if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item !== "string") {
        throw new TypeError(format(messages.listItemsMustBeString, { name }));
      }
      items.push(item);
    }
  } else {
    throw new TypeError(format(messages.mustBeStringOrList, { name }));
  }
  return takeTrimmedItems(items, name, limit, messages);
}

const REVIEW_OUTPUT_FORMATS = ["json", "text", "sarif"] as const;
export type ReviewOutputFormat = (typeof REVIEW_OUTPUT_FORMATS)[number];

/**
 * `--format` 白名单钳制（命令注入防线）。
 *
 * 为什么必须白名单：format 不在任何工具的 parameters schema 里（模型传不进、
 * 但 PTC/直连调用方能传），而宿主对工具入参零校验；构造出的命令串最终会被
 * `wrapWithHostReaper` 塞进 `bash -c '<inner>'`。历史上这里是裸拼接
 * （`parts.push("--format", args.format ?? "json")`），实测
 * `format: "json; touch /tmp/PWNED; echo"` 可在宿主进程内任意执行命令。
 * 转义不是修复——一个「本该只有三个取值的枚举」出现任意字符串就是攻击意图，
 * 一律回落到默认值，绝不进入命令串。
 */
export function resolveOutputFormat(value: unknown): ReviewOutputFormat {
  // 形参名不叫 format：那会与消息表的 format() 插值函数同名（no-shadow）。
  const matched = REVIEW_OUTPUT_FORMATS.find((candidate) => candidate === value);
  return matched ?? "json";
}
