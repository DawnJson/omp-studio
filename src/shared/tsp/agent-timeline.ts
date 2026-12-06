// 子代理面板的「时间线」页：每个子代理一行，每次工具调用、每段回答是行里的一段（omp 19.4 的 Tape 的 studio 版，
// 数据不走 omp 的托盘，读面板本来就在读的子代理记录 `<名字>.jsonl`，同 Activity 页）。
// 时间取法（实测 omp 19.4.5，docs/architecture/subagents.md「时间线」）：
//   · 调用的开始 = 发出它的助手消息的 completedAt（omp 在这一刻开始执行，记录里的 tool_execution_start 与之相差几毫秒）；
//   · 调用的结束 = 对应 toolResult 的 timestamp。同一条消息里并行的几个调用，结果要等最慢的那个做完才一起落盘，
//     所以 details.wallTimeMs（bash 等给了实际耗时的工具）比它早时按 开始 + wallTimeMs 算；
//   · 还没有结果：子代理在跑就是"正在跑"（画到现在），不在跑了就是没跑完（错误色，画到记录里最后的时刻）；
//   · 模型 = 发起调用的那条助手消息从 timestamp 到 completedAt（思考、写出调用的时间；不画的话两次调用之间是空白，
//     而 read 这类调用只有几毫秒，整行看上去像什么都没做）；
//   · 回答 = 带文字、不发起调用的助手消息从 timestamp 到 completedAt；出错的助手消息画成错误段。
// 同一行里时间重叠的段（并行调用）分到上下几条小轨上。纯函数，不碰 IO。
import type { AgentMessage } from "../omp-wire/rpc-wire.generated.ts";
import { isRecord } from "../type-guards.ts";
import { toolTarget } from "./agent-activity.ts";

export type TimelineState = "ok" | "running" | "error" | "model" | "reply";

export interface TimelineSpan {
  /** 稳定 id：`<消息序号>:<块序号>`。 */
  id: string;
  t0: number;
  /** null = 还在跑（画到现在）。 */
  t1: number | null;
  state: TimelineState;
  /** 工具名；回答和助手出错为 null。 */
  tool: string | null;
  /** 一行文字：调用的意图 / 目标，回答的第一段，错误信息。 */
  text: string;
  /** 行里的第几条小轨（0 起）。 */
  track: number;
}

export interface TimelineLane {
  name: string;
  /** 记录里最早的时刻；没有记录为 null。 */
  start: number | null;
  spans: TimelineSpan[];
  /** 小轨条数（至少 1）。 */
  tracks: number;
}

export interface Timeline {
  /** 时间轴的起点、终点（毫秒）；没有任何段时 start === end。 */
  start: number;
  end: number;
  /** 有段在跑（终点就是现在）。 */
  live: boolean;
  lanes: TimelineLane[];
}

export interface TimelineRecord {
  name: string;
  messages: readonly AgentMessage[] | null;
  /** 子代理还在跑：没结果的调用画到现在。 */
  running: boolean;
}

const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

function firstText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  for (const block of content as readonly unknown[])
    if (isRecord(block) && block["type"] === "text" && typeof block["text"] === "string" && block["text"].trim() !== "")
      return block["text"].replace(/\s+/g, " ").trim();
  return "";
}

/** 助手消息说完的时刻：completedAt，没有就 timestamp + duration，再没有就 timestamp。 */
function completedAt(message: Record<string, unknown>): number | null {
  const at = finite(message["timestamp"]);
  return finite(message["completedAt"]) ?? (at === null ? null : at + (finite(message["duration"]) ?? 0));
}

/** 一个子代理的记录 → 它的段（按开始时刻排好、分好小轨）。 */
export function laneFromMessages(record: TimelineRecord, now: number): TimelineLane {
  const spans: TimelineSpan[] = [];
  const calls = new Map<string, TimelineSpan>();
  let first: number | null = null;
  let last: number | null = null;
  const seen = (at: number | null) => {
    if (at === null) return;
    first = first === null ? at : Math.min(first, at);
    last = last === null ? at : Math.max(last, at);
  };
  for (const [index, raw] of (record.messages ?? []).entries()) {
    const message: unknown = raw;
    if (!isRecord(message)) continue;
    const at = finite(message["timestamp"]);
    seen(at);
    if (message["role"] === "assistant") {
      const done = completedAt(message);
      seen(done);
      if (done === null) continue;
      const content = Array.isArray(message["content"]) ? (message["content"] as readonly unknown[]) : [];
      let called = false;
      for (const [blockIndex, block] of content.entries()) {
        if (!isRecord(block) || block["type"] !== "toolCall" || typeof block["name"] !== "string") continue;
        called = true;
        const span: TimelineSpan = {
          id: `${index}:${blockIndex}`,
          t0: done,
          t1: null,
          state: "running",
          tool: block["name"],
          text: toolTarget(block),
          track: 0,
        };
        spans.push(span);
        if (typeof block["id"] === "string") calls.set(block["id"], span);
      }
      const start = at ?? done;
      if (message["stopReason"] === "error") {
        const reason = typeof message["errorMessage"] === "string" ? message["errorMessage"] : "";
        spans.push({ id: `${index}:error`, t0: start, t1: done, state: "error", tool: null, text: reason, track: 0 });
      } else if (called) {
        if (done > start)
          spans.push({ id: `${index}:model`, t0: start, t1: done, state: "model", tool: null, text: "", track: 0 });
      } else {
        const text = firstText(message["content"]);
        if (text !== "")
          spans.push({ id: `${index}:reply`, t0: start, t1: done, state: "reply", tool: null, text, track: 0 });
      }
    } else if (message["role"] === "toolResult" && at !== null) {
      const callId = message["toolCallId"];
      const span = typeof callId === "string" ? calls.get(callId) : undefined;
      if (!span) continue;
      const details = message["details"];
      const wall = isRecord(details) ? finite(details["wallTimeMs"]) : null;
      span.t1 = wall === null ? at : Math.min(at, span.t0 + wall);
      span.state = message["isError"] === true ? "error" : "ok";
    }
  }
  for (const span of spans) {
    if (span.t1 !== null) continue;
    if (record.running) continue;
    span.t1 = Math.max(span.t0, last ?? span.t0);
    span.state = "error";
  }
  spans.sort((a, b) => a.t0 - b.t0);
  // 小轨：按开始时刻依次放进第一条已经空出来的轨（这条轨上一段的结束不晚于它的开始）。
  const ends: number[] = [];
  for (const span of spans) {
    const end = span.t1 ?? now;
    const free = ends.findIndex((until) => until <= span.t0);
    span.track = free < 0 ? ends.length : free;
    ends[span.track] = end;
  }
  return { name: record.name, start: first, spans, tracks: Math.max(1, ends.length) };
}

/** 所有子代理 → 时间线：行按开始时刻排（没记录的排最后，彼此保持原顺序），轴从最早的开始画到最晚的结束（有在跑的就到现在）。 */
export function buildTimeline(records: readonly TimelineRecord[], now: number): Timeline {
  const lanes = records.map((record) => laneFromMessages(record, now));
  const order = new Map(lanes.map((lane, index) => [lane, index]));
  lanes.sort(
    (a, b) =>
      (a.start ?? Number.POSITIVE_INFINITY) - (b.start ?? Number.POSITIVE_INFINITY) ||
      (order.get(a) ?? 0) - (order.get(b) ?? 0),
  );
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  let live = false;
  for (const lane of lanes) {
    if (lane.start !== null) start = Math.min(start, lane.start);
    for (const span of lane.spans) {
      start = Math.min(start, span.t0);
      if (span.t1 === null) live = true;
      end = Math.max(end, span.t1 ?? now);
    }
  }
  if (!Number.isFinite(start)) return { start: now, end: now, live: false, lanes };
  return { start, end: Math.max(start, end), live, lanes };
}

/** 刻度：间隔从这些值里挑，挑最小的、让刻度数不超过 `maxTicks`。 */
const TICK_STEPS_MS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200].map((s) => s * 1000);

/** 轴上的刻度（相对起点的毫秒，含 0）。 */
export function timelineTicks(duration: number, maxTicks: number): number[] {
  const limit = Math.max(1, maxTicks);
  const step =
    TICK_STEPS_MS.find((candidate) => Math.floor(duration / candidate) + 1 <= limit) ?? TICK_STEPS_MS.at(-1)!;
  const ticks: number[] = [];
  for (let at = 0; at <= duration && ticks.length < limit; at += step) ticks.push(at);
  return ticks;
}
