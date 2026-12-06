import { describe, expect, it } from "vitest";
import { findOffsets } from "../src/shared/ui/find-text.ts";

describe("findOffsets（对话内查找）", () => {
  it("不分大小写，偏移对回原文，按顺序且不重叠", () => {
    expect(findOffsets("Python, python, PYTHON", "python")).toEqual([
      [0, 6],
      [8, 14],
      [16, 22],
    ]);
    expect(findOffsets("aaaa", "aa")).toEqual([
      [0, 2],
      [2, 4],
    ]);
  });

  it("小写后变长的字符（İ）不打乱后面的偏移", () => {
    const text = "İstanbul Ankara";
    expect(findOffsets(text, "ankara")).toEqual([[9, 15]]);
    expect(text.slice(9, 15)).toBe("Ankara");
  });

  it("空查找词没有匹配", () => {
    expect(findOffsets("abc", "")).toEqual([]);
  });
});
