// 新任务页的用量卡片，两个页签：概览 = 近 7 天 token 合计 + 费用、今天的 token，底下是近几周每天一列的点阵（静态 SVG，只有最近 7 天用强调色）；
// 模型 = 今天的 token 合计 + 费用，底下每个模型一行（名字、占今天的比例条、token、费用）。
// 数据和"用量"对话框共用 composer/usage-store 的热力图缓存；还没读过时在这里读一次。
// 读不到（出错且没有缓存）就不显示这张卡片；omp 还没建过统计库时只写一句说明，不编数字。
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { TFunction } from "../../../../shared/i18n/index.ts";
import { useT } from "../../i18n/use-t.ts";
import { Badge, Tabs, tabPanelProps } from "../../ui/controls.tsx";
import { FlipText } from "../../ui/FlipText.tsx";
import { loadHeatmap, useUsageHeatmap } from "../composer/usage-store.ts";
import { formatCount } from "../composer/usage-format.ts";
import { formatCost } from "../tsp/fmt.ts";
import {
  localDateText,
  MAX_DOTS,
  OVERVIEW_WEEKS,
  todayModels,
  usageOverview,
  type TodayModels,
  type UsageOverview,
} from "./usage-overview.ts";

const PITCH = 8;
const RADIUS = 2.5;

/** 宽高只在 viewBox 里：CSS 给 width: 100%、height: auto，按比例铺满卡片宽，点不会被拉扁。 */
function DotChart({ overview, label }: { overview: UsageOverview; label: string }) {
  const width = overview.columns.length * PITCH;
  const height = MAX_DOTS * PITCH;
  const last = overview.columns.length - 1;
  return (
    <svg
      className="eu-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      data-testid="empty-usage-chart"
    >
      {overview.columns.map((column, x) =>
        Array.from({ length: MAX_DOTS }, (_, level) => (
          <circle
            key={`${column.date}:${level}`}
            className="eu-dot"
            cx={x * PITCH + PITCH / 2}
            cy={height - level * PITCH - PITCH / 2}
            r={RADIUS}
            data-on={level < column.dots || undefined}
            data-recent={column.recent || undefined}
            data-today={x === last || undefined}
          />
        )),
      )}
    </svg>
  );
}

function ModelRows({ today, t }: { today: TodayModels; t: TFunction }) {
  if (today.rows.length === 0) return <p className="eu-note">{t("empty.usageModelsEmpty")}</p>;
  return (
    <ul className="eu-models" data-testid="empty-usage-models">
      {today.rows.map((row, index) => {
        // 比例条的长度和颜色（主题的图表色，一行一种；合并的"其他"是灰的）走 CSS 变量。
        const color = row.model === null ? "var(--text-3)" : `var(--chart-${index + 1})`;
        const bar = { "--eu-share": `${row.share * 100}%`, "--eu-color": color } as CSSProperties;
        return (
          <li
            key={row.model === null ? "other" : `${row.model.provider}\0${row.model.model}`}
            className="eu-model"
            data-testid="empty-usage-model"
            data-other={row.model === null || undefined}
            style={bar}
          >
            <span
              className="eu-model-name"
              title={row.model === null ? undefined : `${row.model.provider}/${row.model.model}`}
            >
              {row.model === null ? t("empty.usageModelsOther", { count: row.count }) : row.model.model}
            </span>
            <span className="eu-model-bar" aria-hidden="true" />
            <span className="eu-model-tokens">{formatCount(row.tokens)}</span>
            <span className="eu-model-cost">{formatCost(row.costUsd)}</span>
          </li>
        );
      })}
    </ul>
  );
}

type UsageTab = "overview" | "models";

export function UsageCard() {
  const t = useT();
  const heatmap = useUsageHeatmap();
  const [tab, setTab] = useState<UsageTab>("overview");
  useEffect(() => {
    if (heatmap.data === null && !heatmap.busy) void loadHeatmap();
    // 只在挂载时读一次；失败了不在这里反复重试。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const data = heatmap.data;
  const overview = useMemo(() => usageOverview(data ?? { to: localDateText(new Date()), days: [] }), [data]);
  const today = useMemo(() => todayModels(data?.todayModels ?? []), [data]);

  if (data === null && heatmap.error !== null) return null;

  if (data !== null && !data.hasDatabase) {
    return (
      <section className="eu" data-testid="empty-usage" data-state="no-database" aria-labelledby="empty-usage-title">
        <h2 className="eu-label" id="empty-usage-title">
          {t("empty.usageTitle")}
        </h2>
        <p className="eu-note">{t("empty.usageNoDatabase")}</p>
      </section>
    );
  }

  const week = `${formatCount(overview.weekTokens)} tok`;
  const todayText = formatCount(overview.todayTokens);
  const figures = (tokens: string, cost: number, testId: string) => (
    <div className="eu-figures">
      {data === null ? (
        <span className="eu-placeholder" role="status" aria-label={t("empty.usageLoading")} />
      ) : (
        <>
          <span className="eu-total" data-testid={testId}>
            <FlipText value={tokens} />
          </span>
          <span className="eu-cost">{formatCost(cost)}</span>
        </>
      )}
    </div>
  );
  const idBase = "empty-usage";
  return (
    <section
      className="eu"
      data-testid="empty-usage"
      data-state={data === null ? "loading" : "ready"}
      aria-labelledby="empty-usage-title"
      aria-busy={data === null || undefined}
    >
      <div className="eu-head">
        <h2 className="eu-label" id="empty-usage-title">
          {t(tab === "overview" ? "empty.usageTitle" : "empty.usageTodayTitle")}
        </h2>
        <Tabs<UsageTab>
          tabs={[
            { id: "overview", label: t("empty.usageTabOverview") },
            { id: "models", label: t("empty.usageTabModels") },
          ]}
          value={tab}
          onChange={setTab}
          label={t("empty.usageTabs")}
          idBase={idBase}
          testId="empty-usage-tabs"
        />
      </div>
      <div className="eu-panel" {...tabPanelProps(idBase, "overview")} hidden={tab !== "overview"}>
        <div className="eu-figures-row">
          {figures(week, overview.weekCost, "empty-usage-total")}
          {data !== null && <Badge>{t("empty.usageToday", { value: todayText })}</Badge>}
        </div>
        <DotChart
          overview={overview}
          label={
            data === null
              ? t("empty.usageLoading")
              : t("empty.usageChart", { weeks: OVERVIEW_WEEKS, week, today: `${todayText} tok` })
          }
        />
      </div>
      <div className="eu-panel" {...tabPanelProps(idBase, "models")} hidden={tab !== "models"}>
        {figures(`${formatCount(today.tokens)} tok`, today.costUsd, "empty-usage-today-total")}
        {data !== null && <ModelRows today={today} t={t} />}
      </div>
    </section>
  );
}
