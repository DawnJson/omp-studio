// out/ 是共用的：别人 build 会让正在跑的 e2e 读到不一致的产物（2026-11-10 撞过两次）。build 和 e2e 开始前都拿这把锁，拿不到就直接失败。
// 锁里记着进程号，持有者已经不在的锁由下一个接手。
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const lockFile = path.resolve(import.meta.dirname, "..", "node_modules", ".cache", "omp-studio-out.lock");

interface Holder {
  pid: number;
  what: string;
}

function holder(file: string): Holder | null {
  try {
    const { pid, what } = JSON.parse(readFileSync(file, "utf8")) as Holder;
    process.kill(pid, 0);
    return { pid, what };
  } catch (error) {
    // 进程在、但不归我们管（EPERM）也算在；文件没了、写坏了、进程没了都算没人持有。
    if ((error as NodeJS.ErrnoException).code === "EPERM") return { pid: 0, what: "另一个进程" };
    return null;
  }
}

/** 拿锁，返回放锁函数；别人拿着时抛错。`file` 只有测试会传。 */
export function lockOut(what: string, file = lockFile): () => void {
  mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, JSON.stringify({ pid: process.pid, what } satisfies Holder), { flag: "wx" });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const current = holder(file);
      if (current !== null)
        throw new Error(`out/ 正被占用：${current.what}（进程 ${current.pid}）。等它结束再 ${what}。`, {
          cause: error,
        });
      rmSync(file, { force: true });
    }
  }
  throw new Error(`拿不到 out/ 的锁：${file}`);
}
