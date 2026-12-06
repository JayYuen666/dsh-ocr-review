import { definePackageConfig } from "@jayyuen66/dsh-plugin-shared/config/vitest.base";
import { locateRealOcr } from "./test/e2e/real-ocr.ts";

// 平台与外部能力门控只留在配置层：用例体内不再自报跳过，不满足前置时整批文件
// 不进入收集面（vitest 的 test.exclude），因此「没跑」与「跑了并跳过」不会再混同。
const POSIX_PLATFORM_SUITE = process.platform !== "win32";
const REAL_OCR_SUITE = locateRealOcr() !== undefined;
const excluded: string[] = [];
if (!POSIX_PLATFORM_SUITE) {
  // 0600 权限位与符号链接写穿在 Windows 上不成立。
  excluded.push("test/platform/posix/**");
}
if (!REAL_OCR_SUITE) {
  // PATH 上没有可直接 spawn 的真 ocr 二进制时，这一层无从对照。
  excluded.push("test/e2e/real-cli.e2e.test.ts");
}

// 公共配置（test.include / environment / testTimeout / provider / exclude / reporter /
// reportsDirectory / 覆盖率目标集与运行标记）在 shared/config/vitest.base.ts 唯一来源；这里只留本包差异。
//
// coverageInclude 只是额外强调项：shared 的 definePackageConfig 会把**仓内全部非测试 TS**
// 追加进分母（`**/*.{ts,tsx,mts,cts}` 减去目录/配置/生成物/测试/声明），所以这里不再决定
// 分母上限。src/client-entry.ts 也在目标集里，必须由 DOM 渲染测试真正跑到；scripts/*.mjs
// 不在 TS 目标集内（子进程契约仍由进程级用例守）。
export default definePackageConfig({
  coverageInclude: ["host.ts", "lib/**/*.ts"],
  test: excluded.length === 0 ? {} : { exclude: excluded },
});
