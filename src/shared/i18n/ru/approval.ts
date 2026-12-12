import type { MessageEntry } from "../index.ts";
import type { approval as en } from "../en/approval.ts";

export const approval = {
  title: "Режим подтверждений",
  alwaysAsk: "Спрашивать",
  alwaysAskCached: "Спрашивать и запоминать",
  write: "Разрешать правки",
  yolo: "Без подтверждений",
  "desc.alwaysAsk": "omp автоматически разрешает чтение. Правки и запуск команд требуют подтверждения.",
  "desc.alwaysAskCached":
    "omp спрашивает разрешение на чтение файлов, правки и запуск команд. Выбор для файла или папки можно запомнить.",
  "desc.write": "omp разрешает чтение и правки в рабочей области. Запуск команд требует подтверждения.",
  "desc.yolo":
    "omp и субагенты выполняют действия без запроса. Для отдельных инструментов могут действовать дополнительные правила.",
  sourceProject: "настройки проекта",
  sourceGlobal: "общие настройки",
  projectLocked: "Задано в настройках проекта (.omp/config.yml)",
  forget: "Сбросить запомненные разрешения",
  "desc.forget": "Действует для всех сессий",
  forgetUnavailable: "Доступно после первого сообщения",
  yoloConfirmTitle: "Разрешить действия без подтверждения?",
  yoloConfirmBody: "omp и субагенты смогут запускать команды без вашего подтверждения.",
  yoloConfirmYes: "Разрешить",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
