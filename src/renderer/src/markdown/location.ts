// 正文里裸写的 `src/foo.ts:42`（omp 提示词：「Code references as `path:line` render as clickable chips」）：
// 文字 token 里的位置切成 location token（content = 原文，meta.href = 路径 + 第一处行号），render.ts 画成和行内代码路径一样的可点链接。
// 认法照 omp 终端版（packages/tui/src/text/markdown/location.ts）：路径段 + `:行`（可带 `:列`、`-止`、`,行`），前后是词边界；
// 再过 inlineCodeFileRef，和行内代码里的路径同一个标准（要有 `/` 或 `./`、`~/` 开头，最后一段带扩展名），`example.com:8080` 这种不算。
import type { MarkdownIt, StateCore, Token } from "markdown-it";
import { inlineCodeFileRef } from "../../../shared/ui/file-ref.ts";

const SEGMENT = "[A-Za-z0-9_.@+-]+";
const LOCATION = new RegExp(
  `(?<![A-Za-z0-9_.@+~/:-])((?:\\/|(?:\\.\\.?\\/)+|~\\/)?${SEGMENT}(?:\\/${SEGMENT})*):(\\d{1,7})((?::\\d{1,7})|(?:[-–]\\d{1,7})?(?:,\\d{1,7}(?:[-–]\\d{1,7})?)*)(?=$|[\\s)\\]"',.;:!?，。；：！？、）])`,
  "g",
);

/** 一段文字里的位置：[开始, 结束, href]。 */
function findLocations(text: string): Array<[number, number, string]> {
  const found: Array<[number, number, string]> = [];
  for (const match of text.matchAll(LOCATION)) {
    const [whole, path, line, rest] = match as unknown as [string, string, string, string];
    const range = /^[-–](\d+)/.exec(rest);
    const href = `${path}:${line}${range ? `-${range[1]}` : ""}`;
    if (inlineCodeFileRef(href) === null) continue;
    found.push([match.index, match.index + whole.length, href]);
  }
  return found;
}

function locations(state: StateCore): void {
  for (const block of state.tokens) {
    if (block.type !== "inline" || !block.children || !/:\d/.test(block.content)) continue;
    const out: Token[] = [];
    let inLink = 0;
    for (const token of block.children) {
      if (token.type === "link_open") inLink += 1;
      if (token.type === "link_close") inLink -= 1;
      const hits = token.type === "text" && inLink === 0 ? findLocations(token.content) : [];
      if (hits.length === 0) {
        out.push(token);
        continue;
      }
      let at = 0;
      for (const [from, to, href] of hits) {
        if (from > at) {
          const text = new state.Token("text", "", 0);
          text.content = token.content.slice(at, from);
          out.push(text);
        }
        const location = new state.Token("location", "", 0);
        location.content = token.content.slice(from, to);
        location.meta = { href };
        out.push(location);
        at = to;
      }
      if (at < token.content.length) {
        const text = new state.Token("text", "", 0);
        text.content = token.content.slice(at);
        out.push(text);
      }
    }
    block.children = out;
  }
}

export function locationPlugin(md: MarkdownIt): void {
  md.core.ruler.push("omp_location", locations);
}
