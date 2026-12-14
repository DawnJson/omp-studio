// 子代理面板的 Activity 页（omp Agent Hub 的 "2 Activity"）：所有子代理的工具调用、回复、错误按时间从新到旧排成一条流，
// 可按 All / Errors / Responses / Tools 过滤；点一行 = 回到 Agents 页并选中那个子代理。数据：use-agents-records.ts（子代理记录文件）。
import { useMemo, useState } from "react";
import type { Locale, TaskId } from "../../../../shared/ipc.ts";
import {
  ACTIVITY_FILTERS,
  filterActivity,
  mergeActivity,
  type ActivityFilter,
} from "../../../../shared/tsp/agent-activity.ts";
import type { HubAgent } from "../../../../shared/tsp/agent-hub.ts";
import { useLocale, useT } from "../../i18n/use-t.ts";
import { Segmented } from "../../ui/controls.tsx";
import { useAgentsRecords } from "./use-agents-records.ts";

const clocks = new Map<Locale, Intl.DateTimeFormat>();
/** 24 小时制的时:分:秒，按界面语言（不用 Intl 的默认语言，那是 Chromium 的界面语言）。 */
function clockFor(locale: Locale): Intl.DateTimeFormat {
  let clock = clocks.get(locale);
  if (clock === undefined) {
    clock = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    clocks.set(locale, clock);
  }
  return clock;
}

export function AgentsActivity({
  taskId,
  agents,
  onOpenAgent,
}: {
  taskId: TaskId;
  agents: readonly HubAgent[];
  onOpenAgent(name: string): void;
}) {
  const t = useT();
  const clock = clockFor(useLocale());
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const { records, loading } = useAgentsRecords(taskId, agents);
  const items = useMemo(() => mergeActivity(records), [records]);
  const shown = useMemo(() => filterActivity(items, filter), [items, filter]);
  return (
    <div className="agents-activity" data-testid="agents-activity">
      {/* 过滤是次一级的控件，用分段，不和面板头的页签长得一样 */}
      <div className="agents-activity-filter">
        <Segmented<ActivityFilter>
          size="sm"
          label={t("agents.activityFilter")}
          testId="agents-activity-filter"
          value={filter}
          options={ACTIVITY_FILTERS.map((id) => ({ value: id, label: t(`agents.filter.${id}`) }))}
          onChange={setFilter}
        />
      </div>
      <div className="agents-activity-scroll ui-scroll-fade">
        {shown.length === 0 ? (
          <p className="agents-muted" data-testid="agents-activity-empty">
            {loading
              ? t("agents.activityLoading")
              : filter === "all"
                ? t("agents.activityEmpty")
                : t("agents.activityNone")}
          </p>
        ) : (
          <ul className="agents-activity-list" aria-label={t("agents.activityList")}>
            {shown.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="agents-act-row"
                  data-testid="agents-activity-row"
                  data-kind={item.kind}
                  data-agent={item.agent}
                  data-failed={item.failed || undefined}
                  onClick={() => onOpenAgent(item.agent)}
                >
                  <span className="agents-act-top">
                    <span className="agents-act-agent">{item.agent}</span>
                    <span className="agents-act-kind">{t(`agents.kind.${item.kind}`)}</span>
                    <span className="agents-act-time">{item.at > 0 ? clock.format(item.at) : ""}</span>
                  </span>
                  <span className="agents-act-text">
                    {item.tool !== null && <b>{item.tool}</b>}
                    {item.tool !== null && item.text !== "" && " · "}
                    {item.text}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
