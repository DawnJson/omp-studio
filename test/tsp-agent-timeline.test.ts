import { describe, expect, it } from "vitest";
import type { AgentMessage } from "../src/shared/omp-wire/rpc-wire.generated.ts";
import { buildTimeline, laneFromMessages, timelineTicks } from "../src/shared/tsp/agent-timeline.ts";

// 行格式照 omp 19.4.5 的子代理记录（探针：Slow 在同一条消息里并行调 bash `sleep 4` 和 read，两个结果一起落盘）。
const T = 1_796_509_452_726;
const user = (at: number) => ({ role: "user", content: "go", timestamp: at });
const call = (id: string, name: string, args: Record<string, unknown>, intent?: string) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
  ...(intent === undefined ? {} : { intent }),
});
const assistant = (at: number, done: number, content: unknown[], extra: Record<string, unknown> = {}) => ({
  role: "assistant",
  content,
  timestamp: at,
  completedAt: done,
  stopReason: content.some((b) => typeof b === "object" && b !== null && "type" in b && b.type === "toolCall")
    ? "toolUse"
    : "stop",
  ...extra,
});
const result = (at: number, id: string, name: string, extra: Record<string, unknown> = {}) => ({
  role: "toolResult",
  toolCallId: id,
  toolName: name,
  content: [{ type: "text", text: "out" }],
  isError: false,
  timestamp: at,
  ...extra,
});
const msgs = (...list: unknown[]) => list as AgentMessage[];

const slow = msgs(
  user(T),
  assistant(T + 965, T + 2869, [
    call("c1", "bash", { command: "sleep 4 && echo slept" }, "Running sleep and echo"),
    call("c2", "read", { path: "a.txt" }),
  ]),
  result(T + 6999, "c1", "bash", { details: { wallTimeMs: 4123.4 } }),
  result(T + 7001, "c2", "read", { details: { totalLines: 1 } }),
  assistant(T + 7018, T + 8335, [{ type: "text", text: "slept\nalpha" }]),
);

describe("laneFromMessages", () => {
  it("模型想、写调用的时间一段；调用从这条消息说完算起，并行的按实际耗时结束（wallTimeMs），没有就到结果落盘，分在两条小轨；回答单独一段", () => {
    const lane = laneFromMessages({ name: "Slow", messages: slow, running: false }, T + 9000);
    expect(lane.start).toBe(T);
    expect(lane.tracks).toBe(2);
    expect(
      lane.spans.map(({ id, t0, t1, state, tool, text, track }) => ({ id, t0, t1, state, tool, text, track })),
    ).toEqual([
      { id: "1:model", t0: T + 965, t1: T + 2869, state: "model", tool: null, text: "", track: 0 },
      {
        id: "1:0",
        t0: T + 2869,
        t1: T + 2869 + 4123.4,
        state: "ok",
        tool: "bash",
        text: "Running sleep and echo",
        track: 0,
      },
      { id: "1:1", t0: T + 2869, t1: T + 7001, state: "ok", tool: "read", text: "a.txt", track: 1 },
      { id: "4:reply", t0: T + 7018, t1: T + 8335, state: "reply", tool: null, text: "slept alpha", track: 0 },
    ]);
  });

  it("还没有结果：子代理在跑就画到现在；不在跑了算没跑完（错误），画到记录里最后的时刻", () => {
    const pending = msgs(user(T), assistant(T + 100, T + 500, [call("c1", "bash", { command: "npm test" })]));
    const live = laneFromMessages({ name: "A", messages: pending, running: true }, T + 9000);
    const bash = (lane: { spans: { tool: string | null }[] }) => lane.spans.find((span) => span.tool === "bash");
    expect(bash(live)).toMatchObject({ t0: T + 500, t1: null, state: "running" });
    const dead = laneFromMessages({ name: "A", messages: pending, running: false }, T + 9000);
    expect(bash(dead)).toMatchObject({ t0: T + 500, t1: T + 500, state: "error" });
  });

  it("结果是错误、助手消息出错都画成错误段", () => {
    const lane = laneFromMessages(
      {
        name: "A",
        messages: msgs(
          assistant(T, T + 100, [call("c1", "bash", { command: "npm run lint" })]),
          result(T + 900, "c1", "bash", { isError: true }),
          assistant(T + 1000, T + 1200, [], { stopReason: "error", errorMessage: "429 rate limited" }),
        ),
        running: false,
      },
      T + 2000,
    );
    expect(lane.spans.map((s) => [s.state, s.tool, s.text, s.t0, s.t1])).toEqual([
      ["model", null, "", T, T + 100],
      ["error", "bash", "npm run lint", T + 100, T + 900],
      ["error", null, "429 rate limited", T + 1000, T + 1200],
    ]);
  });

  it("前后相接的段在同一条小轨", () => {
    const lane = laneFromMessages(
      {
        name: "A",
        messages: msgs(
          assistant(T, T + 100, [call("c1", "read", { path: "x" })]),
          result(T + 300, "c1", "read"),
          assistant(T + 300, T + 400, [call("c2", "edit", { path: "x" })]),
          result(T + 800, "c2", "edit"),
        ),
        running: false,
      },
      T + 1000,
    );
    expect(lane.tracks).toBe(1);
    expect(lane.spans.map((s) => [s.state, s.track])).toEqual([
      ["model", 0],
      ["ok", 0],
      ["model", 0],
      ["ok", 0],
    ]);
  });
});

describe("buildTimeline", () => {
  it("行按开始时刻排，没有记录的排最后；轴从最早画到最晚，有在跑的就到现在", () => {
    const later = msgs(user(T + 1000), assistant(T + 1100, T + 1500, [call("c1", "bash", { command: "x" })]));
    const timeline = buildTimeline(
      [
        { name: "None", messages: null, running: true },
        { name: "Later", messages: later, running: true },
        { name: "Slow", messages: slow, running: false },
      ],
      T + 20_000,
    );
    expect(timeline.lanes.map((lane) => lane.name)).toEqual(["Slow", "Later", "None"]);
    expect(timeline).toMatchObject({ start: T, end: T + 20_000, live: true });
  });

  it("都结束了：终点是最晚的结束；一段都没有时起点终点都是现在", () => {
    expect(buildTimeline([{ name: "Slow", messages: slow, running: false }], T + 99_000)).toMatchObject({
      start: T,
      end: T + 8335,
      live: false,
    });
    expect(buildTimeline([{ name: "A", messages: null, running: true }], 5)).toMatchObject({
      start: 5,
      end: 5,
      live: false,
    });
  });
});

describe("timelineTicks", () => {
  it("挑最小的整齐间隔，刻度数不超过上限", () => {
    expect(timelineTicks(45_000, 5)).toEqual([0, 10_000, 20_000, 30_000, 40_000]);
    expect(timelineTicks(45_000, 3)).toEqual([0, 30_000]);
    expect(timelineTicks(0, 5)).toEqual([0]);
    expect(timelineTicks(600_000, 4)).toEqual([0, 300_000, 600_000]);
  });
});
