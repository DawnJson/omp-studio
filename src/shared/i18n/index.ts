// 类型化字典 + t() + Intl。没有 i18n 库：key 在编译期对齐，主进程和渲染进程共用。
// 加文案：先在 zh-CN/<namespace>.ts 里加 key，再在 en/<namespace>.ts 里加同名 key（少一个或多一个都编译失败）。
// 俄语（ru/）是贡献者维护的部分字典：可以缺 key（t() 退回英文），不能有 en 没有的 key、占位符要和 en 一致（test/i18n-ru.test.ts）。
// 复数：值写成 { one?, other }（俄语还要 few、many），t() 用 count 参数和 Intl.PluralRules 选一项；插值写 {name}。
// 运行过程（process、tool 两个命名空间，在 run/ 下）只有一份英文，各种语言共用：和 Tern 里的 omp 一样，
// omp 干活时写出来的东西（Thinking、工具卡片、运行状态行、子代理表、每轮用时与 token）不翻译；其余界面照常翻译。
import type { Locale } from "../ipc.ts";
import { en } from "./en/index.ts";
import { ru } from "./ru/index.ts";
import { zhCN } from "./zh-CN/index.ts";

/** 一条文案：普通字符串，或按 Intl.PluralRules 类别分开的复数形式（必须有 other）。 */
export type MessageEntry = string | ({ other: string } & Partial<Record<Intl.LDMLPluralRule, string>>);

type Dictionary = typeof zhCN;
type Namespace = keyof Dictionary;

/** `命名空间.key`，如 "shell.appName"。 */
export type MessageKey = { [N in Namespace]: `${N}.${Extract<keyof Dictionary[N], string>}` }[Namespace];

export type MessageParams = Record<string, string | number>;

/** 每种语言的字典：namespace → key → 文案。en 用 `satisfies` 对齐 zh-CN 的 key；ru 可以缺（退回 en）。 */
export const dictionaries: Record<Locale, Record<string, Record<string, MessageEntry>>> = {
  "zh-CN": zhCN,
  en,
  ru,
};

/** 这种语言的这条文案和它按哪种语言的复数规则选：ru 缺的 key 退回 en，复数也按英文选（俄语规则会把 21 选成 one）。 */
export function lookup(locale: Locale, namespace: string, key: string): { entry: MessageEntry; locale: Locale } | null {
  const own = dictionaries[locale][namespace]?.[key];
  if (own !== undefined) return { entry: own, locale };
  const fallback = locale === "ru" ? dictionaries.en[namespace]?.[key] : undefined;
  return fallback === undefined ? null : { entry: fallback, locale: "en" };
}

const pluralRules: Partial<Record<Locale, Intl.PluralRules>> = {};

/** run/ 下的命名空间在各种语言里都是英文：复数也按英文规则选（中文规则永远是 other，会写成 "1 tool calls"）。 */
const englishNamespaces: Partial<Record<string, true>> = { process: true, tool: true };

function pickEntry(locale: Locale, entry: MessageEntry, params: MessageParams | undefined): string {
  if (typeof entry === "string") return entry;
  const count = params?.["count"];
  if (typeof count !== "number") return entry.other;
  const rules = (pluralRules[locale] ??= new Intl.PluralRules(locale));
  return entry[rules.select(count)] ?? entry.other;
}

/** 取文案并代入 {name} 形式的参数。key 缺失（只可能发生在绕过类型检查时）直接返回 key，不吞掉错误。 */
export function t(locale: Locale, key: MessageKey, params?: MessageParams): string {
  // 字典还没有任何 key 时 MessageKey 是 never；按 string 处理才能查表。
  const path: string = key;
  const dot = path.indexOf(".");
  const namespace = path.slice(0, dot);
  const found = lookup(locale, namespace, path.slice(dot + 1));
  if (found === null) return path;
  const text = pickEntry(englishNamespaces[namespace] ? "en" : found.locale, found.entry, params);
  return params ? text.replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole)) : text;
}

/**
 * 设置为"跟随系统"时的界面语言：系统显示语言列表（按用户排的顺序，如 `["de-DE", "ru-RU"]`）里第一种有翻译的；都没有用英文。
 * 只看显示语言，不看区域格式：俄语界面配英文区域格式是俄语，反过来是英文（#35）。
 */
export function pickLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const code = language.toLowerCase().split(/[-_]/)[0];
    if (code === "zh") return "zh-CN";
    if (code === "ru" || code === "en") return code;
  }
  return "en";
}

/**
 * 系统给的区域名换成 Intl 认的语言标记；认不出的（Linux 的 `C`、`POSIX`、空串）返回 undefined，按 Intl 默认算。
 * Intl 拿到这些会抛 RangeError（Linux CI 的 C 语言环境里每个任务都起不来，v0.15.0）。`en_US.UTF-8` → `en-US`。
 */
export function localeTag(raw: string): string | undefined {
  const tag = (raw.split(/[.@]/)[0] ?? "").replace(/_/g, "-");
  // "POSIX" 碰巧是个合法的语言子标记（5-8 个字母），要单独排除。
  if (/^(c|posix)$/i.test(tag)) return undefined;
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

export type TFunction = (key: MessageKey, params?: MessageParams) => string;

/** 绑定语言的 t，给 hook 和主进程的原生对话框用。 */
export function createT(locale: Locale): TFunction {
  return (key, params) => t(locale, key, params);
}
