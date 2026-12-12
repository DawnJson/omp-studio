import type { MessageEntry } from "../index.ts";
import type { conversation as en } from "../en/conversation.ts";

export const conversation = {
  todoTitle: "Ход работы",
  "todo.pending": "Не начато",
  "todo.in_progress": "В работе",
  "todo.completed": "Выполнено",
  "todo.abandoned": "Отменено",
  resizeColumn: "Ширина области чата",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
