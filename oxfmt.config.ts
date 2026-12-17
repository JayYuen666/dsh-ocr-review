import { definePackageOxfmtConfig } from "@jayyuen66/dsh-plugin-shared/config/oxfmt";

// 默认忽略 Markdown 与 jsonc。host.js / client.js 是根目录下的 rolldown 产物；
// 前导斜杠把它们限定在根层，子目录里的同名文件仍参与格式检查。
export default definePackageOxfmtConfig({
  ignorePatterns: ["**/*.md", "**/*.jsonc", "/host.js", "/client.js"],
});
