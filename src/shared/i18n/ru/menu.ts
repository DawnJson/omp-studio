import type { MessageEntry } from "../index.ts";
import type { menu as en } from "../en/menu.ts";

export const menu = {
  newTask: "Новая задача",
  toggleSidebar: "Показать или скрыть боковую панель",
  edit: "Правка",
  undo: "Отменить",
  cut: "Вырезать",
  copy: "Копировать",
  paste: "Вставить",
  selectAll: "Выбрать всё",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
