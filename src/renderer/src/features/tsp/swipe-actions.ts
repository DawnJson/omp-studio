// 节点的 `actions.swipe`（规范 TspCommonProps.actions.swipe）：指针拖动节点，节点跟着走并倾斜；松手时越过阈值、
// 且那一侧有动作，就朝那边飞出去，然后执行动作（同点击，一般是发 `action` 事件）；不到阈值弹回原位。没有动作的一侧拖不出去。
// 拖动中元素上有 data-swipe=<方向>、CSS 变量 --swipe-p（0–1，离阈值多近），样式据此显示"是 / 否"之类的戳记（interactive.css）。
// 只改元素的 style / dataset，不走 React 状态：拖动每一帧不重绘；动作发出后 omp 删掉这个节点，元素随之卸载。
import type { PointerEvent as ReactPointerEvent } from "react";
import { isRecord } from "../../../../shared/type-guards.ts";

type SwipeSide = "left" | "right" | "up" | "down";

/** 节点的 `actions.swipe` 里每个方向的动作名；没有任何方向时返回 null。 */
export function swipeActions(actions: unknown): Partial<Record<SwipeSide, string>> | null {
  const swipe = isRecord(actions) ? actions.swipe : undefined;
  if (!isRecord(swipe)) return null;
  const out: Partial<Record<SwipeSide, string>> = {};
  for (const side of ["left", "right", "up", "down"] as const) {
    const act = swipe[side];
    if (typeof act === "string") out[side] = act;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 位移 → 方向：水平、竖直哪个大按哪个。 */
function swipeSide(dx: number, dy: number): SwipeSide {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "down" : "up";
}

/** 少于这个距离还算点击，不开始拖。 */
const DRAG_START_PX = 6;
const SNAP_MS = 180;
const FLY_MS = 220;
/** 动作发出后节点还在（omp 没接这次动作）就放回原位，免得卡片停在界面外。 */
const RESTORE_MS = 1500;

function reducedMotion(): boolean {
  return (
    document.documentElement.dataset["motion"] === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** 从按钮、输入框、链接上按下不拖（它们自己的点击照常）。 */
function startsOnControl(target: EventTarget | null, root: Element): boolean {
  if (!(target instanceof Element)) return false;
  const control = target.closest(
    "button, input, textarea, select, a[href], [contenteditable=''], [contenteditable='true']",
  );
  return control !== null && root.contains(control);
}

function reset(el: HTMLElement): void {
  el.style.transition = "";
  el.style.transform = "";
  el.style.opacity = "";
  el.style.removeProperty("--swipe-p");
  delete el.dataset["swipe"];
  delete el.dataset["swiping"];
  delete el.dataset["clip"];
}

/** 指针按下：开始跟踪这一次拖动；`run(act)` 在扔出去后执行动作。 */
export function startSwipe(
  event: ReactPointerEvent<HTMLElement>,
  sides: Partial<Record<SwipeSide, string>>,
  run: (act: string) => void,
): void {
  if (event.button !== 0 || !event.isPrimary) return;
  const el = event.currentTarget;
  if (startsOnControl(event.target, el) || el.dataset["swiping"] === "fly") return;
  const pointerId = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  // 越过多远算扔出去：元素宽度的四分之一，不少于 64px、不多于 160px。
  const threshold = Math.min(160, Math.max(64, el.getBoundingClientRect().width / 4));
  let dragging = false;
  let dx = 0;
  let dy = 0;
  const swallow = (c: Event) => c.stopPropagation();

  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    dx = e.clientX - startX;
    dy = e.clientY - startY;
    if (!dragging) {
      if (Math.hypot(dx, dy) < DRAG_START_PX) return;
      dragging = true;
      el.setPointerCapture(pointerId);
      el.dataset["swiping"] = "drag";
      el.dataset["clip"] = "拖动中的卡片伸出对话区";
      el.style.transition = "none";
      window.getSelection()?.removeAllRanges();
    }
    const side = swipeSide(dx, dy);
    const distance = side === "left" || side === "right" ? Math.abs(dx) : Math.abs(dy);
    if (sides[side] !== undefined) {
      el.dataset["swipe"] = side;
      el.style.setProperty("--swipe-p", String(Math.min(1, distance / threshold)));
    } else {
      delete el.dataset["swipe"];
      el.style.removeProperty("--swipe-p");
    }
    const tilt = Math.max(-12, Math.min(12, dx / 20));
    el.style.transform = `translate(${dx}px, ${dy}px) rotate(${tilt}deg)`;
  };

  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", end);
    el.removeEventListener("pointercancel", end);
    if (!dragging) return;
    if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
    // 拖完松手时浏览器还会补一个 click：吞掉，不让卡片里可点的东西被触发。
    el.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => el.removeEventListener("click", swallow, { capture: true }), 0);
    const side = swipeSide(dx, dy);
    const distance = side === "left" || side === "right" ? Math.abs(dx) : Math.abs(dy);
    const act = sides[side];
    if (e.type === "pointerup" && act !== undefined && distance >= threshold) {
      fly(el, side, dx, dy, () => run(act));
      return;
    }
    if (reducedMotion()) {
      reset(el);
      return;
    }
    el.style.transition = `transform ${SNAP_MS}ms ease-out`;
    el.style.transform = "";
    el.style.removeProperty("--swipe-p");
    delete el.dataset["swipe"];
    setTimeout(() => {
      if (el.dataset["swiping"] === "drag") reset(el);
    }, SNAP_MS);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

function fly(el: HTMLElement, side: SwipeSide, dx: number, dy: number, run: () => void): void {
  el.dataset["swiping"] = "fly";
  el.style.setProperty("--swipe-p", "1");
  const done = () => {
    run();
    setTimeout(() => {
      if (el.isConnected) reset(el);
    }, RESTORE_MS);
  };
  if (reducedMotion()) {
    done();
    return;
  }
  const far = Math.max(window.innerWidth, window.innerHeight);
  const x = side === "left" ? -far : side === "right" ? far : dx;
  const y = side === "up" ? -far : side === "down" ? far : dy;
  const tilt = side === "left" ? -20 : side === "right" ? 20 : 0;
  el.style.transition = `transform ${FLY_MS}ms ease-in, opacity ${FLY_MS}ms ease-in`;
  el.style.transform = `translate(${x}px, ${y}px) rotate(${tilt}deg)`;
  el.style.opacity = "0";
  setTimeout(done, FLY_MS);
}
