// 用量对话框"按模型"一节的数据（纯函数，可单测）：选的时段（今天 / 7 天 / 30 天 / 一年）或热力图上点的那一天里，
// 各模型的 token 和花费合计，花费多的在前。日期都是 YYYY-MM-DD（本机日历日），"今天"取热力图的 to，不在渲染进程另取时钟。
import type { UsageHeatmap, UsageModelDay } from "../ipc.ts";

export const usagePeriods = ["today", "week", "month", "year"] as const;
export type UsagePeriod = (typeof usagePeriods)[number];

/** 时段含几天（含 to 当天）；一年就是热力图的整个窗口。 */
const periodDays: Record<Exclude<UsagePeriod, "year">, number> = { today: 1, week: 7, month: 30 };

/** 最多几行；模型更多时前面 MODEL_ROWS - 1 个各一行，其余合成"其他 N 个"一行。 */
export const MODEL_ROWS = 5;

export interface UsageModelRow {
  /** null = 合并的"其他 N 个"。 */
  model: { model: string; provider: string } | null;
  /** 合并了几个模型（单个模型是 1）。 */
  count: number;
  requests: number;
  tokens: number;
  costUsd: number;
  /** 占这段时间花费合计的比例，0–1；全是 0 花费时按 token 算。 */
  share: number;
}

export interface UsageModels {
  /** 日期范围（含两端）。 */
  from: string;
  to: string;
  tokens: number;
  costUsd: number;
  /** 这段时间用过几个模型。 */
  modelCount: number;
  rows: UsageModelRow[];
}

/** YYYY-MM-DD 往前 n 天（只做日历运算，不受时区和夏令时影响）。 */
function daysBefore(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) - n)).toISOString().slice(0, 10);
}

/** 时段对应的日期范围；一年 = 热力图的整个窗口。 */
export function periodRange(
  heatmap: Pick<UsageHeatmap, "from" | "to">,
  period: UsagePeriod,
): { from: string; to: string } {
  if (period === "year") return { from: heatmap.from, to: heatmap.to };
  return { from: daysBefore(heatmap.to, periodDays[period] - 1), to: heatmap.to };
}

/** from..to（含两端）里按模型合计，花费多的在前（花费一样时 token 多的在前）。 */
export function modelUsage(modelDays: readonly UsageModelDay[], from: string, to: string): UsageModels {
  const byModel = new Map<string, UsageModelRow>();
  for (const day of modelDays) {
    if (day.date < from || day.date > to) continue;
    const key = `${day.provider}\0${day.model}`;
    const row = byModel.get(key) ?? {
      model: { model: day.model, provider: day.provider },
      count: 1,
      requests: 0,
      tokens: 0,
      costUsd: 0,
      share: 0,
    };
    row.requests += day.requests;
    row.tokens += day.tokens;
    row.costUsd += day.costUsd;
    byModel.set(key, row);
  }
  const models = [...byModel.values()].sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens);
  const tokens = models.reduce((sum, row) => sum + row.tokens, 0);
  const costUsd = models.reduce((sum, row) => sum + row.costUsd, 0);
  const rows = models.length > MODEL_ROWS ? models.slice(0, MODEL_ROWS - 1) : models;
  const rest = models.slice(rows.length);
  if (rest.length > 0) {
    rows.push({
      model: null,
      count: rest.length,
      requests: rest.reduce((sum, row) => sum + row.requests, 0),
      tokens: rest.reduce((sum, row) => sum + row.tokens, 0),
      costUsd: rest.reduce((sum, row) => sum + row.costUsd, 0),
      share: 0,
    });
  }
  for (const row of rows) {
    row.share = costUsd > 0 ? row.costUsd / costUsd : tokens > 0 ? row.tokens / tokens : 0;
  }
  return { from, to, tokens, costUsd, modelCount: models.length, rows };
}
