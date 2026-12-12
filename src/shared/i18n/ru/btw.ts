import type { MessageEntry } from "../index.ts";
import type { btw as en } from "../en/btw.ts";

export const btw = {
  title: "Отдельный вопрос",
  slashDesc: "Задать отдельный вопрос. Ответ не попадёт в основной чат.",
  placeholder: "Введите вопрос…",
  placeholderFollowUp: "Задайте уточняющий вопрос…",
  send: "Спросить",
  cancel: "Отменить вопрос",
  close: "Закрыть окно вопроса",
  newTopic: "Новая тема",
  copyAnswer: "Копировать ответ",
  topics: "Темы отдельных вопросов",
  "status.running": "Агент отвечает…",
  "status.cancelled": "Отменено",
  "status.error": "Ошибка",
  "status.interrupted": "Прервано",
  askFailed: "Не удалось задать вопрос",
  cancelFailed: "Не удалось отменить вопрос",
  cancelNothing: "Нет активного вопроса для отмены",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
