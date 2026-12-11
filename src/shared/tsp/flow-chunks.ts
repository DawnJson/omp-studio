// 对话区 main 的分段（docs/architecture/conversation.md「对话区」）：连着的顶层块每至多 `size` 个包进一段（`.tsp-chunk`），
// 段整体 content-visibility: auto。长对话里离屏的是几十段而不是上千个块：浏览器每帧算可见性、预绘制、合成的对象少一个数量级
// （2026-12-11 实测，1453 个块的对话流式时每帧 13.8 → 7ms，往上滚 34.5 → 14ms）。纯函数。
//
// 段的边界要稳：块换了父元素 React 就要重挂载。所以记下每段第一个块的 key（`starts`），下次照着切：往末尾追加只进最后一段；
// 中间删块不动边界；中间插块并进它所在的段，段满了从下一个块起新开一段（最多重挂载这一段剩下的块）。
// 独立项（用户消息）不进段：气泡上方的悬停按钮行在块外，段的 paint 包含会把它裁掉；对话线也要直接读它们的位置。

export interface FlowItem {
  key: string;
  /** 不进段，自己作为列的直接子元素。 */
  standalone: boolean;
}

export type FlowSegment =
  | { kind: "item"; index: number }
  /** items[from, to) 一段；key 是段里第一个块的 key。 */
  | { kind: "chunk"; key: string; from: number; to: number };

export function chunkFlow(
  items: readonly FlowItem[],
  starts: ReadonlySet<string>,
  size: number,
): { segments: FlowSegment[]; starts: Set<string> } {
  const segments: FlowSegment[] = [];
  const next = new Set<string>();
  let open: Extract<FlowSegment, { kind: "chunk" }> | null = null;
  items.forEach((item, index) => {
    if (item.standalone) {
      open = null;
      segments.push({ kind: "item", index });
      return;
    }
    if (open === null || starts.has(item.key) || open.to - open.from >= size) {
      open = { kind: "chunk", key: item.key, from: index, to: index + 1 };
      segments.push(open);
      next.add(item.key);
      return;
    }
    open.to = index + 1;
  });
  return { segments, starts: next };
}
