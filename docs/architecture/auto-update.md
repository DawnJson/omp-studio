# 应用自身的自动更新

omp-studio 自己的版本更新，和 omp 的更新是两套（omp 的见 `omp-install.md`）。实现：`src/main/update/`，构建配置 `electron-builder.yml`。

## 结论和限制

- **只有安装版会检查更新。** 免安装目录（`npm run pack` 的 `win-unpacked`）和开发版（`npm run dev`）显示 `disabled`：前者没有安装器，后者的 `app-update.yml` 不存在。判断依据是 `app.isPackaged`。
- **不签名也能更新**，首次安装会弹 SmartScreen。不要设置 `publisherName`，设了就会要求安装包必须带签名，没签名的更新被拒。
- **NSIS 安装器**装到用户目录，不需要管理员权限。
- **差分更新**：NSIS 目标会额外生成 `.blockmap`。electron-updater 拿新版本的 `.blockmap` 和本机缓存里已装版本的 `current.blockmap` 对比，只下载变了的块，没变的块从缓存里的旧安装包 `installer.exe` 拷；拼出来校验不过就整包下载（见下面"安装"）。

## 更新源

按优先级：

1. 环境变量 `STUDIO_UPDATE_URL`（只在打包版生效，本地测试用）：http(s) 地址，或本机目录（绝对路径 / `file://`），里面放 `latest.yml`、安装包和 `.blockmap`。
2. 打包时写入的 `resources/app-update.yml`（`electron-builder.yml` 的 `publish` 生成）：**本仓库的 GitHub Releases**（`provider: github`，只看正式版 Release；仓库所有者 2026-10-25 定）。electron-updater 找到最新的 Release，读里面的 `latest.yml`，再下载同一个 Release 里的安装包。
3. 都没有，或 `STUDIO_UPDATE_URL` 指的本机目录不存在：`disabled`，设置页显示"这个版本没有配置更新源"。

- **仓库必须公开**：私有仓库的 Releases 要 token 才能读，token 不能写进应用。
- `STUDIO_UPDATE_URL` 写成 `userData/app-update.yml`（`provider: generic` + 地址 + `updaterCacheDirName`）交给 electron-updater；本机目录由 `src/main/update/local-feed.ts` 在 `127.0.0.1` 的随机端口上只读提供（只给目录第一层的文件），用本机目录时关掉差分下载（这个小服务不支持 Range）。
- 0.4.16 及以前的版本不会自动更新到用 GitHub 源的版本，要手动装一次。

## 网络代理

设置 -> 通用 -> 网络 -> 代理（issue #30）：`StudioSettings.proxy`，http / https / socks5 地址（`shared/proxy.ts` 校验和规范写法），空着跟随系统代理。`src/main/network/proxy.ts` 在 `loadSettings` 之后把它设到两个 session 上，之后跟着设置变（换代理时关掉旧连接）：

- `defaultSession`：下载 omp（`omp-manager`）、读自定义模型列表。
- electron-updater 自己的 partition（`autoUpdater.netSession`，`electron-updater`）：检查和下载更新。`startUpdates` 等代理设好再开始第一次检查。

只管 studio 自己联网（仓库所有者定，2026-12-05）：内置浏览器面板（自己的 partition）不走它；omp 子进程不注入 `PI_PROXY`，AI 对话照旧由 omp 读用户自己设的 `PI_PROXY` / `HTTPS_PROXY`（omp 跑在 Bun 上，Bun 的 fetch 不认 `socks5://`）。Chromium 的 socks5 不支持认证，所以地址不收账号密码。

启动参数 `--proxy-server=<地址>` 同样作用于这两个 session，设置里填了代理时以设置为准（Electron 44.10 实测 `resolveProxy`，2026-12-05）。

## 发一个新版本（装好的应用会自己更新）

1. 在 `CHANGELOG.md` 的"未发布"和 `CHANGELOG.en.md` 的"Unreleased"里记好改动，`npm run release -- <新版本>`（先 `--dry-run`）：改版本号、CHANGELOG、提交、打 tag、`npm run dist`（electron-builder 同时生成 `release\latest.yml`、安装包和 `.blockmap`）。
2. 推送 `main` 和 tag，再按脚本最后打印的命令运行 `node scripts/publish-release.ts …`。这个 Release 没有就新建（说明见 `scripts/changelog.ts` 的 `releaseBody`）。推 tag 也会触发 mac 和 Linux 构建（`.github/workflows/mac.yml`、`linux.yml`），它们把产物传到同一个 Release，谁先到谁建。上传完运行 `node scripts/close-fixed-issues.ts <新版本>`：提交标题里带 `(#N)` 的 issue 回复一句修好的版本并关掉（只在本机跑，CI 的 token 不能写 issue）。
3. 装着旧版本的应用启动后不久检查，之后定时检查（`UpdateService.start`），也可以在 设置 → 关于 点"检查更新"；有新版本就在后台下载。
4. **版本号必须比装着的高**：同一个版本重新打包，已装的应用不会当成更新。
5. `publish-release.ts` 最后才传 `latest.yml`，免得应用读到它时安装包还没传完。mac 构建先建好 Release、Windows 的文件还没传上去的那几分钟里，检查更新会因为找不到 `latest.yml` 报错，下一次检查就好了。

## 状态机

`UpdateState`（`src/shared/ipc.ts`）：

```
disabled ──(没启用)──┐
idle → checking → up-to-date
                └→ downloading(percent) → downloaded → 安装
                                 ↑
                              error（下一次检查重新开始）
```

- 手动检查走 `checkForUpdate`；检查中、下载中、已下载时不会重复发请求。
- **已下载之后照常定时检查，但不丢掉"重启并安装"**：`downloaded` 时不显示检查中；没有更新的版本、检查失败都保持 `downloaded`（失败只记日志）；`update-available` 的版本和已下载的相同就忽略，比它新就切到 `downloading` 下载新的。electron-updater 6.8.9 下载新版本前会清掉缓存里待装的旧版本（`DownloadedUpdateHelper.validateDownloadedPath` → `cleanCacheDirForPendingUpdate`，读源码），新版本下载失败时就没有可装的了，状态是 `error`，下一次检查重来。
- `checkForUpdates` 不带任何事件就结束（更新器判定不活跃）时回到 `idle`，不会卡在 `checking` 把后续检查挡住。
- 所有状态变化通过 `updateState` 事件推给界面；设置 → 关于读 `getUpdateState` 拿初始值。

## 安装

下载完成（`downloaded`）后有两条路：

- **退出时自动安装**：electron-updater 默认 `autoInstallOnAppQuit`，应用正常退出（托盘 / 菜单退出，都经 `window/shutdown.ts`）后静默运行安装器（`--updated /S`），不自动重启。窗口 × 只隐藏，不算退出。
- **重启并安装**：侧栏的新版本标签、设置 → 关于、关于对话框三个入口共用 `features/settings/use-install-update.tsx`：有任务在 `running` / `needs_you` 时先弹确认框，否则直接 `installUpdate`：
  0. 先 `checkForUpdates` 一次，有更新的版本就等它下完（`UpdateCheckResult.downloadPromise`）再装，免得装上已下载的中间版本、启动后又要再更新一次。检查失败（离线）就装已下载的；新版本没下载成功则安装失败、不退出。
  1. `prepareInstall()` 调 `finishShutdown()`：跑一遍退出 hook，关掉所有 omp 子进程（`window/shutdown.ts`）。
  2. 再调 `autoUpdater.quitAndInstall(true, true)`：静默安装（`/S`）并在装完后重启（`--force-run`）。安装器是向导式的（`nsis.oneClick: false`），不静默会弹出向导页等用户点；静默时向导安装器只有带 `--force-run` 才会重启应用（`app-builder-lib/templates/nsis/installSection.nsh`）。

顺序不能反：`quitAndInstall` 自己会触发 `before-quit`，而 Job Object 是 `KILL_ON_JOB_CLOSE`，omp 还没关干净就安装的话，安装过程和子进程会被一起收掉。

`finishShutdown` 只跑一次，完成后 `before-quit` 不再拦截，所以 `quitAndInstall` 触发的退出不会被自己的退出流程挡住。

**改 NSIS 安装方式（`oneClick`、页面）之后**，用装好的旧版本真点一次"重启并安装"，看过程中有没有安装器窗口、版本变没变、应用有没有自己重开；只装一次新安装包不算验证：向导式安装器配 `quitAndInstall(false, true)` 会弹出全部向导页等人点、版本停在旧的，一键安装时同样的参数只闪一个进度窗，看不出问题（2026-10-25）。欢迎页加了 `skipPageIfUpdated`（`resources/installer.nsh`），升级时跳过。

**差分下载要的本地文件**：缓存目录 `%LOCALAPPDATA%\omp-studio-updater`（`app-update.yml` 的 `updaterCacheDirName`）里的 `installer.exe`（NSIS 安装器每次安装时把自己拷进来）和 `current.blockmap`（electron-updater 下载完成时写入新版本的 blockmap）。两者对不上（比如下载了但没装）时差分结果校验不过，自动退回整包下载。

## 界面

- 侧栏底部 `设置` 右边的新版本标签（只在 `downloaded` 时出现，spec §4.5）。
- 设置 → 关于（`src/renderer/src/features/settings/AboutSection.tsx`）：当前版本、更新状态、下载进度、检查 / 重启并安装按钮。
- 不弹窗、不弹 toast，避免打扰写作。

## 本地验证（不发布任何东西）

**别和本机装着的正式版混在一起**：`npm run dist` 时用 `-c.appId=dev.omp-studio.updtest -c.productName=omp-studio-updtest -c.extraMetadata.name=omp-studio-updtest -c.extraMetadata.version=<版本> -c.directories.output=<目录>` 打测试版本，装到单独的 `Programs\omp-studio-updtest`（只改 `productName` 不改 `name` 的话还是装进 `Programs\omp-studio`，会覆盖正式版）。另外 `STUDIO_UPDATE_URL` 写死的缓存目录是 `omp-studio-updater`，和正式版共用：测试前把它挪开、测完挪回，否则测试版本会覆盖正式版的 `current.blockmap`，下次正式更新差分失败、退回整包。

1. 按上面的参数打两个版本（如 0.4.90、0.4.91），静默安装旧的：`Start-Process <安装包> -ArgumentList /S -Wait`。
2. `node scripts/make-feed.ts <测试目录>` 或手动把新版本的 `latest.yml`、安装包、`.blockmap` 和旧版本的 `.blockmap` 放进测试目录。本机目录不支持 Range，要测差分得用支持 Range 的 http 服务。
3. 启动装好的旧版本，指过去：`$env:STUDIO_UPDATE_URL = "<测试目录或 http 地址>"`。
4. 设置 → 关于 → 检查更新。观察：`正在检查…` → `正在下载`（百分比）→ 侧栏出现新版本标签。
5. 点标签"重启并安装"（应用重启），或者直接退出（静默安装，不重启）；之后安装目录里 exe 的版本是新版本。
6. 卸载测试版本（`Programs\omp-studio-updtest\Uninstall omp-studio-updtest.exe /S`），删掉 `%LOCALAPPDATA%\omp-studio-updtest-updater`、测试目录，把正式版的缓存目录挪回来。

实测（2026-10-25，Windows 11 26300，测试版本 0.4.90 → 0.4.91，本机支持 Range 的 http 服务）：后台下载完成，侧栏出现新版本标签；正常退出后 electron-updater 打出 `Auto install update on quit`、以 `--updated,/S` 运行安装器，约 10 秒后安装目录里的 exe 版本是 0.4.91。缓存里放好 0.4.90 的 `installer.exe` + `current.blockmap` 时差分生效：约 105 MB 只下 1 MB（一次 206 请求 8 段）。缓存里的旧安装包和 blockmap 对不上时，先下差分、校验失败，再整包下载。GitHub provider 不发多段 Range（`isUseMultipleRangeRequest: false`），改成一段一个请求，下载量相同（读源码，没有对 GitHub 实测）。"重启并安装"一路（应用关闭、安装、自动重启、版本变新）实测过（2026-10-18，Windows 10）。

## 发版排障（Windows）

步骤见 skill `release`（`.agents/skills/release/SKILL.md`）。

- **`release\` 里的文件被占着（EBUSY）**：从 `release\` 下启动的 omp-studio 先结束（按路径筛，不按名字，装好的版本不碰）。eval 内核里用 `pefile` 读 exe 后要立刻 `pe.close()`（或在一次性子进程里读）：内核常驻，`pefile.PE` 会一直映射着文件，下次发版 electron-builder 删不掉这个 exe（v0.3.20，用 Restart Manager 查到占用的是 eval 的 Python 进程）。
- **makensis 报 `Can't open output file`**（`release\omp-studio-<版本>-setup.exe`），又查不到占用它的进程：commit 和 tag 已经打好，不要重跑 `npm run release`；直接重跑 `npm run dist`，再删 `release\` 里旧版本的安装包和 `.blockmap`。electron-builder 先编一个小的 `setup.exe` 运行一次生成卸载器，再写真正的安装包到同一路径，第二遍写入时文件可能被短暂占着（推测是运行完的桩程序或杀毒扫描；v0.4.47，几秒后重跑 dist 一次通过）。
- **改了应用图标后资源管理器里还是旧图标**：同一路径的 exe 是图标缓存，不是打包错了。先读 exe 里的 RT_GROUP_ICON 确认每个尺寸，别重复改图标；缓存要重启资源管理器才清，`ie4uinit -ClearIconCache`、`SHChangeNotify` 都不管用（v0.3.18）。

## 待定

- 代码签名、stable/beta 渠道。

## macOS：不自动更新（没有在 mac 上实测）

mac 版只出 ad-hoc 签名的包（仓库所有者定，2026-10-25）。Squirrel.Mac 要求更新包的签名和已装版本的 designated requirement 匹配；ad-hoc 签名的 DR 是 cdhash，每次构建都变，所以自动更新装不上（据 electron-updater 文档）。

- `update/instance.ts` 在 mac 上不解析更新源、不给 `autoUpdater` 任何地址，`UpdateService` 以 `disabled` 状态启动，`disabledReason` 是 `manual-only`，不会联网检查。
- 设置 → 关于显示 `settings.about.disabled.manualOnly`；关于对话框因为 `phase === "disabled"` 不显示更新行。
- 要改成自动更新需要 Developer ID 证书和公证、`latest-mac.yml` + zip 的更新源；改签名策略前要先问仓库所有者。

## Linux：AppImage 自动更新（没有实测）

- 只有 AppImage 一种包（仓库所有者定，2026-10-26）。electron-updater 的 `AppImageUpdater` 读同一个 GitHub Release 里的 `latest-linux.yml`（`linux.yml` 在推 tag 时和 AppImage 一起传上去），下载新的 AppImage 后替换掉正在运行的那个文件（`APPIMAGE` 环境变量指的路径）。
- 差分：AppImage 的 blockmap 嵌在文件末尾，没有单独的 `.blockmap` 文件要传。
- 不是从 AppImage 运行（`APPIMAGE` 没设，例如直接跑 `linux-unpacked/omp-studio`）时，electron-updater 判定更新器不活跃，状态回到 `idle`（见上面"状态机"）。
- `update/instance.ts` 在 Linux 上和 Windows 走同一条路，没有 Linux 分支。
- 实测（2026-10-26，ubuntu-24.04 CI 上的 AppImage）：启动后去最新的 Release 找 `latest-linux.yml`，那个 Release 没有 Linux 包时得到 404，日志 `update: error`。
- 没有实测：下载、替换文件、"重启并安装"后重新拉起的整条路径。
