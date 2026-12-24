// 防的是：一个代理在跑 e2e 时另一个 build，e2e 读到换了一半的 out/。
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { lockOut } from "../scripts/out-lock.ts";

const dir = mkdtempSync(path.join(os.tmpdir(), "omp-studio-lock-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("有人拿着就失败并说出是谁；放掉之后拿得到", () => {
  const file = path.join(dir, "a.lock");
  const unlock = lockOut("跑 e2e", file);
  expect(() => lockOut("npm run build", file)).toThrow(/跑 e2e/);
  unlock();
  lockOut("npm run build", file)();
});

it("持有者进程已经不在的锁会被接手", () => {
  const file = path.join(dir, "b.lock");
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  writeFileSync(file, JSON.stringify({ pid: dead, what: "跑 e2e" }));
  lockOut("npm run build", file)();
});
