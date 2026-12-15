// 真实 omp 契约：PATH 上这份 omp 的回答方言（`:::` 块、别名、行内标签、提示词里"读者界面会画"的开关）和
// src/shared/tsp/md-dialect.generated.ts 一致。omp 加了新块或新开关时这里先红（2026-12-15 `::::cards` 原样显示就是没跟上）。
// 升级托管 omp 之前跑一遍（要联网，从 omp 仓库对应版本的 tag 下源码；不要 key）：
//   STUDIO_REAL_OMP=1 npx vitest run test/md-dialect-real-omp.test.ts
// 红了：npm run omp:update-markdown -- <版本>，typecheck 指出要补画法的地方（docs/design/spec/4.9-assistant-message-markdown.md「omp 的块」）。
import { describe, expect, it } from "vitest";
import { findOmpOnPath, inspectOmp } from "../src/main/omp/discover.ts";
import {
  OMP_DIRECTIVE_ALIASES,
  OMP_DIRECTIVES,
  OMP_INLINE_TAGS,
  OMP_PROMPT_RENDER_FLAGS,
} from "../src/shared/tsp/md-dialect.generated.ts";
import { fetchDialect } from "../scripts/omp-markdown-dialect.ts";

const enabled = process.env["STUDIO_REAL_OMP"] === "1";

describe.skipIf(!enabled)("omp 回答方言和生成的词表一致", () => {
  it("PATH 上的 omp", async () => {
    const exe = await findOmpOnPath();
    expect(exe, "PATH 上没有 omp").not.toBeNull();
    const { version } = await inspectOmp(exe!);
    const live = await fetchDialect(version);
    expect(
      {
        directives: live.directives,
        aliases: live.aliases,
        inlineTags: live.inlineTags,
        promptFlags: live.promptFlags,
      },
      `omp ${version} 的方言变了：npm run omp:update-markdown -- ${version}`,
    ).toEqual({
      directives: OMP_DIRECTIVES,
      aliases: OMP_DIRECTIVE_ALIASES,
      inlineTags: OMP_INLINE_TAGS,
      promptFlags: OMP_PROMPT_RENDER_FLAGS,
    });
  }, 60_000);
});
