import type { MessageEntry } from "../index.ts";
import type { shell as en } from "../en/shell.ts";

export const shell = {
  appName: "omp-studio",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
