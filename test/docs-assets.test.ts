// 详情页与本地静态图的契约门禁：深色海报版。
// 每项检查都配一条变异负例，确认检查本身真的能拒绝对应错误。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const pkgDir = path.join(import.meta.dirname, "..");
const DETAILS = [
  {
    file: "docs/DETAIL.md",
    locale: "locale/en.json",
    images: [
      "images/capability-map.svg",
      "images/review-flow.svg",
      "images/sessions-rules.svg",
      "images/providers-jobs.svg",
      "images/settings-card.svg",
      "images/deployment-boundary.svg",
    ],
  },
  {
    file: "docs/DETAIL.zh.md",
    locale: "locale/zh.json",
    images: [
      "images/capability-map.zh.svg",
      "images/review-flow.zh.svg",
      "images/sessions-rules.zh.svg",
      "images/providers-jobs.zh.svg",
      "images/settings-card.zh.svg",
      "images/deployment-boundary.zh.svg",
    ],
  },
] as const;
const SVG_FILES = [
  "docs/images/capability-map.svg",
  "docs/images/capability-map.zh.svg",
  "docs/images/review-flow.svg",
  "docs/images/review-flow.zh.svg",
  "docs/images/sessions-rules.svg",
  "docs/images/sessions-rules.zh.svg",
  "docs/images/providers-jobs.svg",
  "docs/images/providers-jobs.zh.svg",
  "docs/images/settings-card.svg",
  "docs/images/settings-card.zh.svg",
  "docs/images/deployment-boundary.svg",
  "docs/images/deployment-boundary.zh.svg",
] as const;
const MUTATION_TARGET = "docs/images/capability-map.svg";
const EXTERNAL_REFERENCE = "external reference";
const EVENT_ATTRIBUTES = "event attributes";

function imageTargets(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/!\[[^\]]*\]\((?<target>[^)\s]+)/gu)) {
    targets.push(match.groups?.["target"] ?? "");
  }
  return targets;
}

function idRefs(svg: string): string[] {
  const refs: string[] = [];
  for (const match of svg.matchAll(
    /(?:href|src)\s*=\s*["']#(?<href>[^"']+)["']|url\(#(?<url>[^)]+)\)/gu,
  )) {
    const ref = match.groups?.["href"] ?? match.groups?.["url"];
    if (ref !== undefined && ref !== "") {
      refs.push(ref);
    }
  }
  // aria-labelledby / aria-describedby 也是内部 id 引用；只检查 href 会放过
  // 「标签指向一个不存在的 title」这种屏幕阅读器读不到的海报。
  for (const match of svg.matchAll(
    /aria-(?:labelledby|describedby)\s*=\s*["'](?<ids>[^"']+)["']/gu,
  )) {
    for (const id of (match.groups?.["ids"] ?? "").split(/\s+/u)) {
      if (id !== "") {
        refs.push(id);
      }
    }
  }
  return refs;
}

function definedIds(source: string): Set<string> {
  const ids = new Set<string>();
  for (const match of source.matchAll(/\bid\s*=\s*["'](?<id>[^"']+)["']/gu)) {
    const id = match.groups?.["id"];
    if (id !== undefined) {
      ids.add(id);
    }
  }
  return ids;
}

const SIZE_MISMATCH = "size must be at least 1180 wide with a matching viewBox";
const SIZE_TOO_SHORT = "size must be at least 720 tall";

function svgSizeProblems(source: string): string[] {
  // 宽度至少 1180（新版中文评审流程海报用 1344），高度随内容增长（设置卡 852 / 中文
  // 888 / 中文评审流程 816，其余 720）。硬钉 720 会把设置卡按 720 裁掉底部控件；
  // 只要求 width >= 1180、viewBox 与实际 width/height 同源且 height 不小于 720。
  // 按属性名取值而不是按固定顺序匹配，并同时接受单/双引号属性；换属性顺序或引号
  // 风格不应让这条门禁误报。
  const svgTag = /<svg\b[^>]*>/u.exec(source)?.[0] ?? "";
  const width = /\bwidth\s*=\s*(?<quote>["'])(?<width>\d+)\k<quote>/u.exec(svgTag)?.groups?.[
    "width"
  ];
  const height = /\bheight\s*=\s*(?<quote>["'])(?<height>\d+)\k<quote>/u.exec(svgTag)?.groups?.[
    "height"
  ];
  const box = /\bviewBox\s*=\s*(?<quote>["'])0 0 (?<width>\d+) (?<height>\d+)\k<quote>/u.exec(
    svgTag,
  )?.groups;
  if (box === undefined || width === undefined || height === undefined) {
    return [SIZE_MISMATCH];
  }
  if (
    Number(width) < 1180 ||
    box["width"] !== width ||
    box["height"] === undefined ||
    height !== box["height"]
  ) {
    return [SIZE_MISMATCH];
  }
  if (Number(height) < 720) {
    return [SIZE_TOO_SHORT];
  }
  return [];
}

function svgShellProblems(source: string): string[] {
  const problems: string[] = [];
  if (!/^<svg\b/mu.test(source)) {
    problems.push("not an svg");
  }
  problems.push(...svgSizeProblems(source));
  if (!/\brole\s*=\s*["']img["']/u.test(source)) {
    problems.push("missing role");
  }
  if (!/\baria-labelledby\s*=\s*["'][^"']+["']/u.test(source)) {
    problems.push("missing aria-labelledby");
  }
  if (!/<title[^>]*>[^<]+<\/title>/u.test(source)) {
    problems.push("empty title");
  }
  if (!/<desc[^>]*>[^<]+<\/desc>/u.test(source)) {
    problems.push("empty desc");
  }
  // 不是每张海报都需要 <symbol>（两张 deployment-boundary 直接画路径）；真正要守的
  // 是「有引用就必须解析得到」，这一条由 idRefs / definedIds 在两处统一检查。
  for (const bad of ["<script", "<foreignObject", "animate", "@import"]) {
    if (source.toLowerCase().includes(bad.toLowerCase())) {
      problems.push(`forbidden ${bad}`);
    }
  }
  return problems;
}

function svgSourceProblems(source: string): string[] {
  const problems = svgShellProblems(source);
  if (/\son[a-z]+\s*=/u.test(source)) {
    problems.push(EVENT_ATTRIBUTES);
  }
  const defined = definedIds(source);
  for (const ref of idRefs(source)) {
    if (!defined.has(ref)) {
      problems.push(`unresolved #${ref}`);
    }
  }
  if (/(?:href|src)\s*=\s*["'](?:https?:)?\/\//u.test(source)) {
    problems.push(EXTERNAL_REFERENCE);
  }
  return problems;
}

async function svgProblems(rel: string): Promise<string[]> {
  const source = await readFile(path.join(pkgDir, rel), "utf8");
  return svgSourceProblems(source);
}

async function detailProblems(entry: (typeof DETAILS)[number]): Promise<string[]> {
  const text = await readFile(path.join(pkgDir, entry.file), "utf8");
  const refs = imageTargets(text);
  const problems: string[] = [];
  if (refs.length !== entry.images.length) {
    problems.push(`detail must contain exactly ${String(entry.images.length)} images`);
    return problems;
  }
  for (const [index, image] of entry.images.entries()) {
    if (refs[index] !== image) {
      problems.push(`image ${String(index + 1)} target must be ${image}`);
    }
    const alt = [...text.matchAll(/!\[(?<alt>[^\]]*)\]\([^)]*\)/gu)][index]?.groups?.["alt"] ?? "";
    if (alt.trim().length < 20) {
      problems.push(`image ${String(index + 1)} alt too short`);
    }
  }
  return problems;
}

const SAFE_SVG = `<svg width="1180" height="720" viewBox="0 0 1180 720" role="img" aria-labelledby="title desc"><title id="title">safe</title><desc id="desc">safe diagram</desc><defs><linearGradient id="paint"></linearGradient><symbol id="icon"></symbol></defs><style>.a { fill: url(#paint); }</style><rect fill="url(#paint)"/><use href="#icon"/></svg>`;

describe("detail pages reference the local images", () => {
  it("each detail lists exactly its expected images with informative alt text", async () => {
    const results = await Promise.all(DETAILS.map((entry) => detailProblems(entry)));
    for (const result of results) {
      expect(result).toStrictEqual([]);
    }
  });

  it("locale meta.detail points at the pinned detail doc", async () => {
    const locales = await Promise.all(
      DETAILS.map(async (entry) => ({
        entry,
        value: JSON.parse(await readFile(path.join(pkgDir, entry.locale), "utf8")) as {
          meta?: { detail?: string };
        },
      })),
    );
    for (const { entry, value } of locales) {
      expect(value.meta?.detail).toBe(entry.file);
    }
  });
});

describe("svg poster contract", () => {
  it.each(SVG_FILES)("clean poster: %s", async (file) => {
    await expect(svgProblems(file)).resolves.toStrictEqual([]);
  });

  const mutations = [
    {
      name: "external image reference is rejected",
      change: (source: string) =>
        source.replace('href="#icon"', 'href="https://example.com/icon.svg"'),
      expected: EXTERNAL_REFERENCE,
    },
    {
      name: "unresolved internal symbol is rejected",
      change: (source: string) => source.replace('href="#icon"', 'href="#missing-symbol"'),
      expected: "unresolved #missing-symbol",
    },
    {
      name: "scripts are rejected",
      change: (source: string) => source.replace("</svg>", "<script>void 0;</script></svg>"),
      expected: "forbidden <script",
    },
    {
      name: "event handler attributes are rejected",
      change: (source: string) => source.replace("<rect ", '<rect onclick="void 0" '),
      expected: EVENT_ATTRIBUTES,
    },
    {
      name: "foreignObject is rejected",
      change: (source: string) => source.replace("</svg>", "<foreignObject></foreignObject></svg>"),
      expected: "forbidden <foreignObject",
    },
    {
      name: "wrong width is rejected",
      change: (source: string) => source.replace('width="1180"', 'width="1000"'),
      expected: SIZE_MISMATCH,
    },
    {
      name: "posters shorter than 720 are rejected",
      change: (source: string) =>
        source.replace('height="720"', 'height="600"').replace("0 0 1180 720", "0 0 1180 600"),
      expected: SIZE_TOO_SHORT,
    },
    {
      name: "aria label pointing at a missing id is rejected",
      change: (source: string) =>
        source.replace('aria-labelledby="title desc"', 'aria-labelledby="title missing"'),
      expected: "unresolved #missing",
    },
  ];

  it("every check rejects its own mutation", () => {
    for (const mutation of mutations) {
      const mutated = mutation.change(SAFE_SVG);

      expect(mutated).not.toBe(SAFE_SVG);

      const problems = svgShellProblems(mutated);
      if (/(?:href|src)\s*=\s*["'](?:https?:)?\/\//u.test(mutated)) {
        problems.push(EXTERNAL_REFERENCE);
      }
      if (/<script/iu.test(mutated)) {
        problems.push("forbidden <script");
      }
      if (/<foreignObject/iu.test(mutated)) {
        problems.push("forbidden <foreignObject");
      }
      if (/\son[a-z]+\s*=/u.test(mutated)) {
        problems.push(EVENT_ATTRIBUTES);
      }
      const defined = definedIds(mutated);
      for (const ref of idRefs(mutated)) {
        if (!defined.has(ref)) {
          problems.push(`unresolved #${ref}`);
        }
      }

      expect(problems).toContain(mutation.expected);
    }
  });

  it("single-quoted attributes and wider posters are accepted", () => {
    const wider = SAFE_SVG.replaceAll('"', "'")
      .replace("width='1180'", "width='1344'")
      .replace("height='720'", "height='816'")
      .replace("viewBox='0 0 1180 720'", "viewBox='0 0 1344 816'");

    expect(svgSourceProblems(wider)).toStrictEqual([]);
  });

  it("poster size and accessibility shell are structural", async () => {
    const source = await readFile(path.join(pkgDir, MUTATION_TARGET), "utf8");

    expect(source).toContain('viewBox="0 0 1180 720"');
    expect(source).toContain('role="img"');
  });
});
