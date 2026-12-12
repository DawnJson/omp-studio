// 斜杠命令用过几次、最近一次什么时候（spec 4.14 SlashMenu）：菜单在「前缀匹配 / 包含匹配」两组里各自把常用的排前面。
// 整个应用一份，记在 localStorage（和 ModelPicker 的最近使用同一种存法）；按发出去的 `/名称` 记（小写），别名和正名各记各的，排序时合起来算。
import { createStore, useStoreValue } from "../../store/create-store.ts";
import { leadingSlashName } from "./slash-guard.ts";
import type { SlashUsage, SlashUse } from "./slash-match.ts";

const storageKey = "composer.slashUsage";
/** 记的命令最多这么多个，多了丢掉最久没用的。 */
const MAX_NAMES = 200;

function read(): SlashUsage {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const usage: Record<string, SlashUse> = {};
    for (const [name, value] of Object.entries(parsed)) {
      if (value === null || typeof value !== "object") continue;
      const { count, last } = value as Record<string, unknown>;
      if (typeof count === "number" && count > 0 && typeof last === "number") usage[name] = { count, last };
    }
    return usage;
  } catch {
    // 坏的 JSON：当没用过，不拦菜单。
    return {};
  }
}

const store = createStore<SlashUsage>(read());

export function useSlashUsage(): SlashUsage {
  return useStoreValue(store, (usage) => usage);
}

/** 发送前调用：开头是 `/名称` 就记一次。 */
export function recordSlashUse(text: string, now = Date.now()): void {
  const name = leadingSlashName(text)?.toLowerCase();
  if (name === undefined) return;
  const previous = store.get();
  const next: Record<string, SlashUse> = {
    ...previous,
    [name]: { count: (previous[name]?.count ?? 0) + 1, last: now },
  };
  const names = Object.keys(next);
  if (names.length > MAX_NAMES) {
    names.sort((a, b) => (next[a]?.last ?? 0) - (next[b]?.last ?? 0));
    for (const stale of names.slice(0, names.length - MAX_NAMES)) delete next[stale];
  }
  store.set(next);
  localStorage.setItem(storageKey, JSON.stringify(next));
}
