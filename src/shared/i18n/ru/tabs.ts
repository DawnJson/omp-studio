import type { MessageEntry } from "../index.ts";
import type { tabs as en } from "../en/tabs.ts";

export const tabs = {
  label: "Вкладки задач",
  close: "Закрыть вкладку",
  closeRunningTitle: "Закрыть вкладку?",
  closeRunningBody: "Задача «{title}» ещё выполняется. Если закрыть вкладку, задача остановится.",
  closeManyRunningBody: "Активных задач в этих вкладках: {count}. Закрытие вкладок остановит их.",
  closeRunningConfirm: "Остановить и закрыть",
  menu: "Меню вкладки",
  rename: "Переименовать",
  color: "Цвет",
  colorNone: "Без цвета",
  colorN: "Цвет {n}",
  closeOthers: "Закрыть другие вкладки",
  closeRight: "Закрыть вкладки справа",
  closeAll: "Закрыть все вкладки",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
