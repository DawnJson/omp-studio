import type { MessageEntry } from "../index.ts";
import type { terminal as en } from "../en/terminal.ts";

export const terminal = {
  title: "Терминал",
  toggle: "Показать или скрыть терминал",
  restart: "Перезапустить терминал",
  hide: "Скрыть терминал",
  resize: "Изменить высоту терминала",
  exited: "[Процесс завершился с кодом {code}] Нажмите любую клавишу для перезапуска",
  restartHint: "Нажмите любую клавишу для повтора",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
