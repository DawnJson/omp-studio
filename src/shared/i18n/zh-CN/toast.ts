import type { MessageEntry } from "../index.ts";

export const toast = {
  needsYou: "{task} 等你处理",
  view: "查看",
  dismiss: "关闭通知",
  exported: "已导出 {name}",
  revealExport: "在文件夹中显示",
} satisfies Record<string, MessageEntry>;
