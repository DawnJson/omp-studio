import type { MessageEntry } from "../index.ts";
import type { palette as zhCN } from "../zh-CN/palette.ts";

export const palette = {
  label: "Command palette",
  placeholder: "Search tasks or commands…",
  recent: "Recent tasks",
  tasks: "Tasks",
  sessions: "Sessions",
  commands: "Commands",
  slash: "Slash commands",
  noResults: "No matches",
  askNew: "Ask in a new task",
  outline: "Conversation outline",
  find: "Find in conversation",
} satisfies Record<keyof typeof zhCN, MessageEntry>;
