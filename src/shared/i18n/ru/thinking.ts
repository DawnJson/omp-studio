import type { MessageEntry } from "../index.ts";
import type { thinking as en } from "../en/thinking.ts";

export const thinking = {
  auto: "Auto",
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
