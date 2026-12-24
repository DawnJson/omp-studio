// 从 omp 官方仓库的一个 tag 提取它用到的全部 role，或检查 studio 现在写的 role 在那一版里还在不在（来由见 omp-role-scan.ts）。
// 用法：npm run omp:update-roles -- <omp 版本>   写 scripts/omp-roles.generated.json（check.ts 离线对照它）
//       npm run omp:check-roles [-- <omp 版本>]  不写文件，默认对照最新发布版；有对不上的退出码 1（.github/workflows/omp-drift.yml 每天跑）
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { roleUses, unknownRoles, type OmpRoles } from "./omp-role-scan.ts";

const REPO = "https://github.com/can1357/oh-my-pi";
const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const wanted = args.find((arg) => !arg.startsWith("--"));
if (wanted === undefined ? !checkOnly : !/^\d+\.\d+\.\d+$/.test(wanted)) {
  console.error("用法：npm run omp:update-roles -- <omp 版本> | npm run omp:check-roles [-- <omp 版本>]");
  process.exit(1);
}

/** 最新的正式版：tag 按版本号排，不走要限流的 GitHub API。 */
function latestVersion(): string {
  const tags = execFileSync("git", ["ls-remote", "--tags", "--refs", "--sort=-v:refname", REPO, "v*"], {
    encoding: "utf8",
  });
  const version = /refs\/tags\/v(\d+\.\d+\.\d+)$/m.exec(tags)?.[1];
  if (version === undefined) throw new Error("找不到 omp 的发布 tag");
  return version;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx|css)$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function readUpstream(version: string): OmpRoles {
  const dir = mkdtempSync(path.join(os.tmpdir(), "omp-roles-"));
  try {
    const git = (...rest: string[]) => execFileSync("git", rest, { stdio: ["ignore", "ignore", "pipe"] });
    git("clone", "-q", "--depth", "1", "--branch", `v${version}`, "--filter=blob:none", "--sparse", REPO, dir);
    git("-C", dir, "sparse-checkout", "set", "packages/coding-agent/src", "packages/tui/src", "packages/wire/src");
    const roles = new Set<string>();
    const prefixes = new Set<string>();
    for (const file of walk(path.join(dir, "packages"))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/["'`](omp\.[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)*)["'`]/g)) roles.add(match[1]!);
      for (const match of text.matchAll(/`(omp\.[\w.-]*)\$\{/g)) if (match[1] !== "omp.") prefixes.add(match[1]!);
    }
    if (roles.size < 100) throw new Error(`只找到 ${roles.size} 个 role：omp 的源码目录可能搬了，改 omp-roles.ts`);
    return { version, roles: [...roles].sort(), prefixes: [...prefixes].sort() };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

const upstream = readUpstream(wanted ?? latestVersion());
if (!checkOnly) {
  const target = path.join(root, "scripts", "omp-roles.generated.json");
  writeFileSync(target, `${JSON.stringify(upstream, null, 2)}\n`);
  console.log(`已写入 ${path.relative(root, target)}（omp v${upstream.version}，${upstream.roles.length} 个 role）`);
}
const files = walk(path.join(root, "src")).map((file) => ({
  path: path.relative(root, file).replaceAll("\\", "/"),
  lines: readFileSync(file, "utf8").split(/\r?\n/),
}));
const unknown = unknownRoles(roleUses(files), upstream);
for (const use of unknown) console.log(`${use.file}:${use.line}: omp v${upstream.version} 里没有 ${use.role}`);
if (unknown.length > 0) process.exitCode = 1;
else console.log(`studio 用到的 role 在 omp v${upstream.version} 里都在`);
