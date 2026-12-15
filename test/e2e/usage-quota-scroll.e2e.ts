import { expect, test } from "@playwright/test";
import { launchApp, setLocaleTheme, testOmp } from "./launch.ts";

test("Usage: keep quota values and bars clear of the overlay scrollbar", async () => {
  const launched = await launchApp({ STUDIO_TEST_OMP: testOmp("context-report") });
  try {
    const { app, page } = launched;
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("studio:getUsageQuota");
      ipcMain.handle("studio:getUsageQuota", () => ({
        generatedAt: Date.now(),
        unavailable: [],
        accounts: Array.from({ length: 10 }, (_, n) => ({
          provider: "demo-" + n,
          account: null,
          planType: null,
          planEndsAt: null,
          autoRenew: null,
          daybreak: false,
          identityHash: null,
          resetCredits: null,
          fetchedAt: Date.now(),
          notes: [],
          limits: [0, 1, 0.99, 0.01].map((usedFraction, index) => ({
            id: String(index),
            label: "Quota " + index,
            windowLabel: null,
            usedFraction,
            resetsAt: null,
            status: usedFraction === 1 ? "exhausted" : "ok",
          })),
        })),
      }));
      ipcMain.removeHandler("studio:getUsageHeatmap");
      ipcMain.handle("studio:getUsageHeatmap", () => ({
        from: "2026-01-01",
        to: "2026-01-01",
        hasDatabase: false,
        days: [],
        modelDays: [],
      }));
    });
    await setLocaleTheme(page, "ru", "light");
    await page.setViewportSize({ width: 900, height: 752 });
    await page.getByTestId("usage-cost").first().click();
    const dialog = page.getByTestId("usage-dialog");
    const scroll = dialog.getByTestId("quota-scroll");
    await expect(scroll.getByTestId("usage-limit")).toHaveCount(40);
    await scroll.hover();
    const track = dialog.locator(".qm-quota-host .osb");
    await expect(track).toBeVisible();
    const summary = dialog.getByTestId("usage-summary");
    const summaryTop = (await summary.boundingBox())?.y;
    const clearance = () =>
      page.evaluate(`(() => {
      const host = document.querySelector(".qm-quota-host");
      const edge = host.querySelector(".osb").getBoundingClientRect().left;
      const cells = [...host.querySelectorAll(".uq-limit-left, .uq-bar")];
      return edge - Math.max(...cells.map(cell => cell.getBoundingClientRect().right));
    })()`);
    expect(await clearance()).toBeGreaterThan(0);
    await scroll.press("End");
    await expect(scroll.getByTestId("usage-limit").last()).toBeInViewport({ ratio: 0.99 });
    expect(await clearance()).toBeGreaterThan(0);
    expect((await summary.boundingBox())?.y).toBe(summaryTop);
  } finally {
    await launched.close();
  }
});
