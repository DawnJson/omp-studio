import type { MessageEntry } from "../index.ts";
import type { code as en } from "../en/code.ts";

export const code = {
  copy: "Копировать код",
  source: "Показать исходный код",
  figure: "Схема, созданная агентом",
  figureFailed: "Не удалось отобразить схему. Ниже приведён её исходный код.",
  quote: "Вставить цитату в поле ввода",
  preview: "Открыть на боковой панели",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
