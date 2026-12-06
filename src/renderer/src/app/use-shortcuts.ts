// 全局快捷键（spec §5.1）：主修饰键 + N / Shift N / Shift O / Shift D / Shift E / Shift R / Shift F / K / F / , / B / J / L / W / 1…9、Shift [ ]、Shift ↑ ↓、Ctrl Tab / Ctrl Shift Tab、F6、后退/前进。
// 主修饰键 Windows / Linux 是 Ctrl，mac 是 Cmd（platform-keys.ts）；下面注释里的 "Ctrl" 都指它。后退/前进 Windows 是 Alt+←/→，mac 是 Cmd+[ / ]。
// 窗口内的 keydown 监听，不注册系统级快捷键。输入框里只有带主修饰键/Alt 的键会走到这里；单独按下/松开修饰键（Alt、Ctrl、Shift）不触发任何动作。
import { useEffect, useRef } from "react";
import { currentPlatform } from "../store/index.ts";
import { primaryMod } from "./platform-keys.ts";

export interface ShortcutActions {
  newTask(): void;
  newTaskInCurrentProject(): void;
  jumpToWaiting(): void;
  focusComposer(): void;
  /** 第 n 个任务（1 起，侧栏可见顺序）。 */
  nthTask(n: number): void;
  /** Ctrl Shift [ / ]：上/下一个任务，循环。 */
  cycleTask(delta: 1 | -1): void;
  /** Ctrl Tab / Ctrl Shift Tab：右边 / 左边的任务标签，首尾相接（mac 上也是 Ctrl，不是 Cmd）。 */
  cycleTab(delta: 1 | -1): void;
  /** Ctrl W：关当前任务标签（在跑时先确认）。 */
  closeTab(): void;
  /** Ctrl Shift ↑ / ↓：对话里上一轮 / 下一轮（以正在读的那条为起点，到头不动）。 */
  cycleTurn(delta: 1 | -1): void;
  /** F6：在 侧栏 → 对话区 → 输入框 之间循环。 */
  cycleRegion(delta: 1 | -1): void;
  togglePalette(): void;
  /** Ctrl Shift F（不在任务页时 Ctrl F 也是）：聚焦侧栏搜索框并全选（侧栏收起时先展开）。 */
  focusSidebarSearch(): void;
  /** Ctrl F：任务页打开对话内查找，别处同 focusSidebarSearch。 */
  find(): void;
  /** Ctrl Shift O：打开文件夹（同侧栏"打开文件夹"）。 */
  openFolder(): void;
  openSettings(): void;
  toggleSidebar(): void;
  goBack(): void;
  goForward(): void;
  /** Ctrl Shift D：打开当前任务的评审。 */
  openReview(): void;
  /** Ctrl Shift E：打开 / 关闭当前任务（或有项目的草稿）的文件面板。 */
  toggleFilesPanel(): void;
  /** Ctrl Shift B：打开 / 关闭当前任务的浏览器面板。 */
  toggleBrowserPanel(): void;
  /** Ctrl Shift R：重开当前任务的会话（restart-session.ts）。 */
  restartSession(): void;
  /** Ctrl `：终端 打开 / 聚焦 / 收起并回到输入框。 */
  toggleTerminalFocus(): void;
  /** Esc 栈第 6 层：侧栏抽屉打开时收起。返回是否处理了。 */
  closeDrawer(): boolean;
}

/** 焦点在有字的文本框（input / textarea / contenteditable）里。 */
function inFilledTextField(event: KeyboardEvent): boolean {
  const target = event.target;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return target.value !== "";
  return target instanceof HTMLElement && target.isContentEditable && (target.textContent ?? "") !== "";
}

export function useShortcuts(actions: ShortcutActions): void {
  const latest = useRef(actions);
  latest.current = actions;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const act = latest.current;
      if (event.defaultPrevented) return;

      if (event.ctrlKey && !event.altKey && !event.metaKey && event.key === "Tab") {
        event.preventDefault();
        act.cycleTab(event.shiftKey ? -1 : 1);
        return;
      }
      if (primaryMod(event) && !event.altKey) {
        // 上/下一个任务按物理键位认：Shift 会把 [ ] 变成 { }，别的布局上字符也不同。
        if (event.shiftKey && (event.code === "BracketLeft" || event.code === "BracketRight")) {
          event.preventDefault();
          act.cycleTask(event.code === "BracketRight" ? 1 : -1);
          return;
        }
        // 有字的输入框里这组键是"选到段首 / 段尾"（mac 的 Cmd Shift ↑ ↓ 是选到开头 / 结尾），留给输入框；空的输入框里才跳轮。
        if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown") && !inFilledTextField(event)) {
          event.preventDefault();
          act.cycleTurn(event.key === "ArrowDown" ? 1 : -1);
          return;
        }
        if (
          !event.shiftKey &&
          currentPlatform() === "darwin" &&
          (event.code === "BracketLeft" || event.code === "BracketRight")
        ) {
          event.preventDefault();
          if (event.code === "BracketRight") act.goForward();
          else act.goBack();
          return;
        }
        const handlers: Record<string, () => void> = event.shiftKey
          ? {
              n: act.newTaskInCurrentProject,
              d: act.openReview,
              o: act.openFolder,
              e: act.toggleFilesPanel,
              b: act.toggleBrowserPanel,
              r: act.restartSession,
              f: act.focusSidebarSearch,
            }
          : {
              n: act.newTask,
              k: act.togglePalette,
              f: act.find,
              ",": act.openSettings,
              b: act.toggleSidebar,
              j: act.jumpToWaiting,
              w: act.closeTab,
              l: act.focusComposer,
              "`": act.toggleTerminalFocus,
            };
        const key = event.key.toLowerCase();
        const handler = handlers[key] ?? (/^[1-9]$/.test(key) ? () => act.nthTask(Number(key)) : undefined);
        if (handler) {
          event.preventDefault();
          handler();
        }
        return;
      }
      if (event.key === "F6" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        act.cycleRegion(event.shiftKey ? -1 : 1);
        return;
      }
      // 后退/前进：Windows / Linux 是 Alt+←/→（mac 上 Option+←/→ 是按词移动光标，那边改用 Cmd+[ / ]，见上）。
      if (currentPlatform() !== "darwin" && event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          act.goBack();
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          act.goForward();
        }
        return;
      }
      if (event.key === "Escape" && act.closeDrawer()) event.preventDefault();
    };

    // 鼠标侧键（button 3 = 后退，4 = 前进）：顶栏没有前进后退按钮，侧键和 Alt+←/→ 是仅有的入口。
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault();
      if (event.button === 3) latest.current.goBack();
      else latest.current.goForward();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);
}
