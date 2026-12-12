import type { MessageEntry } from "../index.ts";
import type { empty as en } from "../en/empty.ts";

export const empty = {
  defaultFolder: "Папка по умолчанию",
  fromTerminal: "Из терминала",
  loadFailed: "Не удалось загрузить проекты: {message}",
  whatsNew: "Что нового",
  whatsNewUpdated: {
    one: "v{version} · {count} изменение",
    few: "v{version} · {count} изменения",
    many: "v{version} · {count} изменений",
    other: "v{version} · Изменений: {count}",
  },
  whatsNewUpdatedMany: {
    one: "v{version} · {count} изменение · Версий: {releases}",
    few: "v{version} · {count} изменения · Версий: {releases}",
    many: "v{version} · {count} изменений · Версий: {releases}",
    other: "v{version} · Изменений: {count} · Версий: {releases}",
  },
  whatsNewAdded: "Добавлено: {n}",
  whatsNewChanged: "Изменено: {n}",
  whatsNewFixed: "Исправлено: {n}",
  title: "Начать задачу",
  usageTitle: "Расход за неделю",
  usageToday: "Сегодня {value}",
  usageNoDatabase: "Пока нет данных о расходе",
  usageChart: "Расход токенов по дням за последние {weeks} нед. За эту неделю — {week}, сегодня — {today}.",
  usageLoading: "Загрузка данных о расходе",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
