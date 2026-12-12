// 切换分支（src/main/git/branches.ts）：在真实临时仓库里跑，目录名带空格和中文。
import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listBranches, switchBranch } from "../src/main/git/branches.ts";
import { makeRepo, makeScratch, put, sh } from "./git-helpers.ts";

let scratch: string;
let n = 0;
beforeAll(async () => {
  scratch = await makeScratch("branches");
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const fresh = () => makeRepo(scratch, `仓库 ${++n}`);

describe("列分支", () => {
  it("本地分支按最近提交排在前；远端分支只列本地没有的，不列 origin/HEAD", async () => {
    const dir = await fresh();
    const remote = path.join(scratch, `远端 ${n}.git`);
    sh(scratch, "init", "--bare", "-b", "main", remote);
    sh(dir, "remote", "add", "origin", remote);
    sh(dir, "push", "-q", "origin", "main");
    sh(dir, "switch", "-q", "-c", "功能/新");
    await put(dir, "a.txt", "changed\n");
    // 提交时间定在将来：和模板仓库的提交不会落在同一秒，排序是确定的。
    execFileSync("git", ["commit", "-qam", "新"], {
      cwd: dir,
      env: { ...process.env, GIT_COMMITTER_DATE: "2099-01-01T00:00:00" },
    });
    sh(dir, "push", "-q", "origin", "功能/新:远端独有");
    sh(dir, "remote", "set-head", "origin", "main");
    sh(dir, "fetch", "-q", "origin");

    expect(await listBranches(dir)).toEqual({
      current: "功能/新",
      local: ["功能/新", "main"],
      remote: [{ ref: "origin/远端独有", name: "远端独有" }],
    });
  });
});

describe("切换", () => {
  it("切到本地分支；从当前提交新建；远端分支建同名本地分支并跟踪它", async () => {
    const dir = await fresh();
    sh(dir, "branch", "旧-分支");
    expect(await switchBranch(dir, { kind: "local", name: "旧-分支" })).toEqual({
      kind: "switched",
      branch: "旧-分支",
    });
    expect(sh(dir, "branch", "--show-current")).toBe("旧-分支");

    expect(await switchBranch(dir, { kind: "create", name: "  feature/x  " })).toEqual({
      kind: "switched",
      branch: "feature/x",
    });
    expect(sh(dir, "branch", "--show-current")).toBe("feature/x");

    const remote = path.join(scratch, `远端 ${n}.git`);
    sh(scratch, "init", "--bare", "-b", "main", remote);
    sh(dir, "remote", "add", "origin", remote);
    sh(dir, "push", "-q", "origin", "main:只在远端");
    sh(dir, "fetch", "-q", "origin");
    expect(await switchBranch(dir, { kind: "remote", ref: "origin/只在远端" })).toEqual({
      kind: "switched",
      branch: "只在远端",
    });
    expect(sh(dir, "rev-parse", "--abbrev-ref", "只在远端@{upstream}")).toBe("origin/只在远端");
  });

  it("本地改动会被覆盖时 git 拒绝：返回 failed 和原话，分支和改动都不动", async () => {
    const dir = await fresh();
    sh(dir, "switch", "-q", "-c", "other");
    await put(dir, "a.txt", "other\n");
    sh(dir, "commit", "-qam", "other");
    sh(dir, "switch", "-q", "main");
    await put(dir, "a.txt", "未提交的改动\n");

    const result = await switchBranch(dir, { kind: "local", name: "other" });
    expect(result.kind).toBe("failed");
    expect(result.kind === "failed" && result.message).toMatch(/would be overwritten/);
    expect(sh(dir, "branch", "--show-current")).toBe("main");
    expect(sh(dir, "diff", "--name-only")).toBe("a.txt");
  });

  it("新分支名不合法、已存在、以 - 开头都是 failed，不调用 switch；不认识的本地 / 远端分支直接拒绝", async () => {
    const dir = await fresh();
    for (const name of ["a..b", "with space", "-f", "@{-1}", "main"]) {
      expect((await switchBranch(dir, { kind: "create", name })).kind, name).toBe("failed");
    }
    expect(sh(dir, "branch", "--format=%(refname:short)")).toBe("main");
    await expect(switchBranch(dir, { kind: "local", name: "-f" })).rejects.toThrow(/unknown local branch/);
    await expect(switchBranch(dir, { kind: "remote", ref: "origin/x" })).rejects.toThrow(/unknown remote branch/);
  });
});
