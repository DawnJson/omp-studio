// 数据类节点：kv、table、tree、badge、kbd、icon、image（规范 Data）。
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { markHeight, piWidth } from "../../../../../shared/ui/pixel-pi.ts";
import type { TspText, TspTableColumn, TspTreeNode } from "../../../../../shared/tsp/tsp.generated.ts";
import { isRecord } from "../../../../../shared/type-guards.ts";
import { documentFigureSignature, parseFigureId } from "../../../../../shared/tsp/figures.ts";
import type { TaskId } from "../../../../../shared/ipc.ts";
import { useTaskValue } from "../../../store/index.ts";
import { useT } from "../../../i18n/use-t.ts";
import { ChevronRight } from "../../../icons.tsx";
import { themedSvgUrl, useFigurePalette } from "../../../markdown/figure-palette.ts";
import { PiMark } from "../../../ui/PiMark.tsx";
import { columnChars, columnTrack } from "../../../../../shared/tsp/table-layout.ts";
import { extentToCss, keycapLabel } from "../fmt.ts";
import { TspIcon } from "../icons.tsx";
import { nodeDomProps } from "../node-dom.ts";
import type { NodeProps } from "../node-props.ts";
import { labels } from "../labels.ts";
import { asArray, asString } from "../props-util.ts";
import { plainText, TspSpans } from "../spans.tsx";
import { TspChildren } from "../TspChildren.tsx";
import { peekTspBlob, peekTspNode, useTspBlob, type TspImage } from "../tsp-store.ts";
import { peekFigureSource, useFigureSource } from "../figure-source-store.ts";
import { useReducedMotion } from "../use-clock.ts";
import { openZoom } from "../zoom-store.ts";
import { MeterView } from "./motion.tsx";

// ───────── kv ─────────

export function Kv(props: NodeProps) {
  const items = asArray(props.node.p.items).filter(isRecord);
  const inline = props.node.p.layout === "inline";
  return (
    <div {...nodeDomProps(props, "tsp-kv", { className: inline ? "inline" : undefined })}>
      {items.map((item, index) => (
        <div key={index} className={index === 0 ? "tsp-kv-item first" : "tsp-kv-item"}>
          {inline && index > 0 && (
            <span className="tsp-kv-sep" aria-hidden="true">
              ·
            </span>
          )}
          <div className="tsp-kv-k">
            <TspSpans text={item.k as TspText | undefined} />
          </div>
          <div className="tsp-kv-v">
            <TspSpans text={item.v as TspText | undefined} />
          </div>
        </div>
      ))}
    </div>
  );
}

// ───────── table ─────────

type Cell = TspText | { meter: Record<string, unknown> } | undefined;

function cellText(cell: Cell): string {
  if (cell === undefined || (typeof cell === "object" && !Array.isArray(cell) && "meter" in cell)) return "";
  return plainText(cell as TspText);
}

/** 一列里最长单元格（含表头）的字数，给藏列和列轨道下限共用。 */
function charsOf(col: TspTableColumn, rows: readonly { cells: Readonly<Record<string, unknown>> }[]): number {
  return columnChars(
    col.head === undefined ? null : plainText(col.head),
    rows.map((row) => {
      const cell = row.cells[col.id];
      return cell === undefined ? null : cellText(cell as Cell);
    }),
    8,
  );
}

/** 按优先级藏列：估算每列自然宽度（字数 × 字宽 + 14px 内边距），装不下就先藏 priority 最低（同级藏最右）的。 */
function visibleColumns(
  cols: readonly TspTableColumn[],
  rows: readonly { cells: Readonly<Record<string, unknown>> }[],
  width: number,
  charWidth: number,
): Set<string> {
  const natural = (col: TspTableColumn): number =>
    Math.min(col.grow ? 24 : Number.POSITIVE_INFINITY, charsOf(col, rows)) * charWidth + 14;
  const shown = [...cols];
  let total = shown.reduce((sum, col) => sum + natural(col), 0);
  while (shown.length > 1 && total > width) {
    let drop = 0;
    shown.forEach((col, i) => {
      const a = col.priority ?? 0;
      const b = shown[drop]!.priority ?? 0;
      if (a < b || (a === b && i > drop)) drop = i;
    });
    total -= natural(shown[drop]!);
    shown.splice(drop, 1);
  }
  return new Set(shown.map((col) => col.id));
}

export function Table(props: NodeProps) {
  // 量列宽的 layout effect 依赖这两个数组：每次渲染都新建的话，effect 每次都重跑、setShown 新 Set 又触发渲染，
  // 死循环到 React 报 #185 把整棵树卸掉（窗口只剩毛玻璃，2026-11-03）。只在节点属性换了时重建。
  const colsProp = props.node.p.cols;
  const rowsProp = props.node.p.rows;
  const cols = useMemo(() => asArray(colsProp).filter(isRecord) as unknown as TspTableColumn[], [colsProp]);
  const rows = useMemo(
    () => asArray(rowsProp).filter(isRecord) as unknown as { id: string; cells: Record<string, unknown> }[],
    [rowsProp],
  );
  const root = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Set<string> | null>(null);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = (): void => {
      const cw = Number.parseFloat(getComputedStyle(el).getPropertyValue("--tsp-cw")) || 7.8;
      setShown(visibleColumns(cols, rows, el.clientWidth, cw));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [cols, rows]);

  const visible = cols.filter((col) => shown === null || shown.has(col.id));
  const hasHead = visible.some((col) => col.head !== undefined && plainText(col.head) !== "");
  const template = visible.map((col) => columnTrack(col.grow, charsOf(col, rows))).join(" ");
  const align = (col: TspTableColumn): string =>
    col.align === "end" || col.align === "center" ? ` ta-${col.align}` : "";
  return (
    <div {...nodeDomProps(props, "tsp-table")} ref={root}>
      <div className="tsp-tbl" role="table" style={{ gridTemplateColumns: template }}>
        {hasHead &&
          visible.map((col) => (
            <div key={`h:${col.id}`} className={`tsp-tbl-h${align(col)}`} role="columnheader">
              <TspSpans text={col.head} />
            </div>
          ))}
        {rows.map((row, r) =>
          visible.map((col) => {
            const cell = row.cells[col.id] as Cell;
            const last = r === rows.length - 1 ? " last" : "";
            if (isRecord(cell) && isRecord(cell.meter)) {
              return (
                <div key={`${row.id}:${col.id}`} className={`tsp-tbl-c meter${last}`} role="cell">
                  <MeterView p={cell.meter} />
                </div>
              );
            }
            return (
              <div
                key={`${row.id}:${col.id}`}
                className={`tsp-tbl-c${align(col)}${last}${col.truncate === "start" ? " trunc-start" : ""}`}
                role="cell"
              >
                <TspSpans text={cell as TspText | undefined} />
              </div>
            );
          }),
        )}
      </div>
    </div>
  );
}

// ───────── tree ─────────

interface OpenEntry {
  prop: boolean;
  value: boolean;
}

function TreeItems({
  items,
  depth,
  open,
  toggle,
}: {
  items: readonly TspTreeNode[];
  depth: number;
  open: (item: TspTreeNode) => boolean;
  toggle: (item: TspTreeNode) => void;
}) {
  const t = useT();
  return (
    <>
      {items.map((item) => {
        const kids = item.children?.length ? item.children : null;
        const isOpen = kids !== null && open(item);
        return (
          <div
            key={item.id}
            className={isOpen || kids === null ? "tsp-tree-node" : "tsp-tree-node shut"}
            role="treeitem"
            aria-expanded={kids === null ? undefined : isOpen}
          >
            <div
              className={kids === null ? "tsp-tree-row leaf" : "tsp-tree-row"}
              style={{ "--d": depth } as CSSProperties}
            >
              <button
                type="button"
                className="tsp-tree-tw"
                tabIndex={kids === null ? -1 : 0}
                aria-label={isOpen ? t("common.close") : t("common.expand")}
                onClick={() => kids !== null && toggle(item)}
              >
                {kids !== null && <ChevronRight size={12} className={isOpen ? "open" : undefined} />}
              </button>
              <span className="tsp-tree-ic">
                <TspIcon name={item.icon} />
              </span>
              <div className="tsp-tree-lbl">
                <TspSpans text={item.label} />
              </div>
            </div>
            {isOpen && kids !== null && (
              <div className="tsp-tree-kids" role="group">
                <TreeItems items={kids} depth={depth + 1} open={open} toggle={toggle} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function Tree(props: NodeProps) {
  const { node, ctx } = props;
  const nodes = asArray(node.p.nodes).filter(isRecord) as unknown as TspTreeNode[];
  // 本地展开状态（规范：点箭头立刻生效，记在 item id 上，直到程序发来一个不同的 open 才被覆盖）。
  const [local, setLocal] = useState<Readonly<Record<string, OpenEntry>>>({});
  const open = (item: TspTreeNode): boolean => {
    const entry = local[item.id];
    const prop = item.open === true;
    return entry !== undefined && entry.prop === prop ? entry.value : prop;
  };
  const toggle = (item: TspTreeNode): void => {
    const next = !open(item);
    setLocal((prev) => ({ ...prev, [item.id]: { prop: item.open === true, value: next } }));
    ctx.send({ ev: "toggle", sf: ctx.sf, id: node.id, key: item.id, collapsed: !next });
  };
  return (
    <div {...nodeDomProps(props, "tsp-tree")} role="tree">
      <TreeItems items={nodes} depth={0} open={open} toggle={toggle} />
    </div>
  );
}

// ───────── badge / kbd / icon ─────────

export function Badge(props: NodeProps) {
  return <span {...nodeDomProps(props, "tsp-badge")}>{asString(props.node.p.text) ?? ""}</span>;
}

export function Kbd(props: NodeProps) {
  const keys = asArray(props.node.p.keys).filter((key): key is string => typeof key === "string");
  const spoken = typeof props.node.p.aria === "string" ? undefined : keys.join(" ");
  return (
    <span {...nodeDomProps(props, "tsp-kbd")} role={spoken ? "img" : undefined} aria-label={spoken}>
      {keys.map((key, index) => (
        <kbd key={index} className="tsp-key">
          {keycapLabel(key)}
        </kbd>
      ))}
    </span>
  );
}

export function Icon(props: NodeProps) {
  const dom = nodeDomProps(props, "tsp-icon");
  // 带点击动作的图标（复制 / 回退）当按钮用：能 Tab 到，回车和空格触发点击。
  if (dom.onClick !== undefined) {
    return (
      <span
        {...dom}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.currentTarget.click();
        }}
      >
        <TspIcon name={asString(props.node.p.name)} />
      </span>
    );
  }
  return (
    <span {...dom} aria-hidden={typeof props.node.p.aria === "string" ? undefined : true}>
      <TspIcon name={asString(props.node.p.name)} />
    </span>
  );
}

// ───────── image ─────────

// 位图的 src 是 tsp-store 为每个 blob 建的 object URL（`blob:`，镜像释放时 revoke）；SVG 按当前主题换好颜色再给 <img>（TspImage）。
function imageSrc(image: TspImage, palette: Readonly<Record<string, string>>): string {
  return image.kind === "svg" ? themedSvgUrl(image.svg, palette) : image.url;
}

/**
 * 回复里的 ```svg 图（role `omp.figure.svg`）：omp 发的是按它自己主题栅格化的 PNG，这里算出它在会话文件里的签名
 * （shared/tsp/figures.ts），拿到源码就按 studio 的主题画。认不出的节点为 null。
 */
function figureKey(taskId: TaskId, sf: string, node: NodeProps["node"]): { signature: string; ordinal: number } | null {
  if (node.p.role !== "omp.figure.svg" || node.parent === null) return null;
  const figure = parseFigureId(node.id);
  const parent = peekTspNode(taskId, sf, node.parent);
  if (figure === null || parent === null) return null;
  const signature = documentFigureSignature(figure, parent.c, (id) => {
    const sibling = peekTspNode(taskId, sf, id);
    return sibling?.k === "md" ? (asString(sibling.p.text) ?? "") : null;
  });
  return { signature, ordinal: figure.ordinal };
}

export function Image(props: NodeProps) {
  const { node, ctx } = props;
  const p = node.p;
  const blob = useTspBlob(ctx.taskId, asString(p.blob));
  const palette = useFigurePalette();
  const alt = asString(p.alt) ?? "";
  // 图后面的文字在流式中还在长：一轮结束时再算一次签名（这时回复也写进了会话文件）。
  const turnEnd = useTaskValue(ctx.taskId, (task) => task?.lastTurn?.endedAt ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const figure = useMemo(() => figureKey(ctx.taskId, ctx.sf, node), [ctx.taskId, ctx.sf, node, turnEnd]);
  const figureSvg = useFigureSource(ctx.taskId, figure?.signature ?? null, figure?.ordinal ?? 0);
  // 换成 studio 画的图时用 svg 自己的尺寸（viewBox），不用 omp 栅格化的像素尺寸。
  const w = figureSvg === null && typeof p.w === "number" && p.w > 0 ? p.w : undefined;
  const h = figureSvg === null && typeof p.h === "number" && p.h > 0 ? p.h : undefined;
  const maxH = extentToCss(isRecord(p.max) ? p.max.h : undefined, "h");
  const src = useMemo(
    () => (figureSvg !== null ? themedSvgUrl(figureSvg, palette) : blob === null ? null : imageSrc(blob, palette)),
    [figureSvg, blob, palette],
  );
  const reduced = useReducedMotion();
  const missing =
    p.builtin !== "omp" && figureSvg === null && (src === null || !(blob?.mime ?? "").startsWith("image/"));

  // zoom：同一个父节点下的 blob 图一起翻。
  const zoom = (): void => {
    if (src === null) return;
    const parent = node.parent === null ? null : peekTspNode(ctx.taskId, ctx.sf, node.parent);
    const frame = (id: string) => `.tsp-image[data-id="${CSS.escape(id)}"] .tsp-img-frame`;
    const items: { src: string; alt: string; thumb: string }[] = [];
    for (const id of parent?.c ?? [node.id]) {
      const sibling = peekTspNode(ctx.taskId, ctx.sf, id);
      if (sibling?.k !== "image") continue;
      const key = figureKey(ctx.taskId, ctx.sf, sibling);
      const svg = key === null ? null : peekFigureSource(ctx.taskId, key.signature, key.ordinal);
      const siblingBlob = peekTspBlob(ctx.taskId, asString(sibling.p.blob));
      const siblingAlt = asString(sibling.p.alt) ?? "";
      if (svg !== null) items.push({ src: themedSvgUrl(svg, palette), alt: siblingAlt, thumb: frame(id) });
      else if (siblingBlob && (siblingBlob.mime ?? "").startsWith("image/"))
        items.push({ src: imageSrc(siblingBlob, palette), alt: siblingAlt, thumb: frame(id) });
    }
    const index = items.findIndex((item) => item.thumb === frame(node.id));
    openZoom(index >= 0 ? items : [{ src, alt, thumb: frame(node.id) }], Math.max(index, 0), reduced);
  };

  const dom = nodeDomProps(props, "tsp-image", {
    className: p.builtin === "omp" ? "builtin" : missing ? "missing" : "zoom",
    style: { overflow: "visible" },
    own: { zoom },
  });
  // 默认的点击是 zoom；节点自己有 click 动作时用它的。
  if (!dom.onClick && !missing && p.builtin !== "omp") dom.onClick = zoom;

  let picture;
  if (p.builtin === "omp") {
    picture = (
      <svg
        viewBox={`0 0 ${piWidth} ${markHeight}`}
        width={w === undefined ? 56 : Math.round(w / 2.25)}
        shapeRendering="crispEdges"
        role="img"
        aria-label={alt}
      >
        <PiMark />
      </svg>
    );
  } else if (missing) {
    picture = (
      <div
        className="tsp-img-card"
        role="img"
        aria-busy={blob === null}
        title={blob === null ? labels.imageNotArrived : labels.imageUnavailable}
        aria-label={alt}
      >
        <TspIcon name="image" />
        <span className="tsp-img-alt">{alt || (blob === null ? labels.imageLoading : labels.imageUnavailable)}</span>
      </div>
    );
  } else {
    picture = (
      <img
        className="tsp-img-frame"
        data-testid="tsp-img-frame"
        src={src ?? undefined}
        alt={alt}
        width={w}
        height={h}
        style={{ maxHeight: maxH }}
        draggable={false}
      />
    );
  }
  return (
    <div {...dom}>
      {picture}
      {node.c.length > 0 && (
        <div className="tsp-img-over">
          <TspChildren {...props} />
        </div>
      )}
    </div>
  );
}
