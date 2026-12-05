import { describe, expect, it } from "vitest";
import type { UsageModelDay } from "../src/shared/ipc.ts";
import { MODEL_ROWS, modelUsage, periodRange } from "../src/shared/ui/usage-models.ts";

const day = (date: string, model: string, tokens: number, costUsd: number, provider = "p"): UsageModelDay => ({
  date,
  model,
  provider,
  requests: 1,
  tokens,
  costUsd,
});

describe("时段的日期范围", () => {
  const heatmap = { from: "2025-03-02", to: "2026-03-01" };
  it("今天只有 to 当天；7 天 / 30 天含今天往前数，跨月按日历算；一年是整个窗口", () => {
    expect(periodRange(heatmap, "today")).toEqual({ from: "2026-03-01", to: "2026-03-01" });
    expect(periodRange(heatmap, "week")).toEqual({ from: "2026-02-23", to: "2026-03-01" });
    expect(periodRange(heatmap, "month")).toEqual({ from: "2026-01-31", to: "2026-03-01" });
    expect(periodRange(heatmap, "year")).toEqual(heatmap);
  });
});

describe("按模型合计", () => {
  it("范围内同一模型跨天合并，范围外的不算；花费多的在前，不按 token；同名模型换 provider 是两行", () => {
    const usage = modelUsage(
      [
        day("2026-02-28", "a", 100, 1),
        day("2026-03-01", "a", 100, 1),
        day("2026-03-01", "cheap", 10_000, 0.5),
        day("2026-03-01", "a", 50, 0.5, "other"),
        day("2026-02-01", "old", 1, 99),
      ],
      "2026-02-28",
      "2026-03-01",
    );
    expect(usage.rows.map((row) => [row.model?.provider, row.model?.model, row.tokens, row.costUsd])).toEqual([
      ["p", "a", 200, 2],
      ["p", "cheap", 10_000, 0.5],
      ["other", "a", 50, 0.5],
    ]);
    expect(usage).toMatchObject({ tokens: 10_250, costUsd: 3, modelCount: 3 });
    expect(usage.rows.map((row) => row.share)).toEqual([2 / 3, 0.5 / 3, 0.5 / 3]);
  });

  it("模型多于 MODEL_ROWS 时，最后一行合成其他 N 个；全是 0 花费时占比按 token 算", () => {
    const many = Array.from({ length: MODEL_ROWS + 2 }, (_, i) => day("2026-03-01", `m${i}`, 100 * (i + 1), 0));
    const usage = modelUsage(many, "2026-03-01", "2026-03-01");
    expect(usage.rows).toHaveLength(MODEL_ROWS);
    expect(usage.rows[0]?.model?.model).toBe(`m${MODEL_ROWS + 1}`);
    const other = usage.rows.at(-1);
    expect(other).toMatchObject({ model: null, count: 3, tokens: 600 });
    expect(other?.share).toBeCloseTo(600 / usage.tokens);
    expect(usage.modelCount).toBe(MODEL_ROWS + 2);
  });

  it("范围里没有用量：没有行，合计是 0", () => {
    expect(modelUsage([day("2026-03-01", "a", 1, 1)], "2026-02-01", "2026-02-02")).toMatchObject({
      rows: [],
      tokens: 0,
      costUsd: 0,
      modelCount: 0,
    });
  });
});
