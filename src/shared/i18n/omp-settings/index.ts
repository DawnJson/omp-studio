// omp 设置项的人话标签和说明：设置页"高级"里的那几百项（常用项另在 ompcfg 命名空间，studio 自己写）。
// 每种语言一张可选的表，键是 omp 的设置键：[标签, 说明?, 说明译自的 omp 原文的指纹?]。
// 说明只在 omp 现在的原文和翻译时的指纹一致时才用；omp 改了说明就退回显示 omp 的原文，免得译文讲的还是旧行为（#36）。
// 缺语言或缺键：标签退回英文表，再退回 key（界面显示 key）；说明退回 omp 原文。和当前 omp 核对：npm run omp:settings-texts。
import type { Locale } from "../../ipc.ts";
import { en } from "./en.ts";
import { ru } from "./ru.ts";
import { zhCN } from "./zh-CN.ts";

export type SettingText = readonly [label: string, description?: string, source?: string];
export type SettingTexts = Readonly<Record<string, SettingText>>;

export const settingTables: Readonly<Partial<Record<Locale, SettingTexts>>> = { "zh-CN": zhCN, en, ru };

/** omp 原文的指纹：FNV-1a 32 位（按 UTF-16 码元），8 位十六进制。 */
export function descriptionFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** 标签（表里没有为 null）和说明（译文和 omp 原文对得上才有，否则 null = 用 omp 原文）。 */
export function settingText(
  locale: Locale,
  key: string,
  ompDescription: string,
): { label: string | null; description: string | null } {
  const own = settingTables[locale]?.[key];
  const label = own?.[0] ?? settingTables.en?.[key]?.[0] ?? null;
  const description = own?.[1] !== undefined && own[2] === descriptionFingerprint(ompDescription) ? own[1] : null;
  return { label, description };
}

/** 搜索用：各种语言表里这一项的全部文字。 */
export function settingSearchTexts(key: string): string[] {
  return Object.values(settingTables).flatMap((table) => {
    const text = table?.[key];
    return text === undefined ? [] : [text[0], ...(text[1] === undefined ? [] : [text[1]])];
  });
}
