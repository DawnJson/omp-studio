// 防的是：没登录时设置页、登录列表每次先干等 omp 联网找模型再失败重起；以及反过来，其实有模型却一直按"没有模型"显示。
// 假 omp 照 19.8.12 的行为：没有 --model 又没有可用模型时握手前以 1 退出；有没有模型看一个文件在不在。
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ServiceProcess } from "../src/main/service/service-process.ts";

const FAKE = `
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
const [log, models] = process.argv.slice(2);
const placeholder = process.argv.includes("--model");
appendFileSync(log, placeholder ? "placeholder\\n" : "normal\\n");
if (!placeholder && !existsSync(models)) {
  process.stderr.write("No default model selected. Use /login\\n");
  process.exit(1);
}
const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\\n");
send({ type: "ready", protocolVersion: 1, supportedProtocolVersions: [1] });
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, type } = JSON.parse(line);
  const data = type === "get_available_models"
    ? { models: existsSync(models) ? [{ provider: "p", id: "real" }] : [] }
    : { model: { provider: "p", id: placeholder ? "placeholder" : "real" } };
  send({ type: "response", id, command: type, success: true, data });
}).on("close", () => process.exit(0));
`;

let dir: string;
let service: ServiceProcess;
let cached: boolean;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "omp-studio-service-"));
  await writeFile(path.join(dir, "fake.mjs"), FAKE);
  await writeFile(path.join(dir, "log"), "");
  cached = false;
  service = new ServiceProcess({
    cwd: async () => dir,
    buildLaunch: async (cwd, model) => ({
      command: process.execPath,
      args: [
        path.join(dir, "fake.mjs"),
        path.join(dir, "log"),
        path.join(dir, "models"),
        ...(model ? ["--model", model] : []),
      ],
      cwd,
      env: process.env,
    }),
    hadModels: () => cached,
    assignJob: () => {},
    idleCloseMs: 60_000,
  });
});
afterEach(async () => {
  await service.omp.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const starts = async () => (await readFile(path.join(dir, "log"), "utf8")).trim().split("\n");

describe("ServiceProcess", () => {
  it("没读到过模型：直接用占位起，不先失败一次；没有默认模型", async () => {
    expect(await service.state()).toBeNull();
    expect(await starts()).toEqual(["placeholder"]);
  });

  it("缓存里没有、其实有模型（终端里登录过）：换成正常启动，给出真的默认模型", async () => {
    await writeFile(path.join(dir, "models"), "");
    expect((await service.state())?.model?.id).toBe("real");
    expect(await starts()).toEqual(["placeholder", "normal"]);
  });

  it("换启动方式时不打断手上的操作（正在登录）", async () => {
    await writeFile(path.join(dir, "models"), "");
    const { promise: login, resolve: finishLogin } = Promise.withResolvers<void>();
    const { promise: started, resolve: loginStarted } = Promise.withResolvers<void>();
    const busy = service.omp.use(async (connection) => {
      loginStarted();
      await login;
      return await connection.request("get_available_models");
    });
    await started;
    const state = service.state();
    // 另一个操作还没做完：旧进程照常能答。
    expect((await service.omp.use((connection) => connection.request("get_available_models"))).models).toHaveLength(1);
    expect(await starts()).toEqual(["placeholder"]);
    finishLogin();
    expect((await busy).models).toHaveLength(1);
    expect((await state)?.model?.id).toBe("real");
  });

  it("以前有模型、现在没了（退出登录）：失败一次后用占位起", async () => {
    cached = true;
    expect(await service.state()).toBeNull();
    expect(await starts()).toEqual(["normal", "placeholder"]);
  });

  it("有模型的正常启动，只起一次", async () => {
    cached = true;
    await writeFile(path.join(dir, "models"), "");
    expect((await service.state())?.model?.id).toBe("real");
    expect(await starts()).toEqual(["normal"]);
  });
});
