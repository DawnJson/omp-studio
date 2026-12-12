import type { MessageEntry } from "../index.ts";
import type { goal as en } from "../en/goal.ts";

export const goal = {
  title: "Цель",
  slashDesc: "Задать цель. OMP продолжит работу до её достижения.",
  pause: "Приостановить",
  resume: "Продолжить",
  completed: "Цель достигнута",
  drop: "Отказаться от цели",
  cmdPause: "Приостановить работу над целью",
  cmdResume: "Возобновить работу над целью",
  cmdDrop: "Отказаться от цели",
  "status.active": "В работе",
  "status.paused": "Приостановлено",
  "status.budget-limited": "Бюджет исчерпан",
  usageTitle: "Использовано токенов: {used}",
  usageBudgetTitle: "Использовано токенов: {used} из {budget}",
  current: "Текущая цель ({status}): {objective}",
  none: "Цель пока не задана. Введите /goal и опишите цель.",
  pauseFailed: "Не удалось приостановить работу над целью",
  resumeFailed: "Не удалось возобновить работу над целью",
  dropFailed: "Не удалось отказаться от цели",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
