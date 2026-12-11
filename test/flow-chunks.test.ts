import { describe, expect, test } from "vitest";
import { chunkFlow, type FlowItem } from "../src/shared/tsp/flow-chunks.ts";

const items = (keys: string): FlowItem[] => [...keys].map((key) => ({ key, standalone: key === key.toUpperCase() }));
/** 段写成 "abc|U|de"：小写是块（同一段连写），大写是独立项。 */
const show = (list: FlowItem[], starts: ReadonlySet<string>, size: number) => {
  const flow = chunkFlow(list, starts, size);
  const text = flow.segments
    .map((segment) =>
      segment.kind === "item"
        ? list[segment.index]!.key
        : list
            .slice(segment.from, segment.to)
            .map((item) => item.key)
            .join(""),
    )
    .join("|");
  return { text, starts: flow.starts };
};

describe("chunkFlow", () => {
  test("满了另起一段，独立项单独成项、断开前后两段", () => {
    expect(show(items("abcdeUfg"), new Set(), 2).text).toBe("ab|cd|e|U|fg");
  });

  test("往末尾追加只进最后一段，前面的段不变", () => {
    const first = show(items("abc"), new Set(), 2);
    expect(first.text).toBe("ab|c");
    expect(show(items("abcd"), first.starts, 2).text).toBe("ab|cd");
  });

  test("中间插块并进所在的段，后面的段边界不动（块不换父元素）", () => {
    const first = show(items("abcd"), new Set(), 2);
    expect(first.text).toBe("ab|cd");
    expect(show(items("axbcd"), first.starts, 2).text).toBe("ax|b|cd");
  });

  test("中间删块不挪后面的边界；删掉段首时下一个块接着当段首", () => {
    const first = show(items("abcdef"), new Set(), 2);
    expect(show(items("acdef"), first.starts, 2).text).toBe("a|cd|ef");
    expect(show(items("abdef"), first.starts, 2).text).toBe("ab|d|ef");
  });
});
