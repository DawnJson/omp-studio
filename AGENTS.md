# AGENTS.md

omp-studio：oh-my-pi（omp）的桌面端（Electron + React，Windows 为主，另有 mac / Linux 包）。代码由 agent 写，产品和设计由仓库所有者定；用户当前这句话优先于本文件。

机械规则不写在这里，由检查拦：`scripts/check.ts`（`npm run check`、pre-commit、pre-push、agent 结束前的 `.omp/extensions/check-gate.ts`）、`.oxlintrc.json`、`.omp/extensions/agent-guard.ts`（omp 里执行前拦下不能跑的命令和写入）。被拦时按提示改，不绕过。

## 命令（按 Git Bash 写；pwsh 里环境变量写成 `$env:X=1; …`）

- 单测：`npx vitest related <改过的源文件> --run`；新写或改了的测试 `npx vitest run <文件>`；改了 `fixtures/`、`test/fake-omp/` 就跑用到它们的测试文件。
- e2e：`npm run build` 后 `npx playwright test test/e2e/<功能>.e2e.ts`，只跑相关的 spec；何时跑全量、真实 omp 冒烟、探针见 `docs/architecture/testing.md`。

## 动手前读

- 功能：`docs/architecture/<功能>.md`；界面：`docs/design/spec.md` 索引里对应的 `docs/design/spec/<节>.md`（组件先读 §4 通则）。改完同步更新。
- omp 的边界（`~/.omp`、配置写入的例外、rpc-ui / TSP、子进程和退出）：`docs/architecture/omp-boundaries.md`；Electron 安全、日志脱敏、私人信息：`security.md`；性能：`performance.md`。
- 写文档只写**现在是什么、为什么这样**，改动经过留给 git 和 CHANGELOG；代码里查得到的值不抄；边界情况给一两个典型例子，其余靠测试。所有者拍板的决定留一行：做法 + （所有者定，日期），免得被改回去（2026-11-10 定）。

## 先停下来问

说明理由和备选方案，等仓库所有者确认再动手：

- 换技术栈（构建、测试、打包、lint、状态管理、i18n）；新增依赖（检查会拦，确认后带 `STUDIO_DEPS_APPROVED=1`）。
- 在 `omp-boundaries.md` 列的例外之外写 omp 配置；接管别人的 omp；用 wire schema / TSP 规范里没有的命令、事件或 role。
- 给 omp 官方提 PR；签名、改自动更新通道。
- 新增把用户内容发到外部服务的功能（上传、分享链接、第三方接口）。
- `.env` 不存在或缺 key（不去读真实 `~/.omp` 里的凭据）。

## 红线（不可逆，或会动到所有者的机器）

- PATH 上别人的 omp（Tern、install.ps1、bun、npm、brew 装的）只读：不改目录、不换 exe。所有者在用的 Tern、全局 Node 不碰；升级 Node 前先问装好的 omp-studio 里有没有在跑的任务（MSI 会让它们一起以 SIGINT 退出）。
- `out/` 是共用的：同一时间只让一个代理 `npm run build` 加跑 e2e，别人 build 会让正在跑的 e2e 读到不一致的产物（2026-11-10 撞过两次）。
- 不留孤儿进程：所有退出路径都关掉 omp 子进程，新的退出入口走 `window/shutdown.ts`。

## 代码看不出来的事

- 任务只有 TSP 一种引擎（伪终端里的交互式 omp）；`--mode rpc-ui` 只用于后台服务进程（`service/`）。
- bash 里调 PowerShell，整条命令用单引号包、里面用双引号，免得 `$_`、`$r` 被 bash 先展开。
- 路径用 `path.join` / `path.resolve`，可能带空格和中文；跨平台脚本写成 Node `.ts`，参数用数组。
- 所有者的界面指示有歧义（"X 默认展开""X 在右边"）时，先拿截图或改动前后的排列给他确认再改；不确定就保持原样（返工过两次，一次进了发版）。
- 界面不写多余的字（2026-10-28 定）：不加次要标签、说明文字、冗余微文案，让布局、分组、控件和图标说明问题。新增一句前先问"删掉它用户会不会做错事"，不会就不写；错误、危险操作的确认、数据会丢的警告不算多余。

## 怎么干活

- 中大型（跨模块、改协议或数据格式、改界面结构）先用 skill `plan` 写计划，所有者批准再动手；需求有几种理解时列出来给所有者选。
- 只做这次需要的；同类 bug 一起修或说明为什么不修。沿整条路径查：渲染进程 → preload → IPC → 主进程 → omp → 界面。
- 回归测试要撤掉修复跑一次，确认会失败；改了主进程或协议要起应用真发一次 prompt。交付带证据：跑了什么、结果、没试什么。用户能看到的改动在 `CHANGELOG.md`「未发布」和 `CHANGELOG.en.md`「Unreleased」各记一条（写法见文件开头）；修 issue 的提交标题末尾写 `(#N)`（发版后靠它关 issue）；只在所有者说"发版"时用 skill `release`。
- omp 行为的实测结论写进对应的 `docs/architecture/<功能>.md`，写明 omp 版本；没实测的标推测。

## 犯错之后

先把它变成 lint 规则、测试、`scripts/check.ts` 的扫描、`agent-guard.ts` 的拦截或 hook；做不到才在本文件对应小节加一行：正确做法 + 来由（日期或版本）。子系统的坑写进对应的 `docs/architecture/<功能>.md`。
