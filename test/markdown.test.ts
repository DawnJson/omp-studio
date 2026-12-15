// 防的是：模型输出里的原始 HTML、危险链接把渲染进程变成脚本执行入口；以及流式渲染时已闭合的块被反复重建（界面跳动、选区丢失）。
import katex from "katex";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown-static.ts";
import { renderBlock, type RenderContext } from "../src/renderer/src/markdown/render.ts";
import {
  OMP_DIRECTIVE_ALIASES,
  OMP_DIRECTIVES,
  OMP_INLINE_TAGS,
  OMP_PROMPT_RENDER_FLAGS,
  type OmpInlineTag,
  type OmpPromptRenderFlag,
} from "../src/shared/tsp/md-dialect.generated.ts";
import {
  blockTokens,
  parseBlocks,
  parseStreaming,
  stabilizeStreaming,
  type BlockParse,
} from "../src/renderer/src/markdown/parse.ts";

const html = (source: string) => renderToStaticMarkup(renderMarkdown(source, { openLink: () => {}, katex }));

describe("原始 HTML 转义成文本", () => {
  it("<script> 和 <img onerror> 不会变成元素", () => {
    const out = html('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n行内 <b onclick="x()">粗</b>');
    expect(out).not.toMatch(/<script/i);
    expect(out).not.toMatch(/<img/i);
    expect(out).not.toMatch(/<b[ >]/i);
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("html_block 里的 iframe 和 style 也只是文本", () => {
    const out = html('<iframe src="https://evil.example"></iframe>\n\n<style>body{display:none}</style>');
    expect(out).not.toMatch(/<iframe|<style/i);
  });
});

describe("危险链接协议被拒", () => {
  const dangerous = [
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](&#106;avascript:alert(1))",
    "[x](vbscript:msgbox(1))",
    "[x](file:///C:/Windows/System32/calc.exe)",
    "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
    "[x][r]\n\n[r]: javascript:alert(1)",
    "![x](javascript:alert(1))",
  ];
  for (const source of dangerous) {
    it(`不生成可点击的 href：${source.split("\n")[0]}`, () => {
      const out = html(source);
      expect(out).not.toMatch(/href=/i);
      expect(out).not.toMatch(/src=/i);
    });
  }

  it("http、https 链接保留；mailto 和相对路径只显示文字（主进程 openExternal 只认 http/https）", () => {
    const out = html("[官网](https://example.com/a?b=1) [信](mailto:a@b.c) [文件](src/a.ts)");
    expect(out).toContain('href="https://example.com/a?b=1"');
    expect(out).not.toContain('href="mailto:');
    expect(out).toContain("信");
    expect(out).not.toContain('href="src/a.ts"');
    expect(out).toContain("文件");
  });

  it("给了 openFile 时 file: 和不带协议的路径是链接；锚点、别的协议、javascript: 仍不可点", () => {
    const withFile = (source: string) =>
      renderToStaticMarkup(renderMarkdown(source, { openLink: () => {}, openFile: () => {}, katex }));
    const out = withFile("[Word](file:///C:/a/%E6%8A%A5.docx) [文件](src/a.ts) [盘符](C:/x/y.pdf)");
    expect(out).toContain('href="file:///C:/a/%E6%8A%A5.docx"');
    expect(out).toContain('href="src/a.ts"');
    expect(out).toContain('href="C:/x/y.pdf"');
    expect(withFile("[顶](#top) [内](omp://x) [信](mailto:a@b.c) [x](javascript:alert(1))")).not.toMatch(/href=/i);
  });

  it("行内代码整段是文件路径时是链接（带行号原样交给 openFile）；链接里面的不再套链接；没给 openFile 时不变", () => {
    const opened: string[] = [];
    const out = renderToStaticMarkup(
      renderMarkdown("看 `src/a.ts:12` 和 `npm run build`，[`b.ts`](src/b.ts)", {
        openLink: () => {},
        openFile: (href) => opened.push(href),
        katex,
      }),
    );
    expect(out).toContain('<a href="src/a.ts:12" title="src/a.ts:12" class="md-link md-code-link"><code');
    expect(out).not.toContain('href="npm run build"');
    expect(out.match(/<a /g)).toHaveLength(2);
    expect(html("看 `src/a.ts:12`")).not.toContain("<a ");
  });

  it("远程图片不加载，显示为链接；data:image 保留", () => {
    const remote = html("![logo](https://example.com/logo.png)");
    expect(remote).not.toMatch(/<img/i);
    expect(remote).toContain('href="https://example.com/logo.png"');
    const inline = html("![dot](data:image/png;base64,iVBORw0KGgo=)");
    expect(inline).toContain('<img src="data:image/png;base64,iVBORw0KGgo="');
  });

  // 回答里的本地图片以前只剩说明文字（"浅色"），看不出那里是一张图，也点不开（2026-11-10 所有者截图）。
  it("本地图片交给调用方的 renderImage；网络路径不交出去、不生成链接；没有 renderImage 时是文件链接", () => {
    const seen: string[] = [];
    const withImage = (source: string) =>
      renderToStaticMarkup(
        renderMarkdown(source, {
          openLink: () => {},
          openFile: () => {},
          renderImage: ({ href, alt }) => {
            seen.push(href);
            return `[本地图 ${alt}]`;
          },
          katex,
        }),
      );
    expect(withImage("![浅色](tmp/a.png) ![盘符](C:/x/b.png)")).toContain("[本地图 浅色]");
    expect(seen).toEqual(["tmp/a.png", "C:/x/b.png"]);
    seen.length = 0;
    // Markdown 里 `\\` 转义成一个 `\`：写四个才得到 UNC 的 `\\server`。
    const network = withImage("![共享](//server/share/a.png) ![反斜杠](<\\\\\\\\server\\share\\a.png>)");
    expect(seen).toEqual([]);
    expect(network).not.toMatch(/href=|<img/i);
    expect(network).toContain("共享");
    const linkOnly = renderToStaticMarkup(
      renderMarkdown("![浅色](tmp/a.png)", { openLink: () => {}, openFile: () => {}, katex }),
    );
    expect(linkOnly).toContain('href="tmp/a.png"');
    expect(linkOnly).toContain("浅色");
  });

  // 回答里单独一行的 `<img src="…">` 以前原样显示成标签文字（2026-11-17 所有者截图）。
  it("单独一行、属性带引号的 <img> 当成图片：本地路径交给 renderImage（带 width），远程是链接，别的属性和行内的 <img> 不生效", () => {
    const seen: { href: string; alt: string; width: number | undefined }[] = [];
    const withImage = (source: string) =>
      renderToStaticMarkup(
        renderMarkdown(source, {
          openLink: () => {},
          openFile: () => {},
          renderImage: (props) => {
            seen.push(props);
            return `[本地图 ${props.alt}]`;
          },
          katex,
        }),
      );
    const out = withImage(
      '前文\n<img src="C:\\Users\\me\\图 1.png" alt="浅色" width="320" onerror="alert(1)">\n\n<img src=\'tmp/b.png\' />',
    );
    expect(out).toContain("前文");
    expect(out).toContain("[本地图 浅色]");
    expect(out).not.toMatch(/onerror|&lt;img/i);
    expect(seen.map(({ href, alt, width }) => [decodeURIComponent(href), alt, width])).toEqual([
      ["C:\\Users\\me\\图 1.png", "浅色", 320],
      ["tmp/b.png", "", undefined],
    ]);
    seen.length = 0;
    const remote = withImage('<img src="https://example.com/a.png" alt="远程">');
    expect(remote).toContain('href="https://example.com/a.png"');
    expect(remote).not.toMatch(/<img/i);
    // 不认的：夹在文字里、属性不带引号、src 是 javascript: 或网络路径、width 不是数字（图片照显示，不带宽度）。
    for (const source of [
      '看图 <img src="a.png"> 这里',
      "<img src=a.png>",
      '<img src="javascript:alert(1)">',
      '<img alt="没有 src">',
    ])
      expect(withImage(source)).not.toContain("[本地图");
    expect(withImage('<img src="//server/share/a.png">')).not.toContain("[本地图");
    withImage('<img src="a.png" width="50%">');
    expect(seen.at(-1)?.width).toBeUndefined();
    expect(seen.map((entry) => entry.href)).toEqual(["a.png"]);
  });

  it("文字里写全的 http(s) 网址可点，不吞句末的中文句号；不带协议的域名、邮箱、行内代码里的网址不变成链接", () => {
    const out = html(
      "或者直接打开 https://doi.org/10.1007/978-3-031-94223-5_25 。见https://a.com/x。\n\nexample.com a@b.com `https://in.code`",
    );
    expect(out).toContain('<a href="https://doi.org/10.1007/978-3-031-94223-5_25"');
    expect(out).toContain('<a href="https://a.com/x"');
    expect(out).toContain("</a>。");
    expect(out).not.toContain('href="http://example.com');
    expect(out).not.toContain('href="mailto:');
    expect(out).not.toContain('href="https://in.code"');
  });
});

describe("流式渲染", () => {
  const sample = [
    "# 标题",
    "",
    "一段 **粗体** 和 `代码`，然后是列表：",
    "",
    "- 第一项",
    "- 第二项",
    "",
    "| 列 A | 列 B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
    "```ts",
    "const x = 1;",
    "# 不是标题",
    "```",
    "",
    "> 引用",
    "",
    "最后一句。",
  ].join("\n");

  it("歧义前缀延迟一行：未完成的表头、列表、标题行先不出现", () => {
    expect(stabilizeStreaming("前文\n\n- ")).toBe("前文\n\n");
    expect(stabilizeStreaming("前文\n\n## 小")).toBe("前文\n\n");
    expect(stabilizeStreaming("前文\n\n| a | b |")).toBe("前文\n\n");
    // 表头已经结束，但分隔行还没到：仍然不放出，避免先是普通文字再变表格。
    expect(stabilizeStreaming("前文\n\n| a | b |\n")).toBe("前文\n\n");
    expect(stabilizeStreaming("前文\n\n| a | b |\n| --- | --- |\n")).toBe("前文\n\n| a | b |\n| --- | --- |\n");
    expect(stabilizeStreaming("普通文字写到一半")).toBe("普通文字写到一半");
    // 还没写完的 `<img …>` 行先不出现，免得先显示标签原文再变成图。
    expect(stabilizeStreaming('前文\n<img src="a.p')).toBe("前文\n");
  });

  it("围栏内以 # 开头的代码行不会被当成标题延迟", () => {
    const source = "```py\n# 注释";
    expect(stabilizeStreaming(source)).toBe(source);
  });

  it("未闭合的围栏在打开时就是代码块，闭合后 closed 才为 true", () => {
    const open = parseBlocks("```ts\nconst a = 1;");
    expect(open).toHaveLength(1);
    expect(blockTokens(open[0]!)[0]?.type).toBe("fence");
    expect(open[0]?.closed).toBe(false);
    expect(parseBlocks("```ts\nconst a = 1;\n```")[0]?.closed).toBe(true);
  });

  for (const step of [1, 5, 50]) {
    it(`每次喂 ${step} 个字符：已闭合的块原文不再变化，最终结果与一次性渲染一致`, () => {
      let previous: string[] = [];
      for (let end = step; end < sample.length + step; end += step) {
        const prefix = sample.slice(0, Math.min(end, sample.length));
        const current = parseBlocks(stabilizeStreaming(prefix)).map((block) => block.src);
        // 上一步里不是最后一块的，这一步必须原样还在。
        const frozen = previous.slice(0, -1);
        expect(current.slice(0, frozen.length)).toEqual(frozen);
        previous = current;
      }
      expect(html(sample)).toBe(html(sample));
      expect(parseBlocks(stabilizeStreaming(sample + "\n")).map((block) => block.src)).toEqual(
        parseBlocks(sample).map((block) => block.src),
      );
    });
  }

  it("任务列表渲染成只读复选框，标记不留在文字里", () => {
    const out = html("- [x] 做完\n- [ ] 待做");
    expect(out.match(/type="checkbox"/g)).toHaveLength(2);
    expect(out).toContain("checked");
    expect(out).not.toContain("[x]");
    expect(out).toContain("待做");
  });

  // Chromium 复制选中文字时不带 ::marker：序号必须是文字，复制出来才有"3. 4."（2026-10-27 用户报的）。
  it("有序列表的序号是文字，从 start 起数；任务项不加序号", () => {
    const text = (source: string) => html(source).replace(/<[^>]+>/g, "");
    expect(text("3. 甲\n4. 乙\n   1. 子项")).toBe("3. 甲4. 乙1. 子项");
    expect(text("- 点")).toBe("点");
    expect(text("1. [x] 做完")).toBe("做完");
  });

  // 不带空格的长文件名把整张表撑出可视区、别的列被挤成一词一行（2026-11-10 所有者截图）：单元格里的长标识符在分隔符后可以折行。
  // 短的不拆：宽窗口里 `calc.py` 也被折成 `calc.` / `py`（2026-11-15 体检截图）。
  it("表格单元格里的长文件名、路径在 _ / \\ . 后可折行；短的、小数点不断，表格外不加", () => {
    const out = html(
      "| 文件 | 版本 |\n| --- | --- |\n| FB_2019_run.pdf | v1.2 |\n| `src/a_b/c_d.ts` | C:\\work\\x\\y.txt |\n| test_calc.py | `3-5=-2` |\n\nFB_2019_run.pdf",
    );
    expect(out).toContain("<td>FB_<wbr/>2019_<wbr/>run.<wbr/>pdf</td>");
    expect(out).toContain("<td>v1.2</td>");
    expect(out).toContain("src/<wbr/>a_<wbr/>b/<wbr/>c_<wbr/>d.<wbr/>ts</code>");
    expect(out).toContain("C:\\<wbr/>work\\<wbr/>x\\<wbr/>y.<wbr/>txt");
    expect(out).toContain("<td>test_calc.py</td>");
    expect(out).toContain('<code class="md-code-inline" data-nowrap="">3-5=-2</code>');
    expect(out).toContain("<p>FB_2019_run.pdf</p>");
  });
});

describe("增量解析（parseStreaming）与整篇解析一致", () => {
  const tricky: Record<string, string> = {
    列表跨空行: [
      "- a",
      "",
      "  续写的段落",
      "",
      "- b",
      "  - 嵌套",
      "",
      "    深层段落",
      "1. 有序",
      "2. 第二",
      "",
      "3) 另一种分隔符",
      "",
      "收尾",
      "",
      "- 新列表",
    ].join("\n"),
    缩进代码跨空行: "段落\n\n    code 1\n\n    code 2\n之后\n\n    code 3\n\n\n    code 4\n\n尾",
    围栏: "文字\n\n```js\na\n\nb\n```\n\n~~~\n未闭合\n\n更多\n\n````\n内层 ```\n````\n尾",
    公式块: "$$\na\n\nb\n$$\n\n$$\nx^2\n$$\n\n\\[\ny\n\\]\n行内 $z$ 结束\n\n$$ 单行 $$\n\n后",
    setext与惰性续行: "标题\n=====\n\n段落\n续行\n---\n\n> 引用\n惰性行\n\n> 第二段\n\n***\n\n文字\n\n  ===\n",
    表格: "| a | b |\n| - | - |\n| 1 | 2 |\n\n之后\n| c |\n| - |\n\n| x |\n|---|\n| y\n",
    引用定义: '看 [foo] 和 [bar][]\n\n段落\n\n[foo]: https://a.test\n[bar]: https://b.test "t"\n\n再引用 [foo]',
    CRLF: "a\r\n\r\nb\r\n- c\r\n\r\nd\r",
    制表符与空白行: "a\n \t\n\tcode\n\nb\n  \n\t- 列表\n\n c",
    任务列表与HTML: "- [ ] x\n- [x] y\n\n<div>\n\n</div>\n\n文字 <b>粗</b>\n",
    链接与数字列表: "见 https://a.test。\n\n2. 从二开始\n\n10. 十\n\n# 标题\n\n段落 1. 不是列表",
    omp的块: [
      "前文",
      ":::note 标题",
      "正文",
      "",
      "```",
      ":::",
      "```",
      ":::",
      "",
      "::::cards",
      ":::card A",
      "甲",
      ":::",
      "",
      ":::card B",
      "乙",
      "",
      "::::",
      ":::tab 一",
      "x",
      ":::",
      "",
      ":::tab 二",
      "",
      "> [!TIP] 提示",
      "> 内容",
      "",
      "<details><summary>日志</summary>",
      "",
      "- a",
      "</details>",
      "",
      ":::steps",
      "- ✓ 做了",
      "- ✗ 失败",
      ":::",
      "尾",
    ].join("\n"),
  };

  for (const [name, doc] of Object.entries(tricky)) {
    it(`${name}：每个前缀都和整篇解析相同`, () => {
      let raw: BlockParse | null = null;
      let stable: BlockParse | null = null;
      for (let end = 0; end <= doc.length; end += 1) {
        const prefix = doc.slice(0, end);
        raw = parseStreaming(raw, prefix);
        expect(raw.blocks).toEqual(parseBlocks(prefix));
        const shown = stabilizeStreaming(prefix);
        stable = parseStreaming(stable, shown);
        expect(stable.blocks).toEqual(parseBlocks(shown));
      }
    });
  }

  it("随机拼出的文档（行取自易错构造）：每个前缀都和整篇解析相同", () => {
    const pool = [
      "",
      "",
      "段落文字",
      "- 项",
      "  续行",
      "    缩进四格",
      "1. 有序",
      "> 引用",
      "```",
      "~~~py",
      "$$",
      "x^2 $$",
      "\\[",
      "\\]",
      "| a | b |",
      "| - | - |",
      "===",
      "---",
      "# 标题",
      "\t制表",
      "  - 嵌套",
      "* 星号",
      "行内 $y$ 和 `c`",
      ":::note 标题",
      ":::",
      "::::cards",
      ":::card A",
      "::::",
      "> [!WARNING]",
      "<details>",
      "</details>",
    ];
    let seed = 7;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 60; round += 1) {
      const doc = Array.from({ length: 6 + next(14) }, () => pool[next(pool.length)]).join("\n");
      let state: BlockParse | null = null;
      for (let end = 0; end <= doc.length; end += 1) {
        const prefix = doc.slice(0, end);
        state = parseStreaming(state, prefix);
        expect(state.blocks, doc).toEqual(parseBlocks(prefix));
      }
    }
  });

  it("原文不是上次的延长（改写、变短、换成另一篇）时也和整篇解析相同", () => {
    const docs = Object.values(tricky);
    let state: BlockParse | null = null;
    for (const doc of docs) {
      for (const cut of [doc.length, Math.floor(doc.length / 2), doc.length - 3, 0, doc.length]) {
        const source = doc.slice(0, Math.max(0, cut));
        state = parseStreaming(state, source);
        expect(state.blocks).toEqual(parseBlocks(source));
      }
    }
  });

  it("前面已定型的块复用同一个对象（最后一块之前的都不再重解析）", () => {
    const doc = "# 标题\n\n第一段。\n\n- 项\n\n第二段写得很长很长。";
    let state = parseStreaming(null, "# 标题\n\n第一段。\n\n- 项");
    const heading = state.blocks[0];
    const paragraph = state.blocks[1];
    for (let end = state.source.length + 1; end <= doc.length; end += 1)
      state = parseStreaming(state, doc.slice(0, end));
    expect(state.blocks[0]).toBe(heading);
    expect(state.blocks[1]).toBe(paragraph);
    expect(state.blocks).toEqual(parseBlocks(doc));
  });
});

describe("公式（KaTeX）", () => {
  it("价格不是公式：$5 and $10", () => {
    const out = html("这个 $5 and $10 都不是公式");
    expect(out).not.toContain("katex");
    expect(out).toContain("$5 and $10");
  });

  it("行内 $…$ 和 \\(…\\)", () => {
    const out = html("设 $x^2$ 与 \\(y_1\\) 成立");
    expect(out.match(/class="md-math"/g)).toHaveLength(2);
    expect(out).toContain("katex");
  });

  it("块级 $$…$$（单行与多行）和 \\[…\\]", () => {
    const out = html("$$\\bar{x} = \\frac{1}{n}\\sum_{i=1}^n x_i$$\n\n$$\na^2\n+b^2\n$$\n\n\\[\nc\n\\]");
    expect(out.match(/class="md-math-block"/g)).toHaveLength(3);
    expect(out).toContain("katex-display");
  });

  it("转义的 \\$ 不开公式", () => {
    const out = html("价格 \\$5 到 \\$10");
    expect(out).not.toContain("katex");
    expect(out).toContain("$5 到 $10");
  });

  it("代码里的 $ 原样保留", () => {
    const out = html("`$x$ and $y$`\n\n```\n$$\nx\n$$\n```");
    expect(out).not.toContain("katex");
    expect(out).toContain("$x$ and $y$");
  });

  it("坏公式显示原文，不崩溃", () => {
    const out = html("坏的 $\\frac{1$ 和\n\n$$\n\\notacommand{\n$$");
    expect(out).toContain("md-math-error");
    expect(out).toContain("$\\frac{1$");
    expect(out).not.toContain("katex-error");
  });

  it("未闭合的 $$ 和 $ 保持文字", () => {
    expect(html("$$\n\\frac{1}{2}")).not.toContain("katex");
    expect(html("开头 $x^2 没写完")).not.toContain("katex");
    expect(
      parseBlocks("$$\na").every((block) => blockTokens(block).every((token) => token.type !== "math_block")),
    ).toBe(true);
  });

  it("KaTeX 不放行 \\href 等 trust 能力", () => {
    expect(html("$\\href{https://evil.example}{x}$")).not.toContain("href=");
  });

  it("KaTeX 还没加载时公式按原文显示在 code 里，块上标记 math", () => {
    const out = renderToStaticMarkup(renderMarkdown("设 $x^2$\n\n$$\ny\n$$", { openLink: () => {} }));
    expect(out).not.toContain("katex");
    expect(out).toContain('<span class="md-math"><code>$x^2$</code></span>');
    expect(out).toContain('<div class="md-math-block"><code>$$\ny\n$$</code></div>');
    expect(parseBlocks("设 $x^2$\n\n文字").map((block) => block.math)).toEqual([true, false]);
  });
});

// Markdown.tsx 画完就把块的 token 放掉，切语言、KaTeX 加载完时重画的块按原文重解析：重画出来必须和第一次一样。
describe("放掉 token 后重画的块和原来一样", () => {
  const doc = [
    "# 标题 [引用链接][r]",
    "",
    "段落里有 [链接][r]、**粗体**、`代码`、$x^2$ 和 https://example.com/a",
    "",
    "- [x] 做完的",
    "- [ ] 没做的",
    "",
    "  第二段仍在列表里",
    "",
    "3. 从三开始",
    "4. 下一项",
    "",
    "> 引用里 [定义在后面的链接][r]",
    "",
    "| a | b |",
    "| - | - |",
    "| 1 | 2 |",
    "",
    "```ts",
    "const a = 1;",
    "```",
    "",
    "$$",
    "y",
    "$$",
    "",
    "    缩进代码",
    "",
    ":::warning 别忘了 [链接][r]",
    "正文",
    ":::",
    "",
    ":::card A",
    "甲",
    ":::",
    ":::card B",
    "乙",
    ":::",
    "",
    "> [!NOTE]",
    "> 提示",
    "",
    "[r]: https://example.com/ref",
  ].join("\n");
  const ctx = { openLink: () => {}, katex };

  it("每一块重解析的输出逐字相同（含别的块里定义的链接引用、任务列表、公式）", () => {
    const blocks = parseBlocks(doc);
    const first = blocks.map((block) => renderToStaticMarkup(renderBlock(block, ctx)));
    for (const block of blocks) block.tokens = null;
    expect(blocks.map((block) => renderToStaticMarkup(renderBlock(block, ctx)))).toEqual(first);
    expect(first.join("")).toContain('href="https://example.com/ref"');
  });
});

// omp 系统提示词教模型写的块（`:::name`、`> [!KIND]`、`<details>`）studio 曾经原样显示（2026-12-15 所有者截图里的 `::::cards :::card`）。
describe("omp 的块", () => {
  const text = (source: string) => html(source).replace(/<[^>]+>/g, "");

  it("截图里的写法：::::cards 套 :::card 画成卡片，冒号不留在文字里", () => {
    const out = html(
      "::::cards\n:::card A. 保留圆形放大，减轻线条\n只改线宽。\n:::\n:::card B. 换成方形\n改形状。\n:::\n::::",
    );
    expect(out.match(/class="md-card"/g)).toHaveLength(2);
    expect(out).toContain('<div class="md-card-title">A. 保留圆形放大，减轻线条</div>');
    expect(out).toContain("<p>只改线宽。</p>");
    expect(out).not.toContain(":::");
  });

  // 词表来自 omp 源码（md-dialect.generated.ts）：omp 加的每个名字和别名都要能画，不出现原文。
  for (const name of [...Object.keys(OMP_DIRECTIVES), ...Object.keys(OMP_DIRECTIVE_ALIASES)]) {
    it(`:::${name} 不显示原文`, () => {
      const out = text(`:::${name} 标题\n- 一项 · 说明\n:::`);
      expect(out).not.toContain(":::");
      expect(out).toContain("一项");
    });
  }

  it("组外连续的成员组成一个组；只隔空行才算连着", () => {
    const out = html(":::card A\n甲\n:::\n\n:::card B\n乙\n:::\n\n段落\n\n:::card C\n丙\n:::");
    expect(out.match(/class="md-cards"/g)).toHaveLength(2);
    expect(out.match(/class="md-card"/g)).toHaveLength(3);
  });

  it("外层冒号多的才包得住内层；围栏里的 ::: 是代码", () => {
    const out = html(":::note 外\n```\n:::\n```\n:::tip 内\n里\n:::\n外层还在\n:::\n之后");
    expect(out.match(/class="md-callout"/g)).toHaveLength(2);
    expect(out).toContain("<code>:::</code>");
    expect(text(":::note 外\n```\n:::\n```\n:::tip 内\n里\n:::\n外层还在\n:::\n之后")).toMatch(/外层还在之后$/);
  });

  it("提示框：没有标题用 omp 的默认标签，色调跟块名（别名也一样）", () => {
    expect(html(":::warn\n小心\n:::")).toContain(
      '<div class="md-callout" data-tone="warning"><div class="md-callout-title">Warning</div>',
    );
    expect(html(":::tip **自定义**\nx\n:::")).toContain('<div class="md-callout-title"><strong>自定义</strong></div>');
  });

  it("没闭合的块（流式写到一半）照样是块，延伸到末尾", () => {
    const blocks = parseBlocks(":::note 标题\n正文\n\n第二段");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.tokens![0]!.meta).toEqual({ titled: true, closed: false });
    expect(text(":::note 标题\n正文\n\n第二段")).toBe("标题正文第二段");
  });

  it("流式：`:` 开头的行写完之前先不显示", () => {
    expect(stabilizeStreaming("前文\n:::car")).toBe("前文\n");
    expect(stabilizeStreaming("前文\n:::card A\n")).toBe("前文\n:::card A\n");
  });

  it("块里的围栏按自己算闭合：没闭合的不当成写完的代码", () => {
    const seen: boolean[] = [];
    const ctx: RenderContext = {
      openLink: () => {},
      renderCode: ({ closed }) => {
        seen.push(closed);
        return null;
      },
    };
    renderToStaticMarkup(renderMarkdown(":::details 日志\n```ts\na\n```\n```mermaid\ngraph", ctx));
    expect(seen).toEqual([true, false]);
    expect(parseBlocks(":::details\n```ts\na\n")[0]?.closed).toBe(false);
  });

  it("> [!KIND] 提示框：第一行的标记换成标题，正文照常", () => {
    const out = html("> [!WARNING] 数据会丢\n> 先备份");
    expect(out).toContain('data-tone="warning"');
    expect(out).toContain('<div class="md-callout-title">数据会丢</div>');
    expect(out).toContain("<p>先备份</p>");
    expect(out).not.toContain("[!WARNING]");
    // 不是提示框名字的照旧是引用。
    expect(html("> [!FOO] x")).toContain("<blockquote>");
  });

  it("<details><summary> 画成折叠块，标签本身不进 DOM 也不显示", () => {
    const out = html("<details>\n<summary>完整日志</summary>\n\n- 一行\n</details>\n\n之后");
    expect(out).toContain('<details class="md-fold"><summary>完整日志</summary>');
    expect(out).toContain('<div class="md-fold-body"><ul><li data-caret="">一行</li></ul></div>');
    expect(out).not.toContain("&lt;");
    expect(out).toContain("<p>之后</p>");
  });

  it("步骤：状态符号换成状态、整块连续编号；指标拆出前后值、变化和标签；树里 / 结尾的是目录", () => {
    const steps = html(":::steps\n- ✓ 读代码\n- ✗ 跑测试\n- 没写状态\n:::");
    expect(steps).toContain('data-status="done"><span class="md-step-mark">✓ 1.</span>');
    expect(steps).toContain('data-status="failed"><span class="md-step-mark">✗ 2.</span>');
    expect(steps).toContain('data-status="pending"><span class="md-step-mark">○ 3.</span>');
    expect(steps).not.toContain("✓ 读代码");
    const stats = html(":::stats\n- 120ms → 90ms · 首屏\n- **3** · 失败\n:::");
    expect(stats).toContain('<span class="md-stat-before">120ms → </span><strong class="md-stat-value">90ms</strong>');
    expect(stats).toContain('<span class="md-stat-delta"> (−25%)</span>');
    expect(stats).toContain('<span class="md-stat-label"> 首屏</span>');
    expect(stats).toContain('<strong class="md-stat-value"><strong>3</strong></strong>');
    const tree = html(":::tree\n- src/\n  - a.ts\n- README.md\n:::");
    expect(tree).toContain('<span class="md-tree-label" data-dir="true">src/</span>');
    expect(tree).toContain('<span class="md-tree-label">README.md</span>');
  });

  it("标签页：一排可切换的标签，只显示选中的一页", () => {
    const out = html("::::tabs\n:::tab npm\nnpm i\n:::\n:::tab pnpm\npnpm add\n:::\n::::");
    expect(out.match(/role="tab"/g)).toHaveLength(2);
    expect(out).toContain('aria-selected="true"');
    expect(out).toContain("npm i");
    expect(out).not.toContain("pnpm add");
  });
});

// omp 系统提示词里每个"读者界面会画 X"的开关一个样例：开关开着时提示词教模型这样写，studio 必须画出来。
// Record 是穷举的：omp 加了新开关（npm run omp:update-markdown 重新生成后），这里 typecheck 先红，逼着补上画法和样例。
describe("omp 提示词承诺的写法都画得出来", () => {
  const PROMPT_SAMPLES: Record<OmpPromptRenderFlag, { source: string; check: (out: string, langs: string[]) => void }> =
    {
      interactiveChrome: {
        source: "颜色 $\\textcolor{red}{x}$ 和 $\\colorbox{yellow}{y}$",
        check: (out) => {
          expect(out).toContain("katex");
          expect(out).not.toContain("md-math-error");
        },
      },
      renderMermaid: {
        source: "```mermaid\ngraph LR\n  a --> b\n```",
        check: (_, langs) => expect(langs).toEqual(["mermaid"]),
      },
      renderSvg: {
        source: '```svg\n<svg viewBox="0 0 10 10"></svg>\n```',
        check: (_, langs) => expect(langs).toEqual(["svg"]),
      },
      renderEmbeds: {
        source:
          '<img src="data:image/png;base64,iVBORw0KGgo=" alt="图">\n\n<iframe src="https://example.com/" title="页"></iframe>',
        check: (out) => {
          expect(out).toContain('<img src="data:image/png;base64,iVBORw0KGgo="');
          expect(out).toContain('href="https://example.com/"');
          expect(out).not.toContain("&lt;");
        },
      },
      // 表格下面的图是 omp 另发的 chart 节点（TSP），回答里的表格照常画。
      autoGraph: { source: "| a | b |\n| - | - |\n| 1 | 2 |", check: (out) => expect(out).toContain("<table>") },
      renderBlocks: {
        source: "::::cards\n:::card A\n甲\n:::\n::::\n\n> [!NOTE]\n> 乙\n\n改了 src/a.ts:3",
        check: (out) => {
          expect(out).toContain('class="md-card"');
          expect(out).toContain('class="md-callout"');
          expect(out).toContain('href="src/a.ts:3"');
          expect(out).not.toMatch(/:::|\[!NOTE\]/);
        },
      },
    };

  // omp 的行内标签怎么显示：`[INFERENCE]` 按原文（所有者定，2026-12-15）。omp 加了新标签，这里 typecheck 先红，要先定画法。
  const INLINE_TAG_SHOWN: Record<OmpInlineTag, string> = { inference: "[INFERENCE]" };
  for (const tag of Object.keys(OMP_INLINE_TAGS) as OmpInlineTag[]) {
    it(`行内标签 ${tag}`, () => {
      expect(html(`结论 [${tag.toUpperCase()}]`)).toContain(INLINE_TAG_SHOWN[tag]);
    });
  }

  for (const flag of OMP_PROMPT_RENDER_FLAGS) {
    it(flag, () => {
      const langs: string[] = [];
      const ctx: RenderContext = {
        openLink: () => {},
        openFile: () => {},
        katex,
        renderCode: ({ lang }) => {
          langs.push(lang);
          return null;
        },
      };
      const sample = PROMPT_SAMPLES[flag];
      sample.check(renderToStaticMarkup(renderMarkdown(sample.source, ctx)), langs);
    });
  }
});

describe("omp 提示词里的其它写法", () => {
  const opened: string[] = [];
  const ctx: RenderContext = { openLink: () => {}, openFile: (href) => opened.push(href) };
  const out = (source: string) => renderToStaticMarkup(renderMarkdown(source, ctx));

  it("正文里裸写的 path:line 和行内代码里的一样可点；网址端口、链接里的、没有目录的不算", () => {
    const html1 = out("改了 src/foo.ts:42，另见 ./a/b.rs:3:7 和 lib/x.ts:4-9。");
    expect(html1).toContain('href="src/foo.ts:42"');
    expect(html1).toContain('href="./a/b.rs:3"');
    expect(html1).toContain('href="lib/x.ts:4-9"');
    expect(html1).toContain("改了 ");
    const html2 = out("访问 example.com:8080 或 foo.ts:12，[看 src/a.ts:1](https://x.test)");
    expect(html2).not.toContain('href="example.com');
    expect(html2).not.toContain('href="foo.ts');
    expect(html2).not.toContain('href="src/a.ts:1"');
  });

  it("单独一行的 <iframe> 画成链接，不在回答里加载网页", () => {
    const remote = out('<iframe src="https://example.com/page" title="示例页"></iframe>');
    expect(remote).not.toMatch(/<iframe/i);
    expect(remote).toContain('href="https://example.com/page"');
    expect(remote).toContain("示例页");
    expect(out('<iframe src="report.html"></iframe>')).toContain('href="report.html"');
    expect(out('<iframe src="javascript:alert(1)"></iframe>')).not.toContain("href=");
  });
});
