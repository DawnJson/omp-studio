import type { MessageEntry } from "../index.ts";
import type { project as en } from "../en/project.ts";

export const project = {
  reveal: "Показать в Проводнике",
  remove: "Убрать из списка",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
