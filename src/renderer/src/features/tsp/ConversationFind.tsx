// 对话内查找（spec §4.15"对话内查找"）：任务页 Ctrl F（use-shortcuts → studio 命令 find）在过程区右上角打开查找条。
// 在对话列的文字里找不分大小写的子串，所有匹配用 CSS 自定义高亮（::highlight，不改 DOM）标出，当前那个另一种颜色；
// Enter / Shift Enter 下一个 / 上一个（首尾相接），Esc 关掉、清高亮、焦点回到打开前的地方。查找词留着，下次打开全选。
// 对话在流式更新：开着时监听对话列的变动，合批后重找，当前匹配还在就留着它、不滚动；只有输入和翻页才滚过去。
// 只找页面里有的文字：omp 没发下来的（折叠着没展开的工具卡片、只画了头尾几行的代码和终端输出）找不到。
// 被行数夹紧裁在外面的（Clamp 的 data-clip）跳到时点它的"N more lines"展开，和用户自己点一样。
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { TaskId } from "../../../../shared/ipc.ts";
import { findOffsets } from "../../../../shared/ui/find-text.ts";
import { ChevronDown, ChevronUp, Close, Search } from "../../icons.tsx";
import { useT } from "../../i18n/use-t.ts";
import { IconButton, TextField } from "../../ui/controls.tsx";
import { usePresence } from "../../ui/presence.ts";
import { requestLeaveBottom } from "../conversation/scroll-bus.ts";
import { onStudioCommand } from "../palette/studio-command.ts";
import { holdLanding } from "./landing.ts";

const ALL = "studio-find";
const CURRENT = "studio-find-current";
/** 对话变动后多久重找一次（流式输出时每帧都在变）。 */
const RESCAN_MS = 200;

interface Found {
  hits: readonly Range[];
  /** 当前匹配；没有匹配时 -1。 */
  index: number;
}

const NOTHING: Found = { hits: [], index: -1 };

/** 对话列里看得见的文字节点（按文档顺序）：读屏隐藏的、hidden 的、样式藏起来的不算。 */
function textNodes(root: HTMLElement): Text[] {
  const shown = new Map<Element, boolean>();
  const isShown = (el: Element): boolean => {
    let value = shown.get(el);
    if (value === undefined) {
      value = el.closest('[aria-hidden="true"], [hidden], style, script') === null && el.checkVisibility();
      shown.set(el, value);
    }
    return value;
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (node.nodeValue !== null && node.nodeValue !== "" && parent !== null && isShown(parent))
      nodes.push(node as Text);
  }
  return nodes;
}

/** 所有匹配的 Range：文字节点首尾相接拼成一串找，再把偏移对回各个节点（匹配可以跨节点，如半句加粗）。 */
function findRanges(root: HTMLElement, query: string): Range[] {
  const nodes = textNodes(root);
  const starts: number[] = [];
  let text = "";
  for (const node of nodes) {
    starts.push(text.length);
    text += node.nodeValue;
  }
  const ranges: Range[] = [];
  let at = 0;
  for (const [from, to] of findOffsets(text, query)) {
    while (at + 1 < nodes.length && starts[at + 1]! <= from) at += 1;
    let end = at;
    while (end + 1 < nodes.length && starts[end + 1]! < to) end += 1;
    const range = document.createRange();
    range.setStart(nodes[at]!, from - starts[at]!);
    range.setEnd(nodes[end]!, to - starts[end]!);
    ranges.push(range);
  }
  return ranges;
}

/** 刚输入时从哪个匹配开始：视口顶边以下的第一个；都在上面就是最后一个（顶边按文档顺序递增，二分）。 */
function nearest(scroller: HTMLElement, hits: readonly Range[]): number {
  if (hits.length === 0) return -1;
  const top = scroller.getBoundingClientRect().top;
  let lo = 0;
  let hi = hits.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (hits[mid]!.getBoundingClientRect().top >= top) {
      found = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  return found === -1 ? hits.length - 1 : found;
}

/** 匹配在被夹紧的输出里、又落在露出的那几行外面：点那块的展开按钮。 */
function expandClamp(range: Range): void {
  const clip = range.startContainer.parentElement?.closest<HTMLElement>('[data-clip="collapsed"]');
  if (clip === null || clip === undefined) return;
  const box = clip.getBoundingClientRect();
  const rect = range.getBoundingClientRect();
  if (rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1) return;
  clip.parentElement?.querySelector<HTMLButtonElement>(":scope > .tsp-more")?.click();
}

function sameStart(a: Range, b: Range): boolean {
  return a.startContainer === b.startContainer && a.startOffset === b.startOffset;
}

export function ConversationFind({
  taskId,
  scroller,
  column,
}: {
  taskId: TaskId;
  scroller: RefObject<HTMLElement | null>;
  column: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>(NOTHING);
  const foundRef = useRef(found);
  foundRef.current = found;
  /** 每次输入、翻页加一：只有这时才滚到当前匹配（流式重找不滚）。 */
  const [jump, setJump] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const stopHold = useRef<(() => void) | null>(null);
  /** 每次打开命令加一：挂上之后把焦点放进查找框并全选（命令来时查找条可能还没挂上）。 */
  const [summoned, setSummoned] = useState(0);
  /** 已经处理过的那一次：切走再切回来（Activity 重挂 effect）时不再抢焦点。 */
  const focusedFor = useRef(0);

  useEffect(
    () =>
      onStudioCommand((command) => {
        if (command !== "find") return;
        const active = document.activeElement;
        if (active instanceof HTMLElement && !bar.current?.contains(active)) back.current = active;
        setOpen(true);
        setSummoned((n) => n + 1);
      }),
    [],
  );

  useEffect(() => {
    if (summoned === focusedFor.current) return;
    focusedFor.current = summoned;
    field.current?.focus();
    field.current?.select();
  }, [summoned]);

  // 找：输入变了马上找并跳到最近的一个；对话变了合批重找，当前匹配还在就留着它。关着时不动（退出动画里计数不变）。
  useEffect(() => {
    const root = column.current;
    const el = scroller.current;
    if (!open) return;
    if (root === null || el === null || query === "") {
      setFound(NOTHING);
      return;
    }
    const first = findRanges(root, query);
    setFound({ hits: first, index: nearest(el, first) });
    setJump((n) => n + 1);
    let timer = 0;
    const rescan = () => {
      timer = 0;
      const previous = foundRef.current;
      const current = previous.hits[previous.index];
      const hits = findRanges(root, query);
      let index = current === undefined ? -1 : hits.findIndex((range) => sameStart(range, current));
      if (index === -1 && hits.length > 0) index = Math.min(Math.max(previous.index, 0), hits.length - 1);
      setFound({ hits, index });
    };
    const observer = new MutationObserver(() => {
      if (timer === 0) timer = window.setTimeout(rescan, RESCAN_MS);
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [open, query, column, scroller]);

  // 高亮：全部一种颜色，当前的另一种（优先级高，盖在上面）。
  useEffect(() => {
    const current = found.hits[found.index];
    if (!open || current === undefined) return;
    CSS.highlights.set(ALL, new Highlight(...found.hits));
    const mark = new Highlight(current);
    mark.priority = 1;
    CSS.highlights.set(CURRENT, mark);
    return () => {
      CSS.highlights.delete(ALL);
      CSS.highlights.delete(CURRENT);
    };
  }, [open, found]);

  // 滚到当前匹配：已经在视口里（避开上面的查找条和底边的淡出）就不动，否则放到视口上 1/3 处。
  useEffect(() => {
    const el = scroller.current;
    const { hits, index } = foundRef.current;
    const range = hits[index];
    if (jump === 0 || el === null || range === undefined) return;
    expandClamp(range);
    const place = () => {
      if (!range.startContainer.isConnected) return;
      const box = el.getBoundingClientRect();
      const rect = range.getBoundingClientRect();
      const barBottom = bar.current?.getBoundingClientRect().bottom ?? box.top;
      if (rect.top >= barBottom && rect.bottom <= box.bottom - 48) return;
      el.scrollTop += rect.top - (box.top + box.height / 3);
    };
    stopHold.current?.();
    requestLeaveBottom(taskId);
    place();
    stopHold.current = holdLanding(el, place);
  }, [jump, taskId, scroller]);

  useEffect(() => () => stopHold.current?.(), []);

  const presence = usePresence(open, "pop");
  if (!presence.mounted) return null;

  const total = found.hits.length;
  const go = (delta: 1 | -1) => {
    if (total === 0) return;
    setFound({ hits: found.hits, index: (found.index + delta + total) % total });
    setJump((n) => n + 1);
  };
  const close = () => {
    setOpen(false);
    const target = back.current;
    back.current = null;
    if (target?.isConnected) target.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      go(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  return (
    <div ref={bar} className="tsp-find" role="search" data-testid="conversation-find" {...presence.exitProps}>
      <TextField
        ref={field}
        size="sm"
        width={220}
        value={query}
        onChange={setQuery}
        placeholder={t("tsp.find")}
        aria-label={t("tsp.find")}
        invalid={query !== "" && total === 0}
        leading={<Search size={14} />}
        trailing={
          query !== "" && (
            <span className="ui-affix tsp-find-count" data-testid="conversation-find-count">
              {`${found.index + 1}/${total}`}
            </span>
          )
        }
        testId="conversation-find-input"
        onKeyDown={onKeyDown}
      />
      <IconButton
        label={t("tsp.findPrev")}
        tip={`${t("tsp.findPrev")} (Shift Enter)`}
        disabled={total === 0}
        onClick={() => go(-1)}
        testId="conversation-find-prev"
      >
        <ChevronUp size={14} />
      </IconButton>
      <IconButton
        label={t("tsp.findNext")}
        tip={`${t("tsp.findNext")} (Enter)`}
        disabled={total === 0}
        onClick={() => go(1)}
        testId="conversation-find-next"
      >
        <ChevronDown size={14} />
      </IconButton>
      <IconButton label={t("tsp.findClose")} tip={`${t("tsp.findClose")} (Esc)`} onClick={close}>
        <Close size={14} />
      </IconButton>
    </div>
  );
}
