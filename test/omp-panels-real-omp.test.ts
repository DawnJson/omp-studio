// 真实 omp 冒烟（/btw）：omp 换了这里的节点结构时单测的录制照样绿、界面悄悄失灵（19.8 就是），这里先红。
// 用本地假的 OpenAI 兼容服务，不调真实模型、不需要 key；默认跳过：`STUDIO_REAL_OMP=1 npx vitest run test/omp-panels-real-omp.test.ts`。
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { findOmpOnPath } from "../src/main/omp/discover.ts";
import { buildTspArgs } from "../src/main/omp/launch-args.ts";
import { TaskPool } from "../src/main/tasks/task-pool.ts";
import { TaskRegistry } from "../src/main/tasks/task-registry.ts";
import { startFakeOpenAi, type FakeOpenAi } from "./fake-openai/server.ts";

const enabled = process.env["STUDIO_REAL_OMP"] === "1";
let scratch: string;
let server: FakeOpenAi | undefined;
let pool: TaskPool | undefined;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "omp-studio 面板-"));
});
afterAll(async () => {
  await pool?.shutdown();
  await server?.close();
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe.skipIf(!enabled)("omp 的面板 × 真实 omp", () => {
  it("/btw：问完拿到回答并收尾；同一个话题能追问", async () => {
    const omp = await findOmpOnPath();
    if (!omp) throw new Error("omp is not on PATH");
    server = await startFakeOpenAi({ models: ["fake-chat"], reply: "FAKE-REPLY" });
    const agentDir = path.join(scratch, "agent");
    const projectDir = path.join(scratch, "项目");
    await mkdir(agentDir);
    await mkdir(projectDir);
    await writeFile(path.join(agentDir, "config.yml"), "startup:\n  setupWizard: false\n");
    await writeFile(
      path.join(agentDir, "models.yml"),
      `providers:\n  fake:\n    baseUrl: ${server.baseUrl}\n    api: openai-completions\n    auth: none\n    models:\n      - id: fake-chat\n`,
    );
    pool = new TaskPool({
      registry: new TaskRegistry(path.join(scratch, "tasks.json")),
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
        buildLaunch: async (_record, project) => ({
          command: omp,
          args: buildTspArgs({ cwd: project.path, model: { provider: "fake", modelId: "fake-chat" } }),
          cwd: project.path,
          env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
        }),
        session: { appVersion: "0.0.0-test", appearance: () => ({ dark: true, reduceMotion: false, hour12: false }) },
      },
      events: { state: () => {}, notice: () => {}, taskRemoved: () => {} },
    });
    await pool.init();
    const project = await pool.ensureProject(projectDir);
    const { id } = await pool.createTask({ projectId: project.id });
    const task = () => pool!.listTasks().find((candidate) => candidate.id === id)!;
    await vi.waitFor(() => expect(task().status).toBe("idle"), { timeout: 60_000 });
    await pool.sendPrompt(id, { text: "hello", whenBusy: "steer" });
    await vi.waitFor(() => expect(task().lastTurn?.status).toBe("completed"), { timeout: 60_000 });

    // 带行内代码：19.8 的便签把它拆成单独的 span、去掉反引号，要还原才认得出是我们问的那句。
    const topic = await pool.askBtw(id, "what does `ls -a` do?");
    const record = async () => (await pool!.getBtw(id)).find((candidate) => candidate.id === topic);
    await vi.waitFor(async () => expect(await record()).toMatchObject({ status: "complete", answer: "FAKE-REPLY" }), {
      timeout: 30_000,
    });
    await pool.askBtw(id, "and `ls -l`?", topic);
    await vi.waitFor(
      async () =>
        expect((await record())?.followUps).toMatchObject([
          { question: "and `ls -l`?", status: "complete", answer: "FAKE-REPLY" },
        ]),
      { timeout: 30_000 },
    );
  }, 240_000);
});
