// 启动构建产物（先 npm run build）：Playwright 的 _electron.launch。userData 和 omp 的 agent 目录都指到临时目录，
// 和真实数据隔离：会话索引读的是 PI_CODING_AGENT_DIR，里面只有这里造的假会话，真实 ~/.omp 不会出现在界面里。
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { _electron as electron, expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { findOmpOnPath } from "../../src/main/omp/discover.ts";
import { parseTestOmpOverride } from "../../src/main/omp/launch-args.ts";
import type { Locale } from "../../src/shared/ipc.ts";
import type { ThemeName } from "../../src/shared/themes.ts";
import { expectNoClipping, installClipWatch, takeClipFindings } from "./clip-watch.ts";

const root = path.resolve(import.meta.dirname, "..", "..");

export interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
  /** 本次启动用的 omp agent 目录（调用方没传 PI_CODING_AGENT_DIR 时是自动造的临时目录）。 */
  agentDir: string;
  close(): Promise<void>;
}

const clipboardLock = path.join(os.tmpdir(), "omp-studio-e2e-clipboard.lock");

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * 系统剪贴板整台机器共用，e2e 又是多个 worker 并行跑：往剪贴板写东西再读回来（或粘贴）的用例，从写之前到最后一次读之后
 * 都拿着这把跨进程锁，返回的函数放锁（放进 finally）。只锁这一段，别的部分照常并行。锁是临时目录里的一个文件，内容是持有者的 pid；
 * 持有者被杀（用例超时后 worker 被结束）留下的锁，下一个等锁的发现 pid 不在了就接手。
 */
export async function lockClipboard(): Promise<() => Promise<void>> {
  for (;;) {
    try {
      await writeFile(clipboardLock, String(process.pid), { flag: "wx" });
      return () => rm(clipboardLock, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    // 刚建好还没写进 pid 时读到空串：当作有人持有，接着等。
    const holder = Number(await readFile(clipboardLock, "utf8").catch(() => ""));
    if (holder > 0 && !processAlive(holder)) await rm(clipboardLock, { force: true });
    else await sleep(50);
  }
}

/** 往输入框里粘贴文字（不碰系统剪贴板）：直接派发带 DataTransfer 的 paste 事件，走输入框自己的 onPaste。 */
export async function pasteText(input: Locator, text: string): Promise<void> {
  await input.evaluate((element, pasted) => {
    // e2e 的 tsconfig 没有 DOM 类型（browser-globals.d.ts 只声明了用到的几个），这里只描述用到的成员。
    const page = globalThis as unknown as {
      DataTransfer: new () => { setData(type: string, value: string): void };
      ClipboardEvent: new (
        type: string,
        init: { clipboardData: unknown; bubbles: boolean; cancelable: boolean },
      ) => unknown;
    };
    const target = element as unknown as { dispatchEvent(event: unknown): boolean };
    const data = new page.DataTransfer();
    data.setData("text/plain", pasted);
    target.dispatchEvent(new page.ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

/**
 * 像在文件管理器里选中这些文件按 Cmd/Ctrl+C，往系统剪贴板放真实的文件列表。会改系统剪贴板：调用方先拿 `lockClipboard`。
 * Windows：PowerShell 的 Set-Clipboard -LiteralPath（CF_HDROP）。
 * macOS：osascript 的 `set the clipboard to {POSIX file …}`（文件 URL 列表）。mac 分支没有在 mac 上跑过（推测），这台开发机是 Windows。
 */
export async function copyFilesToClipboard(files: readonly string[]): Promise<void> {
  if (process.platform === "darwin") {
    const list = files.map((file) => `POSIX file "${file.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`).join(", ");
    await promisify(execFile)("osascript", ["-e", `set the clipboard to {${list}}`]);
    return;
  }
  const list = files.map((file) => `'${file.replaceAll("'", "''")}'`).join(",");
  await promisify(execFile)("powershell", ["-NoProfile", "-Command", `Set-Clipboard -LiteralPath ${list}`]);
}

const headerLine = (id: string, cwd: string) =>
  `${JSON.stringify({ type: "session", version: 3, id, timestamp: "2026-10-18T00:00:00.000Z", cwd })}\n`;
const userLine = (text: string) =>
  `${JSON.stringify({ type: "message", id: "u1", parentId: null, message: { role: "user", content: [{ type: "text", text }] } })}\n`;

/** 假会话：标题中英混排、其中一条很长（测省略），修改时间依次相差几小时。cwd 指向 projectDir（可以是任何字符串）。 */
export async function seedFakeSessions(agentDir: string, projectDir: string): Promise<void> {
  const bucket = path.join(agentDir, "sessions", "--fake-project--");
  await mkdir(bucket, { recursive: true });
  const prompts = [
    "整理日志格式并补上单元测试",
    "Fix the flaky login test on CI",
    "把设置页的语言切换改成立即生效，并且在窄窗口下也不要撑破布局，顺便检查一下中英文混排时的行高是否一致",
    "Add pagination to the task list",
    "排查内存泄漏",
    "Write release notes for 0.1",
  ];
  const now = Date.now();
  for (const [index, prompt] of prompts.entries()) {
    const file = path.join(bucket, `2026-10-18T0${index}-00-00-000Z_fake-${index}.jsonl`);
    await writeFile(file, headerLine(`fake-${index}`, projectDir) + userLine(prompt), "utf8");
    const modified = new Date(now - (index + 1) * 3 * 60 * 60 * 1000);
    await utimes(file, modified, modified);
  }
}

/** 主进程的接管询问记录（src/main/omp-manager/takeover-state.ts）。键是 exe 路径，Windows 上小写。 */
async function seedTakeoverDeclined(userDataDir: string, exePaths: string[]): Promise<void> {
  const takeover = Object.fromEntries(
    exePaths.map((exe) => [process.platform === "win32" ? exe.toLowerCase() : exe, "declined"]),
  );
  await writeFile(path.join(userDataDir, "omp-studio-state.json"), JSON.stringify({ takeover }), "utf8");
}

/**
 * 被测应用从测试进程继承的环境变量只有这些（名字不分大小写，Windows 上是 `Path`、`SystemRoot` 这样的写法）：
 * 系统和 Electron 要的路径、区域、显示，git 和真实 omp 找配置要的 HOME / USERPROFILE。
 * 其余一律不传。agent 的 shell 是 omp-studio 的任务起的，带着那个任务的 `STUDIO_BROWSER_CDP`（用例会连到用户正在用的浏览器面板）、
 * omp 的 `PI_*`、从 agent 目录 `.env` 读进来的 `*_API_KEY` / `*_TOKEN` / `*_BASE_URL`（提供商被算成已连接、"写在 .env 里"的用例失败），
 * 还可能有 `ELECTRON_RUN_AS_NODE`、`GIT_DIR` 这类会让应用或 git 换行为的变量。用例要的变量一律经 `extraEnv` 显式传。
 */
const inheritedNames = new Set(
  [
    "PATH",
    "PATHEXT",
    "SystemRoot",
    "SystemDrive",
    "windir",
    "ComSpec",
    "OS",
    "PROCESSOR_ARCHITECTURE",
    "PROCESSOR_IDENTIFIER",
    "NUMBER_OF_PROCESSORS",
    "TEMP",
    "TMP",
    "TMPDIR",
    "HOME",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
    "CommonProgramFiles",
    "CommonProgramFiles(x86)",
    "CommonProgramW6432",
    "ALLUSERSPROFILE",
    "PUBLIC",
    "USERNAME",
    "USERDOMAIN",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "LANGUAGE",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "DBUS_SESSION_BUS_ADDRESS",
  ].map((name) => name.toLowerCase()),
);
const inheritedPrefixes = ["lc_", "xdg_"];

/**
 * 被测应用的环境：继承白名单里的系统变量，再叠上 `extraEnv`。窗口默认在屏幕外、不抢焦点（main-window.ts 的 e2eBackground）；
 * 要看着测试跑就在命令前设 `STUDIO_E2E_BACKGROUND=0`，这是唯一从外面继承的 `STUDIO_*`。
 * 构建服务默认指向连不上的本机端口：PATH 上第一个 omp 是 omp-studio 管理的时，应用直接用它、每次启动都查更新，
 * 有新版就往临时 userData 里下载约 220 MB（2026-11-04 所有者接管 Tern 的 omp 之后才会出现）。要测更新的用例自己传假服务。
 */
export function appEnv(extraEnv: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {
    STUDIO_E2E_BACKGROUND: process.env["STUDIO_E2E_BACKGROUND"] ?? "1",
    // 默认不起桌面宠物：多一个窗口会干扰按"第一个窗口""所有窗口"取窗口的用例。测宠物的用例传 "0"（pet.e2e.ts）。
    STUDIO_E2E_NO_PET: "1",
    PI_BUILD_URL: "http://127.0.0.1:9/",
  };
  for (const [name, value] of Object.entries(process.env)) {
    const lower = name.toLowerCase();
    if (value !== undefined && (inheritedNames.has(lower) || inheritedPrefixes.some((p) => lower.startsWith(p))))
      env[name] = value;
  }
  return { ...env, ...extraEnv };
}

/**
 * askTakeover=false（默认）时预先替用户拒绝接管 PATH 上的 omp 和 STUDIO_TEST_OMP 的假 omp：
 * 不测接管的用例不该被接管弹窗挡住，也绝不能在测试里真的下载 omp、改用户 PATH。
 * 环境变量见 `appEnv`。返回前等 `app-root` 挂上：主入口要先等字体和启动快照，拿到窗口时快捷键还没有监听。
 */
export async function launchApp(
  extraEnv: Record<string, string> = {},
  options: { askTakeover?: boolean } = {},
): Promise<LaunchedApp> {
  // 调用方传了 STUDIO_USER_DATA（测读盘、重启后保留）：用它，照样预先拒绝接管（否则接管询问挡住界面），目录由调用方删。
  const givenUserData = extraEnv["STUDIO_USER_DATA"];
  const userDataDir = givenUserData ?? (await mkdtemp(path.join(os.tmpdir(), "omp-studio-e2e-")));
  if (options.askTakeover !== true) {
    const testOmp = extraEnv["STUDIO_TEST_OMP"];
    const onPath = await findOmpOnPath().catch(() => null);
    await seedTakeoverDeclined(userDataDir, [
      ...(testOmp ? [parseTestOmpOverride(testOmp).command] : []),
      ...(onPath ? [onPath] : []),
    ]);
  }
  const ownedAgentDir =
    extraEnv["PI_CODING_AGENT_DIR"] === undefined ? await mkdtemp(path.join(os.tmpdir(), "omp-studio-agent-")) : null;
  if (ownedAgentDir !== null) await seedFakeSessions(ownedAgentDir, path.join(os.tmpdir(), "omp studio 假项目"));
  const agentDir = ownedAgentDir ?? extraEnv["PI_CODING_AGENT_DIR"] ?? "";
  // Windows 上 Electron 退出后文件句柄可能还要一会儿才放（杀毒软件也会扫新文件）：EBUSY/EPERM 时重试。
  const removeDirs = async () => {
    try {
      if (givenUserData === undefined)
        await rm(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } finally {
      if (ownedAgentDir !== null)
        await rm(ownedAgentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  };
  let app: ElectronApplication | null = null;
  try {
    app = await electron.launch({
      args: [root],
      cwd: root,
      env: appEnv({ STUDIO_USER_DATA: userDataDir, PI_CODING_AGENT_DIR: agentDir, ...extraEnv }),
    });
    const page = await app.firstWindow();
    await page.getByTestId("app-root").waitFor({ state: "attached" });
    await installClipWatch(page);
    // globalSetup 已把测试进程降到"低于正常"，Electron 主进程继承了；GPU 进程（"高于正常"）和渲染进程（"正常"）的优先级是
    // Chromium 自己设的，不继承，起好后逐个降回去，跑 e2e 时不和用户手上的程序抢 CPU。量到的进程刚好退出时跳过。
    const pids = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().map((metric) => metric.pid));
    for (const pid of pids) {
      try {
        os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch (error) {
        // os.setPriority 抛的是 SystemError：code 是 ERR_SYSTEM_ERROR，底层错误码在 info.code。
        if ((error as { info?: { code?: string } }).info?.code !== "ESRCH") throw error;
      }
    }
    const launchedApp = app;
    let exited = false;
    launchedApp.once("close", () => {
      exited = true;
    });
    return {
      app: launchedApp,
      page,
      userDataDir,
      agentDir,
      async close() {
        let clipping: string[] = [];
        try {
          // 用例自己让应用退出过（app.quit() 路径）时不再去关（Playwright 对已退出的应用会抛错），只收拾目录。
          if (!exited) {
            clipping = await takeClipFindings(page);
            await launchedApp.close();
          }
        } finally {
          await removeDirs();
        }
        expectNoClipping(clipping);
      },
    };
  } catch (error) {
    // 起到一半失败（窗口没出来等）：调用方拿不到 close，在这里收拾，不留进程和临时目录。
    await app?.close().catch(() => {});
    await removeDirs();
    throw error;
  }
}

/**
 * 起真实 omp（PATH 上的）+ 临时 agent 目录的应用，等 omp 就绪后打开设置页：1200 宽、按一次 `Control+,`（是开关，多按就关掉）、
 * 等 `settings` 出现；给了 `section` 再点 `settings-nav-<section>`。要查窄窗口就在到了目标页之后再缩到 900：
 * 窄窗口下左侧导航不在，`settings-nav-*` 等到超时。
 * `extraEnv` 照传给 `launchApp`。agent 目录由调用方删（`launchApp` 不管传进来的 agent 目录）；
 * `prepare` 在应用启动前往里写文件（omp 启动时才发现 skill 等）；`agentDirPrefix` 可以带空格和中文，测路径处理。
 */
export async function launchSettings(
  extraEnv: Record<string, string> = {},
  options: {
    prepare?: ((agentDir: string) => Promise<void>) | undefined;
    section?: string;
    height?: number;
    agentDirPrefix?: string;
  } = {},
): Promise<{ launched: LaunchedApp; agentDir: string }> {
  const agentDir = await mkdtemp(path.join(os.tmpdir(), options.agentDirPrefix ?? "omp-studio-agent-"));
  const removeAgentDir = () => rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const launched = await (async () => {
    await options.prepare?.(agentDir);
    return launchApp({ PI_CODING_AGENT_DIR: agentDir, ...extraEnv });
  })().catch(async (error: unknown) => {
    await removeAgentDir();
    throw error;
  });
  try {
    await expect
      .poll(() => launched.page.evaluate(() => globalThis.studio.getOmpStatus().then((status) => status.state)), {
        timeout: 30_000,
      })
      .toBe("ready");
    await launched.page.setViewportSize({ width: 1200, height: options.height ?? 800 });
    await launched.page.keyboard.press("Control+,");
    await expect(launched.page.getByTestId("settings")).toBeVisible();
    if (options.section !== undefined) await launched.page.getByTestId(`settings-nav-${options.section}`).click();
  } catch (error) {
    // 中途失败调用方拿不到 launched：在这里关掉应用、删掉目录，不留进程和临时目录。关闭也失败时照样抛原来的错误（原因在那里）。
    await launched.close().catch((closeError: unknown) => console.error("launchSettings: 关闭应用失败", closeError));
    await removeAgentDir();
    throw error;
  }
  return { launched, agentDir };
}

const fakeTspOmp = path.join(root, "test", "fake-omp", "fake-tsp-omp.ts");

/**
 * STUDIO_TEST_OMP 的值：用假 omp（伪终端里回放 fixtures/tsp/<fixture>.jsonl 的 omp 录制）顶替 omp。
 * `log` 给了就把假 omp 收到的 TSP 事件和按键逐行追加进这个文件（见 fake-tsp-omp.ts 的 --log）；
 * `speed` 是回放速度（录制里的间隔除以它）。
 */
export function testOmp(fixture: string, options: { log?: string; speed?: number; args?: string[] } = {}): string {
  return JSON.stringify({
    command: process.execPath,
    args: [
      fakeTspOmp,
      fixture,
      `--speed=${options.speed ?? 20}`,
      ...(options.log === undefined ? [] : [`--log=${options.log}`]),
      ...(options.args ?? []),
    ],
  });
}

/**
 * 断言 `container` 里没有东西越界：容器自己不横向溢出，里面每个看得见的元素左右边都在容器内（容差 1px）。
 * 自己会裁剪或横向滚动的子容器（`overflow-x` 不是 visible，比如代码块、省略号文字）只查它本身，不查里面；
 * `position: fixed` 的（挂在别处的浮层）跳过。失败信息列出越界的元素和超出的像素。
 */
export async function expectNoOverflow(container: Locator): Promise<void> {
  const offenders = await container.evaluate((root) => {
    interface Rect {
      left: number;
      right: number;
      width: number;
      height: number;
    }
    interface El {
      children: ArrayLike<El>;
      scrollWidth: number;
      clientWidth: number;
      tagName: string;
      className: unknown;
      getAttribute(name: string): string | null;
      getBoundingClientRect(): Rect;
    }
    const g = globalThis as unknown as {
      getComputedStyle(el: El): { overflowX: string; position: string; visibility: string };
    };
    const top = root as unknown as El;
    const bounds = top.getBoundingClientRect();
    const found: string[] = [];
    if (top.scrollWidth > top.clientWidth + 1)
      found.push(`container: scrollWidth ${top.scrollWidth} > clientWidth ${top.clientWidth}`);
    const visit = (el: El): void => {
      for (const child of Array.from(el.children)) {
        const style = g.getComputedStyle(child);
        if (style.position === "fixed" || style.visibility === "hidden") continue;
        const rect = child.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        const over = Math.max(bounds.left - rect.left, rect.right - bounds.right);
        if (over > 1) {
          const id = child.getAttribute("data-testid");
          const cls = typeof child.className === "string" ? child.className : "";
          found.push(
            `${child.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : ""}${cls ? `.${cls.split(" ").join(".")}` : ""}: ${Math.round(over)}px`,
          );
          continue;
        }
        if (style.overflowX === "visible") visit(child);
      }
    };
    visit(top);
    return found;
  });
  expect(offenders, "越界的元素").toEqual([]);
}

/**
 * 断言 `container` 里看得见的东西互不重叠：每个可操作的元素（按钮、链接、输入框、开关、分段、下拉…）取它的边框盒，
 * 每段文字按行取字形实际占的范围（Range.getClientRects，不含为 ⓘ 留的 padding），可操作元素里面的文字算它自己的。
 * 两两之间相交超过 1px 就报。
 * `expectNoOverflow` 只看有没有超出容器：一格的内容越过格子边界、压在旁边那格上（#39：关于页 omp-studio 的检查更新按钮
 * 压住 omp 那格），整体仍在容器里，它看不出来。被裁剪的部分（祖先 overflow 不是 visible、省略号）不算。
 */
export async function expectNoOverlap(container: Locator): Promise<void> {
  const offenders = await container.evaluate((root) => {
    interface Rect {
      left: number;
      right: number;
      top: number;
      bottom: number;
    }
    interface Node {
      nodeType: number;
      textContent: string | null;
      parentElement: El | null;
      childNodes: ArrayLike<Node>;
    }
    interface El extends Node {
      tagName: string;
      className: unknown;
      children: ArrayLike<El>;
      getAttribute(name: string): string | null;
      matches(selector: string): boolean;
      getBoundingClientRect(): Rect;
    }
    const g = globalThis as unknown as {
      getComputedStyle(el: El): { overflowX: string; overflowY: string; position: string; visibility: string };
      document: { createRange(): { selectNodeContents(node: Node): void; getClientRects(): ArrayLike<Rect> } };
    };
    const INTERACTIVE =
      'button, a[href], input, select, textarea, [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [role="slider"], [role="tab"], [role="menuitem"]';
    const top = root as unknown as El;
    // 被祖先裁掉的部分不算：和每个 overflow 不是 visible 的祖先（含自己）求交，一直到容器。
    const clip = (el: El | null, rect: Rect): Rect | null => {
      // DOMRect 的字段是原型上的 getter，展开（{ ...rect }）拿不到，逐个取。
      const out: Rect = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      for (let node = el; node !== null; node = node === top ? null : node.parentElement) {
        const style = g.getComputedStyle(node);
        if (style.overflowX === "visible" && style.overflowY === "visible") continue;
        const box = node.getBoundingClientRect();
        if (style.overflowX !== "visible") {
          out.left = Math.max(out.left, box.left);
          out.right = Math.min(out.right, box.right);
        }
        if (style.overflowY !== "visible") {
          out.top = Math.max(out.top, box.top);
          out.bottom = Math.min(out.bottom, box.bottom);
        }
      }
      return out.right - out.left > 1 && out.bottom - out.top > 1 ? out : null;
    };
    const name = (el: El, text?: string) => {
      const id = el.getAttribute("data-testid");
      const cls =
        typeof el.className === "string" && el.className !== "" ? `.${el.className.split(" ").join(".")}` : "";
      return `${el.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : ""}${cls}${text ? ` "${text.slice(0, 24)}"` : ""}`;
    };
    // owner：同一个元素 / 同一段文字的几块（一段文字的 getClientRects 可能给同一行好几个框）互相不比。
    const atoms: { owner: number; label: string; rect: Rect }[] = [];
    let owners = 0;
    const visit = (el: El): void => {
      if (el !== top) {
        // 挂在别处的浮层（fixed）和藏起来的跳过；容器自己可以是 fixed（设置页整页就是一层 fixed）。
        const style = g.getComputedStyle(el);
        if (style.position === "fixed" || style.visibility === "hidden") return;
      }
      if (el !== top && el.matches(INTERACTIVE)) {
        const rect = clip(el.parentElement, el.getBoundingClientRect());
        if (rect !== null) atoms.push({ owner: owners++, label: name(el), rect });
        return;
      }
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 1) visit(child as El);
        else if (child.nodeType === 3 && (child.textContent ?? "").trim() !== "") {
          // 每一行文字各算一块：折行的文字整体的外框（getBoundingClientRect）会盖住末行后面紧跟的 ⓘ。
          const range = g.document.createRange();
          range.selectNodeContents(child);
          const owner = owners++;
          for (const line of Array.from(range.getClientRects())) {
            const rect = clip(el, line);
            if (rect !== null) atoms.push({ owner, label: name(el, (child.textContent ?? "").trim()), rect });
          }
        }
      }
    };
    visit(top);
    const found: string[] = [];
    for (let i = 0; i < atoms.length; i++) {
      for (let j = i + 1; j < atoms.length; j++) {
        if (atoms[i]!.owner === atoms[j]!.owner) continue;
        const a = atoms[i]!.rect;
        const b = atoms[j]!.rect;
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (x > 1 && y > 1) found.push(`${atoms[i]!.label} × ${atoms[j]!.label}: ${Math.round(x)}×${Math.round(y)}px`);
      }
    }
    return found;
  });
  expect(offenders, "互相重叠的元素").toEqual([]);
}
/**
 * 断言 `target` 真的露在最上面：框的中心和四角往里一点的点，`elementFromPoint` 都落在它自己或它的后代上。
 * `toBeVisible` / `toContainText` 看不出被祖先的 overflow 裁掉或被别的层盖住（#43：待办浮层被输入框上方展开动画的裁剪吃掉，
 * 只剩阴影，旧用例照样过）。浮层要断言它的内容（如 `todo-popover`），不是外框：浮层可用高度被算成 0 时外框还在，内容全被它自己裁掉。
 * 会等到成立（浮层有进入动画）。
 */
export async function expectOnTop(target: Locator, timeout = 5_000): Promise<void> {
  await expect
    .poll(
      () =>
        target.evaluate((el) => {
          interface Box {
            left: number;
            right: number;
            top: number;
            bottom: number;
            width: number;
            height: number;
          }
          interface El {
            contains(other: unknown): boolean;
            getBoundingClientRect(): Box;
          }
          const g = globalThis as unknown as { document: { elementFromPoint(x: number, y: number): unknown } };
          const self = el as unknown as El;
          const box = self.getBoundingClientRect();
          if (box.width < 2 || box.height < 2) return [`框是 ${Math.round(box.width)}×${Math.round(box.height)}`];
          const inset = Math.min(8, box.width / 4, box.height / 4);
          const points: [number, number][] = [
            [(box.left + box.right) / 2, (box.top + box.bottom) / 2],
            [box.left + inset, box.top + inset],
            [box.right - inset, box.top + inset],
            [box.left + inset, box.bottom - inset],
            [box.right - inset, box.bottom - inset],
          ];
          return points
            .filter(([x, y]) => !self.contains(g.document.elementFromPoint(x, y)))
            .map(([x, y]) => `(${Math.round(x)}, ${Math.round(y)}) 不是它`);
        }),
      { timeout, message: "被裁掉或盖住的点" },
    )
    .toEqual([]);
}

/** 断言：容器里每个 ⓘ（InfoTip）都和它前面那段标签文字的最后一行在同一行，不会单独掉到下一行。 */
export async function expectInfoTipsOnLabelLine(container: Locator): Promise<void> {
  const offenders = await container.evaluate((root) => {
    interface Rect {
      top: number;
      bottom: number;
    }
    interface El {
      previousElementSibling: El | null;
      textContent: string | null;
      getClientRects(): ArrayLike<Rect>;
      getBoundingClientRect(): Rect & { width: number };
    }
    const tips = Array.from(
      (root as unknown as { querySelectorAll(s: string): ArrayLike<El> }).querySelectorAll(".ui-info"),
    );
    const found: string[] = [];
    for (const tip of tips) {
      const text = tip.previousElementSibling;
      const box = tip.getBoundingClientRect();
      if (text === null || box.width === 0) continue;
      const lines = Array.from(text.getClientRects());
      const last = lines.at(-1);
      if (last === undefined) continue;
      const middle = (box.top + box.bottom) / 2;
      if (middle < last.top || middle > last.bottom) found.push(text.textContent ?? "");
    }
    return found;
  });
  expect(offenders, "ⓘ 单独掉到下一行的标签").toEqual([]);
}

/** 切换语言，等 `app-root` 的 `data-locale` 换好再返回。 */
export async function setLocale(page: Page, locale: Locale): Promise<void> {
  await page.evaluate((next) => globalThis.studio.setLocale(next), locale);
  await expect(page.getByTestId("app-root")).toHaveAttribute("data-locale", locale);
}

/**
 * 切换主题（登记表里的任何主题 id，如 `whale-dark`），等界面真的换好再返回。换主题是整窗交叉淡入（App.tsx 的 view transition）：
 * html 上的 data-theme 已经变了，淡入放完之前量到的还是过渡中的画面。
 */
export async function setTheme(page: Page, theme: ThemeName): Promise<void> {
  await page.evaluate((next) => globalThis.studio.setTheme(next), theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.evaluate(async () => {
    const g = globalThis as unknown as {
      requestAnimationFrame(callback: () => void): number;
      document: {
        getAnimations(): { effect: { pseudoElement?: string | null } | null; finished: Promise<unknown> }[];
      };
    };
    // 过渡的伪元素和动画在更新回调之后的下一帧才建起来：先等两帧，再等它们放完。
    const frames = Promise.withResolvers<void>();
    g.requestAnimationFrame(() => g.requestAnimationFrame(() => frames.resolve()));
    await frames.promise;
    await Promise.all(
      g.document
        .getAnimations()
        .filter((animation) => animation.effect?.pseudoElement?.startsWith("::view-transition") === true)
        .map((animation) => animation.finished),
    );
  });
}

/** 切换语言和主题，等界面真的换好再返回（见 `setLocale`、`setTheme`）。 */
export async function setLocaleTheme(page: Page, locale: Locale, theme: "light" | "dark"): Promise<void> {
  await setLocale(page, locale);
  await setTheme(page, theme);
}

/** 展开侧栏里所有折叠着的文件夹（任务行只在文件夹展开时才画出来）；文件夹还没出现时先等它出现。 */
export async function expandSidebarFolders(page: Page): Promise<void> {
  await page
    .locator(".sb-group-toggle")
    .first()
    .waitFor({ timeout: 15_000 })
    .catch(() => undefined);
  const collapsed = page.locator('.sb-group-toggle[data-collapsed="true"]');
  while ((await collapsed.count()) > 0) await collapsed.first().click();
}

/** 第 nth 个任务行（先展开折叠的文件夹）。 */
async function taskRow(page: Page, nth = 0) {
  await expandSidebarFolders(page);
  return page.getByTestId("task-row").nth(nth);
}

/** 点开第 nth 个任务（选中它）。 */
export async function openTaskRow(page: Page, nth = 0): Promise<void> {
  await (await taskRow(page, nth)).locator(".sb-row-main").click();
}

/** 当前任务的任务菜单：侧栏里选中的那一行右键（顶栏没有任务菜单）。 */
export async function openTaskMenu(page: Page): Promise<void> {
  await expandSidebarFolders(page);
  await page.locator('[data-testid=task-row][data-selected="true"] .sb-row-main').click({ button: "right" });
  await page.getByRole("menu").waitFor();
}

/**
 * 让渲染进程以为自己跑在 `platform` 上（只换 getAppInfo 的返回值里的 platform，主进程行为不变），然后重载页面。
 * 渲染进程的主修饰键、快捷键文字、`<html data-platform>` 都只看 AppInfo.platform，所以能在 Windows 上走 mac 分支。
 * getAppInfo 的 locale 取自 `setStubLocale` 设的值（先取真实值），用例里改语言要走 `setStubLocale`，否则收到 settings 事件重取 AppInfo 时会被换回去。
 */
export async function stubPlatform(
  app: ElectronApplication,
  page: Page,
  platform: "win32" | "darwin" | "linux",
): Promise<void> {
  const real = await page.evaluate(() => globalThis.studio.getAppInfo());
  await app.evaluate(
    ({ ipcMain }, info) => {
      Reflect.set(globalThis, "__stubAppInfo", info);
      ipcMain.removeHandler("studio:getAppInfo");
      ipcMain.handle("studio:getAppInfo", () => Reflect.get(globalThis, "__stubAppInfo"));
    },
    { ...real, platform },
  );
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-platform", platform);
}

/** `stubPlatform` 之后改语言：先改假 AppInfo 的 locale，再让主进程切到同一语言（触发渲染进程重取 AppInfo）。 */
export async function setStubLocale(app: ElectronApplication, page: Page, locale: Locale): Promise<void> {
  await app.evaluate((_electron, next) => {
    const info = Reflect.get(globalThis, "__stubAppInfo") as Record<string, unknown>;
    info["locale"] = next;
  }, locale);
  await page.evaluate((next) => globalThis.studio.setLocale(next), locale);
  await expect(page.getByTestId("app-root")).toHaveAttribute("data-locale", locale);
}
