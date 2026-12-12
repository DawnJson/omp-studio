import type { MessageEntry } from "../index.ts";
import type { palette as en } from "../en/palette.ts";

export const palette = {
  label: "Палитра команд",
  placeholder: "Поиск задач и команд…",
  recent: "Недавние задачи",
  tasks: "Задачи",
  sessions: "Сессии",
  commands: "Команды",
  slash: "Команды со знаком /",
  noResults: "Совпадений нет",
  askNew: "Задать вопрос в новой задаче",
  outline: "Структура чата",
  find: "Поиск в чате",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
