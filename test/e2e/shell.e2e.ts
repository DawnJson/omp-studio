import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  expectInfoTipsOnLabelLine,
  expectNoOverflow,
  launchApp,
  seedFakeSessions,
  setLocaleTheme,
  type LaunchedApp,
} from "./launch.ts";

test("顶栏是任务条：标志+字标、切换侧栏按钮（没有关于按钮）；中段只有标题（不带项目名）；没有后退/前进按钮", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    await expect(page.getByTestId("topbar-sidebar")).toBeVisible();
    // 左上角的标志和新任务页同一个像素标志（π + 像素字 omp studio）。
    const brand = page.getByTestId("topbar-brand");
    await expect(brand.getByTestId("pixel-logo")).toBeVisible();
    await expect(page.getByTestId("task-tab-draft")).toHaveText(/^(新任务|New task)$/);
    for (const id of ["topbar-back", "topbar-forward"]) await expect(page.getByTestId(id)).toHaveCount(0);
    // 两样横排在同一行：标志在最左，后面是切换侧栏。顶栏左侧没有"关于与反馈"按钮。
    await expect(page.getByTestId("topbar-about")).toHaveCount(0);
    const [logo, sidebar] = await Promise.all(
      [brand, page.getByTestId("topbar-sidebar")].map((locator) => locator.boundingBox()),
    );
    expect((logo?.x ?? 0) < (sidebar?.x ?? 0)).toBe(true);

    // 页面第一个 Tab 停靠点是切换侧栏按钮（标志不是按钮）。启动后焦点在草稿输入框（spec §5.3），blur 后 Chromium 仍从输入框接着走，
    // 所以按文档顺序找第一个可聚焦控件，再确认它确实能拿到焦点。
    const firstStop = await page.evaluate(
      `(() => [...document.querySelectorAll("button, input, textarea, select, a[href], [tabindex]")]
        .find((el) => el.tabIndex >= 0 && !el.disabled && !el.closest("[inert]") && el.getClientRects().length > 0)
        ?.getAttribute("data-testid"))()`,
    );
    expect(firstStop).toBe("topbar-sidebar");
    const topbar = await page.getByTestId("topbar").boundingBox();
    expect(topbar?.height).toBe(40);
  } finally {
    await launched.close();
  }
});

test("侧栏开关：顶栏按钮和 Ctrl B 都能收起/展开", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    const root = page.getByTestId("app-root");
    const toggle = page.getByTestId("topbar-sidebar");
    await expect(root).toHaveAttribute("data-sidebar", "shown");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(root).toHaveAttribute("data-sidebar", "hidden");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Control+b");
    await expect(root).toHaveAttribute("data-sidebar", "shown");
  } finally {
    await launched.close();
  }
});

test("侧栏底部只有设置（没有语言、主题菜单）；命令面板里切换主题 / 语言还在；关于与反馈从命令面板打开，页脚按钮右对齐；单按 Alt 不触发任何动作", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    for (const id of ["sidebar-theme", "sidebar-language"]) await expect(page.getByTestId(id)).toHaveCount(0);
    const bottom = page.getByTestId("sidebar").locator(".sb-bottom");
    await expect(bottom.getByRole("button")).toHaveCount(1);
    await expect(bottom.locator(".sb-settings")).toBeVisible();

    await page.keyboard.press("Control+k");
    // 空查询的列表比面板高：输入行不被压扁，仍是 52 高。
    const inputRow = page.getByTestId("command-palette").locator(".pl-input-row");
    await expect(inputRow).toBeVisible();
    // e2e 的类型检查没有 DOM 类型：列表是普通元素，只读这两个尺寸。
    type ScrollBox = { scrollHeight: number; clientHeight: number };
    const listOverflows = await page
      .getByTestId("command-palette")
      .locator(".pl-list")
      .evaluate((el) => {
        const list: ScrollBox = el as unknown as ScrollBox;
        return list.scrollHeight > list.clientHeight;
      });
    expect(listOverflows).toBe(true);
    expect((await inputRow.boundingBox())?.height).toBe(52);
    const palette = page.getByTestId("command-palette");
    await palette.getByRole("combobox").fill("关于与反馈");
    await expect(palette.getByRole("option").first()).toContainText("关于与反馈");
    await page.keyboard.press("Enter");
    const about = page.getByTestId("about-dialog");
    await expect(about).toBeVisible();
    // 关于：ui/Dialog sm，标题 omp-studio、版本（带 omp 版本）；页脚两个按钮右对齐，Tab 在框内循环。
    await expect(about.getByRole("heading", { level: 2 })).toHaveText("omp-studio");
    await expect(about.getByTestId("about-version")).toContainText(/\d+\.\d+/);
    await expect(about.locator(".ui-dialog-foot").getByRole("button")).toHaveText(["复制版本信息", "报告问题"]);
    const [dialogBox, reportBox] = await Promise.all([
      about.boundingBox(),
      about.getByTestId("about-report").boundingBox(),
    ]);
    expect((reportBox?.x ?? 0) + (reportBox?.width ?? 0)).toBeGreaterThan(
      (dialogBox?.x ?? 0) + (dialogBox?.width ?? 0) - 40,
    );
    await page.keyboard.press("Escape");
    await expect(about).toHaveCount(0);

    // 命令面板里每种别的语言一条，按语言名能搜到；选了就换。
    await page.keyboard.press("Control+k");
    await palette.getByRole("combobox").fill("语言");
    await expect(palette.getByRole("option").filter({ hasText: /^切换语言/ })).toHaveText([
      "切换语言 · English",
      "切换语言 · Русский",
    ]);
    await palette.getByRole("combobox").fill("Русский");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("app-root")).toHaveAttribute("data-locale", "ru");
    // 设置页的语言是下拉框：选回简体中文。
    await page.keyboard.press("Control+,");
    await page.getByTestId("setting-language").click();
    await page.getByRole("option", { name: "简体中文" }).click();
    await expect(page.getByTestId("app-root")).toHaveAttribute("data-locale", "zh-CN");
    await expect(page.getByTestId("setting-language")).toHaveText("简体中文");
    await page.keyboard.press("Escape");

    // 单按 Alt、Ctrl+Alt+A（QQ/微信截图等全局热键吞掉字母后，应用只看到 Alt 按下抬起）都不触发任何动作。
    await page.keyboard.press("Alt");
    await page.keyboard.down("Control");
    await page.keyboard.down("Alt");
    await page.keyboard.up("Alt");
    await page.keyboard.up("Control");
    await expect(page.getByTestId("about-dialog")).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

test("快捷键 Ctrl , 打开设置，Alt+←/→ 在视图之间后退/前进", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    await expect(page.getByTestId("topbar")).toBeVisible();
    await page.keyboard.press("Control+,");
    await expect(page.getByTestId("settings")).toBeVisible();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(page.getByTestId("empty-state")).toBeVisible();
    await page.keyboard.press("Alt+ArrowRight");
    await expect(page.getByTestId("settings")).toBeVisible();
  } finally {
    await launched.close();
  }
});

test("窄于 1000px 侧栏变抽屉：开关打开，Esc 收起", async () => {
  const launched = await launchApp();
  try {
    const { page, app } = launched;
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(900, 700));
    const root = page.getByTestId("app-root");
    await expect(root).toHaveAttribute("data-drawer", "true");
    await expect(root).toHaveAttribute("data-sidebar", "hidden");
    await page.keyboard.press("Control+b");
    await expect(root).toHaveAttribute("data-sidebar", "shown");
    await expect(page.getByTestId("drawer-scrim")).toBeVisible();
    // 遮罩盖住主区的一切（含输入框）：入场动画放完后（.empty 动画期间的 transform 会临时建层叠上下文，掩盖问题），
    // 输入框中心点上命中的是遮罩，不是输入框。
    const composer = page.getByTestId("composer-input");
    await expect(composer).toBeVisible();
    // e2e 的类型检查没有 DOM 类型：下面只用到 document / 元素的这几个成员。
    type PageAnimation = {
      finished: Promise<unknown>;
      playState: string;
      effect: { getTiming(): { iterations?: number; duration?: unknown } } | null;
    };
    type HitDocument = {
      getAnimations(): PageAnimation[];
      elementFromPoint(x: number, y: number): { closest(selector: string): unknown } | null;
    };
    type Rect = { x: number; y: number; width: number; height: number };
    await page.evaluate(() => {
      const doc: HitDocument = globalThis.document as unknown as HitDocument;
      // 等的途中元素换掉了，它的动画会被取消（finished 以 AbortError 拒绝）；暂停的、跟着滚动走的（时长 auto）永远等不完。都不用等。
      return Promise.allSettled(
        doc
          .getAnimations()
          .filter((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity)
          .filter((a) => typeof a.effect?.getTiming().duration === "number")
          .map((animation) => animation.finished),
      );
    });
    const composerUnderScrim = await composer.evaluate((el) => {
      const target: { getBoundingClientRect(): Rect } = el as unknown as { getBoundingClientRect(): Rect };
      const doc: HitDocument = globalThis.document as unknown as HitDocument;
      const r = target.getBoundingClientRect();
      const hit = doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return hit?.closest('[data-testid="drawer-scrim"]') != null;
    });
    expect(composerUnderScrim).toBe(true);
    await page.keyboard.press("Escape");
    await expect(root).toHaveAttribute("data-sidebar", "hidden");
  } finally {
    await launched.close();
  }
});

test("侧栏默认 240 宽；磁盘上存着旧默认 264 的按新默认处理，拖出来的宽度原样保留，越界的回到默认", async () => {
  const sidebarWidth = async (stored: number | null): Promise<number> => {
    const userDataDir = await mkdtemp(path.join(os.tmpdir(), "omp-studio-sbw-"));
    try {
      if (stored !== null) {
        await writeFile(
          path.join(userDataDir, "window-state.json"),
          JSON.stringify({ shell: { sidebarWidth: stored } }),
          "utf8",
        );
      }
      const launched = await launchApp({ STUDIO_USER_DATA: userDataDir });
      try {
        const { page, app } = launched;
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1200, 800));
        await expect(page.getByTestId("app-root")).toHaveAttribute("data-sidebar", "shown");
        const resizer = page.getByTestId("sidebar-resizer");
        await expect(resizer).toBeVisible();
        // 侧栏宽度是启动后从主进程异步读进来的：等列宽和 aria-valuenow 一致再比。
        const value = Number(await resizer.getAttribute("aria-valuenow"));
        await expect
          .poll(async () => page.evaluate(`document.querySelector(".sidebar-column").getBoundingClientRect().width`))
          .toBe(value);
        return value;
      } finally {
        await launched.close();
      }
    } finally {
      await rm(userDataDir, { recursive: true, force: true });
    }
  };
  expect(await sidebarWidth(null)).toBe(240);
  expect(await sidebarWidth(264)).toBe(240);
  expect(await sidebarWidth(300)).toBe(300);
  expect(await sidebarWidth(210)).toBe(210);
  expect(await sidebarWidth(100)).toBe(240);
});

test("全局滚动条：滚动时挂 data-scrolling、停后摘掉，出现和消失不改内容宽度；不画横向滚动条", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    await page.evaluate(`(() => {
      const box = document.createElement("div");
      box.setAttribute("data-testid", "probe-scroll");
      box.style.cssText = "position:fixed;right:40px;top:120px;width:260px;height:180px;overflow:auto;z-index:9999";
      box.innerHTML = Array.from({ length: 40 }, (_, i) => "<div>line " + i + "</div>").join("") +
        '<div style="white-space:pre">' + "x".repeat(300) + "</div>";
      document.body.appendChild(box);
    })()`);
    const probe = page.getByTestId("probe-scroll");
    interface Box {
      clientWidth: number;
      clientHeight: number;
      offsetHeight: number;
      scrollWidth: number;
      scrollTop: number;
    }
    const widthOf = () => probe.evaluate((el) => (el as unknown as Box).clientWidth);
    const widthBefore = await widthOf();
    await expect(probe).not.toHaveAttribute("data-scrolling", "");
    await probe.evaluate((el) => {
      (el as unknown as Box).scrollTop = 60;
    });
    await expect(probe).toHaveAttribute("data-scrolling", "");
    expect(await widthOf()).toBe(widthBefore);
    // 滚动条停 800ms 后淡出（属性摘掉）。
    await expect(probe).not.toHaveAttribute("data-scrolling", "", { timeout: 3000 });
    expect(await widthOf()).toBe(widthBefore);
    // 里面有 300 个字符不折行的长行：能横向滚（scrollWidth 更大），但没有横向滚动条（下沿没被占高）。
    const metrics = await probe.evaluate((el) => {
      const box = el as unknown as Box;
      return { overflowX: box.scrollWidth - box.clientWidth, barHeight: box.offsetHeight - box.clientHeight };
    });
    expect(metrics.overflowX).toBeGreaterThan(0);
    expect(metrics.barHeight).toBe(0);
  } finally {
    await launched.close();
  }
});

test("设置、侧栏折叠和窗口尺寸写入 userData，重启后恢复", async () => {
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), "omp-studio-shell-"));
  try {
    const first = await launchApp({ STUDIO_USER_DATA: userDataDir });
    await setLocaleTheme(first.page, "en", "dark");
    await first.page.keyboard.press("Control+b");
    await expect(first.page.getByTestId("app-root")).toHaveAttribute("data-sidebar", "hidden");
    await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1100, 700));
    // 用 LaunchedApp.close()：它连 launchApp 自己建的临时目录一起删（app.close() 只关进程，目录会漏）。
    await first.close();

    const settings = JSON.parse(await readFile(path.join(userDataDir, "settings.json"), "utf8")) as {
      locale: string;
      theme: string;
    };
    expect(settings).toMatchObject({ locale: "en", theme: "dark" });

    const second = await launchApp({ STUDIO_USER_DATA: userDataDir });
    try {
      await expect(second.page.getByTestId("app-root")).toHaveAttribute("data-locale", "en");
      await expect(second.page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(second.page.getByTestId("app-root")).toHaveAttribute("data-sidebar", "hidden");
      const width = await second.app.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getNormalBounds().width,
      );
      expect(width).toBe(1100);
    } finally {
      await second.close();
    }
  } finally {
    await rm(userDataDir, { recursive: true, force: true });
  }
});

test("字号：设置里选一档（pt）立即整体缩放（含三键区高度），重启保持，快捷键/滚轮/重载都改不动", async () => {
  const zoomFactor = (launched: LaunchedApp) =>
    launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.getZoomFactor());
  // 页面里量：缩放后 devicePixelRatio 按比例变大，三键区（titlebar-area）仍恰好是 40 CSS px 高（主进程把三键区高度一起放大）。
  const measure = (launched: LaunchedApp) =>
    launched.page.evaluate(() => {
      const browser = globalThis as unknown as {
        devicePixelRatio: number;
        navigator: { windowControlsOverlay?: { getTitlebarAreaRect(): { height: number } } };
      };
      return {
        dpr: browser.devicePixelRatio,
        titlebarArea: browser.navigator.windowControlsOverlay?.getTitlebarAreaRect().height ?? 0,
      };
    });
  const first = await launchApp();
  let second: LaunchedApp | undefined;
  try {
    await expect(first.page.getByTestId("topbar")).toBeVisible();
    const base = await measure(first);
    expect(await zoomFactor(first)).toBe(1);
    expect(base.titlebarArea).toBe(40);

    await first.page.keyboard.press("Control+,");
    await expect(first.page.getByTestId("settings")).toBeVisible();
    await first.page.getByTestId("settings-nav-general").click();
    const select = first.page.getByTestId("setting-font-size");
    await expect(select).toContainText("15pt");
    await select.click();
    await first.page.getByRole("option", { name: "18pt", exact: true }).click();
    // 18pt / 15pt = 1.2 倍。
    await expect.poll(() => zoomFactor(first)).toBe(1.2);
    await expect(select).toContainText("18pt");
    // 三键区高度是主进程在缩放之后另外设的（setTitleBarOverlay），页面稍后才收到新的矩形：等它到 40，不是只量一次。
    await expect.poll(async () => (await measure(first)).titlebarArea).toBe(40);
    const scaled = await measure(first);
    expect(scaled.dpr / base.dpr).toBeCloseTo(1.2, 2);

    // Ctrl +/-、Ctrl+滚轮、重载都不改变档位。
    await first.page.keyboard.press("Control+=");
    await first.page.keyboard.press("Control+-");
    await first.page.keyboard.down("Control");
    await first.page.mouse.wheel(0, -300);
    await first.page.keyboard.up("Control");
    await first.page.reload();
    await expect(first.page.getByTestId("app-root")).toBeAttached();
    await expect.poll(() => zoomFactor(first)).toBe(1.2);
    await first.app.close();

    const stored = JSON.parse(await readFile(path.join(first.userDataDir, "settings.json"), "utf8")) as {
      fontSize: number;
    };
    expect(stored.fontSize).toBe(18);

    // 重启（同一个 userData）：还是 18pt，三键区高度也跟着。
    const next = await launchApp({ STUDIO_USER_DATA: first.userDataDir });
    second = next;
    await expect.poll(() => zoomFactor(next)).toBe(1.2);
    await expect.poll(async () => (await measure(next)).titlebarArea).toBe(40);
    expect((await measure(next)).dpr / base.dpr).toBeCloseTo(1.2, 2);
  } finally {
    await second?.close().catch(() => {});
    await first.close();
  }
});

test("字号最大档（22pt）在 900 宽窗口下：主界面和设置页都不越界（中英文）", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    await page.evaluate(() => globalThis.studio.setFontSize(22));
    await expect
      .poll(() =>
        launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.getZoomFactor()),
      )
      .toBeCloseTo(22 / 15, 3);
    await page.setViewportSize({ width: 900, height: 700 });
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await expectNoOverflow(page.getByTestId("app-root"));
    }
    await page.keyboard.press("Control+,");
    const settings = page.getByTestId("settings");
    await expect(settings).toBeVisible();
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      // 22pt 下窗口只剩约 614 CSS px：设置导航可能是侧栏按钮，也可能收成下拉；两种都逐节走一遍。
      const nav = page.getByTestId("settings-nav");
      if (await nav.isVisible()) {
        const items = nav.locator('button[data-testid^="settings-nav-"]');
        const count = await items.count();
        expect(count).toBeGreaterThan(3);
        for (let index = 0; index < count; index++) {
          await items.nth(index).click();
          await expectNoOverflow(settings);
          await expectInfoTipsOnLabelLine(settings);
        }
      } else {
        const select = page.getByTestId("settings-nav-select");
        const options = page.getByTestId("settings-nav-select-list").getByRole("option");
        await select.click();
        const count = await options.count();
        expect(count).toBeGreaterThan(3);
        for (let index = 0; index < count; index++) {
          if (index > 0) await select.click();
          await options.nth(index).click();
          await expectNoOverflow(settings);
          await expectInfoTipsOnLabelLine(settings);
        }
      }
    }
  } finally {
    await launched.close();
  }
});

test("安全：CSP 生效且无违规，权限请求被拒，缩放快捷键无效", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    const violations: string[] = [];
    page.on("console", (message) => {
      if (message.text().includes("Content Security Policy")) violations.push(message.text());
    });
    await page.reload();
    await expect(page.getByTestId("app-root")).toBeAttached();

    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("unsafe-eval");
    expect(await page.evaluate(() => Notification.requestPermission())).toBe("denied");

    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+-");
    expect(
      await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.getZoomLevel()),
    ).toBe(0);
    expect(violations).toEqual([]);
  } finally {
    await launched.close();
  }
});

test("没有项目时主区是标题、用量和草稿输入框；F6 把焦点送进侧栏", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    const empty = page.getByTestId("empty-state");
    await expect(empty).toBeVisible();
    await expect(empty).toHaveAttribute("data-kind", "no-project");
    await expect(empty.getByTestId("empty-mark")).toBeVisible();
    // 输入框上面没有任何按钮；项目标签在输入框下方的状态行里，写默认文件夹的路径。
    await expect(empty.locator(".empty-main").getByRole("button")).toHaveCount(0);
    await expect(
      page.getByTestId("draft-composer").getByTestId("composer-status").getByTestId("empty-project"),
    ).toHaveText(/[\\/]chats$/);
    await expect(page.getByTestId("empty-draft").locator("[data-composer-input]")).toBeVisible();

    await page.keyboard.press("F6");
    await expect(page.locator("nav.sb :focus")).toHaveCount(1);
  } finally {
    await launched.close();
  }
});

/** 把系统"选择文件夹"对话框换成直接返回 dir，再点侧栏的"打开文件夹"，得到一个有项目的空状态。 */
async function addProjectViaStubbedDialog(launched: LaunchedApp, dir: string): Promise<void> {
  await launched.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [folder] });
  }, dir);
  await launched.page.getByTestId("sidebar-open-folder").click();
  await expect(launched.page.getByTestId("empty-state")).toHaveAttribute("data-kind", "project");
}

test("有项目的空状态：输入框贴主区底部、没有历史会话列表；拖入事件切换草稿项目", async () => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "omp studio 项目 "));
  // 假会话的 cwd 就是这个项目目录：空状态里不能再出现它们（历史只在侧栏）。
  const agentDir = await mkdtemp(path.join(os.tmpdir(), "omp-studio-agent-"));
  await seedFakeSessions(agentDir, projectDir);
  const launched = await launchApp({ PI_CODING_AGENT_DIR: agentDir });
  try {
    const { page } = launched;
    await expect(page.getByTestId("empty-state")).toHaveAttribute("data-kind", "no-project");
    await addProjectViaStubbedDialog(launched, projectDir);

    await expect(page.getByTestId("empty-draft").locator("[data-composer-input]")).toBeVisible();
    await expect(page.getByTestId("empty-project")).toContainText("omp studio 项目");
    await expect(page.getByTestId("empty-session")).toHaveCount(0);
    await expect(page.getByTestId("empty-state")).not.toContainText("Fix the flaky login test on CI");
    // 输入框贴在主区底部（和对话时同一位置），不是居中。
    const panel = await page.getByTestId("main-panel").boundingBox();
    const composer = await page.getByTestId("draft-composer").boundingBox();
    expect(panel && composer && panel.y + panel.height - (composer.y + composer.height)).toBeLessThanOrEqual(24);
    expect(composer && panel && composer.y).toBeGreaterThan((panel?.y ?? 0) + (panel?.height ?? 0) / 2);

    // 草稿期间 Ctrl N 不创建任务，回到默认文件夹（不沿用刚才选的项目）。
    await page.keyboard.press("Control+n");
    await expect(page.getByTestId("empty-state")).toHaveAttribute("data-kind", "no-project");
    expect(await page.evaluate(() => globalThis.studio.listTasks())).toEqual([]);

    // Ctrl F 聚焦侧栏搜索框并全选；悬停提示出现在行上（默认隐藏）。
    const search = page.getByTestId("sidebar-search");
    await page.getByTestId("empty-draft").locator("[data-composer-input]").focus();
    await search.fill("abc");
    await page.keyboard.press("Control+n");
    await page.keyboard.press("Control+f");
    await expect(search).toBeFocused();
    expect(await search.evaluate((el) => (el as unknown as { selectionEnd: number }).selectionEnd)).toBe(3);
    await search.fill("");
    // Ctrl Shift O = 点“打开文件夹”：对话框被桩成 projectDir，草稿切到它；之后 Ctrl N 回到默认文件夹。
    await page.keyboard.press("Control+Shift+O");
    await expect(page.getByTestId("empty-state")).toHaveAttribute("data-kind", "project");
    await expect(page.getByTestId("empty-project")).toHaveAttribute("title", projectDir);
    await page.keyboard.press("Control+n");
    await expect(page.getByTestId("empty-state")).toHaveAttribute("data-kind", "no-project");
    // 三行的快捷键提示默认隐藏，悬停才出现。先把鼠标移开：前面添加项目时点过“打开文件夹”这一行，鼠标还停在上面。
    const hint = page.getByTestId("sidebar-open-folder").locator(".sb-new-hint");
    await expect(hint).toHaveText("Ctrl Shift O");
    await page.getByTestId("main-panel").hover();
    await expect(hint).toHaveCSS("opacity", "0");
    await page.getByTestId("sidebar-open-folder").hover();
    await expect(hint).toHaveCSS("opacity", "1");

    // 工具行的项目标签只显示、不能点（不是按钮），写默认文件夹的路径，悬停提示同一个完整路径。
    const label = page.getByTestId("empty-project");
    await expect(label).toHaveText(/[\\/]chats$/);
    expect(await label.evaluate((el) => (el as unknown as { tagName: string }).tagName)).toBe("SPAN");
    await expect(label).toHaveAttribute("title", /[\\/]chats$/);
    // 换项目走侧栏项目分组旁的 ＋。
    await page.getByTestId("sidebar-project-new").first().click();
    await expect(page.getByTestId("empty-state")).toHaveAttribute("data-kind", "project");
    await expect(label).toContainText("omp studio 项目");
    await expect(label).toHaveAttribute("title", projectDir);

    await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(820, 640));
    await expect(page.getByTestId("app-root")).toHaveAttribute("data-drawer", "true");
  } finally {
    await launched.close();
    await rm(projectDir, { recursive: true, force: true });
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("拖入文件夹覆盖层：只有拖的是文件夹时出现，离开后消失", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    await expect(page.getByTestId("topbar")).toBeVisible();
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([""], "folder", { type: "" }));
      globalThis.dispatchEvent(new DragEvent("dragenter", { dataTransfer: transfer, bubbles: true }));
    });
    await expect(page.getByTestId("drop-overlay")).toBeVisible();
    await page.evaluate(() => globalThis.dispatchEvent(new DragEvent("dragleave", { bubbles: true })));
    await expect(page.getByTestId("drop-overlay")).toHaveCount(0);

    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([""], "a.png", { type: "image/png" }));
      globalThis.dispatchEvent(new DragEvent("dragenter", { dataTransfer: transfer, bubbles: true }));
    });
    await expect(page.getByTestId("drop-overlay")).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

test("页面来自 app://studio；路径穿越和越界地址拿不到文件", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    await expect(page.getByTestId("app-root")).toBeAttached();
    expect(page.url()).toBe("app://studio/index.html");
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    expect(csp).not.toContain("file:");

    const status = (url: string) =>
      page.evaluate(
        async (target) =>
          fetch(target).then(
            (response) => response.status,
            () => 0,
          ),
        url,
      );
    expect(await status("app://studio/index.html")).toBe(200);
    // 越界读取不会返回内容（路径解析见 test/app-protocol.test.ts）。
    expect(await status("app://studio/%2e%2e/%2e%2e/package.json")).not.toBe(200);
    expect(await status("app://studio/..%5C..%5Cpackage.json")).not.toBe(200);
    // 其他主机被 CSP 的 connect-src self 直接拒绝（fetch 失败，状态 0）。
    expect(await status("app://other/index.html")).toBe(0);
  } finally {
    await launched.close();
  }
});

test("动效补充：命令面板只淡入（遮罩 pl-fade、面板无动画无位移）；按钮鼠标按下缩到 0.97、键盘触发不缩；骨架灰条扫光且减少动效下暂停；滚动列表渐隐类生效", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    // 等应用画完（setLocaleTheme 先等 app-root）再按 Ctrl+K，否则按键落在还没挂上快捷键的页面上。
    await setLocaleTheme(page, "zh-CN", "light");
    const style = (selector: string, prop: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

    // 命令面板：遮罩淡入 --dur-fast（140ms），面板自己没有动画、没有位移 / 缩放。
    await page.keyboard.press("Control+k");
    const palette = page.getByTestId("command-palette");
    await expect(palette).toBeVisible();
    expect(await style('[data-testid="command-palette"]', "animation-name")).toBe("pl-fade");
    expect(await style('[data-testid="command-palette"]', "animation-duration")).toBe("0.14s");
    expect(await style(".pl-panel", "animation-name")).toBe("none");
    expect(await style(".pl-panel", "transform")).toBe("none");
    // 结果列表挂了渐隐类，mask 由 scroll(self) 时间线驱动。
    expect(await style(".pl-list", "animation-timeline")).toContain("scroll(self)");
    expect(await style(".pl-list", "mask-image")).toContain("linear-gradient");
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // 按钮按下：鼠标按住缩到 0.97，移开松手（不触发点击）后复原。
    const button = page.getByTestId("topbar-sidebar");
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2);
    await page.mouse.down();
    await expect
      .poll(() => button.evaluate((el) => getComputedStyle(el).transform))
      .toBe("matrix(0.97, 0, 0, 0.97, 0, 0)");
    await page.mouse.move(400, 400);
    await page.mouse.up();
    await expect.poll(() => button.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
    // 键盘触发（带 :focus-visible）不缩。
    await page.keyboard.press("Tab");
    await button.focus();
    await page.keyboard.down("Space");
    expect(await button.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
    await page.keyboard.up("Space");

    // 骨架：灰条扫光在跑、扫有限遍（读失败时骨架一直留着，不能一直占合成器）；减少动效下暂停（停在 0% 帧）。
    const sweep = () =>
      page.evaluate(() => {
        document.getElementById("e2e-skeleton")?.remove();
        const host = document.createElement("div");
        host.id = "e2e-skeleton";
        host.innerHTML = '<div class="ui-skeleton-row"><span class="ui-skeleton" data-shape="icon"></span></div>';
        document.body.append(host);
        const animation = host.getAnimations({ subtree: true }).find((a) => a.animationName === "ui-skeleton-sweep");
        const state = animation?.playState ?? null;
        const iterations = animation?.effect?.getComputedTiming().iterations;
        host.remove();
        return { state, finite: Number.isFinite(iterations) };
      });
    expect(await sweep()).toEqual({ state: "running", finite: true });
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect((await sweep()).state).toBe("paused");
    // 减少动效下命令面板也没有位移动画。
    await page.keyboard.press("Control+k");
    expect(await style(".pl-panel", "animation-name")).toBe("none");
    await page.keyboard.press("Escape");
  } finally {
    await launched.close();
  }
});

test("侧栏悬停预览：收起后鼠标停在最左边才盖在主区上滑出（路过不算），主区宽度不变、里面能操作；离开后收回", async () => {
  const launched = await launchApp();
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 1400, height: 800 });
    const root = page.getByTestId("app-root");
    const column = page.getByTestId("sidebar-column");
    const main = page.getByTestId("main-panel");
    await expect(root).toHaveAttribute("data-sidebar", "shown");
    await page.getByTestId("topbar-sidebar").click();
    await expect(root).toHaveAttribute("data-sidebar", "hidden");
    // 收起动画放完、主区宽度稳定
    await expect.poll(async () => (await main.boundingBox())!.x).toBe(8);
    const mainBox = (await main.boundingBox())!;
    // 记下预览打开过几次：路过的那次不该算
    await page.evaluate(`(() => {
      window.__peekOpens = 0;
      new MutationObserver(() => {
        if (document.getElementById("app").dataset.peek === "open") window.__peekOpens += 1;
      }).observe(document.getElementById("app"), { attributes: true, attributeFilter: ["data-peek"] });
    })()`);
    // 路过：进热区马上离开
    await page.mouse.move(700, 400);
    await page.mouse.move(3, 400);
    await page.mouse.move(700, 400);
    // 停住：200ms 后滑出，盖在主区上（左边贴窗口），主区不动
    await page.mouse.move(3, 400);
    await expect(root).toHaveAttribute("data-peek", "open");
    await expect.poll(async () => (await column.boundingBox())!.x).toBeCloseTo(0, 0);
    expect(await main.boundingBox()).toEqual(mainBox);
    const search = page.getByTestId("sidebar-search");
    await search.click();
    await expect(search).toBeFocused();
    // 离开侧栏：收回，主区仍不动
    await page.mouse.move(900, 400);
    await expect(root).not.toHaveAttribute("data-peek", /.*/);
    expect(await main.boundingBox()).toEqual(mainBox);
    expect(await page.evaluate("window.__peekOpens")).toBe(1);
  } finally {
    await launched.close();
  }
});
