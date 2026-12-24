// TSP 引擎的端到端(docs/architecture/tsp-migration.md):启动构建产物,任务引擎设为 tsp,STUDIO_TEST_OMP 指向
// fake-tsp-omp(在伪终端里回放 fixtures/tsp 的 omp 录制,不调真实模型),驱动真实的 主进程 → 伪终端 → IPC → 渲染进程。
// 假 omp 只有在收到和录制完全一样的事件(send / action / activate)后才继续回放,所以"界面走到下一步"本身就证明
// 渲染进程发对了事件;另外用 --log 断言它收到了什么。
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { crc32, deflateSync } from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { loadTspFixture, recordedUserEvents } from "../tsp-fixtures.ts";
import { installFileMenuProbe } from "./file-menu-probe.ts";
import {
  copyFilesToClipboard,
  expectNoOverflow,
  expectOnTop,
  setLocale,
  launchApp,
  lockClipboard,
  openTaskMenu,
  openTaskRow,
  setLocaleTheme,
  type LaunchedApp,
} from "./launch.ts";

const root = path.resolve(import.meta.dirname, "..", "..");
const fakeOmp = path.join(root, "test", "fake-omp", "fake-tsp-omp.ts");

interface Started {
  launched: LaunchedApp;
  /** 假 omp 收到的 TSP 事件(不含 ack / resize 等终端自发的);`extra` = 再带上这些事件名(默认只有 send / action / activate / select)。 */
  received(extra?: readonly string[]): Promise<Record<string, unknown>[]>;
  /** 假 omp 收到的按键(写进伪终端的原始字节),按顺序。 */
  receivedKeys(): Promise<string[]>;
  cleanup(): Promise<void>;
}

async function start(
  fixture: string,
  env: Record<string, string> = {},
  speed = 20,
  args: string[] = [],
): Promise<Started> {
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp e2e-"));
  const project = path.join(work, "项目 目录");
  await mkdir(project);
  const log = path.join(work, "omp-received.jsonl");
  const launched = await launchApp({
    STUDIO_TEST_OMP: JSON.stringify({
      command: process.execPath,
      args: [fakeOmp, fixture, `--speed=${speed}`, `--log=${log}`, ...args],
    }),
    ...env,
  });
  // 起到一半失败（点不到"打开文件夹"、空状态没出来）时调用方还拿不到 cleanup：这里自己收拾，不留 Electron 和临时目录。
  try {
    await launched.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, project);
    await launched.page.getByTestId("sidebar-open-folder").click();
    await expect(launched.page.getByTestId("empty-state")).toHaveAttribute("data-kind", "project");
    // 这里的用例逐张断言工具卡：先关掉"连续的工具调用合成一组"（默认开），组的行为在"连续的工具调用合成一组"里单独测。
    await launched.page.evaluate(() => globalThis.studio.setGroupToolCalls(false));
  } catch (error) {
    await launched.close().catch(() => {});
    await rm(work, { recursive: true, force: true });
    throw error;
  }
  return {
    launched,
    async received(extra = []) {
      const text = await readFile(log, "utf8").catch(() => "");
      return text
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as { kind: string; body?: Record<string, unknown> })
        .filter((record) => record.kind === "tsp" && record.body !== undefined)
        .map((record) => record.body as Record<string, unknown>)
        .filter((body) => ["send", "action", "activate", "select", ...extra].includes(String(body["ev"])));
    },
    async receivedKeys() {
      const text = await readFile(log, "utf8").catch(() => "");
      return text
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as { kind: string; data?: string })
        .filter((record) => record.kind === "keys" && typeof record.data === "string")
        .map((record) => record.data as string);
    },
    async cleanup() {
      await launched.close();
      await rm(work, { recursive: true, force: true });
    },
  };
}

/** 草稿输入框发第一句话:主进程等 omp 的输入框 sendable 后用 send 事件提交(任务建好以后同一个位置换成任务的 studio 输入框)。 */
async function sendFirst(page: Page, text: string): Promise<void> {
  await page.getByTestId("composer-input").fill(text);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tsp-view")).toBeVisible({ timeout: 20_000 });
  // 草稿 → 任务：输入框在原位接着用，不重放换页淡入（否则从透明闪一下）。
  const stack = page.getByTestId("composer-stack");
  await expect(stack).toHaveAttribute("data-from-draft", "");
  await expect(stack).toHaveCSS("animation-name", "none");
  // 任务的输入框也写着工作目录（和草稿同一个位置），焦点一直在输入框上（焦点框不断）。
  await expect(stack.getByTestId("composer-folder")).toHaveText(/项目 目录$/);
  await expect(page.getByTestId("composer-input")).toBeFocused();
}

const role = (page: Page, name: string) => page.locator(`[data-testid="tsp-view"] [data-role="${name}"]`);

/** 页面里 getComputedStyle 用到的最小类型(e2e 的类型检查没有 DOM 类型)。 */
type PageStyle = {
  getComputedStyle(
    el: unknown,
    pseudo?: string,
  ): {
    opacity: string;
    content: string;
    height: string;
    flexGrow: string;
    display: string;
    fontSize: string;
    color: string;
    lineHeight: string;
  };
};

const TASK_PROMPT =
  "先用 todo 工具列出计划。然后用 task 工具并行派两个子代理:一个修 calc/ops.py 里的 bug,一个修 calc/text.py 里的 bug。子代理都完成后运行 python -m pytest -q 确认通过,最后用两句话总结。";

/**
 * dock 的位置(2026-10-29 仓库所有者:门跟着对话走):对话列最后一项的底边(.tsp-column-end 贴着它)到门顶边的距离、
 * 门底边到过程区底边的距离,滚动区能滚多少、离底多远。
 */
async function dockLayout(
  page: Page,
  gateRole: string,
): Promise<{ gap: number; belowGate: number; overflow: number; distance: number }> {
  return page.evaluate(`(() => {
    const surface = document.querySelector('[data-testid="tsp-view"] [data-testid="tsp-surface-inline"]');
    const scroller = surface.querySelector(".tsp-scroller");
    const end = surface.querySelector(".tsp-column-end").getBoundingClientRect();
    const gate = surface.querySelector('.tsp-dock [data-role="${gateRole}"]').getBoundingClientRect();
    const box = surface.getBoundingClientRect();
    const overflow = scroller.scrollHeight - scroller.clientHeight;
    return { gap: gate.top - end.top, belowGate: box.bottom - gate.bottom, overflow, distance: overflow - scroller.scrollTop };
  })()`);
}

// 子代理列表的行不闪(2026-11-09 仓库所有者:行一直闪):agent-progress 回放里每帧记下每行的第二行文字和用时离行右端的距离。
// 两次工具调用之间 omp 发 tool: null,第二行接着显示上一个工具,不跳回任务说明;右端从"运行中"换成进度环时用时不横跳。
test("子代理列表的行不闪:工具之间第二行不跳回任务说明,右端换成进度环时用时不动", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("agent-progress");
  try {
    const { page } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("agent-progress"))[0]!.event["text"]));
    const taskHead = role(page, "omp.tool.task").locator(".tsp-tool-head");
    await expect(taskHead).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
    await page.getByTestId("pill-agents").click({ timeout: 60_000 });
    const panel = page.getByTestId("agents-panel");
    await expect(panel.getByTestId("agents-row")).toHaveCount(2);
    await page.evaluate(`(() => {
      const frames = [];
      globalThis.__agentFrames = frames;
      const tick = () => {
        for (const row of document.querySelectorAll('[data-testid="agents-row"]')) {
          const time = row.querySelector('[data-testid="agents-row-time"]');
          frames.push({
            name: row.dataset.name,
            line: row.querySelector(".agents-row-line")?.textContent ?? "",
            timeRight: time === null ? null : Math.round(row.getBoundingClientRect().right - time.getBoundingClientRect().right),
          });
        }
        if (globalThis.__agentFrames === frames) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })()`);
    // 录制里探针点开过 Task 卡片,omp 收到才往下发:点开后回放走到两个子代理都有完成度(进度环)为止。
    await taskHead.click();
    await expect(panel.getByTestId("agents-row-progress")).toHaveCount(2, { timeout: 60_000 });
    const frames = (await page.evaluate(`(() => {
      const frames = globalThis.__agentFrames;
      globalThis.__agentFrames = null;
      return frames;
    })()`)) as { name: string; line: string; timeRight: number | null }[];
    for (const name of ["Alpha", "Beta"]) {
      const own = frames.filter((frame) => frame.name === name);
      const firstTool = own.findIndex((frame) => frame.line.includes(" · "));
      expect(firstTool).toBeGreaterThanOrEqual(0);
      // 用过工具之后一直是"工具 · 意图",录制里至少换过一次工具(bash -> wait -> bash)。
      expect(
        [...new Set(own.slice(firstTool).map((frame) => frame.line))].filter((line) => !line.includes(" · ")),
      ).toEqual([]);
      expect(new Set(own.map((frame) => frame.line)).size).toBeGreaterThan(2);
      expect(new Set(own.map((frame) => frame.timeRight))).toEqual(new Set([own[0]!.timeRight]));
    }
  } finally {
    await cleanup();
  }
});

test("完整一轮:草稿的第一句话用 send 交给 omp;待办、子代理、bash、回答按 omp 的节点画出来,跑完侧栏回到空闲", async () => {
  test.setTimeout(120_000);
  const { launched, received, cleanup } = await start("task");
  try {
    const { page } = launched;
    // 工具卡跑完：转圈的弧形变成 ✓（ui/RunGlyph.tsx，同一个 <path> 换 d）。从发送前开始给出现过的弧做记号，看后来有没有带记号的 ✓。
    await page.evaluate(() => {
      const g = globalThis as unknown as {
        document: { body: unknown };
        MutationObserver: new (cb: () => void) => { observe(target: unknown, options: unknown): void };
        morphedChecks: number;
      };
      g.morphedChecks = 0;
      const doc = g.document as unknown as {
        querySelectorAll(selector: string): Iterable<{ dataset: { arc?: string; counted?: string } }>;
      };
      new g.MutationObserver(() => {
        for (const path of doc.querySelectorAll(".tsp-tool-st > .run-glyph[data-running] svg:last-child path"))
          if (path.dataset.arc === undefined) path.dataset.arc = "";
        for (const path of doc.querySelectorAll(".tsp-tool-st > .tsp-check path[data-arc]")) {
          if (path.dataset.counted !== undefined) continue;
          path.dataset.counted = "";
          g.morphedChecks += 1;
        }
      }).observe(g.document.body, { childList: true, subtree: true, attributes: true });
    });
    // 界面语言默认跟系统;CI 的 macOS 机器是英文系统,发之前就切到中文(下面"全部完成"只在一个短窗口里断言)。
    await setLocaleTheme(page, "zh-CN", "light");
    await sendFirst(page, TASK_PROMPT);
    const row = page.getByTestId("task-row").first();
    await expect(row).toHaveAttribute("data-status", "running", { timeout: 20_000 });
    // 标题从"新任务"换成第一句话：挂着时换掉的标题从左往右擦出来（WipeText，spec §2.6）。
    await expect(row.locator(".sb-row-title")).toHaveAttribute("data-wipe", "true");
    // 待办：omp 的 HUD 药丸不画，studio 的待办板出现在输入框上方（数据来自 omp.hud.todo），点开是阶段与条目（阶段名没有罗马数字前缀）。
    const board = page.getByTestId("tsp-todo-bar").getByTestId("todo-board");
    await expect(board).toBeVisible({ timeout: 30_000 });
    await expect(role(page, "omp.hud.todo")).toHaveCount(0);
    // 输入框上方的状态行(照 Tern):运行图标 + 翻牌计时(role=timer,data-value 是完整文字)+ omp 状态行的那句话;omp 自己的状态行(含 Stop)不画。
    await expect(page.getByTestId("run-elapsed")).toHaveAttribute("data-value", /^\d+s$|^\d+m \d+s$/);
    await expect(page.getByTestId("run-activity")).not.toBeEmpty();
    await expect(role(page, "omp.working")).toHaveCount(0);
    await board.click();
    await expect(page.getByTestId("todo-popover")).toContainText("Inspect");
    await expect(page.getByTestId("todo-popover")).not.toContainText("I. Inspect");
    await expectOnTop(page.getByTestId("todo-popover"));
    await page.keyboard.press("Escape");
    // 录制最后待办 5/5 全部完成:待办板照 Tern 里的 omp,进度环整圈,当前项那里写"全部完成"。
    // omp 过 todoClearDelay 才删待办节点(录制里约 58 秒后,--speed=20 回放约 3 秒):只在这段时间里有,所以紧接着断言。
    await expect(board).toContainText("全部完成", { timeout: 60_000 });
    await expect(board).toContainText("5/5");
    await expect(board.locator('[data-state="progress"] .todo-mark-arc')).toHaveAttribute("stroke-dasharray", "100 0");
    // 回放跑完:本轮用量出现,omp 的工作状态行消失,侧栏变回空闲;omp 删掉待办节点后待办板跟着消失。
    await expect(role(page, "omp.turn.usage")).toBeVisible({ timeout: 60_000 });
    await expect(row).toHaveAttribute("data-status", "idle", { timeout: 20_000 });
    await expect(page.getByTestId("tsp-todo-bar")).toHaveCount(0, { timeout: 20_000 });
    await expect(role(page, "omp.user").first()).toContainText("calc/ops.py");
    await expect(role(page, "omp.tool.todo").first()).toBeVisible();
    await expect(role(page, "omp.tool.bash").first()).toContainText("pytest");
    await expect(role(page, "omp.assistant").last()).toBeVisible();
    // 回答正文和过程卡片的图标同一条左边线：markdown 的块没有内边距（别处同名的 class 曾把每段正文往里推 10px）；
    // 过程卡片不铺底色，整张往外挪出自己的内边距，图标落在正文左边线上。
    const block = role(page, "omp.assistant").locator(".md-block").last();
    await expect(block).toHaveCSS("padding", "0px");
    const textLeft = (await block.locator("> *").first().boundingBox())!.x;
    const iconLeft = (await role(page, "omp.tool.bash").first().locator(".tsp-tool-ic").first().boundingBox())!.x;
    expect(Math.round(textLeft)).toBe(Math.round(iconLeft));
    // omp 收到的提交就是草稿原文,发给它的是 send 事件(不是逐字按键)。
    expect(await received()).toEqual([expect.objectContaining({ ev: "send", id: "j.line/input", text: TASK_PROMPT })]);
    // 混合形态:过程区是 omp 的节点,输入框是 studio 的 Composer(模型胶囊、思考强度、发送在它上面),omp 自己的输入框卡片不画。
    await expect(page.getByTestId("composer-stack")).toBeVisible();
    await expect(page.getByTestId("model-chip")).toBeVisible();
    await expect(page.getByTestId("send-button")).toBeVisible();
    await expect(role(page, "omp.editor")).toHaveCount(0);
    await expect(page.locator('[data-testid="tsp-view"] .tspi-editor')).toHaveCount(0);
    // omp 自己的欢迎块(logo、"omp"、版本、小提示)不画;过程区顶部也不画 studio 的标志,第一眼是你的消息(2026-11-14 所有者批准的界面体检方案)。
    await expect(role(page, "omp.welcome")).toHaveCount(0);
    await expect(page.locator('[data-testid="tsp-view"] [data-testid="pixel-logo"]')).toHaveCount(0);
    await expect(page.getByTestId("composer-folder")).toHaveText(/项目 目录$/);
    // TSP 任务没有改动摘要：过程区里没有改动卡片，输入框上方也没有改动条（评审从顶栏按钮 / Ctrl Shift D / 提交对话框进）。
    await expect(page.locator('.tsp-scroller [data-testid="change-card"]')).toHaveCount(0);
    await expect(page.getByTestId("change-strip")).toHaveCount(0);
    // 在 studio 输入框里打字不会变成发给 omp 的按键。
    const before = (await received()).length;
    await page.getByTestId("composer-input").fill("还没发的草稿");
    // oxlint-disable-next-line eslint/no-restricted-properties -- 断言打字不变成按键：没发东西就没有信号可等，留一段时间让误发的按键到达假 omp
    await page.waitForTimeout(300);
    expect((await received()).length).toBe(before);
    await page.getByTestId("composer-input").fill("");
    // omp 一路改写上方的节点(折叠卡片、去掉思考中),用户没动过滚动:跑完仍贴在底部,看得到最后的回答。
    await expect(page.getByTestId("jump-latest")).toHaveCount(0);
    const distance = await page.evaluate(
      `(() => { const el = document.querySelector(".tsp-scroller"); return el.scrollHeight - el.clientHeight - el.scrollTop; })()`,
    );
    expect(distance).toBeLessThanOrEqual(2);
    // 工具卡跑完：转圈的弧形变成 ✓，之后常驻（issue #9，照 ompweb）。
    expect(
      await page.evaluate(() => (globalThis as unknown as { morphedChecks: number }).morphedChecks),
    ).toBeGreaterThan(0);
    await expect(role(page, "omp.tool.bash").first().getByTestId("tsp-tool-check")).toBeVisible();
    // 切到另一个 TSP 任务：显示着的只有一个过程区，画的是新任务（过程区和输入框同 key 时，React 会把上一个任务的过程区留在页面上）。
    // 上一个任务的过程区藏着留在 DOM 里（App.tsx 的 KEPT_VIEWS），所以只数显示着的。
    const second = await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      return (await globalThis.studio.createTask({ projectId: project!.id })).id;
    });
    await page.locator(`[data-nav="task:${second}"]`).click();
    const visible = page.locator('[data-testid="tsp-view"]:visible');
    await expect(visible).toHaveCount(1);
    await expect(visible).toHaveAttribute("data-task-id", second);
  } finally {
    await cleanup();
  }
});

test("窗口藏起来时不推过程区的更新:任务跑着时隐藏窗口,omp 跑完后再显示,过程区直接是最新的(本轮用量、最后的回答都在)", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("task");
  try {
    const { app, page } = launched;
    await sendFirst(page, TASK_PROMPT);
    const row = page.getByTestId("task-row").first();
    await expect(row).toHaveAttribute("data-status", "running", { timeout: 20_000 });
    await page.evaluate(() => {
      const g = globalThis as unknown as { hiddenBatches: number; batchesOn: boolean };
      g.hiddenBatches = 0;
      g.batchesOn = false;
      globalThis.studio.onTspBatch(() => {
        if (g.batchesOn) g.hiddenBatches += 1;
      });
    });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.hide());
    await page.evaluate(() => {
      (globalThis as unknown as { batchesOn: boolean }).batchesOn = true;
    });
    // 侧栏状态走 taskState，窗口藏着也照常更新：等 omp 跑完这一轮。
    await expect(row).toHaveAttribute("data-status", "idle", { timeout: 60_000 });
    expect(await page.evaluate(() => (globalThis as unknown as { hiddenBatches: number }).hiddenBatches)).toBe(0);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());
    await expect(role(page, "omp.turn.usage")).toBeVisible({ timeout: 20_000 });
    await expect(role(page, "omp.assistant").last()).toBeVisible();
    await expect(role(page, "omp.tool.bash").first()).toContainText("pytest");
  } finally {
    await cleanup();
  }
});

test("流式吸底:对话长过视口后,omp 每次长出新内容,画出来的那一帧就已经在底部(不先在底边下面画一帧再跳上来)", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("task");
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 900, height: 560 });
    await sendFirst(page, TASK_PROMPT);
    // 在过程区的 ResizeObserver 之后再挂一个:同一帧里它在吸底处理之后、绘制之前运行,读到的就是这一帧画出来的位置。
    await page.evaluate(() => {
      type El = { scrollHeight: number; scrollTop: number; clientHeight: number; closest(selector: string): El | null };
      const g = globalThis as unknown as {
        document: { querySelector(selector: string): El };
        ResizeObserver: new (cb: () => void) => { observe(target: El): void };
        stickProbe: { overflowing: number; below: number[] };
      };
      const column = g.document.querySelector('[data-testid="tsp-view"] .tsp-column.tsp-main');
      const scroller = column.closest(".tsp-scroller") as El;
      const probe = { overflowing: 0, below: [] as number[] };
      g.stickProbe = probe;
      new g.ResizeObserver(() => {
        if (scroller.scrollHeight <= scroller.clientHeight) return;
        probe.overflowing += 1;
        const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        if (gap > 1) probe.below.push(Math.round(gap));
      }).observe(column);
    });
    await expect(role(page, "omp.turn.usage")).toBeVisible({ timeout: 60_000 });
    const probe = await page.evaluate(
      () => (globalThis as unknown as { stickProbe: { overflowing: number; below: number[] } }).stickProbe,
    );
    expect(probe.overflowing).toBeGreaterThan(5);
    expect(probe.below).toEqual([]);
  } finally {
    await cleanup();
  }
});

test("审批:omp 的审批门出现时任务是等你确认;底栏只剩 Details 且在标题那一行,Deny / Approve 不画;Ctrl+Enter 发出门上的批准 action,命令接着跑完", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("approval");
  try {
    const { page } = launched;
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    const gate = role(page, "omp.editor.ask.approval");
    await expect(gate).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "needs_you");
    await expect(page.getByTestId("gate-slot")).toHaveCount(0);
    await expect(role(page, "omp.editor")).toHaveCount(0);
    // 和选项列表重复的 Deny / Approve 按钮不画；Details 和标题在同一行（不再单独吊在卡片右下角）。
    await expect(gate.locator('[data-id="t.actions/approve"], [data-id="t.actions/deny"]')).toHaveCount(0);
    await expect(gate.locator('[data-role="omp.approval.choice"]')).toHaveCount(3);
    const title = await gate.locator('[data-role="omp.approval.title"]').boundingBox();
    const details = await gate.locator('[data-id="t.actions/expand"]').boundingBox();
    expect(title && details).toBeTruthy();
    expect(Math.abs(title!.y + title!.height / 2 - (details!.y + details!.height / 2))).toBeLessThan(2);
    expect(details!.x).toBeGreaterThan(title!.x + title!.width);
    // 对话短:门紧跟在对话最后一项下面(隔一个块间距 --space-4),不是贴在过程区底部、中间空一大块。
    await page.setViewportSize({ width: 900, height: 900 });
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await expect.poll(async () => (await dockLayout(page, "omp.editor.ask.approval")).overflow).toBe(0);
      await expect.poll(async () => Math.round((await dockLayout(page, "omp.editor.ask.approval")).gap)).toBe(17);
      await expectNoOverflow(page.getByTestId("tsp-view"));
    }
    await setLocaleTheme(page, "zh-CN", "light");
    // 对话长过视口:门照旧停在过程区底部(下面只留 dock 的 --space-3),对话贴底、滚动区滚到底。
    await page.setViewportSize({ width: 900, height: 420 });
    await expect.poll(async () => (await dockLayout(page, "omp.editor.ask.approval")).overflow).toBeGreaterThan(40);
    const tall = await dockLayout(page, "omp.editor.ask.approval");
    expect(Math.round(tall.belowGate)).toBe(12);
    expect(tall.distance).toBeLessThanOrEqual(1);
    expect(Math.round(tall.gap)).toBe(17);
    await page.setViewportSize({ width: 1400, height: 900 });
    // 输入框写的字 Enter 发出去 = omp 的"拒绝并说明理由":send 事件发到 omp 还在的输入框(假 omp 不会因多出的事件失败)。
    const input = page.getByTestId("composer-input");
    await expect(input).toHaveAttribute("placeholder", /Ctrl\+Enter/);
    await input.fill("先别跑这个");
    await input.press("Enter");
    await expect
      .poll(async () => (await received()).filter((event) => event["ev"] === "send" && event["text"] === "先别跑这个"))
      .toEqual([expect.objectContaining({ ev: "send", id: "j.line/input" })]);
    await input.press("Control+Enter");
    await expect(gate).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    expect((await received()).filter((event) => event["ev"] === "action")).toEqual([
      expect.objectContaining({ ev: "action", id: "t.actions/approve", act: "approve" }),
    ]);
  } finally {
    await cleanup();
  }
});

test("重开会话:任务菜单里的一项;门开着时置灰,悬停写明原因;空闲时点它 omp 重新起一次进程、任务回到空闲;Ctrl+Shift+R 同样", async () => {
  test.setTimeout(90_000);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omp restart e2e-"));
  const pidFile = path.join(scratch, "pids.txt");
  const sessionFile = path.join(scratch, "会话 文件.jsonl");
  await writeFile(sessionFile, "{}\n");
  const pids = async () =>
    (await readFile(pidFile, "utf8").catch(() => "")).split("\n").filter((line) => line.trim() !== "");
  const { launched, cleanup } = await start("approval", {
    FAKE_OMP_PID_FILE: pidFile,
    FAKE_TSP_SESSION_FILE: sessionFile,
  });
  try {
    const { page } = launched;
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    await expect(role(page, "omp.editor.ask.approval")).toBeVisible({ timeout: 30_000 });
    const restart = page.getByTestId("task-menu-restart");
    await openTaskMenu(page);
    await expect(restart).toHaveAttribute("aria-disabled", "true");
    await expect(restart).toHaveAttribute("title", /任务在等你回答|waiting for your answer/i);
    // 灰着的项点了不执行，菜单还开着（force：Playwright 默认等它可用）。
    await restart.click({ force: true });
    await expect(restart).toBeVisible();
    await page.keyboard.press("Escape");
    // 菜单的退出动画放完才算关上。
    await expect(page.getByRole("menu")).toHaveCount(0);

    await page.getByTestId("composer-input").press("Control+Enter");
    const row = page.getByTestId("task-row").first();
    await expect(row).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    // 进程数按增量算：rpc-ui 后台进程也走同一个假 omp，同样写 pid。
    const before = (await pids()).length;

    await openTaskMenu(page);
    await expect(restart).not.toHaveAttribute("aria-disabled", "true");
    await restart.click();
    await expect.poll(pids, { timeout: 30_000 }).toHaveLength(before + 1);
    await expect(row).toHaveAttribute("data-status", "idle");

    await page.getByTestId("composer-input").press("Control+Shift+R");
    await expect.poll(pids, { timeout: 30_000 }).toHaveLength(before + 2);
    await expect(row).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
  } finally {
    await cleanup();
    await rm(scratch, { recursive: true, force: true, maxRetries: 10 });
  }
});

// 回答下面那行用量自己带 title(本轮用时、token):指到行里的复制 / 分叉图标时,图标的 title 被自绘提示拿掉,
// 浏览器就拿外层这行的 title 出 Windows 样式的原生提示(2026-11-09 仓库所有者)。原生提示截不到图:改为断言提示出着时指针下方的元素和祖先都没有 title。
test("悬停提示只出自绘的:指到回答用量行里的复制 / 分叉图标,外层行的 title 也拿掉,移开后放回;移到行本身出它自己的提示", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("task");
  try {
    const { page } = launched;
    await sendFirst(page, TASK_PROMPT);
    const usage = role(page, "omp.turn.usage").last();
    await expect(usage).toBeVisible({ timeout: 60_000 });
    const rowTitle = await usage.getAttribute("title");
    expect(rowTitle).toMatch(/\S/);
    const tip = page.getByTestId("tooltip");
    const titledUnderPointer = (x: number, y: number) =>
      page.evaluate(`document.elementFromPoint(${x}, ${y})?.closest("[title]")?.getAttribute("title") ?? null`);
    for (const icon of [usage.locator('[data-role="omp.turn.copy"]'), usage.getByTestId("tsp-answer-fork")]) {
      await icon.hover();
      await expect(tip).toBeVisible();
      const box = (await icon.boundingBox())!;
      expect(await titledUnderPointer(box.x + box.width / 2, box.y + box.height / 2)).toBeNull();
      await page.getByTestId("composer-input").hover();
      await expect(tip).toHaveCount(0);
      await expect(usage).toHaveAttribute("title", rowTitle!);
    }
    // 从图标移到这行的空白处:行的 title 放回来,出它自己的提示。
    const fork = (await usage.getByTestId("tsp-answer-fork").boundingBox())!;
    const row = (await usage.boundingBox())!;
    await page.mouse.move(fork.x + fork.width / 2, fork.y + fork.height / 2);
    await expect(tip).toBeVisible();
    await page.mouse.move(fork.x + fork.width + 40, row.y + row.height / 2);
    await expect(tip).toHaveText(rowTitle!.replace(/\s+/g, " ").trim());
    // 自绘提示被滚轮、按键、按下收起后，指针还在这行上：title 不能放回去，否则指针一动就出原生提示（2026-11-10 仓库所有者：
    // "有的时候还会显示 win 原本的样式"）。指针离开这行才放回。
    const inRow = { x: fork.x + fork.width + 40, y: row.y + row.height / 2 };
    for (const dismiss of [
      () => page.mouse.wheel(0, 40),
      () => page.keyboard.press("Shift"),
      async () => {
        await page.mouse.down();
        await page.mouse.up();
      },
    ]) {
      await page.mouse.move(inRow.x, inRow.y);
      await expect(tip).toBeVisible();
      await dismiss();
      await expect(tip).toHaveCount(0);
      await page.mouse.move(inRow.x + 3, inRow.y);
      expect(await titledUnderPointer(inRow.x + 3, inRow.y)).toBeNull();
      await page.getByTestId("composer-input").hover();
      await expect(usage).toHaveAttribute("title", rowTitle!);
    }
  } finally {
    await cleanup();
  }
});

test('审批(omp 19.8.2 录制,omp.approval):任务是等你确认;Deny / Approve 按钮照画(选项里只有"本会话都批准");Ctrl+Enter 批准', async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("approval-19");
  try {
    const { page } = launched;
    // dock/composer 是布局过渡容器（transition: layout），审批卡外层带 motionKey "dialog"：出现时淡入。
    await page.evaluate(`(() => {
      window.__motion = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const key = this.getAttribute("data-motion-key");
        if (key !== null) window.__motion.push(key + ":" + Object.keys(frames[0] ?? {}).sort().join(","));
        return animate.call(this, frames, options);
      };
    })()`);
    await sendFirst(page, "Run echo gate-test with bash.");
    const gate = role(page, "omp.approval");
    await expect(gate).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.evaluate(`window.__motion`)).toContain("dialog:opacity");
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "needs_you");
    await expect(gate.locator('[data-id="dock/composer/approval/0/actions/approve"]')).toBeVisible();
    await expect(gate.locator('[data-id="dock/composer/approval/0/actions/deny"]')).toBeVisible();
    await expect(gate.locator('[data-role="omp.approval.choice"]')).toHaveCount(1);
    const input = page.getByTestId("composer-input");
    await expect(input).toHaveAttribute("placeholder", /Ctrl\+Enter/);
    await input.press("Control+Enter");
    await expect(gate).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    expect((await received()).filter((event) => event["ev"] === "action")).toEqual([
      expect.objectContaining({ ev: "action", id: "dock/composer/approval/0/actions/approve", act: "approve" }),
    ]);
  } finally {
    await cleanup();
  }
});

test("审批(omp 19.8.2 录制):输入框写的字 Enter = 拒绝并说明理由,send 发到 omp 的输入框,omp 拒绝后接着回答", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("approval-19-deny");
  try {
    const { page } = launched;
    await sendFirst(page, "Run echo gate-test with bash.");
    const gate = role(page, "omp.approval");
    await expect(gate).toBeVisible({ timeout: 30_000 });
    const input = page.getByTestId("composer-input");
    await input.fill("Do not run it. Reply DONE.");
    await input.press("Enter");
    await expect(gate).toHaveCount(0, { timeout: 30_000 });
    expect((await received()).filter((event) => event["ev"] === "send")).toEqual([
      expect.objectContaining({ text: "Run echo gate-test with bash." }),
      expect.objectContaining({ id: "dock/composer/composer/line/input", text: "Do not run it. Reply DONE." }),
    ]);
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
  } finally {
    await cleanup();
  }
});

test("审批门出现时焦点不从输入框被抢走：在输入框里打字的时候门到了，焦点和已输入的字都还在，Ctrl+Enter 批准", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("approval");
  try {
    const { page } = launched;
    const input = page.getByTestId("composer-input");
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    const approve = role(page, "omp.editor.ask.approval");
    // 门还没到：焦点在输入框，正在打字。
    await expect(approve).toHaveCount(0);
    await page.keyboard.type("先别跑");
    await expect(approve).toBeVisible({ timeout: 30_000 });
    // 门到了：焦点留在输入框（不是门的列表），打的字没丢，继续打也进输入框。
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("先别跑");
    await page.keyboard.type("这个");
    await expect(input).toHaveValue("先别跑这个");
    // Ctrl+Enter 批准：发出门上的 action。
    await page.keyboard.press("Control+Enter");
    await expect(approve).toHaveCount(0, { timeout: 30_000 });
    expect((await received()).filter((event) => event["ev"] === "action")).toEqual([
      expect.objectContaining({ ev: "action", id: "t.actions/approve", act: "approve" }),
    ]);
  } finally {
    await cleanup();
  }
});

/** 纯色 PNG（不依赖浏览器的画布）：粘贴图片用例里当图片。 */
function solidPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 8 位
  header[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x80)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 往输入框派发一个带图片文件的 paste 事件（和粘贴剪贴板里的图片同一条路径）。 */
async function pasteImage(page: Page, png: Buffer): Promise<void> {
  await page.evaluate((base64) => {
    const page = globalThis as unknown as {
      document: { querySelector(selector: string): { dispatchEvent(event: unknown): boolean } | null };
      ClipboardEvent: new (
        type: string,
        init: { clipboardData: unknown; bubbles: boolean; cancelable: boolean },
      ) => unknown;
    };
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "shot.png", { type: "image/png" }));
    page.document
      .querySelector('[data-testid="composer-input"]')!
      .dispatchEvent(new page.ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, png.toString("base64"));
}

test("输入框附件：大段粘贴折叠成芯片，原文不在输入框里；发送后 omp 收到展开的原文", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("approval");
  try {
    const { page } = launched;
    const input = page.getByTestId("composer-input");
    await input.click();
    await input.pressSequentially("对比 ");
    // 大段粘贴（30 行）折叠成 `#1 +30 行` 芯片，原文不在输入框里。
    const big = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n");
    const unlock = await lockClipboard();
    try {
      await launched.app.evaluate(({ clipboard }, text) => clipboard.writeText(text), big);
      await page.keyboard.press("Control+V");
      await expect(input).toHaveValue(/#1\u00a0\+30\u00a0(行|lines)/);
    } finally {
      await unlock();
    }
    await expect(input).not.toHaveValue(/line 30/);
    // 发送第一句话（创建任务）：展开的原文到 omp。
    await input.press("Enter");
    await expect(page.getByTestId("tsp-view")).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(async () => (await received()).filter((event) => String(event["text"]).includes("line 30")))
      .toHaveLength(1);
    const sent = String((await received()).find((event) => String(event["text"]).includes("line 30"))!["text"]);
    expect(sent.trimEnd()).toBe(`对比 ${big}`);
    await expect(page.getByTestId("composer-input")).toHaveValue("");
  } finally {
    await cleanup();
  }
});

test("发图片用 omp 自己的附件：输入框顶部卡片 + #1 芯片；发出去是 edit 文字、粘贴图片路径、action submit（没有 send），用户消息里是 omp 发来的图片", async () => {
  test.setTimeout(90_000);
  // omp 18.12.6 实录：edit → 括号粘贴路径 → 图片 chip → action submit → omp.user.images。
  const { launched, received, receivedKeys, cleanup } = await start("image-attach");
  try {
    const { page } = launched;
    // 草稿页的输入框（任务的输入框在模型不收图片时拒绝图片；假 omp 的模型目录里没有它，按不收图片算）。
    const input = page.getByTestId("composer-input");
    await input.click();
    await input.pressSequentially("Describe the color of this image in one short sentence.");
    await pasteImage(page, solidPng(40, 30));
    // 附件卡片在输入框顶部：缩略图 + #1 + 尺寸；文字里是 #1 芯片，不是占位符原文。
    const card = page.getByTestId("attachment");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("#1");
    await expect(card).toContainText("40×30");
    await expect(input).not.toHaveValue(/\[Image/);
    await expect(input).toHaveValue(/#1/);
    await input.press("Enter");
    // 用户消息里是 omp 自己画的图片（blob 在粘贴时就发来了），不是 "Read <路径> (image)" 工具行。
    await expect(role(page, "omp.user.images").getByTestId("tsp-img-frame")).toHaveCount(1, { timeout: 20_000 });
    const events = (await received(["edit"])).filter((event) =>
      ["send", "edit", "action"].includes(String(event["ev"])),
    );
    expect(events.map((event) => event["ev"])).toEqual(["edit", "action"]);
    expect(events[0]).toMatchObject({ text: "Describe the color of this image in one short sentence. " });
    expect(events[1]).toMatchObject({ act: "submit" });
    // 图片是一次括号粘贴：带引号的临时文件路径（正斜杠），文件在。
    const paste = (await receivedKeys()).find((data) => data.startsWith('\x1b[200~"')) ?? "";
    expect(paste.endsWith('"\x1b[201~'), paste).toBe(true);
    const file = paste.slice('\x1b[200~"'.length, -'"\x1b[201~'.length);
    expect(file).toMatch(/^[^"\\]+omp-studio-images[^"\\]+\.webp$/);
    expect(existsSync(file)).toBe(true);
    // 发出去之后输入框是空的，没有附件卡片。
    await expect(input).toHaveValue("");
    await expect(card).toHaveCount(0);
  } finally {
    await cleanup();
  }
});

test("输入框附件图点开放大：草稿页也能看，←/→ 在这条草稿的图片间切换；查看器开着时方向键和 Esc 不落到输入框", async () => {
  test.setTimeout(90_000);
  const { launched, cleanup } = await start("image-attach");
  try {
    const { page } = launched;
    const input = page.getByTestId("composer-input");
    await input.click();
    await input.pressSequentially("看图 ");
    await pasteImage(page, solidPng(40, 30));
    await pasteImage(page, solidPng(20, 60));
    const thumbs = page.getByTestId("attachment-zoom");
    await expect(thumbs).toHaveCount(2);
    // 光标放到最后，下面看它有没有被方向键挪动。
    await input.press("End");

    await thumbs.nth(1).click();
    const zoom = page.getByTestId("tsp-zoom");
    await expect(zoom).toBeVisible();
    // 查看器开着时焦点在输入框里（比如点完缩略图又点回输入框）：方向键要是落到输入框，光标会越过一个芯片。
    await input.focus();
    await expect(zoom).toBeVisible();
    const second = await page.getByTestId("tsp-zoom-image").getAttribute("src");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => page.getByTestId("tsp-zoom-image").getAttribute("src")).not.toBe(second);
    await page.keyboard.press("Escape");
    await expect(zoom).toHaveCount(0);

    // 光标还在最后：接着打的字在两个芯片后面（方向键落到输入框的话 Z 会跑到第二个芯片前面），附件都还在。
    await page.keyboard.type("Z");
    await expect(input).toHaveValue(/Z$/);
    await expect(thumbs).toHaveCount(2);
  } finally {
    await cleanup();
  }
});

test("任务运行中点开对话里的图，焦点在输入框时按 Esc 只关大图，不停止任务", async () => {
  test.setTimeout(90_000);
  // 原速回放：发出带图的消息后，录制里 omp 回答这一轮要跑几秒，期间任务在运行。
  const { launched, received, receivedKeys, cleanup } = await start("image-attach", {}, 1);
  try {
    const { page } = launched;
    const input = page.getByTestId("composer-input");
    await input.click();
    await input.pressSequentially("Describe the color of this image in one short sentence.");
    await pasteImage(page, solidPng(40, 30));
    await input.press("Enter");
    const thumb = role(page, "omp.user.images").getByTestId("tsp-img-frame");
    await expect(thumb).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByTestId("stop-button")).toBeVisible();
    await thumb.click();
    await expect(page.getByTestId("tsp-zoom")).toBeVisible();
    await page.getByTestId("composer-input").focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tsp-zoom")).toHaveCount(0);
    // 停止任务会往伪终端写一个单独的 Esc。用一条稍后发送（Ctrl+Enter）当对照：渲染进程的 IPC 按顺序到主进程，
    // 等这条消息到了 omp，前面那次 Esc 要是漏到了"停止任务"，它的 Esc 早该写出去了。
    await page.keyboard.type("later");
    await page.keyboard.press("Control+Enter");
    await expect
      .poll(async () => (await received()).filter((event) => String(event["text"]).includes("later")).length)
      .toBe(1);
    expect((await receivedKeys()).filter((data) => data === "\x1b")).toEqual([]);
  } finally {
    await cleanup();
  }
});

// omp 让模型画的 SVG（提问表单里的内联 <svg>、ask 工具的图片）颜色写的是 `var(--surface)` 这类主题变量；<img> 里读不到页面的
// CSS 变量，直接用 blob URL 显示整块变黑（2026-11-10 仓库所有者截图）。SVG blob 要先换成当前主题的颜色再显示。
test("omp 发来的 SVG 图片按当前主题换好颜色再显示：<img> 里没有 var(--…)，不是整块黑", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp svg blob "));
  const fixture = path.join(work, "svg-blob.jsonl");
  const svg =
    '<svg viewBox="0 0 120 40" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="40" fill="var(--surface)" stroke="var(--border)"/><text x="8" y="24" fill="var(--fg)">现在</text></svg>';
  const lines = (await readFile(path.join(root, "fixtures", "tsp", "image-attach.jsonl"), "utf8")).split("\n");
  // blob 的 id 是内容的 sha256（TSP 规范；主进程按它核对）：换了内容就换 id，文档里引用它的地方一起换。
  const blobLine = lines.find((line) => line.includes('"verb":"b"'))!;
  const oldId = (JSON.parse(blobLine) as { params: { id: string } }).params.id;
  const newId = createHash("sha256").update(svg, "utf8").digest("hex");
  const patched = lines.map((line) => {
    if (line !== blobLine) return line.replaceAll(oldId, newId);
    const entry = JSON.parse(line) as { params: { id: string; mime: string }; body: string };
    entry.params.id = newId;
    entry.params.mime = "image/svg+xml";
    entry.body = Buffer.from(svg, "utf8").toString("base64");
    return JSON.stringify(entry);
  });
  await writeFile(fixture, patched.join("\n"));
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    const input = page.getByTestId("composer-input");
    await input.click();
    await input.pressSequentially("Describe the color of this image in one short sentence.");
    await pasteImage(page, solidPng(40, 30));
    await input.press("Enter");
    const frame = role(page, "omp.user.images").getByTestId("tsp-img-frame");
    await expect(frame).toHaveCount(1, { timeout: 20_000 });
    const src = (await frame.getAttribute("src")) ?? "";
    expect(src.startsWith("data:image/svg+xml")).toBe(true);
    const source = decodeURIComponent(src.slice(src.indexOf(",") + 1));
    expect(source).not.toContain("var(--");
    expect(source).toContain('fill="');
    // 画出来了（不是加载失败的 0×0）。
    await expect
      .poll(() => frame.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth))
      .toBe(120);
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// 回答里写 `![alt](本地路径)`：omp 只发原文（md 节点），终端版只印说明文字；studio 以前也只剩"浅色"两个字（2026-11-10 所有者截图）。
// 任务目录里的图经主进程读出来直接显示，点了在右侧预览；任务目录外的显示成图片链接，悬停看路径。
test("回答里的本地图片：任务目录里的直接显示、点开在右侧预览；目录外的是图片链接", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp local image "));
  const outside = path.join(work, "outside.png").replaceAll("\\", "/");
  await writeFile(outside, solidPng(20, 10));
  // 单独一行的 `<img …>`（模型常这样写）和 `![](…)` 一样显示，width 生效。
  const answer = `看图：\n\n![本地图](shot.png)\n\n![外面的图](<${outside}>)\n\n<img src="wide.png" alt="宽图" width="16">`;
  const fixture = path.join(work, "local-image.jsonl");
  const source = await readFile(path.join(root, "fixtures", "tsp", "compact.jsonl"), "utf8");
  await writeFile(fixture, source.replace('"text":"second answer"', `"text":${JSON.stringify(answer)}`));
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    const projectPath = await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
      return project!.path;
    });
    await writeFile(path.join(projectPath, "shot.png"), solidPng(40, 30));
    await writeFile(path.join(projectPath, "wide.png"), solidPng(40, 30));
    await openTaskRow(page);
    const htmlImage = page.locator('[data-testid="md-local-image"] img[alt="宽图"]');
    await expect(htmlImage).toHaveAttribute("width", "16", { timeout: 30_000 });
    await expect
      .poll(() => htmlImage.evaluate((img) => (img as unknown as { clientWidth: number }).clientWidth))
      .toBe(16);
    const image = page.locator('[data-testid="md-local-image"] img[alt="本地图"]');
    await expect(image).toHaveCount(1, { timeout: 30_000 });
    await expect
      .poll(() => image.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth))
      .toBe(40);
    // 位图走主进程登记的 studio-preview://<token>/（按流读文件），不再是 data URL。
    expect(await image.getAttribute("src")).toMatch(/^studio-preview:\/\/[0-9a-f-]{36}\/$/);
    const link = page.getByTestId("md-image-link");
    await expect(link).toHaveText("外面的图");
    await expect(link).toHaveAttribute("title", outside);
    const menus = await installFileMenuProbe(launched.app);
    const unlock = await lockClipboard();
    const previous = await launched.app.evaluate(({ clipboard }) => clipboard.readText());
    try {
      await launched.app.evaluate(({ clipboard }) => clipboard.writeText("file-menu-probe"));
      for (const [entry, file] of [
        [page.getByTestId("md-local-image").first(), path.join(projectPath, "shot.png")],
        [link, path.normalize(outside)],
      ] as const) {
        await entry.click({ button: "right" });
        await expect.poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(file);
      }
    } finally {
      await launched.app.evaluate(({ clipboard }, text) => clipboard.writeText(text), previous);
      await unlock();
    }
    await menus.nextAction("reveal");
    await page.getByTestId("md-local-image").first().click({ button: "right" });
    await expect.poll(menus.revealed).toEqual([path.join(projectPath, "shot.png")]);
    await page.getByTestId("md-local-image").first().click();
    await expect(page.getByTestId("file-preview-image")).toBeVisible();
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("排队的带图片插话点 Edit：文字和图片一起回到 studio 的输入框（#1 芯片 + 附件卡片），omp 的输入框被清空", async () => {
  test.setTimeout(90_000);
  // omp 18.12.6 实录：运行中发带图片的插话 → 排队区那条点 Edit → omp 把文字放回它的输入框、图片重新挂成 chip。
  const { launched, received, cleanup } = await start("queue-edit-image");
  try {
    const { page } = launched;
    const first = recordedUserEvents(loadTspFixture("queue-edit-image")).find((entry) => entry.event["ev"] === "send");
    await sendFirst(page, String(first!.event["text"]));
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "running", { timeout: 20_000 });
    // 任务的输入框在模型不收图片时拒绝粘贴图片（假 omp 的模型目录里没有它）：直接走 preload 的发送，和输入框发出的是同一个调用。
    const taskId = await page.getByTestId("tsp-view").getAttribute("data-task-id");
    await page.evaluate(
      ([id, data]) =>
        (
          globalThis as unknown as {
            studio: { sendPrompt(taskId: string, input: unknown): Promise<void> };
          }
        ).studio.sendPrompt(id!, {
          text: "[Image #1, 40x30] what color is this image?",
          images: [{ mimeType: "image/png", data }],
          whenBusy: "steer",
        }),
      [taskId, solidPng(40, 30).toString("base64")] as const,
    );
    await role(page, "omp.queue.edit").first().click({ timeout: 20_000 });
    const input = page.getByTestId("composer-input");
    await expect(page.getByTestId("attachment")).toHaveCount(1, { timeout: 20_000 });
    await expect(input).toHaveValue(/#1/);
    await expect(input).toHaveValue(/what color is this image\?$/);
    await expect(input).not.toHaveValue(/\[Image/);
    await expect.poll(async () => (await received(["edit"])).some((event) => event["text"] === "")).toBe(true);
  } finally {
    await cleanup();
  }
});

test("输入框附件：删掉文字里的 #1 芯片就删掉对应的图片；Ctrl+Shift+V 原样粘贴不折叠；拖拽条调高度、双击还原", async () => {
  test.setTimeout(60_000);
  const { launched, cleanup } = await start("task");
  try {
    const { page } = launched;
    const input = page.getByTestId("composer-input");
    await input.click();
    await pasteImage(page, solidPng(64, 48));
    await expect(page.getByTestId("attachment")).toHaveCount(1);
    // 光标在芯片后面：Backspace 一步删掉整个芯片和附件（芯片是原子的）。
    await input.press("End");
    await input.press("Backspace"); // 芯片后面的空格
    await expect(page.getByTestId("attachment")).toHaveCount(1);
    await input.press("Backspace");
    await expect(page.getByTestId("attachment")).toHaveCount(0);
    await expect(input).toHaveValue("");
    // Ctrl+Shift+V：同样的大段文字，原样进输入框。
    const big = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n");
    const unlock = await lockClipboard();
    try {
      await launched.app.evaluate(({ clipboard }, text) => clipboard.writeText(text), big);
      await page.keyboard.press("Control+Shift+V");
      await expect(input).toHaveValue(new RegExp(`line 30`));
    } finally {
      await unlock();
    }
    await input.fill("");
    // 拖拽条：向上拖高度变大，不超过主区的 60%；双击还原。
    const grip = page.getByTestId("composer-resize");
    const before = (await input.boundingBox())!.height;
    const box = (await grip.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 160, { steps: 6 });
    await page.mouse.up();
    const grown = (await input.boundingBox())!.height;
    expect(grown).toBeGreaterThan(before + 100);
    const main = (await page.getByTestId("main-panel").boundingBox())!;
    expect(grown).toBeLessThanOrEqual(main.height * 0.6 + 1);
    // 拖到的高度是下限：内容再多照样往上长，到主区 60% 为止（2026-11-10 之前拖过就定高，再也不随内容增高）。
    await input.fill(big);
    const full = (await input.boundingBox())!.height;
    expect(full).toBeGreaterThan(grown + 40);
    expect(full).toBeLessThanOrEqual(main.height * 0.6 + 1);
    await input.fill("");
    await expect.poll(async () => (await input.boundingBox())!.height).toBe(grown);
    await grip.dblclick();
    expect((await input.boundingBox())!.height).toBe(before);
  } finally {
    await cleanup();
  }
});

test('输入框附件：粘贴资源管理器复制的文件 = 文件卡片（图标、名字、大小、#1）+ 文字里的 #1 芯片；发送后 omp 收到内联的 @"路径"，路径从不进渲染进程', async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("approval");
  const dir = await mkdtemp(path.join(os.tmpdir(), "omp attach e2e-"));
  const file = path.join(dir, "报告 final.txt");
  await writeFile(file, "hello");
  const unlock = await lockClipboard();
  let savedClipboard: string | null = null;
  try {
    savedClipboard = await launched.app.evaluate(({ clipboard }) => clipboard.readText());
    const { page } = launched;
    const input = page.getByTestId("composer-input");
    await input.click();
    await input.pressSequentially("看 ");
    await copyFilesToClipboard([file]);
    await page.keyboard.press("Control+V");
    const card = page.getByTestId("attachment");
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute("data-kind", "file");
    await expect(card).toContainText("#1");
    await expect(card).toContainText("报告 final.txt");
    await expect(card).toContainText("5 B");
    await expect(input).toHaveValue(/#1\s报告/);
    // 渲染进程里没有路径：输入框、卡片、页面文字里都找不到目录名。
    expect(await page.locator("body").innerText()).not.toContain("omp attach e2e-");
    await input.pressSequentially("谢谢");
    await input.press("Enter");
    await expect(page.getByTestId("tsp-view")).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(async () => (await received()).filter((event) => String(event["text"]).includes('@"')).length)
      .toBe(1);
    const sent = String((await received()).find((event) => String(event["text"]).includes('@"'))!["text"]);
    expect(sent).toBe(`看 @"${file.replaceAll("\\", "/")}" 谢谢`);
  } finally {
    if (savedClipboard !== null)
      await launched.app
        .evaluate(({ clipboard }, text) => clipboard.writeText(text), savedClipboard)
        .catch(() => undefined);
    await unlock();
    await cleanup();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

// 提问的选项是一整句时被截成省略号，后半句看不到（2026-11-18 所有者截图）：选项名在单选圈和序号右边换行，圈和序号对齐第一行。
test("提问的长选项换行显示全文，不截断；单选圈和序号对齐第一行", async () => {
  test.setTimeout(90_000);
  const long =
    "从下一个 run 开始，让 PyTorch 显存按需分段分配（expandable_segments），预计能降到 17–18 GB。只改显存的分配方式，不改训练逻辑和超参数。";
  const work = await mkdtemp(path.join(os.tmpdir(), "omp ask long "));
  const fixture = path.join(work, "ask-long.jsonl");
  const recorded = await readFile(path.join(root, "fixtures", "tsp", "ask.jsonl"), "utf8");
  await writeFile(fixture, recorded.replaceAll(JSON.stringify("B 稳"), JSON.stringify(long)));
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 900, height: 800 });
    await sendFirst(page, "请用 ask 工具问我一个问题:三个选项 A 快 / B 稳 / C 省钱,只问这一个,然后等我回答。");
    const option = page.locator('[data-testid="tsp-view"] [data-id="t.q0/option:1"]');
    const label = option.locator(".tspi-item-label");
    await expect(label).toHaveText(long, { timeout: 30_000 });
    const fits = await label.evaluate((el) => {
      const box = el as unknown as { scrollWidth: number; clientWidth: number };
      return box.scrollWidth <= box.clientWidth;
    });
    expect(fits).toBe(true);
    const [labelBox, markBox] = [
      (await label.boundingBox())!,
      (await option.getByTestId("tspi-item-mark").boundingBox())!,
    ];
    // 换了行（高于一行），单选圈在第一行里、在名字左边。
    expect(labelBox.height).toBeGreaterThan(markBox.height * 2);
    expect(markBox.x + markBox.width).toBeLessThanOrEqual(labelBox.x);
    expect(markBox.y).toBeLessThan(labelBox.y + markBox.height);
    await expectNoOverflow(role(page, "omp.editor.ask"));
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("提问放不下时:dock 最多占满过程区,自己滚动,滚轮能滚到最后一个选项", async () => {
  test.setTimeout(90_000);
  const { launched, cleanup } = await start("ask");
  try {
    const { page } = launched;
    await sendFirst(page, "请用 ask 工具问我一个问题:三个选项 A 快 / B 稳 / C 省钱,只问这一个,然后等我回答。");
    await expect(role(page, "omp.editor.ask")).toBeVisible({ timeout: 30_000 });
    // 窗口压矮:提问对话框比整个过程区还高。
    await page.setViewportSize({ width: 900, height: 380 });
    const dock = page.locator('[data-testid="tsp-view"] .tsp-dock');
    const surface = page.locator('[data-testid="tsp-view"] .tsp-surface[data-mode="inline"]');
    const overflow = () =>
      dock.evaluate((el) => {
        const box = el as unknown as { scrollHeight: number; clientHeight: number };
        return box.scrollHeight - box.clientHeight;
      });
    await expect.poll(overflow).toBeGreaterThan(0);
    expect((await dock.boundingBox())!.height).toBeLessThanOrEqual((await surface.boundingBox())!.height + 1);
    const last = dock.locator(".tspi-item").last();
    await expect(last).not.toBeInViewport({ ratio: 1 });
    const box = (await dock.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 2000);
    await expect(last).toBeInViewport({ ratio: 1 });
  } finally {
    await cleanup();
  }
});

test("提问:选项是 omp 的列表,双击一项发 activate;提问期间 studio 输入框不能发送,omp 收到答案后继续", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("ask");
  try {
    const { page } = launched;
    await sendFirst(page, "请用 ask 工具问我一个问题:三个选项 A 快 / B 稳 / C 省钱,只问这一个,然后等我回答。");
    const option = page.locator('[data-testid="tsp-view"] [data-id="t.q0/option:1"]');
    await expect(option).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "needs_you");
    // 门由 omp 画在过程区里,studio 不再挂门槽;输入框在提问期间不能发送,但能打字。
    await expect(page.getByTestId("gate-slot")).toHaveCount(0);
    await expect(role(page, "omp.editor.ask")).toBeVisible();
    await expect(role(page, "omp.editor")).toHaveCount(0);
    // 提问对话框的标题就是这道题:开着时提问卡片头上不再写同一句(2026-10-29 仓库所有者:删掉重复的);门紧跟在对话下面。
    const question = "这个项目你最看重哪个方向?";
    const askHead = role(page, "omp.tool.ask").locator(".tsp-tool-head");
    await expect(role(page, "omp.editor.ask")).toContainText(question);
    await expect(askHead).toBeVisible();
    await expect(askHead).not.toContainText(question);
    await expect.poll(async () => Math.round((await dockLayout(page, "omp.editor.ask")).gap)).toBe(17);
    await page.getByTestId("composer-input").fill("先别发");
    // 运行中右下角只有停止键；按 Enter 也不发（字留在输入框里）。
    await expect(page.getByTestId("send-button")).toHaveCount(0);
    await page.getByTestId("composer-input").press("Enter");
    await expect(page.getByTestId("composer-input")).toHaveValue("先别发");
    await page.getByTestId("composer-input").fill("");
    await option.dblclick();
    await expect(option).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    // 答完、对话框没了:卡片头上又写着这道题。
    await expect(askHead).toContainText(question);
    expect((await received()).filter((event) => event["ev"] === "activate")).toEqual([
      expect.objectContaining({ ev: "activate", id: "t.q0", item: "t.q0/option:1" }),
    ]);
    // 提问被撤掉后焦点回到 studio 输入框。
    await expect(page.getByTestId("composer-input")).toBeFocused();
  } finally {
    await cleanup();
  }
});

test("多题提问(omp 18.12.5 录制):多选题点高亮项是勾选不跳页;Review 页没有 list 也由对话框接键盘(Enter 写给 omp);按钮是真按钮,点 Submit 提交", async () => {
  test.setTimeout(90_000);
  const { launched, received, receivedKeys, cleanup } = await start("ask-multi");
  try {
    const { page } = launched;
    const prompt = recordedUserEvents(loadTspFixture("ask-multi")).find((entry) => entry.event["ev"] === "send")!.event[
      "text"
    ] as string;
    await sendFirst(page, prompt);
    const item = (id: string) => page.locator(`[data-testid="tsp-view"] [data-id="${id}"]`);
    await expect(item("s.q0/option:1")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "needs_you");
    // 底栏是真按钮。
    await expect(item("s.actions/submit")).toHaveJSProperty("tagName", "BUTTON");
    // 按钮里的快捷键是尾随小字、写 Windows 键名（不是 ⏎ ⌥ 这类符号）；门有外框；单选题的选项带单选圈。
    await expect(item("s.actions/submit")).toContainText("Enter");
    await expect(item("s.actions/hide")).toContainText("Alt+H");
    await expect(role(page, "omp.editor.ask")).toHaveCSS("border-top-width", "1px");
    await expect(item("s.q0/option:1").locator("input.ui-radio")).toHaveCount(1);
    // 单选:点没高亮的一项 = select(omp 直接作答并跳页)。
    await item("s.q0/option:1").click();
    // 多选:点已高亮的第一项(Logging)= select(勾选),不是 activate;Cache 同理。
    await expect(item("s.q1/option:0")).toHaveAttribute("data-role", "omp.ask.check", { timeout: 30_000 });
    await item("s.q1/option:0").click();
    await expect(item("s.q1/option:0").getByTestId("tspi-item-mark")).toBeChecked();
    await item("s.q1/option:2").click();
    await expect(item("s.q1/option:2").getByTestId("tspi-item-mark")).toBeChecked();
    // Next 按钮发 action submit,翻到第三题。
    await item("s.actions/submit").click();
    await item("s.q2/option:1").click();
    // Review 页:没有 list;焦点由对话框根节点拿着,Enter 写给 omp。
    await expect(role(page, "omp.ask.answers")).toBeVisible({ timeout: 30_000 });
    await expect(role(page, "omp.editor.ask")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(receivedKeys).toContain("\r");
    // 点 Submit 按钮提交,对话框消失,任务回到空闲。
    await item("s.actions/submit").click();
    await expect(role(page, "omp.editor.ask")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    expect(await received()).toEqual([
      expect.objectContaining({ ev: "send" }),
      { ev: "select", sf: "s:1", id: "s.q0", item: "s.q0/option:1" },
      { ev: "select", sf: "s:1", id: "s.q1", item: "s.q1/option:0" },
      { ev: "select", sf: "s:1", id: "s.q1", item: "s.q1/option:2" },
      { ev: "action", sf: "s:1", id: "s.actions/submit", act: "submit" },
      { ev: "select", sf: "s:1", id: "s.q2", item: "s.q2/option:1" },
      { ev: "action", sf: "s:1", id: "s.actions/submit", act: "submit" },
    ]);
  } finally {
    await cleanup();
  }
});

/** 录制里 studio 发的第一句话（假 omp 只认逐字相同的 send）。 */
const recordedPrompt = (fixture: string): string =>
  recordedUserEvents(loadTspFixture(fixture)).find((entry) => entry.event["ev"] === "send")!.event["text"] as string;

test("提问(omp 18.18.6 录制,声明了 button):底栏按钮是 button 节点,画成真按钮、带快捷键小字;点选项再点 Submit 发 action submit", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("button-ask");
  try {
    const { page } = launched;
    await sendFirst(page, recordedPrompt("button-ask"));
    const item = (id: string) => page.locator(`[data-testid="tsp-view"] [data-id="${id}"]`);
    const submit = item("t.actions/submit");
    await expect(submit).toBeVisible({ timeout: 30_000 });
    await expect(submit).toHaveJSProperty("tagName", "BUTTON");
    await expect(submit).toContainText("Submit");
    await expect(submit).toContainText("Enter");
    await expect(submit).toHaveAttribute("data-variant", "primary");
    await expect(item("t.actions/hide")).toContainText("Alt+H");
    // omp.btn 一律 sm（omp 不给 size）。
    await expect(submit).toHaveAttribute("data-size", "sm");
    await item("t.body0/0/s0/0/f0/o1").click();
    await submit.click();
    await expect(role(page, "omp.editor.ask")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    expect(await received()).toEqual([
      expect.objectContaining({ ev: "send" }),
      { ev: "select", sf: "s:1", id: "t.body0/0/s0/0/f0", item: "t.body0/0/s0/0/f0/o1" },
      { ev: "action", sf: "s:1", id: "t.actions/submit", act: "submit" },
    ]);
  } finally {
    await cleanup();
  }
});

test("审批(omp 18.18.6 录制,声明了 button):Deny / Approve 不画,Details 是真按钮且和标题同一行,点了发 action expand;Ctrl+Enter 发出门上的批准 action", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("button-approval");
  try {
    const { page } = launched;
    await sendFirst(page, recordedPrompt("button-approval"));
    const gate = role(page, "omp.editor.ask.approval");
    await expect(gate).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "needs_you");
    await expect(gate.locator('[data-id="t.actions/approve"], [data-id="t.actions/deny"]')).toHaveCount(0);
    const details = gate.locator('[data-id="t.actions/expand"]');
    await expect(details).toHaveJSProperty("tagName", "BUTTON");
    await expect(details).toContainText("Ctrl+O");
    const title = (await gate.locator('[data-role="omp.approval.title"]').boundingBox())!;
    const box = (await details.boundingBox())!;
    expect(Math.abs(title.y + title.height / 2 - (box.y + box.height / 2))).toBeLessThan(2);
    expect(box.x).toBeGreaterThan(title.x + title.width);
    await details.click();
    await expect(details).toContainText("Less");
    // 点按钮不抢焦点：键盘还在输入框，Ctrl+Enter 照常批准。
    await expect(page.getByTestId("composer-input")).toBeFocused();
    await page.getByTestId("composer-input").press("Control+Enter");
    await expect(gate).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    expect((await received()).filter((event) => event["ev"] === "action")).toEqual([
      { ev: "action", sf: "s:1", id: "t.actions/expand", act: "expand" },
      { ev: "action", sf: "s:1", id: "t.actions/approve", act: "approve" },
    ]);
  } finally {
    await cleanup();
  }
});

test("bash 命令区(omp 18.18.6 录制,声明了 shell):按 omp 的行画 Pseudo,运行中只有一行标 ▶;第一行右端 Pseudo | Raw,点 Raw 发 shell-viz 动作、omp 回来后是原命令;折叠块点开;复制命令照旧;窄窗不越界", async () => {
  test.setTimeout(120_000);
  // 原速回放：for 循环跑着的几帧（▶ 在 sleep 那一行）要留得住，断言才看得到。
  const { launched, received, cleanup } = await start("shell-bash", {}, 1);
  try {
    const { page } = launched;
    await sendFirst(page, recordedPrompt("shell-bash"));
    const shells = role(page, "omp.tool.bash.command");
    await expect(shells.first()).toBeVisible({ timeout: 30_000 });
    await expect(shells.first()).toHaveClass(/\btsp-shell\b/);
    // 运行中：只有正在执行的那一行标 ▶（data-active），同一张卡上其余的行淡化。
    const active = page.locator('[data-testid="tsp-view"] .tsp-shell [data-active]');
    await expect(active).toHaveCount(1, { timeout: 30_000 });
    await expect(active.locator(".tsp-sh-gut")).toHaveText("▶");
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 60_000 });
    await expect(active).toHaveCount(0);
    await expect(shells).toHaveCount(4);
    const first = shells.first();
    const rows = first.locator(".tsp-sh-ln");
    await expect(rows.first()).toContainText("curl -s --max-time 8 https://example.com → grep");
    await expect(first.locator('.tsp-sh-ln[data-depth="1"]')).toHaveCount(2);
    // 重定向是药丸；omp 给的片段带前导空格（" >count.txt"），空格不包进底色（折行时不多出一截空药丸）。
    await expect(rows.first().locator(".tsp-sh-seg[data-pill]")).toHaveJSProperty("textContent", ">count.txt");
    // effects 图标中性灰，悬停是 omp 的说明。
    await expect(rows.first().locator(".tsp-sh-fx").first()).toHaveAttribute("title", /^network: curl → example\.com/);
    // Raw / Pseudo 常显在第一行右端，当前是 omp 的默认 Pseudo。
    const raw = rows.first().locator('.tsp-sh-view [data-view="raw"]');
    const pseudo = rows.first().locator('.tsp-sh-view [data-view="pseudo"]');
    await expect(raw).toBeVisible();
    await expect(pseudo).toHaveAttribute("aria-checked", "true");
    await raw.click();
    await expect(rows).toHaveCount(1);
    // 正文片段（不含 effects 图标和行尾的 meta）就是原命令。
    await expect
      .poll(async () => (await rows.first().locator(".tsp-sh-piece").allTextContents()).join(""))
      .toBe("curl -s --max-time 8 https://example.com | grep -c html > count.txt && cat count.txt && rm -f count.txt");
    await expect(raw).toHaveAttribute("aria-checked", "true");
    await pseudo.click();
    await expect(rows).toHaveCount(3);
    // 下一张（失败的管道）：× 每个失败的命令一个，exit 1 跟在行尾。
    const failed = shells.nth(1);
    await expect(failed.locator(".tsp-sh-fail")).toHaveCount(2);
    await expect(failed.locator(".tsp-sh-meta[data-fail]")).toHaveText("exit 1");
    // 录制里接着切了第二、三张卡的视图，照做一遍，假 omp 才往下放。
    for (const card of [failed, shells.nth(2)]) {
      await card.locator('[data-view="raw"]').click();
      await expect(card.locator('[data-view="raw"]')).toHaveAttribute("aria-checked", "true");
      await card.locator('[data-view="pseudo"]').click();
      await expect(card.locator('[data-view="pseudo"]')).toHaveAttribute("aria-checked", "true");
    }
    // for 循环的 "+1 more" 折叠块：悬停是全文，点了发 expand，omp 回来展开。
    const fold = shells.nth(2).locator(".tsp-sh-fold");
    await expect(fold).toHaveText("+1 more");
    await expect(fold).toHaveAttribute("title", "1\n2\n3");
    await fold.click();
    await expect(shells.nth(2).locator(".tsp-sh-ln").first()).toContainText('for i in ["1", "2", "3"]:');
    expect((await received()).filter((event) => event["ev"] === "action")).toEqual(
      [
        ["s", "view:raw"],
        ["s", "view:pseudo"],
        ["u", "view:raw"],
        ["u", "view:pseudo"],
        ["w", "view:raw"],
        ["w", "view:pseudo"],
        ["w", "expand:0:0:2"],
      ].map(([card, value]) => ({ ev: "action", sf: "s:1", id: `${card}.run/input`, act: "shell-viz", value })),
    );
    // 复制命令读的是卡片头的 command，和命令区画成什么无关。
    const unlock = await lockClipboard();
    try {
      const head = role(page, "omp.tool.bash").first().locator(".tsp-tool-head");
      await head.hover();
      await head.getByRole("button", { name: "Copy command" }).click();
      await expect
        .poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10_000 })
        .toBe(
          "curl -s --max-time 8 https://example.com | grep -c html > count.txt && cat count.txt && rm -f count.txt",
        );
    } finally {
      await unlock();
    }
    await page.setViewportSize({ width: 900, height: 800 });
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await expectNoOverflow(page.getByTestId("tsp-view"));
    }
  } finally {
    await cleanup();
  }
});

// omp 18.20.0，使用本地假模型返回含两个文本字段的 HTML 表单；每个按键后保留真实回帧。
test("提问文本框:一次退格或 Delete 只删一个字符,数字和输入法文字只发送一次,选区删除不额外发键", async () => {
  const { launched, received, receivedKeys, cleanup } = await start("ask-input");
  try {
    const { page } = launched;
    await sendFirst(page, "Show the test form.");
    const field = page.locator('[data-testid="tsp-view"] [data-id="u"] textarea');
    await expect(field).toHaveValue("1234");
    await expect(field).toBeFocused();
    // 点击文字末尾，按鼠标路径报告光标位置。
    await field.click();
    await expect.poll(async () => (await received(["edit"])).filter((event) => event["ev"] === "edit").length).toBe(1);
    const before = (await receivedKeys()).join("").length;
    const keys = async () => (await receivedKeys()).join("").slice(before);
    await field.press("Backspace");
    await expect(field).toHaveValue("123");
    await expect.poll(keys).toBe("\x7f");
    await field.press("ArrowLeft");
    await expect
      .poll(() => field.evaluate((el) => (el as unknown as { selectionStart: number }).selectionStart))
      .toBe(2);
    await field.press("Delete");
    await expect(field).toHaveValue("12");
    await expect.poll(keys).toBe("\x7f\x1b[D\x1b[3~");
    await field.press("7");
    await expect(field).toHaveValue("127");
    await expect.poll(keys).toBe("\x7f\x1b[D\x1b[3~7");
    await field.press("Control+a");
    await field.press("Backspace");
    await expect(field).toHaveValue("");
    expect(await keys()).toBe("\x7f\x1b[D\x1b[3~7");
    const cdp = await page.context().newCDPSession(page);
    try {
      const digit = { key: "5", code: "Digit5", windowsVirtualKeyCode: 53, nativeVirtualKeyCode: 53 };
      await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...digit });
      await cdp.send("Input.insertText", { text: "5" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...digit });
    } finally {
      await cdp.detach();
    }
    await expect(field).toHaveValue("5");
    await expect.poll(keys).toBe("\x7f\x1b[D\x1b[3~75");
    expect(await received(["edit"])).toEqual(
      recordedUserEvents(loadTspFixture("ask-input")).map((entry) => entry.event),
    );
  } finally {
    await cleanup();
  }
});

test("提问(omp 18.18.3 录制):选项前有序号,按数字选第 N 项(omp 不认数字键,studio 换成 select);选 Other… 后 omp 加一个带焦点的输入框,键盘直接进去,打字写给 omp(每个字只写一次,输入法英文模式也是);Enter 收起", async () => {
  const { launched, received, receivedKeys, cleanup } = await start("ask-other");
  try {
    const { page } = launched;
    const prompt = recordedUserEvents(loadTspFixture("ask-other")).find((entry) => entry.event["ev"] === "send")!.event[
      "text"
    ] as string;
    await sendFirst(page, prompt);
    const item = (id: string) => page.locator(`[data-testid="tsp-view"] [data-id="${id}"]`);
    const other = item("s.form/s0/0/f0/other");
    await expect(other).toBeVisible({ timeout: 30_000 });
    // 每个选项标出 1–4;刚从输入框发出消息,键盘在对话框根节点上,按 4 = 点第四项 Other…(发 select,不把 "4" 写给 omp)。
    await expect(page.getByTestId("tspi-item-n")).toHaveText(["1", "2", "3", "4"]);
    await expect(role(page, "omp.editor.ask")).toBeFocused();
    await page.keyboard.press("4");
    // omp 回 add input t + focus t:不用再点,输入框直接有键盘。
    const field = item("t").locator("textarea");
    await expect(field).toBeFocused();
    expect((await receivedKeys()).join("")).not.toContain("4");
    const before = (await receivedKeys()).length;
    await page.keyboard.type("purple");
    await expect.poll(async () => (await receivedKeys()).slice(before).join("")).toBe("purple");
    await expect(other).toContainText("Other: purple");
    // Windows 输入法英文模式:keydown 是真实字母(keyCode 不是 229)、自己不产生字符,文字由输入法另外提交(beforeinput insertText)。
    // 以前 keydown 和 beforeinput 各写一次,fork 变成 ffoorrkk;现在只写一个 f。
    const cdp = await page.context().newCDPSession(page);
    const keyF = { key: "f", code: "KeyF", windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70 };
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...keyF });
    await cdp.send("Input.insertText", { text: "f" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...keyF });
    await cdp.detach();
    await expect.poll(async () => (await receivedKeys()).slice(before).join("")).toBe("purplef");
    await page.keyboard.press("Enter");
    await expect.poll(receivedKeys).toContain("\r");
    await expect(item("t")).toHaveCount(0);
    expect(await received()).toEqual([
      expect.objectContaining({ ev: "send" }),
      { ev: "select", sf: "s:1", id: "s.form/s0/0/f0", item: "s.form/s0/0/f0/other" },
    ]);
  } finally {
    await cleanup();
  }
});

test("提问(omp 19.2.1 录制):提问卡在对话区里;点单选项只选中,点折起的题打开它,多选点两项,文字题打字,Submit 交卷后卡片撤掉", async () => {
  const { launched, received, receivedKeys, cleanup } = await start("ask-19");
  try {
    const { page } = launched;
    const prompt = recordedUserEvents(loadTspFixture("ask-19")).find((entry) => entry.event["ev"] === "send")!.event[
      "text"
    ] as string;
    await sendFirst(page, prompt);
    const node = (id: string) => page.locator(`[data-testid="tsp-view"] [data-id="${id}"]`);
    const card = role(page, "omp.ask.card");
    await expect(card).toBeVisible({ timeout: 30_000 });
    await node("main/6/body/g0/q0/f0/o1").click();
    await node("main/6/body/g1").click();
    await node("main/6/body/g1/q1/f1/o1").click();
    await node("main/6/body/g1/q1/f1/o0").click();
    await node("main/6/body/g2").click();
    const field = node("main/6/body/g2/q2/1").locator("textarea, input");
    await field.click();
    await page.keyboard.type("neo");
    await expect.poll(async () => (await receivedKeys()).join("")).toContain("neo");
    await node("main/6/actions/submit").click();
    await expect(card).toHaveCount(0, { timeout: 30_000 });
    expect((await received()).slice(1)).toEqual([
      { ev: "select", sf: "s:1", id: "main/6/body/g0/q0/f0", item: "main/6/body/g0/q0/f0/o1" },
      { ev: "action", sf: "s:1", id: "main/6/body/g1", act: "open:1" },
      { ev: "select", sf: "s:1", id: "main/6/body/g1/q1/f1", item: "main/6/body/g1/q1/f1/o1" },
      { ev: "select", sf: "s:1", id: "main/6/body/g1/q1/f1", item: "main/6/body/g1/q1/f1/o0" },
      { ev: "action", sf: "s:1", id: "main/6/body/g2", act: "open:2" },
      { ev: "action", sf: "s:1", id: "main/6/actions/submit", act: "submit" },
    ]);
  } finally {
    await cleanup();
  }
});

test("布局过渡(提问卡的 transition: layout,omp 19.2.1 录制):打开折起的题,带 motionKey 的题滑到新位置;减少动效时不动", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("ask-19");
  try {
    const { page } = launched;
    const prompt = recordedUserEvents(loadTspFixture("ask-19")).find((entry) => entry.event["ev"] === "send")!.event[
      "text"
    ] as string;
    await sendFirst(page, prompt);
    const node = (id: string) => page.locator(`[data-testid="tsp-view"] [data-id="${id}"]`);
    await expect(role(page, "omp.ask.card")).toBeVisible({ timeout: 30_000 });
    // 记下 FLIP 动画落在哪些 motionKey 上(Element.animate 的调用)。
    await page.evaluate(`(() => {
      window.__motion = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const key = this.getAttribute("data-motion-key");
        if (key !== null) window.__motion.push(key + ":" + Object.keys(frames[0] ?? {}).sort().join(","));
        return animate.call(this, frames, options);
      };
    })()`);
    const motion = () => page.evaluate(`window.__motion.splice(0)`) as Promise<string[]>;
    // 假 omp 按录制的顺序回放:先照录制答第一题。
    await node("main/6/body/g0/q0/f0/o1").click();
    await node("main/6/body/g1").click();
    await expect(node("main/6/body/g1/q1/f1/o0")).toBeVisible();
    await expect.poll(motion).toEqual(expect.arrayContaining([expect.stringMatching(/^g1:.*transform/)]));
    // 动画放完,残影都删掉了,带 data-id 的节点只有一份。
    await expect(page.locator("[data-motion-ghost]")).toHaveCount(0);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await node("main/6/body/g1/q1/f1/o1").click();
    await node("main/6/body/g1/q1/f1/o0").click();
    await motion();
    await node("main/6/body/g2").click();
    await expect(node("main/6/body/g2/q2/1")).toBeVisible();
    // 打开的题换了一份节点(g2 出现、g1 收起),这一帧之后不该有任何过渡动画。
    await expect(node("main/6/body/g1/q1/f1/o0")).toHaveCount(0);
    expect(await motion()).toEqual([]);
  } finally {
    await cleanup();
  }
});

test("提问的 <booldeck>(omp 19.8.2 录制,omp.swipe.*):卡片叠在一起,戳记平时不显示;拖不到阈值弹回,往右扔出去发 yes,按钮答完,Submit 交卷", async () => {
  test.setTimeout(120_000);
  // 2026-12-19 仓库所有者反馈:下一张和当前这张上下排开,每张下面平铺着"做 / 不做 / Skip"三个戳记。
  const { launched, received, cleanup } = await start("ask-booldeck");
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 1000, height: 700 });
    await sendFirst(page, "Ask me which findings to fix.");
    const deck = "main/6/body/deck";
    const node = (id: string) => page.locator(`[data-testid="tsp-view"] [data-id="${id}"]`);
    const current = node(`${deck}/k0`);
    await expect(current).toBeVisible({ timeout: 30_000 });
    const opacity = (id: string) =>
      node(id).evaluate((el) => Number((globalThis as unknown as PageStyle).getComputedStyle(el).opacity));
    expect(await opacity(`${deck}/k0/yes`)).toBe(0);
    expect(await opacity(`${deck}/k0/no`)).toBe(0);
    const box = (await current.boundingBox())!;
    const next = (await node(`${deck}/k1`).boundingBox())!;
    expect(Math.abs(next.y - box.y)).toBeLessThan(box.height / 4);
    await expect(node(`${deck}/k1/copy/k1.0`)).toBeHidden();

    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 40, cy, { steps: 5 });
    await page.mouse.up();
    await expect(current).not.toHaveAttribute("data-swiping");
    expect((await received()).slice(1)).toEqual([]);

    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 300, cy, { steps: 10 });
    expect(await opacity(`${deck}/k0/yes`)).toBe(1);
    expect(await opacity(`${deck}/k0/no`)).toBe(0);
    await page.mouse.up();
    await expect(node(`${deck}/k1`)).toHaveAttribute("data-role", "omp.swipe.card", { timeout: 30_000 });
    await node("main/6/body/buttons/no").click();
    await expect(node(`${deck}/done`)).toBeVisible({ timeout: 30_000 });
    await node("main/6/actions/submit").click();
    await expect(role(page, "omp.ask.card")).toHaveCount(0, { timeout: 30_000 });
    expect((await received()).slice(1)).toEqual([
      { ev: "action", sf: "s:1", id: `${deck}/k0`, act: "yes" },
      { ev: "action", sf: "s:1", id: "main/6/body/buttons/no", act: "no" },
      { ev: "action", sf: "s:1", id: "main/6/actions/submit", act: "submit" },
    ]);
  } finally {
    await cleanup();
  }
});

test("过程卡片:diff 的上下文行和增删行一样是一行(行号在左、文字在右),代码长行折行不出横向滚动条", async () => {
  test.setTimeout(90_000);
  // cards = approval 的录制,最后一帧多加了一张 edit 卡(diff,含空行和长行上下文)和一张 eval 卡(长代码行 + 输出 + 底栏)。
  const { launched, cleanup } = await start("cards");
  try {
    const { page } = launched;
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    const gate = role(page, "omp.editor.ask.approval");
    await expect(gate).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("composer-input").press("Control+Enter");
    const edit = role(page, "omp.tool.edit");
    await expect(edit).toBeVisible({ timeout: 30_000 });
    // 上下文行(第 8 行是长段落):行号和文字同一行开始,文字不掉到行号下面。
    const ctx = edit.locator('.tsp-dl[data-kind="ctx"]').nth(1);
    const [gutter, text] = await Promise.all([
      ctx.locator(".tsp-dg").first().boundingBox(),
      ctx.locator(".tsp-dt").boundingBox(),
    ]);
    expect(text!.y).toBe(gutter!.y);
    expect(text!.x).toBeGreaterThan(gutter!.x + gutter!.width);
    // 过程区的文字是 omp 原样的英文,中文界面也一样(不走 i18n)。
    await expect(edit.locator(".tsp-dsep")).toContainText("unchanged lines");
    // eval 的长代码行折行,代码块不能横向滚动。
    const code = role(page, "omp.tool.eval").locator(".tsp-code-body").first();
    await expect(code).toBeVisible();
    const overflow = await code.evaluate((el) => {
      const box = el as unknown as { scrollWidth: number; clientWidth: number };
      return box.scrollWidth - box.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    await edit.scrollIntoViewIfNeeded();
  } finally {
    await cleanup();
  }
});

test("设置「工具调用只显示标题」：折叠着的工具卡不画输出预览、头上带命令那一行，点开才有；关掉后照 omp 的预览画", async () => {
  // cards 录制里 bash 卡是 omp 给的 collapsed:true + preview "children"（默认画命令和输出尾部）。
  const { launched, cleanup } = await start("cards");
  try {
    const { page } = launched;
    await page.evaluate(() => globalThis.studio.setToolHeadsOnly(true));
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    await expect(role(page, "omp.editor.ask.approval")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("composer-input").press("Control+Enter");
    const bash = role(page, "omp.tool.bash");
    const head = bash.locator(".tsp-tool-head");
    await expect(head).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    await expect(bash.locator(".tsp-tool-body")).toHaveCount(0);
    // omp 的 bash 卡没有 target，命令只在 body 里：body 藏了，头上补命令那一行。
    await expect(head.locator(".tsp-tool-target")).toHaveText('python -c "print(1+1)"');
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(head.locator(".tsp-tool-target")).toHaveCount(0);
    await expect(bash.locator('[data-role="omp.tool.bash.output"]')).toBeVisible();
    await head.click();
    await expect(bash.locator(".tsp-tool-body")).toHaveCount(0);
    await page.evaluate(() => globalThis.studio.setToolHeadsOnly(false));
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(head.locator(".tsp-tool-target")).toHaveCount(0);
    await expect(bash.locator('[data-role="omp.tool.bash.output"]')).toBeVisible();
  } finally {
    await cleanup();
  }
});

test("连续的工具调用合成一组：跑完收成一行组头（每种工具的图标和目标、整组用时、✓，悬停每张卡一行）；点开 / 收起；Ctrl+O 跟着 omp 报的展开状态全部展开 / 收起；设置关掉照 omp 一张张画", async () => {
  // cards-expand：cards 录制（同一条消息里 bash（要批准）、edit、eval 三张卡连着，后面是回答），跑完后每次 Ctrl+O
  // omp 回 "Tool output expansion: enabled / disabled" 状态行、把卡片的 collapsed 翻过来（omp 18.18.1 实测的样子）。
  const { launched, cleanup } = await start("cards-expand");
  try {
    const { page } = launched;
    await page.evaluate(() => globalThis.studio.setGroupToolCalls(true));
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    await expect(role(page, "omp.editor.ask.approval")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("composer-input").press("Control+Enter");
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    const head = page.getByTestId("tsp-tool-run");
    await expect(head).toHaveCount(1);
    await expect(head).toHaveAttribute("data-count", "3");
    // 每种工具一个图标 + 它的目标（没有目标、只调用一次的不写字），后面是三张卡 omp 报的 took 之和（10399 + 420 + 113000 ms）；`3 tool calls` 只给读屏。
    await expect(head.locator(".tsp-run-kind")).toHaveText([
      "",
      "docs\\content\\docs\\progress\\pending-test.zh-CN.mdx",
      "",
    ]);
    await expect(head.locator(".tsp-run-kind .tsp-ico")).toHaveCount(3);
    await expect(head.locator(".tsp-run-took")).toHaveText("· 2m3s");
    await expect(head).not.toContainText("tool calls");
    await expect(head).toHaveAttribute("aria-label", "3 tool calls");
    await expect(head).toHaveAttribute(
      "title",
      "Bash · 10.4s\nEdit docs\\content\\docs\\progress\\pending-test.zh-CN.mdx · 420ms\nPushing and deploying · 1m53s",
    );
    // 跑完收起：组员不画，回答照常在下面。
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(role(page, "omp.tool.bash")).toHaveCount(0);
    await expect(role(page, "omp.tool.eval")).toHaveCount(0);
    await expect(role(page, "omp.assistant").last()).toBeVisible();
    // 组头不铺底色，第一个工具图标在回答左边线上。
    const headBox = (await head.boundingBox())!;
    const kindLeft = (await head.locator(".tsp-run-kind").first().boundingBox())!.x;
    const answerLeft = (await role(page, "omp.assistant").locator(".md-block").last().boundingBox())!.x;
    expect(Math.round(kindLeft)).toBe(Math.round(answerLeft));
    expect(headBox.height).toBeLessThan(40);
    // 点开：三张卡都在组头下面，每张完成的卡都有常驻的 ✓。
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    for (const name of ["omp.tool.bash", "omp.tool.edit", "omp.tool.eval"])
      await expect(role(page, name)).toBeVisible();
    // 卡片在组头下面（对话吸底时展开照常保持贴底，组头跟着往上走，所以按展开后的位置比）。
    expect((await role(page, "omp.tool.bash").boundingBox())!.y).toBeGreaterThan((await head.boundingBox())!.y);
    await expect(role(page, "omp.tool.bash").getByTestId("tsp-tool-check")).toBeVisible();
    // 键盘：Enter 收起。
    await head.focus();
    await page.keyboard.press("Enter");
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(role(page, "omp.tool.bash")).toHaveCount(0);
    // Ctrl+O（焦点在输入框）：omp 报展开后组全部展开（用户刚才点的作废），omp 的卡片也展开着；再按收起。
    await page.getByTestId("composer-input").press("Control+o");
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(role(page, "omp.tool.bash")).toBeVisible();
    await expect(role(page, "omp.tool.bash").locator(".tsp-tool-head")).toHaveAttribute("aria-expanded", "true");
    await page.getByTestId("composer-input").press("Control+o");
    await expect(head).toHaveAttribute("aria-expanded", "false");
    // 设置关掉：没有组头，三张卡照 omp 一张张画。
    await page.evaluate(() => globalThis.studio.setGroupToolCalls(false));
    await expect(head).toHaveCount(0);
    await expect(role(page, "omp.tool.bash")).toBeVisible();
    await expect(role(page, "omp.tool.eval")).toBeVisible();
  } finally {
    await cleanup();
  }
});

test("连续的工具调用合成一组（默认开）：还在跑的那一组展开着，一轮跑完收起", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("task");
  try {
    const { page } = launched;
    await page.evaluate(() => globalThis.studio.setGroupToolCalls(true));
    await sendFirst(page, TASK_PROMPT);
    const row = page.getByTestId("task-row").first();
    await expect(row).toHaveAttribute("data-status", "running", { timeout: 20_000 });
    const heads = page.getByTestId("tsp-tool-run");
    // 第一组成形时还在往里加卡：展开，卡片照常看得见。
    await expect(heads.first()).toHaveAttribute("aria-expanded", "true", { timeout: 30_000 });
    await expect(row).toHaveAttribute("data-status", "running");
    await expect(role(page, "omp.tool.read").first()).toBeVisible();
    // 一轮跑完：两组都收起（task 录制切成 4 张、3 张两组，中间隔着等待卡）。
    await expect(row).toHaveAttribute("data-status", "idle", { timeout: 60_000 });
    await expect(heads).toHaveCount(2);
    for (const head of await heads.all()) await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(role(page, "omp.tool.wait").first()).toBeVisible();
  } finally {
    await cleanup();
  }
});

test("用户消息悬停:从气泡分步移向复制按钮的整条路上按钮都在,点击发出 copy-message;Tab 到按钮也显示", async () => {
  test.setTimeout(120_000);
  const { launched, received, cleanup } = await start("task");
  try {
    const { page } = launched;
    await sendFirst(page, TASK_PROMPT);
    await expect(role(page, "omp.turn.usage")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 20_000 });
    const bubble = role(page, "omp.user").first();
    const tools = role(page, "omp.user.tools").first();
    const copy = tools.locator('[data-id$="/copy"]');
    await bubble.scrollIntoViewIfNeeded();
    // 没悬停:按钮不显示。
    await page.mouse.move(1, 1);
    await expect(tools).toHaveCSS("opacity", "0");
    // 鼠标先进气泡正文,再一小步一小步移到按钮中心:每一步都要保持显示(间隙不能断开悬停)。
    const box = (await bubble.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(tools).toHaveCSS("opacity", "1");
    const target = (await copy.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const to = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
    const steps = 30;
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
      // evaluate 只把回调本身发进页面,所以 getComputedStyle 写在回调里;e2e 的类型检查没有 DOM 类型,经 globalThis 取。
      expect(await tools.evaluate((el) => (globalThis as unknown as PageStyle).getComputedStyle(el).opacity)).toBe("1");
    }
    await page.mouse.down();
    await page.mouse.up();
    await expect
      .poll(async () => (await received()).some((e) => e["ev"] === "action" && e["act"] === "copy-message"))
      .toBe(true);
    // 鼠标点过复制按钮后焦点留在它上面,但鼠标移走按钮行照样收起(只认键盘焦点)。
    await page.mouse.move(1, 1);
    await expect(tools).toHaveCSS("opacity", "0");
    // 键盘:Shift+Tab 离开、Tab 回到复制按钮,按钮行显示且有焦点;回车同样触发。
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(copy).toBeFocused();
    await expect(tools).toHaveCSS("opacity", "1");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await received()).filter((e) => e["ev"] === "action" && e["act"] === "copy-message").length)
      .toBe(2);
  } finally {
    await cleanup();
  }
});

test("用户气泡超过 12 行收起:露出前 12 行和 N more lines,悬停按钮行照常出来;点开看全,Show less 收回", async () => {
  // user-long:cards 录制里把用户消息换成 80 行(omp 原样回显发出的文字;单换行在 markdown 里并成一段,折行后仍远超 12 行)。
  const { launched, cleanup } = await start("user-long");
  try {
    const { page } = launched;
    await page.evaluate(() => globalThis.studio.setGroupToolCalls(true));
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    const bubble = role(page, "omp.user").first();
    await expect(bubble).toContainText("第 1 行", { timeout: 30_000 });
    // 气泡内边距只有一层：上下 --space-2-5（10）、左右 --space-3-5（14）。卡片正文自己的内边距曾叠在外面，四边都多出一截（2026-11-10 仓库所有者）。
    const text = (await bubble.locator(".md").first().boundingBox())!;
    const box = (await bubble.boundingBox())!;
    expect(Math.round(text.y - box.y)).toBe(10);
    expect(Math.round(text.x - box.x)).toBe(14);
    expect(Math.round(box.x + box.width - (text.x + text.width))).toBe(14);
    const more = bubble.locator(".tsp-more");
    await expect(more).toHaveText(/\d+ more lines/);
    const clamp = bubble.locator(".tsp-clamp");
    await expect(clamp).toHaveAttribute("data-on", "true");
    const shut = (await clamp.boundingBox())!.height;
    // 按正文的行高数行：收起时正好露 12 行正文，"N more lines" 的 N 是展开后多出来的行数（差一行以内）。
    const lh = await clamp
      .locator(".md")
      .first()
      .evaluate((el) => Number.parseFloat((globalThis as unknown as PageStyle).getComputedStyle(el).lineHeight));
    expect(Math.abs(shut - 12 * lh)).toBeLessThan(1);
    const hidden = Number(/(\d+) more lines/.exec((await more.textContent()) ?? "")![1]);
    // 悬停:按钮行在气泡上方出来;它不在收起的框里(框的渐隐遮罩会把框外的东西整个裁掉)。
    await bubble.hover();
    const tools = role(page, "omp.user.tools").first();
    await expect(tools).toHaveCSS("opacity", "1");
    expect((await tools.boundingBox())!.y).toBeLessThan((await bubble.boundingBox())!.y);
    await expect(clamp.locator('[data-role="omp.user.tools"]')).toHaveCount(0);
    await more.click();
    await expect(clamp).not.toHaveAttribute("data-on", "true");
    // 展开后比收起时（12 行）高出被藏的那几行。
    const open = (await clamp.boundingBox())!.height;
    expect(open).toBeGreaterThan(shut + 40);
    expect(Math.abs(Math.round((open - shut) / lh) - hidden)).toBeLessThanOrEqual(1);
    await bubble.getByRole("button", { name: "Show less" }).click();
    await expect(clamp).toHaveAttribute("data-on", "true");
  } finally {
    await cleanup();
  }
});

test("恢复会话:omp 不重发的每轮用量脚注补回;history.db 里有回顾也不补(omp 恢复时不重放)", async () => {
  test.setTimeout(120_000);
  // 假 omp 回放的是 omp 18.12.4 `--resume` 一个 3 轮会话的实录:旧对话重发了,但没有 omp.turn.usage / omp.recap。
  const agentDir = await mkdtemp(path.join(os.tmpdir(), "omp tsp resume agent "));
  const sessionFile = path.join(agentDir, "sessions", "--e2e--", "2026-10-20T01-17-16-019Z_resume.jsonl");
  await mkdir(path.dirname(sessionFile), { recursive: true });
  await copyFile(path.join(root, "fixtures", "tsp", "resume-session.jsonl"), sessionFile);
  // omp 的空闲回顾只进 agent 目录的 history.db(session_recaps;会话 id 是会话文件头里的 id),恢复时不重放;studio 也不补。
  const db = new DatabaseSync(path.join(agentDir, "history.db"));
  db.exec(
    "CREATE TABLE session_recaps (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, cwd TEXT NOT NULL, recap TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)))",
  );
  const insert = db.prepare("INSERT INTO session_recaps (session_id, cwd, recap, created_at) VALUES (?, ?, ?, ?)");
  insert.run("01a156e2-5573-752f-ae26-c89b4b0fd495", "E:/x", "目标是验证 calc.py。", 1_792_000_000);
  db.close();
  const { launched, cleanup } = await start("resume", {
    PI_CODING_AGENT_DIR: agentDir,
    FAKE_TSP_SESSION_FILE: sessionFile,
  });
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    // 侧栏的项目文件夹默认折叠,openTaskRow 先展开再点任务行。
    await openTaskRow(page);
    await expect(role(page, "omp.user")).toHaveCount(3, { timeout: 30_000 });
    // 每轮末尾补一行用量:3 行,按会话文件算(第 1 轮 11.2s · 2859 tok · $0.0019),和 omp 实时那行同格式(不到半分钱写 <$0.01)。
    const usage = page.locator('[data-testid="tsp-view"] [data-role="omp.turn.usage"][data-restored]');
    await expect(usage).toHaveCount(3);
    await expect(usage.nth(0)).toHaveText("11.2s · 2.9K tok · <$0.01 this turn");
    await expect(usage.nth(1)).toHaveText("47.5s · 2.8K tok · <$0.01 this turn");
    await expect(usage.nth(2)).toHaveText("4.7s · 1.1K tok · <$0.01 this turn");
    await expect(usage.nth(2)).toHaveAttribute("title", /^This turn: 4\.7s · 1,097 tokens \(838 in · 259 out\)/);
    // 悬停里补上这一轮的缓存命中率（缓存读取 56192 ÷ (838 + 56192) ≈ 98.5%）和回答完成的时刻（会话文件的 completedAt，本地时间）。
    await expect(usage.nth(2)).toHaveAttribute(
      "title",
      /\nCache hit rate 99%\nFinished \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/,
    );
    // 补的行在每轮最后一个助手消息里面(和 omp 实时的位置一样),不是游离在外。
    await expect(page.locator('[data-role="omp.assistant"] > [data-role="omp.turn.usage"]')).toHaveCount(3);
    // 补的行和 omp 画的一样以复制回答开头（issue #9：恢复的会话之前没有）：点击复制 markdown，右键可复制纯文本。
    const copy = usage.nth(0).locator('[data-role="omp.turn.copy"]');
    await expect(copy).toHaveCount(1);
    const clipboard = () => launched.app.evaluate(({ clipboard }) => clipboard.readText());
    await launched.app.evaluate(({ clipboard }) => clipboard.writeText(""));
    await copy.click();
    await expect.poll(clipboard).not.toBe("");
    const markdown = await clipboard();
    await launched.app.evaluate(({ clipboard }) => clipboard.writeText(""));
    await copy.click({ button: "right" });
    const items = page.getByRole("menuitem");
    await expect(items).toHaveText(["复制 Markdown", "复制纯文本"]);
    await items.nth(1).click();
    await expect.poll(clipboard).not.toBe("");
    const plain = await clipboard();
    // 第 1 轮的回答带粗体：markdown 原样，纯文本是渲染出来的字（记号去掉、正文还在）。Windows 剪贴板读回来是 \r\n。
    expect(markdown).toMatch(/^完成。(\r?\n){2}\*\*calc\.py\*\* — 新增/);
    expect(plain).toMatch(/^完成。(\r?\n)+calc\.py — 新增/);
    expect(plain).not.toContain("**");
    // 代码块：源码在，头上的语言名（python）不混进来。
    expect(plain).toContain("def mul(a,b):");
    expect(plain).not.toMatch(/^python\r?$/m);
    // 复制图标后面一直显示的"复制纯文本"按钮（issue #9 第二轮，2026-11-09）：不悬停、不右键，点它得到同一段纯文本；后面是分叉按钮。
    const plainButton = usage.nth(0).locator('[data-role="omp.turn.copy"] + [data-testid="tsp-answer-copy-plain"]');
    await expect(plainButton).toBeVisible();
    await expect(plainButton).toHaveAttribute("aria-label", "复制纯文本");
    await expect(plainButton.locator("+ [data-testid='tsp-answer-fork']")).toBeVisible();
    await launched.app.evaluate(({ clipboard }) => clipboard.writeText(""));
    await plainButton.click();
    await expect.poll(clipboard).toBe(plain);
    // 回顾:history.db 里有,omp 没发,对话里就没有。
    await expect(role(page, "omp.recap")).toHaveCount(0);
  } finally {
    await cleanup();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// omp 在一条助手消息结束（stop）之后可能不等用户、在同一轮里接着跑（计划模式提醒、目标续跑、插件的 follow-up：
// agent 署名的消息，`#scheduleAgentContinue`），会话文件里这一轮已经有了结算过的用量，omp 的用量行要到整轮结束才画。
// 补的用量行只给已经结束的轮：之前它挂在正在跑的这一轮最后一条助手消息下面，跟着新内容往下跳（"Thinking… 3.2s" 下面一行 32m56s）。
test("一轮还在跑（会话文件里这一轮已有结算过的用量）时不补用量行；跑完由 omp 自己画", async () => {
  test.setTimeout(90_000);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omp tsp running footer "));
  const sessionFile = path.join(scratch, "会话 文件.jsonl");
  const userAt = 1_793_300_000_000;
  const lines = [
    {
      type: "session",
      version: 3,
      id: "01a00000-0000-7000-8000-000000000001",
      timestamp: "2026-10-30T00:00:00.000Z",
      cwd: "E:\\work",
    },
    {
      type: "message",
      id: "a1",
      parentId: null,
      timestamp: "2026-10-30T00:00:00.000Z",
      message: { role: "user", content: [{ type: "text", text: "run it" }], attribution: "user", timestamp: userAt },
    },
    {
      type: "message",
      id: "a2",
      parentId: "a1",
      timestamp: "2026-10-30T00:00:05.000Z",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "first pass" }],
        stopReason: "stop",
        usage: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0, cost: { total: 0.5 } },
        duration: 5000,
        ttft: 1000,
        completedAt: userAt + 5000,
        timestamp: userAt + 100,
      },
    },
  ];
  await writeFile(sessionFile, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  const { launched, cleanup } = await start("approval", { FAKE_TSP_SESSION_FILE: sessionFile });
  try {
    const { page } = launched;
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    await expect(role(page, "omp.editor.ask.approval")).toBeVisible({ timeout: 30_000 });
    // 会话附加内容里这一轮确实有结算过的用量（有东西可补）；读到了，渲染进程挂载时那次读也已回来，补的用量行要出来也已经出来了。
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const taskId = (await globalThis.studio.listTasks())[0]!.id;
          return (await globalThis.studio.getTspSessionExtras(taskId)).turns.at(-1) !== null;
        }),
      )
      .toBe(true);
    const restored = page.locator('[data-testid="tsp-view"] [data-role="omp.turn.usage"][data-restored]');
    await expect(restored).toHaveCount(0);
    await page.getByTestId("composer-input").press("Control+Enter");
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    await expect(role(page, "omp.turn.usage")).toHaveCount(1);
    await expect(restored).toHaveCount(0);
    // omp 实时画的用量行：悬停里补上会话文件里这一轮的完成时刻（本地时间）。按页面里的时区算（测试进程的 Node 和 Chromium 认的时区可能不同）。
    const finished = await page.evaluate((at) => {
      const done = new Date(at);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${done.getFullYear()}/${pad(done.getMonth() + 1)}/${pad(done.getDate())} ${pad(done.getHours())}:${pad(done.getMinutes())}:${pad(done.getSeconds())}`;
    }, userAt + 5000);
    await expect(role(page, "omp.turn.usage")).toHaveAttribute("title", new RegExp(`\\nFinished ${finished}$`));
    // omp 自己的复制回答图标：右键是 studio 的两项菜单（复制 Markdown / 纯文本）。
    await role(page, "omp.turn.usage").locator('[data-role="omp.turn.copy"]').click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["复制 Markdown", "复制纯文本"]);
    await page.keyboard.press("Escape");
  } finally {
    await cleanup();
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// 压缩过的会话：omp 删掉旧的用户消息和回答（compact-ok.jsonl 第 784 帧），文档里的轮比会话文件少。用量行按末尾对齐、
// token 数和 omp 的悬停对上才补缓存命中率和完成时刻（2026-11-10 之前要求轮数相等，压缩过的会话一条都不补）。
test("压缩过的会话：文档里只剩最后几轮，omp 实时画的用量行悬停照样补缓存命中率（按末尾对齐、token 数对上）", async () => {
  test.setTimeout(90_000);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omp tsp compacted footer "));
  const sessionFile = path.join(scratch, "会话 文件.jsonl");
  const userAt = 1_793_300_000_000;
  const user = (id: string, parentId: string | null, at: number) => ({
    type: "message",
    id,
    parentId,
    timestamp: new Date(at).toISOString(),
    message: { role: "user", content: [{ type: "text", text: "run it" }], attribution: "user", timestamp: at },
  });
  const assistant = (id: string, parentId: string, at: number, usage: Record<string, unknown>) => ({
    type: "message",
    id,
    parentId,
    timestamp: new Date(at).toISOString(),
    message: { role: "assistant", content: [{ type: "text", text: "ok" }], stopReason: "stop", usage, completedAt: at },
  });
  const lines = [
    {
      type: "session",
      version: 3,
      id: "01a00000-0000-7000-8000-000000000002",
      timestamp: "2026-10-30T00:00:00.000Z",
      cwd: "E:\\work",
    },
    // 压缩前的一轮：文档里已经没有了。
    user("a1", null, userAt - 60_000),
    assistant("a2", "a1", userAt - 55_000, { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } }),
    // 录制里这一轮的悬停是 "728 tokens (531 in · 197 out)"：input + cacheWrite = 531。命中率 4000 ÷ (500 + 4000 + 31) = 88%。
    user("a3", "a2", userAt),
    assistant("a4", "a3", userAt + 13_000, {
      input: 500,
      output: 197,
      cacheRead: 4000,
      cacheWrite: 31,
      cost: { total: 0 },
    }),
  ];
  await writeFile(sessionFile, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  const { launched, cleanup } = await start("approval", { FAKE_TSP_SESSION_FILE: sessionFile });
  try {
    const { page } = launched;
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    await expect(role(page, "omp.editor.ask.approval")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("composer-input").press("Control+Enter");
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    await expect(role(page, "omp.turn.usage")).toHaveCount(1);
    await expect(role(page, "omp.turn.usage")).toHaveAttribute(
      "title",
      /^This turn: 13\.4s · 728 tokens \(531 in · 197 out\) · <\$0\.01\nCache hit rate 88%\nFinished /,
    );
  } finally {
    await cleanup();
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// omp 的 retry fallback 在会话文件里记一条 role=fallback 的 model_change（omp 18.17 实测）：模型胶囊挂"备用"徽标，悬停说换成了哪个模型。
test("会话文件最后一条 model_change 是备用模型时，模型胶囊上有备用徽标", async () => {
  test.setTimeout(90_000);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omp tsp fallback "));
  const sessionFile = path.join(scratch, "会话 文件.jsonl");
  const lines = [
    { type: "model_change", id: "m1", model: "anthropic/claude-opus-5-5" },
    {
      type: "model_change",
      id: "m2",
      model: "google-antigravity/gemini-3.8-flash",
      role: "fallback",
      resolvedModelIsFallback: true,
    },
  ];
  await writeFile(sessionFile, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  const { launched, cleanup } = await start("approval", { FAKE_TSP_SESSION_FILE: sessionFile });
  try {
    const { page } = launched;
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    const badge = page.getByTestId("model-fallback-badge");
    await expect(badge).toBeVisible({ timeout: 30_000 });
    await expect(badge).toHaveAttribute("title", /google-antigravity\/gemini-3\.8-flash/);
  } finally {
    await cleanup();
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// fixtures/tsp/recap.jsonl:omp 18.12.6 实录(recap.idleSeconds 1),两轮各在结束后空闲出一条回顾,omp 两条都留在 main 里。
test("空闲回顾:omp 发来的回顾用 ※ 斜体画在对话里;第二条来了第一条收起,只显示最新一条", async () => {
  test.setTimeout(90_000);
  const { launched, cleanup } = await start("recap");
  try {
    const { page } = launched;
    await sendFirst(page, "说一句话就好");
    const recap = role(page, "omp.recap");
    await expect(recap).toHaveCount(1, { timeout: 30_000 });
    await expect(recap).toContainText("No goal was set");
    // 图标是 ※(omp 节点里的 history 时钟图标不画),斜体,悬停提示是 omp 原样的英文。
    await expect(recap.locator(".tsp-icon")).toBeHidden();
    expect(
      await recap.evaluate((el) => (globalThis as unknown as PageStyle).getComputedStyle(el, "::before").content),
    ).toBe('"※"');
    await expect(recap).toHaveCSS("font-style", "italic");
    await expect(recap).toHaveAttribute("title", "Recap while you were away");
    // 发第二句不删已显示的回顾(omp 也不删);第二条回顾到了,第一条收起。
    await page.getByTestId("composer-input").fill("再说一句话就好");
    await page.keyboard.press("Enter");
    await expect(recap).toContainText("没有实际任务在跑", { timeout: 30_000 });
    await expect(recap).toHaveCount(1);
    // 它在第二条用户消息后面。
    const after = await recap.evaluate((el) => {
      type Node = { compareDocumentPosition(other: unknown): number };
      const users = (
        globalThis as unknown as { document: { querySelectorAll(selector: string): Node[] } }
      ).document.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.user"]');
      return [...users].map((user) => (el as unknown as Node).compareDocumentPosition(user) & 6);
    });
    // 2 = 这个用户消息在回顾前面。
    expect(after).toEqual([2, 2]);
  } finally {
    await cleanup();
  }
});

// omp 的费用段在有子代理花费时写成 "$0.01 (+0.42)"（omp 18.12.6 源码 status-line 的 cost 段；第一个数不含子代理）。
// 录制里没有花了钱的子代理，所以拿 resume 的实录把费用文字换成这个写法再回放。
test("费用：omp 费用段括号里的子代理花费照样显示（不带 +），悬停说明它不算在前面的数里", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp-studio-e2e-cost-"));
  const fixture = path.join(work, "resume-subagents.jsonl");
  const text = await readFile(path.join(root, "fixtures", "tsp", "resume.jsonl"), "utf8");
  await writeFile(fixture, text.replaceAll("$0.01", "$0.01 (+0.42)"));
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    const cost = page.getByTestId("usage-cost");
    await expect(cost).toHaveText("$0.01 (0.42)", { timeout: 20_000 });
    await expect(cost).toHaveAttribute("title", /\$0\.42/);
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// 对话线(假 omp 回放 resume:3 条用户消息)。窗口压矮,让三轮对话需要滚动。
test("对话线:每条用户消息一个刻度,点刻度把那条消息滚到对话区顶部、刻度标为当前;吸底时当前是最后一条", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("resume");
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 1200, height: 600 });
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    await expect(role(page, "omp.user")).toHaveCount(3, { timeout: 30_000 });
    const ticks = page.getByTestId("conversation-line-tick");
    await expect(ticks).toHaveCount(3);
    await expect(ticks.nth(2)).toHaveAttribute("aria-current", "location");
    // 刻度不挤在对话区顶上：整组刻度在对话线所在的对话区（它的定位容器）里竖直居中。
    const middles = await page.getByTestId("conversation-line").evaluate((node) => {
      type Rect = { top: number; bottom: number; height: number };
      type El = { getBoundingClientRect(): Rect; offsetParent: El; querySelectorAll(s: string): El[] };
      const line = node as unknown as El;
      const ticks = line.querySelectorAll("button");
      const area = line.offsetParent.getBoundingClientRect();
      const first = ticks[0]!.getBoundingClientRect();
      const last = ticks[ticks.length - 1]!.getBoundingClientRect();
      return { area: area.top + area.height / 2, ticks: (first.top + last.bottom) / 2 };
    });
    expect(Math.abs(middles.ticks - middles.area)).toBeLessThan(2);
    // 消息顶边到对话区顶边的距离:跳过去后是 16(--space-4)。
    const landing = (index: number) =>
      page.evaluate((nth) => {
        type Box = { getBoundingClientRect(): { top: number } };
        const d = (
          globalThis as unknown as { document: { querySelector(s: string): Box; querySelectorAll(s: string): Box[] } }
        ).document;
        const scroller = d.querySelector('[data-testid="tsp-view"] .tsp-scroller');
        const card = d.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.user"]')[nth]!;
        return Math.round(card.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
      }, index);
    for (const index of [0, 1]) {
      await ticks.nth(index).click();
      await expect.poll(() => landing(index)).toBe(16);
      await expect(ticks.nth(index)).toHaveAttribute("aria-current", "location");
      await expect(page.locator('[data-testid="conversation-line-tick"][aria-current]')).toHaveCount(1);
    }
    // 落点高亮：跳过去后目标消息上播一次颜色动画（accent-soft 底 + accent 环）；减少动效下照样有，但不含任何位移。
    const flash = (reduced: boolean) =>
      page.evaluate(
        (nth) => {
          type Anim = { effect: { getKeyframes(): Record<string, unknown>[] } };
          type El = { getAnimations(): Anim[] };
          const d = (globalThis as unknown as { document: { querySelectorAll(s: string): El[] } }).document;
          const card = d.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.user"]')[nth]!;
          const frames = card.getAnimations().flatMap((animation) => animation.effect.getKeyframes());
          return {
            count: frames.length,
            colored: frames.some((frame) => frame.boxShadow !== undefined && frame.backgroundColor !== undefined),
            moves: frames.some((frame) => frame.transform !== undefined || frame.translate !== undefined),
          };
        },
        reduced ? 2 : 0,
      );
    await ticks.nth(0).click();
    await expect.poll(async () => (await flash(false)).colored).toBe(true);
    expect((await flash(false)).moves).toBe(false);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await ticks.nth(2).click();
    await expect.poll(async () => (await flash(true)).colored).toBe(true);
    expect((await flash(true)).moves).toBe(false);
    // 刻度的说明(悬停提示 / 读屏)是那条消息的开头。
    const second = (await role(page, "omp.user").nth(1).locator(".md").innerText()).trim().slice(0, 10);
    await expect(ticks.nth(1)).toHaveAttribute("aria-label", new RegExp(second.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    await ticks.nth(1).hover();
  } finally {
    await cleanup();
  }
});

/** resume 回放到 3 条用户消息、窗口压矮（三轮对话要滚动），返回消息卡片顶边到滚动区顶边的距离。 */
async function openResume(page: Page, width = 1200): Promise<(nth: number) => Promise<number>> {
  // 先在宽窗口里点开任务（窄于 1000 时侧栏是抽屉），再缩到要测的宽度。
  await page.setViewportSize({ width: 1200, height: 600 });
  await page.evaluate(async () => {
    const [project] = await globalThis.studio.listProjects();
    await globalThis.studio.createTask({ projectId: project!.id });
  });
  await openTaskRow(page);
  await expect(role(page, "omp.user")).toHaveCount(3, { timeout: 30_000 });
  await expect(page.getByTestId("conversation-line-tick")).toHaveCount(3);
  if (width !== 1200) await page.setViewportSize({ width, height: 600 });
  return (nth) =>
    page.evaluate((index) => {
      type Box = { getBoundingClientRect(): { top: number } };
      const d = (
        globalThis as unknown as { document: { querySelector(s: string): Box; querySelectorAll(s: string): Box[] } }
      ).document;
      const scroller = d.querySelector('[data-testid="tsp-view"] .tsp-scroller');
      const card = d.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.user"]')[index]!;
      return Math.round(card.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
    }, nth);
}

test("对话大纲：悬停对话线展开，每条消息一行（第一行文字），点行跳过去并标为当前；离开收起，Esc 收起回到刻度", async () => {
  test.setTimeout(120_000);
  const started = await start("resume");
  const { launched, cleanup } = started;
  try {
    const { page } = launched;
    const landing = await openResume(page);
    const outline = page.getByTestId("conversation-outline");
    const rows = page.getByTestId("conversation-outline-row");
    await expect(outline).toHaveCount(0);
    await page.getByTestId("conversation-line-tick").nth(1).hover();
    await expect(rows).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      const first = (await role(page, "omp.user").nth(i).locator(".md").innerText()).trim().split("\n")[0]!;
      await expect(rows.nth(i)).toContainText(String(i + 1));
      await expect(rows.nth(i)).toContainText(first.slice(0, 12));
    }
    // 从刻度移到大纲（中间有空隙）不收起；点第 1 行 = 点第 1 个刻度。
    await rows.nth(0).click();
    await expect.poll(() => landing(0)).toBeGreaterThanOrEqual(14);
    expect(await landing(0)).toBeLessThanOrEqual(18);
    await expect(rows.nth(0)).toHaveAttribute("aria-current", "location");
    await expect(page.getByTestId("conversation-line-tick").nth(0)).toHaveAttribute("aria-current", "location");
    // 指针离开：300ms 后收起。
    await page.mouse.move(400, 300);
    await expect(outline).toHaveCount(0);
    // 键盘：聚焦刻度展开，↓ 移到下一个刻度，Esc 收起、焦点留在当前刻度，Esc 不写给 omp。
    const keysBefore = (await started.receivedKeys()).length;
    // 键盘用户：先有一次按键，程序聚焦才算 :focus-visible（鼠标点出来的焦点不撑开大纲）。
    await page.keyboard.press("Shift");
    await page.getByTestId("conversation-line-tick").nth(0).focus();
    await expect(outline).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("conversation-line-tick").nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(outline).toHaveCount(0);
    await expect(page.getByTestId("conversation-line-tick").nth(0)).toBeFocused();
    expect((await started.receivedKeys()).slice(keysBefore)).not.toContain("\x1b");
  } finally {
    await cleanup();
  }
});

for (const locale of ["zh-CN", "ru", "en"] as const) {
  test(`对话大纲 900 宽（${locale}）：不越界、不盖住刻度`, async () => {
    test.setTimeout(120_000);
    const { launched, cleanup } = await start("resume");
    try {
      const { page } = launched;
      await setLocaleTheme(page, locale, "light");
      await openResume(page, 900);
      await page.getByTestId("conversation-line-tick").nth(0).hover();
      const outline = page.getByTestId("conversation-outline");
      await expect(outline).toBeVisible();
      await expectNoOverflow(outline);
      const [box, view, tick] = await Promise.all([
        outline.boundingBox(),
        page.getByTestId("tsp-view").boundingBox(),
        page.getByTestId("conversation-line-tick").nth(0).boundingBox(),
      ]);
      expect(box!.x).toBeGreaterThanOrEqual(view!.x);
      expect(box!.x + box!.width).toBeLessThanOrEqual(tick!.x);
      expect(box!.width).toBeLessThanOrEqual(view!.width * 0.4 + 1);
    } finally {
      await cleanup();
    }
  });
}

test("上一轮 / 下一轮：输入框里 Ctrl+Shift+↑ 两次到第 1 条，到头不动；命令面板“对话大纲”打开后焦点在当前行", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("resume");
  try {
    const { page } = launched;
    const landing = await openResume(page);
    const ticks = page.getByTestId("conversation-line-tick");
    // 吸底：当前是最后一条。
    await expect(ticks.nth(2)).toHaveAttribute("aria-current", "location");
    const input = page.getByTestId("composer-input");
    await input.focus();
    await page.keyboard.press("Control+Shift+ArrowUp");
    await expect(ticks.nth(1)).toHaveAttribute("aria-current", "location");
    await page.keyboard.press("Control+Shift+ArrowUp");
    await expect(ticks.nth(0)).toHaveAttribute("aria-current", "location");
    await expect.poll(() => landing(0)).toBe(16);
    await page.keyboard.press("Control+Shift+ArrowUp");
    await expect(ticks.nth(0)).toHaveAttribute("aria-current", "location");
    expect(await landing(0)).toBe(16);
    // 焦点还在输入框，输入框里没多出东西，键没写给 omp。
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await page.keyboard.press("Control+Shift+ArrowDown");
    await expect(ticks.nth(1)).toHaveAttribute("aria-current", "location");
    // 输入框里有字时这组键是选到段首（Chromium 的文字编辑键），不跳轮。
    await input.fill("ab cd");
    await page.keyboard.press("Control+Shift+ArrowUp");
    const selection = await input.evaluate((el) => {
      const field = el as unknown as { selectionStart: number; selectionEnd: number };
      return [field.selectionStart, field.selectionEnd];
    });
    expect(selection).toEqual([0, 5]);
    await expect(ticks.nth(1)).toHaveAttribute("aria-current", "location");
    await input.fill("");

    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.keyboard.type("对话大纲");
    await page.keyboard.press("Enter");
    const current = page.locator('[data-testid="conversation-outline-row"][aria-current="location"]');
    await expect(current).toBeFocused();
    await expect(current).toContainText("2");
  } finally {
    await cleanup();
  }
});

/** 对话内查找的高亮（CSS 自定义高亮）：全部匹配的个数和当前那个的文字、它是否在对话区视口里。 */
function findHighlights(page: Page): Promise<{ all: number; current: string | null; inView: boolean }> {
  return page.evaluate(() => {
    type Rect = { top: number; bottom: number };
    type Range = { toString(): string; getBoundingClientRect(): Rect };
    const g = globalThis as unknown as {
      CSS: { highlights: Map<string, Set<Range>> };
      document: { querySelector(s: string): { getBoundingClientRect(): Rect } };
    };
    const all = g.CSS.highlights.get("studio-find");
    const [current] = g.CSS.highlights.get("studio-find-current") ?? [];
    const box = g.document.querySelector('[data-testid="tsp-view"] .tsp-scroller').getBoundingClientRect();
    const rect = current?.getBoundingClientRect();
    return {
      all: all?.size ?? 0,
      current: current?.toString() ?? null,
      inView: rect !== undefined && rect.top >= box.top && rect.bottom <= box.bottom,
    };
  });
}

test("对话内查找：任务页 Ctrl F 打开，输入即高亮计数、不分大小写，Enter / Shift Enter 首尾相接并滚到视口里；没有匹配标红；Esc 关掉清高亮、焦点回输入框、不写给 omp；Ctrl Shift F 是侧栏搜索", async () => {
  test.setTimeout(120_000);
  const started = await start("resume");
  const { launched, cleanup } = started;
  try {
    const { page } = launched;
    // 新任务页没有对话：Ctrl F 照旧聚焦侧栏搜索。
    await page.keyboard.press("Control+f");
    await expect(page.getByTestId("sidebar-search")).toBeFocused();
    await openResume(page);
    const input = page.getByTestId("composer-input");
    await input.focus();
    const keysBefore = (await started.receivedKeys()).length;
    await page.keyboard.press("Control+f");
    const field = page.getByTestId("conversation-find-input");
    await expect(field).toBeFocused();
    const count = page.getByTestId("conversation-find-count");

    await field.fill("python");
    await expect(count).toHaveText(/^\d+\/\d+$/);
    const total = Number((await count.innerText()).split("/")[1]);
    expect(total).toBeGreaterThanOrEqual(2);
    await expect.poll(async () => (await findHighlights(page)).all).toBe(total);
    expect((await findHighlights(page)).current?.toLowerCase()).toBe("python");
    await field.fill("PYTHON");
    await expect(count).toHaveText(new RegExp(`/${total}$`));

    // Enter 下一个、Shift Enter 上一个，每次都滚到视口里。
    const at = Number((await count.innerText()).split("/")[0]);
    await field.press("Enter");
    await expect(count).toHaveText(`${(at % total) + 1}/${total}`);
    await expect.poll(async () => (await findHighlights(page)).inView).toBe(true);
    await field.press("Shift+Enter");
    await expect(count).toHaveText(`${at}/${total}`);
    // 退到第 1 个再往上就是最后一个。
    for (let i = at; i > 1; i--) await page.getByTestId("conversation-find-prev").click();
    await expect(count).toHaveText(`1/${total}`);
    await expect.poll(async () => (await findHighlights(page)).inView).toBe(true);
    await page.getByTestId("conversation-find-prev").click();
    await expect(count).toHaveText(`${total}/${total}`);
    await expect.poll(async () => (await findHighlights(page)).inView).toBe(true);

    await field.fill("zzqqxx");
    await expect(count).toHaveText("0/0");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect.poll(async () => (await findHighlights(page)).all).toBe(0);

    // 900 宽：查找条在对话区里、不越界。
    await page.setViewportSize({ width: 900, height: 600 });
    const bar = page.getByTestId("conversation-find");
    await expectNoOverflow(bar);
    const [barBox, viewBox] = await Promise.all([bar.boundingBox(), page.getByTestId("tsp-view").boundingBox()]);
    expect(barBox!.x).toBeGreaterThanOrEqual(viewBox!.x);
    expect(barBox!.x + barBox!.width).toBeLessThanOrEqual(viewBox!.x + viewBox!.width);
    await page.setViewportSize({ width: 1200, height: 600 });

    await field.fill("python");
    await expect.poll(async () => (await findHighlights(page)).all).toBe(total);
    await field.press("Escape");
    await expect(bar).toHaveCount(0);
    await expect.poll(async () => (await findHighlights(page)).all).toBe(0);
    await expect(input).toBeFocused();
    expect((await started.receivedKeys()).slice(keysBefore)).not.toContain("\x1b");

    // 再打开：查找词还在且全选。
    await page.keyboard.press("Control+f");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("python");
    expect(
      await field.evaluate((el) => {
        const f = el as unknown as { selectionStart: number; selectionEnd: number };
        return [f.selectionStart, f.selectionEnd];
      }),
    ).toEqual([0, 6]);
    await page.keyboard.press("Control+Shift+F");
    await expect(page.getByTestId("sidebar-search")).toBeFocused();
  } finally {
    await cleanup();
  }
});

// resume 里:edit 卡的 diff 带 `lang:"python"`,wait 卡有 tone:"info"(两张)和 tone:"success"(一张),bash 卡 `lang:"bash"`。
test("过程卡片(resume 录制):diff 按 lang 有语法色并叠在增删底色上;omp 给了 info 的 wait 卡和中性卡区分开(栏色 + 描边),success 的不染", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("resume");
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    await expect(role(page, "omp.user")).toHaveCount(3, { timeout: 30_000 });
    // diff:语言包异步加载,token 带 --shiki 变量色的类名;增行的底色还在。
    const diff = page.locator('[data-testid="tsp-view"] .tsp-diff').first();
    await expect(diff).toBeVisible();
    await expect(diff.locator('.tsp-dl[data-kind="add"] .tsp-dt span[class*="hl-token"]').first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(diff.locator('.tsp-dl[data-kind="add"]').first()).not.toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    // tone:info 的 wait 卡:左栏(.tsp-tool-bar)画出来、图标染 info 色;tone:success 的那张没有栏(完成态中性)。
    const waits = role(page, "omp.tool.wait");
    await expect(waits).toHaveCount(3);
    await expect(waits.nth(0)).toHaveAttribute("data-tone", "info");
    await expect(waits.nth(0).locator(".tsp-tool-bar")).toBeVisible();
    await expect(waits.nth(2).locator(".tsp-tool-bar")).toBeHidden();
    const icon = async (index: number) =>
      waits
        .nth(index)
        .locator(".tsp-tool-ic")
        .evaluate((el) => (globalThis as unknown as PageStyle).getComputedStyle(el).color);
    expect(await icon(0)).not.toBe(await icon(2));
    await waits.first().scrollIntoViewIfNeeded();
  } finally {
    await cleanup();
  }
});

test("回答里代码块的引用按钮:带语言的围栏代码块接在草稿后面,焦点给输入框;键盘可用", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("resume");
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    await expect(role(page, "omp.user")).toHaveCount(3, { timeout: 30_000 });
    const blocks = page.locator('[data-testid="tsp-view"] [data-testid="codeblock"]');
    const python = blocks.filter({ has: page.locator(".md-codelang", { hasText: /^python$/ }) }).first();
    const quote = python.getByTestId("codeblock-quote");
    await expect(quote).toHaveAttribute("aria-label", /\S/);
    const input = page.getByTestId("composer-input");
    await input.fill("看这段:");
    await quote.click();
    await expect(input).toHaveValue("看这段:\n\n```python\ndef mul(a,b):\n    return a*b\n```\n");
    await expect(input).toBeFocused();
    // 没写语言的代码块:围栏不带语言;Tab 到按钮按 Enter 同点击。
    const plain = blocks.filter({ has: page.locator(".md-codelang", { hasText: /^text$/ }) }).first();
    await input.fill("");
    await plain.getByTestId("codeblock-quote").focus();
    await page.keyboard.press("Enter");
    await expect(input).toHaveValue(
      "```\nREADME.md  __pycache__/  calc.py  index.html  logo.svg  overlay.yml  target/\n```\n",
    );
    await expect(input).toBeFocused();
  } finally {
    await cleanup();
  }
});

// 搜索来源(假 omp 回放 resume 里的 web_search 卡片,5 个来源,第一个是 python-31117)。
test("搜索来源排成等宽卡片网格(照 Tern):一行三张、域名在标题上面;点卡片空白处也打开链接", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("resume");
  try {
    const { page, app } = launched;
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as unknown as { opened: string[] }).opened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    const sources = page.locator('[data-testid="tsp-view"] [data-role="omp.tool.source"]');
    await expect(sources).toHaveCount(5, { timeout: 30_000 });
    await sources.nth(0).scrollIntoViewIfNeeded();
    // 四张卡片在同一帧里量：分开量时 omp 还在追加节点，过程区贴底滚动，前后几次读到的 y 不在同一个滚动位置。
    type Box = { x: number; y: number; width: number; height: number };
    const [first, second, third, fourth] = (await sources.evaluateAll((elements) =>
      elements.slice(0, 4).map((element) => {
        const rect = (
          element as unknown as { getBoundingClientRect(): { x: number; y: number; width: number; height: number } }
        ).getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }),
    )) as [Box, Box, Box, Box];
    expect(second.y).toBe(first.y);
    expect(third.y).toBe(first.y);
    expect(Math.abs(second.width - first.width)).toBeLessThanOrEqual(1);
    expect(fourth.y).toBeGreaterThan(first.y + first.height);
    expect(fourth.x).toBe(first.x);
    // 域名和标题也在同一帧里量（理由同上）。
    const [domainBottom, titleTop] = await sources.nth(0).evaluate((element) => {
      const card = element as unknown as {
        querySelector(selector: string): { getBoundingClientRect(): { top: number; bottom: number } } | null;
        querySelectorAll(selector: string): ArrayLike<{
          textContent: string | null;
          getBoundingClientRect(): { top: number; bottom: number };
        }>;
      };
      const domain = Array.from(card.querySelectorAll(".tsp-text")).find((node) => node.textContent === "python.org");
      return [domain!.getBoundingClientRect().bottom, card.querySelector(".tsp-link")!.getBoundingClientRect().top];
    });
    expect(domainBottom).toBeLessThanOrEqual(titleTop);
    // 点卡片右上角(域名文字右边的空白)
    await sources.nth(0).click({ position: { x: first.width - 8, y: 8 } });
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened))
      .toEqual(["https://www.python.org/downloads/release/python-31117"]);
  } finally {
    await cleanup();
  }
});

test("压缩分隔画成整行横线夹文字;切模型后 omp 的状态行留在对话里(不是一闪而过的弹层);点分隔展开摘要", async () => {
  test.setTimeout(120_000);
  // 假 omp 回放的是 omp 18.12.5 `--resume` 一个压缩过的会话:section omp.compaction(折叠)、启动时的状态行,
  // 末尾是切模型后的 "Session-only model: …"(录制里选择器的那几帧去掉了,免得假 omp 等输入)。
  const { launched, cleanup } = await start("compact");
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    const divider = role(page, "omp.compaction");
    await expect(divider).toBeVisible({ timeout: 30_000 });
    // 头文字是 omp 原样的英文,中文界面也一样。
    const head = divider.locator(".tsp-section-head");
    await expect(head).toContainText("Snap-compacted");
    await expect(head).toContainText("48K");
    await expect(head).toContainText("6.1K tokens");
    // 整行分隔:文字两侧各一段连贯横线(伪元素,撑满剩余宽度,1px 高),没有折叠箭头。
    const parts = await head.evaluate((el) => {
      const win = globalThis as unknown as PageStyle;
      const child = (selector: string) =>
        (el as unknown as { querySelector(s: string): unknown }).querySelector(selector);
      const before = win.getComputedStyle(el, "::before");
      const after = win.getComputedStyle(el, "::after");
      return {
        before: { content: before.content, height: before.height, flexGrow: before.flexGrow },
        after: { content: after.content, height: after.height, flexGrow: after.flexGrow },
        chevron: win.getComputedStyle(child(".tsp-chev")).display,
        fontSize: win.getComputedStyle(child(".tsp-head")).fontSize,
      };
    });
    for (const line of [parts.before, parts.after])
      expect(line).toEqual({ content: '""', height: "1px", flexGrow: "1" });
    expect(parts.chevron).toBe("none");
    // 文字 13px(--fs-sm):比过程里的小字(12px)大一号。
    expect(parts.fontSize).toBe("13px");
    // 摘要默认收着,点文字展开。
    await expect(divider.locator(".tsp-section-body")).toHaveCount(0);
    await head.click();
    await expect(divider.locator(".tsp-section-body")).toContainText("The user asked two questions");
    await head.click();
    await expect(divider.locator(".tsp-section-body")).toHaveCount(0);
    // 状态行:启动时的两条和切模型那条是 omp 原地换文字的同一行(终端里也只剩最后一条),留在对话里,没有弹层。
    const notes = page.getByTestId("tsp-status-note");
    await expect(notes).toHaveText(["Session-only model: deepseek/deepseek-v4-pro. Use Alt+M or /model for roles."]);
    await expect(page.locator(".toast")).toHaveCount(0);
    // 它们在最后一条助手回答的后面。
    const order = await notes.nth(0).evaluate((el) => {
      type Node = { compareDocumentPosition(other: unknown): number };
      const assistants = [
        ...(
          globalThis as unknown as { document: { querySelectorAll(selector: string): Node[] } }
        ).document.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.assistant"]'),
      ];
      const last = assistants[assistants.length - 1];
      return last === undefined ? -1 : (el as unknown as Node).compareDocumentPosition(last) & 2;
    });
    // 2 = 最后一条助手回答在状态行前面。
    expect(order).toBe(2);
    await notes.nth(0).scrollIntoViewIfNeeded();
  } finally {
    await cleanup();
  }
});

test("MCP 工具很多时启动的挂载状态行只露两行,多出的点 N more lines 展开、Show less 收回", async () => {
  test.setTimeout(120_000);
  // compact 录制回放到 omp 发 `xdev: xd://: mounted …` 那一帧为止,把工具名换成 150 个长名字(仓库所有者截图里约 20 行)。
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp 状态行 e2e-"));
  const lines = (await readFile(path.join(root, "fixtures", "tsp", "compact.jsonl"), "utf8"))
    .split("\n")
    .filter((line) => line.trim() !== "");
  const mounted = lines.findIndex((line) => line.includes("xdev: xd://: mounted"));
  const names = Array.from({ length: 150 }, (_, i) => `mcp__workspace_long_tool_name_${String(i).padStart(3, "0")}`);
  const text = `xdev: xd://: mounted ${names.join(", ")}`;
  const fixture = path.join(work, "long-status-note.jsonl");
  await writeFile(
    fixture,
    [...lines.slice(0, mounted), lines[mounted]!.replace(/xdev: xd:\/\/: mounted [^"]*/, text)].join("\n"),
  );
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await page.evaluate(async () => {
      const [project] = await globalThis.studio.listProjects();
      await globalThis.studio.createTask({ projectId: project!.id });
    });
    await openTaskRow(page);
    const note = page.getByTestId("tsp-status-note");
    const more = note.getByRole("button", { name: /more lines/ });
    await expect(more).toBeVisible({ timeout: 30_000 });
    // 两行文字(行高随字号设置变)加一行按钮,不再是一整屏。
    const clamp = note.locator(".tsp-clamp");
    const lineHeight = await note.evaluate((el) =>
      Number.parseFloat((globalThis as unknown as PageStyle).getComputedStyle(el).lineHeight),
    );
    expect((await clamp.boundingBox())!.height).toBeLessThanOrEqual(2 * lineHeight + 1);
    await more.click();
    await expect.poll(async () => (await clamp.boundingBox())!.height).toBeGreaterThan(100);
    await note.getByRole("button", { name: "Show less" }).click();
    await expect(more).toBeVisible();
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true });
  }
});

const JOBS_PROMPT =
  "Run `npx playwright test` in the current directory as a background bash job (async/background mode, do not wait for it in the foreground). Right after starting it, reply only with the word STARTED and stop.";

test("后台作业对话框:omp 的测试进度和逐条用时柱状图(omp.job.widget)画出来,柱数 = series 长度,进度条显示 36/36", async () => {
  test.setTimeout(90_000);
  const { launched, cleanup } = await start("jobs-chart");
  try {
    const { page } = launched;
    await sendFirst(page, JOBS_PROMPT);
    // 录制(omp 18.12.5)里 /jobs 打开了两次:跑到一半(17/36)和跑完(36/36),第二次的 overlay 留到录制结束。
    const widget = role(page, "omp.job.widget");
    await expect(widget.locator("[role=meter]")).toBeVisible({ timeout: 60_000 });
    await expect(widget).toContainText("playwright · 36 tests", { timeout: 60_000 });
    await expect(widget).toContainText("36/36", { timeout: 60_000 });
    await expect(role(page, "omp.job.widget.stat")).toContainText("passed 36 · failed 0");
    // 柱状图:最后一帧的 series 有 21 项(omp 只留最近的一段),每项一根柱。
    await expect(widget.locator(".tsp-chart-bars i")).toHaveCount(21);
    await expect(widget.locator(".tsp-chart-sum")).toHaveText("test duration 711 ms");
  } finally {
    await cleanup();
  }
});

/** 在 doc 节点里选中第一段含 `wanted` 的文字（像用户拖选：只设页面选区，不按鼠标，不碰剪贴板）。 */
async function selectInDoc(doc: Locator, wanted: string): Promise<void> {
  await doc.evaluate((el, text) => {
    type TextNode = { nodeValue: string | null };
    const g = globalThis as unknown as {
      document: {
        createTreeWalker(root: unknown, show: number): { nextNode(): TextNode | null };
        createRange(): { setStart(node: TextNode, offset: number): void; setEnd(node: TextNode, offset: number): void };
      };
      getSelection(): { removeAllRanges(): void; addRange(range: unknown): void } | null;
    };
    const walker = g.document.createTreeWalker(el, 4);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = (node.nodeValue ?? "").indexOf(text);
      if (at < 0) continue;
      const range = g.document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      g.getSelection()?.removeAllRanges();
      g.getSelection()?.addRange(range);
      return;
    }
    throw new Error(`text not found: ${text}`);
  }, wanted);
}

// omp 19.2.1 录制（fixtures/tsp/plan-review.jsonl，driver 扮演 Tern，没调模型）：/plan → /plan-review 打开 8 节的计划；
// 正文是 `doc` 节点（omp.plan.doc），目录选第 8 节 → doc.jump；选中文字批注 → 改批注 → 再批注一条并删掉 → 双击就地编辑 →
// Approve 下拉选 "Approve and execute"。假 omp 只在收到和录制一致的事件后才往下放，最后比对 studio 发出的全部事件。
test("计划审核(TSP):doc 正文按 Markdown 画,目录跳转、选中批注、改删批注、双击就地编辑和批准菜单发出录制里的事件", async () => {
  test.setTimeout(120_000);
  const { launched, received, cleanup } = await start("plan-review");
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 900, height: 700 });
    await sendFirst(page, "/plan");
    await expect(page.getByTestId("mode-chip")).toHaveAttribute("data-mode", /plan/i, { timeout: 20_000 });
    await page.getByTestId("composer-input").fill("/plan-review");
    await page.keyboard.press("Enter");
    const overlay = role(page, "omp.overlay.planReview");
    const card = overlay.getByRole("dialog");
    const body = role(page, "omp.plan.body");
    const doc = role(page, "omp.plan.doc");
    const toc = role(page, "omp.plan.toc");
    const dock = role(page, "omp.plan.dock");
    const cancel = dock.getByRole("button", { name: "Cancel" });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.locator(".tspi-ov-head")).toHaveText("测试平台改进计划");

    // 正文是渲染好的 Markdown：8 个标题、表格、加粗，没有 `##` / `**` 原文。
    await expect(doc.getByRole("heading")).toHaveCount(8);
    await expect(doc.locator("table")).toHaveCount(8);
    await expect(doc.locator("strong")).toHaveText("可追溯");
    await expect(doc).not.toContainText("## ");
    await expect(doc).not.toContainText("**");

    // 版面：卡片在 tsp-view 里，正文、目录、底栏都看得到；中英文都不越界，表格单元格保留可读宽度。
    const viewBox = (await page.getByTestId("tsp-view").boundingBox())!;
    const cardBox = (await card.boundingBox())!;
    expect(cardBox.y).toBeGreaterThanOrEqual(viewBox.y - 1);
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(viewBox.y + viewBox.height + 1);
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await expectNoOverflow(card);
      const cellChars = await doc
        .locator("td")
        .first()
        .evaluate((el) => {
          const g = globalThis as unknown as {
            getComputedStyle(element: unknown): { fontSize: string; paddingLeft: string; paddingRight: string };
          };
          const style = g.getComputedStyle(el);
          const width = (el as unknown as { clientWidth: number }).clientWidth;
          return (width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) / parseFloat(style.fontSize);
        });
      expect(cellChars).toBeGreaterThanOrEqual(2);
      await expect(doc.getByRole("heading").first()).toBeInViewport({ ratio: 1 });
      await expect(toc).toBeInViewport({ ratio: 1 });
      await expect(dock).toBeInViewport({ ratio: 1 });
    }

    // 目录选最后一节：omp 回 doc.jump，正文把第 8 个标题滚到顶上，底栏不动。
    await toc.locator(".tspi-item").last().click();
    await expect(doc.getByRole("heading").last()).toBeInViewport({ ratio: 1 });
    await expect(dock).toBeInViewport({ ratio: 1 });

    // 选中文字 → 批注按钮 → 写批注回车。omp 有批注后收起目录、换节点 id 重建正文（不再滚回第 8 节）。
    await body.evaluate((el) => {
      (el as unknown as { scrollTop: number }).scrollTop = 0;
    });
    await selectInDoc(doc, "耗时和失败原因");
    await page.getByTestId("tsp-doc-comment").click();
    await page.getByTestId("tsp-doc-note-input").fill("区分模型耗时和工具耗时");
    await page.keyboard.press("Enter");
    const notes = doc.getByTestId("tsp-doc-note");
    await expect(notes).toHaveCount(1);
    await expect(toc).toHaveCount(0);
    await expect(notes).toContainText("耗时和失败原因");
    // 批注的引文在正文里高亮（CSS Highlight，正文 DOM 不变）。
    await expect
      .poll(() =>
        page.evaluate(() => {
          const g = globalThis as unknown as {
            CSS: { highlights: { get(name: string): { size: number } | undefined } };
          };
          return g.CSS.highlights.get("tsp-doc-comment")?.size ?? 0;
        }),
      )
      .toBe(1);
    await expect(dock.getByRole("button", { name: "Refine" })).toBeVisible();

    // 改批注：Enter 保存，发 comment {comment, note}。
    await notes.getByRole("button", { name: "Edit comment" }).click();
    await page.getByTestId("tsp-doc-note-input").fill("区分模型耗时、工具耗时和排队耗时");
    await page.keyboard.press("Enter");
    await expect(notes).toContainText("区分模型耗时、工具耗时和排队耗时");

    // 标题里的文字也能批注；删掉它发 uncomment。
    await selectInDoc(doc, "缩短排队时间");
    await page.getByTestId("tsp-doc-comment").click();
    await page.getByTestId("tsp-doc-note-input").fill("这一节可以删掉");
    await page.keyboard.press("Enter");
    await expect(notes).toHaveCount(2);
    await notes.nth(1).getByRole("button", { name: "Delete comment" }).click();
    await expect(notes).toHaveCount(1);

    // 双击就地编辑 Markdown 原文；Esc 结束编辑（发 change 和 editing off），不关评审。
    await doc.locator(".md p").first().dblclick();
    const source = doc.getByRole("textbox", { name: "Markdown source" });
    await expect(source).toBeFocused();
    const original = await source.inputValue();
    expect(original.startsWith("\n目标：")).toBe(true);
    await source.fill(`${original}\n补充：每周复盘一次。`);
    await page.keyboard.press("Escape");
    await expect(source).toHaveCount(0);
    await expect(doc.locator(".md p").last()).toHaveText("补充：每周复盘一次。");
    await expect(overlay).toHaveCount(1);

    // 最小窗口与最大字号：正文仍有阅读区域，末段和底栏都能滚到。
    await page.setViewportSize({ width: 800, height: 560 });
    await page.evaluate(() => globalThis.studio.setFontSize(22));
    await expect
      .poll(() =>
        launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.getZoomFactor()),
      )
      .toBeCloseTo(22 / 15, 3);
    await expect
      .poll(() => body.evaluate((el) => (el as unknown as { clientHeight: number }).clientHeight))
      .toBeGreaterThan(0);
    const lastParagraph = doc.locator(".md p").last();
    await lastParagraph.scrollIntoViewIfNeeded();
    // 缩放 22/15 时 scrollTop 是小数，滚到底后末段仍被裁掉零点几个像素，看不出来。
    await expect(lastParagraph).toBeInViewport({ ratio: 0.99 });
    await cancel.scrollIntoViewIfNeeded();
    await expect(cancel).toBeInViewport({ ratio: 1 });

    // Approve 下拉选 "Approve and execute"：omp 关掉评审，开新会话执行。
    await dock.locator('[data-id$="/approve/more"]').click();
    await page
      .getByTestId("tsp-node-menu")
      .getByRole("menuitem", { name: /Approve and execute/ })
      .click();
    await expect(overlay).toHaveCount(0);
    await expect(page.getByTestId("tsp-view")).toContainText("New session started");
    // 录制最后一条是录制脚本在评审撤掉后补发的 toggle open:false；studio 的菜单跟着节点一起消失，不再发。
    const recorded = recordedUserEvents(loadTspFixture("plan-review")).map((entry) => entry.event);
    expect(recorded.at(-1)).toMatchObject({ ev: "toggle", open: false });
    await expect
      .poll(() => received(["comment", "uncomment", "editing", "change", "toggle"]))
      .toEqual(recorded.slice(0, -1));
  } finally {
    await cleanup();
  }
});

test("计划审核(TSP):无目录的短计划和底栏在矮窗口中完整可见,Cancel 关闭", async () => {
  const { launched, received, cleanup } = await start("plan-review-short");
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 900, height: 560 });
    await sendFirst(page, "/plan");
    await expect(page.getByTestId("mode-chip")).toHaveAttribute("data-mode", /plan/i, { timeout: 20_000 });
    await page.getByTestId("composer-input").fill("/plan-review");
    await page.keyboard.press("Enter");
    const overlay = role(page, "omp.overlay.planReview");
    await expect(overlay.getByRole("dialog")).toBeVisible({ timeout: 20_000 });
    await expect(role(page, "omp.plan.toc")).toHaveCount(0);
    await expect(role(page, "omp.plan.doc").locator("ol > li")).toHaveCount(3);
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await expectNoOverflow(overlay.getByRole("dialog"));
      await expect(role(page, "omp.plan.body")).toBeInViewport({ ratio: 1 });
      await expect(role(page, "omp.plan.dock")).toBeInViewport({ ratio: 1 });
    }
    await role(page, "omp.plan.dock").getByRole("button", { name: "Cancel" }).click();
    await expect(overlay).toHaveCount(0);
    expect(await received()).toEqual(
      recordedUserEvents(loadTspFixture("plan-review-short")).map((entry) => entry.event),
    );
  } finally {
    await cleanup();
  }
});

test("后台作业弹窗:卡片不超出 tsp-view、作业列表顶对齐;输入框有焦点时按 Esc 把 Esc 键写给 omp 一次", async () => {
  test.setTimeout(90_000);
  const { launched, received, receivedKeys, cleanup } = await start("jobs-chart");
  try {
    const { page } = launched;
    await sendFirst(page, JOBS_PROMPT);
    // 录制里第二次 /jobs 的 overlay(layer.ov-16)留到录制结束;前一个(layer.ov-z)omp 自己 del 了,界面上只有一层。
    const overlay = role(page, "omp.overlay.jobs");
    await expect(overlay).toHaveCount(1, { timeout: 60_000 });
    await expect(role(page, "omp.job.widget")).toContainText("36/36", { timeout: 60_000 });
    // 卡片装在 tsp-view 里,底部的 Close 够得着(max-height 100% + 内部滚动)。
    const card = overlay.locator(".tspi-ov-card");
    const viewBox = await page.getByTestId("tsp-view").boundingBox();
    const cardBox = await card.boundingBox();
    expect(viewBox).not.toBeNull();
    expect(cardBox).not.toBeNull();
    expect(cardBox!.y).toBeGreaterThanOrEqual(viewBox!.y - 1);
    expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(viewBox!.y + viewBox!.height + 1);
    // 底栏（摘要 + Close）钉在卡片底部，不随详情滚走：不滚动就整行可见。
    await expect(role(page, "omp.actions")).toBeInViewport({ ratio: 1 });
    // 详情比卡片高时自己滚动，里面的块不被压扁（overflow:hidden 的命令块曾被压成 0 高）。
    const command = await role(page, "omp.jobs.command").boundingBox();
    expect(command!.height).toBeGreaterThan(20);
    await expectNoOverflow(card);
    // 列表和详情顶对齐(row 默认垂直居中会让列表漂到详情中间)。
    const masterBox = await role(page, "omp.jobs.master").boundingBox();
    const detailBox = await role(page, "omp.jobs.detail").boundingBox();
    expect(Math.abs(masterBox!.y - detailBox!.y)).toBeLessThanOrEqual(1);

    // Esc:焦点在 studio 输入框里,弹窗把 Esc 写给 omp(弹窗没有关闭动作,关它就是这个键),只写一次。
    const escCount = async () => (await receivedKeys()).join("").split("\x1b").length - 1;
    const before = await escCount();
    await page.getByTestId("composer-input").focus();
    await page.keyboard.press("Escape");
    await expect.poll(escCount).toBe(before + 1);

    // /jobs 由 studio 接管：不再有 studio 自己的弹层，直接打开 omp 的作业弹窗并选中作业。作业从 omp 的节点推出来
    // （hud 里运行中的 bg_1，再被 /jobs 弹窗里的 Done 校正）；跑完以后药丸没了，/jobs 选最近的那个。
    // 假 omp 把录制末尾的弹窗留着（真 omp 收到 Esc 就关了）：弹窗已经在，就只发 select，不再发 /jobs。
    // select 的 id 是作业列表、item 是它下面的列表项（omp 按 id 找组件，见 shared/tsp/jobs.ts 的 findJobsOverlayItem）。
    const selects = async () =>
      (await received()).filter(
        (body) =>
          body["ev"] === "select" &&
          String(body["id"]).endsWith(".split/master/jobs") &&
          body["item"] === `${String(body["id"])}/bg_1`,
      ).length;
    const jobsSent = async () =>
      (await received()).filter((body) => body["ev"] === "send" && String(body["text"]).startsWith("/jobs")).length;
    const sentBefore = await jobsSent();
    const selectsBefore = await selects();
    await expect(page.getByTestId("pill-jobs")).toHaveCount(0);
    const input = page.getByTestId("composer-input");
    await input.fill("/jobs");
    await page.keyboard.press("Enter");
    await expect.poll(selects).toBe(selectsBefore + 1);
    expect(await jobsSent()).toBe(sentBefore);
  } finally {
    await cleanup();
  }
});

// omp 19.8 的作业弹窗没有标题栏也没有 Close 按钮，只能按 Esc 关；手一抖多按一下就把正在跑的任务停了（#46）。
// jobs-19 是真实 omp 19.8.12 的录制（打开那一步换成 studio 点 hud 胶囊的事件）；任务"还在跑"由回放的 OSC 7501 造出来。
async function startJobs19(): Promise<Started & { work: string; escCount: () => Promise<number> }> {
  const work = await mkdtemp(path.join(os.tmpdir(), "omp-studio-e2e-jobs-"));
  const lines = (await readFile(path.join(root, "fixtures", "tsp", "jobs-19.jsonl"), "utf8")).split("\n");
  const open = lines.findIndex((line) => line.includes('"act":"jobs.open"'));
  const t = (JSON.parse(lines[open]!) as { t: number }).t;
  lines.splice(open + 1, 0, JSON.stringify({ t, dir: "out", verb: "osc", body: "7501;state=working:app=omp" }));
  const fixture = path.join(work, "jobs-19-running.jsonl");
  await writeFile(fixture, lines.join("\n"));
  const started = await start(fixture);
  const { page } = started.launched;
  const prompt = recordedUserEvents(loadTspFixture("jobs-19"))[0]!.event["text"] as string;
  await sendFirst(page, prompt);
  return {
    ...started,
    work,
    escCount: async () => (await started.receivedKeys()).join("").split("\x1b").length - 1,
  };
}

test("后台作业(omp 19.8):药丸数得出作业,弹窗按页签切换、取消单个作业,中英俄窄窗口都不越界", async () => {
  test.setTimeout(120_000);
  const { launched, received, cleanup, work } = await startJobs19();
  try {
    const { page } = launched;
    const pill = page.getByTestId("pill-jobs");
    await expect(pill).toContainText("2", { timeout: 30_000 });
    // 作业行的数据在药丸里，对话下面不再画一份。
    await expect(role(page, "omp.hud.job")).toHaveCount(0);
    await pill.click();
    const overlay = role(page, "omp.overlay.jobs");
    const card = overlay.getByRole("dialog");
    await expect(card).toBeVisible();
    const tabs = overlay.getByRole("tab");
    await expect(tabs).toHaveCount(2);
    const close = overlay.getByTestId("tsp-overlay-close");
    await expectOnTop(close);
    for (const locale of ["zh-CN", "en", "ru"] as const) {
      await setLocale(page, locale);
      await expectNoOverflow(card);
    }
    // × 和页签条不相交：页签再多也是在自己那一条里横着滚。
    const strip = (await role(page, "omp.jobs.tabs").boundingBox())!;
    const closeBox = (await close.boundingBox())!;
    expect(strip.x + strip.width).toBeLessThanOrEqual(closeBox.x);

    const other = overlay.locator('[role="tab"][aria-selected="false"]');
    const id = await other.getAttribute("data-tab");
    await other.click();
    await expect(overlay.locator(`[data-tab="${id}"]`)).toHaveAttribute("aria-selected", "true");
    await overlay.locator(".tspi-tab-close").first().click();
    await expect(pill).toContainText("1");
    expect((await received()).filter((body) => body["act"] === "close-tab")).toHaveLength(1);
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const how of ["escape", "close", "outside"] as const)
  test(`后台作业弹窗(${how})连着关两下:只写给 omp 一个 Esc,正在跑的任务不停;过一会儿再按 Esc 才停(#46)`, async () => {
    test.setTimeout(120_000);
    const { launched, received, escCount, cleanup, work } = await startJobs19();
    try {
      const { page } = launched;
      await expect(page.getByTestId("pill-jobs")).toContainText("2", { timeout: 30_000 });
      await page.getByTestId("pill-jobs").click();
      const overlay = role(page, "omp.overlay.jobs");
      await expect(overlay.getByRole("tab")).toHaveCount(2);
      await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "running");
      // 走完录制里关弹窗之前的两步，假 omp 收到 Esc 就撤弹窗。
      await overlay.locator('[role="tab"][aria-selected="false"]').click();
      await overlay.locator(".tspi-tab-close").first().click();
      await expect(overlay.locator(".tspi-tab-close")).toHaveCount(1);
      expect((await received()).some((body) => body["act"] === "close-tab")).toBe(true);
      await page.getByTestId("composer-input").focus();
      const before = await escCount();
      if (how === "escape") {
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
      } else if (how === "close") await overlay.getByTestId("tsp-overlay-close").dblclick();
      else {
        const view = (await page.getByTestId("tsp-view").boundingBox())!;
        await page.mouse.dblclick(view.x + 6, view.y + view.height / 2);
      }
      await expect(overlay).toHaveCount(0);
      expect(await escCount()).toBe(before + 1);
      await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "running");
      await expect(page.getByTestId("composer-input")).toBeFocused();
      // 真要停：隔开手抖的时间再按，照常停。
      // oxlint-disable-next-line eslint/no-restricted-properties -- 等过手抖保护的时间窗（ESC_ECHO_MS），没有界面状态可等
      await page.waitForTimeout(700);
      await page.keyboard.press("Escape");
      await expect.poll(escCount).toBeGreaterThan(before + 1);
    } finally {
      await cleanup();
      await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

// omp 19.8.12 起 `steeringTarget` 默认 aside：运行中发的话由旁路当场回答，对话里要看得见问题和回答。
test("运行中插话的旁路回答(omp 19.8):问题和回答画在对话里,收起后一行放得下", async () => {
  test.setTimeout(120_000);
  const events = recordedUserEvents(loadTspFixture("aside-19")).map((entry) => entry.event["text"] as string);
  const { launched, cleanup } = await start("aside-19", {}, 4);
  try {
    const { page } = launched;
    await sendFirst(page, events[0]!);
    const input = page.getByTestId("composer-input");
    await expect(role(page, "omp.tool.bash").first()).toBeVisible({ timeout: 30_000 });
    for (const text of events.slice(1)) {
      await input.fill(text);
      await page.keyboard.press("Enter");
      await expect(role(page, "omp.btw.aside").filter({ hasText: text })).toBeVisible({ timeout: 20_000 });
    }
    const asides = role(page, "omp.btw.aside");
    await expect(role(page, "omp.btw.aside.answer").first()).toContainText("sleep 14");
    await expect(role(page, "omp.btw.aside.folded")).toHaveCount(2, { timeout: 30_000 });
    for (const locale of ["zh-CN", "en"] as const) {
      await setLocale(page, locale);
      for (const aside of await asides.all()) await expectNoOverflow(aside);
    }
  } finally {
    await cleanup();
  }
});

// omp 进程退出后，留下的最后一份对话里不能还像在跑（反馈：侧栏已是出错，对话里的 Bash 卡还在转圈、计时一直走）。
// jobs-chart 只回放到后台 bash 跑了约 6 秒（录制第 100 行），然后假 omp 退出，和 omp 意外退出一样。
test("omp 进程退出后：还在跑的工具卡画成已取消，不转圈、计时停住", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp-studio-e2e-exit-"));
  const fixture = path.join(work, "jobs-chart-cut.jsonl");
  const text = await readFile(path.join(root, "fixtures", "tsp", "jobs-chart.jsonl"), "utf8");
  await writeFile(fixture, text.split("\n").slice(0, 101).join("\n") + "\n");
  const { launched, cleanup } = await start(fixture, {}, 20, ["--exit-after-end"]);
  try {
    const { page } = launched;
    await sendFirst(page, JOBS_PROMPT);
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "error", { timeout: 30_000 });
    const card = role(page, "omp.tool.bash").last();
    await expect(card).toHaveClass(/\bst-cancelled\b/);
    await expect(page.locator('[data-testid="tsp-view"] .run-glyph[data-running]')).toHaveCount(0);
    const timer = card.locator(".tsp-tool-time");
    const shown = await timer.textContent();
    expect(shown).toMatch(/\ds/);
    // 计时不走：隔开超过一个显示单位（1 s）再看，文字不变。
    // oxlint-disable-next-line eslint/no-restricted-properties -- 断言计时在一段时间里不变：只能等过一个显示单位
    await page.waitForTimeout(1500);
    await expect(timer).toHaveText(shown!);
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("待办浮层:/todo 打开,输入框里按 Esc 关掉并被消耗(不是停止任务),焦点留在输入框", async () => {
  test.setTimeout(120_000);
  const { launched, receivedKeys, cleanup } = await start("task");
  try {
    const { page } = launched;
    await sendFirst(page, TASK_PROMPT);
    await expect(role(page, "omp.turn.usage")).toBeVisible({ timeout: 60_000 });
    const input = page.getByTestId("composer-input");
    const todo = page.getByTestId("todo-popover");
    await input.focus();
    await input.fill("/todo");
    await page.keyboard.press("Enter");
    await expect(todo).toBeVisible();
    // Esc 从输入框发出:关掉浮层、焦点还在输入框、这个 Esc 不写给 omp。
    const before = (await receivedKeys()).join("");
    await input.focus();
    await page.keyboard.press("Escape");
    await expect(todo).toHaveCount(0);
    await expect(input).toBeFocused();
    expect((await receivedKeys()).join("")).toBe(before);
  } finally {
    await cleanup();
  }
});

test('输入框上方(照 Tern):药丸 [👥 N | ⚡ N] 每段个数大于 0 才出现、各自点各自的;状态行 = 运行图标 + 翻牌计时 + 活动文字 + 右端待办板;omp 自己的 HUD(▷ N、运行状态行)和旧的"后台任务"按钮都不画;顶栏的子代理按钮一直在', async () => {
  test.setTimeout(120_000);
  const jobs = await start("jobs-chart");
  try {
    const { page } = jobs.launched;
    await sendFirst(page, JOBS_PROMPT);
    // 一个后台 bash 在跑:只有右半段(⚡ 1),没有子代理那一段;状态行里有计时和活动文字。
    const pill = page.getByTestId("pill-jobs");
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await expect(pill).toHaveAttribute("data-count", "1");
    await expect(page.getByTestId("pill-agents")).toHaveCount(0);
    // 旧的"后台任务"按钮、omp 的 HUD(▷ 1 胶囊、运行状态行)一个都不画。
    await expect(page.getByTestId("jobs-pill-bash")).toHaveCount(0);
    await expect(page.getByTestId("tsp-jobs-bar")).toHaveCount(0);
    await expect(role(page, "omp.hud")).toHaveCount(0);
    await expect(role(page, "omp.hud.seg")).toHaveCount(0);
    await expect(role(page, "omp.working")).toHaveCount(0);
    // 点右半段 = 直接让 omp 打开它的作业弹窗（点 hud 的作业胶囊：动作 jobs.open），studio 不再有中间的列表弹层。
    await pill.click();
    await expect.poll(async () => (await jobs.received()).some((event) => event["act"] === "jobs.open")).toBe(true);
    // 没有子代理时药丸没有左半段,顶栏的子代理按钮仍在:点开是空状态;和预览面板共用右栏,开一个就关另一个。
    const agentsToggle = page.getByTestId("topbar-agents");
    await agentsToggle.click();
    await expect(page.getByTestId("agents-empty")).toBeVisible();
    await expect(agentsToggle).toHaveAttribute("aria-pressed", "true");
    // 侧栏文件区里点一个文件 = 打开预览面板。
    const cwd = await page.evaluate(async () => (await globalThis.studio.listTasks())[0]!.cwd);
    await writeFile(path.join(cwd, "说明.md"), "# 说明\n");
    await page.getByTestId("file-tree-refresh").click();
    await page.locator('[data-testid=file-tree-row][data-path="说明.md"]').click();
    await expect(page.getByTestId("file-preview")).toBeVisible();
    await expect(page.getByTestId("agents-panel")).toHaveCount(0);
    await expect(agentsToggle).toHaveAttribute("aria-pressed", "false");
    await agentsToggle.click();
    await expect(page.getByTestId("agents-panel")).toBeVisible();
    await expect(page.getByTestId("file-preview")).toHaveCount(0);
    await agentsToggle.click();
    await expect(page.getByTestId("agents-panel")).toHaveCount(0);
  } finally {
    await jobs.cleanup();
  }
  const hub = await start("hub-steer");
  try {
    const { page } = hub.launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("hub-steer"))[0]!.event["text"]));
    // 两个子代理在跑:只有左半段(👥 2);点它 = 打开右栏的子代理面板(不发给 omp)。
    const pill = page.getByTestId("pill-agents");
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await expect(pill).toHaveAttribute("data-count", "2");
    await expect(page.getByTestId("pill-jobs")).toHaveCount(0);
    await pill.click();
    await expect(page.getByTestId("agents-panel")).toBeVisible();
    expect((await hub.received()).some((event) => event["act"] === "agents.open")).toBe(false);
    // 从药丸打开的也是同一个面板:顶栏按钮跟着显示为按下。
    await expect(page.getByTestId("topbar-agents")).toHaveAttribute("aria-pressed", "true");
  } finally {
    await hub.cleanup();
  }
});

test("悬停药丸的作业那一段:上方出作业卡片代替悬停提示,内容是 omp hud 作业胶囊的悬停卡片,omp 的作业小部件给了进度就有进度条", async () => {
  test.setTimeout(120_000);
  // 2 倍速:录制里有进度的那段 22 秒,20 倍速只有一秒多,进度条出来前作业可能就跑完了。
  const { launched, cleanup } = await start("jobs-chart", {}, 2);
  try {
    const { page } = launched;
    await sendFirst(page, JOBS_PROMPT);
    const pill = page.getByTestId("pill-jobs");
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await pill.hover();
    const card = page.getByTestId("jobs-card");
    await expect(card.getByTestId("jobs-card-tile")).toHaveAttribute("data-job-id", "bg_1");
    await expect(card).toContainText("npx playwright test");
    await expect(card.locator("[role=meter]")).toBeVisible({ timeout: 60_000 });
    await expect(card).toContainText(/done \d+/);
    await expect(card).toContainText(/passed \d+ · failed 0/);
    await expect(page.getByTestId("tooltip")).toHaveCount(0);
    await page.mouse.move(5, 5);
    await expect(card).toHaveCount(0);
  } finally {
    await cleanup();
  }
});

test("小窗口(800×600 / 960×600):输入框整个在窗口里,工具行不被切掉——缩的是对话滚动区,不是输入框;药丸在状态行/输入框正上方、不重叠", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("hub-steer");
  try {
    const { page, app } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("hub-steer"))[0]!.event["text"]));
    await expect(page.getByTestId("pill-agents")).toBeVisible({ timeout: 60_000 });
    for (const [width, height] of [
      [1200, 800],
      [960, 600],
      [800, 600],
    ] as const) {
      // setSize 设的是含窗口边框的外框；渲染进程的 innerWidth 等于主进程的内容宽度才算收到了新尺寸（resize 是异步的），再量布局。
      await app.evaluate(
        ({ BrowserWindow }, size: readonly [number, number]) => {
          const win = BrowserWindow.getAllWindows()[0]!;
          win.unmaximize();
          win.setSize(size[0], size[1]);
        },
        [width, height],
      );
      await expect
        .poll(async () => {
          const contentWidth =
            (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getContentSize()[0])) ?? 0;
          return (
            (await page.evaluate("window.innerWidth")) === contentWidth && contentWidth > 0 && contentWidth <= width
          );
        })
        .toBe(true);
      await expect.poll(() => page.evaluate("window.innerHeight")).toBeLessThanOrEqual(height);
      const inner = (await page.evaluate("window.innerHeight")) as number;
      const tools = await page.locator(".composer-tools").boundingBox();
      const composer = await page.locator(".composer").boundingBox();
      const pills = await page.getByTestId("status-pills").boundingBox();
      const view = await page.getByTestId("tsp-view").boundingBox();
      expect(tools).not.toBeNull();
      // 输入框整个在窗口里(工具行底边 + 面板下边距不越过窗口底)。
      expect(tools!.y + tools!.height).toBeLessThanOrEqual(inner);
      expect(composer!.y + composer!.height).toBeLessThanOrEqual(inner);
      // 药丸在输入框上方,和输入框、对话区都不重叠。
      expect(pills!.y + pills!.height).toBeLessThanOrEqual(composer!.y);
      expect(view!.y + view!.height).toBeLessThanOrEqual(pills!.y + 1);
      // 对话区还有可读的高度。
      expect(view!.height).toBeGreaterThan(120);
    }
  } finally {
    await cleanup();
  }
});

test("错误回合只留一份:错误文字只在卡片里(没有 dock 里的红色横幅),重试只有 studio 的按钮,omp 的 Retry F5 不画而 F5 仍转发;没有作业时 /jobs 给提示", async () => {
  test.setTimeout(90_000);
  const { launched, receivedKeys, cleanup } = await start("error-turn");
  try {
    const { page } = launched;
    await sendFirst(page, "Reply with exactly: hello");
    await expect(role(page, "omp.error")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("retry-turn")).toBeVisible();
    await expect(page.getByText(/Authentication Fails/)).toHaveCount(1);
    await expect(role(page, "omp.errorBanner")).toHaveCount(0);
    // 卡片上只剩复制错误、换模型两个 omp 动作。
    await expect(role(page, "omp.error.action")).toHaveCount(2);
    await expect(role(page, "omp.error")).not.toContainText("F5");
    const before = (await receivedKeys()).join("");
    await page.getByTestId("composer-input").focus();
    await page.keyboard.press("F5");
    await expect.poll(async () => (await receivedKeys()).join("").slice(before.length)).toBe("\x1b[15~");
    // 这个任务没有后台作业:/jobs 不打开浮层,给一条提示(和 /todo 没有待办时一样)。
    await page.getByTestId("composer-input").fill("/jobs");
    await page.keyboard.press("Enter");
    await expect(page.locator(".toast")).toContainText(/这个任务还没有后台任务|no background jobs/);
  } finally {
    await cleanup();
  }
});

test("omp 的快捷键(B18):输入框有焦点时 F5 / ⇧Tab / ⌃P / ⌃⇧P / ⌥P / ⌥⇧P / ⌃T / ⌥↑ 编码后写给 omp;studio 自己的键(⌥T、⌃L、⌃R 历史搜索)和普通字符不转发,⌃O 是 studio 的展开/收起、自己写一次 ⌃O", async () => {
  test.setTimeout(90_000);
  const { launched, receivedKeys, cleanup } = await start("error-turn");
  try {
    const { page } = launched;
    await sendFirst(page, "Reply with exactly: hello");
    // 错误卡上的键帽是 omp 自己写的 `Retry F5` / `Switch model ⌥P`。
    await expect(role(page, "omp.error")).toBeVisible({ timeout: 30_000 });
    const input = page.getByTestId("composer-input");
    await input.focus();
    const before = (await receivedKeys()).join("");
    const ESC = "\x1b";
    const chords: [string, string][] = [
      ["F5", `${ESC}[15~`],
      ["Shift+Tab", `${ESC}[Z`],
      ["Control+p", "\x10"],
      ["Control+Shift+P", `${ESC}[112;6u`],
      ["Alt+p", `${ESC}p`],
      ["Alt+Shift+P", `${ESC}P`],
      ["Control+t", "\x14"],
      // ⌃R 在输入框里是 studio 自己的历史搜索(Composer.tsx),不写给 omp,见下面。
      ["Alt+ArrowUp", `${ESC}[1;3A`],
    ];
    for (const [chord] of chords) await page.keyboard.press(chord);
    const expected = chords.map(([, bytes]) => bytes).join("");
    const sent = async () => JSON.stringify((await receivedKeys()).join("").slice(before.length));
    await expect.poll(sent).toBe(JSON.stringify(expected));
    // 输入框里没有多出字符;studio 自己的键不写给 omp(⌥T 切思考、⌃L 聚焦输入框);⌃O 是 studio 的"展开/收起工具卡片"，
    // 它自己把 ⌃O(\x0f) 写给 omp 一次(use-task-commands.ts)，不是输入框把按键原样转发；普通字符 x 留在输入框里。
    await expect(input).toHaveValue("");
    await page.keyboard.press("Control+r");
    await expect(page.getByTestId("history-search")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("history-search")).toHaveCount(0);
    await input.focus();
    for (const chord of ["Alt+t", "Control+l", "Control+o", "x"]) await page.keyboard.press(chord);
    await expect(input).toHaveValue("x");
    await page.keyboard.press("F5");
    await expect.poll(sent).toBe(JSON.stringify(`${expected}\x0f${ESC}[15~`));
  } finally {
    await cleanup();
  }
});

test("设置页盖着过程区:omp 的键(F5、⌃O)不写给 omp;返回后过程区原样、滚动位置不变,键照常转发", async () => {
  test.setTimeout(90_000);
  const { launched, receivedKeys, cleanup } = await start("cards");
  try {
    const { page } = launched;
    // 宽窗口：设置导航（含左上角返回）在侧栏位置；矮一点，让对话能滚。
    await page.setViewportSize({ width: 1200, height: 560 });
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    await expect(role(page, "omp.editor.ask.approval")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("composer-input").press("Control+Enter");
    await expect(role(page, "omp.tool.eval")).toBeVisible({ timeout: 30_000 });
    const scroller = page.locator('[data-testid="tsp-view"] .tsp-scroller');
    const scrollTop = () => scroller.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
    // 用滚轮离开底部（程序设 scrollTop 会被吸底拉回）：返回时不能被拉回最新。
    await scroller.hover();
    await page.mouse.wheel(0, -300);
    await expect.poll(scrollTop).toBeLessThan(
      await scroller.evaluate((el) => {
        const box = el as unknown as { scrollHeight: number; clientHeight: number };
        return box.scrollHeight - box.clientHeight - 100;
      }),
    );
    const top = await scrollTop();
    const before = (await receivedKeys()).join("");

    await page.keyboard.press("Control+Comma");
    await expect(page.getByTestId("settings-back")).toBeVisible();
    await expect(page.getByTestId("tsp-view")).toBeHidden();
    // 焦点不在任何控件上（body）时，omp 的键原本会转发给当前任务；⌃O 是 studio 的"展开/收起工具卡片"，原本也会写 ⌃O。
    await page.evaluate(() =>
      (globalThis as unknown as { document: { activeElement: { blur(): void } } }).document.activeElement.blur(),
    );
    await page.keyboard.press("F5");
    await page.keyboard.press("Control+o");

    await page.getByTestId("settings-back").click();
    await expect(role(page, "omp.tool.eval")).toBeVisible();
    expect(await scrollTop()).toBe(top);
    await page.getByTestId("composer-input").focus();
    await page.keyboard.press("F5");
    await expect
      .poll(async () => JSON.stringify((await receivedKeys()).join("").slice(before.length)))
      .toBe(JSON.stringify("\x1b[15~"));
  } finally {
    await cleanup();
  }
});

const GOAL_TEXT = "Run the shell command sleep 20 with the bash tool, then say done and mark the goal complete.";

test("目标条(TSP,omp 18.12.5 录制):/goal 由 studio 接管,目标条读输入框卡片上的 Goal 行;暂停 / 继续 / 放弃发 omp 的 /goal 命令,放弃点掉 omp 的确认选择器", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("goal-flow");
  try {
    const { page } = launched;
    await sendFirst(page, "Reply with the single word PONG and nothing else.");
    // 第一句话由主进程等 omp 输入框可发送后异步 send:等它到了 omp 再发 /goal,两者的先后才是确定的。
    await expect
      .poll(async () => (await received()).some((event) => event["ev"] === "send"), { timeout: 30_000 })
      .toBe(true);
    const strip = page.getByTestId("goal-strip");
    await expect(strip).toHaveCount(0);
    // 斜杠命令是 studio 的(不当消息发给模型):创建发出 omp 的 `/goal <文字>`,目标条出现。
    await page.getByTestId("composer-input").fill(`/goal ${GOAL_TEXT}`);
    await page.keyboard.press("Enter");
    await expect(strip).toBeVisible({ timeout: 30_000 });
    await expect(strip).toHaveAttribute("data-status", "active");
    await expect(strip).toContainText(GOAL_TEXT);
    // omp 自己的输入框卡片(含那一行 Goal 标签)不画:目标只有 studio 的这一条。
    await expect(role(page, "omp.composer.fact")).toHaveCount(0);
    await strip.getByTestId("goal-pause").click();
    await expect(strip).toHaveAttribute("data-status", "paused");
    await expect(strip.getByTestId("goal-resume")).toBeVisible();
    await strip.getByTestId("goal-resume").click();
    await expect(strip).toHaveAttribute("data-status", "active");
    // 放弃:omp 先问 "Drop goal?"(Yes / No 选择器),studio 点 Yes(activate item 0),目标条随事实行消失。
    await strip.getByTestId("goal-drop").click();
    await expect(strip).toHaveCount(0, { timeout: 30_000 });
    const sent = await received();
    expect(sent.filter((event) => event["ev"] === "send").map((event) => event["text"])).toEqual([
      "Reply with the single word PONG and nothing else.",
      `/goal ${GOAL_TEXT}`,
      "/goal pause",
      "/goal resume",
      "/goal drop",
    ]);
    expect(sent.filter((event) => event["ev"] === "activate")).toEqual([
      expect.objectContaining({ ev: "activate", item: "0" }),
    ]);
  } finally {
    await cleanup();
  }
});

test("studio 接管的斜杠命令：/mcp、/plugins 带参数时原样交给 omp，不带参数打开设置页", async () => {
  test.setTimeout(90_000);
  const { launched, received, cleanup } = await start("goal-flow");
  try {
    const { page } = launched;
    await sendFirst(page, "Reply with the single word PONG and nothing else.");
    await expect
      .poll(async () => (await received()).some((event) => event["ev"] === "send"), { timeout: 30_000 })
      .toBe(true);
    const input = page.getByTestId("composer-input");
    const sends = async () =>
      (await received()).filter((event) => event["ev"] === "send").map((event) => event["text"]);
    for (const text of ["/mcp reauth demo", "/plugins enable demo@market"]) {
      await input.fill(text);
      await page.keyboard.press("Enter");
      await expect.poll(sends, { timeout: 30_000 }).toContain(text);
    }
    await expect(page.getByTestId("settings")).toHaveCount(0);

    await input.fill("/mcp");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("settings")).toBeVisible();
    expect((await sends()).filter((text) => text === "/mcp")).toEqual([]);
  } finally {
    await cleanup();
  }
});

// issue #23:已完成的子代理被主代理用 IRC 唤醒后,omp 的 agent 节点还写着 done(omp 19.0.1 实测),studio 看它的记录文件。
// 回放 task 录制(FixOps 跑完),再往 FixOps.jsonl 里照 omp 的格式追加"收到 IRC"和"又结束"两条。
test("子代理被 IRC 唤醒:节点还是 done,记录文件接着写时面板那一行是运行中、不显示上一轮用时,👥 计 1、不能重开;又结束后回到已完成", async () => {
  test.setTimeout(120_000);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omp revive e2e-"));
  const sessionFile = path.join(scratch, "会话 文件.jsonl");
  const record = path.join(scratch, "会话 文件", "FixOps.jsonl");
  const line = (entry: object) => `${JSON.stringify(entry)}\n`;
  await writeFile(sessionFile, "{}\n");
  await mkdir(path.dirname(record));
  await writeFile(
    record,
    line({ type: "message", message: { role: "user", content: "fix" } }) +
      line({ type: "message", message: { role: "assistant", stopReason: "stop", content: [] } }),
  );
  const { launched, cleanup } = await start("task", { FAKE_TSP_SESSION_FILE: sessionFile });
  try {
    const { page } = launched;
    await sendFirst(page, TASK_PROMPT);
    await expect(page.getByTestId("task-row").first()).toHaveAttribute("data-status", "idle", { timeout: 60_000 });
    await page.getByTestId("topbar-agents").click();
    const row = page.locator('[data-testid="agents-row"][data-name="FixOps"]');
    const status = row.locator(".agents-row-status");
    await expect(status).toHaveAttribute("data-status", "done");
    await expect(row.getByTestId("agents-row-time")).toBeVisible();
    const restartable = () => page.evaluate(async () => (await globalThis.studio.listTasks())[0]?.restartable);
    await expect.poll(restartable).toBe(true);

    // 收到 IRC 之后要等第一次工具调用才算在跑（plan mode 下 omp 只记下 IRC、不唤醒，见 subagent-revival.ts）。
    await appendFile(record, line({ type: "custom_message", customType: "irc:incoming", content: "<irc>again</irc>" }));
    await appendFile(
      record,
      line({ type: "message", message: { role: "assistant", stopReason: "toolUse", content: [] } }),
    );
    await expect(status).toHaveAttribute("data-status", "running", { timeout: 10_000 });
    await expect(row.getByTestId("agents-row-time")).toHaveCount(0);
    await expect(page.getByTestId("pill-agents")).toHaveAttribute("data-count", "1");
    await expect.poll(restartable).toBe(false);
    // 进入对话、结束、插话要经过 omp 的 Hub，omp 那边它还是 done：按 done 处理，不给。
    await row.click();
    await expect(page.getByTestId("agents-detail")).toHaveAttribute("data-name", "FixOps");
    await expect(page.getByTestId("agents-focus")).toHaveCount(0);
    await expect(page.getByTestId("agents-kill")).toHaveCount(0);
    await expect(page.getByTestId("agents-steer")).toHaveCount(0);

    await appendFile(
      record,
      line({ type: "message", message: { role: "assistant", stopReason: "stop", content: [] } }),
    );
    await expect(status).toHaveAttribute("data-status", "done", { timeout: 10_000 });
    await expect(row.getByTestId("agents-row-time")).toBeVisible();
    await expect(page.getByTestId("pill-agents")).toHaveCount(0);
    await expect.poll(restartable).toBe(true);
  } finally {
    await cleanup();
    await rm(scratch, { recursive: true, force: true, maxRetries: 10 });
  }
});

// 子代理面板(omp 18.12.5 录制 hub-steer):👥 胶囊的点击被 studio 拦截,打开右栏的子代理面板而不是 omp 的 Agent Hub;
// 在面板里给 Beta 插话 = 主进程在后台走 Hub(agents.open → activate → send → focus:Main),期间面板显示"正在发给 Beta"、
// omp 的 Hub 一帧也不画出来;假 omp 只在事件和录制逐字相同时才往下放帧,所以走完就证明事件发对了。
test("子代理面板:👥 打开右栏面板(不画 omp 的 Hub),列出 Alpha / Beta;给 Beta 插话时显示正在发给 Beta,事件序列和录制一致,输入框恢复", async () => {
  test.setTimeout(120_000);
  const steerText = "Also say PINEAPPLE in your final reply.";
  const firstPrompt = String(recordedUserEvents(loadTspFixture("hub-steer"))[0]!.event["text"]);
  const { launched, received, cleanup } = await start("hub-steer");
  try {
    const { page } = launched;
    await sendFirst(page, firstPrompt);
    // 录制里两个后台子代理在跑时用户点了 👥(agents.open):假 omp 在这一步等事件。输入框上方药丸的左半段(👥 2)就是入口,omp 自己的 hud 胶囊不画。
    const pill = page.getByTestId("pill-agents");
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await pill.click();
    const panel = page.getByTestId("agents-panel");
    await expect(panel).toBeVisible();
    // 点胶囊没有把 agents.open 发给 omp(被拦截):假 omp 收到的事件里还没有它。
    expect((await received()).some((event) => event["act"] === "agents.open")).toBe(false);
    await expect(panel.getByTestId("agents-row")).toHaveCount(2);
    await expect(panel.locator('[data-testid="agents-row"][data-name="Alpha"]')).toHaveAttribute(
      "data-status",
      "running",
    );
    await expect(panel.locator('[data-testid="agents-row"][data-name="Beta"]')).toHaveAttribute(
      "data-status",
      "running",
    );
    // 同一栏只开一个面板:文件面板没有同时出现。
    await expect(page.getByTestId("file-preview")).toHaveCount(0);
    // 点行 = 选中、显示详情(进入对话在详情头部,见下一条用例)。
    await panel.locator('[data-testid="agents-row"][data-name="Beta"]').click();
    await expect(panel.getByTestId("agents-detail")).toHaveAttribute("data-name", "Beta");

    // 页面里盯着:插话期间"正在发给 Beta"出现过、omp 的 Hub(.tspi-picker)一次也没画过。
    await page.evaluate(() => {
      const g = globalThis as unknown as {
        document: {
          querySelector(s: string): { getAttribute(n: string): string | null } | null;
          documentElement: unknown;
        };
        MutationObserver: new (cb: () => void) => { observe(target: unknown, o: object): void };
        __steer: { driving: string[]; hub: boolean };
      };
      g.__steer = { driving: [], hub: false };
      new g.MutationObserver(() => {
        const banner = g.document.querySelector('[data-testid="agents-driving"]');
        if (banner) {
          const text = `${banner.getAttribute("data-op")}:${banner.getAttribute("data-name")}`;
          if (!g.__steer.driving.includes(text)) g.__steer.driving.push(text);
        }
        if (g.document.querySelector('[data-testid="tsp-view"] .tspi-picker')) g.__steer.hub = true;
      }).observe(g.document.documentElement, { subtree: true, childList: true, attributes: true });
    });
    await panel.getByTestId("agents-steer-input").fill(steerText);
    await panel.getByTestId("agents-steer-input").press("Enter");

    // 假 omp 按录制放帧:收到 agents.open → activate(Beta) → send 之后才往下走;主进程接着发聚焦行的 focus:Main 退出聚焦。
    await expect
      .poll(
        async () => (await received()).map((event) => [event["ev"], event["act"] ?? event["item"] ?? event["text"]]),
        {
          timeout: 30_000,
        },
      )
      .toEqual([
        ["send", firstPrompt],
        ["action", "agents.open"],
        ["activate", "Beta"],
        ["send", steerText],
        ["action", "focus:Main"],
      ]);
    // 驱动结束:横幅消失,输入框可用,omp 的 Hub 没画过,聚焦行也退掉了。
    await expect(panel.getByTestId("agents-driving")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByTestId("composer-input")).toBeEnabled();
    const seen = await page.evaluate(
      () => (globalThis as unknown as { __steer: { driving: string[]; hub: boolean } }).__steer,
    );
    expect(seen.driving).toContain("steer:Beta");
    expect(seen.hub).toBe(false);
    await expect(role(page, "omp.composer.focus")).toHaveCount(0);
    // 插话框清空了(成功),面板还开着。
    await expect(panel.getByTestId("agents-steer-input")).toHaveValue("");
  } finally {
    await cleanup();
  }
});

// 点子代理行只选中它、显示详情,不切过去;点详情头部的"进入对话"= 聚焦它的对话(同 omp Agent Hub 的 Enter;omp 18.12.6):
// 主进程在后台 agents.open → activate(Beta),omp 的 Hub 一帧不画,聚焦行出现后不恢复;面板收起、焦点回输入框,
// 输入框上方出现"正在给 Beta 发消息";输入框发的话走 sendPrompt(omp 把它 steer 给 Beta),"回到主会话"发 focus:Main。
test("子代理面板:点行只显示详情、不进入对话;点进入对话才聚焦(面板收起、聚焦提示出现、Hub 一帧没画),输入框发的话给 Beta,回到主会话", async () => {
  test.setTimeout(120_000);
  const steerText = "Also say PINEAPPLE in your final reply.";
  const firstPrompt = String(recordedUserEvents(loadTspFixture("hub-steer"))[0]!.event["text"]);
  // 录制里 Beta 收到插话后约 10 秒自己结束、omp 撤掉聚焦；4 倍速留 2.5 秒，够开关一次面板（面板滑动约半秒）再点"回到主会话"。
  const { launched, received, cleanup } = await start("hub-steer", {}, 4);
  try {
    const { page } = launched;
    await sendFirst(page, firstPrompt);
    await expect(page.getByTestId("pill-agents")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("pill-agents").click();
    const panel = page.getByTestId("agents-panel");
    await expect(panel.getByTestId("agents-row")).toHaveCount(2);
    // 点行:选中 Beta、显示详情,面板不收、什么也不发给 omp。
    const beta = panel.locator('[data-testid="agents-row"][data-name="Beta"]');
    await beta.click();
    await expect(panel.getByTestId("agents-detail")).toHaveAttribute("data-name", "Beta");
    await expect(beta).toHaveAttribute("aria-current", "true");
    await expect(panel.getByTestId("agents-focus")).toBeVisible();
    await expect(page.getByTestId("run-focus")).toHaveCount(0);
    expect((await received()).some((event) => event["act"] === "agents.open" || event["ev"] === "activate")).toBe(
      false,
    );

    // 盯着页面:驱动期间"正在切到 Beta"出现过,omp 的 Hub 一次也没画。
    await page.evaluate(() => {
      const g = globalThis as unknown as {
        document: {
          querySelector(s: string): { getAttribute(n: string): string | null } | null;
          documentElement: unknown;
        };
        MutationObserver: new (cb: () => void) => { observe(target: unknown, o: object): void };
        __focus: { driving: string[]; hub: boolean };
      };
      g.__focus = { driving: [], hub: false };
      new g.MutationObserver(() => {
        const banner = g.document.querySelector('[data-testid="agents-driving"]');
        if (banner) {
          const text = `${banner.getAttribute("data-op")}:${banner.getAttribute("data-name")}`;
          if (!g.__focus.driving.includes(text)) g.__focus.driving.push(text);
        }
        if (g.document.querySelector('[data-testid="tsp-view"] .tspi-picker')) g.__focus.hub = true;
      }).observe(g.document.documentElement, { subtree: true, childList: true, attributes: true });
    });
    await panel.getByTestId("agents-focus").click();
    // 假 omp 按录制放帧:收到 agents.open → activate(Beta) 才放出聚焦行;studio 不发 focus:Main(留在聚焦模式)。
    const banner = page.getByTestId("run-focus");
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await expect(banner).toContainText(/Beta/);
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId("composer-input")).toHaveAttribute("placeholder", /Beta/);
    await expect(page.getByTestId("composer-input")).toBeFocused();
    await expect(page.locator("[data-driving]")).toHaveCount(0);
    expect((await received()).map((event) => [event["ev"], event["act"] ?? event["item"] ?? event["text"]])).toEqual([
      ["send", firstPrompt],
      ["action", "agents.open"],
      ["activate", "Beta"],
    ]);
    const seen = await page.evaluate(
      () => (globalThis as unknown as { __focus: { driving: string[]; hub: boolean } }).__focus,
    );
    expect(seen.driving).toContain("focus:Beta");
    expect(seen.hub).toBe(false);

    // 聚焦中输入框发的话走普通的 send(omp 把它 steer 给 Beta):事件和录制里用户在聚焦后发的那条相同。
    await page.getByTestId("composer-input").fill(steerText);
    await page.getByTestId("composer-input").press("Enter");
    await expect.poll(async () => (await received()).at(-1)?.["text"], { timeout: 30_000 }).toBe(steerText);
    // 聚焦中再打开面板:列表看不到(omp 画的是 Beta 的会话);原因输入框上方的聚焦提示已经写着,面板里不再写一遍。
    await page.getByTestId("topbar-agents").click();
    await expect(page.getByTestId("agents-panel")).toBeVisible();
    await expect(page.getByTestId("agents-list")).toHaveCount(0);
    await expect(page.getByTestId("agents-empty")).toHaveCount(0);
    await page.getByTestId("topbar-agents").click();
    await expect(page.getByTestId("agents-panel")).toHaveCount(0);
    await page.getByTestId("run-focus-back").click();
    await expect.poll(async () => (await received()).some((event) => event["act"] === "focus:Main")).toBe(true);
    await expect(banner).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("composer-input")).not.toHaveAttribute("placeholder", /Beta/);
  } finally {
    await cleanup();
  }
});

// 子代理完成度(omp 18.12.6 录制 agent-progress,task.completionProbe):子代理跑满 2 分钟后 omp 问它完成了多少,
// 估计值进 `agent` 节点的 stats.done,同时在 wait 磁贴上画进度环 + 百分比。studio 照画磁贴,子代理面板的行和详情也显示。
test("子代理完成度(TSP):wait 磁贴画进度环和百分比,子代理面板的行和详情显示同一个估计", async () => {
  test.setTimeout(120_000);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omp agents activity e2e-"));
  const sessionFile = path.join(scratch, "session.jsonl");
  await writeFile(sessionFile, "{}\n");
  const dir = path.join(scratch, "session");
  await mkdir(dir, { recursive: true });
  const row = (message: object) => JSON.stringify({ type: "message", message });
  // 时间线页的轴从最早的记录画到现在：记录的时刻取最近的，免得在跑的那段把别的段压成 0 宽。
  const base = Date.now() - 10_000;
  const call = (id: string, name: string, args: object) => ({ type: "toolCall", id, name, arguments: args });
  const asst = (at: number, content: object[], stopReason = "toolUse") => ({
    role: "assistant",
    content,
    timestamp: base + at,
    stopReason,
  });
  await writeFile(
    path.join(dir, "Alpha.jsonl"),
    [
      row(asst(2000, [call("a1", "read", { path: "src/a.ts" })])),
      row({
        role: "toolResult",
        toolCallId: "a1",
        toolName: "read",
        isError: false,
        timestamp: base + 2100,
        content: [],
      }),
      row(asst(3000, [call("a2", "bash", { command: "npm test" })])),
      row({
        role: "toolResult",
        toolCallId: "a2",
        toolName: "bash",
        isError: true,
        timestamp: base + 3500,
        content: [{ type: "text", text: "exit code 1" }],
      }),
    ].join("\n"),
  );
  await writeFile(
    path.join(dir, "Beta.jsonl"),
    [
      row(asst(3200, [call("b1", "grep", { pattern: "TODO" })])),
      row(asst(4000, [{ type: "text", text: "All good" }], "stop")),
    ].join("\n"),
  );
  const { launched, cleanup } = await start("agent-progress", { FAKE_TSP_SESSION_FILE: sessionFile });
  try {
    const { page } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("agent-progress"))[0]!.event["text"]));
    // omp 把 Task 卡片和里面的子代理行都发成 collapsed:true(preview "none":只剩标题),studio 照画;
    // 子代理进度在下面 wait 卡片的磁贴上,omp 发 preview "children",卡片收起时磁贴也一直显示(2026-10-22 仓库所有者)。
    const task = role(page, "omp.tool.task");
    const taskHead = task.locator(".tsp-tool-head");
    await expect(taskHead).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
    await expect(task.locator(".tsp-agent")).toHaveCount(0);
    const tiles = role(page, "omp.job.tiles").locator('[data-role="omp.job.tile"]');
    await expect(tiles).toHaveCount(2, { timeout: 30_000 });
    await expect(tiles.first()).toBeVisible();
    // 两格作业磁贴同一批出现:带入场动画(opacity + translateY),按批内序号错开 40ms(0 / 40),data-enter 是延迟毫秒数。
    for (const index of [0, 1]) {
      await expect(tiles.nth(index)).toHaveAttribute("data-enter", /^(0|40)$/);
      await expect(tiles.nth(index)).toHaveCSS("animation-name", "tsp-enter");
    }
    // 录制里探针点开过 Task 卡片(toggle collapsed:false),omp 收到才往下发:点一下回放才走得下去,看完再收起来。
    await taskHead.click();
    await expect(taskHead).toHaveAttribute("aria-expanded", "true");
    const rings = role(page, "omp.job.tile.ring");
    await expect(rings).toHaveCount(2, { timeout: 60_000 });
    await expect(rings.nth(0)).toContainText("66%");
    await expect(rings.nth(1)).toContainText("55%");
    await taskHead.click();
    await expect(taskHead).toHaveAttribute("aria-expanded", "false");
    await expect(tiles.first()).toBeVisible();
    await page.getByTestId("pill-agents").click();
    const panel = page.getByTestId("agents-panel");
    const beta = panel.locator('[data-testid="agents-row"][data-name="Beta"]');
    await expect(beta.getByTestId("agents-row-progress")).toHaveText("55%");
    await expect(
      panel.locator('[data-testid="agents-row"][data-name="Alpha"]').getByTestId("agents-row-progress"),
    ).toHaveText("66%");
    // 用时在进度环左边(整秒);详情的统计格里不再有用时。录制里 omp 的 stats.age 一直是 0(19.2.1 的后台子代理也是):
    // 从主进程记下的开始时刻起算,不停在 0s。
    await expect(beta.getByTestId("agents-row-time")).toHaveText(/^[1-9]\d*s$|^\d+m \d{2}s$/);
    await expect(beta.locator('[data-testid="agents-row-time"] + [data-testid="agents-row-progress"]')).toHaveCount(1);
    // 同 omp 的 Agent Hub:一打开就有选中项(列表第一个)和它的详情;对话记录默认收起(工具调用的细节不摆出来),点开才显示。
    await expect(panel.getByTestId("agents-detail")).toHaveAttribute("data-name", "Alpha");
    // 思考强度跟在模型后面(录制里 omp 的 agent.thinking 是 thinkingLow)。
    await expect(panel.getByTestId("agents-detail-thinking")).toHaveText("Low");
    const recordToggle = panel.getByTestId("agents-record-toggle");
    await expect(recordToggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel.locator(".agents-record .step-tool")).toHaveCount(0);
    await recordToggle.click();
    await expect(recordToggle).toHaveAttribute("aria-expanded", "true");
    await expect(panel.locator(".agents-record .step-tool").first()).toBeVisible();
    await beta.click();
    await expect(panel.getByTestId("agents-detail")).toContainText("55%");

    // Ctx(omp 的 agent.stats.context,录制里 0.0081 起、随回放涨到 8.6K):列表行显示细条 + 百分比,悬停提示带 omp 的 contextLabel("8.xK / 1M")。
    const ctx = panel.getByTestId("agents-row-ctx").first();
    await expect(ctx).toHaveAttribute("data-percent", "1");
    await expect(ctx).toHaveAttribute("title", /1% ?[（(]8\.\dK \/ 1M[）)]/);
    // 详情统计栏（方案 A）：短指标一字排开在同一行，上下文独立通栏在下方且单行不被截断。
    const stats = panel.getByTestId("agents-stat");
    const statBoxes = await stats.evaluateAll((elements) =>
      elements.map((node) => {
        type Box = { getBoundingClientRect(): { y: number; height: number } };
        const element = node as unknown as Box & { querySelector(selector: string): unknown };
        const value = element.querySelector("dd") as Box & {
          textContent: string;
          scrollWidth: number;
          clientWidth: number;
        };
        const rect = element.getBoundingClientRect();
        return {
          y: rect.y,
          text: value.textContent,
          height: value.getBoundingClientRect().height,
          clipped: value.scrollWidth > value.clientWidth,
        };
      }),
    );
    expect(statBoxes.length).toBeGreaterThan(3);
    const contextStat = statBoxes.find((stat) => stat.text.includes(" / "))!;
    const metricStats = statBoxes.filter((stat) => stat !== contextStat);
    expect(metricStats.length).toBeGreaterThan(2);
    for (const metric of metricStats.slice(1)) {
      expect(Math.abs(metric.y - metricStats[0]!.y)).toBeLessThanOrEqual(1);
    }
    expect(contextStat.y).toBeGreaterThan(metricStats[0]!.y);
    expect(contextStat.clipped).toBe(false);

    // Activity 页:读两个子代理的记录文件(假 session 目录里的 Alpha.jsonl / Beta.jsonl),按时间从新到旧;过滤 All / Errors / Responses / Tools。
    await panel.getByTestId("agents-tabs-activity").click();
    const rows = panel.getByTestId("agents-activity-row");
    await expect(rows).toHaveCount(5, { timeout: 20_000 });
    // 最新的在前:Beta 的回复(4000)→ Alpha 的出错(3500)→ Beta 的 grep(3200)→ Alpha 失败的 bash(3000)→ Alpha 的 read(2000)。
    await expect(rows.nth(0)).toHaveAttribute("data-agent", "Beta");
    await expect(rows.nth(0)).toHaveAttribute("data-kind", "response");
    await expect(rows.nth(1)).toHaveAttribute("data-kind", "error");
    await expect(rows.nth(1)).toContainText("exit code 1");
    await panel.getByTestId("agents-activity-filter-errors").click();
    await expect(rows).toHaveCount(1);
    await panel.getByTestId("agents-activity-filter-responses").click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("All good");
    await panel.getByTestId("agents-activity-filter-tools").click();
    await expect(rows).toHaveCount(3);
    // 点一行 = 回到 Agents 页并选中那个子代理。
    await panel.getByTestId("agents-activity-filter-all").click();
    await rows.nth(0).click();
    await expect(panel.getByTestId("agents-detail")).toHaveAttribute("data-name", "Beta");
    await expect(panel.getByTestId("agents-list")).toBeVisible();
    // 时间线页：同一份记录，每个子代理一行（按开始时刻：Alpha 2000 在 Beta 3200 前），每次调用、每段回答一段；
    // Alpha 的 read 做完、bash 出错；点一行回到 Agents 页并选中它。
    await panel.getByTestId("agents-tabs-timeline").click();
    const lanes = panel.getByTestId("agents-timeline-lane");
    await expect(lanes).toHaveCount(2, { timeout: 20_000 });
    await expect(lanes.nth(0)).toHaveAttribute("data-name", "Alpha");
    await expect(lanes.nth(1)).toHaveAttribute("data-name", "Beta");
    const alphaSpans = lanes.nth(0).getByTestId("agents-timeline-span");
    await expect(alphaSpans).toHaveCount(2);
    await expect(alphaSpans.nth(0)).toHaveAttribute("data-state", "ok");
    await expect(alphaSpans.nth(0)).toHaveAttribute("data-tool", "read");
    await expect(alphaSpans.nth(1)).toHaveAttribute("data-state", "error");
    await expect(alphaSpans.nth(1)).toHaveAttribute("title", /^bash · npm test\n/);
    const betaSpans = lanes.nth(1).getByTestId("agents-timeline-span");
    await expect(betaSpans).toHaveCount(2);
    await expect(betaSpans.nth(0)).toHaveAttribute("data-tool", "grep");
    await expect(betaSpans.nth(1)).toHaveAttribute("data-state", "reply");
    // 段的位置按时间：Alpha 的 bash（3000 起）在 read（2000 起）右边。
    const [readBox, bashBox] = [await alphaSpans.nth(0).boundingBox(), await alphaSpans.nth(1).boundingBox()];
    expect(bashBox!.x).toBeGreaterThan(readBox!.x + readBox!.width);
    await lanes.nth(0).click();
    await expect(panel.getByTestId("agents-detail")).toHaveAttribute("data-name", "Alpha");
    await expect(panel.getByTestId("agents-list")).toBeVisible();
    // 窄窗口、中英文下统计格不越界(放不下的值省略号,不撑出格子)。
    await page.setViewportSize({ width: 900, height: 700 });
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await expectNoOverflow(panel.getByTestId("agents-detail"));
      await panel.getByTestId("agents-tabs-timeline").click();
      await expectNoOverflow(panel.getByTestId("agents-timeline"));
      await panel.getByTestId("agents-tabs-agents").click();
    }
  } finally {
    await cleanup();
    await rm(scratch, { recursive: true, force: true });
  }
});

// 减少动效:磁贴不错开(data-enter 恒为 0)、入场不位移(--travel-sm 为 0,keyframes 的 translateY 是 0),只留 --dur-fade 的淡入。
test("作业磁贴入场(TSP,减少动效):不错开、不位移", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("agent-progress");
  try {
    const { page } = launched;
    await page.emulateMedia({ reducedMotion: "reduce" });
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("agent-progress"))[0]!.event["text"]));
    const tiles = role(page, "omp.job.tiles").locator('[data-role="omp.job.tile"]');
    await expect(tiles).toHaveCount(2, { timeout: 30_000 });
    for (const index of [0, 1]) {
      await expect(tiles.nth(index)).toHaveAttribute("data-enter", "0");
      await expect(tiles.nth(index)).toHaveCSS("animation-delay", "0s");
    }
    const travel = await tiles.first().evaluate((el) => {
      const win = globalThis as unknown as {
        getComputedStyle(node: unknown): { getPropertyValue(name: string): string };
      };
      return win.getComputedStyle(el).getPropertyValue("--travel-sm");
    });
    expect(travel.trim()).toBe("0px");
  } finally {
    await cleanup();
  }
});

// 旁路提问面板(omp 18.12.5 录制 btw):omp 在 TSP 下把 /btw 画成 layer 里的 modal 弹窗,studio 的 BtwPanel 读它的问答、
// 不画 omp 的弹窗;提问 / 追问 / 取消都是主进程在后台对弹窗发的事件(action / select / edit),回答收尾后自动关弹窗。
// 假 omp 只在事件和录制逐字相同时才往下放帧,所以走完就证明事件发对了;话题 id 靠会话旁边的 btw-history/,
// 这里在假 omp 收到 `/btw <问题>` 时写(和真实 omp 一样)。
test("旁路提问面板(TSP):长主对话中问答和追问可读,再问、取消的事件序列和录制一致", async () => {
  test.setTimeout(120_000);
  const events = recordedUserEvents(loadTspFixture("btw")).map((entry) => entry.event);
  const originalQuestion = "Reply with exactly the word: pong";
  const openingQuestion = `${"现在整体任务进展如何，已经完成哪些工作，还有哪些没有完成？请按任务说明。".repeat(3)} ${originalQuestion}`;
  events.find((event) => event["text"] === `/btw ${originalQuestion}`)!["text"] = `/btw ${openingQuestion}`;
  const originalNote = String(events[0]!["text"]);
  const note = `${originalNote}\n\n`.repeat(300).trim();
  events[0]!["text"] = note;
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omp btw e2e-"));
  // 加长主对话、首问和追问答案，交互仍按原录制回放。
  const fixture = path.join(scratch, "btw-long.jsonl");
  await writeFile(
    fixture,
    (await readFile(path.join(root, "fixtures", "tsp", "btw.jsonl"), "utf8"))
      .replaceAll(JSON.stringify(originalNote), JSON.stringify(note))
      .replaceAll(originalQuestion, openingQuestion)
      .replaceAll(JSON.stringify("gamma"), JSON.stringify("gamma\n\n".repeat(50).trim())),
  );
  const sessionFile = path.join(scratch, "session.jsonl");
  await writeFile(sessionFile, "{}\n");
  const { launched, received, cleanup } = await start(fixture, { FAKE_TSP_SESSION_FILE: sessionFile });
  const topics: Record<string, { id: string; answer: string; status: string }> = {
    [`/btw ${openingQuestion}`]: { id: "15af3d5a2937f9fd", answer: "pong", status: "complete" },
    "/btw Reply with exactly the word: ping": { id: "15af3d67d7b7f9ff", answer: "ping", status: "complete" },
    "/btw Write a 400 word essay about trees.": { id: "15af3d7a2c37fa00", answer: "# Trees", status: "cancelled" },
  };
  const written = new Set<string>();
  // omp 收到问题就把话题落到会话旁边的 btw-history/(测试进程里轮询假 omp 的收件记录来写)。
  const writer = setInterval(() => {
    void received().then(async (sent) => {
      for (const event of sent) {
        const text = event["text"];
        const topic = typeof text === "string" ? topics[text] : undefined;
        if (event["ev"] !== "send" || !topic || typeof text !== "string" || written.has(topic.id)) continue;
        written.add(topic.id);
        const dir = path.join(scratch, "session", "btw-history");
        await mkdir(dir, { recursive: true });
        const now = Date.now();
        await writeFile(
          path.join(dir, `entry-${topic.id}.json`),
          JSON.stringify({
            question: text.slice(5),
            answer: topic.answer,
            status: topic.status,
            createdAt: now,
            updatedAt: now,
            id: topic.id,
            leafId: "leaf",
          }),
        );
      }
    });
  }, 50);
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 900, height: 700 });
    await sendFirst(page, note);
    // 第一句话由主进程等 omp 输入框可发送后异步 send:等它到了 omp 再问 /btw,事件先后才和录制一致。
    await expect
      .poll(async () => (await received()).some((event) => event["ev"] === "send"), { timeout: 30_000 })
      .toBe(true);
    // omp 的旁路提问弹窗一次也不能画出来(overlay 节点的 data-id 是 layer.ov-*)。
    await page.evaluate(() => {
      const g = globalThis as unknown as {
        document: { querySelector(s: string): unknown; documentElement: unknown };
        MutationObserver: new (cb: () => void) => { observe(target: unknown, o: object): void };
        __btwOverlay: boolean;
      };
      g.__btwOverlay = false;
      new g.MutationObserver(() => {
        if (g.document.querySelector('[data-testid="tsp-view"] [data-id^="layer.ov-"]')) g.__btwOverlay = true;
      }).observe(g.document.documentElement, { subtree: true, childList: true, attributes: true });
    });

    const panel = page.getByTestId("btw-panel");
    const composer = page.getByTestId("composer-input");
    const turns = panel.getByTestId("btw-turn");
    // 1) 输入框里 /btw <问题>:studio 接管(tsp: studio),打开面板、问 omp;主轮还在输出时就能问。
    await composer.fill(`/btw ${openingQuestion}`);
    // 斜杠菜单只在"正在输入命令名"（没有空格）时开；带了问题的整句 fill 进去后菜单是关的，Enter 才是发送而不是选菜单项。
    await expect(page.getByTestId("slash-menu")).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await expect(turns).toHaveCount(1);
    await expect(turns.first()).toHaveAttribute("data-status", "complete", { timeout: 30_000 });
    await expect(turns.first()).toContainText("pong");
    await expectNoOverflow(panel);
    await expect(turns.first().locator(".btw-q")).toBeInViewport({ ratio: 1 });
    await expect(turns.first().locator(".md")).toBeInViewport({ ratio: 1 });
    await expect(async () => {
      const question = await turns.first().locator(".btw-q").boundingBox();
      const answer = await turns.first().locator(".md").boundingBox();
      expect(question).not.toBeNull();
      expect(answer).not.toBeNull();
      expect(question!.x).toBeGreaterThan(answer!.x + 20);
      expect(Math.abs(question!.x + question!.width - answer!.x - answer!.width)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 5_000 });
    await expect(turns.first().locator(".btw-q")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(turns.first().locator(".btw-q")).toHaveText(openingQuestion);
    await page.setViewportSize({ width: 545, height: 560 });
    await expectNoOverflow(panel);
    await page.setViewportSize({ width: 900, height: 700 });
    // 2) 面板里"新话题"再问 ping:两个话题标签。
    await panel.getByTestId("btw-new-topic").click();
    await panel.getByTestId("btw-input").fill("Reply with exactly the word: ping");
    await panel.getByTestId("btw-input").press("Enter");
    await expect(panel.locator('[data-testid^="btw-topics-"]')).toHaveCount(2, { timeout: 30_000 });
    await expect(turns.first()).toHaveAttribute("data-status", "complete", { timeout: 30_000 });
    await expect(turns.first()).toContainText("ping");
    // 3) 选回 pong 话题追问:主进程在后台开历史 → select → follow-up → 填字 → send。
    // 完整问题保存在 title 上，选回首问以 pong 结尾的话题。
    await panel.locator('[data-testid^="btw-topics-"][title$="pong"]').click();
    await expect(turns.first()).toContainText("pong");
    await panel.getByTestId("btw-input").fill("Say gamma");
    await panel.getByTestId("btw-input").press("Enter");
    await expect(turns).toHaveCount(2, { timeout: 30_000 });
    await expect(turns.nth(1)).toHaveAttribute("data-status", "complete", { timeout: 30_000 });
    await expect(turns.nth(1)).toContainText("gamma");
    for (const theme of ["dark", "light"] as const) {
      await setLocaleTheme(page, "en", theme);
      const followUp = (await turns.nth(1).locator(".btw-q").boundingBox())!;
      const reply = (await turns.nth(1).locator(".md").boundingBox())!;
      expect(followUp.x).toBeGreaterThan(reply.x + 20);
      expect(Math.abs(followUp.x + followUp.width - reply.x - reply.width)).toBeLessThanOrEqual(1);
      await expect(turns.nth(1).locator(".btw-q")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    }
    await setLocaleTheme(page, "en", "light");
    await expectNoOverflow(panel);
    await turns.nth(1).locator(".btw-q").scrollIntoViewIfNeeded();
    await expect(turns.nth(1).locator(".btw-q")).toBeInViewport({ ratio: 1 });
    const lastParagraph = turns.nth(1).locator(".md p").last();
    await lastParagraph.scrollIntoViewIfNeeded();
    await expect(lastParagraph).toBeInViewport({ ratio: 1 });
    const mainPanel = (await page.getByTestId("main-panel").boundingBox())!;
    expect((await panel.boundingBox())!.height).toBeLessThanOrEqual(mainPanel.height * 0.45 + 1);
    await expect(page.getByTestId("composer-input")).toBeInViewport({ ratio: 1 });
    // 复制答案:头部的按钮把当前话题最新一问的答案写进系统剪贴板(渲染进程剪贴板),图标变成对勾(读屏播报"已复制"),不弹 toast。
    const unlock = await lockClipboard();
    try {
      await launched.app.evaluate(({ clipboard }) => clipboard.writeText("原来的内容"));
      await panel.getByTestId("btw-copy-answer").click();
      await expect
        .poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10_000 })
        .toContain("gamma");
      await expect(panel.getByTestId("btw-copy-answer")).toContainText(/已复制|Copied/);
    } finally {
      await unlock();
    }
    // 4) 长回答:回答中面板显示"取消提问",点它 → 已取消,保留已收到的部分。
    await panel.getByTestId("btw-new-topic").click();
    await panel.getByTestId("btw-input").fill("Write a 400 word essay about trees.");
    await panel.getByTestId("btw-input").press("Enter");
    await expect(panel.getByTestId("btw-cancel")).toBeVisible({ timeout: 30_000 });
    await panel.getByTestId("btw-cancel").click();
    await expect(turns.first()).toHaveAttribute("data-status", "cancelled", { timeout: 30_000 });
    await expect(turns.first()).toContainText("Trees");

    // omp 的弹窗没画过;假 omp 收到的事件和录制逐字相同(第一句主轮消息 + 提问 / 关弹窗 / 追问 / 取消)。
    expect(await page.evaluate(() => (globalThis as unknown as { __btwOverlay: boolean }).__btwOverlay)).toBe(false);
    await expect.poll(async () => (await received(["edit"])).length, { timeout: 30_000 }).toBe(events.length);
    expect(await received(["edit"])).toEqual(events);
    // 面板之外 omp 的主对话里没有 "/btw" 这句话。
    await expect(role(page, "omp.user").filter({ hasText: "/btw" })).toHaveCount(0);
  } finally {
    clearInterval(writer);
    await cleanup();
    await rm(scratch, { recursive: true, force: true });
  }
});

// 旁路提问面板(omp 19.0.1 录制 btw-19):新问题画成 main 里的便签(omp.btw.note),追问仍走历史弹窗。studio 读便签、不画它,
// 取消是对便签发 `action btw-stop`;假 omp 只在事件和录制逐字相同时往下放帧。
test("旁路提问面板(TSP,omp 19 便签):问、再问、追问、取消都能用,omp 的便签和弹窗一次也没画", async () => {
  test.setTimeout(120_000);
  const events = recordedUserEvents(loadTspFixture("btw-19")).map((entry) => entry.event);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "omp btw19 e2e-"));
  const sessionFile = path.join(scratch, "session.jsonl");
  await writeFile(sessionFile, "{}\n");
  const { launched, received, cleanup } = await start("btw-19", { FAKE_TSP_SESSION_FILE: sessionFile });
  const topics: Record<string, string> = {
    "/btw Reply with exactly the word: pong": "15d63b0638e5fe76",
    "/btw Reply with exactly the word: ping": "15d63b07e4e5fe77",
    "/btw Write a 400 word essay about trees.": "15d63b0aa3a5fe78",
  };
  const written = new Set<string>();
  const writer = setInterval(() => {
    void received().then(async (sent) => {
      for (const event of sent) {
        const text = event["text"];
        const id = typeof text === "string" ? topics[text] : undefined;
        if (event["ev"] !== "send" || id === undefined || typeof text !== "string" || written.has(id)) continue;
        written.add(id);
        const dir = path.join(scratch, "session", "btw-history");
        await mkdir(dir, { recursive: true });
        const now = Date.now();
        await writeFile(
          path.join(dir, `entry-${id}.json`),
          JSON.stringify({
            question: text.slice(5),
            answer: "",
            status: "running",
            createdAt: now,
            updatedAt: now,
            id,
            leafId: "leaf",
          }),
        );
      }
    });
  }, 50);
  try {
    const { page } = launched;
    await page.evaluate(() => {
      const g = globalThis as unknown as {
        document: { querySelector(s: string): unknown; documentElement: unknown };
        MutationObserver: new (cb: () => void) => { observe(target: unknown, o: object): void };
        __btwDrawn: boolean;
      };
      g.__btwDrawn = false;
      new g.MutationObserver(() => {
        if (
          g.document.querySelector(
            '[data-testid="tsp-view"] [data-role^="omp.btw.note"], [data-testid="tsp-view"] [data-role="omp.overlay.btwHistory"]',
          )
        )
          g.__btwDrawn = true;
      }).observe(g.document.documentElement, { subtree: true, childList: true, attributes: true });
    });
    // 先有任务(录制里第一句是主会话的消息),再问 /btw。
    await sendFirst(page, String(events[0]!["text"]));
    await expect
      .poll(async () => (await received()).some((event) => event["ev"] === "send"), { timeout: 30_000 })
      .toBe(true);
    const panel = page.getByTestId("btw-panel");
    const composer = page.getByTestId("composer-input");
    const turns = panel.getByTestId("btw-turn");
    await composer.fill("/btw Reply with exactly the word: pong");
    await expect(page.getByTestId("slash-menu")).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(turns).toHaveCount(1, { timeout: 30_000 });
    await expect(turns.first()).toHaveAttribute("data-status", "complete", { timeout: 30_000 });
    await expect(turns.first()).toContainText("pong");
    await panel.getByTestId("btw-new-topic").click();
    await panel.getByTestId("btw-input").fill("Reply with exactly the word: ping");
    await panel.getByTestId("btw-input").press("Enter");
    await expect(panel.locator('[data-testid^="btw-topics-"]')).toHaveCount(2, { timeout: 30_000 });
    await expect(turns.first()).toContainText("ping");
    await panel.locator('[data-testid^="btw-topics-"][title$="pong"]').click();
    await panel.getByTestId("btw-input").fill("Now reply with exactly the word: again");
    await panel.getByTestId("btw-input").press("Enter");
    await expect(turns).toHaveCount(2, { timeout: 30_000 });
    await expect(turns.nth(1)).toHaveAttribute("data-status", "complete", { timeout: 30_000 });
    await expect(turns.nth(1)).toContainText("again");
    await panel.getByTestId("btw-new-topic").click();
    await panel.getByTestId("btw-input").fill("Write a 400 word essay about trees.");
    await panel.getByTestId("btw-input").press("Enter");
    await expect(panel.getByTestId("btw-cancel")).toBeVisible({ timeout: 30_000 });
    await panel.getByTestId("btw-cancel").click();
    await expect(turns.first()).toHaveAttribute("data-status", "cancelled", { timeout: 30_000 });
    // 取消保留已经收到的部分。
    await expect(turns.first()).toContainText("Standing Archive");

    expect(await page.evaluate(() => (globalThis as unknown as { __btwDrawn: boolean }).__btwDrawn)).toBe(false);
    await expect.poll(async () => (await received(["edit"])).length, { timeout: 30_000 }).toBe(events.length);
    expect(await received(["edit"])).toEqual(events);
  } finally {
    clearInterval(writer);
    await cleanup();
    await rm(scratch, { recursive: true, force: true });
  }
});

// 对话区按剩下的高度分（flex-basis 0）：长对话不会把旁路提问面板、终端这些能收缩的兄弟按比例压扁（#12：旁路提问被压成一条、文字被裁）。
test("长对话里打开旁路提问和终端：两者都是自己的高度，不被对话区挤扁", async () => {
  test.setTimeout(90_000);
  const { launched, cleanup } = await start("user-long");
  try {
    const { page } = launched;
    await sendFirst(page, '用 bash 运行 python -c "print(1+1)",只运行这一条命令。');
    const bubble = role(page, "omp.user").first();
    await expect(bubble).toContainText("第 1 行", { timeout: 30_000 });
    // 展开 80 行的用户气泡：对话内容远高于主区。
    await bubble.locator(".tsp-more").click();
    // 可滚动的内容比可见高度多出多少（倍数）；面板 overflow: hidden，被压扁时同样大于 1。
    const overflow = (locator: Locator) =>
      locator.evaluate((el) => {
        const box = el as unknown as { scrollHeight: number; clientHeight: number };
        return box.scrollHeight / box.clientHeight;
      });
    await expect.poll(() => overflow(page.locator(".tsp-scroller"))).toBeGreaterThan(2);
    const input = page.getByTestId("composer-input");
    await input.fill("/btw ");
    await input.press("Enter");
    const panel = page.getByTestId("btw-panel");
    await expect(panel).toBeVisible();
    await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+\``);
    const terminal = page.getByTestId("terminal-panel");
    await expect(terminal).toBeVisible();
    const stored = (await page.evaluate(() => globalThis.studio.getShellState())).terminalHeight;
    await expect
      .poll(async () => ({
        btwClipped: (await overflow(panel)) > 1.01,
        terminal: Math.round((await terminal.boundingBox())?.height ?? 0),
      }))
      .toEqual({ btwClipped: false, terminal: stored });
    // 窗口最小、字号最大时（800×560、22/15 缩放的视口）：放不下时旁路提问和终端让出高度，面板自己不被裁（标题行、输入行都在）。
    await page.setViewportSize({ width: 545, height: 382 });
    await expect
      .poll(async () => ({
        btwClipped: (await overflow(panel)) > 1.01,
        terminalUsable: ((await terminal.boundingBox())?.height ?? 0) >= 119.5,
        headVisible: await panel.locator(".btw-head").isVisible(),
      }))
      .toEqual({ btwClipped: false, terminalUsable: true, headVisible: true });
  } finally {
    await cleanup();
  }
});

test("排队消息按 Esc(omp 18.12.6 录制,Ctrl+Enter = /queue):任务停止,omp 写回它自己输入框的排队文字回到 studio 输入框,omp 的输入框被清空", async () => {
  test.setTimeout(90_000);
  // 假 omp 在收到 Esc 键之前不放最后一帧(那一帧删掉排队区、把排队文字写进 omp 的输入框,和真实 omp 按 Esc 时一样)。
  // 运行中"稍后"发出的是 omp 的 `/queue <文字>`(录制里 omp 的 follow-up 队列);Esc 后写回输入框的是不带 /queue 的原文。
  const [first, queued] = recordedUserEvents(loadTspFixture("queue-follow-up-esc")).filter(
    (entry) => entry.event["ev"] === "send",
  );
  const wireText = String(queued!.event["text"]);
  const queuedText = wireText.replace(/^\/queue /, "");
  const { launched, received, receivedKeys, cleanup } = await start("queue-follow-up-esc");
  try {
    const { page } = launched;
    await sendFirst(page, String(first!.event["text"]));
    const input = page.getByTestId("composer-input");
    // 运行中:Ctrl+Enter(稍后)发出第二句,它进 omp 的排队区;studio 输入框清空。
    await expect(page.getByTestId("stop-button")).toBeVisible({ timeout: 30_000 });
    await input.fill(queuedText);
    await input.press("Control+Enter");
    await expect
      .poll(async () => (await received()).filter((body) => body["ev"] === "send" && body["text"] === wireText).length)
      .toBe(1);
    await expect(input).toHaveValue("");
    // 排队区(dock 里的 omp.queue.item)画出了这句话 = 这一帧已到主进程和渲染进程(Esc 时没有排队消息就不会等输入框)。
    await expect(role(page, "omp.queue.item")).toContainText(queuedText, { timeout: 15_000 });
    expect(await receivedKeys()).not.toContain("\x1b");

    await input.press("Escape");
    await expect(input).toHaveValue(queuedText, { timeout: 15_000 });
    expect((await receivedKeys()).join("")).toContain("\x1b");
    // omp 的输入框被清空(edit 把整段排队文字替换成空),不会留着一份没人画的文字。
    await expect
      .poll(async () => (await received(["edit"])).filter((body) => body["ev"] === "edit"))
      .toEqual([expect.objectContaining({ from: 0, to: queuedText.length, text: "" })]);
    await expect(page.getByTestId("stop-button")).toHaveCount(0, { timeout: 15_000 });
  } finally {
    await cleanup();
  }
});

// 排队区一行：排队的文字（grow + 一行省略号）+ 右边的 ⌥↑ Edit。拿 queue-follow-up-esc 的实录把排队文字换成一长句再回放。
test("排队区：排队的文字很长时只截断它自己，右边的 ⌥↑ Edit 保持一行、不出界（窄窗口，中英文）", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp-studio-e2e-queue-"));
  const fixture = path.join(work, "queue-long.jsonl");
  const short = "queued-b2: reply with exactly OK";
  const long = `${short} ${"and keep every river fact short ".repeat(8).trim()}`;
  const text = await readFile(path.join(root, "fixtures", "tsp", "queue-follow-up-esc.jsonl"), "utf8");
  await writeFile(fixture, text.replaceAll(short, long));
  const first = recordedUserEvents(loadTspFixture("queue-follow-up-esc")).find((entry) => entry.event["ev"] === "send");
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await sendFirst(page, String(first!.event["text"]));
    const input = page.getByTestId("composer-input");
    await expect(page.getByTestId("stop-button")).toBeVisible({ timeout: 30_000 });
    await input.fill(long);
    await input.press("Control+Enter");
    await expect(role(page, "omp.queue.item")).toHaveCount(1, { timeout: 15_000 });
    await page.setViewportSize({ width: 900, height: 700 });
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      const edit = role(page, "omp.queue.edit");
      const label = edit.getByText("Edit", { exact: true });
      // "Edit" 一行：高度不超过一行字，没有被挤成一个字母一行。
      expect((await label.boundingBox())!.height).toBeLessThan(24);
      await expectNoOverflow(role(page, "omp.queue.item"));
    }
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("待办板(omp 18.12.6 录制 todo-commands):⋯ 菜单发 /todo drop,添加条目发 /todo append(阶段、任务都加引号),复制为 Markdown 和 omp 的 /todo 同文,已做完的阶段默认收起、展开全部", async () => {
  test.setTimeout(120_000);
  const todo = await start("todo-commands");
  try {
    const { page } = todo.launched;
    const commands = recordedUserEvents(loadTspFixture("todo-commands"))
      .map((entry) => String(entry.event["text"]))
      .slice(0, 7);
    expect(commands.at(-1)).toBe("/todo done");
    const taskId = await page.evaluate(async () => {
      const [p] = await globalThis.studio.listProjects();
      return (await globalThis.studio.createTask({ projectId: p!.id })).id;
    });
    await openTaskRow(page);
    // 回放里录的前 7 条命令：三次 append、start、done；每条等 omp 回应（假 omp 收到和录制一样的 send 才继续）。
    for (const text of commands) {
      await page.evaluate(
        ([id, body]) => globalThis.studio.sendPrompt(id as never, { text: body!, whenBusy: "steer" }),
        [taskId, text],
      );
    }
    const board = page.getByTestId("todo-board");
    await expect(board).toHaveText(/3\/3/, { timeout: 60_000 });
    await board.click();
    await expectOnTop(page.getByTestId("todo-popover"));
    // 全部做完：三个阶段默认收起，只剩阶段头；展开全部之后三条都在。
    await expect(page.getByTestId("todo-phase")).toHaveCount(2);
    await expect(page.getByTestId("todo-item")).toHaveCount(0);
    await page.getByTestId("todo-expand-all").click();
    await expect(page.getByTestId("todo-item")).toHaveCount(3);

    // 复制为 Markdown：本地拼，剪贴板里和 omp `/todo` 弹出的 Markdown 同文（末尾多一个换行）。
    // Windows 上 Chromium 写系统剪贴板时把 \n 换成 \r\n，比较前换回来。
    const unlock = await lockClipboard();
    try {
      await page.getByTestId("todo-copy").click();
      await expect
        .poll(async () =>
          (await todo.launched.app.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, "\n"),
        )
        .toBe("# Alpha\n- [x] Write tests\n- [x] Fix bug\n\n# Beta\n- [x] Ship it\n");
      await expect(page.getByTestId("todo-copy")).toContainText(/已复制|Copied/);
    } finally {
      await unlock();
    }

    // ⋯ 菜单：已完成的条目只剩 放弃 / 删除；点放弃 → omp 收到 /todo drop <内容>。
    await page.getByTestId("todo-item-more").first().click();
    const menu = page.getByTestId("todo-item-menu");
    await expect(menu.getByTestId("todo-op-drop")).toBeVisible();
    await expect(menu.getByTestId("todo-op-done")).toHaveCount(0);
    await expect(page.getByTestId("todo-item-menu")).toBeVisible();
    await menu.getByTestId("todo-op-drop").click();
    await expect
      .poll(async () => (await todo.received()).map((event) => event["text"]))
      .toContain("/todo drop Write tests");

    // 添加条目：阶段可选；写了阶段就是 /todo append "阶段" "任务"。
    await page.getByTestId("todo-add").click();
    await page.getByTestId("todo-add-text").fill("write the docs");
    await page.getByTestId("todo-add-phase").fill("Alpha");
    await expect(page.getByTestId("todo-add-form")).toBeVisible();
    await page.getByTestId("todo-add-submit").click();
    await expect
      .poll(async () => (await todo.received()).map((event) => event["text"]))
      .toContain('/todo append "Alpha" "write the docs"');
  } finally {
    await todo.cleanup();
  }
});

test("待办浮层在输入框上方那块的展开动画里点开也露得出来:展开动画的结束事件丢了也不会一直裁着(#43)", async () => {
  test.setTimeout(120_000);
  const todo = await start("todo-commands");
  try {
    const { page } = todo.launched;
    // 录制的头两条：`/todo`（还没有待办）、第一条 `/todo append`（待办出现）。
    const commands = recordedUserEvents(loadTspFixture("todo-commands"))
      .map((entry) => String(entry.event["text"]))
      .slice(0, 2);
    expect(commands).toEqual(["/todo", expect.stringMatching(/^\/todo append /)]);
    const taskId = await page.evaluate(async () => {
      const [p] = await globalThis.studio.listProjects();
      return (await globalThis.studio.createTask({ projectId: p!.id })).id;
    });
    await openTaskRow(page);
    // 展开动画的结束事件丢了（同一帧里收起又展开时会这样，ui/Reveal.tsx）：这里让展开阶段不放动画，animationend 永远不来。
    // 修之前展开阶段的 overflow: hidden 一直留着，待办浮层只剩露在输入框上方那块里的一截阴影。
    await page.addStyleTag({ content: '.reveal[data-phase="enter"] { animation: none !important; }' });
    // 空闲、没有待办时输入框上方那块不在；第一条 /todo append 让待办板出现，整块正在展开时就点开它。
    for (const text of commands)
      await page.evaluate(
        ([id, body]) => globalThis.studio.sendPrompt(id as never, { text: body!, whenBusy: "steer" }),
        [taskId, text],
      );
    const board = page.getByTestId("todo-board");
    await expect(board).toBeVisible({ timeout: 60_000 });
    const reveal = page.getByTestId("composer-stack").locator(".reveal", { has: board });
    await expect(reveal).toHaveAttribute("data-phase", "enter");
    await board.click();
    // 浮层是在裁剪还在时摆的：不能按那块的高度算（可用高度 0），裁剪没了以后要整个露出来。
    await expectOnTop(page.getByTestId("todo-popover"));
    await expect(reveal).not.toHaveAttribute("data-phase", /./);
  } finally {
    await todo.cleanup();
  }
});

test("Shell / Python 标签:输入框以 ! 或 $ 开头时工具行出现标签，点开的开关改输入框文字的前缀(! ↔ !!、$ ↔ $$)；普通消息没有标签", async () => {
  // 只要一个有输入框的任务。不用 jobs-chart：那份录制在 64 秒处有探针往 omp 输入框里敲的 "/jobs"，
  // 跑得慢时会被"omp 输入框的文字回到 studio 输入框"搬进来，和这里填的文字混在一起。
  const task = await start("error-turn");
  try {
    const { page } = task.launched;
    await sendFirst(page, "Reply with exactly: hello");
    const input = page.getByTestId("composer-input");
    const tag = page.getByTestId("shell-tag");
    await input.fill("hello");
    await expect(tag).toHaveCount(0);
    await input.fill("!ls -la");
    await expect(tag).toHaveText(/Shell/);
    await tag.click();
    const toggle = page.getByTestId("shell-in-context");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(input).toHaveValue("!!ls -la");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(input).toHaveValue("!ls -la");
    await input.fill("$ print(1)");
    await expect(tag).toHaveText(/Python/);
    if ((await page.getByTestId("shell-pop").count()) === 0) await tag.click();
    await expect(page.getByTestId("shell-pop")).toBeVisible();
    await page.getByTestId("shell-in-context").click();
    await expect(input).toHaveValue("$$ print(1)");
    // 单 $ 后面像 shell 命令的不是 Python：没有标签。
    await input.fill("$ git status");
    await expect(tag).toHaveCount(0);
  } finally {
    await task.cleanup();
  }
});

test("作业卡片标出类型:悬停药丸的作业那一段，每个作业块里有类型标签(bash)；药丸数 = 除子代理外的作业", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("jobs-chart", {}, 2);
  try {
    const { page } = launched;
    await sendFirst(page, JOBS_PROMPT);
    const pill = page.getByTestId("pill-jobs");
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await expect(pill).toHaveAttribute("data-count", "1");
    const card = page.getByTestId("jobs-card");
    await pill.hover();
    await expect(card.getByTestId("jobs-card-type")).toHaveText("bash");
    await expect(card.getByTestId("jobs-card-type")).toHaveAttribute("data-type", "bash");
  } finally {
    await cleanup();
  }
});

test("窗口很矮、作业卡片比药丸上方的空间高时：卡片不出窗口顶，多出的截掉", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("jobs-chart", {}, 2);
  try {
    const { page } = launched;
    await sendFirst(page, JOBS_PROMPT);
    const pill = page.getByTestId("pill-jobs");
    await expect(pill).toBeVisible({ timeout: 60_000 });
    // 比窗口最小（800×560、字号 22 时约 545×382）还矮：药丸上方放不下一整张卡片（作业多时 382 高也会这样）。
    await page.setViewportSize({ width: 545, height: 200 });
    await pill.hover();
    const card = page.getByTestId("jobs-card");
    await expect(card.getByTestId("jobs-card-tile")).toHaveCount(1);
    // 等进度条和说明行都出来（卡片长到最高）再量。
    await expect(card.locator("[role=meter]")).toBeVisible({ timeout: 60_000 });
    await expect(card).toContainText(/done \d+/);
    await expect
      .poll(async () => {
        const box = (await card.boundingBox())!;
        const anchor = (await pill.boundingBox())!;
        return box.y >= 0 && box.y + box.height <= anchor.y;
      })
      .toBe(true);
  } finally {
    await cleanup();
  }
});

test("对话里的右键菜单贴着窗口右下角打开时翻到另一侧、整个在窗口里；Esc 关闭", async () => {
  test.setTimeout(90_000);
  const sent = recordedUserEvents(loadTspFixture("history-select")).find((entry) => entry.event["ev"] === "send");
  const { launched, cleanup } = await start("history-select");
  try {
    const { page } = launched;
    await sendFirst(page, String(sent!.event["text"]));
    const copy = role(page, "omp.turn.copy").last();
    await expect(copy).toBeAttached({ timeout: 60_000 });
    await page.setViewportSize({ width: 545, height: 382 });
    // 右键点在离窗口右、下边各 2px 处：向右、向下都放不下（Playwright 的 dispatchEvent 造不出带坐标的 MouseEvent，在页面里造）。
    await page.evaluate(`(() => {
      const icons = document.querySelectorAll('[data-testid="tsp-view"] [data-role="omp.turn.copy"]');
      const init = { bubbles: true, cancelable: true, clientX: 543, clientY: 380, button: 2 };
      icons[icons.length - 1].dispatchEvent(new MouseEvent("contextmenu", init));
    })()`);
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveText(["复制 Markdown", "复制纯文本"]);
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(545);
    expect(box.y + box.height).toBeLessThanOrEqual(382);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  } finally {
    await cleanup();
  }
});

test("作业药丸不数子代理(hub-steer):两个后台子代理在跑时只有 👥 2，没有 ⚡", async () => {
  const hub = await start("hub-steer");
  try {
    const { page } = hub.launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("hub-steer"))[0]!.event["text"]));
    await expect(page.getByTestId("pill-agents")).toHaveAttribute("data-count", "2", { timeout: 60_000 });
    await expect(page.getByTestId("pill-jobs")).toHaveCount(0);
  } finally {
    await hub.cleanup();
  }
});

/** blob 的 id 必须是内容的 sha256（tsp-session.ts 校验，对不上就拒收）。 */
const sha = (png: Buffer) => createHash("sha256").update(png).digest("hex");

/** 在 cards 录制发出 send 之后,追加 blob 和一帧挂在 main 下的节点,写成 dir 下的临时录制。 */
async function writeCardsFixture(
  dir: string,
  pngs: readonly Buffer[],
  nodes: readonly { id: string; k: string; p: Record<string, unknown>; c?: unknown[] }[],
): Promise<string> {
  const lines = loadTspFixture("cards");
  const sendAt = lines.findIndex(
    (line) =>
      line.dir === "in" &&
      typeof line.body === "object" &&
      line.body !== null &&
      "ev" in line.body &&
      line.body.ev === "send",
  );
  const t = lines[sendAt]!.t;
  const rows = [
    ...lines.slice(0, sendAt + 1),
    ...pngs.map((png, n) => ({
      t: t + 1 + n,
      dir: "out",
      verb: "b",
      params: { id: sha(png), mime: "image/png" },
      body: png.toString("base64"),
    })),
    {
      t: t + 1 + pngs.length,
      dir: "out",
      verb: "f",
      body: { sf: "s:1", s: 8, ops: nodes.map((node) => ["add", node.id, "main", null, node]) },
    },
    { t: t + 2 + pngs.length, dir: "in", verb: "e", params: {}, body: { ev: "ack", sf: "s:1", s: 8 } },
  ];
  const file = path.join(dir, "cards-extra.jsonl");
  await writeFile(file, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  return file;
}

/** 一行两张 image 节点(同一个父节点,可以左右翻)。 */
async function writeImagesFixture(dir: string): Promise<string> {
  const wide = solidPng(160, 100);
  const tall = solidPng(100, 160);
  const image = (id: string, png: Buffer, alt: string) => ({ id, k: "image", p: { blob: sha(png), alt, w: 160 } });
  return writeCardsFixture(
    dir,
    [wide, tall],
    [
      {
        id: "e2e-imgs",
        k: "row",
        p: { gap: "md" },
        c: [image("e2e-i1", wide, "first"), image("e2e-i2", tall, "second")],
      },
    ],
  );
}

test("放大图比窗口大:按窗口缩小、整张都在窗口里(高图、宽图都是)", async () => {
  test.setTimeout(120_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp zoom fit-"));
  // 2026-11-09 仓库所有者反馈:ask 里点开截图只看到上半张、也滑不动(网格的 auto 行让 max-height:100% 失效)。
  const tall = solidPng(600, 3000);
  const wide = solidPng(4000, 500);
  const image = (id: string, png: Buffer, alt: string) => ({ id, k: "image", p: { blob: sha(png), alt, w: 160 } });
  const fixture = await writeCardsFixture(
    work,
    [tall, wide],
    [{ id: "e2e-imgs", k: "row", p: { gap: "md" }, c: [image("e2e-i1", tall, "tall"), image("e2e-i2", wide, "wide")] }],
  );
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await page.setViewportSize({ width: 1000, height: 700 });
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("cards"))[0]!.event["text"]));
    const thumbs = page.getByTestId("tsp-img-frame");
    await expect(thumbs).toHaveCount(2, { timeout: 30_000 });
    await thumbs.first().click();
    const img = page.getByTestId("tsp-zoom-image");
    const fits = async (ratio: number) => {
      await expect.poll(() => img.evaluate((el) => (el as unknown as { complete: boolean }).complete)).toBe(true);
      // 开合动画放完
      await expect
        .poll(() =>
          page.evaluate(
            `document.getAnimations().filter((a) => a.playState === "running" && (a.effect?.pseudoElement?.startsWith("::view-transition") || a.effect?.target?.closest?.(".tsp-zoom"))).length`,
          ),
        )
        .toBe(0);
      const box = (await img.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(700);
      expect(box.x + box.width).toBeLessThanOrEqual(1000);
      expect(Math.abs(box.width / box.height - ratio)).toBeLessThan(0.02);
    };
    await fits(600 / 3000);
    await page.keyboard.press("ArrowRight");
    await expect(img).toHaveAttribute("alt", "wide");
    await fits(4000 / 500);
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true });
  }
});

test("行号不连续的代码块(omp 18.18.5 的 grep 结果):行号列是真实行号,跳行处一行 …", async () => {
  test.setTimeout(120_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp code nums-"));
  // 节点照真实 omp 18.18.5 的 grep 结果抄(2026-11-09 探针):一个 code、nums 不连续、没有 start。
  const fixture = await writeCardsFixture(
    work,
    [],
    [
      {
        id: "e2e-grep",
        k: "code",
        p: {
          nums: [20, 21, 22, 23, 24, 150, 151, 152, 153, 154],
          numbers: true,
          path: "a.txt",
          marks: [
            { line: 21, tone: "accent" },
            { line: 151, tone: "accent" },
          ],
          text: "line 20\nneedle 21\nline 22\nline 23\nline 24\nline 150\nneedle 151\nline 152\nline 153\nline 154",
        },
      },
    ],
  );
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("cards"))[0]!.event["text"]));
    const code = page.locator('[data-testid="tsp-view"] [data-id="e2e-grep"]').first();
    await expect(code).toBeVisible({ timeout: 30_000 });
    const gutter = await code.locator(".tsp-gut").allTextContents();
    expect(gutter.map((text) => text.trim())).toEqual([
      "20",
      "21",
      "22",
      "23",
      "24",
      "…",
      "150",
      "151",
      "152",
      "153",
      "154",
    ]);
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 10 });
  }
});

test("行号列:两位、四位行号不被折成一位一行;用户消息里的图装进 100×100 的框,比例不变", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp gutter-"));
  // omp 18.12.6 把 44×220 的截图放大成宽 200 的显示图(200×1000),w/h 照这个尺寸给,没有 max。
  const narrow = solidPng(200, 1000);
  const wide = solidPng(200, 100);
  const fixture = await writeCardsFixture(
    work,
    [narrow, wide],
    [
      { id: "e2e-code", k: "code", p: { text: "a\nb\nc", numbers: true, start: 9, wrap: true } },
      {
        id: "e2e-diff",
        k: "diff",
        p: {
          hunks: [
            { oldStart: 1, newStart: 1, lines: [" x"] },
            { oldStart: 998, newStart: 998, lines: [" a", " b", "-c", "+d"] },
          ],
        },
      },
      {
        id: "e2e-user-images",
        k: "row",
        p: { role: "omp.user.images" },
        c: [
          { id: "e2e-narrow", k: "image", p: { blob: sha(narrow), alt: "#1", w: 200, h: 1000 } },
          { id: "e2e-wide", k: "image", p: { blob: sha(wide), alt: "#2", w: 200, h: 100 } },
        ],
      },
    ],
  );
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("cards"))[0]!.event["text"]));
    const height = async (selector: string, text: string) =>
      (await page
        .locator(selector)
        .filter({ hasText: new RegExp(`^${text}$`) })
        .first()
        .boundingBox())!.height;
    // 折行的代码块里,行号 10 和 9 一样高(没被拆成 "1" "0" 两行)。
    const gut = '[data-id="e2e-code"] .tsp-gut';
    await expect(page.locator(gut)).toHaveCount(3, { timeout: 30_000 });
    expect(await height(gut, "10")).toBe(await height(gut, "9"));
    // diff 的行号到 1000:四位的和一位的一样高(原来列宽 4ch 含 padding,三位起就折行)。
    const dg = '[data-id="e2e-diff"] .tsp-dg';
    expect(await height(dg, "1000")).toBe(await height(dg, "1"));
    // 用户消息的图(2026-10-25 起 100×100 的框):窄图高 100、宽按 1:5 缩;宽图宽 100、高按 2:1 缩(都不被压扁)。
    const frames = role(page, "omp.user.images").getByTestId("tsp-img-frame");
    const tallBox = (await frames.nth(0).boundingBox())!;
    expect(tallBox.height).toBeCloseTo(100, 0);
    expect(tallBox.width).toBeCloseTo(20, 0);
    const wideBox = (await frames.nth(1).boundingBox())!;
    expect(wideBox.width).toBeCloseTo(100, 0);
    expect(wideBox.height).toBeCloseTo(50, 0);
    // 窄窗口、中英文下这三块都不越界。
    await page.setViewportSize({ width: 900, height: 700 });
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      for (const id of ["e2e-code", "e2e-diff", "e2e-user-images"]) {
        await expectNoOverflow(page.locator(`[data-id="${id}"]`));
      }
    }
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("回答里的裸网址可点:用系统浏览器打开,句末的中文句号不算网址", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp link-"));
  const url = "https://doi.org/10.1007/978-3-031-94223-5_25";
  const fixture = await writeCardsFixture(
    work,
    [],
    [{ id: "e2e-bare-url", k: "md", p: { text: `- 或者直接打开 ${url} 。` } }],
  );
  const { launched, cleanup } = await start(fixture);
  try {
    const { page, app } = launched;
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as unknown as { opened: string[] }).opened = opened;
      shell.openExternal = async (target: string) => {
        opened.push(target);
      };
    });
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("cards"))[0]!.event["text"]));
    const link = page.locator('[data-id="e2e-bare-url"] a');
    await expect(link).toHaveText(url, { timeout: 30_000 });
    await link.click();
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual([url]);
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 5 });
  }
});

// omp 18.15.0 把 eval 里 pandas 的表格输出画成 table 节点（下面是实录的节点）。量列宽的 layout effect 曾经每次渲染都重跑、
// setState 又触发渲染，React 报 #185 把整棵树卸掉，窗口只剩毛玻璃（2026-11-03）。
test("eval 的表格节点：按列画出单元格，界面不被卸掉", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp table-"));
  const fixture = await writeCardsFixture(
    work,
    [],
    [
      {
        id: "e2e-table",
        k: "table",
        p: {
          cols: [
            { id: "c0", head: "bibtype" },
            { id: "c1", head: "count", align: "end" },
          ],
          rows: [
            { id: "r0", cells: { c0: "article", c1: "133" } },
            { id: "r1", cells: { c0: "inproceedings", c1: "43" } },
            { id: "r2", cells: { c0: "incollection", c1: "10" } },
          ],
          role: "omp.tool.eval.table",
        },
        c: [],
      },
    ],
  );
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("cards"))[0]!.event["text"]));
    const table = page.locator('[data-id="e2e-table"]');
    await expect(table.getByRole("cell")).toHaveText(["article", "133", "inproceedings", "43", "incollection", "10"], {
      timeout: 30_000,
    });
    await expect(table.getByRole("columnheader")).toHaveText(["bibtype", "count"]);
    await expect(page.getByTestId("app-root")).toBeAttached();
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 5 });
  }
});

// omp 边生成边往 eval / 写文件卡片的代码节点里追加文字(`text append`):每追加一次重新高亮,新结果到之前
// 已经着色的字要保持着色,不能先退回无色再变绿(2026-10-27 仓库所有者:绿色的字符串一直闪)。
test("流式追加的代码节点:已着色的字在追加时不退回无色(不闪)", async () => {
  test.setTimeout(90_000);
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp stream code-"));
  const fixture = await writeCardsFixture(
    work,
    [],
    [{ id: "e2e-stream-code", k: "code", p: { lang: "python", text: 'x = "桦木单板"\n' } }],
  );
  const rows = (await readFile(fixture, "utf8"))
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as { t: number });
  const last = rows.at(-1)!.t;
  // 30 次追加,录制里隔 1 秒(--speed=20 回放 50ms 一次),和 omp 流式写代码的节奏差不多。
  for (let n = 0; n < 30; n += 1) {
    rows.push({
      t: last + 1000 * (n + 1),
      dir: "out",
      verb: "f",
      body: { sf: "s:1", s: 9 + n, ops: [["text", "e2e-stream-code", "append", `y${n} = "松木${n}"\n`]] },
    } as { t: number });
  }
  await writeFile(fixture, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  const { launched, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("cards"))[0]!.event["text"]));
    const node = page.locator('[data-id="e2e-stream-code"]');
    const first = node.locator(".tsp-ln").first().locator("span[class*='hl-token']", { hasText: "桦木单板" });
    await expect(first).toHaveCount(1, { timeout: 30_000 });
    // 每次 DOM 变化后(画出来之前)看第一行的字符串还有没有颜色。
    await node.evaluate((element) => {
      type Span = { textContent: string; className: string };
      const root = element as unknown as {
        querySelector(selector: string): { querySelectorAll(selector: string): ArrayLike<Span> } | null;
      };
      const g = globalThis as unknown as {
        MutationObserver: new (cb: () => void) => { observe(target: unknown, o: object): void };
        uncolored: number;
      };
      g.uncolored = 0;
      new g.MutationObserver(() => {
        const spans = Array.from(root.querySelector(".tsp-ln")?.querySelectorAll("span") ?? []);
        if (!spans.some((span) => span.textContent.includes("桦木单板") && span.className.includes("hl-token")))
          g.uncolored += 1;
      }).observe(element, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await expect(node).toContainText('y29 = "松木29"', { timeout: 30_000 });
    expect(await page.evaluate(() => (globalThis as unknown as { uncolored: number }).uncolored)).toBe(0);
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true, maxRetries: 5 });
  }
});

// omp 18.13.1 把 eval 输出里的长 tuple / dict 画成 JSON 视图，前后文字切成几段，每段各自只露 10 行、卡片没有总上限，
// 折叠的卡片照样上千像素高（2026-10-28 仓库所有者：命令输出过长时为什么不自动折叠）。折叠时几段合成一段，一共露末尾 10 行。
test("eval 输出被 JSON 视图切成几段：折叠时合成一段只露末尾 10 行，点开显示全部", async () => {
  const { launched, cleanup } = await start("eval-split-output");
  try {
    const { page } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("eval-split-output"))[0]!.event["text"]));
    const card = role(page, "omp.tool.eval");
    await expect(card.locator(".tsp-tool-head")).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
    await expect(card.locator('[data-role="omp.run.foot"]')).toContainText("Done", { timeout: 30_000 });
    // 输出只有一个"N earlier lines"（原来三段各一个），藏起来的是前面的文字和 JSON 视图。
    const earlier = card.getByRole("button", { name: /earlier line/ });
    await expect(earlier).toHaveCount(1);
    expect(Number(/^(\d+)/.exec(await earlier.innerText())?.[1])).toBeGreaterThanOrEqual(30);
    const outputs = card.locator(".tsp-run-outputs > .tsp-clamp");
    const lh = await outputs.evaluate((element) => {
      const g = globalThis as unknown as { getComputedStyle(el: unknown): { getPropertyValue(name: string): string } };
      return Number.parseFloat(g.getComputedStyle(element).getPropertyValue("--tsp-lh"));
    });
    expect((await outputs.boundingBox())!.height).toBeLessThanOrEqual(10 * lh + 1);
    await expect(outputs).toContainText("c 11");
    await earlier.click();
    await expect(card.locator(".tsp-tool-head")).toHaveAttribute("aria-expanded", "true");
    await expect(card.getByRole("button", { name: /earlier line/ })).toHaveCount(0);
    await expect(card.getByText("a 0", { exact: true })).toBeVisible();
  } finally {
    await cleanup();
  }
});

/** 页面里记下每次 document.startViewTransition 动起来后的伪元素动画（名字 + 时长），断言开合放大图的 View Transition。 */
interface RecordedTransition {
  animations: { pseudo: string; duration: number }[];
}
async function recordViewTransitions(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = globalThis as unknown as {
      document: {
        startViewTransition(update: () => void): { ready: Promise<void> };
        getAnimations(): { effect: { pseudoElement: string | null; getComputedTiming(): { duration: number } } }[];
      };
      __vt: RecordedTransition[];
    };
    w.__vt = [];
    const original = w.document.startViewTransition.bind(w.document);
    w.document.startViewTransition = (update) => {
      const transition = original(update);
      const record: RecordedTransition = { animations: [] };
      w.__vt.push(record);
      void transition.ready
        .then(() => {
          record.animations = w.document
            .getAnimations()
            .filter((a) => a.effect.pseudoElement?.startsWith("::view-transition"))
            .map((a) => ({ pseudo: a.effect.pseudoElement!, duration: Number(a.effect.getComputedTiming().duration) }));
        })
        .catch(() => {});
      return transition;
    };
  });
}
const recorded = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { __vt: RecordedTransition[] }).__vt.map((r) => r.animations));

for (const reduced of [false, true]) {
  test(`对话里图片点开放大(${reduced ? "减少动效" : "默认"}):${reduced ? "只有淡入淡出,没有位移缩放" : "缩略图和大图共用 view-transition-name,时长 --dur-base;←/→ 切图不再变形;关时缩回缩略图"}`, async () => {
    test.setTimeout(120_000);
    const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp zoom-"));
    const fixture = await writeImagesFixture(work);
    const { launched, cleanup } = await start(fixture);
    try {
      const { page } = launched;
      if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
      await sendFirst(page, String(recordedUserEvents(loadTspFixture("cards"))[0]!.event["text"]));
      const thumbs = page.getByTestId("tsp-img-frame");
      await expect(thumbs).toHaveCount(2, { timeout: 30_000 });
      await recordViewTransitions(page);

      // 打开:点第一张缩略图。
      await thumbs.first().click();
      const zoom = page.getByTestId("tsp-zoom");
      await expect(zoom).toBeVisible();
      // 关闭键和大图都在顶栏下面：Windows 的系统三键是原生层，压在顶栏右边，截图和 DOM 里都看不到（2026-11-14 所有者反馈）。
      const titlebar = await page.evaluate(() => {
        const g = globalThis as unknown as {
          document: { documentElement: unknown };
          getComputedStyle(el: unknown): { getPropertyValue(name: string): string };
        };
        return parseFloat(g.getComputedStyle(g.document.documentElement).getPropertyValue("--titlebar-h"));
      });
      for (const target of [zoom.locator(".tsp-zoom-close"), page.getByTestId("tsp-zoom-image")]) {
        const box = await target.boundingBox();
        expect(box!.y).toBeGreaterThanOrEqual(titlebar);
      }
      await expect.poll(async () => (await recorded(page))[0]?.length ?? 0).toBeGreaterThan(0);
      const opened = (await recorded(page))[0]!;
      const groups = opened.filter((a) => a.pseudo.includes("(tsp-zoom)"));
      const roots = opened.filter((a) => a.pseudo.includes("(root)"));
      expect(roots.length).toBeGreaterThan(0);
      if (reduced) {
        // 只有遮罩的淡入淡出(--dur-fade 100ms),没有缩略图 ⇄ 大图的位移缩放组。
        expect(groups).toEqual([]);
        for (const a of roots) expect(a.duration).toBe(100);
      } else {
        expect(groups.some((a) => a.pseudo === "::view-transition-group(tsp-zoom)" && a.duration === 200)).toBe(true);
        for (const a of roots) expect(a.duration).toBe(200);
      }
      // 动画结束后名字和根上的标记都清掉,不影响之后切主题的整窗淡入。
      await expect(page.locator("html")).not.toHaveAttribute("data-tsp-zoom-vt", /.*/);
      await expect(thumbs.first()).toHaveCSS("view-transition-name", "none");
      await expect(page.getByTestId("tsp-zoom-image")).toHaveCSS("view-transition-name", "none");

      // ←/→ 切图:只换图,不再起 view transition。
      const before = await page.getByTestId("tsp-zoom-image").getAttribute("src");
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => page.getByTestId("tsp-zoom-image").getAttribute("src")).not.toBe(before);
      expect(await recorded(page)).toHaveLength(1);

      // 关闭:缩回当前这张(第二张)的缩略图;减少动效下只淡出。
      await page.keyboard.press("Escape");
      await expect(zoom).toHaveCount(0);
      await expect.poll(async () => (await recorded(page))[1]?.length ?? 0).toBeGreaterThan(0);
      const closed = (await recorded(page))[1]!;
      const closeGroups = closed.filter((a) => a.pseudo.includes("(tsp-zoom)"));
      if (reduced) expect(closeGroups).toEqual([]);
      else
        expect(closeGroups.some((a) => a.pseudo === "::view-transition-group(tsp-zoom)" && a.duration === 200)).toBe(
          true,
        );
      await expect(page.locator("html")).not.toHaveAttribute("data-tsp-zoom-vt", /.*/);
      await expect(thumbs.nth(1)).toHaveCSS("view-transition-name", "none");
    } finally {
      await cleanup();
      await rm(work, { recursive: true, force: true });
    }
  });
}

test("点开过的工具卡，omp 回显之后再按 Ctrl+O（omp 发 collapsed:true）能收起来：本地记的翻转在程序值变了以后作废", async () => {
  // agent-progress 录制到"点开 Task 卡片、omp 回显 collapsed:false"为止，后面接手搓的两帧：回显之后 target 换成 echoed
  // （界面上看得到回显已经画出来）；收到 ⌃O 后 omp 把这张卡设回 collapsed:true。
  const work = await mkdtemp(path.join(os.tmpdir(), "omp tsp fold e2e-"));
  const lines = (await readFile(path.join(root, "fixtures", "tsp", "agent-progress.jsonl"), "utf8"))
    .split("\n")
    .filter((line) => line.trim() !== "");
  const echo = lines.findIndex((line) => line.includes('"ev":"toggle"')) + 1;
  const echoed = JSON.parse(lines[echo]!) as {
    t: number;
    body: { s: number; ops: [string, string, Record<string, unknown>][] };
  };
  const props = { ...echoed.body.ops.find((op) => op[0] === "set" && op[1] === "t")![2], target: "echoed" };
  const frame = (dt: number, ds: number, collapsed: boolean) =>
    JSON.stringify({
      t: echoed.t + dt,
      dir: "out",
      verb: "f",
      body: { sf: "s:1", s: echoed.body.s + ds, ops: [["set", "t", { ...props, collapsed }]] },
    });
  const fixture = path.join(work, "fold-ctrl-o.jsonl");
  await writeFile(
    fixture,
    [
      ...lines.slice(0, echo + 2),
      frame(5, 1, false),
      JSON.stringify({ t: echoed.t + 10, dir: "in", verb: "k", body: "\u000f" }),
      frame(20, 2, true),
    ].join("\n"),
  );
  const { launched, receivedKeys, cleanup } = await start(fixture);
  try {
    const { page } = launched;
    await sendFirst(page, String(recordedUserEvents(loadTspFixture("agent-progress"))[0]!.event["text"]));
    const task = role(page, "omp.tool.task");
    const taskHead = task.locator(".tsp-tool-head");
    await expect(taskHead).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
    await taskHead.click();
    await expect(taskHead).toHaveAttribute("aria-expanded", "true");
    // 回显画出来了：本地记的那次翻转（collapsed 从 true 点成 false）在这一刻作废。
    await expect(taskHead).toContainText("echoed", { timeout: 30_000 });
    await expect(taskHead).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Control+o");
    await expect.poll(receivedKeys).toContain("\x0f");
    await expect(taskHead).toHaveAttribute("aria-expanded", "false");
  } finally {
    await cleanup();
    await rm(work, { recursive: true, force: true });
  }
});

test("回到最新：一轮跑完后往上滑就出现（没有新内容也出现），点了回到底部并消失", async () => {
  test.setTimeout(120_000);
  const { launched, cleanup } = await start("task");
  const { page } = launched;
  try {
    await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 560));
    await sendFirst(page, TASK_PROMPT);
    const row = page.getByTestId("task-row").first();
    await expect(row).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
    await expect(page.getByTestId("tsp-todo-bar")).toHaveCount(0, { timeout: 20_000 });
    type Scroll = { scrollTop: number; scrollHeight: number; clientHeight: number };
    const scroller = page.locator(".tsp-scroller");
    const distance = () => scroller.evaluate((el: Scroll) => el.scrollHeight - el.clientHeight - el.scrollTop);
    // 侧栏转成空闲时假 omp 还在回放这一轮的收尾：等对话列一秒内不再变高变矮。
    const height = () => scroller.evaluate((el: Scroll) => el.scrollHeight);
    await expect
      .poll(async () => {
        const before = await height();
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return (await height()) === before;
      })
      .toBe(true);
    expect(await scroller.evaluate((el: Scroll) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(200);
    // 让往上滑时对话列的高度一点都不变（没有"新内容"）：离屏块平时按估计高度占位、滚到附近才换成实际高度，
    // 这里全部按实际尺寸排版。旧规则（有新内容才显示）下药丸就不会出现。
    await page.addStyleTag({
      content: ".tsp-chunk { content-visibility: visible !important; }",
    });
    await scroller.evaluate(async (el: Scroll) => {
      const win = globalThis as unknown as { requestAnimationFrame(cb: () => void): void };
      const frame = () => new Promise<void>((resolve) => win.requestAnimationFrame(() => resolve()));
      for (let still = 0; still < 2;) {
        el.scrollTop = el.scrollHeight;
        await frame();
        still = el.scrollHeight - el.clientHeight - el.scrollTop < 1 ? still + 1 : 0;
      }
    });
    await expect(page.getByTestId("jump-latest")).toHaveCount(0);
    const box = (await scroller.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -200);
    await expect(page.getByTestId("jump-latest")).toBeVisible();
    await page.getByTestId("jump-latest").click();
    await expect(page.getByTestId("jump-latest")).toHaveCount(0);
    await expect.poll(distance).toBeLessThanOrEqual(2);
  } finally {
    await cleanup();
  }
});

test("对话字号、输入框字号各自调（#39）：只放大对话区和输入框的字，界面其余部分不变；对话变字号后按新字宽重算列数", async () => {
  const { launched, cleanup } = await start("task");
  try {
    const { page } = launched;
    await sendFirst(page, TASK_PROMPT);
    const user = role(page, "omp.user").first();
    await expect(user).toContainText("calc/ops.py");
    const px = (locator: Locator) =>
      locator.evaluate((el) => Number.parseFloat((globalThis as unknown as PageStyle).getComputedStyle(el).fontSize));
    const field = page.getByTestId("composer-input");
    const folder = page.getByTestId("composer-folder");
    const cw = () =>
      page.evaluate(() => {
        const doc = (globalThis as unknown as { document: { querySelector(s: string): unknown } }).document;
        const host = doc.querySelector('[style*="--tsp-cw"]') as { style: { getPropertyValue(n: string): string } };
        return Number.parseFloat(host.style.getPropertyValue("--tsp-cw"));
      });
    const before = { user: await px(user), field: await px(field), folder: await px(folder), cw: await cw() };

    // 界面 15pt、对话 18pt：对话区的字 ×1.2，输入框跟着对话，输入框旁边的文件夹标签（界面）不变；等宽字宽跟着变。
    await page.evaluate(() => globalThis.studio.setChatFontSize(18));
    await expect.poll(() => px(user)).toBeCloseTo(before.user * 1.2, 1);
    await expect.poll(() => px(field)).toBeCloseTo(before.field * 1.2, 1);
    expect(await px(folder)).toBe(before.folder);
    await expect.poll(cw).toBeCloseTo(before.cw * 1.2, 1);

    // 输入框单独 12pt：只动输入框。
    await page.evaluate(() => globalThis.studio.setComposerFontSize(12));
    await expect.poll(() => px(field)).toBeCloseTo((before.field * 12) / 15, 1);
    expect(await px(user)).toBeCloseTo(before.user * 1.2, 1);

    // 都改回跟随。
    await page.evaluate(() => globalThis.studio.setChatFontSize(null));
    await page.evaluate(() => globalThis.studio.setComposerFontSize(null));
    await expect.poll(() => px(field)).toBe(before.field);
    await expect.poll(() => px(user)).toBe(before.user);
  } finally {
    await cleanup();
  }
});
