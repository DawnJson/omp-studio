import type { MessageEntry } from "../index.ts";
import type { msg as en } from "../en/msg.ts";

export const msg = {
  sendFailed: "Не отправлено",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
