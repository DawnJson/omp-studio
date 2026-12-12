import type { MessageEntry } from "../index.ts";
import type { toast as en } from "../en/toast.ts";

export const toast = {
  needsYou: "Задача «{task}» ждёт подтверждения",
  view: "Открыть",
  dismiss: "Закрыть уведомление",
  exported: "Экспортировано: {name}",
  revealExport: "Показать в папке",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
