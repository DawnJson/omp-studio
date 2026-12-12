import type { MessageEntry } from "../index.ts";
import type { tsp as en } from "../en/tsp.ts";

export const tsp = {
  layoutRegion: "Чат",
  copyMarkdown: "Копировать в формате Markdown",
  copyPlainText: "Копировать без форматирования",
  nodeMenu: "Действия",
  forkHere: "Создать ответвление задачи перед этим сообщением",
  forkAfterAnswer: "Создать ответвление задачи после этого ответа",
  editMessage: "Вернуть сообщение в поле ввода для правки",
  docComment: "Комментарий",
  docEditNote: "Изменить комментарий",
  docDeleteNote: "Удалить комментарий",
  docSource: "Исходный текст Markdown",
  find: "Поиск в чате",
  findPrev: "Назад",
  findNext: "Вперёд",
  findClose: "Закрыть поиск",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
