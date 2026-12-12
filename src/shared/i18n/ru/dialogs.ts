import type { MessageEntry } from "../index.ts";
import type { dialogs as en } from "../en/dialogs.ts";

export const dialogs = {
  toastRegion: "Уведомления",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
