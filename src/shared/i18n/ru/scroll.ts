import type { MessageEntry } from "../index.ts";
import type { scroll as en } from "../en/scroll.ts";

export const scroll = {
  latest: "К последнему сообщению",
  line: "Навигация по чату",
  lineItem: "Сообщение {n}: {text}",
  outline: "Структура чата",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
