// Esc 手抖保护的接线（判定和来由见 shared/ui/esc-guard.ts）。写给 omp 的按键只从 sendOmpKeys 出去（scripts/check.ts 的 omp-keys 查）。
import type { TaskId } from "../../../shared/ipc.ts";
import { EscGuard } from "../../../shared/ui/esc-guard.ts";

export const ESC = "\x1b";

const guard = new EscGuard();

/** 在所有组件挂监听之前调用（main.tsx）：window 捕获阶段的第一个监听。 */
export function installEscGuard(): void {
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      // 按住不放的重复：每一层都只该关一次，后面的重复不能接着关下一层、停任务。
      if (event.repeat) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      guard.press(performance.now(), () => event.defaultPrevented);
    },
    true,
  );
}

/** 刚用一下 Esc 关掉了什么：这一下不能停任务。 */
export function isEscEcho(): boolean {
  return guard.isEcho(performance.now());
}

/** 按键写给任务的 omp；单独的 Esc 过手抖保护。 */
export function sendOmpKeys(taskId: TaskId, data: string): Promise<void> {
  if (data === ESC && !guard.claim(performance.now())) return Promise.resolve();
  return window.studio.sendTspKeys(taskId, data);
}
