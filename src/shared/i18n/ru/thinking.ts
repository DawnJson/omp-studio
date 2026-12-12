import type { MessageEntry } from "../index.ts";
import type { thinking as en } from "../en/thinking.ts";

export const thinking = {
  auto: "Авто",
  off: "Выкл.",
  minimal: "Минимальный",
  low: "Низкий",
  medium: "Средний",
  high: "Высокий",
  xhigh: "Очень высокий",
  max: "Максимальный",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
