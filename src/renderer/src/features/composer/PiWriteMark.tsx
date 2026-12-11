// 状态行最左边"正在思考"的图标：标志里的像素 π（shared/ui/pixel-pi.ts）按笔画顺序一格格亮起（先横、再左腿、再右腿），
// 写满停一下，再按同样顺序褪掉，循环（2026-10-24 仓库所有者从六个候选里选定，代替原来的立体点阵球）。
// 画在一个 canvas 上，每秒约 30 帧重画一次（每格的不透明度按时间现算），只在帧号变了时画。
// 不用每格一个元素各自做 CSS opacity 动画：合成器虽然接得住，渲染进程每出一帧都要给每个动画元素重算一次样式，
// 流式输出时 26 格占了渲染进程约四分之一的 CPU（2026-12-11 实测）。也不用预先画好的胶片平移：胶片按 CSS 像素缩放，
// 1.25 像素一格的 π 不是糊成一片就是丢列；canvas 按设备像素（device-pixel-content-box）画，格子边缘取整，和原来的盒子一样清楚。
// 减少动效时停在满格的 π，不起计时器。
import { useEffect, useRef } from "react";
import { cellRects, piCells, type PiCell } from "../../../../shared/ui/pixel-pi.ts";
import { useReducedMotion } from "../tsp/use-clock.ts";

/** π 竖着的两条腿以第 6 列为界：左腿在 3–4 列，右腿在 7–8 列。 */
const legSplit = 6;
/** 画布（像素）：π 12×10 放在 13×16 的框里，四周留白和原来的 SVG viewBox（-0.5 -3 13 16）一样。 */
const box = { x: -0.5, y: -3, width: 13, height: 16 } as const;
/** 一整轮：写出 + 停住 + 褪掉。 */
const CYCLE_MS = 2600;
/** 一轮的帧数：每秒约 30 帧（tokens.css 的 --tick-*）。 */
const FRAMES = 78;
/** 每格错开的起点占整轮的比例（前 36% 依次写出）。 */
const STAGGER = 0.36;
/** 淡影的不透明度。 */
const DIM = 0.12;
/** 从整轮的这一刻开始：所有格都已写出、还没开始褪（36%–56% 之间），第 0 帧就是满格的 π。 */
const START = 0.4;

/** 笔画顺序的排序键：横从左到右，然后左腿、右腿各自从上到下（同一行先左后右）。 */
function strokeKey(cell: PiCell): number {
  if (cell.y === 0) return cell.x;
  return 100_000 + (cell.x < legSplit ? 0 : 10_000) + cell.y * 100 + cell.x;
}

const ordered = [...piCells].sort((a, b) => strokeKey(a) - strokeKey(b));

/**
 * 一格在自己这一轮的 phase（0–1）时的不透明度：0–56% 亮，56–60% 分 3 步褪到淡影，60–96% 淡影，96–100% 分 3 步亮回来。
 * 每次变化的那段约 100ms 跳 3 下。
 */
function cellOpacity(phase: number): number {
  const stepped = (from: number, to: number) => Math.floor(((phase - from) / (to - from)) * 3) / 3;
  if (phase < 0.56) return 1;
  if (phase < 0.6) return 1 - (1 - DIM) * stepped(0.56, 0.6);
  if (phase < 0.96) return DIM;
  return DIM + (1 - DIM) * stepped(0.96, 1);
}

/** 画第 frame 帧；width / height 是 canvas 的设备像素。矩形边缘取整到设备像素。 */
function paint(context: CanvasRenderingContext2D, width: number, height: number, frame: number): void {
  const sx = width / box.width;
  const sy = height / box.height;
  const time = START + frame / FRAMES;
  context.clearRect(0, 0, width, height);
  ordered.forEach((cell, index) => {
    context.globalAlpha = cellOpacity((((time - (index / ordered.length) * STAGGER) % 1) + 1) % 1);
    context.fillStyle = cell.color;
    for (const [x, y, w, h] of cellRects(cell)) {
      const left = Math.round((x - box.x) * sx);
      const top = Math.round((y - box.y) * sy);
      context.fillRect(left, top, Math.round((x + w - box.x) * sx) - left, Math.round((y + h - box.y) * sy) - top);
    }
  });
}

export function PiWriteMark({ className }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext("2d")!;
    const start = performance.now();
    let shown = -1;
    const current = () => (reduced ? 0 : Math.floor(((performance.now() - start) / CYCLE_MS) * FRAMES) % FRAMES);
    const draw = () => {
      const frame = current();
      if (frame === shown || element.width === 0) return;
      shown = frame;
      paint(context, element.width, element.height, frame);
    };
    const observer = new ResizeObserver(([entry]) => {
      const size = entry?.devicePixelContentBoxSize[0];
      if (size === undefined) return;
      element.width = size.inlineSize;
      element.height = size.blockSize;
      shown = -1;
      draw();
    });
    observer.observe(element, { box: "device-pixel-content-box" });
    const timer = reduced ? undefined : setInterval(draw, CYCLE_MS / FRAMES);
    return () => {
      observer.disconnect();
      clearInterval(timer);
    };
  }, [reduced]);
  return (
    <span className={className === undefined ? "pi-write" : `pi-write ${className}`} aria-hidden="true">
      <canvas ref={canvas} className="pi-write-box" width={0} height={0} />
    </span>
  );
}
