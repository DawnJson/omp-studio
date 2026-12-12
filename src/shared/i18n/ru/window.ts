import type { MessageEntry } from "../index.ts";
import type { window as en } from "../en/window.ts";

export const window = {
  about: "О программе и обратная связь",
  aboutOmp: "omp {version}",
  aboutOmpMissing: "omp не найден",
  aboutCopyInfo: "Скопировать сведения о версиях",
  aboutReportIssue: "Сообщить о проблеме",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
