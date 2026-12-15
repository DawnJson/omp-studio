// omp 的富块（directives.ts 产出的 directive_open 节点）→ React 元素。各种块的样子照 omp 终端版的意思换成网页：
// 提示框是色调竖条 + 粗体标题，折叠块默认收起，标签页可切换，分栏放得下就并排，卡片是自动换行的网格，
// 步骤带状态符号和序号，指标是一排数值，树画连接线。种类表是穷举的 Record：omp 词表（md-dialect.generated.ts）加了新种类，typecheck 就红。
// 无 JSX，和 render.ts 一样能在 Node 里测；标签页的选中状态用一个小组件（createElement + useState）。
import { createElement as h, Fragment, useState, type ReactNode } from "react";
import type { OmpDirectiveKind, OmpDirectiveName } from "../../../shared/tsp/md-dialect.generated.ts";
import { OMP_DIRECTIVES } from "../../../shared/tsp/md-dialect.generated.ts";
import { directiveKind, GROUP_MEMBER, type StatPart, type StepStatus } from "./directives.ts";
import type { Token } from "./parse.ts";

export interface DirectiveNode {
  token: Token;
  children: DirectiveNode[];
}

export interface DirectiveRender {
  /** 画一个块级子节点（render.ts 的 renderBlockNode）。 */
  block(node: DirectiveNode, key: number): ReactNode;
  /** 画一个 inline token 的内容（render.ts 的 renderInlineToken）。 */
  inline(token: Token): ReactNode;
}

interface Parts {
  name: OmpDirectiveName;
  /** 标题的 inline token（没有标题是 null）。 */
  title: Token | null;
  body: DirectiveNode[];
}

function partsOf(node: DirectiveNode): Parts {
  // directive_open 只由 directives.ts 产出，info 总是词表里的正式块名。
  const name = node.token.info as OmpDirectiveName;
  const first = node.children[0];
  const titled = node.token.meta?.["titled"] === true && first?.token.type === "inline";
  return { name, title: titled ? first.token : null, body: titled ? node.children.slice(1) : node.children };
}

function blocks(nodes: readonly DirectiveNode[], r: DirectiveRender): ReactNode[] {
  return nodes.map((child, index) => r.block(child, index));
}

function callout(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  const { name, title, body } = partsOf(node);
  const head = title ? r.inline(title) : OMP_DIRECTIVES[name].label;
  return h(
    "div",
    // 色调 → markdown.css 的 data-tone（颜色在 CSS 里按主题变量取）。
    { key, className: "md-callout", "data-tone": OMP_DIRECTIVES[name].tone },
    h("div", { className: "md-callout-title" }, head),
    blocks(body, r),
  );
}

function fold(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  const { name, title, body } = partsOf(node);
  return h(
    "details",
    { key, className: "md-fold" },
    h("summary", null, title ? r.inline(title) : OMP_DIRECTIVES[name].label),
    h("div", { className: "md-fold-body" }, blocks(body, r)),
  );
}

interface Panel {
  member: Parts;
  body: DirectiveNode[];
}

/**
 * 组里的各栏：每个成员块连同它后面不是成员的块（第一个成员之前的块并进第一栏）；没有成员时 null。
 * 组外单独的成员（解析时已包成隐式组，这里只是兜住）当成一栏的组。
 */
function panelsOf(node: DirectiveNode): Panel[] | null {
  const parts = partsOf(node);
  const member = GROUP_MEMBER[parts.name];
  if (member === undefined) return [{ member: parts, body: parts.body }];
  const panels: Panel[] = [];
  const leading: DirectiveNode[] = [];
  for (const child of parts.body) {
    if (child.token.type === "directive_open" && child.token.info === member) {
      const own = partsOf(child);
      panels.push({ member: own, body: [...own.body] });
    } else if (panels.length > 0) panels[panels.length - 1]!.body.push(child);
    else leading.push(child);
  }
  if (panels.length === 0) return null;
  panels[0]!.body.unshift(...leading);
  return panels;
}

function Tabs({ panels, r }: { panels: Panel[]; r: DirectiveRender }): ReactNode {
  const [selected, setSelected] = useState(0);
  const current = Math.min(selected, panels.length - 1);
  return h(
    Fragment,
    null,
    h(
      "div",
      { className: "md-tabs-list", role: "tablist" },
      panels.map((panel, index) =>
        h(
          "button",
          {
            key: index,
            type: "button",
            role: "tab",
            className: "md-tab",
            "aria-selected": index === current,
            onClick: () => setSelected(index),
          },
          panel.member.title ? r.inline(panel.member.title) : `Tab ${index + 1}`,
        ),
      ),
    ),
    h("div", { className: "md-tabs-panel", role: "tabpanel" }, blocks(panels[current]!.body, r)),
  );
}

function tabs(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  const panels = panelsOf(node);
  if (panels === null) return h("div", { key }, blocks(partsOf(node).body, r));
  return h("div", { key, className: "md-tabs" }, h(Tabs, { panels, r }));
}

function columns(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  const panels = panelsOf(node);
  if (panels === null) return h("div", { key }, blocks(partsOf(node).body, r));
  return h(
    "div",
    { key, className: "md-columns" },
    panels.map((panel, index) =>
      h(
        "div",
        { key: index, className: "md-column" },
        panel.member.title ? h("div", { className: "md-column-title" }, r.inline(panel.member.title)) : null,
        blocks(panel.body, r),
      ),
    ),
  );
}

function cards(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  const panels = panelsOf(node);
  if (panels === null) return h("div", { key }, blocks(partsOf(node).body, r));
  return h(
    "div",
    { key, className: "md-cards" },
    panels.map((panel, index) =>
      h(
        "div",
        { key: index, className: "md-card" },
        panel.member.title ? h("div", { className: "md-card-title" }, r.inline(panel.member.title)) : null,
        blocks(panel.body, r),
      ),
    ),
  );
}

const isList = (node: DirectiveNode) =>
  node.token.type === "bullet_list_open" || node.token.type === "ordered_list_open";

const STEP_GLYPH: Readonly<Record<StepStatus, string>> = { done: "✓", failed: "✗", pending: "○" };

/** 步骤：整块连续编号，状态符号 + 序号按状态着色，项之间一条竖线连着。 */
function steps(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  const { body } = partsOf(node);
  let number = 0;
  return h(
    "div",
    { key, className: "md-steps" },
    body.map((child, index) => {
      if (!isList(child)) return r.block(child, index);
      return h(
        "ol",
        { key: index, className: "md-steps-list" },
        child.children.map((item, itemIndex) => {
          number += 1;
          const status = (item.token.attrGet("data-step") ?? "pending") as StepStatus;
          return h(
            "li",
            { key: itemIndex, className: "md-step", "data-status": status },
            h("span", { className: "md-step-mark" }, `${STEP_GLYPH[status]} ${number}.`),
            h("div", { className: "md-step-body" }, blocks(item.children, r)),
          );
        }),
      );
    }),
  );
}

/** 指标：一排数值，`before → **after** (±n%) label`，没有箭头时只有数值和标签。 */
function stats(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  const { body } = partsOf(node);
  return h(
    "div",
    { key, className: "md-stats-block" },
    body.map((child, index) => {
      if (!isList(child)) return r.block(child, index);
      return h(
        "ul",
        { key: index, className: "md-stats" },
        child.children.map((item, itemIndex) => {
          const part = (name: StatPart) => item.children.find((c) => c.token.meta?.["stat"] === name)?.token;
          const before = part("before");
          const value = part("value");
          const label = part("label");
          const delta = item.token.attrGet("data-delta");
          // 没拆出段的项（不是一行文字）照常画。
          if (value === undefined) return h("li", { key: itemIndex, className: "md-stat" }, blocks(item.children, r));
          return h(
            "li",
            { key: itemIndex, className: "md-stat" },
            before ? h("span", { className: "md-stat-before" }, r.inline(before), " → ") : null,
            h("strong", { className: "md-stat-value" }, r.inline(value)),
            delta === null
              ? null
              : h(
                  "span",
                  { className: "md-stat-delta" },
                  ` (${Number(delta) < 0 ? "−" : "+"}${Math.abs(Number(delta))}%)`,
                ),
            label ? h("span", { className: "md-stat-label" }, " ", r.inline(label)) : null,
          );
        }),
      );
    }),
  );
}

/** 树：每层一条竖线、每项一段横线；以 `/` 结尾或有子项的是目录（粗体强调色）。 */
function treeList(list: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  return h(
    "ul",
    { key, className: "md-tree" },
    list.children.map((item, index) => {
      const lists = item.children.filter(isList);
      const others = item.children.filter((child) => !isList(child));
      const labelNode = others.find((child) => child.token.type === "paragraph_open" || child.token.type === "inline");
      const labelToken = labelNode?.token.type === "inline" ? labelNode.token : labelNode?.children[0]?.token;
      const directory = lists.length > 0 || (labelToken?.content.trimEnd().endsWith("/") ?? false);
      const rest = others.filter((child) => child !== labelNode);
      return h(
        "li",
        { key: index },
        h(
          "span",
          { className: "md-tree-label", "data-dir": directory || undefined },
          labelToken ? r.inline(labelToken) : null,
        ),
        blocks(rest, r),
        lists.map((child, childIndex) => treeList(child, childIndex, r)),
      );
    }),
  );
}

function tree(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  const { body } = partsOf(node);
  return h(
    "div",
    { key, className: "md-tree-block" },
    body.map((child, index) => (isList(child) ? treeList(child, index, r) : r.block(child, index))),
  );
}

type KindRender = (node: DirectiveNode, key: number, r: DirectiveRender) => ReactNode;

/** omp 的每种块怎么画；成员（tab / column / card）解析时总在组里，单独出现时当成一栏的组。 */
const KINDS: Readonly<Record<OmpDirectiveKind, KindRender>> = {
  callout,
  fold,
  tabs,
  tab: tabs,
  columns,
  column: columns,
  cards,
  card: cards,
  steps,
  stats,
  tree,
};

export function renderDirective(node: DirectiveNode, key: number, r: DirectiveRender): ReactNode {
  return KINDS[directiveKind(partsOf(node).name)](node, key, r);
}
