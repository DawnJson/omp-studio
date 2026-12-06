// 发图临时目录的启动清理（src/main/tasks/staged-images.ts）：只删一天没动过的任务子目录，别的实例正在用的不碰。
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pruneStagedImages } from "../src/main/tasks/staged-images.ts";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "omp-studio 发图清理-"));
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const HOUR = 60 * 60 * 1000;

describe("pruneStagedImages", () => {
  it("删掉超过一天没动的任务目录（连同里面的图），一天内的留着", async () => {
    const root = path.join(scratch, "images");
    const now = Date.now();
    const stale = path.join(root, "t-stale");
    const fresh = path.join(root, "t-fresh");
    for (const dir of [stale, fresh]) {
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "1-0.png"), "x");
    }
    await utimes(stale, new Date(now - 25 * HOUR), new Date(now - 25 * HOUR));
    await utimes(fresh, new Date(now - 23 * HOUR), new Date(now - 23 * HOUR));
    await pruneStagedImages(root, now);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(path.join(fresh, "1-0.png"))).toBe(true);
  });

  it("根目录不在（从没发过图）时什么也不做", async () => {
    await expect(pruneStagedImages(path.join(scratch, "missing"), Date.now())).resolves.toBeUndefined();
  });
});
