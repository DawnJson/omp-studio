// 和当前 omp 核对设置页"高级"的翻译表（src/shared/i18n/omp-settings/）：哪些项还没有标签、哪些说明的 omp 原文已经变了。
// 用法：npm run omp:settings-texts [-- <语言> [--todo]]
//   不带参数：每种语言一行汇总。
//   <语言>：列出这种语言缺的、过期的、omp 已经没有的键。
//   --todo：输出待翻译的 JSON（key、omp 原文、指纹），翻好后按 [标签, 说明, 指纹] 写进对应语言的表。
// 只读：在临时目录里跑 PATH 上的 `omp config list --json`（不带项目配置），不写任何 omp 配置。
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { dictionaries } from "../src/shared/i18n/index.ts";
import { descriptionFingerprint, settingTables } from "../src/shared/i18n/omp-settings/index.ts";
import { locales, type Locale } from "../src/shared/ipc.ts";
import { placeOf } from "../src/shared/ui/config-sections.ts";

const [localeArg, ...flags] = process.argv.slice(2);
if (localeArg !== undefined && !(locales as readonly string[]).includes(localeArg)) {
  console.error(`用法：npm run omp:settings-texts [-- <${locales.join(" | ")}> [--todo]]`);
  process.exit(1);
}

const cwd = mkdtempSync(path.join(os.tmpdir(), "omp-settings-texts-"));
let listed: Record<string, { description?: unknown }>;
try {
  listed = JSON.parse(execFileSync("omp", ["config", "list", "--json"], { cwd, encoding: "utf8" })) as typeof listed;
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

const common = new Set(
  Object.keys(dictionaries["zh-CN"]["ompcfg"] ?? {})
    .filter((name) => name.endsWith(".label"))
    .map((name) => name.slice(0, -".label".length)),
);
// "高级"里显示的项：不隐藏、不是常用项（常用项的文案在 ompcfg 命名空间）。
const advanced = new Map(
  Object.entries(listed)
    .filter(([key]) => placeOf(key) !== null && !common.has(key))
    .map(([key, entry]) => [key, typeof entry.description === "string" ? entry.description : ""]),
);

function audit(locale: Locale) {
  const table = settingTables[locale] ?? {};
  const missing = [...advanced.keys()].filter((key) => table[key] === undefined);
  // en 表只有标签，说明用 omp 原文；其余语言的说明要和原文的指纹对得上。
  const stale = [...advanced].filter(([key, description]) => {
    const text = table[key];
    return text?.[1] !== undefined && text[2] !== descriptionFingerprint(description);
  });
  const gone = Object.keys(table).filter((key) => !advanced.has(key));
  return { missing, stale: stale.map(([key]) => key), gone };
}

if (localeArg === undefined) {
  console.log(`omp 高级设置 ${advanced.size} 项`);
  for (const locale of locales) {
    const { missing, stale, gone } = audit(locale);
    console.log(`${locale}: 缺 ${missing.length}，说明过期 ${stale.length}，omp 已没有 ${gone.length}`);
  }
} else {
  const locale = localeArg as Locale;
  const { missing, stale, gone } = audit(locale);
  if (flags.includes("--todo")) {
    const todo = [...missing, ...stale].map((key) => {
      const description = advanced.get(key) ?? "";
      return { key, description, fingerprint: descriptionFingerprint(description) };
    });
    console.log(JSON.stringify(todo, null, 2));
  } else {
    for (const [title, keys] of [
      ["缺", missing],
      ["说明过期", stale],
      ["omp 已没有", gone],
    ] as const)
      if (keys.length > 0) console.log(`${title}（${keys.length}）：\n  ${keys.join("\n  ")}`);
  }
}
