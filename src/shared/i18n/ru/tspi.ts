import type { MessageEntry } from "../index.ts";
import type { tspi as en } from "../en/tspi.ts";

export const tspi = {
  nothingToPreview: "Нет данных для просмотра",
  searchPlaceholder: "Поиск: {noun}…",
  noYet: "{noun} · Пока пусто",
  noMatch: "{noun} · Совпадений нет",
  clearSearch: "Очистить поиск",
  retry: "Повторить",
  keep: "Оставить",
  delete: "Удалить",
  close: "Закрыть",
  countOf: "{shown} из {total}",
  searchSettings: "Поиск по настройкам",
  nothingToSet: "Здесь нет доступных настроек",
  noSettingsMatch: "По запросу «{query}» настроек не найдено",
  reset: "Сбросить",
  changedFromDefault: "Отличается от значения по умолчанию",
  changedFromDefaultTo: "По умолчанию: {value}",
  changedCount: "Настроек с нестандартными значениями: {count}",
  notSet: "Не задано",
  decrease: "Уменьшить",
  increase: "Увеличить",
  dismiss: "Закрыть уведомление",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
