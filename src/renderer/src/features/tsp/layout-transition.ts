// 规范的布局过渡（TspCommonProps.transition / transitionMs / motionKey）：带 `transition: "layout"` 的节点是过渡容器，
// 它里面带 `motionKey` 的后代（最近的那个容器算它的）在一次更新后挪位置、变大小时从旧位置滑过去，新出现的 key 淡入，消失的 key 淡出；
// 同一个 key 换了元素（折起的题和打开的题）当成同一个东西挪动、变大，不是一个出一个进。默认 200 ms，最多 1000 ms，0 直接跳；减少动效时不做。
//
// 节点各自订阅、各自重画，容器不会因为后代变化而重画，所以不在 React 里做：对话区根上一个 MutationObserver，DOM 变了就找出受影响的容器，
// 量一遍带 key 的后代（相对容器左上角），和上次量的比，用 Web Animations 做 FLIP（位移 + 变大时用 clip-path 从旧大小展开；变小直接收）。
// 淡出用克隆的"残影"：元素被 React 删掉后还留着最后的样子，复制一份绝对定位放回旧位置淡出，再删掉。
// 容器第一次出现只记位置不动画（出现本身的动效归各自组件）。设置页盖着（data-parked，不画）时位置不可靠，揭开后重新记。
/** 残影的标记：测量时跳过，增删它不算 DOM 变化。 */
const TSP_MOTION_GHOST = "data-motion-ghost";
const CONTAINER = '[data-transition="layout"]';
const KEYED = "[data-motion-key]";
const DEFAULT_MS = 200;
const MAX_MS = 1000;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Entry {
  el: HTMLElement;
  /** 布局位置（扣掉进行中的位移动画）。 */
  box: Box;
}

interface Snapshot {
  epoch: number;
  entries: Map<string, Entry>;
}

const snapshots = new WeakMap<HTMLElement, Snapshot>();
const running = new WeakMap<HTMLElement, Animation>();

function reducedMotion(): boolean {
  return (
    document.documentElement.dataset["motion"] === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function duration(container: HTMLElement): number {
  const ms = Number(container.dataset["transitionMs"] ?? DEFAULT_MS);
  return Number.isFinite(ms) ? Math.min(MAX_MS, Math.max(0, ms)) : DEFAULT_MS;
}

/** 元素当前的位移（进行中的 FLIP 动画），量布局位置时扣掉。 */
function currentShift(el: HTMLElement): { x: number; y: number } {
  if (running.get(el)?.playState !== "running") return { x: 0, y: 0 };
  const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
  return { x: matrix.e, y: matrix.f };
}

/** 容器里归它管的带 key 后代（嵌套容器里的归嵌套容器，残影不算）。 */
function measure(container: HTMLElement): Map<string, Entry & { visual: Box }> {
  const origin = container.getBoundingClientRect();
  const out = new Map<string, Entry & { visual: Box }>();
  for (const el of container.querySelectorAll<HTMLElement>(KEYED)) {
    if (el.parentElement?.closest(CONTAINER) !== container || el.closest(`[${TSP_MOTION_GHOST}]`) !== null) continue;
    const key = el.dataset["motionKey"]!;
    const rect = el.getBoundingClientRect();
    const shift = currentShift(el);
    const visual = { x: rect.left - origin.left, y: rect.top - origin.top, w: rect.width, h: rect.height };
    out.set(key, { el, visual, box: { ...visual, x: visual.x - shift.x, y: visual.y - shift.y } });
  }
  return out;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
const same = (a: Box, b: Box) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

function glide(el: HTMLElement, from: Box, to: Box, ms: number): void {
  running.get(el)?.cancel();
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  const right = Math.max(0, to.w - from.w);
  const bottom = Math.max(0, to.h - from.h);
  const clip = right > 0.5 || bottom > 0.5;
  if (near(dx, 0) && near(dy, 0) && !clip) return;
  const animation = el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px)`, ...(clip ? { clipPath: `inset(0 ${right}px ${bottom}px 0)` } : {}) },
      { transform: "none", ...(clip ? { clipPath: "inset(0 0 0 0)" } : {}) },
    ],
    { duration: ms, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  );
  running.set(el, animation);
}

function fadeIn(el: HTMLElement, ms: number): void {
  running.get(el)?.cancel();
  running.set(el, el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: "ease-out" }));
}

/** 消失的 key：复制它最后的样子放回旧位置淡出。 */
function fadeOut(container: HTMLElement, entry: Entry, ms: number): void {
  const ghost = entry.el.cloneNode(true) as HTMLElement;
  for (const el of [ghost, ...ghost.querySelectorAll<HTMLElement>("[id], [data-id], [data-testid]")]) {
    el.removeAttribute("id");
    el.removeAttribute("data-id");
    el.removeAttribute("data-testid");
  }
  ghost.setAttribute(TSP_MOTION_GHOST, "");
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("data-clip", "淡出中的残影");
  ghost.inert = true;
  Object.assign(ghost.style, {
    position: "absolute",
    left: `${entry.box.x}px`,
    top: `${entry.box.y}px`,
    width: `${entry.box.w}px`,
    height: `${entry.box.h}px`,
    margin: "0",
    pointerEvents: "none",
    transform: "",
  });
  container.append(ghost);
  const animation = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-in" });
  void animation.finished.then(
    () => ghost.remove(),
    () => ghost.remove(),
  );
}

/** 对话区根上的布局过渡；返回停止函数。 */
export function watchLayoutTransitions(root: HTMLElement): () => void {
  let epoch = 0;

  const settle = (container: HTMLElement, animate: boolean) => {
    const before = snapshots.get(container);
    const after = measure(container);
    snapshots.set(container, { epoch, entries: new Map([...after].map(([key, { el, box }]) => [key, { el, box }])) });
    const ms = duration(container);
    if (!animate || before === undefined || before.epoch !== epoch || ms === 0 || reducedMotion()) return;
    for (const [key, entry] of after) {
      const old = before.entries.get(key);
      if (old === undefined) fadeIn(entry.el, ms);
      else if (old.el !== entry.el || !same(old.box, entry.box)) {
        const animating = running.get(entry.el)?.playState === "running";
        glide(entry.el, animating ? entry.visual : old.box, entry.box, ms);
      }
    }
    for (const [key, old] of before.entries) {
      if (!after.has(key) && !old.el.isConnected) fadeOut(container, old, ms);
    }
  };

  const resize = new ResizeObserver((records) => {
    for (const record of records) {
      const container = record.target as HTMLElement;
      if (container.isConnected && root.dataset["parked"] === undefined) settle(container, false);
    }
  });
  const adopt = (container: HTMLElement) => {
    if (snapshots.get(container)?.epoch === epoch) return;
    resize.observe(container);
    settle(container, false);
  };
  const isGhost = (node: Node) => node instanceof Element && node.hasAttribute(TSP_MOTION_GHOST);

  const mutations = new MutationObserver((records) => {
    if (records.some((record) => record.type === "attributes")) epoch += 1;
    if (root.dataset["parked"] !== undefined) return;
    const touched = new Set<HTMLElement>();
    for (const record of records) {
      if (record.type === "attributes") continue;
      if ([...record.addedNodes, ...record.removedNodes].every(isGhost) && record.type === "childList") continue;
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches(CONTAINER)) adopt(node);
        for (const inner of node.querySelectorAll<HTMLElement>(CONTAINER)) adopt(inner);
      }
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      const container = target?.closest<HTMLElement>(CONTAINER);
      if (container && root.contains(container)) touched.add(container);
    }
    for (const container of touched) {
      if (snapshots.get(container)?.epoch === epoch) settle(container, true);
      else adopt(container);
    }
  });
  mutations.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["data-parked"],
  });
  for (const container of root.querySelectorAll<HTMLElement>(CONTAINER)) adopt(container);
  return () => {
    mutations.disconnect();
    resize.disconnect();
  };
}
