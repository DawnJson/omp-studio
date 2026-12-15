// 设置页里 omp 的全部设置：真实 omp（PATH 上的）+ 临时 PI_CODING_AGENT_DIR，不碰真实 ~/.omp。
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoOverflow, launchSettings, setLocaleTheme } from "./launch.ts";

async function search(page: Page, text: string): Promise<void> {
  await page.getByTestId("settings-search").fill(text);
}

async function configValue(page: Page, key: string): Promise<unknown> {
  return page.evaluate(
    async (wanted) => (await globalThis.studio.getOmpConfig()).items.find((item) => item.key === wanted)?.value,
    key,
  );
}

test("改一项：改过的标记 + 已保存气泡（行里不出字），值真的写进了 omp；恢复默认后回到默认值", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await search(page, "compaction.keepRecentTokens");
    const row = page.getByTestId("cfg-compaction.keepRecentTokens");
    await expect(row).toBeVisible();
    const reset = page.getByTestId("cfg-compaction.keepRecentTokens-reset");
    await expect(reset).toHaveCount(0);
    await row.getByRole("textbox").fill("12345");
    await expect(page.getByTestId("toasts").getByText("已保存")).toBeVisible({ timeout: 10_000 });
    await expect(row.getByText("已保存")).toHaveCount(0);
    await expect(reset).toBeVisible();
    expect(await configValue(page, "compaction.keepRecentTokens")).toBe(12345);

    await reset.click();
    await expect(reset).toHaveCount(0);
    expect(await configValue(page, "compaction.keepRecentTokens")).toBe(20000);
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("纯键盘：Tab 到开关，空格切换，保存后恢复默认图标出现", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await search(page, "compaction.idleEnabled");
    const toggle = page.getByTestId("cfg-compaction.idleEnabled").getByRole("switch");
    // 默认值随 omp 版本变（19.6.1 起是 true），按当前值断言翻转。
    const before = await configValue(page, "compaction.idleEnabled");
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("cfg-compaction.idleEnabled-reset")).toBeVisible({ timeout: 10_000 });
    expect(await configValue(page, "compaction.idleEnabled")).toBe(before !== true);
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("被环境变量覆盖：保存成功但提示实际生效的值来自环境变量；对象设置的 JSON 写错就地报错、不保存", async () => {
  const { launched, agentDir } = await launchSettings({ HINDSIGHT_API_URL: "http://example.invalid:1" });
  try {
    const { page } = launched;
    await search(page, "hindsight.apiUrl");
    const row = page.getByTestId("cfg-hindsight.apiUrl");
    await row.getByRole("textbox").fill("http://localhost:9999");
    await expect(row.getByText(/覆盖/)).toContainText("HINDSIGHT_API_URL", { timeout: 10_000 });

    // 对象设置：行上是"编辑…"按钮，点开对话框里写 JSON，校验不过不能保存。
    await search(page, "compaction.modelThresholds");
    await page.getByTestId("cfg-compaction.modelThresholds").getByRole("button", { name: "编辑…" }).click();
    const dialog = page.getByTestId("cfg-json-dialog");
    await dialog.getByTestId("cfg-json-text").fill('{"a":');
    await expect(dialog.getByRole("alert")).toContainText("JSON");
    await expect(dialog.getByTestId("cfg-json-save")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // 没通过校验的内容不会被保存：值还是默认的空对象。
    expect(await configValue(page, "compaction.modelThresholds")).toEqual({});
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("默认模型：getDefaultModel 返回 null 或 {key,name,thinkingLevel}，不抛错", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const model = await launched.page.evaluate(() => globalThis.studio.getDefaultModel());
    console.log("defaultModel", JSON.stringify(model));
    if (model !== null)
      expect(model).toMatchObject({
        key: { provider: expect.any(String), modelId: expect.any(String) },
        name: expect.any(String),
      });
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("只是打开设置页、切分组、搜索、展开编辑器，不会写 omp 的配置", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await page.getByTestId("settings-nav-tools").click();
    await expect(page.locator(".ui-row").first()).toBeVisible({ timeout: 30_000 });
    for (const section of ["context", "tools", "agents", "advanced"])
      await page.getByTestId(`settings-nav-${section}`).click();
    await page.getByTestId("settings-nav-models").click();
    await search(page, "modelRoles");
    await page.getByTestId("cfg-modelRoles").getByRole("button", { name: "编辑…" }).click();
    await expect(page.getByTestId("roles-editor")).toBeVisible();
    await page.keyboard.press("Escape");
    await search(page, "fallbackChains");
    await page.getByTestId("cfg-retry.fallbackChains").getByRole("button", { name: "编辑…" }).click();
    await expect(page.getByTestId("chains-editor")).toBeVisible();
    await page.keyboard.press("Escape");
    await search(page, "compaction.methodOrder");
    await expect(page.getByTestId("cfg-compaction.methodOrder").getByRole("textbox")).toBeVisible();
    // 防抖（ConfigControls.tsx 的 700 ms）和卸载时的提交都已经过去：没有"正在保存"。
    // oxlint-disable-next-line eslint/no-restricted-properties -- 断言一段时间内什么都没写：不写的话没有信号可等，只能等过防抖期
    await page.waitForTimeout(2500);
    await expect(page.getByText("正在保存…")).toHaveCount(0);
    // omp 的配置文件（临时 agent 目录里）只有启动时的两项默认（goal.continuationModes 加上 rpc、startup.setupWizard 关掉），界面操作没有写别的。
    const written = await readFile(path.join(agentDir, "config.yml"), "utf8").catch(() => "");
    expect(written.replace(/\s+/g, " ").trim()).toBe(
      "goal: continuationModes: - interactive - rpc startup: setupWizard: false",
    );
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("自定义下拉：键盘 ↑↓ 选择、首字母跳转、Esc 只关弹层；选中即写进 omp", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    // retry.fallbackOn 的三个值有了短的中文名后变成分段控件；换一个选项多、值没有翻译的键。
    await search(page, "edit.mode");
    const combo = page.getByTestId("cfg-edit.mode").getByRole("combobox");
    // 默认值随 omp 版本变（19.6.1 起是 sloppy）：弹层从当前值开始，下移一项就是列表里的下一个。
    const before = await configValue(page, "edit.mode");
    await combo.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("listbox")).toBeVisible();
    const options = (await page.getByRole("listbox").getByRole("option").allTextContents()).map((s) => s.trim());
    const next = options[options.indexOf(String(before)) + 1];
    expect(next).toBeDefined();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect.poll(() => configValue(page, "edit.mode"), { timeout: 10_000 }).toBe(next);
    // 首字母跳转到 replace；Esc 关掉弹层但没有退出设置页。
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("r");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(page.getByTestId("settings")).toBeVisible();
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("模型角色：结构化编辑，不用手写 JSON", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await search(page, "modelRoles");
    // 快照要起一次 omp 才读得到：行上的"编辑…"按钮出现后点开对话框。
    await page.getByTestId("cfg-modelRoles").getByRole("button", { name: "编辑…" }).click({ timeout: 30_000 });
    const editor = page.getByTestId("roles-editor");
    // 快照要起一次 omp 才读得到（机器忙时远超 5 秒），和别的用例一样给读取留 30 秒。
    await expect(editor).toBeVisible({ timeout: 30_000 });
    await editor.getByRole("textbox").fill("plan");
    await editor.getByRole("button", { name: "添加" }).click();
    await expect(editor.locator(".se-name", { hasText: "plan" })).toBeVisible({ timeout: 10_000 });
    expect(Object.keys((await configValue(page, "modelRoles")) as object)).toContain("plan");
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    await search(page, "fallbackChains");
    await page.getByTestId("cfg-retry.fallbackChains").getByRole("button", { name: "编辑…" }).click();
    await expect(page.getByTestId("chains-editor")).toBeVisible();
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

async function rectOf(page: Page, testId: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.getByTestId(testId).boundingBox();
  if (box === null) throw new Error(`${testId} 没有排版框`);
  return box;
}

/**
 * 等设置页这一节的换节动画（.settings-section 的 view-in：淡入加上移）放完。量位置是一个个 boundingBox 先后取的，
 * 动画中途取，后取的元素已经又往上挪了一点，同一行的两格 y 对不上（机器忙时动画拖得长，更容易碰上）。
 */
async function sectionSettled(page: Page): Promise<void> {
  await page.locator(".settings-section").evaluate(async (element) => {
    const animated = element as unknown as { getAnimations(): { finished: Promise<unknown> }[] };
    await Promise.all(animated.getAnimations().map((animation) => animation.finished));
  });
}

test("设置页排版：内容随窗口变宽、格子多列（备用模型、记忆后端、高级、关于），窄窗口不越界", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    const contentWidth = async () => (await page.locator(".settings-content").boundingBox())?.width ?? 0;
    await page.getByTestId("settings-nav-models").click();
    await expect(page.getByTestId("cfg-retry.fallbackOn")).toBeVisible({ timeout: 30_000 });
    await sectionSettled(page);

    // 1200 宽：备用模型四项排成两行两列（备用链在第一项正下方，等额度重置在第二项正下方）。
    const narrowWidth = await contentWidth();
    const first = await rectOf(page, "cfg-retry.modelFallback");
    const second = await rectOf(page, "cfg-retry.fallbackOn");
    const third = await rectOf(page, "cfg-retry.fallbackChains");
    const fourth = await rectOf(page, "cfg-retry.waitForUsageReset");
    expect(Math.abs(second.y - first.y)).toBeLessThan(3);
    expect(second.x).toBeGreaterThan(first.x + 100);
    expect(third.y).toBeGreaterThan(first.y + 20);
    expect(Math.abs(third.x - first.x)).toBeLessThan(3);
    expect(Math.abs(fourth.y - third.y)).toBeLessThan(3);
    expect(Math.abs(fourth.x - second.x)).toBeLessThan(3);

    // 记忆后端：下拉和两个后端的设置都只占一格（不独占整行），同一行放得下两个。
    await page.getByTestId("settings-nav-context").click();
    await expect(page.getByTestId("cfg-memory.backend")).toBeVisible({ timeout: 30_000 });
    await sectionSettled(page);
    const grid = await page
      .locator(".st-cells")
      .filter({ has: page.getByTestId("cfg-memory.backend") })
      .boundingBox();
    if (grid === null) throw new Error("记忆后端的格子没有排版框");
    for (const key of ["memory.backend", "mnemopi.scoping", "hindsight.scoping"])
      expect((await rectOf(page, `cfg-${key}`)).width).toBeLessThan(grid.width * 0.7);
    const backend = await rectOf(page, "cfg-memory.backend");
    const recall = await rectOf(page, "cfg-mnemopi.autoRecall");
    expect(Math.abs(recall.y - backend.y)).toBeLessThan(3);
    expect(recall.x).toBeGreaterThan(backend.x + 100);

    // 关于：omp-studio 和 omp 两行版本并排。
    await page.getByTestId("settings-nav-about").click();
    await expect(page.getByTestId("omp-info")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("about-info")).toBeVisible();
    await sectionSettled(page);
    const studio = await rectOf(page, "about-info");
    const omp = await rectOf(page, "omp-info");
    expect(Math.abs(omp.y - studio.y)).toBeLessThan(3);
    expect(omp.x).toBeGreaterThan(studio.x + 100);

    // 高级：右栏的项两列排。
    await page.getByTestId("settings-nav-advanced").click();
    await expect(page.locator(".st-adv-sub").first()).toBeVisible({ timeout: 30_000 });
    await sectionSettled(page);
    await page.setViewportSize({ width: 1500, height: 900 });
    const advRow = (index: number) => page.locator(".st-adv-sub").first().locator(".ui-row").nth(index).boundingBox();
    const a = await advRow(0);
    const b = await advRow(1);
    if (a === null || b === null) throw new Error("高级页的行没有排版框");
    expect(Math.abs(b.y - a.y)).toBeLessThan(3);
    expect(b.x).toBeGreaterThan(a.x + 100);

    // 宽窗口：内容区不再停在 1080，随窗口变宽。
    await page.setViewportSize({ width: 1800, height: 900 });
    await expect.poll(contentWidth).toBeGreaterThan(1080);
    expect(await contentWidth()).toBeGreaterThan(narrowWidth + 400);
    await page.getByTestId("settings-nav-models").click();
    await expect(page.getByTestId("cfg-retry.fallbackOn")).toBeVisible();
    await sectionSettled(page);
    const wideFirst = await rectOf(page, "cfg-retry.modelFallback");
    const wideThird = await rectOf(page, "cfg-retry.fallbackChains");
    expect(Math.abs(wideThird.y - wideFirst.y)).toBeLessThan(3); // 三列：前三项同一行

    // 窄窗口 900：中英文都不越界。
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      for (const section of ["models", "context", "agents", "advanced", "about"] as const) {
        // 窄窗口里导航变成内容顶上的下拉：先在 1200 宽点进该节，再收窄。
        await page.setViewportSize({ width: 1200, height: 800 });
        await page.getByTestId(`settings-nav-${section}`).click();
        await expect(page.locator(".ui-row").first()).toBeVisible({ timeout: 30_000 });
        await page.setViewportSize({ width: 900, height: 800 });
        await expectNoOverflow(page.locator(".settings-content"));
      }
    }
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

// 格子按"标签 + 控件不折行的宽"占列（Cells.tsx）：文本框、标签输入（flex-basis 260 / 360）的宽量漏过一次，
// 格子只占一列，框被挤到标签下面，和旁边并排的框参差（2026-11-09）。窗口够宽时高级页里不该有控件换到标签下面的格子。
test("设置页格子：高级页里文本框、标签输入在 1280 / 1600 / 1920 宽都和标签并排，不被挤到标签下面", async () => {
  const { launched, agentDir } = await launchSettings({}, { section: "advanced" });
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    await expect(page.locator(".st-adv-sub").first()).toBeVisible({ timeout: 30_000 });
    for (const width of [1280, 1600, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await sectionSettled(page);
      await expect
        .poll(
          () =>
            page.evaluate(`[...document.querySelectorAll(".st-cells .ui-row")].filter((row) => {
              const label = row.querySelector(".ui-row-label");
              const control = row.querySelector(".ui-row-control:has(> .ui-field:not(.ui-number, .ui-select), > .st-tags)");
              return label && control && control.getBoundingClientRect().top > label.getBoundingClientRect().top + 4;
            }).map((row) => row.querySelector(".ui-row-label").textContent)`),
          { message: `${width} 宽时换到标签下面的格子` },
        )
        .toEqual([]);
    }
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

// 点过目录后又拖覆盖式滚动条到底：目录要换成最后一个小组。滚动条是滚动区的兄弟，按下滑块到不了滚动区，
// "点过目录"的标记清不掉，到底时还按点的那个算，停在第一个小组（PR #40 的评论里报的）。
test("高级页目录：点过一个小组后拖滚动条到底，目录跟到最后一个小组", async () => {
  const { launched, agentDir } = await launchSettings({}, { section: "advanced" });
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    // 宽到语音这一类的格子都排成一行、矮到要滚动：多行的格子在目录一换时重排，会把到底的滚动位置夹回去（PR #40 修的），
    // 和这里要测的混在一起。
    await page.setViewportSize({ width: 1920, height: 480 });
    await page.getByTestId("advanced-toc-voice").click();
    await expect(page.getByTestId("cfg-advanced-voice")).toBeVisible({ timeout: 30_000 });
    await sectionSettled(page);
    const items = page.locator('[data-testid^="advanced-toc-voice-"]');
    expect(await items.count()).toBeGreaterThanOrEqual(2);
    await items.first().click();
    await expect(items.first()).toHaveAttribute("aria-current", "true");

    const host = page.locator(".settings-scroll-host");
    const scroller = host.locator(".settings-scroll");
    await host.hover();
    const thumb = await host.locator(".osb-thumb").boundingBox();
    const box = await host.boundingBox();
    if (thumb === null || box === null) throw new Error("设置页没有覆盖式滚动条");
    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
    await page.mouse.down();
    await page.mouse.move(thumb.x + thumb.width / 2, box.y + box.height + 40, { steps: 8 });
    await page.mouse.up();
    // 到底后目录一换，右栏格子重排时滚动位置可能被夹回几十像素（PR #40 修的另一个 bug）：补滚到底。
    // 补的是程序滚动，不清"点过目录"的标记，清它的只能是上面那次拖滑块。
    type Scroll = { scrollTop: number; clientHeight: number; scrollHeight: number };
    await expect
      .poll(() =>
        scroller.evaluate((el: Scroll) => {
          el.scrollTop = el.scrollHeight;
          return el.scrollHeight - el.clientHeight - el.scrollTop;
        }),
      )
      .toBeLessThan(1);
    // 前提：最后一个小组的顶到底也碰不到目录那条线，只能靠"到底就选最后一个"那条规则（不然修没修都会选中它）。
    const last = await page.locator(".st-adv-sub").last().boundingBox();
    expect(last?.y).toBeGreaterThan(box.y + 40);
    await expect(items.last()).toHaveAttribute("aria-current", "true");
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("设置分组、搜索：中英文；窄窗口不溢出", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await page.getByTestId("settings-nav-agents").click();
    await expect(page.locator(".ui-row").first()).toBeVisible({ timeout: 30_000 });
    for (const locale of ["zh-CN", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await search(page, "");
      for (const tab of ["agents", "models", "tools"] as const) {
        await page.getByTestId(`settings-nav-${tab}`).click();
        await expect(page.locator(".ui-row").first()).toBeVisible();
      }
      await search(page, locale === "zh-CN" ? "压缩" : "compaction");
      await expect(page.locator(".ui-row").first()).toBeVisible();
      await search(page, "zzzz-no-such-setting");
      await expect(page.getByText(locale === "zh-CN" ? "没有匹配" : "No settings match")).toBeVisible();
    }
    // 搜索命中的是说明文字时，说明显示在控件下面：要有正常的宽度，行不被挤成一词一行（2026-10-29 审计 SET-01：开关列只有 36px 宽，行高 600+）。
    await setLocaleTheme(page, "zh-CN", "light");
    await search(page, "retry.fallbackChains");
    const hitRow = page.getByTestId("cfg-retry.rateLimitWalksChain");
    const note = hitRow.locator(".cfg-note");
    await expect(note).toBeVisible();
    expect((await note.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(200);
    // 1200 宽时半栏约 400px，说明折成三四行（实测 127）；修之前一词一行是 600+。
    expect((await hitRow.boundingBox())?.height ?? Infinity).toBeLessThan(250);
    // 窄窗口：设置导航变成内容顶上的下拉，长文本不溢出。
    await setLocaleTheme(page, "zh-CN", "light");
    await search(page, "");
    await page.getByTestId("settings-nav-tools").click();
    await page.setViewportSize({ width: 820, height: 800 });
    // 窄窗口侧栏是抽屉（变窄时自动收起）：等界面换成抽屉布局；如果开着，用顶栏按钮收起，免得挡住设置页。
    const appRoot = page.getByTestId("app-root");
    await expect(appRoot).toHaveAttribute("data-drawer", "true");
    if ((await appRoot.getAttribute("data-sidebar")) === "shown") await page.keyboard.press("Control+b");
    await expect(appRoot).toHaveAttribute("data-sidebar", "hidden");
    await expect(page.getByTestId("settings")).toBeVisible();
    // 页面本身不横向溢出（长 key、长描述都要换行）。
    const overflow = await page.locator(".settings-scroll").evaluate((element) => {
      const size = element as unknown as { scrollWidth: number; clientWidth: number };
      return size.scrollWidth > size.clientWidth;
    });
    expect(overflow).toBe(false);
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("通用页：通知与回顾是 omp 自己的设置、改了写进 omp；快捷键表多一组“omp 快捷键”并跟着 keybindings.yml 变；模型页有思考块开关", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    // 用户在终端版的 omp 里改过键位：改了模型切换键，禁用了重试。
    await writeFile(
      path.join(agentDir, "keybindings.yml"),
      "# 我的键位\napp.model.cycleForward: Ctrl+Alt+M\napp.retry: []\n",
      "utf8",
    );
    // 切走再切回：通用页挂载时重读键位文件。
    await page.getByTestId("settings-nav-models").click();
    await page.getByTestId("settings-nav-general").click();
    await setLocaleTheme(page, "zh-CN", "light");

    const notify = page.getByTestId("notify-settings");
    for (const key of ["ask.notify", "completion.notify", "error.notify", "recap.enabled", "recap.idleSeconds"])
      await expect(notify.getByTestId(`cfg-${key}`)).toBeVisible({ timeout: 30_000 });
    await expect(notify.getByTestId("setting-sound-on-done")).toBeVisible();
    // studio 自己的"有任务在等你时通知我"开关已经去掉：通知只看 omp 的设置。
    await expect(page.getByTestId("setting-notify")).toHaveCount(0);
    expect(await configValue(page, "error.notify")).toBe("off");
    // 只有 on / off 的枚举画成开关（和旁边的布尔开关一样），点一下写 "on"。
    const errorNotify = notify.getByTestId("cfg-error.notify").getByRole("switch");
    await expect(errorNotify).not.toBeChecked();
    await errorNotify.click();
    await expect.poll(() => configValue(page, "error.notify"), { timeout: 10_000 }).toBe("on");

    const shortcuts = page.getByTestId("omp-shortcuts");
    await expect(shortcuts.getByTestId("omp-shortcut-app.model.cycleForward").locator("kbd")).toHaveText([
      "Ctrl",
      "Alt",
      "M",
    ]);
    await expect(shortcuts.getByTestId("omp-shortcut-app.thinking.cycle").locator("kbd")).toHaveText(["Shift", "Tab"]);
    await expect(shortcuts.getByTestId("omp-shortcut-app.retry")).toHaveCount(0);
    await expect(page.locator("#settings-shortcuts")).toContainText("omp 快捷键");
    // 英文、900 宽：名字长的快捷键（Select temporary model for current session）折行显示全，不被省略号截掉。
    await page.setViewportSize({ width: 900, height: 800 });
    await setLocaleTheme(page, "en", "light");
    await expect(shortcuts.getByTestId("omp-shortcut-app.model.selectTemporary")).toBeVisible();
    const cut = await page
      .locator(".st-kb-row > span:first-child")
      .evaluateAll((spans) =>
        (spans as unknown as { scrollWidth: number; clientWidth: number; textContent: string }[])
          .filter((span) => span.scrollWidth > span.clientWidth + 1)
          .map((span) => span.textContent),
      );
    expect(cut).toEqual([]);
    await setLocaleTheme(page, "zh-CN", "light");
    await page.setViewportSize({ width: 1200, height: 800 });
    // 模型页：思考块的两个开关（TSP 下实测起作用，docs/architecture/omp-settings.md）。
    await page.getByTestId("settings-nav-models").click();
    await expect(page.getByTestId("cfg-hideThinkingBlock")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("cfg-expandThinkingBlocks")).toBeVisible();
    await page.getByTestId("cfg-expandThinkingBlocks").getByRole("switch").click();
    await expect.poll(() => configValue(page, "expandThinkingBlocks"), { timeout: 10_000 }).toBe(true);
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});
