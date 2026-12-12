import type { MessageEntry } from "../index.ts";
import type { status as en } from "../en/status.ts";

export const status = {
  running: "В работе",
  waiting: "Ожидает ответа",
  error: "Ошибка",
  unread: "Новый результат",
  interrupted: "Прервано",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
