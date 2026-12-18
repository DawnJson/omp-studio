// TSP 任务的会话树、回溯、分叉（docs/architecture/session-tree.md）：任务池 + TspRunner + 假 omp（fake-tsp-omp 回放 omp 18.12.5 录的
// fixtures/tsp/session-tree.jsonl：`/tree` → activate 用户消息 → 清空预填的输入框）。会话文件是 fixtures/omp-session 里 omp 真实产出的那份。
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ProjectId, StudioSettings, TaskId, TaskState } from "../src/shared/ipc.ts";
import { TaskPool } from "../src/main/tasks/task-pool.ts";
import { TaskRegistry, type TaskRecord } from "../src/main/tasks/task-registry.ts";
import { buildTspArgs } from "../src/main/omp/launch-args.ts";

const root = path.resolve(import.meta.dirname, "..");
const fakeTsp = path.join(root, "test", "fake-omp", "fake-tsp-omp.ts");
const ALPHA = "beac8e08";
const BETA = "b772c2f5";
let scratch: string;
let projectDir: string;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "omp-studio-tsp-tree-"));
  projectDir = path.join(scratch, "project");
  await mkdir(projectDir);
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const settings: StudioSettings = {
  locale: "zh-CN",
  theme: "system",
  reduceMotion: false,
  enterWhileRunning: "steer",
  soundOnDone: false,
  copyOnSelect: true,
  toolHeadsOnly: false,
  groupToolCalls: true,
  terminalShell: null,
  proxy: null,
  fontSize: 15,
  chatFontSize: null,
  composerFontSize: null,
  yoloConfirmed: false,
  petEnabled: false,
  petTalk: false,
  promptEnhance: { style: "polish", customInstruction: "", includeHistory: true, includeGit: false },
  backdrop: "theme",
  backdropStrength: "medium",
  customBackdrop: null,
  glass: false,
};

interface Launch {
  taskId: TaskId;
  sessionFile: string | null;
  forkFrom: string | null;
  args: string[];
}

interface Harness {
  pool: TaskPool;
  registry: TaskRegistry;
  projectId: ProjectId;
  launches: Launch[];
  log: string;
  /** 假 omp 报告的会话文件（FAKE_TSP_SESSION_FILE）；null = 不报告。 */
  sessionFile: { current: string | null };
  /** 假 omp 回放的录制（fixtures/tsp/<名字>.jsonl）。 */
  fixture: { current: string };
  states: TaskState[];
  /** 再传给假 omp 的环境变量（如回溯换到的文件 FAKE_TSP_REWIND_FILE）。 */
  env: { current: Record<string, string> };
}

const pools: TaskPool[] = [];
let counter = 0;

async function harness(): Promise<Harness> {
  counter += 1;
  const states: TaskState[] = [];
  const registry = new TaskRegistry(path.join(await mkdtemp(path.join(scratch, "ud-")), "tasks.json"));
  const launches: Launch[] = [];
  const log = path.join(scratch, `omp-log-${counter}.jsonl`);
  const sessionFile: { current: string | null } = { current: null };
  const fixture = { current: "session-tree" };
  const env: { current: Record<string, string> } = { current: {} };
  const pool = new TaskPool({
    registry,
    getSettings: async () => settings,
    events: {
      state: (state) => states.push(state),
      notice: () => {},
      taskRemoved: () => {},
      tspBatch: () => {},
    },
    listModels: async () => [],
    newTaskDefaults: async () => ({ model: null, thinkingLevel: null, ompDefault: null }),
    tsp: {
      buildLaunch: async (record: TaskRecord, project) => {
        launches.push({
          taskId: record.id,
          sessionFile: record.sessionFile,
          forkFrom: record.forkFrom ?? null,
          // 和 runtime.ts 里同一个参数拼法：恢复用 --resume，分叉用 --fork。
          args: buildTspArgs({
            cwd: project.path,
            resumeSessionFile: record.sessionFile,
            forkSessionFile: record.forkFrom ?? null,
          }),
        });
        return {
          command: process.execPath,
          args: [fakeTsp, fixture.current, "--speed=100", `--log=${log}`],
          cwd: record.worktreePath ?? project.path,
          env: {
            ...process.env,
            ...(sessionFile.current !== null && { FAKE_TSP_SESSION_FILE: sessionFile.current }),
            ...env.current,
          },
        };
      },
      session: {
        appVersion: "9.9.9",
        appearance: () => ({ dark: true, reduceMotion: false, hour12: false }),
        assignJob: () => () => undefined,
      },
    },
  });
  pools.push(pool);
  await pool.init();
  const project = await pool.ensureProject(projectDir);
  return { pool, registry, projectId: project.id, launches, log, sessionFile, fixture, states, env };
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.shutdown()));
});

async function until<T>(read: () => T | null | undefined | false, what: string): Promise<T> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    // 假 omp 在另一个进程里，它的收件记录只能轮询文件（同 task-tsp.test.ts）。
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** 假 omp（另一个进程）的收件记录里用户操作（不含 ack）。 */
function received(log: string): Record<string, unknown>[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as { kind: string; body?: Record<string, unknown> })
    .filter((record) => record.kind === "tsp" && record.body !== undefined)
    .map((record) => record.body as Record<string, unknown>)
    .filter((body) => ["send", "activate", "edit", "select", "action"].includes(String(body["ev"])));
}

/** 起一个有会话文件的 TSP 任务：会话文件是 omp 产出的 linear.jsonl 的副本（放在假 agent 目录里）。 */
async function taskWithSession(h: Harness, session = "linear"): Promise<{ id: TaskId; file: string }> {
  const file = path.join(scratch, `agent-${counter}`, "sessions", "--e2e--", "2026-10-21T18-14-31-448Z_linear.jsonl");
  await mkdir(path.dirname(file), { recursive: true });
  await copyFile(path.join(root, "fixtures", "omp-session", `${session}.jsonl`), file);
  h.sessionFile.current = file;
  const created = await h.pool.createTask({ projectId: h.projectId });
  await until(() => h.states.findLast((s) => s.id === created.id && s.status === "idle"), "the task to be idle");
  await until(() => h.registry.findTask(created.id)?.sessionFile === file, "the session file to be recorded");
  return { id: created.id, file };
}

describe("getSessionTree（TSP：只读会话文件）", () => {
  it("读 omp 的会话文件建树，不拉起进程也行；还没有会话文件时 nodes 为空", async () => {
    const h = await harness();
    const { id } = await taskWithSession(h);
    const { nodes } = await h.pool.getSessionTree(id);
    expect(nodes.map((node) => [node.entryId, node.indent, node.current])).toEqual([
      [ALPHA, 0, false],
      [BETA, 0, true],
    ]);

    // 没有会话文件的任务（omp 没报告文件）：空树，不报错。
    h.sessionFile.current = null;
    const blank = await h.pool.createTask({ projectId: h.projectId });
    expect(await h.pool.getSessionTree(blank.id)).toEqual({ nodes: [] });
  }, 60_000);
});

describe("branchTask（TSP：驱动 omp 自己的 /tree）", () => {
  it("send /tree → activate 那条用户消息 → 清空 omp 预填的输入框；返回会话文件里的完整文字；之后树里的当前位置跟着变", async () => {
    const h = await harness();
    const { id } = await taskWithSession(h);
    const result = await h.pool.branchTask(id, BETA);
    expect(result).toEqual({ text: "Reply with exactly: BETA. No tools.", summarized: false });
    expect(received(h.log)).toEqual([
      { ev: "send", sf: "s:1", id: "j.line/input", text: "/tree" },
      { ev: "activate", sf: "s:1", id: "s.^picker", item: BETA },
      { ev: "edit", sf: "s:1", id: "j.line/input", from: 0, to: 35, text: "", cursor: 0, len: 35 },
    ]);
    // 回溯不新建会话文件，任务仍记原来的。
    expect(h.registry.findTask(id)?.sessionFile).toBe(h.sessionFile.current);
    // 叶子在 BETA 的父条目（文件还没长新条目，靠 override）：BETA 不在当前分支，ALPHA 是当前。
    const { nodes } = await h.pool.getSessionTree(id);
    expect(nodes.map((node) => [node.entryId, node.onCurrentBranch, node.current])).toEqual([
      [ALPHA, true, true],
      [BETA, false, false],
    ]);
  }, 60_000);

  // 录制来自 Karbo123/omp-studio@2e0737c：/tree 开在 Branches 标签，items 里没有目标。
  it("选择器开在 Branches 标签、目标不在 items 里：切到 All 再 activate", async () => {
    const h = await harness();
    h.fixture.current = "session-tree-branches";
    const { id } = await taskWithSession(h);
    expect(await h.pool.branchTask(id, BETA)).toEqual({
      text: "Reply with exactly: BETA. No tools.",
      summarized: false,
    });
    expect(received(h.log)).toEqual([
      { ev: "send", sf: "s:1", id: "j.line/input", text: "/tree" },
      { ev: "action", sf: "s:1", id: "s.^picker", act: "tab", value: "all" },
      { ev: "activate", sf: "s:1", id: "s.^picker", item: BETA },
      { ev: "edit", sf: "s:1", id: "j.line/input", from: 0, to: 35, text: "", cursor: 0, len: 35 },
    ]);
  }, 60_000);

  it("不是用户消息（或不在这个会话里）的条目被拒绝，不往 omp 发任何东西", async () => {
    const h = await harness();
    const { id } = await taskWithSession(h);
    await expect(h.pool.branchTask(id, "b05cb500")).rejects.toThrow(/not a user message/);
    await expect(h.pool.branchTask(id, "nope")).rejects.toThrow(/not a user message/);
    expect(received(h.log)).toEqual([]);
  }, 60_000);
});

describe("labelTreeEntry（TSP：驱动 omp /tree 的 Shift+L 打标签，omp 18.12.6 录制）", () => {
  const LABELED = "93021031";

  it("send /tree → select → action label → edit 填字 → action label-save → Esc 关选择器；omp 写 label 条目后树里带标签", async () => {
    const h = await harness();
    h.fixture.current = "session-tree-label";
    const { id, file } = await taskWithSession(h, "labeled");
    // 录制是打标签之前的状态：去掉文件里的 label 条目（omp 在 label-save 时才写它）。
    const full = readFileSync(file, "utf8");
    const rows = full.split("\n");
    const labelRow = rows.find((row) => row.includes('"type":"label"')) as string;
    await writeFile(file, rows.filter((row) => row !== labelRow).join("\n"));
    expect((await h.pool.getSessionTree(id)).nodes[0]).not.toHaveProperty("label");

    await h.pool.labelTreeEntry(id, LABELED, " my label ");
    expect(received(h.log)).toEqual([
      { ev: "send", sf: "s:1", id: "j.line/input", text: "/tree" },
      { ev: "select", sf: "s:1", id: "s.^picker", item: LABELED },
      { ev: "action", sf: "s:1", id: "s.^picker", act: "label" },
      { ev: "edit", sf: "s:1", id: "t", from: 0, to: 0, text: "my label", cursor: 8, len: 0 },
      { ev: "action", sf: "s:1", id: "s.^picker", act: "label-save" },
    ]);
    expect(readFileSync(h.log, "utf8")).toContain('"kind":"keys"');

    await writeFile(file, full);
    expect((await h.pool.getSessionTree(id)).nodes[0]).toMatchObject({ entryId: LABELED, label: "my label" });
  }, 60_000);

  it("不是用户消息 / 压缩点 / 摘要的条目（助手消息、不存在的 id）被拒绝，不往 omp 发任何东西", async () => {
    const h = await harness();
    const { id } = await taskWithSession(h);
    await expect(h.pool.labelTreeEntry(id, "b05cb500", "x")).rejects.toThrow(/cannot be labelled/);
    await expect(h.pool.labelTreeEntry(id, "nope", "x")).rejects.toThrow(/cannot be labelled/);
    expect(received(h.log)).toEqual([]);
  }, 60_000);
});

describe("回溯时的摘要提示、摘要、压缩过的会话（omp 18.12.5 录制）", () => {
  const SPROMPT_A = "5bc4a7a2";
  const SPROMPT_B = "6f8bf37c";

  it('branchSummary.enabled 打开：选了用户消息后 omp 弹"Summarize branch?"，studio 答 No summary（item 0），不超时', async () => {
    const h = await harness();
    h.fixture.current = "session-tree-prompt";
    const { id } = await taskWithSession(h, "prompt");
    expect(await h.pool.branchTask(id, SPROMPT_B)).toEqual({
      text: "Reply with exactly: BETA. No tools.",
      summarized: false,
    });
    expect(received(h.log)).toEqual([
      { ev: "send", sf: "s:1", id: "j.line/input", text: "/tree" },
      { ev: "activate", sf: "s:1", id: "s.^picker", item: SPROMPT_B },
      { ev: "activate", sf: "s:1", id: "t.^picker", item: "0" },
      { ev: "edit", sf: "s:1", id: "j.line/input", from: 0, to: 35, text: "", cursor: 0, len: 35 },
    ]);
  }, 60_000);

  it("summarize=true：选择器里 select + action summarize（omp 的 Shift+Enter），不走摘要提示；返回 summarized:true", async () => {
    const h = await harness();
    h.fixture.current = "session-tree-summarize";
    const { id } = await taskWithSession(h, "prompt");
    expect(await h.pool.branchTask(id, SPROMPT_B, true)).toEqual({
      text: "Reply with exactly: BETA. No tools.",
      summarized: true,
    });
    expect(received(h.log)).toEqual([
      { ev: "send", sf: "s:1", id: "j.line/input", text: "/tree" },
      { ev: "select", sf: "s:1", id: "s.^picker", item: SPROMPT_B },
      { ev: "action", sf: "s:1", id: "s.^picker", act: "summarize" },
      { ev: "edit", sf: "s:1", id: "j.line/input", from: 0, to: 35, text: "", cursor: 0, len: 35 },
    ]);
  }, 60_000);

  it("压缩过的会话：回溯到压缩点之前的消息照常成功；树里列出压缩前后所有用户消息", async () => {
    const h = await harness();
    h.fixture.current = "session-tree-compacted";
    const { id } = await taskWithSession(h, "compacted");
    expect((await h.pool.getSessionTree(id)).nodes.map((node) => [node.entryId, node.kind, node.current])).toEqual([
      [SPROMPT_A, "user", false],
      [SPROMPT_B, "user", false],
      ["7e4ee1fd", "compaction", true],
    ]);
    expect(await h.pool.branchTask(id, SPROMPT_A)).toMatchObject({ text: "Reply with exactly: ALPHA. No tools." });
    expect(received(h.log).map((event) => event["ev"])).toEqual(["send", "activate", "edit"]);
  }, 60_000);
});

describe("forkTask（TSP：omp --fork 起新任务，再在新进程里回溯）", () => {
  it("新任务记 forkFrom 并用 --fork=<原会话文件> 起；回溯后返回文字；新任务同项目；原任务不动", async () => {
    const h = await harness();
    const { id, file } = await taskWithSession(h);
    const result = await h.pool.forkTask(id, BETA, "before-user");
    expect(result.text).toBe("Reply with exactly: BETA. No tools.");
    expect(result.task.id).not.toBe(id);
    expect(result.task).toMatchObject({ projectId: h.projectId });

    const forkLaunch = h.launches.find((launch) => launch.taskId === result.task.id);
    expect(forkLaunch).toMatchObject({ sessionFile: null, forkFrom: file, args: [`--fork=${file}`] });
    // 原任务只启动过一次、没有被动过（没有往它的进程里发过 /tree：log 里的 /tree 只来自新进程）。
    expect(h.launches.filter((launch) => launch.taskId === id)).toHaveLength(1);
    expect(received(h.log).filter((event) => event["ev"] === "send")).toHaveLength(1);
    expect(h.registry.findTask(id)?.sessionFile).toBe(file);
  }, 60_000);

  it("不带条目（null）= 当前分支最后一条用户消息；新文件落盘后记进 sessionFile 并清掉 forkFrom，之后恢复用 --resume", async () => {
    const h = await harness();
    const { id, file } = await taskWithSession(h);
    // 真实 omp `--fork` 建出自己的新会话文件并报告它；假 omp 报 FAKE_TSP_SESSION_FILE，所以换成一份副本（一个会话文件只挂在一个任务上）。
    const forked = path.join(path.dirname(file), "2026-10-21T18-20-00-000Z_forked.jsonl");
    await copyFile(file, forked);
    h.sessionFile.current = forked;
    const { task, text } = await h.pool.forkTask(id, null, "before-user");
    expect(text).toBe("Reply with exactly: BETA. No tools.");
    await until(() => h.registry.findTask(task.id)?.sessionFile === forked, "the forked task's session file");
    expect(h.registry.findTask(task.id)?.forkFrom ?? null).toBeNull();
    expect(h.registry.findTask(id)?.sessionFile).toBe(file);
    expect(buildTspArgs({ cwd: projectDir, resumeSessionFile: forked, forkSessionFile: null })).toEqual([
      `--resume=${forked}`,
    ]);
  }, 60_000);

  it("没有会话文件、或指的不是用户消息时拒绝，不建任务", async () => {
    const h = await harness();
    h.sessionFile.current = null;
    const blank = await h.pool.createTask({ projectId: h.projectId });
    await expect(h.pool.forkTask(blank.id, null, "before-user")).rejects.toThrow(/no session file yet/);

    const { id } = await taskWithSession(h);
    const before = h.registry.listTasks().length;
    await expect(h.pool.forkTask(id, "b05cb500", "before-user")).rejects.toThrow(/not a user message/);
    await expect(h.pool.forkTask(id, "b05cb500", "after-answer")).rejects.toThrow(/not a user message/);
    expect(h.registry.listTasks()).toHaveLength(before);
  }, 60_000);
});

describe("forkTask after-answer（回答上的“从这里分叉”：到这条回答为止，输入框空着）", () => {
  const ALPHA_ANSWER = "42095935";

  it("当前分支最后一条回答：--fork 后叶子已经在它上面，新进程什么都不收；返回空文字", async () => {
    const h = await harness();
    const { id, file } = await taskWithSession(h);
    const result = await h.pool.forkTask(id, BETA, "after-answer");
    expect(result.text).toBe("");
    expect(result.task.id).not.toBe(id);
    expect(h.launches.find((launch) => launch.taskId === result.task.id)).toMatchObject({
      forkFrom: file,
      args: [`--fork=${file}`],
    });
    expect(received(h.log)).toEqual([]);
    // null = 当前分支最后一条用户消息，同样不用移动。
    expect((await h.pool.forkTask(id, null, "after-answer")).text).toBe("");
    expect(received(h.log)).toEqual([]);
  }, 60_000);

  it("更早的回答：新进程里 /tree → activate 那条助手消息（omp 不预填输入框，所以不发 edit）；返回空文字", async () => {
    const h = await harness();
    const { id } = await taskWithSession(h);
    // 新进程回放 session-tree-answer：和 session-tree 同一份录制，activate 的是 ALPHA 的回答、输入框没有预填（omp 18.18.2 实测的行为）。
    h.fixture.current = "session-tree-answer";
    const result = await h.pool.forkTask(id, ALPHA, "after-answer");
    expect(result.text).toBe("");
    expect(received(h.log)).toEqual([
      { ev: "send", sf: "s:1", id: "j.line/input", text: "/tree" },
      { ev: "activate", sf: "s:1", id: "s.^picker", item: ALPHA_ANSWER },
    ]);
    // 新任务里叶子停在 ALPHA 的回答：ALPHA 是当前，BETA 在别的分支。
    const { nodes } = await h.pool.getSessionTree(result.task.id);
    expect(nodes.map((node) => [node.entryId, node.onCurrentBranch, node.current])).toEqual([
      [ALPHA, true, true],
      [BETA, false, false],
    ]);
  }, 60_000);

  it("不在当前分支上的消息没有可分叉的回答：拒绝，不建任务", async () => {
    const h = await harness();
    const { id } = await taskWithSession(h);
    await h.pool.branchTask(id, BETA);
    const before = h.registry.listTasks().length;
    await expect(h.pool.forkTask(id, BETA, "after-answer")).rejects.toThrow(/no answer on the current branch/);
    expect(h.registry.listTasks()).toHaveLength(before);
  }, 60_000);
});

describe("启动参数", () => {
  it("分叉任务第一次启动用 --fork=<路径>；已有会话文件时 --resume 优先（forkFrom 残留也不会再次分叉）", () => {
    expect(buildTspArgs({ cwd: "C:/p", forkSessionFile: "C:/a b/x.jsonl" })).toEqual(["--fork=C:/a b/x.jsonl"]);
    expect(buildTspArgs({ cwd: "C:/p", resumeSessionFile: "C:/r.jsonl", forkSessionFile: "C:/a.jsonl" })).toEqual([
      "--resume=C:/r.jsonl",
    ]);
    expect(buildTspArgs({ cwd: "C:/p", forkSessionFile: null })).toEqual([]);
  });
});

/** taskWithSession 放会话文件的目录（每个 harness 一个）。 */
const sessionDirOf = () => path.join(scratch, `agent-${counter}`, "sessions", "--e2e--");

/** 一份"回溯出的新文件"：会话头带 parentSession（omp 19.2.1 写原文件路径）；`until` = 只留到这个条目之前。 */
async function rewoundCopy(original: string, file: string, until?: string): Promise<void> {
  const lines = readFileSync(original, "utf8").trimEnd().split("\n");
  const header = JSON.parse(lines[1]!) as Record<string, unknown>;
  const end = until === undefined ? lines.length : lines.findIndex((line) => line.includes(`"id":"${until}"`));
  const head = JSON.stringify({ ...header, id: `${String(header["id"])}-r`, parentSession: original });
  await writeFile(file, [lines[0], head, ...lines.slice(2, end)].join("\n") + "\n");
}

describe("omp 19.2 的回溯换新会话文件", () => {
  it("Edit 回溯到新文件、Undo 回到原文件（omp 19.2.1 录制 rewind-19）：任务跟着换文件，离开的文件记进 leftSessionFiles", async () => {
    const h = await harness();
    const rewound = path.join(sessionDirOf(), "2026-10-21T18-20-00-000Z_rewound.jsonl");
    h.fixture.current = "rewind-19";
    h.env.current = { FAKE_TSP_REWIND_FILE: rewound };
    const { id, file } = await taskWithSession(h);
    // omp 在 Edit 时才建这个文件。
    await rewoundCopy(file, rewound, BETA);
    for (const word of ["ALPHA", "BETA"]) {
      await h.pool.sendPrompt(id, { text: `Reply with exactly the word ${word}. No tools.`, whenBusy: "steer" });
    }
    h.pool.sendTspEvent(id, { ev: "action", sf: "s:1", id: "main/5/tools/edit", act: "edit-turn" });
    await until(() => h.registry.findTask(id)?.sessionFile === rewound, "the task to follow the rewound file");
    expect(h.registry.findTask(id)?.leftSessionFiles).toEqual([file]);
    // 树读新文件：只剩 ALPHA。
    expect((await h.pool.getSessionTree(id)).nodes.map((node) => node.entryId)).toEqual([ALPHA]);
    h.pool.sendTspEvent(id, { ev: "action", sf: "s:1", id: "main/5~1", act: "undo" });
    await until(() => h.registry.findTask(id)?.sessionFile === file, "the task to return to the original file");
    expect(h.registry.findTask(id)?.leftSessionFiles).toEqual([rewound]);
    expect(h.pool.listSessionLinks()).toEqual([
      expect.objectContaining({ id, sessionFile: file, leftSessionFiles: [rewound] }),
    ]);
  }, 60_000);

  it("studio 的 /tree 回溯记下的叶子位置跟着会话文件：omp 之后换到别的文件（复制出的条目 id 一样）就不再套用", async () => {
    const h = await harness();
    const other = path.join(sessionDirOf(), "2026-10-21T18-20-00-000Z_other.jsonl");
    // session-tree 录制回放完（/tree → activate → 清空输入框）之后，omp 换到另一个文件：整份复制，最后一个条目和原文件一样。
    const rows = readFileSync(path.join(root, "fixtures", "tsp", "session-tree.jsonl"), "utf8")
      .trimEnd()
      .split("\n");
    const last = JSON.parse(rows.at(-1)!) as { t: number };
    // 回放 --speed=100：录制里 200 秒之后 = 回放 2 秒之后，回溯和第一次读树早就做完。
    const osc = {
      t: last.t + 200_000,
      dir: "out",
      verb: "osc",
      body: "1337;SetUserVar=omp_session_file=${b64:FAKE_TSP_REWIND_FILE}",
    };
    const fixture = path.join(scratch, `session-tree-switch-${counter}.jsonl`);
    await writeFile(fixture, [...rows, JSON.stringify(osc)].join("\n") + "\n");
    h.fixture.current = fixture;
    h.env.current = { FAKE_TSP_REWIND_FILE: other };
    const { id, file } = await taskWithSession(h);
    await rewoundCopy(file, other);
    await h.pool.branchTask(id, BETA);
    expect((await h.pool.getSessionTree(id)).nodes.map((node) => [node.entryId, node.current])).toEqual([
      [ALPHA, true],
      [BETA, false],
    ]);
    await until(() => h.registry.findTask(id)?.sessionFile === other, "omp to switch files");
    // 新文件的叶子是它最后一个条目（BETA 那一轮），不是在原文件里回溯到的位置。
    expect((await h.pool.getSessionTree(id)).nodes.map((node) => [node.entryId, node.current])).toEqual([
      [ALPHA, false],
      [BETA, true],
    ]);
  }, 60_000);
});
