// 文件预览的端到端：项目目录里写 .md / .svg / .html / 二进制，经真实 IPC（readPreviewFile）读回，
// 断言分类、内容、绝对路径换算、越界拒绝和不存在。
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import type { TaskId } from "../../src/shared/ipc.ts";
import { loadTspFixture, recordedUserEvents } from "../tsp-fixtures.ts";
import {
  expectNoOverflow,
  launchApp,
  lockClipboard,
  openTaskRow,
  setLocale,
  setLocaleTheme,
  setTheme,
  testOmp,
  type LaunchedApp,
} from "./launch.ts";
import { installFileMenuProbe } from "./file-menu-probe.ts";

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#0b7a66"/></svg>';

interface Started {
  launched: LaunchedApp;
  taskId: TaskId;
  project: string;
  cleanup(): Promise<void>;
}

/** `fixtureFor`：给了就用它造回放录制（返回 `testOmp(...)` 的值），默认回放 slash-status。 */
async function start(fixtureFor?: (work: string, project: string) => Promise<string>): Promise<Started> {
  const work = await mkdtemp(path.join(os.tmpdir(), "omp 预览 e2e-"));
  const project = path.join(work, "项目 目录");
  await mkdir(project);
  await writeFile(path.join(project, "notes.md"), "# 预览标题\n\n- 第一项\n- 第二项\n");
  await writeFile(path.join(project, "logo.svg"), svg);
  await writeFile(
    path.join(project, "big.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="1600" height="1000" fill="#0b7a66"/><rect width="800" height="500" fill="#7a0b66"/></svg>',
  );
  await writeFile(
    path.join(project, "tall.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="3000"><rect width="400" height="3000" fill="#0b7a66"/></svg>',
  );
  await writeFile(path.join(project, "page.html"), "<h1>hello page</h1>");
  await writeFile(path.join(project, "blob.bin"), Buffer.from([1, 2, 0, 3, 4]));
  const launched = await launchApp({
    STUDIO_TEST_OMP: fixtureFor ? await fixtureFor(work, project) : testOmp("slash-status"),
  });
  await launched.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, project);
  const { page } = launched;
  await setLocale(page, "zh-CN");
  await page.evaluate(async () => {
    const added = await globalThis.studio.addProject();
    if (!added) throw new Error("addProject 没有返回项目");
    await globalThis.studio.createTask({ projectId: added.id });
  });
  await openTaskRow(page);
  await expect(page.getByTestId("composer-input")).toBeVisible();
  const taskId = await page.evaluate(async () => (await globalThis.studio.listTasks())[0]?.id);
  if (taskId === undefined) throw new Error("没有任务");
  return {
    launched,
    taskId,
    project,
    async cleanup() {
      await launched.close();
      await rm(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    },
  };
}

test("readPreviewFile 按类型返回内容，越界拒绝", async () => {
  const { launched, taskId, project, cleanup } = await start();
  try {
    const { page } = launched;
    const read = (rel: string) =>
      page.evaluate(
        ([id, p]) => globalThis.studio.readPreviewFile({ kind: "task", taskId: id as TaskId }, p!),
        [taskId, rel],
      );

    const md = await read("notes.md");
    expect(md.kind).toBe("text");
    expect(md.text).toContain("# 预览标题");
    expect(md.canOpen).toBe(true);

    const image = await read("logo.svg");
    expect(image.kind).toBe("image");
    expect(image.imageUrl?.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(Buffer.from(image.imageUrl!.split(",")[1]!, "base64").toString("utf8")).toBe(svg);
    // svg 不在系统默认打开白名单里：只能在文件夹中显示。
    expect(image.canOpen).toBe(false);

    const html = await read("page.html");
    expect(html.kind).toBe("html");
    expect(html.text).toContain("hello page");

    expect((await read("blob.bin")).kind).toBe("binary");
    expect((await read("nope.md")).kind).toBe("missing");

    // 落在 cwd 内的绝对路径换算成相对路径。
    const absolute = await read(path.join(project, "notes.md"));
    expect(absolute.kind).toBe("text");
    expect(absolute.path).toBe("notes.md");

    await expect(read("../outside.txt")).rejects.toThrow();
    await expect(read(path.join(os.tmpdir(), "x.txt"))).rejects.toThrow();
  } finally {
    await cleanup();
  }
});

test("目录外文件链接直接预览，不弹选择框，工作区读取边界保持不变", async () => {
  const lines = loadTspFixture("task");
  const prompt = String(recordedUserEvents(lines).find((entry) => entry.event["ev"] === "send")!.event["text"]);
  let external = "";
  let sibling = "";
  const { launched, taskId, cleanup } = await start(async (work) => {
    const outside = path.join(work, "目录外");
    await mkdir(outside);
    external = path.join(outside, "交接 文档.md");
    sibling = path.join(outside, "另一个文件.md");
    await writeFile(external, "# 目录外直接预览\n");
    await writeFile(sibling, "not authorized");
    const fixture = path.join(work, "outside-links.jsonl");
    await writeFile(
      fixture,
      lines
        .map((line) => JSON.stringify(line))
        .join("\n")
        .replaceAll("file:///E:/tern-probe/demo/tests/test_all.py", pathToFileURL(external).href) + "\n",
    );
    return testOmp(fixture);
  });
  try {
    const { page } = launched;
    const menuProbe = await installFileMenuProbe(launched.app);
    await page.evaluate(() => globalThis.studio.setGroupToolCalls(false));
    await launched.app.evaluate(({ dialog }) => {
      const state = { count: 0 };
      (globalThis as unknown as { previewChoices: typeof state }).previewChoices = state;
      dialog.showOpenDialog = async () => {
        state.count += 1;
        throw new Error("File preview must not open a selection dialog");
      };
    });
    const choices = () =>
      launched.app.evaluate(
        () => (globalThis as unknown as { previewChoices: { count: number } }).previewChoices.count,
      );
    await page.getByTestId("composer-input").fill(prompt);
    await page.getByTestId("composer-input").press("Enter");
    const link = page.locator(`a.tsp-link[data-href="${pathToFileURL(external).href}"]`).first();
    await expect(link).toBeVisible({ timeout: 30_000 });
    const unlock = await lockClipboard();
    const previous = await launched.app.evaluate(({ clipboard }) => clipboard.readText());
    try {
      await launched.app.evaluate(({ clipboard }) => clipboard.writeText("file-menu-probe"));
      await link.click({ button: "right" });
      await expect.poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(external);
    } finally {
      await launched.app.evaluate(({ clipboard }, text) => clipboard.writeText(text), previous);
      await unlock();
    }
    expect((await menuProbe.labels())[0]).toEqual(["复制路径", "在文件管理器中打开"]);
    await expect(page.getByTestId("file-preview")).toHaveCount(0);
    await menuProbe.nextAction("reveal");
    await link.click({ button: "right" });
    await expect.poll(menuProbe.revealed).toEqual([external]);
    await link.click();
    await expect(page.getByTestId("file-preview-md")).toContainText("目录外直接预览");
    await expect(page.getByTestId("file-preview-name")).toHaveText("交接 文档.md");
    expect(await choices()).toBe(0);
    await expect(page.getByTestId("file-preview-authorize")).toHaveCount(0);
    await expect(page.getByTestId("file-preview-open")).toHaveCount(0);
    await expect(page.getByTestId("file-preview-reveal")).toHaveCount(0);
    for (const file of [external, sibling])
      await expect(
        page.evaluate(
          ([id, input]) => globalThis.studio.readPreviewFile({ kind: "task", taskId: id as TaskId }, input!),
          [taskId, file],
        ),
      ).rejects.toThrow();
    expect(
      await page.evaluate(
        async (id) => (await globalThis.studio.listTasks()).find((task) => task.id === id)?.workspaceDirs,
        taskId,
      ),
    ).toEqual([]);
    await setLocale(page, "en");
    await page.getByTestId("file-preview-close").click();
    await expect(page.getByTestId("file-preview")).toHaveCount(0);
    await link.click();
    await expect(page.getByTestId("file-preview-md")).toContainText("目录外直接预览");
    expect(await choices()).toBe(0);
    await expectNoOverflow(page.getByTestId("file-preview"));
  } finally {
    await cleanup();
  }
});

const READ_CARD_LINES = 70;
test("工具卡片上的文件链接在右侧打开预览，Esc 关闭、焦点回到链接", async () => {
  // 录制 task.jsonl（omp 18.12.5）里 read 卡片的两个文件链接是 file:///E:/tern-probe/demo/…；
  // 换成任务目录，让 tests/test_all.py 指向真文件。录制在等第一条用户消息（第一个 send 事件），发出同样的文字才继续回放。
  const recordedPath = path.join(import.meta.dirname, "..", "..", "fixtures", "tsp", "task.jsonl");
  const recordedLines = (await readFile(recordedPath, "utf8")).split("\n").filter((line) => line.trim() !== "");
  const prompt = recordedLines
    .map((line) => JSON.parse(line) as { dir: string; body: { ev?: string; text?: string } })
    .find((entry) => entry.dir === "in" && entry.body.ev === "send")?.body.text;
  if (prompt === undefined) throw new Error("task.jsonl 里没有 send 事件");
  const { launched, cleanup } = await start(async (work, project) => {
    await mkdir(path.join(project, "tests"));
    await writeFile(path.join(project, "tests", "test_all.py"), "def test_links():\n    assert 链接内容\n");
    const fixture = path.join(work, "task-links.jsonl");
    // 只放到 read 卡片画好为止：再往下回放会把这些链接换掉，断言"焦点回到链接"就看机器快慢了。
    const links = recordedLines
      .slice(0, READ_CARD_LINES)
      .join("\n")
      .replaceAll("file:///E:/tern-probe/demo/", `${pathToFileURL(project).href}/`);
    await writeFile(fixture, `${links}\n`);
    return testOmp(fixture);
  });
  try {
    const { page } = launched;
    await page.getByTestId("composer-input").fill(prompt);
    await page.getByTestId("composer-input").press("Enter");
    const link = page.locator('a.tsp-link[data-href$="tests/test_all.py"]').first();
    await expect(link).toBeVisible({ timeout: 30_000 });
    await link.click();
    const preview = page.getByTestId("file-preview");
    await expect(preview).toBeVisible();
    await expect(page.getByTestId("file-preview-name")).toHaveText("test_all.py");
    await expect(page.getByTestId("file-preview-body")).toContainText("链接内容");
    await page.keyboard.press("Escape");
    // 关闭也有动画：原路滑回（motion.css 的 panel-out）放完再卸载，不是一下消失（2026-11-11 仓库所有者）。
    // 焦点在关上的那一刻就回到链接，不等动画放完。
    await expect(preview).toHaveAttribute("data-closing", "panel");
    await expect(link).toBeFocused();
    await expect(preview).toHaveCount(0);
  } finally {
    await cleanup();
  }
});

test("回答里的文件链接（file:// 和相对路径）在右侧预览打开，二进制文件给出用默认应用打开", async () => {
  // 录制 task.jsonl（omp 18.12.5）最后的回答以“两个并”开头；在它前面插两个 Markdown 链接：
  // 一个 file:// 指向任务目录里带空格和中文的 pdf（二进制），一个相对路径指向 notes.md。
  const recordedPath = path.join(import.meta.dirname, "..", "..", "fixtures", "tsp", "task.jsonl");
  const recordedLines = (await readFile(recordedPath, "utf8")).split("\n").filter((line) => line.trim() !== "");
  const prompt = recordedLines
    .map((line) => JSON.parse(line) as { dir: string; body: { ev?: string; text?: string } })
    .find((entry) => entry.dir === "in" && entry.body.ev === "send")?.body.text;
  if (prompt === undefined) throw new Error("task.jsonl 里没有 send 事件");
  const { launched, cleanup } = await start(async (work, project) => {
    const pdf = path.join(project, "报告 v1.pdf");
    await writeFile(pdf, Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2]));
    const fixture = path.join(work, "task-md-links.jsonl");
    const answer = `[下载 PDF 版](${pathToFileURL(pdf).href}) [笔记](notes.md) 两个并`;
    await writeFile(fixture, `${recordedLines.join("\n").replace('"text":"两个并"', `"text":"${answer}"`)}\n`);
    return testOmp(fixture);
  });
  try {
    const { page } = launched;
    await page.getByTestId("composer-input").fill(prompt);
    await page.getByTestId("composer-input").press("Enter");
    const view = page.getByTestId("tsp-view");
    const pdfLink = view.locator("a.md-link", { hasText: "下载 PDF 版" });
    await expect(pdfLink).toBeVisible({ timeout: 30_000 });
    await pdfLink.click();
    await expect(page.getByTestId("file-preview-name")).toHaveText("报告 v1.pdf");
    await expect(page.getByTestId("file-preview-body")).toContainText("这是二进制文件");
    await expect(page.getByTestId("file-preview-body").getByRole("button", { name: "用默认应用打开" })).toBeVisible();

    await view.locator("a.md-link", { hasText: "笔记" }).click();
    await expect(page.getByTestId("file-preview-name")).toHaveText("notes.md");
    await expect(page.getByTestId("file-preview-body")).toContainText("预览标题");
  } finally {
    await cleanup();
  }
});

test("回答里行内代码写的文件路径可以点：预览滚到那一行并标出来；再点同一文件的另一段只换标出的行", async () => {
  const recordedPath = path.join(import.meta.dirname, "..", "..", "fixtures", "tsp", "task.jsonl");
  const recordedLines = (await readFile(recordedPath, "utf8")).split("\n").filter((line) => line.trim() !== "");
  const prompt = recordedLines
    .map((line) => JSON.parse(line) as { dir: string; body: { ev?: string; text?: string } })
    .find((entry) => entry.dir === "in" && entry.body.ev === "send")?.body.text;
  if (prompt === undefined) throw new Error("task.jsonl 里没有 send 事件");
  const { launched, cleanup } = await start(async (work, project) => {
    await mkdir(path.join(project, "代码"), { recursive: true });
    const body = Array.from({ length: 300 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n");
    await writeFile(path.join(project, "代码", "长文件.ts"), `${body}\n`);
    const fixture = path.join(work, "task-code-paths.jsonl");
    const answer = "看 `代码/长文件.ts:150` 和 `代码/长文件.ts#L10-L12` 两个并";
    await writeFile(fixture, `${recordedLines.join("\n").replace('"text":"两个并"', `"text":"${answer}"`)}\n`);
    return testOmp(fixture);
  });
  try {
    const { page } = launched;
    await page.getByTestId("composer-input").fill(prompt);
    await page.getByTestId("composer-input").press("Enter");
    const view = page.getByTestId("tsp-view");
    const first = view.locator("a.md-code-link", { hasText: "代码/长文件.ts:150" });
    await expect(first).toBeVisible({ timeout: 30_000 });
    await first.click();
    await expect(page.getByTestId("file-preview-name")).toHaveText("长文件.ts");
    const lines = page.getByTestId("file-preview-code").locator(".md-line");
    const targeted = page.getByTestId("file-preview-code").locator(".md-line[data-target]");
    await expect(targeted).toHaveText([/^const line150 = 150;\s*$/]);
    await expect(lines.nth(149)).toBeInViewport();

    await view.locator("a.md-code-link", { hasText: "#L10-L12" }).click();
    await expect(page.getByTestId("preview-tab")).toHaveCount(1);
    await expect(targeted).toHaveText([/line10 = 10;/, /line11 = 11;/, /line12 = 12;/]);
    await expect(lines.nth(9)).toBeInViewport();
  } finally {
    await cleanup();
  }
});

test("回答里 html / svg / markdown 代码块在侧栏预览：从内存渲染，网页默认不跑脚本，渲染 / 源码可切换", async () => {
  // 同上，在录制最后的回答“两个并”前面插几个围栏代码块。
  const recordedPath = path.join(import.meta.dirname, "..", "..", "fixtures", "tsp", "task.jsonl");
  const recordedLines = (await readFile(recordedPath, "utf8")).split("\n").filter((line) => line.trim() !== "");
  const prompt = recordedLines
    .map((line) => JSON.parse(line) as { dir: string; body: { ev?: string; text?: string } })
    .find((entry) => entry.dir === "in" && entry.body.ev === "send")?.body.text;
  if (prompt === undefined) throw new Error("task.jsonl 里没有 send 事件");
  const answer = [
    "```html",
    `<h1 id="t">静态页</h1><script>document.getElementById("t").textContent = "脚本跑了";</script>`,
    "```",
    "",
    "```svg",
    '<svg viewBox="0 0 120 30"><rect width="120" height="30" fill="var(--accent)"/></svg>',
    "```",
    "",
    "```md",
    "# 片段标题",
    "",
    "- 一项",
    "```",
    "",
    "```python",
    "print(1)",
    "```",
    "",
    "两个并",
  ].join("\n");
  const { launched, cleanup } = await start(async (work) => {
    const fixture = path.join(work, "task-snippets.jsonl");
    const text = JSON.stringify(answer).slice(1, -1);
    await writeFile(fixture, `${recordedLines.join("\n").replace('"text":"两个并"', `"text":"${text}"`)}\n`);
    return testOmp(fixture);
  });
  try {
    const { page } = launched;
    await page.getByTestId("composer-input").fill(prompt);
    await page.getByTestId("composer-input").press("Enter");
    const blocks = page.getByTestId("tsp-view").getByTestId("codeblock");
    const block = (lang: string) => blocks.filter({ has: page.locator(".md-codelang", { hasText: lang }) }).first();
    const html = block("html");
    await expect(html.getByTestId("codeblock-preview")).toHaveAttribute("aria-label", "在侧栏预览", {
      timeout: 30_000,
    });
    await expect(block("python")).toBeVisible();
    await expect(block("python").getByTestId("codeblock-preview")).toHaveCount(0);

    // html：和网页文件同一个沙箱 iframe（不读盘），脚本默认关；“运行脚本”开关同文件预览。
    await html.getByTestId("codeblock-preview").click();
    await expect(page.getByTestId("file-preview")).toBeVisible();
    await expect(page.getByTestId("file-preview-name")).toHaveText("HTML 片段");
    await expect(page.getByTestId("file-preview-reveal")).toHaveCount(0);
    const frame = page.getByTestId("file-preview-frame");
    await expect(frame).toHaveAttribute("sandbox", "");
    const content = page.frameLocator('[data-testid="file-preview-frame"]');
    await expect(content.locator("#t")).toHaveText("静态页");
    await page.getByRole("checkbox", { name: "运行脚本" }).check();
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    await page.getByRole("checkbox", { name: "运行脚本" }).uncheck();
    await expect(frame).toHaveAttribute("sandbox", "");
    await page.getByTestId("file-preview-mode-source").click();
    await expect(page.getByTestId("file-preview-body").locator("pre")).toContainText('<h1 id="t">静态页</h1>');

    // svg：当图片显示，颜色换成主题色；换一段时回到“渲染”。
    await block("svg").getByTestId("codeblock-preview").click();
    await expect(page.getByTestId("file-preview-name")).toHaveText("SVG 片段");
    const image = page.getByTestId("file-preview-image");
    await expect
      .poll(() => image.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth))
      .toBe(120);
    expect(await image.evaluate((img) => decodeURIComponent((img as unknown as { src: string }).src))).not.toContain(
      "var(",
    );

    // markdown（```md）：Markdown 渲染。
    await block("md").getByTestId("codeblock-preview").click();
    await expect(page.getByTestId("file-preview-name")).toHaveText("Markdown 片段");
    await expect(page.getByTestId("file-preview-md").getByRole("heading", { name: "片段标题" })).toBeVisible();
    // 面板里的代码块没有这个按钮（只有对话区提供）。
    await page.getByTestId("file-preview-mode-source").click();
    await expect(page.getByTestId("file-preview-body").getByTestId("codeblock")).toBeVisible();
    await expect(page.getByTestId("file-preview-body").getByTestId("codeblock-preview")).toHaveCount(0);

    // 侧栏文件树里点文件：照旧读盘预览，片段让位。
    await page.locator('[data-testid="file-tree-row"][data-path="notes.md"]').click();
    await expect(page.getByTestId("file-preview-name")).toHaveText("notes.md");
    await expect(page.getByTestId("file-preview-body")).toContainText("预览标题");
  } finally {
    await cleanup();
  }
});

// 网页预览放在独立源 studio-preview://<token>/（CSP 在响应头里）：以前用 srcdoc，继承应用页面的 script-src 'self'，
// 勾了“运行脚本”内联脚本也不跑。这里守着：脚本开时跑、关时不跑；页面不能联网，也碰不到应用页面。
test("网页预览：勾选运行脚本后内联脚本跑，不勾不跑；页面不能联网、拿不到应用页面", async () => {
  const { launched, project, cleanup } = await start();
  try {
    const { page } = launched;
    await writeFile(
      path.join(project, "script.html"),
      '<p id="out">静态</p><script>document.getElementById("out").textContent = "脚本跑了";</script>',
    );
    // 文件区在启动时就读过目录：新写的文件要刷新才出现。
    await page.getByTestId("file-tree-refresh").click();
    await page.locator('[data-testid=file-tree-row][data-path="script.html"]').click();
    const frame = page.getByTestId("file-preview-frame");
    const out = page.frameLocator('[data-testid="file-preview-frame"]').locator("#out");
    await expect(frame).toHaveAttribute("sandbox", "");
    await expect(frame).toHaveAttribute("src", /^studio-preview:\/\/[0-9a-f-]{36}\/$/);
    await expect(out).toHaveText("静态");

    const scripts = page.getByRole("checkbox", { name: "运行脚本" });
    await scripts.check();
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    await expect(out).toHaveText("脚本跑了");
    const content = (await (await frame.elementHandle())!.contentFrame())!;
    expect(
      await content.evaluate(() =>
        fetch("https://example.com/").then(
          () => "fetched",
          () => "rejected",
        ),
      ),
    ).toBe("rejected");
    expect(
      await content.evaluate(() => {
        try {
          return typeof (globalThis as unknown as { parent: { document: unknown } }).parent.document;
        } catch {
          return "threw";
        }
      }),
    ).toBe("threw");

    await scripts.uncheck();
    await expect(frame).toHaveAttribute("sandbox", "");
    await expect(out).toHaveText("静态");
  } finally {
    await cleanup();
  }
});

test("源码视图有语法颜色：md 源码里围栏代码块的语言也着色，html 源码同样", async () => {
  const { launched, project, cleanup } = await start();
  try {
    const { page } = launched;
    await writeFile(path.join(project, "code.md"), "# 标题\n\n```ts\nconst answer: number = 42; // 注释\n```\n");
    await writeFile(path.join(project, "code.html"), '<h1 class="title">hi</h1>\n<script>const x = 1;</script>\n');
    // 源码区里不同颜色的数目（高亮异步，加载完才只改颜色）。
    const colorCount = () =>
      page.getByTestId("file-preview-body").evaluate((root) => {
        const g = globalThis as unknown as { getComputedStyle(element: unknown): { color: string } };
        const spans = (root as unknown as { querySelectorAll(selector: string): ArrayLike<unknown> }).querySelectorAll(
          "pre span",
        );
        return new Set(Array.from(spans, (span) => g.getComputedStyle(span).color)).size;
      });
    await page.getByTestId("file-tree-refresh").click();
    for (const file of ["code.md", "code.html"]) {
      await page.locator(`[data-testid="file-tree-row"][data-path="${file}"]`).click();
      await page.getByTestId("file-preview-mode-source").click();
      await expect.poll(colorCount, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
    }
  } finally {
    await cleanup();
  }
});

test("svg 围栏画成图：颜色换成主题色，切主题重画；<> 看源码；画不出来退回源码", async () => {
  const { launched, project, cleanup } = await start();
  try {
    const { page } = launched;
    await setTheme(page, "light");
    await writeFile(
      path.join(project, "figure.md"),
      [
        "```svg",
        '<svg viewBox="0 0 200 40"><rect width="200" height="40" rx="6" fill="var(--accent)"/>',
        '<text x="10" y="25" fill="var(--fg)">图</text></svg>',
        "```",
        "",
        "```svg",
        "这不是 svg",
        "```",
        "",
      ].join("\n"),
    );
    await page.getByTestId("file-tree-refresh").click();
    await page.locator('[data-testid="file-tree-row"][data-path="figure.md"]').click();
    const [good, bad] = [0, 1].map((nth) => page.getByTestId("file-preview-body").getByTestId("codeblock").nth(nth));
    const figure = good!.getByTestId("codeblock-figure");
    await expect(figure).toBeVisible();
    // 真画出来了（<img> 加载失败时 naturalWidth 是 0），1 个单位 1px。
    await expect
      .poll(() => figure.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth))
      .toBe(200);
    const source = () => figure.evaluate((img) => decodeURIComponent((img as unknown as { src: string }).src));
    const accent = () =>
      page.evaluate(() => {
        const g = globalThis as unknown as {
          getComputedStyle(element: unknown): { getPropertyValue(name: string): string };
          document: { documentElement: unknown };
        };
        return g.getComputedStyle(g.document.documentElement).getPropertyValue("--accent").trim();
      });
    const light = await source();
    expect(light).not.toContain("var(");
    expect(light).toContain(`fill="${await accent()}"`);
    await setTheme(page, "dark");
    await expect.poll(source).not.toBe(light);
    expect(await source()).toContain(`fill="${await accent()}"`);

    await good!.hover();
    await good!.getByTestId("codeblock-source").click();
    await expect(figure).toHaveCount(0);
    await expect(good!.locator("pre")).toContainText('fill="var(--accent)"');
    await good!.getByTestId("codeblock-source").click();
    await expect(figure).toBeVisible();

    await expect(bad!.getByTestId("codeblock-figure")).toHaveCount(0);
    await expect(bad!).toContainText(/这张图画不出来|couldn't be drawn/);
    await expect(bad!.locator("pre")).toContainText("这不是 svg");
  } finally {
    await cleanup();
  }
});

test("mermaid 围栏在 worker 里画成图，颜色跟主题；不支持的图种退回源码", async () => {
  const { launched, project, cleanup } = await start();
  try {
    const { page } = launched;
    await setTheme(page, "light");
    await writeFile(
      path.join(project, "flow.md"),
      [
        "```mermaid",
        "flowchart LR",
        "  A[读取配置] -->|成功| B{有缓存?}",
        "  B -->|是| C[直接返回]",
        "  B -.->|否| D[(数据库)]",
        "```",
        "",
        "```mermaid",
        "pie title 饼图",
        '  "甲": 1',
        "```",
        "",
      ].join("\n"),
    );
    await page.getByTestId("file-tree-refresh").click();
    await page.locator('[data-testid="file-tree-row"][data-path="flow.md"]').click();
    const [good, bad] = [0, 1].map((nth) => page.getByTestId("file-preview-body").getByTestId("codeblock").nth(nth));
    const figure = good!.getByTestId("codeblock-figure");
    await expect(figure).toBeVisible();
    await expect
      .poll(() => figure.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth))
      .toBeGreaterThan(0);
    const source = () => figure.evaluate((img) => decodeURIComponent((img as unknown as { src: string }).src));
    const light = await source();
    expect(light).toContain("读取配置");
    expect(light).not.toContain("@import");
    // 节点底色、线条都按根标签的 --bg / --fg 混色：--bg 取不到值（token 被删掉）时整张图的方框涂成黑色、线条消失。
    // 把图画到 canvas 上数接近黑色的像素：正常时只有文字和箭头是深色。
    const dark = await figure.evaluate(async (element) => {
      const img = element as unknown as { naturalWidth: number; naturalHeight: number };
      const g = globalThis as unknown as {
        document: {
          createElement(tag: "canvas"): {
            width: number;
            height: number;
            getContext(kind: "2d"): {
              drawImage(image: unknown, x: number, y: number): void;
              getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
            };
          };
        };
      };
      const canvas = g.document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext("2d");
      context.drawImage(img, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i + 3]! > 200 && data[i]! < 60 && data[i + 1]! < 60 && data[i + 2]! < 60) count += 1;
      return count / (data.length / 4);
    });
    expect(dark).toBeLessThan(0.03);
    await setTheme(page, "dark");
    await expect.poll(source).not.toBe(light);

    await expect(bad!.getByTestId("codeblock-figure")).toHaveCount(0);
    await expect(bad!).toContainText(/这张图画不出来|couldn't be drawn/);
    await expect(bad!.locator("pre")).toContainText("pie title");
  } finally {
    await cleanup();
  }
});

test("预览大图：适应窗口时缩小会更小、放大会更大；放大后按住拖动平移，图片本身不能被拖走", async () => {
  const { launched, cleanup } = await start();
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 1225, height: 756 });
    await page.locator('[data-testid=file-tree-row][data-path="big.svg"]').click();
    const img = page.getByTestId("file-preview-image");
    await expect(img).toBeVisible();
    const width = async () => (await img.boundingBox())!.width;
    const fit = await width();
    expect(fit).toBeLessThan(1600);
    expect(await img.getAttribute("draggable")).toBe("false");

    // 起点是适应窗口时眼前的大小：缩小一步变小，再放大两步比适应窗口大。
    await page.getByRole("button", { name: "缩小" }).click();
    await expect.poll(width).toBeLessThan(fit);
    await page.getByRole("button", { name: "放大" }).click();
    await page.getByRole("button", { name: "放大" }).click();
    await expect.poll(width).toBeGreaterThan(fit);
    for (let i = 0; i < 6; i += 1) await page.getByRole("button", { name: "放大" }).click();

    // 按住往左上拖：外框滚到右下。
    const box = page.locator(".file-preview-image");
    const scroll = () =>
      box.evaluate((el) => {
        const node = el as unknown as { scrollLeft: number; scrollTop: number };
        return { left: node.scrollLeft, top: node.scrollTop };
      });
    expect(await scroll()).toEqual({ left: 0, top: 0 });
    const area = (await box.boundingBox())!;
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width / 2 - 120, area.y + area.height / 2 - 80, { steps: 5 });
    await page.mouse.up();
    expect(await scroll()).toEqual({ left: 120, top: 80 });
    await expect(page.getByTestId("drop-overlay")).toHaveCount(0);
  } finally {
    await cleanup();
  }
});

test("适应窗口：比预览区高得多的图整张缩进预览区，比例不变", async () => {
  const { launched, cleanup } = await start();
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 1225, height: 756 });
    await page.locator('[data-testid=file-tree-row][data-path="tall.svg"]').click();
    const img = page.getByTestId("file-preview-image");
    await expect(img).toBeVisible();
    await expect.poll(async () => (await img.boundingBox())!.height).toBeLessThan(3000);
    const area = (await page.locator(".file-preview-image").boundingBox())!;
    const box = (await img.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(area.y);
    expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height);
    expect(Math.abs(box.width / box.height - 400 / 3000)).toBeLessThan(0.02);
  } finally {
    await cleanup();
  }
});

test("Ctrl+滚轮缩放预览：图片以指针处为中心，文本和网页整体缩放", async () => {
  const { launched, cleanup } = await start();
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 1225, height: 756 });
    const ctrlWheel = async (x: number, y: number, deltaY: number) => {
      await page.mouse.move(x, y);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, deltaY);
      await page.keyboard.up("Control");
    };
    const reset = page.getByTestId("file-preview-zoom-reset");

    // 图片：从适应窗口开始放大；放大到两个方向都能滚以后，再放大一格，指针下还是图片上的同一点。
    await page.locator('[data-testid=file-tree-row][data-path="big.svg"]').click();
    const img = page.getByTestId("file-preview-image");
    await expect(img).toBeVisible();
    // 右栏滑入放完再量：滑动途中图片还在窗口右边外面，按那时的位置滚轮会落在窗口外（spec §2.6「右栏开 / 关」）。
    await page.getByTestId("file-preview").evaluate(async (element) => {
      const animated = element as unknown as { getAnimations(): { finished: Promise<unknown> }[] };
      await Promise.all(animated.getAnimations().map((animation) => animation.finished));
    });
    const fit = (await img.boundingBox())!;
    const x = fit.x + fit.width * 0.75;
    const y = fit.y + fit.height * 0.75;
    // 每格 ×1.25，起点是适应窗口时的实际比例（同 − / + 按钮）；等百分比到了预期值再量，渲染是异步的。
    let ratio = await img.evaluate((element) => {
      const image = element as unknown as { clientWidth: number; naturalWidth: number };
      return image.clientWidth / image.naturalWidth;
    });
    for (let i = 0; i < 5; i += 1) {
      await ctrlWheel(x, y, -100);
      ratio *= 1.25;
    }
    await expect(reset).toHaveText(`${Math.round(ratio * 100)}%`);
    const before = (await img.boundingBox())!;
    await ctrlWheel(x, y, -100);
    await expect(reset).toHaveText(`${Math.round(ratio * 1.25 * 100)}%`);
    const after = (await img.boundingBox())!;
    expect(after.width).toBeGreaterThan(before.width);
    expect((x - after.x) / after.width).toBeCloseTo((x - before.x) / before.width, 2);
    expect((y - after.y) / after.height).toBeCloseTo((y - before.y) / before.height, 2);
    for (let i = 0; i < 8; i += 1) await ctrlWheel(x, y, 100);
    await expect.poll(async () => (await img.boundingBox())!.width).toBeLessThan(fit.width);

    // Markdown：100% 时没有缩放组；Ctrl+滚轮放大一格，文字跟着变大，点百分比回到 100%。
    await page.locator('[data-testid=file-tree-row][data-path="notes.md"]').click();
    const heading = page.getByTestId("file-preview-md").getByRole("heading", { name: "预览标题" });
    await expect(heading).toBeVisible();
    await expect(reset).toHaveCount(0);
    const plain = (await heading.boundingBox())!.height;
    const md = (await page.getByTestId("file-preview-md").boundingBox())!;
    const center = { x: md.x + md.width / 2, y: md.y + md.height / 2 };
    await ctrlWheel(center.x, center.y, -100);
    await expect(reset).toHaveText("125%");
    expect(Math.abs((await heading.boundingBox())!.height - plain * 1.25)).toBeLessThan(1.5);
    await reset.click();
    await expect(reset).toHaveCount(0);
    expect((await heading.boundingBox())!.height).toBeCloseTo(plain, 0);
    // 不按 Ctrl 的滚轮不缩放：它要是也放大了一格，接下来缩小一格会回到 100%，等不到 80%。
    await page.mouse.wheel(0, -100);
    await ctrlWheel(center.x, center.y, 100);
    await expect(reset).toHaveText("80%");
    await reset.click();
    await expect(reset).toHaveCount(0);

    // 网页：滚轮落在沙箱 iframe 里，应用页面收不到，父页面也看不出指针在 iframe 上；主进程转来的 zoom-changed
    // （页面没处理的 Ctrl+滚轮）带着光标位置，光标在网页上才缩放它。Playwright 的鼠标不动系统光标，这里替换光标位置。
    await page.locator('[data-testid=file-tree-row][data-path="page.html"]').click();
    const frame = page.getByTestId("file-preview-frame");
    await expect(frame).toBeVisible();
    const content = (await (await frame.elementHandle())!.contentFrame())!;
    const innerWidth = () => content.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth);
    const width = await innerWidth();
    const unhandledCtrlWheel = (direction: "in" | "out", at: { x: number; y: number }) =>
      launched.app.evaluate(
        ({ BrowserWindow, screen }, [zoom, x, y]) => {
          const window = BrowserWindow.getAllWindows()[0]!;
          const bounds = window.getContentBounds();
          screen.getCursorScreenPoint = () => ({ x: bounds.x + Number(x), y: bounds.y + Number(y) });
          window.webContents.emit("zoom-changed", {}, zoom);
        },
        [direction, at.x, at.y] as const,
      );
    // 光标不在网页上的那次不算：它要是也放大了，网页上缩小一格会回到 100%，等不到 80%。
    const composer = (await page.getByTestId("composer-input").boundingBox())!;
    await unhandledCtrlWheel("in", { x: composer.x + 10, y: composer.y + 10 });
    const box = (await frame.boundingBox())!;
    await unhandledCtrlWheel("out", { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await expect(reset).toHaveText("80%");
    await expect.poll(innerWidth).toBeCloseTo(width / 0.8, -1);
  } finally {
    await cleanup();
  }
});

// 源码预览（txt、json 等不是 Markdown 的文本）是一个 overflow: hidden 的代码块：以前在列方向的预览区里被压到预览区高度，
// 超出的行被裁掉，外框没有可滚的内容，滚轮滚不动（2026-11-03）。
test("源码预览（txt、json）：内容比预览区高时滚轮往下滚，滚到的行看得见；Ctrl+滚轮缩放后照样能滚", async () => {
  const { launched, project, cleanup } = await start();
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 1225, height: 756 });
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i}`);
    await writeFile(path.join(project, "long.txt"), lines.join("\n"));
    await writeFile(path.join(project, "data.json"), JSON.stringify({ items: lines }, null, 2));
    await page.getByTestId("file-tree-refresh").click();
    const body = page.getByTestId("file-preview-body");
    const scrollTop = () => body.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
    for (const name of ["long.txt", "data.json"]) {
      await page.locator(`[data-testid=file-tree-row][data-path="${name}"]`).click();
      await expect(body.locator(".md-codebody")).toContainText("line 299");
      const area = (await body.boundingBox())!;
      await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
      await page.mouse.wheel(0, 3000);
      await expect.poll(scrollTop).toBeGreaterThan(1000);
      // 滚过去的行真的在预览区里（不是外框滚了、内容还被裁着）。
      const last = body.locator(".md-codebody > code > span").last();
      await page.mouse.wheel(0, 100_000);
      await expect(last).toBeInViewport();
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -100);
      await page.keyboard.up("Control");
      await expect(page.getByTestId("file-preview-zoom-reset")).toHaveText("125%");
      const zoomed = await scrollTop();
      await page.mouse.wheel(0, -500);
      await expect.poll(scrollTop).toBeLessThan(zoomed);
      await page.getByTestId("file-preview-zoom-reset").click();
    }
  } finally {
    await cleanup();
  }
});

test("预览工具栏在 900 宽窗口、中英文下不越界（缩放过的文字、SVG、网页）", async () => {
  const { launched, cleanup } = await start();
  try {
    const { page } = launched;
    // 900 宽时侧栏是抽屉：先在宽窗口里从文件树开三个标签，再缩窄，靠标签切换。
    await page.setViewportSize({ width: 1225, height: 700 });
    const files = ["notes.md", "logo.svg", "page.html"];
    for (const file of files) await page.locator(`[data-testid=file-tree-row][data-path="${file}"]`).click();
    await page.setViewportSize({ width: 900, height: 700 });
    const bar = page.locator(".file-preview-bar");
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      for (const file of files) {
        await page.getByTestId("preview-tab").filter({ hasText: file }).click();
        await expect(page.getByTestId("file-preview-name")).toHaveText(file);
        // 文字缩放换文件不复位：第一个文件放大一格，后面的网页也带着百分比。
        if (file === "notes.md" && (await page.getByTestId("file-preview-zoom-reset").count()) === 0) {
          const md = (await page.getByTestId("file-preview-md").boundingBox())!;
          await page.mouse.move(md.x + md.width / 2, md.y + md.height / 2);
          await page.keyboard.down("Control");
          await page.mouse.wheel(0, -100);
          await page.keyboard.up("Control");
        }
        await expect(page.getByTestId("file-preview-zoom-reset")).toBeVisible();
        await expectNoOverflow(bar);
      }
    }
  } finally {
    await cleanup();
  }
});
