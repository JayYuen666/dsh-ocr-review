import { OCR_LOGO_DATA_URI } from "./ocr-icon.ts";

export const CARD_CSS = [
  ".ocr-card-name{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:600;line-height:1.4}",
  // 管理区的大号 JSON 输入框：shared 的 textarea 高度不够放整段 servers 配置。
  ".ocr-adminTextarea{min-height:160px}",
  // 一级分区里没有插件页那层卡片外壳，自己给一点上下留白。
  ".ocr-page{padding:4px 0 8px}",
  // 导航图标：官方标记（绿底 + 黑眼睛）的 SVG 原样内联。图形自带对比度，两种主题都成立。
  `.ocr-icon{display:inline-block;background-image:url(${OCR_LOGO_DATA_URI});background-size:100% 100%;background-repeat:no-repeat}`,
].join("\n");
