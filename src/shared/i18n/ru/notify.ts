import type { MessageEntry } from "../index.ts";
import type { notify as en } from "../en/notify.ts";

export const notify = {
  title: "{project} · {task}",
  "body.gate": "Требуется подтверждение: {title}",
  "body.done": "Завершено",
  "body.error": "Ошибка",
  "tray.name": "omp-studio",
  "tray.summary": "В работе: {running} · Ждут ответа: {waiting}",
  "tray.idle": "Активных задач нет",
  "tray.open": "Открыть omp-studio",
  "tray.quit": "Выход",
  "tray.task.running": "В работе · {title}",
  "tray.task.waiting": "Ожидает ответа · {title}",
  "tray.stillRunning.title": "omp-studio свёрнута в трей",
  "tray.stillRunning.body":
    "После закрытия окна задачи продолжают выполняться. Чтобы выйти, щёлкните правой кнопкой мыши по значку в трее и выберите «Выход».",
  "tray.stillRunning.titleMac": "omp-studio продолжает работать в строке меню",
  "tray.stillRunning.bodyMac":
    "После закрытия окна задачи продолжают выполняться. Чтобы выйти, нажмите ⌘Q или выберите «Выход» в меню значка приложения.",
  "tray.stillRunning.titleLinux": "omp-studio продолжает работать в фоновом режиме",
  "tray.stillRunning.bodyLinux":
    "После закрытия окна задачи продолжают выполняться. Чтобы выйти, нажмите Ctrl+Q или выберите «Выход» в меню значка в трее. Чтобы вернуть окно, снова откройте omp-studio.",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
