// 输入框的"会话开关"菜单（spec 4.14）：fake-tsp-omp 回放 fixtures/tsp/status-toggles.jsonl（omp 18.12.5 的状态 toast 切换段）。
// 假 omp 只有收到和录制一样的 send 才继续，所以菜单点到哪一步、发出的命令文本对不对，靠"界面走得下去"和 --log 断言。
// 配置默认值（skillful 开、其余关、browser.headless 关 = 可见）由替换 getOmpConfig 给出，不依赖真实 omp。
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launchApp, openTaskRow, type LaunchedApp } from "./launch.ts";

const root = path.resolve(import.meta.dirname, "..", "..");
const fakeOmp = path.join(root, "test", "fake-omp", "fake-tsp-omp.ts");

interface Started {
  launched: LaunchedApp;
  sent(): Promise<string[]>;
  cleanup(): Promise<void>;
}

async function start(): Promise<Started> {
  const work = await mkdtemp(path.join(os.tmpdir(), "omp toggles e2e-"));
  const project = path.join(work, "项目 目录");
  await mkdir(project);
  const log = path.join(work, "omp-received.jsonl");
  const launched = await launchApp({
    STUDIO_TEST_OMP: JSON.stringify({
      command: process.execPath,
      args: [fakeOmp, "status-toggles", "--speed=20", `--log=${log}`],
    }),
  });
  await launched.app.evaluate(({ dialog, ipcMain }, dir) => {
    // 模型列表和角色表：smol 指 V4 Lite，Prewalk 一行才能写出"换成谁"、能点启用。
    const model = (modelId: string, name: string) => ({
      key: { provider: "deepseek", modelId },
      name,
      contextWindow: 128_000,
      reasoning: true,
      acceptsImages: false,
      maxTokens: null,
      thinkingEfforts: null,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    ipcMain.removeHandler("studio:listTaskModels");
    ipcMain.handle("studio:listTaskModels", () => [
      model("deepseek-v4-flash", "DeepSeek V4 Flash"),
      model("deepseek-v4-lite", "DeepSeek V4 Lite"),
    ]);
    ipcMain.removeHandler("studio:getModelRoles");
    ipcMain.handle("studio:getModelRoles", () => ({
      default: "deepseek/deepseek-v4-flash",
      smol: "deepseek/deepseek-v4-lite",
    }));
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    const item = (key: string, value: unknown) => ({
      key,
      tab: "tools",
      type: typeof value === "boolean" ? "boolean" : "record",
      description: "",
      options: null,
      value,
      hasValue: true,
      redacted: false,
      defaultValue: value,
      hasDefault: true,
    });
    // 配置快照可以改（setConfigValue）：模拟 omp 把 /extended-context、/browser 写进 config.yml。
    const config: Record<string, unknown> = {
      skillful: true,
      extendedContext: false,
      "computer.enabled": false,
      "advisor.enabled": false,
      "browser.headless": false,
      "prewalk.enabled": false,
      modelPresets: {},
    };
    (globalThis as unknown as { toggleConfig: Record<string, unknown> }).toggleConfig = config;
    ipcMain.removeHandler("studio:getOmpConfig");
    ipcMain.handle("studio:getOmpConfig", () => ({
      ompVersion: "18.12.5",
      tabs: ["tools"],
      items: Object.entries(config).map(([key, value]) => item(key, value)),
    }));
  }, project);
  // 换掉的 IPC 只对之后的调用有效：launchApp 等到 app-root 挂上才返回，这时渲染进程已经读过一次真实配置（ApprovalChip 挂载时读），
  // 重新载入页面才会读到上面的快照。
  await launched.page.reload();
  await expect(launched.page.getByTestId("app-root")).toBeAttached();
  await launched.page.getByTestId("sidebar-open-folder").click();
  await expect(launched.page.getByTestId("empty-state")).toHaveAttribute("data-kind", "project");
  return {
    launched,
    async sent() {
      const text = await readFile(log, "utf8").catch(() => "");
      return text
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as { kind: string; body?: { ev?: string; text?: string } })
        .filter((record) => record.kind === "tsp" && record.body?.ev === "send")
        .map((record) => record.body?.text ?? "");
    },
    async cleanup() {
      await launched.close();
      await rm(work, { recursive: true, force: true });
    },
  };
}

/** 改主进程里假配置快照的一项（下次 getOmpConfig 返回新值）。 */
async function setConfigValue(launched: LaunchedApp, key: string, value: unknown): Promise<void> {
  await launched.app.evaluate(
    (_electron, [k, v]) => {
      (globalThis as unknown as { toggleConfig: Record<string, unknown> }).toggleConfig[k as string] = v;
    },
    [key, value] as const,
  );
}

async function openMenu(page: Page): Promise<void> {
  await page.getByTestId("toggles-button").click();
  await expect(page.getByTestId("toggle-skillful")).toBeVisible();
}

test("会话开关：默认值补位；切换发 /命令，omp 的 toast 回来后标本会话、亮小圆点；写进配置的两项重读配置不标；/computer 开启先确认", async () => {
  test.setTimeout(120_000);
  const { launched, sent, cleanup } = await start();
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    await expect(page.getByTestId("toggles-button")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("toggles-button")).not.toHaveAttribute("data-differs", /.*/);
    await openMenu(page);

    // 没动过：显示配置默认值，没有"本会话"、没有圆点。
    await expect(page.getByTestId("toggle-skillful-switch")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("toggle-extendedContext-switch")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("toggle-skillful-session")).toHaveCount(0);
    await expect(page.getByTestId("toggle-skillful-dot")).toHaveCount(0);
    await expect(page.getByTestId("toggle-browser-mode").getByRole("radio", { name: /可见|Visible/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // Skill 清单关掉：和默认（开）不同 → 圆点 + 本会话。
    await page.getByTestId("toggle-skillful-switch").click();
    await expect(page.getByTestId("toggle-skillful-switch")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("toggle-skillful-dot")).toBeVisible();
    await expect(page.getByTestId("toggle-skillful-session")).toBeVisible();
    await expect(page.getByTestId("toggles-button")).toHaveAttribute("data-differs", "true");

    // 扩展上下文开：omp 把它写进 config.yml（实测 omp 18.12.6），菜单重读配置 → 和默认相同，没有圆点、不标本会话。
    await setConfigValue(launched, "extendedContext", true);
    await page.getByTestId("toggle-extendedContext-switch").click();
    await expect(page.getByTestId("toggle-extendedContext-switch")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("toggle-extendedContext-dot")).toHaveCount(0);
    await expect(page.getByTestId("toggle-extendedContext-session")).toHaveCount(0);

    // 电脑操作：开启先确认；取消不发命令。
    await page.getByTestId("toggle-computer-switch").click();
    await expect(page.getByTestId("toggles-computer-confirm")).toBeVisible();
    await page.getByTestId("toggles-computer-confirm").getByRole("button").first().click();
    await expect(page.getByTestId("toggle-computer-switch")).toHaveAttribute("aria-checked", "false");
    expect(await sent()).toEqual(["/skillful off", "/extended-context on"]);
    // 再点、确认：发 /computer on。
    await page.getByTestId("toggle-computer-switch").click();
    await page.getByTestId("toggles-computer-confirm-yes").click();
    await expect(page.getByTestId("toggle-computer-switch")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("toggle-computer-dot")).toBeVisible();

    // 顾问。
    await page.getByTestId("toggle-advisor-switch").click();
    await expect(page.getByTestId("toggle-advisor-switch")).toHaveAttribute("aria-checked", "true");

    // 浏览器窗口：默认可见，点"后台"发 /browser headless；omp 同样写进配置，重读后没有圆点。
    await setConfigValue(launched, "browser.headless", true);
    await page
      .getByTestId("toggle-browser-mode")
      .getByRole("radio", { name: /后台|Background/ })
      .click();
    await expect(
      page.getByTestId("toggle-browser-mode").getByRole("radio", { name: /后台|Background/ }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("toggle-browser-dot")).toHaveCount(0);
    expect(await sent()).toEqual([
      "/skillful off",
      "/extended-context on",
      "/computer on",
      "/advisor on",
      "/browser headless",
    ]);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("toggle-skillful")).toHaveCount(0);

    // prewalk 在模型选择器里：写明从当前模型换到 smol 角色的哪个模型；单发动作，omp 的回话原样显示在下面。
    await page.getByTestId("model-chip").click();
    await expect(page.getByTestId("prewalk-plan")).toContainText("DeepSeek V4 Lite");
    await page.getByTestId("prewalk-arm").click();
    await expect(page.getByTestId("prewalk-reply")).toContainText("Prewalk: target");
    expect(await sent()).toEqual([
      "/skillful off",
      "/extended-context on",
      "/computer on",
      "/advisor on",
      "/browser headless",
      "/prewalk",
    ]);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("model-picker")).toHaveCount(0);

    // 顾问一行的图标按钮：关掉菜单，打开模型选择器的角色范围、只列 advisor 角色（#38：开了顾问找不到在哪选模型）。
    await page.getByTestId("toggles-button").click();
    await page.getByTestId("toggle-advisor-model").click();
    await expect(page.getByTestId("toggle-skillful")).toHaveCount(0);
    await expect(page.getByTestId("model-picker")).toBeVisible();
    await expect(page.getByTestId("model-role-option")).toHaveCount(1);
    await expect(page.getByTestId("model-role-option")).toContainText(/顾问|Advisor|advisor/);
  } finally {
    await cleanup();
  }
});

test("斜杠命令：/skillful 不带参数打开菜单，/computer on 先确认；带参数的和不带参数的 /prewalk 直接发给 omp，回话弹 toast", async () => {
  test.setTimeout(120_000);
  const { launched, sent, cleanup } = await start();
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    await expect(page.getByTestId("toggles-button")).toBeVisible({ timeout: 30_000 });
    const input = page.getByTestId("composer-input");
    const toasts = page.getByTestId("toasts");
    await input.fill("/skillful");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("toggle-skillful")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("toggle-skillful")).toHaveCount(0);
    await input.fill("/computer on");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("toggles-computer-confirm")).toBeVisible();
    await page
      .getByTestId("toggles-computer-confirm")
      .getByRole("button", { name: /取消|Cancel/ })
      .click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("toggles-computer-confirm")).toHaveCount(0);
    expect(await sent()).toEqual([]);

    // 带参数直接执行；斜杠命令发出去输入框里看不到变化，omp 的回话总是弹 toast（认得出的状态 toast 也弹）。
    // 假 omp 按录制顺序等命令，所以照录制的顺序发。
    await input.fill("/skillful off");
    await page.keyboard.press("Enter");
    await expect(toasts).toContainText("Skill listing disabled for this session.");
    await input.fill("/extended-context on");
    await page.keyboard.press("Enter");
    await expect(toasts).toContainText("Extended context enabled.");
    await input.fill("/computer on");
    await page.keyboard.press("Enter");
    await page.getByTestId("toggles-computer-confirm-yes").click();
    await expect(page.getByTestId("toggle-computer-switch")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("toggle-skillful")).toHaveCount(0);
    await input.fill("/advisor on");
    await page.keyboard.press("Enter");
    await expect(toasts).toContainText("Advisor enabled.");
    await input.fill("/browser headless");
    await page.keyboard.press("Enter");
    await expect(toasts).toContainText("Browser mode: headless");

    // /prewalk 不带参数直接启用，和终端一致（所有者定，2026-11-12）；不打开模型选择器。
    await input.fill("/prewalk");
    await page.keyboard.press("Enter");
    await expect(toasts).toContainText("Prewalk: target");
    await expect(page.getByTestId("model-prewalk")).toHaveCount(0);
    expect(await sent()).toEqual([
      "/skillful off",
      "/extended-context on",
      "/computer on",
      "/advisor on",
      "/browser headless",
      "/prewalk",
    ]);
  } finally {
    await cleanup();
  }
});

// 浮层伸到主区上沿时，omp 回的 toast 落在上沿会盖住浮层的头几行（2026-11-13 截图巡检：会话开关、顶栏任务菜单）。
// 浮层压到气泡位置时气泡挪到窗口底部；浮层关掉后回到上沿。任务菜单（侧栏任务行的右键菜单）开在右键点的位置：
// 造一个落在气泡上的右键（Playwright 的 click 只能点在行上，在页面里造带坐标的 contextmenu），菜单就压到那叠气泡。
test("浮层压到主区上沿的 toast 时，toast 挪到底部、不压住浮层；关掉浮层后回到上沿", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start();
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    await expect(page.getByTestId("toggles-button")).toBeVisible({ timeout: 30_000 });
    await page.setViewportSize({ width: 1200, height: 800 });
    const toasts = page.getByTestId("toasts");
    await page.getByTestId("composer-input").fill("/skillful off");
    await page.keyboard.press("Enter");
    const toast = toasts.getByText("Skill listing disabled for this session.");
    await expect(toast).toBeVisible();
    await expect(toasts).not.toHaveAttribute("data-place", /.*/);
    const target = (await toast.boundingBox())!;
    const [x, y] = [Math.round(target.x + target.width / 2), Math.round(target.y + 2)];
    await page.evaluate(`(() => {
      const row = document.querySelector('[data-testid=task-row][data-selected="true"] .sb-row-main');
      const init = { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, button: 2 };
      row.dispatchEvent(new MouseEvent("contextmenu", init));
    })()`);
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(toasts).toHaveAttribute("data-place", "bottom");
    const menuBox = await menu.boundingBox();
    const box = await toast.boundingBox();
    expect(menuBox && box && (box.y >= menuBox.y + menuBox.height || box.y + box.height <= menuBox.y)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(toast).toBeVisible();
    await expect(toasts).not.toHaveAttribute("data-place", /.*/);
  } finally {
    await cleanup();
  }
});
