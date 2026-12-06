// 带图片的 prompt 落成的临时文件（TspRunner 括号粘贴给 omp）：系统临时目录下按任务分子目录，任务移除时删自己的目录。
// 主进程崩溃或被强杀时（没走到 dispose）目录会留下，启动时清。开发版、装好的 studio、同时开着的另一个实例共用这个根目录，
// 所以只删一天没动过的子目录（新建、删除文件都会更新目录的修改时间），不碰别的实例正在粘贴的。
import { readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isMissingFileError } from "./session-file-missing.ts";

const STALE_MS = 24 * 60 * 60 * 1000;

export function stagedImagesRoot(): string {
  return path.join(os.tmpdir(), "omp-studio-images");
}

/** 删掉 `root` 下修改时间早于 `now` 一天以上的子目录；根目录不在时什么也不做。 */
export async function pruneStagedImages(root = stagedImagesRoot(), now = Date.now()): Promise<void> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch (error) {
    if (isMissingFileError(error)) return;
    throw error;
  }
  await Promise.all(
    names.map(async (name) => {
      const dir = path.join(root, name);
      // 另一个实例同时在清（或任务刚移除）时目录可能已经没了。
      const info = await stat(dir).catch((error: unknown) => {
        if (isMissingFileError(error)) return null;
        throw error;
      });
      if (info !== null && now - info.mtimeMs > STALE_MS) await rm(dir, { recursive: true, force: true });
    }),
  );
}
