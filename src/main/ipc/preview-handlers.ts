// 文件链接直接预览、原生文件右键菜单，以及隔离网页内容的登记/释放。
import path from "node:path";
import { realpath, stat } from "node:fs/promises";
import { clipboard, Menu, shell } from "electron";
import { createT } from "../../shared/i18n/index.ts";
import { limits, type HandlerGroup, type PreviewFile, type ProjectFilesTarget } from "../../shared/ipc.ts";
import { readPreviewFile } from "../files/preview-file.ts";
import { resolveLocale } from "../settings/settings-store.ts";
import { getMainWindow } from "../window/main-window.ts";
import { registerPreview, releasePreview } from "../window/preview-protocol.ts";
import { getTaskPool } from "../tasks/runtime.ts";
import { fileHandlers, findBySuffix, parseFilesTarget, targetCwd } from "./file-handlers.ts";
import { assertLocalFilePath, isInside } from "./task-file-path.ts";
import { parseString, parseTaskId } from "./validate.ts";

function localPreviewPath(cwd: string, requested: string): string {
  // 先看原文：POSIX 上 path.resolve 会把 `//server` 收成 `/server`，盘符相对路径（`C:foo`）会拼到该盘的当前目录上。
  if (/^[\\/]{2}/.test(requested) || /^[a-z]:(?![\\/])/i.test(requested))
    throw new Error("file preview only supports local absolute paths");
  const file = path.resolve(cwd, requested);
  assertLocalFilePath(file);
  return file;
}

/** 读链接指向的一个文件：在任务目录或已加入的工作区里走工作区读取（符号链接越界照常拒绝，额外根带回 root）；否则只读这一个文件。 */
async function readLinked(roots: readonly string[], target: ProjectFilesTarget, file: string): Promise<PreviewFile> {
  if (roots.some((root) => isInside(root, file)))
    return { ...(await fileHandlers.readPreviewFile(target, file)), path: file };
  return {
    ...(await readPreviewFile(path.dirname(file), path.basename(file))),
    path: file,
    external: true,
    canOpen: false,
  };
}

/** 渲染进程给的链接路径：Windows 上模型常把 file URL 的路径部分原样写出来，`/C:/x` 就是 `C:/x`。 */
function linkedPath(input: unknown): string {
  const requested = parseString(input, "path", 1024);
  return process.platform === "win32" && /^[\\/][a-z]:[\\/]/i.test(requested) ? requested.slice(1) : requested;
}

export const previewHandlers: HandlerGroup<
  "registerHtmlPreview" | "releaseHtmlPreview" | "readLinkedPreviewFile" | "openLinkedHtml" | "showFileContextMenu"
> = {
  async showFileContextMenu(target, input) {
    const file = localPreviewPath(await targetCwd(parseFilesTarget(target)), parseString(input, "path", 1024));
    const window = getMainWindow();
    if (!window) return;
    const t = createT(resolveLocale());
    await new Promise<void>((resolve, reject) => {
      let picked = false;
      const run = (action: () => void | Promise<void>) => {
        picked = true;
        Promise.resolve().then(action).then(resolve, reject);
      };
      Menu.buildFromTemplate([
        { id: "copyPath", label: t("preview.copyPath"), click: () => run(() => clipboard.writeText(file)) },
        {
          id: "reveal",
          label: t("preview.openInFileManager"),
          click: () =>
            run(async () => {
              const actual = await realpath(file);
              assertLocalFilePath(actual);
              shell.showItemInFolder(actual);
            }),
        },
      ]).popup({
        window,
        callback: () => {
          if (!picked) resolve();
        },
      });
    });
  },
  async readLinkedPreviewFile(taskId, input) {
    const id = parseTaskId(taskId);
    const pool = await getTaskPool();
    const cwd = pool.taskCwd(id);
    const roots = [cwd, ...pool.taskWorkspaceDirs(id)];
    const target = { kind: "task", taskId: id } as const;
    const requested = linkedPath(input);
    const linked = await readLinked(roots, target, localPreviewPath(cwd, requested));
    if (linked.kind !== "missing") return linked;
    // 原路径不在：按路径尾段在任务的根里找唯一的那个（file-preview.md）；找不到或不唯一就照常是"文件不在"。
    const found = await findBySuffix(roots, requested);
    return found === null ? linked : readLinked(roots, target, found);
  },
  /**
   * 回答里内嵌的本地网页（web 节点）用系统浏览器打开（所有者要求，2026-12-18）：只认 .html / .htm 的本机普通文件，
   * 解析符号链接后再查一次，别的类型（exe、脚本）一律拒绝，免得借这里让系统去"打开"任意文件。
   */
  async openLinkedHtml(taskId, input) {
    const cwd = (await getTaskPool()).taskCwd(parseTaskId(taskId));
    const file = await realpath(localPreviewPath(cwd, linkedPath(input)));
    assertLocalFilePath(file);
    if (!/\.html?$/i.test(file) || !(await stat(file)).isFile()) throw new Error("only local .html files are opened");
    const error = await shell.openPath(file);
    if (error !== "") throw new Error(error);
  },
  async registerHtmlPreview(html) {
    return registerPreview(parseString(html, "html", limits.htmlPreviewMaxChars, { allowEmpty: true }));
  },
  async releaseHtmlPreview(token) {
    releasePreview(parseString(token, "token", 64));
  },
};
