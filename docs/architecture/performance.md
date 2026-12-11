# 性能：怎么量、怎么比

界面层面的性能规则（只动 `transform` / `opacity`、循环动画只放 HTML 盒子、不写 `:has()`、`content-visibility`、计时器）在 `docs/design/spec.md` §2.6「性能规则」和 §5.4 第 6、8 条；对话区的 `content-visibility` 在 [conversation.md](conversation.md)；主进程合批的计时在 [tsp-migration.md](tsp-migration.md) §7「批次」。这里写怎么量。

## 已经由检查拦住的

- 按需加载的视图用 `ui/lazy-view.ts`，不用 `React.lazy` + `Suspense`（oxlint `no-restricted-imports` / `no-restricted-properties`）：Suspense 从 fallback 换成内容时要等上次显示 fallback 之后满 300ms，chunk 早就载好也一样（2026-10-27，命令面板首开 17 → 318ms）。
- 对话区、侧栏的样式表不写 `:has()`（`scripts/check.ts` 的 `css-has`，`tsp.css` 里两处在允许清单里并写了原因）。
- 根元素（`#app`）属性上挂的选择器不以 `> *` 结尾（`css-app-child-wildcard`）：`#app[data-sidebar] .sidebar-column > *` 让属性一变整页重算样式（37ms → 3ms）。
- 渲染进程整秒显示的计时不用固定 1000ms 的 `setInterval`（`interval-1000`），用 `useNow(enabled, anchor)` 对齐到计时起点。

## 量之前

- **在长对话里量**（上千个块、约 2 万个元素），不凭短对话的手感：短对话里样式重算、排版都只有几毫秒，看不出来。
- **对比要交错跑**：同一份构建、同一台机器，两组快照交错（A、B、B、A…）比较，不拿分开两批跑的数字比；结论写明场景和轮数。同一个提交分两批测，启动时间能差 22–46%；交错跑的同提交两组 150 个指标零误判（2026-10-27）。
- **每项改动在真实应用里跑一遍再决定留不留**，凭推理加的优化常常不赚：实测 `app://` 开 `codeCache` 后热启动反而慢 6%，主进程压缩对启动没有可测的影响，跨任务合并 TSP 批次让 IPC 消息少了 63% 但 CPU 没变，所以这三项都不做。

## 卡顿和空闲 CPU

- 不只看 CPU% 和帧率（多任务卡顿时 CPU 只有 2–4%、帧率 144）。用 CDP trace（`devtools.timeline` + `disabled-by-default-devtools.timeline.invalidationTracking` + `blink.animations`）数 Layout / 样式重算的次数和原因：一次 15 秒的 trace 里排版 2170 次，来源是 SVG 动画，挪到 HTML 盒子后 257 次（2026-10-25）。
- **查空闲占 CPU**：不在页面里挂 `requestAnimationFrame` 数帧，它本身就让主线程每帧都跑，会把真正逼主线程出帧的东西盖住。用 CDP `Tracing` 不加任何输入录 3 秒，数 `ProxyMain::BeginMainFrame`，再看 invalidationTracking 里每帧是谁失效（2026-10-28：设置页上每秒 400 多个主线程帧，来源是停着的对话里一个转圈的工具卡）。
- 循环动画的目标必须是 HTML 元素：SVG 里的元素和 `<svg>` 自己的 transform / opacity 动画在 Electron 44 里都交不给合成器（trace 里 `compositeFailed`），只把 transform 从 `<circle>` 挪到 `<svg>` 上没用。放在 `content-visibility: hidden` 里的循环动画同样交不给合成器。这一条没有检查脚本，评审时看。
- 交给合成器的动画也不是免费的：渲染进程只要出一帧（流式输出时每帧都出），每个在跑的 CSS 动画元素都要重算一次样式（invalidationTracking 里原因是 `Animation`）。状态行的 π 原来 26 格各做一个 opacity 动画，短对话流式时占渲染进程 CPU 约 23%、样式重算约 60%；改成一个 canvas 按帧重画后，渲染进程 CPU 降约 20%、样式重算降约 60%（2026-12-11，3 轮交错，`PiWriteMark`）。常驻的循环动画尽量只有一个动画元素。预先画成胶片当背景图平移也试过：胶片用 SVG 时图像文档有八千多个节点，用位图时按 CSS 像素缩放，小像素画不是糊就是丢列。
- 量动画的代价：在页面里注入 `X { animation: none !important }` 和不注入交错各跑几轮，比渲染进程和 GPU 进程的 CPU。2026-12-11 短对话流式 12 秒：全部动画约占渲染进程 47%、GPU 进程 45%；去掉 π 的 26 格后，剩下最大的是翻牌计时（`FlipText`，约 15%，其中模糊滤镜约 5% 渲染进程、10% GPU 进程，带模糊的动画不能交给合成器）。
- 例外：图标形变（`ui/MorphIcon.tsx`，morphicons）在主线程逐帧改 SVG `<path>` 的 `d`，只在状态切换后的几百毫秒里跑。所有图标共用 morphicons 模块里的一个 `requestAnimationFrame` 循环（同时在变的图标都在这一帧里写），最后一个停下就取消，空闲时不出帧。不要拿它做循环或常驻的动画。
- 单个 DOM 改动的代价：Playwright + CDP `Performance.getMetrics` 看样式 / 排版耗时，再对改动强制读一次 `offsetHeight` 计时。
- 侧栏、面板的开合不要过渡 `width`：主区每帧变宽，整段对话每帧重排（1100 宽的窗口里一次开合排版 60ms+）。
- 主进程限速、合批或逐帧动画不写 `setTimeout(16)` / `setInterval(16)`：Windows 上按系统时钟格（约 15.6ms）对齐，实际要等约 31ms。合批用 `src/main/platform/batch-timer.ts`，逐帧动画写 10ms。动画"不明显"时先把每一帧的时间和值打出来看。
- **换页动画"没有了"先看 GPU 进程**：主线程 JS 只有几毫秒、LoAF 里也没有脚本，帧却断了几百毫秒时，CDP trace 带上 `gpu`、`cc`、`viz` 看 GPU 进程的 `RasterDecoderImpl::DoEndRasterCHROMIUM`。设置页的主题画廊曾因 16 张带模糊滤镜的 SVG 每次打开卡 300–550ms，200ms 的淡入整段被吞（2026-11-04，[themes.md](themes.md)「主题画廊的缩略图」）。带滤镜的 SVG 不要成批当背景图用。
