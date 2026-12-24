// omp-studio：此文件由 scripts/update-omp-markdown.ts 从 omp v19.8.12 生成，不要手改。
// 来源：https://raw.githubusercontent.com/can1357/oh-my-pi/v19.8.12/packages/tui/src/text/markdown/directives.ts
//       https://raw.githubusercontent.com/can1357/oh-my-pi/v19.8.12/packages/coding-agent/src/system-prompt.ts
// 更新：npm run omp:update-markdown -- <omp 版本>

export const OMP_MD_DIALECT_VERSION = "19.8.12";

/** `:::name Title` 块（也是 `> [!KIND]` 提示框的名字）：名字 → 种类、没有标题时的默认标签、色调。 */
export const OMP_DIRECTIVES = {
  note: {
    kind: "callout",
    label: "Note",
    tone: "accent",
  },
  tip: {
    kind: "callout",
    label: "Tip",
    tone: "success",
  },
  important: {
    kind: "callout",
    label: "Important",
    tone: "violet",
  },
  warning: {
    kind: "callout",
    label: "Warning",
    tone: "warning",
  },
  caution: {
    kind: "callout",
    label: "Caution",
    tone: "error",
  },
  insight: {
    kind: "callout",
    label: "Insight",
    tone: "teal",
  },
  details: {
    kind: "fold",
    label: "Details",
    tone: "neutral",
  },
  tabs: {
    kind: "tabs",
    label: "",
    tone: "neutral",
  },
  tab: {
    kind: "tab",
    label: "",
    tone: "neutral",
  },
  columns: {
    kind: "columns",
    label: "",
    tone: "neutral",
  },
  column: {
    kind: "column",
    label: "",
    tone: "neutral",
  },
  steps: {
    kind: "steps",
    label: "",
    tone: "neutral",
  },
  stats: {
    kind: "stats",
    label: "",
    tone: "neutral",
  },
  tree: {
    kind: "tree",
    label: "",
    tone: "neutral",
  },
  cards: {
    kind: "cards",
    label: "",
    tone: "neutral",
  },
  card: {
    kind: "card",
    label: "",
    tone: "neutral",
  },
} as const;

/** 块名的别名 → 正式名（不分大小写）。 */
export const OMP_DIRECTIVE_ALIASES = {
  info: "note",
  hint: "tip",
  warn: "warning",
  danger: "caution",
  error: "caution",
  fold: "details",
  timeline: "steps",
  metrics: "stats",
  grid: "cards",
} as const;

/** 行内标签（`[INFERENCE]`）：小写名 → 标签文字、色调。 */
export const OMP_INLINE_TAGS = {
  inference: {
    label: "inference",
    tone: "warning",
  },
} as const;

/** 系统提示词里按“读者界面会画”开关的段落：开着时提示词教模型写对应的语法。 */
export const OMP_PROMPT_RENDER_FLAGS = [
  "autoGraph",
  "interactiveChrome",
  "renderBlocks",
  "renderEmbeds",
  "renderMermaid",
  "renderSvg",
] as const;

export type OmpDirectiveName = keyof typeof OMP_DIRECTIVES;
export type OmpDirectiveKind = (typeof OMP_DIRECTIVES)[OmpDirectiveName]["kind"];
export type OmpRichTone = (typeof OMP_DIRECTIVES)[OmpDirectiveName]["tone"];
export type OmpInlineTag = keyof typeof OMP_INLINE_TAGS;
export type OmpPromptRenderFlag = (typeof OMP_PROMPT_RENDER_FLAGS)[number];
