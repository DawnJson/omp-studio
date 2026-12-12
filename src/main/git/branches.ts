// 列分支、切换分支（Git 菜单"切换分支…"）：`git switch`，不带 force、不 stash；本地改动会被覆盖时 git 拒绝，原话带回界面。
// 本地分支和远端分支都按主进程现列的为准，不信渲染进程传来的名字；新建的名字先过 `git check-ref-format`。
import type { GitBranches, GitSwitchResult, GitSwitchTarget } from "../../shared/git.ts";
import { log } from "../log/log.ts";
import { failureMessage, gitRaw, gitText } from "./exec.ts";
import { currentBranch, requireRepoRoot } from "./repo.ts";

export async function listBranches(cwd: string): Promise<GitBranches> {
  const root = await requireRepoRoot(cwd);
  const [refs, remotes, current] = await Promise.all([
    gitText(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes"]),
    gitText(root, ["remote"]),
    currentBranch(root),
  ]);
  const remoteNames = remotes.split("\n").filter(Boolean);
  const local: string[] = [];
  const remote: GitBranches["remote"] = [];
  for (const ref of refs.split("\n").filter(Boolean)) {
    if (ref.startsWith("refs/heads/")) {
      local.push(ref.slice("refs/heads/".length));
      continue;
    }
    const short = ref.slice("refs/remotes/".length);
    // remote 名里可以有斜杠：按已配置的 remote 认前缀，`origin/HEAD` 这种符号引用不列。
    const owner = remoteNames.find((name) => short.startsWith(`${name}/`));
    const name = owner === undefined ? "" : short.slice(owner.length + 1);
    if (name !== "" && name !== "HEAD") remote.push({ ref: short, name });
  }
  const locals = new Set(local);
  return { current, local, remote: remote.filter((branch) => !locals.has(branch.name)) };
}

/** 能当新分支名：`refs/heads/<name>` 是合法的引用名，且不以 `-` 开头（会被当成选项）。 */
async function validBranchName(root: string, name: string): Promise<boolean> {
  if (name === "" || name.startsWith("-")) return false;
  return (await gitRaw(root, ["check-ref-format", `refs/heads/${name}`])).code === 0;
}

export async function switchBranch(cwd: string, target: GitSwitchTarget): Promise<GitSwitchResult> {
  const root = await requireRepoRoot(cwd);
  const branches = await listBranches(root);
  let branch: string;
  let args: string[];
  switch (target.kind) {
    case "local":
      if (!branches.local.includes(target.name)) throw new Error("unknown local branch");
      branch = target.name;
      args = ["switch", "--no-guess", branch];
      break;
    case "remote": {
      const found = branches.remote.find((candidate) => candidate.ref === target.ref);
      if (found === undefined) throw new Error("unknown remote branch");
      branch = found.name;
      args = ["switch", "--no-guess", "--create", branch, "--track", found.ref];
      break;
    }
    case "create":
      branch = target.name.trim();
      if (!(await validBranchName(root, branch)))
        return { kind: "failed", message: `"${branch}" is not a valid branch name` };
      if (branches.local.includes(branch)) return { kind: "failed", message: `branch "${branch}" already exists` };
      args = ["switch", "--no-guess", "--create", branch];
      break;
  }
  const result = await gitRaw(root, args);
  if (result.code === 0) return { kind: "switched", branch };
  log.warn("git switch failed", failureMessage(result));
  return { kind: "failed", message: failureMessage(result) };
}
