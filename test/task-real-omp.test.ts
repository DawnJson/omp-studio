// 真实 omp 冒烟：任务池 → 伪终端里的真实 omp（临时 PI_CODING_AGENT_DIR）→ 真实模型，一轮 prompt 跑完。
// 会调真实模型，默认跳过；`STUDIO_REAL_OMP=1 npx vitest run test/task-real-omp.test.ts` 才跑。需要仓库根 .env（STUDIO_TEST_MODEL 和 key）。
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TaskState } from "../src/shared/ipc.ts";
import { findOmpOnPath } from "../src/main/omp/discover.ts";
import { buildTspArgs } from "../src/main/omp/launch-args.ts";
import { TaskPool } from "../src/main/tasks/task-pool.ts";
import { TaskRegistry } from "../src/main/tasks/task-registry.ts";
import { runCommand } from "../src/main/git/exec.ts";
import { sessionLeaseHeld } from "../src/main/history/session-lease.ts";

const enabled = process.env["STUDIO_REAL_OMP"] === "1";
let scratch: string;
let pool: TaskPool | undefined;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "omp-studio 真实-"));
});
afterAll(async () => {
  await pool?.shutdown();
  await rm(scratch, { recursive: true, force: true });
});

describe.skipIf(!enabled)("真实 omp", () => {
  it("createTask → sendPrompt 跑到 prompt_result(completed)，任务回到 idle，会话文件落盘并记进 tasks.json", async () => {
    const dotenv = parseEnv(
      await readFile(process.env["STUDIO_ENV_FILE"] ?? path.join(import.meta.dirname, "..", ".env"), "utf8"),
    );
    const model = dotenv["STUDIO_TEST_MODEL"];
    if (!model) throw new Error(".env has no STUDIO_TEST_MODEL");
    // `provider/id`，或只写 id（`deepseek-flash`）：key 是 DEEPSEEK_* 的，提供商就是 deepseek。
    const slash = model.indexOf("/");
    const testModel =
      slash < 0
        ? { provider: "deepseek", modelId: model }
        : { provider: model.slice(0, slash), modelId: model.slice(slash + 1) };
    const omp = await findOmpOnPath();
    if (!omp) throw new Error("omp is not on PATH");
    const projectDir = path.join(scratch, "项目 目录");
    await mkdir(projectDir);
    // 新的 agent 目录里 omp 会先弹首次运行引导（screen 面板），挡住发送；应用启动时经 `omp config set` 关掉它（setup-wizard-default.ts），这里直接写进临时目录的配置。
    await mkdir(path.join(scratch, "agent"));
    await writeFile(path.join(scratch, "agent", "config.yml"), "startup:\n  setupWizard: false\n", "utf8");
    // .env 的 key 是中转站的：omp 没有换 deepseek 地址的环境变量，用临时 agent 目录的 models.yml 覆盖内置 deepseek 的 baseUrl（不覆盖就 401）。
    if (dotenv["DEEPSEEK_URL"])
      await writeFile(
        path.join(scratch, "agent", "models.yml"),
        `providers:\n  deepseek:\n    baseUrl: ${dotenv["DEEPSEEK_URL"]}\n`,
        "utf8",
      );

    const states: TaskState[] = [];
    const waiters: { predicate: (s: TaskState) => boolean; resolve: (s: TaskState) => void }[] = [];
    const registry = new TaskRegistry(path.join(scratch, "tasks.json"));
    const agentEnv = { ...process.env, PI_CODING_AGENT_DIR: path.join(scratch, "agent") };
    const leaseHeld = (sessionFile: string) =>
      sessionLeaseHeld(async (args) => {
        const result = await runCommand(omp, args, { cwd: scratch, env: agentEnv, timeoutMs: 30_000 });
        return { code: result.code, stdout: result.stdout.toString("utf8"), stderr: result.stderr };
      }, sessionFile);
    pool = new TaskPool({
      registry,
      sessionInUse: leaseHeld,
      getSettings: async () => ({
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
      }),
      tsp: {
        buildLaunch: async (record, project) => ({
          command: omp,
          args: buildTspArgs({
            cwd: project.path,
            // 新任务不带模型（跟随 omp 配置）；这里的临时 agent 目录没有配置，用 .env 里的测试模型。
            model: record.model ?? testModel,
            thinkingLevel: record.thinkingLevel,
            resumeSessionFile: record.sessionFile,
          }),
          cwd: project.path,
          env: { ...process.env, ...dotenv, PI_CODING_AGENT_DIR: path.join(scratch, "agent") },
        }),
        session: {
          appVersion: "0.0.0-test",
          appearance: () => ({ dark: true, reduceMotion: false, hour12: false }),
        },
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
    const created = await pool.createTask({ projectId: project.id });
    await until((s) => s.status === "idle" || s.status === "error");
    expect(pool.listTasks()[0]?.error).toBeNull();
    await pool.sendPrompt(created.id, { text: "用一句中文回答：1+1 等于几？不要调用任何工具。", whenBusy: "steer" });
    const done = await until((s) => s.lastTurn !== null && s.status === "idle");

    expect(done.lastTurn?.status).toBe("completed");
    expect(states.map((s) => s.status).filter((status, i, all) => all[i - 1] !== status)).toEqual([
      "starting",
      "idle",
      "running",
      "idle",
    ]);
    // 回答在节点树里（role omp.assistant）。
    expect(JSON.stringify(pool.getTspSnapshot(created.id).document)).toContain("omp.assistant");
    await until(() => registry.findTask(created.id)?.sessionFile != null);
    const sessionFile = registry.findTask(created.id)?.sessionFile ?? "";
    expect(sessionFile).toContain(path.join(scratch, "agent"));

    // 进程活着时它占着会话的租约（别的 omp 这时打开会悄悄分叉）；关掉（关标签页）后租约放掉，再打开同一个文件照常恢复。
    expect(await leaseHeld(sessionFile)).toBe(true);
    await pool.closeTask(created.id);
    expect(pool.listTasks()[0]?.status).toBe("stopped");
    expect(await leaseHeld(sessionFile)).toBe(false);
    await pool.openTask(created.id);
    await until((s) => s.status === "idle" || s.status === "error");
    expect(pool.listTasks()[0]?.error).toBeNull();
    expect(registry.findTask(created.id)?.sessionFile).toBe(sessionFile);

    // 会话分叉之后回到旧分支中间的消息：omp 的 /tree 这时开在 Branches 图（只列分支末端），studio 要先切到 All。
    const ask = async (text: string) => {
      const before = JSON.stringify(states.at(-1)?.lastTurn ?? null);
      await pool?.sendPrompt(created.id, { text, whenBusy: "steer" });
      await until((s) => s.lastTurn !== null && JSON.stringify(s.lastTurn) !== before && s.status === "idle");
    };
    const entryOf = async (text: string) =>
      (await pool?.getSessionTree(created.id))?.nodes.find((node) => node.text === text)?.entryId ?? "";
    await ask("Reply with exactly: TWO. No tools.");
    await ask("Reply with exactly: THREE. No tools.");
    const two = await entryOf("Reply with exactly: TWO. No tools.");
    await pool.branchTask(created.id, two);
    await ask("Reply with exactly: FOUR. No tools.");
    expect(await pool.branchTask(created.id, two)).toMatchObject({ text: "Reply with exactly: TWO. No tools." });
  }, 240_000);
});
