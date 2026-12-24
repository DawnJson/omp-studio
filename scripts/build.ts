// `npm run build`：拿着 out/ 的锁（out-lock.ts）跑 electron-vite build。pack、dist* 也经这里。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { lockOut } from "./out-lock.ts";

const root = path.resolve(import.meta.dirname, "..");
let release: () => void;
try {
  release = lockOut("npm run build");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
try {
  const cli = path.join(root, "node_modules", "electron-vite", "bin", "electron-vite.js");
  const result = spawnSync(process.execPath, [cli, "build", ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  release();
}
