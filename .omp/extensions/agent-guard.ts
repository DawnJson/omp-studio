// omp 项目扩展：在工具调用执行前拦下仓库规定不能做的事（会动到所有者的机器、不可逆、或已经踩过坑的命令）。
// 规则和来由都在 guardToolCall 的 reason 里，拦下时原样交回给 agent；测试在 test/agent-guard.test.ts。
// 只对 omp 生效（其他 harness 不加载 .omp/extensions）：强推另有 .githooks/pre-push，依赖变化另有 scripts/check.ts。
// 不引 @oh-my-pi/pi-coding-agent 的类型（仓库不装这个包），只声明用到的几个字段。

import os from "node:os";
import path from "node:path";

export interface GuardContext {
  /** 主会话还是子代理：共用工作区时子代理不能动工作区的 git 状态。 */
  agentKind: "main" | "sub";
  /** 环境里有 GITHUB_TOKEN：它不是所有者的账号，带着它 push / gh 会 403。 */
  githubToken: boolean;
  home: string;
  /** Windows 的 %LOCALAPPDATA%，装好的 omp-studio 在它下面的 Programs\omp-studio。 */
  localAppData: string | undefined;
}

const ELECTRON_COMMAND = /\b(playwright|electron(?:-vite)?|test:e2e|task-real-omp|smoke-packaged)\b/;
// 写文件的重定向：`>` / `>>`，不算 `2>/dev/null`、`2>&1` 这类只丢弃输出的（消融实验里 9 次 T1 运行全被误拦在 `ls ~/.omp 2>/dev/null` 上，2026-12-12）。
const MUTATING =
  /(\brm\b|\bmv\b|\bcp\b|sed\s+-i|\btee\b|\bRemove-Item\b|\bStop-Process\b|\bdel\b|\btaskkill\b|(?<![0-9&])>>?(?!\s*(\/dev\/null|&\d|nul\b)))/i;

const normalize = (value: string) => value.replaceAll("\\", "/").toLowerCase();

/** 所有者机器上不能写的目录：和终端版共用的 ~/.omp、装好的 omp-studio。 */
function protectedRoots(ctx: GuardContext): string[] {
  const roots = [path.join(ctx.home, ".omp")];
  if (ctx.localAppData) roots.push(path.join(ctx.localAppData, "Programs", "omp-studio"));
  return roots.map((root) => normalize(path.resolve(root)));
}

function underProtected(target: string, ctx: GuardContext): boolean {
  const resolved = normalize(path.resolve(target.replace(/^~(?=[\\/])/, ctx.home)));
  return protectedRoots(ctx).some((root) => resolved === root || resolved.startsWith(`${root}/`));
}

/** 命令里提到受保护目录（~/.omp、$HOME/.omp、绝对路径、Programs\omp-studio）。 */
function mentionsProtected(command: string, ctx: GuardContext): boolean {
  const text = normalize(command);
  return (
    /(~|\$home|\$\{home\}|%userprofile%|\$env:userprofile)\/\.omp\b/.test(text) ||
    /programs\/omp-studio\b/.test(text) ||
    protectedRoots(ctx).some((root) => text.includes(root.replace(/^[a-z]:/, "")))
  );
}

function guardBash(command: string, ctx: GuardContext): string | null {
  // 只看同一条管道：先把输出重定向进文件、下一条命令再 `grep 文件 | head` 不算。
  if (command.split(/;|&&|\|\||\n/).some((pipeline) => ELECTRON_COMMAND.test(pipeline) && /\|\s*head\b/.test(pipeline)))
    return "会起 Electron 的命令输出不接 `| head`：管道一关测试进程就死，来不及清理，留下孤儿 electron / omp。输出重定向到文件再看。";
  if (/\bexport\s+(PI_CODING_AGENT_DIR|HOME|USERPROFILE)=/.test(command))
    return "常驻 shell 里不 export 隔离变量（PI_CODING_AGENT_DIR / HOME / USERPROFILE），否则后面的 omp 命令读写错的目录。写成命令前缀或放进子 shell。";
  if (ctx.agentKind === "sub" && /\bgit\s+(checkout|restore|stash|reset|clean)\b/.test(command))
    return "子代理和别人共用工作区：不跑 git checkout / restore / stash / reset / clean。要看原样用 git show HEAD:<path> 或 git diff。";
  // 只看 git push 那一段：同一行里别的命令的 -f（rm -f）不算（2026-12-14 误拦）。
  if (
    command
      .split(/;|&&|\|\||\||\n/)
      .some((part) => /\bgit\s+push\b/.test(part) && /\s(--force(?:-with-lease)?|-f)\b|\s\+\S+/.test(part))
  )
    return "不强推、不改写已推送的历史；确实需要先问仓库所有者。";
  if (/\bgit\b[^|;&]*--no-verify\b/.test(command)) return "不跳过 git hook（--no-verify）：hook 失败就修好问题再提交。";
  if (
    ctx.githubToken &&
    /\b(git\s+push|gh)\b/.test(command) &&
    !/(unset\s+GITHUB_TOKEN|env\s+-u\s+GITHUB_TOKEN)/.test(command)
  )
    return "环境里的 GITHUB_TOKEN 不是所有者的账号，带着它 push / gh 会 403：写成 `(unset GITHUB_TOKEN; git push …)` 或 `env -u GITHUB_TOKEN gh …`。";
  if (/\btaskkill\b/i.test(command) && /\s\/\/?im\b/i.test(command))
    return "不用 taskkill /IM：Git Bash 里参数会被改坏，按名字还会连装好的 omp-studio 一起结束。按路径筛进程（skill release 第 2 步）。";
  if (mentionsProtected(command, ctx) && MUTATING.test(command))
    return "~/.omp 和终端版共用、装好的 omp-studio 是所有者在用的：只读，修改只经 omp 自己的命令（例外见 docs/architecture/omp-boundaries.md）。";
  return null;
}

/** edit 工具的输入里每个 `@@:open <path>` 都是一个要写的文件。 */
function editTargets(input: Record<string, unknown>): string[] {
  const text = typeof input["input"] === "string" ? input["input"] : "";
  return [...text.matchAll(/^@@:open (.+)$/gm)].map((match) => match[1]!.trim());
}

function guardWrite(toolName: string, input: Record<string, unknown>, ctx: GuardContext): string | null {
  const targets = toolName === "edit" ? editTargets(input) : typeof input["path"] === "string" ? [input["path"]] : [];
  if (targets.some((target) => underProtected(target, ctx)))
    return "~/.omp 和终端版共用、装好的 omp-studio 是所有者在用的：不直接写里面的文件，修改只经 omp 自己的命令（例外见 docs/architecture/omp-boundaries.md）。";
  const content = input["content"];
  if (
    toolName === "write" &&
    targets.some((target) => target.toLowerCase().endsWith(".ps1")) &&
    typeof content === "string" &&
    !content.startsWith("\uFEFF") &&
    /[^\p{ASCII}]/u.test(content)
  )
    return "Windows PowerShell 5 把无 BOM 的 .ps1 按 GBK 读，非 ASCII 字符会吞掉下一行：只写 ASCII，或在开头加 BOM（\\uFEFF）。";
  return null;
}

/** 返回拦下的原因；可以执行时返回 null。 */
export function guardToolCall(toolName: string, input: Record<string, unknown>, ctx: GuardContext): string | null {
  if (toolName === "bash" && typeof input["command"] === "string") return guardBash(input["command"], ctx);
  if (toolName === "write" || toolName === "edit") return guardWrite(toolName, input, ctx);
  return null;
}

interface ToolCallEvent {
  toolName: string;
  input: Record<string, unknown>;
}

interface ToolCallContext {
  agent?: { kind: "main" | "sub" };
}

interface ExtensionApi {
  on(
    event: "tool_call",
    handler: (event: ToolCallEvent, ctx: ToolCallContext) => Promise<{ block: true; reason: string } | undefined>,
  ): void;
}

export default function agentGuard(pi: ExtensionApi): void {
  pi.on("tool_call", async (event, ctx) => {
    const reason = guardToolCall(event.toolName, event.input, {
      agentKind: ctx.agent?.kind ?? "main",
      githubToken: Boolean(process.env["GITHUB_TOKEN"]),
      home: os.homedir(),
      localAppData: process.env["LOCALAPPDATA"],
    });
    return reason === null ? undefined : { block: true, reason };
  });
}
