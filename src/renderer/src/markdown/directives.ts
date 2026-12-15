// omp 的富块（spec 4.9「omp 的块」）：`:::name Title` … `:::`、`> [!KIND] Title` 提示框、`<details><summary>` 折叠，
// 都产出同一种 token：directive_open（info = 正式块名，meta = DirectiveMeta）、可选的标题 inline、正文块、directive_close。
// 规则照 omp 终端版（packages/tui/src/text/markdown/directives.ts）：外层冒号比内层多、闭合的 `:::` 先配同样多冒号的、
// 围栏里的冒号行是代码、没闭合的块延伸到所在容器末尾（流式时块边写边长）；不在组里的 `:::card` 连同后面只隔空行的同名块组成隐式的组。
// 词表来自 src/shared/tsp/md-dialect.generated.ts（omp 源码生成），不在这里另抄一份。
import type { MarkdownIt, StateBlock, StateCore, Token } from "markdown-it";
import {
  OMP_DIRECTIVE_ALIASES,
  OMP_DIRECTIVES,
  type OmpDirectiveKind,
  type OmpDirectiveName,
} from "../../../shared/tsp/md-dialect.generated.ts";

// type 而不是 interface：markdown-it 的 Token.meta 是 Record<string, unknown>，interface 没有隐式索引签名。
export type DirectiveMeta = {
  /** 有标题时 directive_open 后面紧跟一个标题 inline token。 */
  titled: boolean;
  /** 遇到闭合行才结束；流式中还没写完的块是 false。 */
  closed: boolean;
};

/** 块名或别名（不分大小写）→ 正式块名；不在 omp 词表里的是 undefined。 */
function directiveName(word: string): OmpDirectiveName | undefined {
  const lower = word.toLowerCase();
  if (Object.hasOwn(OMP_DIRECTIVES, lower)) return lower as OmpDirectiveName;
  return Object.hasOwn(OMP_DIRECTIVE_ALIASES, lower)
    ? OMP_DIRECTIVE_ALIASES[lower as keyof typeof OMP_DIRECTIVE_ALIASES]
    : undefined;
}

export function directiveKind(name: OmpDirectiveName): OmpDirectiveKind {
  return OMP_DIRECTIVES[name].kind;
}

/** 组 → 成员（`tabs` 里是 `tab`）；成员 → 组。 */
export const GROUP_MEMBER: Partial<Record<OmpDirectiveName, OmpDirectiveName>> = {
  tabs: "tab",
  columns: "column",
  cards: "card",
};
const MEMBER_GROUP: Partial<Record<OmpDirectiveName, OmpDirectiveName>> = {
  tab: "tabs",
  column: "columns",
  card: "cards",
};

const OPENER = /^(:{3,})[ \t]*([A-Za-z][A-Za-z0-9-]*)(?![A-Za-z0-9-])(?=[ \t[]|$)(.*)$/;
const CLOSER = /^(:{3,})[ \t]*$/;
const FENCE_OPEN = /^(`{3,}|~{3,})/;

/** 第 line 行去掉容器缩进后的文字；缩进 4 列以上（缩进代码）或比容器还浅（容器已结束）时给 null。 */
function lineAt(state: StateBlock, line: number): string | null {
  const text = state.src.slice(state.bMarks[line]! + state.tShift[line]!, state.eMarks[line]!);
  if (text.trim() === "") return "";
  const indent = state.sCount[line]! - state.blkIndent;
  return indent < 0 || indent >= 4 ? null : text;
}

/** 闭合行有 colons 个冒号时它关掉 open（各层冒号数，最外层在前）里的哪一层：同样多的最内层，否则比它少的最内层；-1 没有。 */
function closedIndex(open: readonly number[], colons: number): number {
  for (let i = open.length - 1; i >= 0; i -= 1) if (open[i] === colons) return i;
  for (let i = open.length - 1; i >= 0; i -= 1) if (open[i]! < colons) return i;
  return -1;
}

interface Extent {
  /** 正文结束行（不含）。 */
  bodyEnd: number;
  /** 块之后的第一行。 */
  next: number;
  closed: boolean;
}

/** 从 from 行起找 colons 个冒号开的块在哪结束。正文里的开头行（词表外的名字也算）各自嵌套，围栏里的冒号行是代码。 */
function directiveExtent(state: StateBlock, from: number, endLine: number, colons: number): Extent {
  const open = [colons];
  let fence: string | null = null;
  for (let line = from; line < endLine; line += 1) {
    const text = lineAt(state, line);
    if (text === null) {
      // 比容器浅的非空行：容器（列表项、引用）结束了，没闭合的块也到此为止。
      if (state.sCount[line]! < state.blkIndent) return { bodyEnd: line, next: line, closed: false };
      continue;
    }
    if (fence !== null) {
      const close = FENCE_OPEN.exec(text);
      if (close && close[1]![0] === fence[0] && close[1]!.length >= fence.length && text.trim() === close[1])
        fence = null;
      continue;
    }
    if (text.startsWith(":")) {
      const closer = CLOSER.exec(text);
      if (closer) {
        const at = closedIndex(open, closer[1]!.length);
        if (at === 0) return { bodyEnd: line, next: line + 1, closed: true };
        if (at > 0) open.length = at;
      } else {
        const opener = OPENER.exec(text);
        if (opener) open.push(opener[1]!.length);
      }
    } else {
      fence = FENCE_OPEN.exec(text)?.[1] ?? null;
    }
  }
  return { bodyEnd: endLine, next: endLine, closed: false };
}

interface Opener {
  name: OmpDirectiveName;
  colons: number;
  title: string;
}

function openerAt(state: StateBlock, line: number): Opener | null {
  const text = lineAt(state, line);
  if (!text) return null;
  const match = OPENER.exec(text);
  const name = match ? directiveName(match[2]!) : undefined;
  if (!match || name === undefined) return null;
  let title = match[3]!.trim();
  if (title.startsWith("[") && title.endsWith("]")) title = title.slice(1, -1).trim();
  return { name, colons: match[1]!.length, title };
}

type ParentType = StateBlock["parentType"];
const parentOf = (name: OmpDirectiveName) => `directive:${name}` as ParentType;

/** 推入 directive_open（和标题）；返回 token 和它的 meta，块解析完再填 closed、map。 */
function pushOpen(
  state: StateBlock,
  name: OmpDirectiveName,
  title: string,
  map: [number, number],
): { open: Token; meta: DirectiveMeta } {
  const open = state.push("directive_open", "div", 1);
  const meta: DirectiveMeta = { titled: title !== "", closed: false };
  open.info = name;
  open.block = true;
  open.map = map;
  open.meta = meta;
  if (title !== "") {
    const inline = state.push("inline", "", 0);
    inline.content = title;
    inline.map = [map[0], map[0] + 1];
    inline.children = [];
  }
  return { open, meta };
}

function pushClose(state: StateBlock): void {
  state.push("directive_close", "div", -1).block = true;
}

/** 正文 from..to 行按 parent 的容器解析成块，前后恢复 state。 */
function tokenizeBody(state: StateBlock, from: number, to: number, parent: ParentType): void {
  const oldParent = state.parentType;
  const oldLineMax = state.lineMax;
  state.parentType = parent;
  state.lineMax = to;
  state.md.block.tokenize(state, from, to);
  state.parentType = oldParent;
  state.lineMax = oldLineMax;
}

/** 解析从 line 行开始的一个块（opener 已认出），返回它之后的第一行和是否闭合。 */
function pushDirective(state: StateBlock, line: number, endLine: number, opener: Opener): Extent {
  const extent = directiveExtent(state, line + 1, endLine, opener.colons);
  const { open, meta } = pushOpen(state, opener.name, opener.title, [line, extent.next]);
  open.markup = ":".repeat(opener.colons);
  tokenizeBody(state, line + 1, extent.bodyEnd, parentOf(opener.name));
  meta.closed = extent.closed;
  pushClose(state);
  return extent;
}

function directive(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  const opener = openerAt(state, startLine);
  if (opener === null) return false;
  if (silent) return true;
  const group = MEMBER_GROUP[opener.name];
  if (group === undefined || state.parentType === parentOf(group)) {
    state.line = pushDirective(state, startLine, endLine, opener).next;
    return true;
  }
  // 组外的成员：连同后面只隔空行、已闭合的同名块，组成隐式的组（一个也成组）。
  const { open, meta } = pushOpen(state, group, "", [startLine, startLine + 1]);
  const oldParent = state.parentType;
  state.parentType = parentOf(group);
  let extent = pushDirective(state, startLine, endLine, opener);
  while (extent.closed) {
    let line = extent.next;
    while (line < endLine && lineAt(state, line) === "") line += 1;
    const next = line < endLine ? openerAt(state, line) : null;
    if (next?.name !== opener.name) break;
    extent = pushDirective(state, line, endLine, next);
  }
  state.parentType = oldParent;
  open.map = [startLine, extent.next];
  meta.closed = extent.closed;
  pushClose(state);
  state.line = extent.next;
  return true;
}

const DETAILS_OPEN = /^<details(?:\s[^>]*)?>/i;
const SUMMARY = /^[ \t]*<summary(?:\s[^>]*)?>(.*?)<\/summary>/i;
const DETAILS_TAG = /<(\/?)details(?:\s[^>]*)?>/gi;

/** 一段同一行里的文字当成一个段落（`<details>` 开头行、结尾行上和标签挤在一起的正文）。 */
function pushParagraph(state: StateBlock, text: string, line: number): void {
  if (text.trim() === "") return;
  state.push("paragraph_open", "p", 1).map = [line, line + 1];
  const inline = state.push("inline", "", 0);
  inline.content = text.trim();
  inline.map = [line, line + 1];
  inline.children = [];
  state.push("paragraph_close", "p", -1);
}

/** HTML 的 `<details>`（`<summary>` 在同一行或下一行）：和 `:::details Summary` 一样是折叠块。原始 HTML 本身不进 DOM。 */
function details(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  const first = lineAt(state, startLine);
  const open = first ? DETAILS_OPEN.exec(first) : null;
  if (!first || !open) return false;
  if (silent) return true;
  let rest = first.slice(open[0].length);
  let bodyStart = startLine + 1;
  let summary = SUMMARY.exec(rest);
  if (!summary && rest.trim() === "" && startLine + 1 < endLine) {
    summary = SUMMARY.exec(lineAt(state, startLine + 1) ?? "");
    if (summary) {
      rest = (lineAt(state, startLine + 1) ?? "").slice(summary[0].length);
      bodyStart = startLine + 2;
    }
  } else if (summary) {
    rest = rest.slice(summary[0].length);
  }
  const title = summary?.[1]?.trim() ?? "";
  // 找配对的 `</details>`：嵌套的 `<details>` 计数，围栏里的不算。
  let depth = 1;
  let fence: string | null = null;
  let closeLine = -1;
  let before = "";
  let after = "";
  for (let line = bodyStart; line < endLine && closeLine < 0; line += 1) {
    const text = lineAt(state, line);
    if (text === null) {
      if (state.sCount[line]! < state.blkIndent) {
        endLine = line;
        break;
      }
      continue;
    }
    if (fence !== null) {
      const close = FENCE_OPEN.exec(text);
      if (close && close[1]![0] === fence[0] && close[1]!.length >= fence.length && text.trim() === close[1])
        fence = null;
      continue;
    }
    const opened = FENCE_OPEN.exec(text);
    if (opened) {
      fence = opened[1]!;
      continue;
    }
    for (const tag of text.matchAll(DETAILS_TAG)) {
      depth += tag[1] ? -1 : 1;
      if (depth === 0) {
        closeLine = line;
        before = text.slice(0, tag.index);
        after = text.slice(tag.index + tag[0].length);
        break;
      }
    }
  }
  const bodyEnd = closeLine < 0 ? endLine : closeLine;
  const next = closeLine < 0 ? endLine : closeLine + 1;
  const { meta } = pushOpen(state, "details", title, [startLine, next]);
  pushParagraph(state, rest, startLine);
  tokenizeBody(state, bodyStart, bodyEnd, parentOf("details"));
  pushParagraph(state, before, bodyEnd);
  meta.closed = closeLine >= 0;
  pushClose(state);
  pushParagraph(state, after, bodyEnd);
  state.line = next;
  return true;
}

const ALERT = /^\[!([A-Za-z][A-Za-z0-9-]*)\]([^\n]*)(?:\n|$)/;

/** `> [!NOTE] 标题`：引用的第一行是提示框名字时，整个引用换成提示框（GitHub / Obsidian 写法，omp 也认）。 */
function alerts(state: StateCore): void {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i += 1) {
    const quote = tokens[i]!;
    const inline = tokens[i + 2];
    if (quote.type !== "blockquote_open" || tokens[i + 1]?.type !== "paragraph_open" || inline?.type !== "inline")
      continue;
    const match = ALERT.exec(inline.content);
    const name = match ? directiveName(match[1]!) : undefined;
    if (!match || name === undefined || directiveKind(name) !== "callout") continue;
    let close = i + 1;
    while (
      close < tokens.length &&
      !(tokens[close]!.type === "blockquote_close" && tokens[close]!.level === quote.level)
    )
      close += 1;
    const title = match[2]!.trim();
    quote.type = "directive_open";
    quote.tag = "div";
    quote.info = name;
    quote.meta = { titled: title !== "", closed: true } satisfies DirectiveMeta;
    if (close < tokens.length) {
      tokens[close]!.type = "directive_close";
      tokens[close]!.tag = "div";
    }
    const body = inline.content.slice(match[0].length);
    const inserted: Token[] = [];
    if (title !== "") {
      const heading = new state.Token("inline", "", 0);
      heading.content = title;
      heading.map = quote.map;
      heading.children = [];
      inserted.push(heading);
    }
    if (body.trim() === "") {
      tokens.splice(i + 1, 3, ...inserted);
    } else {
      inline.content = body;
      tokens.splice(i + 1, 0, ...inserted);
    }
  }
}

export type StepStatus = "done" | "failed" | "pending";

const STEP_MARKER = /^(✓|✔|\[[xX]\]|✗|✘|\[!\]|○|\[ \])\s+/;
const STEP_STATUS: Readonly<Record<string, StepStatus>> = {
  "✓": "done",
  "✔": "done",
  "[x]": "done",
  "[X]": "done",
  "✗": "failed",
  "✘": "failed",
  "[!]": "failed",
  "○": "pending",
  "[ ]": "pending",
};

/** 一个 stats 项的哪一段：`before → after · label` 或 `value · label`。 */
export type StatPart = "before" | "value" | "label";

/** 数值和单位：`12.5s` → 12.5、`s`。 */
const STAT_NUMBER = /^([-+]?\d+(?:\.\d+)?)(.*)$/s;

/** before → after 的变化百分比（取整）：两边都以数字开头、单位相同、before 不是 0 才算；取整后是 0 不显示。 */
function statDelta(before: string, after: string): number | undefined {
  const plain = (text: string) => text.replace(/[*_`~]/g, "").trim();
  const from = STAT_NUMBER.exec(plain(before));
  const to = STAT_NUMBER.exec(plain(after));
  if (!from || !to || from[2]!.trim() !== to[2]!.trim()) return undefined;
  const base = Number(from[1]);
  if (base === 0) return undefined;
  const pct = Math.round(((Number(to[1]) - base) / base) * 100);
  return pct === 0 ? undefined : pct;
}

function inlineToken(state: StateCore, content: string, stat: StatPart, map: Token["map"]): Token {
  const token = new state.Token("inline", "", 0);
  token.content = content;
  token.map = map;
  token.children = [];
  token.meta = { stat };
  return token;
}

/**
 * `steps` 和 `stats` 块正文里直接的列表（omp：块里直接的列表才画成步骤 / 指标，别的块照常）：
 * 步骤项去掉开头的 ✓ / ✗ / ○（或 `[x]` / `[!]` / `[ ]`），状态记在 list_item_open 的 data-step；
 * 指标项按最后一个 ` · ` 拆出标签、按 ` → `（或 ` -> `）拆出前后值，每段一个带 meta.stat 的 inline，变化百分比记在 data-delta。
 * 在行内解析之前改原文，各段照常过行内规则。
 */
function listBlocks(state: StateCore): void {
  const tokens = state.tokens;
  const parents: Token[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.nesting === -1) {
      parents.pop();
      continue;
    }
    const parent = parents[parents.length - 1];
    if (token.nesting === 1) parents.push(token);
    if (token.type !== "list_item_open") continue;
    const list = parents[parents.length - 2];
    const owner = parents[parents.length - 3];
    if (parent !== list || owner?.type !== "directive_open" || (owner.info !== "steps" && owner.info !== "stats"))
      continue;
    const inline = tokens[i + 2];
    if (tokens[i + 1]?.type !== "paragraph_open" || inline?.type !== "inline") continue;
    if (owner.info === "steps") {
      const marker = STEP_MARKER.exec(inline.content);
      token.attrSet("data-step", marker ? STEP_STATUS[marker[1]!]! : "pending");
      if (marker) inline.content = inline.content.slice(marker[0].length);
      continue;
    }
    const source = inline.content.replace(/\s*\n\s*/g, " ").trim();
    const cut = source.lastIndexOf(" · ");
    const value = cut < 0 ? source : source.slice(0, cut);
    const label = cut < 0 ? "" : source.slice(cut + 3);
    const arrow = /\s(?:→|->)\s/.exec(value);
    const parts: Token[] = [];
    if (arrow) {
      const before = value.slice(0, arrow.index);
      const after = value.slice(arrow.index + arrow[0].length);
      parts.push(inlineToken(state, before, "before", inline.map), inlineToken(state, after, "value", inline.map));
      const delta = statDelta(before, after);
      if (delta !== undefined) token.attrSet("data-delta", String(delta));
    } else {
      parts.push(inlineToken(state, value, "value", inline.map));
    }
    if (label !== "") parts.push(inlineToken(state, label, "label", inline.map));
    tokens.splice(i + 1, 3, ...parts);
  }
}

export function directivePlugin(md: MarkdownIt): void {
  md.block.ruler.before("fence", "omp_directive", directive, { alt: ["paragraph", "reference", "blockquote", "list"] });
  md.block.ruler.before("fence", "omp_details", details, { alt: ["paragraph", "reference", "blockquote", "list"] });
  // 在行内解析之前改：提示框的标题、去掉 `[!NOTE]` 后的正文、步骤和指标的各段都还要过行内规则。
  md.core.ruler.after("block", "omp_alert", alerts);
  md.core.ruler.after("omp_alert", "omp_list_blocks", listBlocks);
}
