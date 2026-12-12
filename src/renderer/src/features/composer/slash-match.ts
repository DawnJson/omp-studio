// 斜杠菜单的匹配（spec 4.14 SlashMenu）：草稿以 / 开头、还没出现空格时，按命令名和别名过滤，前缀匹配优先；
// 草稿中间光标前的 `/词`（空白之后）只列 skill：omp 只认正文里的 `/skill:<名字>`（omp://skills.md）。纯函数。
import { MENU_HIDDEN_COMMANDS } from "../../../../shared/omp-tui-commands.ts";
import type { AvailableSlashCommand } from "../../../../shared/omp-wire/rpc-wire.generated.ts";

/** 一个命令名用过几次、最近一次的时间（slash-usage.ts 记，键是小写的名字）。 */
export interface SlashUse {
  count: number;
  last: number;
}

export type SlashUsage = Readonly<Record<string, SlashUse>>;

export interface SlashToken {
  /** `/` 在文本里的下标。 */
  start: number;
  /** 这个词在文本里的结束下标（不含）；光标在词中间时包括光标后面的部分。 */
  end: number;
  /** `/` 后面、光标前面已经敲的字符（行首形式是整段 `/` 后面的字符）。 */
  query: string;
  /** true = 正文里的 `/词`，只列 skill。 */
  inline: boolean;
}

/**
 * 正在输入的命令词；不是"正在输入命令名"时返回 null。
 * 行首形式：整段草稿是 `/名字`（不看光标）。正文形式：光标前的词以 `/` 开头且前面是空白，
 * 草稿不以 `/` `!` `$` 开头（那时 omp 不把正文里的 `/skill:` 当调用）。
 * 菜单最多同时显示 8 行（CSS max-height），更多的在菜单里滚动，这里不截断。
 */
export function slashToken(text: string, caret: number): SlashToken | null {
  const leading = /^\/([^\s/]*)$/.exec(text);
  if (leading) return { start: 0, end: text.length, query: leading[1] ?? "", inline: false };
  if (/^\s*[/!$]/.test(text)) return null;
  const before = text.slice(0, caret);
  // 芯片的界符（U+2061–U+2064，composer-tokens.ts）不算词的一部分：芯片里的文件名带 ` /x` 时不能当命令词。
  const inline = /\s\/([^\s\u2061-\u2064]*)$/.exec(before);
  if (!inline) return null;
  const query = inline[1] ?? "";
  const rest = /^[^\s\u2061-\u2064]*/.exec(text.slice(caret))?.[0] ?? "";
  return { start: caret - query.length - 1, end: caret + rest.length, query, inline: true };
}

/** 把命令词换成 `/name `：行首形式换掉整段；正文形式后面已经是空白就不再补空格，光标越过它。 */
export function applySlashCompletion(text: string, token: SlashToken, name: string): { text: string; caret: number } {
  const after = text.slice(token.end);
  const spaced = /^\s/.test(after);
  const inserted = spaced ? `/${name}` : `/${name} `;
  return {
    text: text.slice(0, token.start) + inserted + after,
    caret: token.start + inserted.length + (spaced ? 1 : 0),
  };
}

/** 命令名和别名（小写）；正文形式再加上去掉 `skill:` 的名字，敲 `/rev` 时 `skill:review` 算前缀匹配。 */
function commandNames(command: AvailableSlashCommand, inline: boolean): string[] {
  const names = [command.name, ...(command.aliases ?? [])].map((name) => name.toLowerCase());
  return inline ? [...names, ...names.map((name) => name.replace(/^skill:/, ""))] : names;
}

/** 候选是前缀匹配（Enter 才补全；只是"包含"匹配时 Enter 照常发送）。 */
export function isPrefixMatch(command: AvailableSlashCommand, token: SlashToken): boolean {
  const q = token.query.toLowerCase();
  return commandNames(command, token.inline).some((name) => name.startsWith(q));
}

/** 命令名和别名合起来用过几次、最近一次的时间。 */
function useOf(command: AvailableSlashCommand, usage: SlashUsage): SlashUse {
  let count = 0;
  let last = 0;
  for (const name of [command.name, ...(command.aliases ?? [])]) {
    const use = usage[name.toLowerCase()];
    if (use === undefined) continue;
    count += use.count;
    last = Math.max(last, use.last);
  }
  return { count, last };
}

/** 次数多的在前，一样多时最近用的在前；没用过的保持原来的顺序（sort 是稳定的）。 */
function byUse(commands: AvailableSlashCommand[], usage: SlashUsage): AvailableSlashCommand[] {
  if (Object.keys(usage).length === 0) return commands;
  const uses = new Map(commands.map((command) => [command, useOf(command, usage)]));
  return commands.sort((a, b) => {
    const x = uses.get(a) as SlashUse;
    const y = uses.get(b) as SlashUse;
    return y.count - x.count || y.last - x.last;
  });
}

/** 菜单里的候选：正文形式只有 skill 命令（名字是 `skill:<名字>`）。前缀匹配一组在前、包含匹配一组在后，组内常用的在前（slash-usage.ts）。 */
export function matchSlashToken(
  commands: readonly AvailableSlashCommand[],
  token: SlashToken,
  usage: SlashUsage = {},
): AvailableSlashCommand[] {
  const q = token.query.toLowerCase();
  const listed = commands.filter(
    // 会结束 omp 进程的命令不在菜单里（手敲照常发出）；正文形式只列 skill。
    (command) => !MENU_HIDDEN_COMMANDS.has(command.name) && (!token.inline || command.source === "skill"),
  );
  const prefix = listed.filter((command) => isPrefixMatch(command, token));
  const contains = listed.filter(
    (command) => !prefix.includes(command) && commandNames(command, token.inline).some((name) => name.includes(q)),
  );
  // 已经敲全的命令名排第一：Enter 发它本身，不能被更常用的长命令名补全掉。
  const exact = prefix.filter((command) => commandNames(command, token.inline).includes(q));
  return [
    ...exact,
    ...byUse(
      prefix.filter((command) => !exact.includes(command)),
      usage,
    ),
    ...byUse(contains, usage),
  ];
}
