import type { MessageEntry } from "../index.ts";
import type { time as en } from "../en/time.ts";

export const time = {
  now: "Только что",
  minutes: "{n} мин",
  hours: "{n} ч",
  yesterday: "Вчера",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
