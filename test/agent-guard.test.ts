import path from "node:path";
import { describe, expect, test } from "vitest";
import { guardToolCall, type GuardContext } from "../.omp/extensions/agent-guard.ts";

const home = path.resolve("/home/owner");
const localAppData = path.resolve("/home/owner/AppData/Local");
const main: GuardContext = { agentKind: "main", githubToken: false, home, localAppData };
const sub: GuardContext = { ...main, agentKind: "sub" };
const bash = (command: string, ctx: GuardContext = main) => guardToolCall("bash", { command }, ctx);

describe("bash", () => {
  test.each([
    "npx playwright test test/e2e/tsp.e2e.ts 2>&1 | head -40",
    "STUDIO_REAL_OMP=1 npx vitest run test/task-real-omp.test.ts | head",
    "export PI_CODING_AGENT_DIR=/tmp/agent",
    "export HOME=/tmp/x && omp --version",
    "git push --force origin main",
    "git push -f origin main",
    "git push origin +main",
    "git commit --no-verify -m x",
    "taskkill //IM omp-studio.exe //F",
    "rm -rf ~/.omp/agent/sessions",
    "sed -i s/a/b/ $HOME/.omp/agent/config.yml",
    `echo x > ${home.replaceAll("\\", "/")}/.omp/agent/models.yml`,
    `Remove-Item "${path.join(localAppData, "Programs", "omp-studio")}" -Recurse`,
  ])("拦下 %s", (command) => {
    expect(bash(command)).not.toBeNull();
  });

  test.each([
    "npx playwright test test/e2e/tsp.e2e.ts > out.log 2>&1; tail -40 out.log",
    "npx playwright test test/e2e/tsp.e2e.ts > out.log 2>&1; grep -E 'failed' out.log | head -30",
    "git log --oneline | head -5",
    "PI_CODING_AGENT_DIR=/tmp/agent omp --version",
    "(HOME=/tmp/x omp --version)",
    "git push origin main",
    "git push origin main; rm -f out.log",
    "git checkout -- src/a.ts",
    "cat ~/.omp/agent/config.yml",
    "ls ~/.omp 2>/dev/null | head; find ~/.omp -maxdepth 3 -iname '*x*' 2>/dev/null",
    "ls ~/.omp/extensions > /dev/null 2>&1",
    "ls .omp/extensions && rm .omp/extensions/old.ts",
    "taskkill //PID 1234 //F",
  ])("放行 %s", (command) => {
    expect(bash(command)).toBeNull();
  });

  test("子代理不动工作区的 git 状态，主会话可以", () => {
    for (const command of ["git checkout main", "git restore x", "git stash", "git reset --hard", "git clean -fd"])
      expect(bash(command, sub)).not.toBeNull();
    expect(bash("git stash", main)).toBeNull();
    expect(bash("git show HEAD:src/a.ts", sub)).toBeNull();
  });

  test("有 GITHUB_TOKEN 时 push / gh 要先去掉它", () => {
    const withToken = { ...main, githubToken: true };
    expect(bash("git push origin main", withToken)).not.toBeNull();
    expect(bash("gh run list --limit 3", withToken)).not.toBeNull();
    expect(bash("(unset GITHUB_TOKEN; git push origin main)", withToken)).toBeNull();
    expect(bash("env -u GITHUB_TOKEN gh run list", withToken)).toBeNull();
  });
});

describe("write / edit", () => {
  test("不写 ~/.omp 和装好的 omp-studio", () => {
    expect(guardToolCall("write", { path: "~/.omp/agent/config.yml", content: "x" }, main)).not.toBeNull();
    expect(
      guardToolCall("write", { path: path.join(localAppData, "Programs", "omp-studio", "a.txt"), content: "x" }, main),
    ).not.toBeNull();
    expect(
      guardToolCall("edit", { input: `@@:open ${path.join(home, ".omp", "x.yml")}\n@@:find\na\n@@:rep\nb` }, main),
    ).not.toBeNull();
    expect(guardToolCall("write", { path: "src/a.ts", content: "x" }, main)).toBeNull();
    expect(
      guardToolCall("edit", { input: "@@:open .omp/extensions/check-gate.ts\n@@:find\na\n@@:rep\nb" }, main),
    ).toBeNull();
  });

  test(".ps1 有非 ASCII 字符时要带 BOM", () => {
    expect(guardToolCall("write", { path: "a.ps1", content: "# 中文注释\nGet-Process" }, main)).not.toBeNull();
    expect(guardToolCall("write", { path: "a.ps1", content: "\uFEFF# 中文注释\nGet-Process" }, main)).toBeNull();
    expect(guardToolCall("write", { path: "a.ps1", content: "Get-Process" }, main)).toBeNull();
  });
});
