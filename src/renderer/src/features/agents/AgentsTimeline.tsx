// 子代理面板的「时间线」页（omp 19.4 Tape 的 studio 版，spec §4.28）：每个子代理一行，横轴是这一批子代理从最早开始到现在（或最晚结束），
// 每次工具调用、每段回答是行里的一段，在跑的那段一直长到"现在"的竖线；整段时间压在面板宽度里，不横向滚动。
// 段的颜色只说状态（做完 / 在跑 / 出错 / 回答），悬停提示写工具、目标和起止时间；点一行 = 回到 Agents 页并选中它（同 Activity 页）。
// 数据：use-agents-records.ts（子代理记录文件），时间的取法见 shared/tsp/agent-timeline.ts。
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { TaskId } from "../../../../shared/ipc.ts";
import { isAgentActive, type HubAgent } from "../../../../shared/tsp/agent-hub.ts";
import {
  buildTimeline,
  timelineTicks,
  type TimelineLane,
  type TimelineSpan,
} from "../../../../shared/tsp/agent-timeline.ts";
import { useT } from "../../i18n/use-t.ts";
import type { TFunction } from "../../../../shared/i18n/index.ts";
import { formatCost, formatElapsed } from "../tsp/fmt.ts";
import { useClock } from "../tsp/use-clock.ts";
import { dotStatus } from "./agent-model.ts";
import { useAgentsRecords } from "./use-agents-records.ts";

/** 名字列的宽：面板窄于 NARROW_PX 时收窄，行尾只留时长。 */
const NAME_PX = 104;
const NAME_NARROW_PX = 78;
const NARROW_PX = 340;
const GAP_PX = 8;
/** 一个刻度至少占多宽；段比 LABEL_MIN_PX 窄就不写字（只剩一两个字母加省略号没有信息）。 */
const TICK_MIN_PX = 64;
const LABEL_MIN_PX = 56;

const percent = (value: number): string => `${(value * 100).toFixed(3)}%`;

function spanLabel(t: TFunction, span: TimelineSpan): string {
  if (span.state === "reply") return t("agents.timelineReply");
  if (span.state === "model") return t("agents.timelineThinking");
  return span.tool === null ? span.text : `${span.tool} ${span.text}`;
}

/** 悬停提示：第一行是调用（工具 · 目标）、回答或错误的文字，模型段写"思考"；第二行是相对起点的起止时刻和时长。 */
function spanTitle(t: TFunction, span: TimelineSpan, start: number, now: number): string {
  const head =
    span.tool === null
      ? span.text === ""
        ? spanLabel(t, span)
        : span.text
      : span.text === ""
        ? span.tool
        : `${span.tool} · ${span.text}`;
  const from = formatElapsed(span.t0 - start, "seconds");
  const to = span.t1 === null ? t("agents.timelineNow") : formatElapsed(span.t1 - start, "seconds");
  const took = formatElapsed((span.t1 ?? now) - span.t0);
  return `${head}\n${from} – ${to} · ${took}`;
}

function laneEnd(lane: TimelineLane, now: number): number | null {
  if (lane.start === null) return null;
  return lane.spans.reduce((end, span) => Math.max(end, span.t1 ?? now), lane.start);
}

export function AgentsTimeline({
  taskId,
  agents,
  onOpenAgent,
}: {
  taskId: TaskId;
  agents: readonly HubAgent[];
  onOpenAgent(name: string): void;
}) {
  const t = useT();
  const { records, loading } = useAgentsRecords(taskId, agents);
  const anyRunning = agents.some((agent) => isAgentActive(agent.status));
  const now = useClock(anyRunning, 1000, (at) => at);
  const byName = useMemo(() => new Map(agents.map((agent) => [agent.name, agent])), [agents]);
  const timeline = useMemo(
    () =>
      buildTimeline(
        records.map((record) => ({
          ...record,
          running: isAgentActive(byName.get(record.name)?.status ?? "done"),
        })),
        now,
      ),
    [records, byName, now],
  );

  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const narrow = width > 0 && width < NARROW_PX;
  const nameWidth = narrow ? NAME_NARROW_PX : NAME_PX;
  const trackWidth = Math.max(0, width - nameWidth - GAP_PX);
  const duration = Math.max(timeline.end - timeline.start, 1000);
  const ticks = timelineTicks(duration, Math.max(1, Math.floor(trackWidth / TICK_MIN_PX)));
  const nowAt = (timeline.end - timeline.start) / duration;
  const hasSpans = timeline.lanes.some((lane) => lane.spans.length > 0);
  // "现在"的刻度离哪个刻度太近就不写那个刻度（两段字叠在一起）。
  const crowded = (at: number) => timeline.live && Math.abs(at / duration - nowAt) * trackWidth < TICK_MIN_PX * 0.6;

  return (
    <div className="agents-timeline" data-testid="agents-timeline">
      <div className="agents-timeline-scroll ui-scroll-fade">
        <div
          ref={root}
          className="agents-tl"
          style={{ "--tl-name-w": `${nameWidth}px`, "--tl-gap": `${GAP_PX}px` } as CSSProperties}
        >
          {!hasSpans ? (
            <p className="agents-muted" data-testid="agents-timeline-empty">
              {loading ? t("agents.activityLoading") : t("agents.activityEmpty")}
            </p>
          ) : (
            <>
              <div className="agents-tl-axis" aria-hidden="true">
                <span />
                <span className="agents-tl-ticks">
                  {ticks.map((at) =>
                    crowded(at) ? null : (
                      <span key={at} className="agents-tl-tick" style={{ left: percent(at / duration) }}>
                        {formatElapsed(at, "seconds")}
                      </span>
                    ),
                  )}
                  {timeline.live && (
                    <span className="agents-tl-tick" data-now="" style={{ left: percent(nowAt) }}>
                      {formatElapsed(timeline.end - timeline.start, "seconds")}
                    </span>
                  )}
                </span>
              </div>
              <ul className="agents-tl-lanes" aria-label={t("agents.timelineList")}>
                {timeline.lanes.map((lane) => {
                  const agent = byName.get(lane.name);
                  const end = laneEnd(lane, now);
                  const took = lane.start === null || end === null ? null : formatElapsed(end - lane.start);
                  const cost =
                    !narrow && agent !== undefined && agent.stats.cost !== null ? formatCost(agent.stats.cost) : null;
                  const meta = [took, cost].filter((part) => part !== null).join(" · ");
                  return (
                    <li key={lane.name}>
                      <button
                        type="button"
                        className="agents-tl-lane"
                        data-testid="agents-timeline-lane"
                        data-name={lane.name}
                        aria-label={meta === "" ? lane.name : `${lane.name}, ${meta}`}
                        onClick={() => onOpenAgent(lane.name)}
                      >
                        <span className="agents-tl-name">
                          <span className="agents-tl-name-top">
                            <span
                              className="agents-dot"
                              data-status={agent === undefined ? "completed" : dotStatus(agent.status)}
                              aria-hidden="true"
                            />
                            <span className="agents-tl-name-text">{lane.name}</span>
                          </span>
                          <span className="agents-tl-meta">{meta}</span>
                        </span>
                        <span
                          className="agents-tl-track"
                          style={{ "--tl-tracks": lane.tracks } as CSSProperties}
                          aria-hidden="true"
                        >
                          {ticks.slice(1).map((at) => (
                            <span key={at} className="agents-tl-grid" style={{ left: percent(at / duration) }} />
                          ))}
                          {timeline.live && <span className="agents-tl-now" style={{ left: percent(nowAt) }} />}
                          {lane.spans.map((span) => {
                            const from = (span.t0 - timeline.start) / duration;
                            const size = ((span.t1 ?? now) - span.t0) / duration;
                            return (
                              <span
                                key={span.id}
                                className="agents-tl-span"
                                data-testid="agents-timeline-span"
                                data-state={span.state}
                                data-tool={span.tool ?? undefined}
                                title={spanTitle(t, span, timeline.start, now)}
                                style={
                                  {
                                    left: percent(from),
                                    width: percent(size),
                                    "--tl-track": span.track,
                                  } as CSSProperties
                                }
                              >
                                {size * trackWidth >= LABEL_MIN_PX ? spanLabel(t, span) : null}
                              </span>
                            );
                          })}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
