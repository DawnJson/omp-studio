import type { MessageEntry } from "../index.ts";
import type { history as en } from "../en/history.ts";

export const history = {
  untitled: "Сессия без названия",
  resumeFailed: "Не удалось возобновить эту сессию: {message}",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
