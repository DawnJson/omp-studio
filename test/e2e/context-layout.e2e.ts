import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchApp, openTaskRow, setLocaleTheme, testOmp } from "./launch.ts";

test("Context popover keeps long labels and session totals out of numeric columns", async () => {
  const project = await mkdtemp(path.join(os.tmpdir(), "studio-context-"));
  const launched = await launchApp({ STUDIO_TEST_OMP: testOmp("context-report") });
  try {
    const { app, page } = launched;
    const tool = "mcp__clangd_windows_list_file_symbols";
    await app.evaluate(
      ({ dialog, ipcMain }, { dir, label }) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
        ipcMain.removeHandler("studio:getSessionModelUsage");
        ipcMain.handle("studio:getSessionModelUsage", () => ({
          models: [
            {
              provider: "demo",
              modelId: "sample",
              input: 420000,
              output: 30000,
              cacheRead: 12500000,
              cacheWrite: 0,
              total: 12950000,
              cost: 8.25,
              requests: 20,
            },
          ],
          compactions: 1,
          whole: { total: 123400000, cost: 120.5 },
        }));
        ipcMain.removeHandler("studio:readTspContext");
        ipcMain.handle("studio:readTspContext", () => ({
          used: 8900,
          window: 200000,
          rows: [
            { key: "customTools", label: "Custom tools", tokens: 3200 },
            { key: label, label, tokens: 5100 },
            { key: "references", label: "mcp__clangd_windows_find_references", tokens: 320 },
            { key: "definition", label: "mcp__clangd_windows_get_definition", tokens: 280 },
            { key: "free", label: "Free", tokens: 191100 },
          ],
        }));
      },
      { dir: project, label: tool },
    );
    await page.setViewportSize({ width: 1280, height: 752 });
    await page.getByTestId("sidebar-open-folder").click();
    await expect(page.getByTestId("empty-state")).toHaveAttribute("data-kind", "project");
    await page.evaluate(async () => {
      const [p] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: p!.id });
    });
    await openTaskRow(page);
    await page.setViewportSize({ width: 900, height: 752 });
    for (const locale of ["ru", "en", "zh-CN"] as const) {
      await setLocaleTheme(page, locale, "light");
      await page.getByTestId("composer-stack").getByTestId("context-meter").click();
      await expect(page.getByTestId("model-usage-whole")).toBeVisible();
      await expect(page.getByTestId("context-row").filter({ hasText: tool })).toHaveCount(1);
      await expect(page.getByTestId("context-row")).toHaveCount(5);
      // 量文字的实际边界，单元格本身没越界时文字也可能溢出。
      await expect
        .poll(() =>
          page.evaluate(`(() => {
      const pop = document.querySelector(".ctx-pop");
      const right = el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect().right;
      };
      const overlaps = [...pop.querySelectorAll(".ctx-row dt")].map(
        label => right(label) - label.nextElementSibling.getBoundingClientRect().left
      );
      const aside = pop.querySelector(".ctx-pop-aside");
      return Math.max(...overlaps, right(aside.querySelector(".ctx-note")) - aside.getBoundingClientRect().right,
        ...[...pop.querySelectorAll(".mb-grid > div")].map(row => row.scrollWidth - row.clientWidth));
    })()`),
        )
        .toBeLessThanOrEqual(1);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("context-breakdown")).toHaveCount(0);
    }
  } finally {
    await launched.close();
    await rm(project, { recursive: true, force: true });
  }
});
