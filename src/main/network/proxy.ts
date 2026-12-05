// 应用自己联网用的代理（设置 -> 通用 -> 网络，issue #30）：填了地址，传进来的 session（defaultSession：下载 omp、读模型列表；
// electron-updater 自己的 partition：检查和下载更新）都走它；空着跟随系统代理。内置浏览器面板（自己的 partition）和 omp 子进程不受影响。
import type { Session } from "electron";
import { log } from "../log/log.ts";
import { getSettings, onSettingsChanged } from "../settings/settings-store.ts";

let ready: Promise<void> = Promise.resolve();

function apply(sessions: readonly Session[], proxy: string | null, changed: boolean): Promise<void> {
  const config = proxy === null ? { mode: "system" as const } : { mode: "fixed_servers" as const, proxyRules: proxy };
  return Promise.all(
    sessions.map(async (ses) => {
      await ses.setProxy(config);
      // 连接池里按旧代理建好的连接会被之后的请求复用（Electron 的 setProxy 文档），换代理时关掉。
      if (changed) await ses.closeAllConnections();
    }),
  ).then(
    () => log.info(`proxy: ${proxy ?? "system"}`),
    (error: unknown) => log.error("applying proxy failed", error),
  );
}

/** loadSettings 之后、第一次联网之前调用；之后跟着设置变。 */
export function installProxy(sessions: readonly Session[]): void {
  let current = getSettings().proxy;
  ready = apply(sessions, current, false);
  onSettingsChanged((next) => {
    if (next.proxy === current) return;
    current = next.proxy;
    ready = apply(sessions, current, true);
  });
}

/** 代理设好之前不联网：检查更新、下载 omp 先等它。 */
export function proxyReady(): Promise<void> {
  return ready;
}
