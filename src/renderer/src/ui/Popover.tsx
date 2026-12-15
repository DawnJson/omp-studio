// 自胶囊上方弹出的浮层（spec §4.23 Popover，样式 .ui-popover）。外面包一层 .ui-popover-anchor。点外面、Esc 关闭；关闭后焦点回到触发器（`/todo`、`/jobs` 从输入框打开的，焦点就留在输入框）。
// 同一时刻只开一个：新开的浮层会关掉已开的；Esc 只关最上面（最后打开）的一个，并且被消耗，不会再触发"停止"。
// Esc 在焦点于输入框、胶囊或浮层里时都管；焦点在 aria-modal 对话框或 TSP 过程区（那里的 Esc 是写给 omp 的按键）时不管。
// 关闭时先放退出动画再卸载（presence.ts）。
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { floatingChanged } from "./floating.ts";
import { usePresence } from "./presence.ts";

interface PopoverProps {
  open: boolean;
  onClose(): void;
  children: ReactNode;
  width?: number | undefined;
  align?: "start" | "end";
  label: string;
  /** confirm：行内确认（宽 300、最小 280，标题 / 正文 / 按钮用 .ui-pop-*）。 */
  kind?: "confirm" | undefined;
}

/** 浮层离可见区域（最近的裁剪祖先，一般是主区面板）边缘至少留这么多。 */
const edge = 8;

/** 正在展开 / 收起的 Reveal：只在动画那一下裁剪（ui/Reveal.tsx）。 */
const TRANSIENT_CLIP = ".reveal[data-phase] > .reveal-inner";

/**
 * 最近的会裁剪内容的祖先（overflow 不是 visible）；没有就是窗口。
 * 动画中的 Reveal 不算：按它量，向上弹的浮层可用高度是 0，动画放完裁剪没了、尺寸没变，浮层也不再重新摆放，一直只剩阴影（#43）。
 */
function clipRect(el: HTMLElement): DOMRect {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (node.matches(TRANSIENT_CLIP)) continue;
    const style = getComputedStyle(node);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") return node.getBoundingClientRect();
  }
  return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

/**
 * 浮层贴着触发它的元素弹出；放不下时横向挪回可见区域，宽高也不超过它（不会被主区面板裁掉，内容在浮层里滚）。
 * 向上弹出的最高到可见区域顶边，向下弹出的（CSS 的 bottom 是 auto，如 .cp-fetch、.agents-kill 的浮层）最高到底边。
 * 高度只写进 --fit-room，CSS 的 max-height 取它和自己的上限里小的那个（.ui-popover、.slash、.history）：
 * 不动 max-height 本身，重新摆放时不用先清掉再量，浮层里滚到的位置不会被弹回顶上。
 */
function fitInside(el: HTMLElement): void {
  el.style.translate = "";
  const bounds = clipRect(el);
  el.style.maxWidth = `${Math.max(0, bounds.width - 2 * edge)}px`;
  // 要的是写的值（auto），不是 getComputedStyle 给定位元素解析出来的像素值。
  const downward = el.computedStyleMap().get("bottom")?.toString() === "auto";
  el.dataset["side"] = downward ? "bottom" : "top";
  const rect = el.getBoundingClientRect();
  const room = downward ? bounds.bottom - rect.top - edge : rect.bottom - bounds.top - edge;
  el.style.setProperty("--fit-room", `${Math.max(0, Math.floor(room))}px`);
  let dx = 0;
  if (rect.right > bounds.right - edge) dx = bounds.right - edge - rect.right;
  if (rect.left + dx < bounds.left + edge) dx = bounds.left + edge - rect.left;
  if (dx !== 0) el.style.translate = `${Math.round(dx)}px 0`;
}

/**
 * 开着时让 ref 指的浮层一直 fitInside：打开时、浮层或它贴着的父元素尺寸变化时（读取中 -> 有数据、输入框长高）、窗口变化时重新摆放。
 * translate 和进入动画的 transform 互不干扰。Popover 和输入框上方的斜杠 / @ 文件 / Ctrl+R 菜单共用。
 */
export function useFitInside(ref: RefObject<HTMLElement | null>, open: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || el === null) return;
    el.dataset["floating"] = "";
    const fit = () => {
      fitInside(el);
      floatingChanged();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    if (el.parentElement) observer.observe(el.parentElement);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
      delete el.dataset["floating"];
      floatingChanged();
    };
  }, [ref, open]);
}

/** 已打开的浮层，后开的在后面。 */
const openStack: { close(): void }[] = [];

export function Popover({ open, onClose, children, width, align = "start", label, kind }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const presence = usePresence(open);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useFitInside(ref, open);
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement;
    const entry = { close: () => onCloseRef.current() };
    // 拷一份再遍历：close 可能同步触发别的浮层清理，从 openStack 里删掉自己。
    for (const other of openStack.slice()) other.close();
    openStack.push(entry);
    // 卸载时 React 先把 ref.current 清成 null 再跑清理函数，所以在这里先取。
    const root = ref.current;
    const onPointerDown = (event: PointerEvent) => {
      const anchor = ref.current?.parentElement;
      if (event.target instanceof Node && anchor && !anchor.contains(event.target)) onCloseRef.current();
    };
    // 捕获阶段：先于输入框的 Esc（停止）处理；只有最上面的浮层响应。
    const onKeyDown = (event: KeyboardEvent) => {
      const anchor = ref.current?.parentElement;
      if (event.key !== "Escape" || !anchor || openStack.at(-1) !== entry) return;
      const active = document.activeElement;
      const away =
        active instanceof Element && active.closest(`[aria-modal="true"], [data-testid="tsp-view"]`) !== null;
      if (away && !anchor.contains(active)) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      openStack.splice(openStack.indexOf(entry), 1);
      if (
        trigger instanceof HTMLElement &&
        trigger.isConnected &&
        (document.activeElement === document.body || root?.contains(document.activeElement))
      )
        trigger.focus();
    };
  }, [open]);
  if (!presence.mounted) return null;
  return (
    <div
      ref={ref}
      className="ui-popover"
      data-kind={kind}
      role="dialog"
      aria-label={label}
      data-align={align}
      style={width ? { width } : undefined}
      {...presence.exitProps}
    >
      {children}
    </div>
  );
}
