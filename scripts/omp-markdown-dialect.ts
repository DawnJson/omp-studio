// omp 回答里的 Markdown 方言（`:::` 块、`> [!NOTE]`、行内标签、系统提示词里"读者界面会画"的开关）从 omp 源码里抽出来，
// 生成 src/shared/tsp/md-dialect.generated.ts。studio 的渲染器按生成的词表写成穷举的 Record：omp 加了新块或新开关，
// 重新生成后 typecheck 就红，不会再出现"omp 让模型写、studio 画成原文"（2026-12-15 `::::cards` 原样显示）。
// 入口：scripts/update-omp-markdown.ts；真实 omp 核对：test/md-dialect-real-omp.test.ts。

const BASE = "https://raw.githubusercontent.com/can1357/oh-my-pi";
export const SOURCES = {
  directives: "packages/tui/src/text/markdown/directives.ts",
  prompt: "packages/coding-agent/src/system-prompt.ts",
} as const;

export function sourceUrl(version: string, file: string): string {
  return `${BASE}/v${version}/${file}`;
}

export interface Dialect {
  directives: Record<string, { kind: string; label: string; tone: string }>;
  aliases: Record<string, string>;
  inlineTags: Record<string, { label: string; tone: string }>;
  promptFlags: string[];
}

function block(source: string, start: RegExp, what: string): string {
  const match = start.exec(source);
  if (!match) throw new Error(`omp 源码里找不到 ${what}：抽取规则要跟着改`);
  const from = match.index + match[0].length;
  const end = source.indexOf("\n};", from);
  const close = source.indexOf("\n]);", from);
  const stop = [end, close].filter((index) => index >= 0).sort((a, b) => a - b)[0];
  if (stop === undefined) throw new Error(`${what} 没有结尾`);
  return source.slice(from, stop);
}

/** 从 omp 的 directives.ts、system-prompt.ts 原文抽出词表；格式变了抛错，不猜。 */
export function extractDialect(directivesSource: string, promptSource: string): Dialect {
  const directives: Dialect["directives"] = {};
  const entry = /^\s*([a-z][a-z0-9-]*): \{ kind: "([a-z]+)", label: "([^"]*)", tone: "([a-z]+)" \},$/;
  for (const line of block(directivesSource, /export const DIRECTIVES[^=]*= \{/, "DIRECTIVES").split("\n")) {
    if (line.trim() === "") continue;
    const match = entry.exec(line);
    if (!match) throw new Error(`DIRECTIVES 里有认不出的一行：${line.trim()}`);
    directives[match[1]!] = { kind: match[2]!, label: match[3]!, tone: match[4]! };
  }
  const aliases: Dialect["aliases"] = {};
  for (const line of block(directivesSource, /const NAMES = new Map<[^>]*>\(\[/, "NAMES").split("\n")) {
    const text = line.trim();
    if (text === "" || text.startsWith("...")) continue;
    const match = /^\["([a-z][a-z0-9-]*)", "([a-z][a-z0-9-]*)"\],$/.exec(text);
    if (!match) throw new Error(`NAMES 里有认不出的一行：${text}`);
    if (!Object.hasOwn(directives, match[2]!)) throw new Error(`别名 ${match[1]} 指向不存在的块 ${match[2]}`);
    aliases[match[1]!] = match[2]!;
  }
  const inlineTags: Dialect["inlineTags"] = {};
  const tag = /^\s*([a-z][a-z0-9-]*): \{ label: "([^"]*)", tone: "([a-z]+)" \},$/;
  for (const line of block(directivesSource, /export const INLINE_TAGS[^=]*= \{/, "INLINE_TAGS").split("\n")) {
    if (line.trim() === "") continue;
    const match = tag.exec(line);
    if (!match) throw new Error(`INLINE_TAGS 里有认不出的一行：${line.trim()}`);
    inlineTags[match[1]!] = { label: match[2]!, tone: match[3]! };
  }
  // 系统提示词选项里"读者看到渲染结果 / 读者界面会画 X"的开关：开着时提示词就教模型写 X。
  const promptFlags: string[] = [];
  const field = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*\n\t([A-Za-z]+)\?: boolean;/g;
  for (const match of promptSource.matchAll(field)) {
    const doc = match[1]!;
    const name = match[2]!;
    if (/^render[A-Z]/.test(name) || /\breader\b/i.test(doc)) promptFlags.push(name);
  }
  if (Object.keys(directives).length === 0 || promptFlags.length === 0)
    throw new Error("抽出来是空的：抽取规则要跟着改");
  return { directives, aliases, inlineTags, promptFlags: promptFlags.sort() };
}

export async function fetchDialect(version: string): Promise<Dialect> {
  const [directives, prompt] = await Promise.all(
    [SOURCES.directives, SOURCES.prompt].map(async (file) => {
      const url = sourceUrl(version, file);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`下载失败：HTTP ${res.status} ${url}`);
      return res.text();
    }),
  );
  return extractDialect(directives!, prompt!);
}

function literal(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/"([a-zA-Z][a-zA-Z0-9]*)":/g, "$1:");
}

export function renderDialect(version: string, dialect: Dialect): string {
  return [
    `// omp-studio：此文件由 scripts/update-omp-markdown.ts 从 omp v${version} 生成，不要手改。`,
    `// 来源：${sourceUrl(version, SOURCES.directives)}`,
    `//       ${sourceUrl(version, SOURCES.prompt)}`,
    "// 更新：npm run omp:update-markdown -- <omp 版本>",
    "",
    `export const OMP_MD_DIALECT_VERSION = "${version}";`,
    "",
    "/** `:::name Title` 块（也是 `> [!KIND]` 提示框的名字）：名字 → 种类、没有标题时的默认标签、色调。 */",
    `export const OMP_DIRECTIVES = ${literal(dialect.directives)} as const;`,
    "",
    "/** 块名的别名 → 正式名（不分大小写）。 */",
    `export const OMP_DIRECTIVE_ALIASES = ${literal(dialect.aliases)} as const;`,
    "",
    "/** 行内标签（`[INFERENCE]`）：小写名 → 标签文字、色调。 */",
    `export const OMP_INLINE_TAGS = ${literal(dialect.inlineTags)} as const;`,
    "",
    "/** 系统提示词里按\u201c读者界面会画\u201d开关的段落：开着时提示词教模型写对应的语法。 */",
    `export const OMP_PROMPT_RENDER_FLAGS = ${literal(dialect.promptFlags)} as const;`,
    "",
    "export type OmpDirectiveName = keyof typeof OMP_DIRECTIVES;",
    'export type OmpDirectiveKind = (typeof OMP_DIRECTIVES)[OmpDirectiveName]["kind"];',
    'export type OmpRichTone = (typeof OMP_DIRECTIVES)[OmpDirectiveName]["tone"];',
    "export type OmpInlineTag = keyof typeof OMP_INLINE_TAGS;",
    "export type OmpPromptRenderFlag = (typeof OMP_PROMPT_RENDER_FLAGS)[number];",
    "",
  ].join("\n");
}
