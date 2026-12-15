// 设置页的排版底线：每一节在中英俄、窗口最小宽 / 宽、默认字号 / 最大字号下，没有东西越界，也没有东西互相压住。
// #39：俄语下关于页 omp-studio 那格的"检查更新"越过格子盖住了 omp 那格；之前只查"越没越出容器"，格子之间的重叠查不出来，
// 也只在中英文、一种状态下查过。新的格子、长一点的翻译只要压住别的东西，这里就红。
import { expect, test } from "@playwright/test";
import { expectNoOverflow, expectNoOverlap, launchApp, setLocaleTheme } from "./launch.ts";

const PAGES = [
  "general",
  "models",
  "providers",
  "extensions",
  "tools",
  "context",
  "agents",
  "advanced",
  "about",
] as const;

test("设置每一节：中英俄 × 800 / 1280 宽 × 15pt / 22pt，不越界、不重叠", async () => {
  test.setTimeout(600_000);
  const launched = await launchApp();
  try {
    const { app, page } = launched;
    await page.waitForSelector("[data-testid=app-root]");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("Control+Comma");
    await expect(page.getByTestId("settings")).toBeVisible();
    // 整页内容（含滚出视口的部分）：.settings-content 在滚动容器里面，滚动容器不算进裁剪。
    const content = page.locator(".settings-content");

    for (const fontSize of [15, 22]) {
      await app.evaluate(({ BrowserWindow }, factor) => {
        BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(factor);
      }, fontSize / 15);
      for (const width of [800, 1280]) {
        await page.setViewportSize({ width, height: 752 });
        for (const locale of ["ru", "en", "zh-CN"] as const) {
          await setLocaleTheme(page, locale, "light");
          for (const section of PAGES) {
            // 窄窗里节导航收成内容顶上的下拉（settings-nav-compact），宽窗是侧栏按钮。
            const button = page.getByTestId(`settings-nav-${section}`);
            if (await button.isVisible()) await button.click();
            else {
              await page.getByTestId("settings-nav-select").click();
              await page.getByRole("option").nth(PAGES.indexOf(section)).click();
            }
            // 换节的淡入（.settings-section 自己的动画）结束再量。
            await page.waitForFunction(() => {
              const g = globalThis as unknown as {
                document: { querySelector(s: string): { getAnimations(): { playState: string }[] } | null };
              };
              const el = g.document.querySelector(".settings-section");
              return el !== null && el.getAnimations().every((animation) => animation.playState !== "running");
            });
            const where = `${section} · ${locale} · ${width}px · ${fontSize}pt`;
            await test.step(where, async () => {
              await expectNoOverflow(content);
              await expectNoOverlap(content);
            });
          }
        }
      }
    }
  } finally {
    await launched.close();
  }
});
