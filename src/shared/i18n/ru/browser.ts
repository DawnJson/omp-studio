import type { MessageEntry } from "../index.ts";
import type { browser as en } from "../en/browser.ts";

export const browser = {
  panelLabel: "Браузер",
  toggle: "Браузер",
  close: "Закрыть браузер",
  resize: "Изменить ширину панели",
  back: "Назад",
  forward: "Вперёд",
  reload: "Обновить страницу",
  stop: "Остановить загрузку",
  address: "Адрес",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
