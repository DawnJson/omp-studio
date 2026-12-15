// 生成 src/shared/tsp/md-dialect.generated.ts（omp 回答里的 Markdown 方言词表，见 scripts/omp-markdown-dialect.ts）。
// 用法：npm run omp:update-markdown -- <omp 版本>。生成后 typecheck 红了，就是 omp 加了 studio 还没画的语法：
// 在 src/renderer/src/markdown/directives.ts 补上渲染，再更新 docs/design/spec/4.9-assistant-message-markdown.md。
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import { fetchDialect, renderDialect } from "./omp-markdown-dialect.ts";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("用法：npm run omp:update-markdown -- <omp 版本，如 19.7.0>");
  process.exit(1);
}

const file = path.join(import.meta.dirname, "..", "src", "shared", "tsp", "md-dialect.generated.ts");
// 生成的是我们自己的代码（不是上游原样拷贝），照仓库的 Prettier 格式写，`npm run format:check` 不用另外排除。
const source = renderDialect(version, await fetchDialect(version));
await writeFile(file, await format(source, { ...(await resolveConfig(file)), filepath: file }));
console.log(`已写入 ${file}（omp v${version}）`);
