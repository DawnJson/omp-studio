import type { MessageEntry } from "../index.ts";
import type { common as en } from "../en/common.ts";

export const common = {
  cancel: "Отмена",
  close: "Закрыть",
  copy: "Копировать",
  copied: "Скопировано",
  retry: "Повторить",
  expand: "Развернуть",
  noMatches: "Совпадений нет",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
