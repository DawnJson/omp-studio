// 复制含公式的回答（docs/architecture/conversation.md「复制含公式的选区」）：纯文本里公式是 `$TeX$`，
// 不是 KaTeX 的 MathML 和 HTML 两份文字逐字分行。选中即复制和 Ctrl+C 两条路都查。
// 真实 omp（PATH 上的）+ 临时 PI_CODING_AGENT_DIR + 本地假的 OpenAI 兼容服务；不连任何真实服务。
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { startFakeOpenAi } from "../fake-openai/server.ts";
import { launchApp, lockClipboard } from "./launch.ts";

const REPLY = ["由于 $y_h$ 和 $y$ 来自同一个变形。", "", "$$a^2+b^2$$", "", "结束。"].join("\n");

test("复制含公式的回答：选中即复制、Ctrl+C 都得到 $TeX$；选区从公式中间开始时扩到整个公式", async () => {
  test.setTimeout(120_000);
  const fake = await startFakeOpenAi({ models: ["fake-chat"], reply: REPLY });
  const work = await mkdtemp(path.join(os.tmpdir(), "omp 公式复制 "));
  const agentDir = path.join(work, "agent");
  const project = path.join(work, "项目 目录");
  await mkdir(agentDir, { recursive: true });
  await mkdir(project);
  await writeFile(
    path.join(agentDir, "models.yml"),
    `providers:\n  fake:\n    baseUrl: ${fake.baseUrl}\n    apiKey: sk-fake\n    api: openai-completions\n    models:\n      - id: fake-chat\n        name: Fake Chat\n`,
    "utf8",
  );
  await writeFile(
    path.join(agentDir, "config.yml"),
    "modelRoles:\n  default: fake/fake-chat\nstartup:\n  setupWizard: false\n",
    "utf8",
  );
  const launched = await launchApp({ PI_CODING_AGENT_DIR: agentDir });
  const unlock = await lockClipboard();
  const { page, app } = launched;
  const clipboardText = () => app.evaluate(({ clipboard }) => clipboard.readText());
  let saved: string | null = null;
  try {
    saved = await clipboardText();
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, project);
    await page.getByTestId("sidebar-open-folder").click();
    await page.getByTestId("composer-input").fill("讲讲公式");
    await page.keyboard.press("Enter");

    const answer = page.locator('[data-testid="tsp-view"] [data-role="omp.assistant"]').last();
    const first = answer.locator("p").filter({ hasText: "来自同一个变形" });
    await expect(first.locator(".katex")).toHaveCount(2, { timeout: 60_000 });

    // 选中即复制：鼠标从段首拖到段尾的"。"上。
    await app.evaluate(({ clipboard }) => clipboard.writeText("原来的内容"));
    const box = (await first.boundingBox())!;
    const endX = (await page.evaluate(`(() => {
      const p = [...document.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.assistant"] p')]
        .findLast((el) => el.textContent.includes("来自同一个变形"));
      const text = p.lastChild;
      const range = document.createRange();
      range.setStart(text, text.textContent.length - 1);
      range.setEnd(text, text.textContent.length);
      return range.getBoundingClientRect().right;
    })()`)) as number;
    await page.mouse.move(box.x + 1, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(endX - 1, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await clipboardText()).trim()).toBe("由于 $y_h$ 和 $y$ 来自同一个变形。");

    // Ctrl+C：从第一段选到"结束。"，块级公式是 $$…$$，段落照常分行。
    await app.evaluate(({ clipboard }) => clipboard.writeText("原来的内容"));
    await page.evaluate(`(() => {
      document.activeElement?.blur();
      const ps = [...document.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.assistant"] p')];
      const range = document.createRange();
      range.setStartBefore(ps.findLast((el) => el.textContent.includes("来自同一个变形")));
      range.setEndAfter(ps.findLast((el) => el.textContent === "结束。"));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    })()`);
    await page.keyboard.press("Control+C");
    await expect
      .poll(async () => (await clipboardText()).split(/\n+/).map((line) => line.trim()))
      .toEqual(["由于 $y_h$ 和 $y$ 来自同一个变形。", "$$a^2+b^2$$", "结束。"]);

    // 选区从第一个公式画出来的字中间开始、停在"和"后面：扩到整个公式。
    await app.evaluate(({ clipboard }) => clipboard.writeText("原来的内容"));
    await page.evaluate(`(() => {
      document.activeElement?.blur();
      const p = [...document.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.assistant"] p')]
        .findLast((el) => el.textContent.includes("来自同一个变形"));
      const start = document.createTreeWalker(p.querySelector(".katex-html"), NodeFilter.SHOW_TEXT).nextNode();
      const after = p.querySelector(".md-math").nextSibling;
      const range = document.createRange();
      range.setStart(start, 0);
      range.setEnd(after, after.textContent.indexOf("和") + 1);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    })()`);
    await page.keyboard.press("Control+C");
    await expect.poll(clipboardText).toBe("$y_h$ 和");
  } finally {
    if (saved !== null)
      await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), saved).catch(() => undefined);
    await unlock();
    await launched.close();
    await fake.close();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
