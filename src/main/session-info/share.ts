// 分享会话：`omp share <会话文件> [--gist]`（和 `/share` 同一个实现，omp 18.12.5 的 CLI）。**会把加密后的会话快照上传**到
// `share.serverUrl`（默认 https://my.omp.sh/s）或 secret gist，所以调用方（界面）必须先经确认框；这里不替用户决定。
// 输出解析见 src/shared/omp-output/share.ts；确认框要显示的设置来自 `omp config list --json`（share.*）。
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ShareResult, ShareSettings } from "../../shared/ipc.ts";
import { parseShareOutput, shareErrorMessage } from "../../shared/omp-output/share.ts";
import { valueOf } from "../omp-config/model-defaults.ts";
import type { RunOmp } from "../usage/usage-service.ts";

/** omp 文档（collab.md）里的默认值：`omp config list --json` 缺键时才用。 */
const DEFAULT_SERVER_URL = "https://my.omp.sh/s";

export class ShareError extends Error {
  override name = "ShareError";
}

/** `omp config list --json` 的结果 → 分享确认框要说明的三项。 */
export function readShareSettings(listed: unknown): ShareSettings {
  const serverUrl = valueOf(listed, "share.serverUrl");
  const store = valueOf(listed, "share.store");
  const redact = valueOf(listed, "share.redactSecrets");
  // secrets.enabled=off 时 omp 整个脱敏都不做，share.redactSecrets 开着也没用（omp 19.6.1）。
  const secrets = valueOf(listed, "secrets.enabled");
  return {
    serverUrl: typeof serverUrl === "string" && serverUrl !== "" ? serverUrl : DEFAULT_SERVER_URL,
    store: typeof store === "string" && store !== "" ? store : "blob",
    redactSecrets: (typeof redact === "boolean" ? redact : true) && secrets !== "off",
  };
}

/**
 * 运行 `omp share`。非 0 退出时抛 ShareError（带 omp 的错误行）；成功时返回解析出的链接和原文。
 * omp 选存储是 `--gist ? "gist" : share.store`，没有 `--blob`：配置是 gist 而用户没勾时，用全局 `--config <覆盖文件>`
 * （必须放在子命令前）把 share.store 盖成 blob，否则界面说传服务器、实际却传了 gist。覆盖文件放临时目录，跑完即删。
 */
export async function shareSession(
  run: RunOmp,
  sessionFile: string,
  gist: boolean,
  configuredStore: string,
  tempRoot: string = os.tmpdir(),
): Promise<ShareResult> {
  let scratch: string | null = null;
  try {
    let args: string[];
    if (gist) args = ["share", sessionFile, "--gist"];
    else if (configuredStore === "gist") {
      scratch = await mkdtemp(path.join(tempRoot, "omp-studio-share-"));
      const overlay = path.join(scratch, "share-blob.yml");
      await writeFile(overlay, "share:\n  store: blob\n", "utf8");
      args = ["--config", overlay, "share", sessionFile];
    } else args = ["share", sessionFile];
    const result = await run(args);
    if (result.code !== 0) {
      throw new ShareError(shareErrorMessage(result.stderr) || `omp share exited with code ${result.code}`);
    }
    return parseShareOutput(result.stdout);
  } finally {
    if (scratch !== null) await rm(scratch, { recursive: true, force: true });
  }
}
