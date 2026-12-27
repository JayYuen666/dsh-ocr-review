// test/dist-size.test.ts —— 产物体积闸门。
//
// 为什么要有：`npm run check` 的顺序是 build 在 test 之前，所以这道门读到的是**当轮刚产出**
// 的产物，不是上一次遗留的。它挡两类不会让任何行为用例变红的回退：构建切面里塞进大查表/字面量，
// 以及外部化清单漏掉一枚包导致整包被内联（`test/build-host.test.ts` 那几条断言判的是说明符
// 字符串还在、模块标记不在，翻倍本身不触发它们）。
//
// 预算按构建产物的体积余量设定；正常的规则、文案或依赖演进不应立刻触发调整，显著膨胀则会顶穿预算。
// 预算不是验收线：确属正常演进时，更新对应常量并写明调整依据，不要为了过门压缩产物正文。
//
// minify 的分工：host.js 不压缩——`test/build-host.test.ts` 靠说明符与标识符文本钉外部化，
// 压缩会废掉那几条门禁；client.js 自 0.1.20 起压缩（build-client.mjs 的 `minify`），包名同源
// 判据随之改读源码声明，本门对它只看体积。
import { describe, it } from "vitest";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";

const pkgDir = path.resolve(import.meta.dirname, "..");

/** 产物文件名与预算的对照。 */
const BUDGETS: readonly (readonly [string, number])[] = [
  ["host.js", 425_000],
  // shared card-ui 不计入本产物；客户端预算只覆盖本包构建出的 client.js。
  ["client.js", 58_000],
];

describe("产物体积", () => {
  // 用 it.each 而不是手写循环：两条预算断言形状完全相同，手写循环多一层缩进，且新增一条
  // 预算时容易忘了把它塞进某个数组的某个分支里。
  it.each(BUDGETS)("%s 不超过 %s 字节预算", (file, budget) => {
    let bytes: number;
    try {
      bytes = readFileSync(path.join(pkgDir, file)).byteLength;
    } catch (error) {
      assert.fail(
        `${file} 不在盘上：${String(error)}。这道门的正确用法是先跑 node build-host.mjs /` +
          " node build-client.mjs（`npm run check` 里 build 就排在 test 之前）。",
      );
    }
    assert.ok(
      bytes <= budget,
      `${file} 实测 ${bytes} B，预算 ${budget} B，超支 ${bytes - budget} B：多半是某个切面塞进了大查表或字面量，` +
        "或者外部化清单漏了一枚包导致整包被内联。确属正常演进就改 test/dist-size.test.ts 里" +
        "对应的预算常量，并写明理由。",
    );
  });
});
