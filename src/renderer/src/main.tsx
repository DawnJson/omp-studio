import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles/tokens.css";
import "../styles/themes.css";
import "./app/app.css";
import "./ui/controls.css";
import "./ui/motion.css";
import "./ui/scrollbars.css";
import { App } from "./app/App.tsx";
import { installEscGuard } from "./ui/esc-guard.ts";
import { installInputModality } from "./ui/input-modality.ts";
import { installScrollActivity } from "./ui/scroll-activity.ts";
import { startShellStore } from "./app/shell-store.ts";
import { startStores } from "./store/index.ts";
import { loadStartupSnapshot } from "./store/startup-snapshot.ts";

installEscGuard();
installScrollActivity();
installInputModality();
startStores();
startShellStore();

const container = document.getElementById("root");
if (!container) throw new Error("index.html 里没有 #root");
// 先拿到工具行上次的数据（只读主进程内存/一个小文件，几毫秒），第一帧就画完整。
// 同时等打包的 Geist / Geist Mono 读进来（本地文件，几毫秒）：第一帧就是最终字体；内置终端（xterm）只在打开和改字体时
// 量一次字符宽度，等宽字体没读到就量成回退字体的宽度、整屏错位。等宽区的中文字体（Maple Mono CN，5 MB）不在这里等：
// 它的 unicode-range 只有中日文，这里按默认的空格去读，不会碰它，页面上出现中文时浏览器才读。
const rootStyle = getComputedStyle(document.documentElement);
void Promise.all([
  loadStartupSnapshot(),
  document.fonts.load(`13px ${rootStyle.getPropertyValue("--font-sans")}`),
  document.fonts.load(`13px ${rootStyle.getPropertyValue("--font-mono")}`),
]).then(() =>
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
