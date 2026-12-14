// omp 设置项的展示辅助：人话标签、搜索、分门别类、值的显示。
// 常用项的标签和说明在 i18n 的 ompcfg 命名空间（`<键>.label` / `<键>.desc`）；其余项的在 i18n/omp-settings 的表里，
// 说明和 omp 原文对不上时显示 omp 原文；表里也没有的显示 key。
import { dictionaries, lookup } from "../../../../shared/i18n/index.ts";
import { settingSearchTexts, settingText } from "../../../../shared/i18n/omp-settings/index.ts";
import { locales, type Locale, type OmpConfigItem } from "../../../../shared/ipc.ts";
import { placeConfigItems, placeOf, type ConfigCategory } from "../../../../shared/ui/config-sections.ts";

function entry(locale: Locale, name: string): string | undefined {
  const value = lookup(locale, "ompcfg", name)?.entry;
  return typeof value === "string" ? value : undefined;
}

interface ConfigText {
  /** 人话标签；两处都没有为 null（界面显示 key）。 */
  label: string | null;
  /** 描述：翻译的说明，或 omp 原文。 */
  description: string;
}

export function configText(locale: Locale, item: OmpConfigItem): ConfigText {
  const label = entry(locale, `${item.key}.label`);
  if (label !== undefined) return { label, description: entry(locale, `${item.key}.desc`) ?? item.description };
  const text = settingText(locale, item.key, item.description);
  return { label: text.label, description: text.description ?? item.description };
}

/** 常用项的顺序就是 zh-CN 字典里的顺序（按模型角色、审批/工具、压缩、记忆、子代理、retry 排）。 */
const commonOrder: ReadonlyMap<string, number> = new Map(
  Object.keys(dictionaries["zh-CN"]["ompcfg"] ?? {})
    .filter((name) => name.endsWith(".label"))
    .map((name, index) => [name.slice(0, -".label".length), index]),
);

/** 大类的名字（`cat.<大类>`）。 */
export function categoryTitle(locale: Locale, category: ConfigCategory): string {
  return entry(locale, `cat.${category}`) ?? category;
}

/** 小节的名字（`sec.<大类>.<小节>`）；"" 是"其他"，由调用方显示 settings.cfg.other。 */
export function sectionTitle(locale: Locale, category: ConfigCategory, section: string): string {
  return entry(locale, `sec.${category}.${section}`) ?? section;
}

/**
 * 按 key、omp 原描述、各种语言的标签和说明搜索（不区分大小写）；多个词要全部命中。
 * 标签不带所在页面、小节的前缀（"最大并发数"，不是"Subagent 最大并发数"），所以把大类和小节的名字也算进去，搜"subagent"仍找得到。
 */
export function matchesQuery(item: OmpConfigItem, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const place = placeOf(item.key);
  const haystack = [
    item.key,
    item.description,
    ...locales.flatMap((locale) => [entry(locale, `${item.key}.label`), entry(locale, `${item.key}.desc`)]),
    ...settingSearchTexts(item.key),
    ...(place === null
      ? []
      : locales.flatMap((locale) => [
          categoryTitle(locale, place.category),
          place.section === "" ? undefined : sectionTitle(locale, place.category, place.section),
        ])),
  ]
    .filter((part): part is string => !!part)
    .join("\n")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** 常用项：有人话标签的键（各节页面上只放这些），按字典顺序。 */
function isCommon(key: string): boolean {
  return commonOrder.has(key);
}

export function commonItems(items: readonly OmpConfigItem[]): OmpConfigItem[] {
  return items
    .filter((item) => isCommon(item.key))
    .sort((a, b) => (commonOrder.get(a.key) ?? 0) - (commonOrder.get(b.key) ?? 0));
}

/**
 * 各节页面上常用项的小块（spec §4.19）：一个小标题（`settings.block.<id>`）+ 一组格子。按 key 前缀归块，最长的前缀算数；
 * 块按这里的顺序排，块里按常用项的顺序（两列逐行填，所以字典里成对的项挨着放）。没归进任何块的放在最后，不带小标题。
 * `kinds`（特定能力的角色）没有 omp 的常用项，只放模型页自己的内容。
 */
export type CommonBlockId =
  | "defaults"
  | "kinds"
  | "thinking"
  | "retry"
  | "fallback"
  | "approval"
  | "compaction"
  | "memory"
  | "subagents"
  | "goal";

const blockSpecs: readonly { id: CommonBlockId; prefixes: readonly string[] }[] = [
  { id: "defaults", prefixes: ["modelRole", "defaultThinkingLevel"] },
  { id: "kinds", prefixes: [] },
  { id: "thinking", prefixes: ["hideThinkingBlock", "expandThinkingBlocks"] },
  { id: "retry", prefixes: ["retry."] },
  {
    id: "fallback",
    prefixes: ["retry.modelFallback", "retry.fallbackOn", "retry.fallbackChains", "retry.waitForUsageReset"],
  },
  { id: "approval", prefixes: ["tools.", "bash."] },
  { id: "compaction", prefixes: ["compaction."] },
  { id: "memory", prefixes: ["memory.", "mnemopi.", "hindsight."] },
  { id: "subagents", prefixes: ["task."] },
  { id: "goal", prefixes: ["goal."] },
];

export interface CommonBlock {
  /** "" = 没归进任何块。 */
  id: CommonBlockId | "";
  items: OmpConfigItem[];
}

/** `withLeads`：页面自己有内容的块，没有常用项也要排进来。 */
export function commonBlocks(items: readonly OmpConfigItem[], withLeads: readonly CommonBlockId[] = []): CommonBlock[] {
  const byId = new Map<CommonBlockId | "", OmpConfigItem[]>();
  for (const item of items) {
    let id: CommonBlockId | "" = "";
    let longest = 0;
    for (const spec of blockSpecs)
      for (const prefix of spec.prefixes)
        if (item.key.startsWith(prefix) && prefix.length > longest) {
          id = spec.id;
          longest = prefix.length;
        }
    byId.set(id, [...(byId.get(id) ?? []), item]);
  }
  const order: (CommonBlockId | "")[] = [...blockSpecs.map((spec) => spec.id), ""];
  return order.flatMap((id) => {
    const inBlock = byId.get(id) ?? (id !== "" && withLeads.includes(id) ? [] : undefined);
    return inBlock === undefined ? [] : [{ id, items: inBlock }];
  });
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 和 omp 自己的默认值不同。 */
export function isModified(item: OmpConfigItem): boolean {
  if (item.redacted) return item.hasValue;
  if (item.hasValue !== item.hasDefault) return true;
  return item.hasValue && !same(item.value, item.defaultValue);
}

/** 给"默认：…"和数组/对象摘要用的短文本。 */
export function shortValue(value: unknown, max = 48): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export type NumberUnit = "ms" | "seconds" | "percent";

/** 名字带 Percent、值却是 0-1 小数的键（omp 19.6.0 默认 0.7），不加 %。 */
const fractionKeys: Readonly<Record<string, true>> = { "memories.rolloutPayloadPercent": true };

/** 数字项的单位，从 key 最后一段的后缀推：Ms → ms、Seconds → 秒 / s、Percent → %。 */
export function numberUnit(key: string): NumberUnit | null {
  const last = key.slice(key.lastIndexOf(".") + 1);
  if (last.endsWith("Ms")) return "ms";
  if (last.endsWith("Seconds")) return "seconds";
  if (last.endsWith("Percent") && !Object.hasOwn(fractionKeys, key)) return "percent";
  return null;
}

/**
 * 数字项里有特殊含义的取值（omp 的说明里写了 -1 / 0 表示什么）：框里不显示这个数，显示成 `<键>.special` 的占位文字；
 * 清空输入框就是存回这个值。没有说明的键照原值显示。
 */
const numberSpecials: Readonly<Record<string, number>> = {
  "compaction.thresholdPercent": -1,
  "compaction.thresholdTokens": -1,
  "task.maxRuntimeMs": 0,
  "retry.maxDelayMs": 0,
  temperature: -1,
  topP: -1,
  topK: -1,
  minP: -1,
  presencePenalty: -1,
  repetitionPenalty: -1,
  "providers.streamFirstEventTimeoutSeconds": -1,
  "providers.streamIdleTimeoutSeconds": -1,
  "loop.conditionTimeoutMs": 0,
  "ask.timeout": 0,
  "compaction.handoffTimeoutSeconds": 0,
  "tools.outputMaxColumns": 0,
  "tools.artifactMaxBytes": 0,
  "images.questionTimeoutMs": 0,
  "tools.maxTimeout": 0,
  "task.workerThreads": 0,
  "task.softRequestBudget": 0,
  "title.refreshAfterPrompts": 0,
  "browser.idleCloseSec": 0,
  "disassembler.idleCloseSec": 0,
};

export function numberSpecial(locale: Locale, key: string): { value: number; placeholder: string } | null {
  const value = numberSpecials[key];
  const placeholder = entry(locale, `${key}.special`);
  return value === undefined || placeholder === undefined ? null : { value, placeholder };
}

/** 高级页的一个小节："" 是"其他"。 */
export interface AdvancedSection {
  section: string;
  items: OmpConfigItem[];
  modified: number;
}

/** 高级页的一个大类：小节（带改过的个数），常用项不算（它们在各节页面上）。 */
export interface AdvancedCategory {
  category: ConfigCategory;
  sections: AdvancedSection[];
  count: number;
}

export function advancedCategories(items: readonly OmpConfigItem[]): AdvancedCategory[] {
  const result: AdvancedCategory[] = [];
  for (const [category, sections] of placeConfigItems(items.filter((item) => !isCommon(item.key)))) {
    const list = [...sections].map(([section, bucket]) => ({
      section,
      items: bucket,
      modified: bucket.filter(isModified).length,
    }));
    result.push({ category, sections: list, count: list.reduce((sum, bucket) => sum + bucket.items.length, 0) });
  }
  return result;
}
