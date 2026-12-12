import type { MessageEntry } from "../index.ts";
import type { dropzone as en } from "../en/dropzone.ts";

export const dropzone = {
  folder: "Отпустите папку, чтобы создать в ней задачу",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
