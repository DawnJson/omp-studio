// 真实 omp 契约：studio 等 omp 回话的命令（会话开关、待办、/jobs kill、目标暂停）在当前 omp 上走得通。
// omp 改了回话的形式（19.x 把 toast 换成 notice 行，#38）时这里先红。升级托管 omp、或调高 MIN_OMP_VERSION 之前跑一遍：
//   STUDIO_REAL_OMP=1 npx vitest run test/command-replies-real-omp.test.ts
// 不调模型（临时 agent 目录、没有 key；`/goal` 触发的那一轮报鉴权失败，不影响断言）。用 PATH 上的 omp。
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StudioSettings, TaskState } from "../src/shared/ipc.ts";
import type { TaskCommand } from "../src/shared/omp-output/index.ts";
import { findOmpOnPath } from "../src/main/omp/discover.ts";
import { buildTspArgs } from "../src/main/omp/launch-args.ts";
import { TaskPool } from "../src/main/tasks/task-pool.ts";
import { TaskRegistry } from "../src/main/tasks/task-registry.ts";

const enabled = process.env["STUDIO_REAL_OMP"] === "1";
let scratch: string;
let pool: TaskPool | undefined;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "omp-studio 回话-"));
});
afterAll(async () => {
  await pool?.shutdown();
  await rm(scratch, { recursive: true, force: true });
});

const settings: StudioSettings = {
  locale: "en",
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

describe.skipIf(!enabled)("真实 omp：命令的回话", () => {
  it("开关、待办、/jobs kill、目标暂停都拿到结果，不超时", async () => {
    const omp = await findOmpOnPath();
    if (!omp) throw new Error("omp is not on PATH");
    const agentDir = path.join(scratch, "agent");
    await mkdir(agentDir);
    await writeFile(
      path.join(agentDir, "config.yml"),
      "startup:\n  setupWizard: false\nmodelPresets:\n  fast:\n    modelRoles:\n      default: anthropic/claude-sonnet-4-5\n",
      "utf8",
    );
    const projectDir = path.join(scratch, "项目 目录");
    await mkdir(projectDir);

    const states: TaskState[] = [];
    const waiters: { predicate: (s: TaskState) => boolean; resolve: (s: TaskState) => void }[] = [];
    pool = new TaskPool({
      registry: new TaskRegistry(path.join(scratch, "tasks.json")),
      sessionInUse: async () => false,
      getSettings: async () => settings,
      tsp: {
        buildLaunch: async (record, project) => ({
          command: omp,
          args: buildTspArgs({ cwd: project.path, noSession: true, resumeSessionFile: record.sessionFile }),
          cwd: project.path,
          env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
        }),
        session: { appVersion: "0.0.0-test", appearance: () => ({ dark: true, reduceMotion: false, hour12: false }) },
      },
      events: {
        state: (state) => {
          states.push(state);
          for (const waiter of waiters.slice()) {
            if (!waiter.predicate(state)) continue;
            waiters.splice(waiters.indexOf(waiter), 1);
            waiter.resolve(state);
          }
        },
        notice: () => {},
        taskRemoved: () => {},
      },
    });
    await pool.init();
    const until = (predicate: (s: TaskState) => boolean) => {
      const latest = states.at(-1);
      if (latest && predicate(latest)) return Promise.resolve(latest);
      const { promise, resolve } = Promise.withResolvers<TaskState>();
      waiters.push({ predicate, resolve });
      return promise;
    };

    const project = await pool.ensureProject(projectDir);
    const { id } = await pool.createTask({ projectId: project.id });
    await until((s) => s.status === "idle");
    const run = (command: TaskCommand) => pool!.runTaskCommand(id, command);

    await run({ kind: "toggle", name: "advisor", on: true });
    await until((s) => s.sessionToggles.advisor === true);
    await run({ kind: "toggle", name: "advisor", on: false });
    await until((s) => s.sessionToggles.advisor === false);
    await run({ kind: "toggle", name: "skillful", on: false });
    await until((s) => s.sessionToggles.skillful === false);
    await run({ kind: "toggle", name: "computer", on: false });
    await until((s) => s.sessionToggles.computer === false);

    await run({ kind: "todo", op: "append", phase: "Alpha", task: "First task" });
    await until((s) => s.todoPhases.length === 1);
    await expect(run({ kind: "todo", op: "start", target: "zzz" })).rejects.toThrow(/zzz/);
    await run({ kind: "todo", op: "start", target: "First" });

    await expect(run({ kind: "jobsKill", id: "bg_9" })).resolves.toMatchObject({
      text: expect.stringContaining("bg_9"),
    });

    // /modelpreset：19.6.1 改配置成功时什么都不发（state 类状态句），失败是 warning 行。save / delete 不要模型，能走成功；
    // 没有 key 时 switch / clear 找不到能用的模型，omp 拒绝，原文抛出。
    const config = () => readFile(path.join(agentDir, "config.yml"), "utf8");
    await run({ kind: "modelPreset", op: "save", name: "keep" });
    expect(await config()).toMatch(/^ {2}keep:/m);
    await run({ kind: "modelPreset", op: "delete", name: "keep" });
    expect(await config()).not.toMatch(/^ {2}keep:/m);
    await expect(run({ kind: "modelPreset", op: "switch", name: "fast" })).rejects.toThrow(
      /^Preset "fast" not applied/,
    );
    await expect(run({ kind: "modelPreset", op: "clear" })).rejects.toThrow(/^Model preset not cleared/);

    await pool.taskGoal(id, "create", "ship it");
    await expect(pool.taskGoal(id, "pause")).resolves.toMatchObject({ status: "paused" });
  }, 120_000);
});
