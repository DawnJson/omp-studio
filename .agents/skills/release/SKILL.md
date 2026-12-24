---
name: release
description: 发一个新版本：结束占着 release\ 的进程、跑发版脚本、推送 main 和 tag、上传 GitHub Release、确认 mac / Linux 构建。只在仓库所有者明确说"发版"时用；平时改完只提交推送，不发版。
---

# 发版

**只在仓库所有者说"发版"时才做**（2026-10-21 起）。只改了测试、文档、开发脚本（安装包内容不变）时不发版。先把这一轮的改动提交干净：发版脚本要求工作区没有未提交的改动。

## 1. 定版本号

默认升第三位（0.3.16 → 0.3.17）：修 bug、小改动，以及小功能（加一个菜单项、一个开关、一处排序这类）。只有大功能（新的一整块界面或子系统）、界面结构改了、或者用户要重新适应的变化才升第二位；拿不准就升第三位（2026-11-10 仓库所有者定：之前"加功能就升第二位"，两天里从 0.5 升到了 0.7，置顶这种小功能发成了 0.7.0）。

## 2. 结束占着 `release\` 的进程

从仓库 `release\` 下启动的 omp-studio（多半是 `release\win-unpacked\` 里打出来测的）会占着文件，直接结束，不用先问。**装好的版本（`%LOCALAPPDATA%\Programs\omp-studio`）不碰**：那是仓库所有者在用的，里面可能有任务在跑，它也不占 `release\`。

在仓库根目录，按路径筛，不按名字：

```bash
powershell -NoProfile -Command '$r = (Resolve-Path release).Path; Get-Process omp-studio -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$r\*" } | Stop-Process -Force'
```

再用同样的筛选（去掉 `Stop-Process`，改成 `Measure-Object`）确认数量是 0。

- eval 内核里读过 exe（`pefile`）的话先 `pe.close()`，否则内核一直映射着文件。

没结束干净的话，脚本已经提交并打了 tag 才在打包时 EBUSY，要手动补跑 `npm run dist` 和删旧安装包（v0.4.0、v0.4.19 都是这样）。

## 3. 跑发版脚本

`STUDIO_RELEASE_APPROVED=1` 只在所有者这次说了"发版"时带：不带会被 `.omp/extensions/agent-guard.ts` 拦下。

```bash
npm run release -- <版本> --dry-run
STUDIO_RELEASE_APPROVED=1 npm run release -- <版本>
```

脚本会：要求本地名单 `.githooks/no-mention.local.txt` 在（不在直接失败），查两个更新日志的「未发布」里有没有名单里的名字 → 跑 `scripts/check.ts`（lint、格式、类型检查、仓库扫描）和受改动影响的单测（`vitest --changed`，不跑 e2e）→ 把两个文件的「未发布」改成这个版本（任一边没有条目就停下） → 改版本号 → 提交 `chore(release): v<版本>` 并打 tag → `npm run dist`（`release\` 里的 `latest.yml`、安装包、`.blockmap`，`scripts/check-package.ts` 检查 `app.asar`）→ 删掉 `release\` 里旧版本的安装包。只在本地做，不推送。

- **打包时 makensis 报 `Can't open output file`**，又查不到占用的进程：commit 和 tag 已经打好，**不要重跑 `npm run release`**；直接重跑 `npm run dist`，再删 `release\` 里旧版本的安装包和 `.blockmap`。
- 其他打包排障见 `docs/architecture/auto-update.md`「发版排障」。

## 4. 推送和上传

`git push` 和发布脚本放进子 shell 里 `unset GITHUB_TOKEN` 再跑（`env -u GITHUB_TOKEN node ...` 在 Git Bash 里报 `exec: D:\Nodejs\node: not found`，v0.7.0）。

```bash
(unset GITHUB_TOKEN; STUDIO_RELEASE_APPROVED=1 git push origin main v<版本>)
(unset GITHUB_TOKEN; STUDIO_RELEASE_APPROVED=1 node scripts/publish-release.ts <版本> release/latest.yml release/omp-studio-<版本>-setup.exe release/omp-studio-<版本>-setup.exe.blockmap)
```

第二条是发版脚本最后打印的两条命令里的第一条，包进上面的子 shell。它把三个文件传到这个版本的 GitHub Release（没有就建，说明是 `CHANGELOG.en.md` 和 `CHANGELOG.md` 里这一版，英文在前、中文在后；仓库所有者 2026-10-25 批准），`latest.yml` 最后传。装着的旧版本从这个 Release 自动更新（`docs/architecture/auto-update.md`），三个文件缺一不可。

上传完后关掉这一版修好的 issue（打印的第二条命令）：

```bash
(unset GITHUB_TOKEN; node scripts/close-fixed-issues.ts <版本>)
```

它找上一个 tag 到这个 tag 之间 main 自己的提交（`--first-parent`，合进来的 PR 里贡献者的提交不算）标题里的 `(#N)`，还开着的 issue 回复一句"v<版本> 已修复。Fixed in v<版本>."再关掉；PR 和已关闭的跳过。回复只这一句（仓库所有者 2026-11-24 定：要精简）。

## 5. 确认 mac 和 Linux 构建

推 tag 会触发 `.github/workflows/mac.yml`（dmg / zip）和 `linux.yml`（AppImage、`latest-linux.yml`），它们传到同一个 Release。确认那次构建通过：

```bash
env -u GITHUB_TOKEN gh run list --limit 5
env -u GITHUB_TOKEN gh run watch <run id>
```

失败了先看日志找原因，修好后再提交。

## 6. 报告

写明版本号、提交号和 tag、Release 上的文件、三个 workflow 的结果，以及没做或没确认的步骤。
