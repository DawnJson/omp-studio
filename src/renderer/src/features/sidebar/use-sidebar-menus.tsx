// 任务行、历史会话行和项目头的菜单内容与动作（spec §4.2、§4.3）。返回要渲染的菜单元素和打开函数。
// 任务菜单和顶栏 ⋯ 是同一份（task-menu.tsx）。
import { useCallback, useState, type ReactNode } from "react";
import type { TFunction } from "../../../../shared/i18n/index.ts";
import type { SessionSummary, TaskId, TaskState } from "../../../../shared/ipc.ts";
import { sessionTitle, togglePinnedFolder, type SidebarFolder } from "../../../../shared/ui/sidebar-model.ts";
import { setPinnedFolders, useShellValue } from "../../app/shell-store.ts";
import { Branch, Close, Folder, Pin, Trash } from "../../icons.tsx";
import { Menu, type MenuAnchor, type MenuEntry } from "../../ui/Menu.tsx";
import { cleanupOrphans } from "../git/git-actions.ts";
import { refreshProjects } from "./projects-store.ts";
import { attempt, buildTaskMenu } from "./task-menu.tsx";
import { confirmDelete } from "./delete-session.tsx";
import { ArchiveIcon } from "./icons.tsx";
import { isTaskPinned, refreshHistorySessions } from "./use-history-sessions.ts";

interface OpenMenu {
  anchor: MenuAnchor;
  items: MenuEntry[];
  label: string;
}

interface MenusOptions {
  t: TFunction;
  selectedTaskId: TaskId | null;
  onRename(task: TaskState): void;
}

export function useSidebarMenus({ t, selectedTaskId, onRename }: MenusOptions): {
  menu: ReactNode;
  openTaskMenu(task: TaskState, anchor: MenuAnchor): void;
  openSessionMenu(session: SessionSummary, anchor: MenuAnchor): void;
  openFolderMenu(folder: SidebarFolder, anchor: MenuAnchor): void;
} {
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const pinnedFolders = useShellValue("pinnedFolders");
  const close = useCallback(() => setOpen(null), []);

  const openTaskMenu = (task: TaskState, anchor: MenuAnchor) =>
    setOpen({
      anchor,
      label: t("task.more"),
      items: buildTaskMenu({
        t,
        task,
        pinned: isTaskPinned(task.id),
        selectedTaskId,
        onRename: () => onRename(task),
      }),
    });

  // 历史会话（终端里开的、归档过的任务的）：没归档的可以归档；都可以删除（删除确认框，经 omp 的 `/delete`）。
  // 归档了的从"已归档"点开就恢复，菜单里只有删除。
  const openSessionMenu = (session: SessionSummary, anchor: MenuAnchor) => {
    const remove: MenuEntry = {
      id: "delete",
      label: t("task.delete"),
      icon: <Trash />,
      tone: "danger",
      testId: "session-menu-delete",
      onSelect: () => confirmDelete({ kind: "session", sessionId: session.id, title: sessionTitle(session) ?? "" }),
    };
    setOpen({
      anchor,
      label: t("task.more"),
      items: session.archived
        ? [remove]
        : [
            {
              id: "archive",
              label: t("task.archive"),
              icon: <ArchiveIcon />,
              onSelect: () =>
                void attempt(t, async () => {
                  await window.studio.archiveSession(session.id);
                  await refreshProjects();
                  refreshHistorySessions();
                }),
            },
            { kind: "separator", id: "sep-delete" },
            remove,
          ],
    });
  };

  // 文件夹头：置顶（所有文件夹都有，2026-12-18）；studio 项目再加打开位置、清理工作树、从列表移除。
  const openFolderMenu = (folder: SidebarFolder, anchor: MenuAnchor) => {
    const { project } = folder;
    const pinned = pinnedFolders.includes(folder.key);
    const pin: MenuEntry = {
      id: "pin",
      label: t(pinned ? "sidebar.unpinFolder" : "sidebar.pinFolder"),
      icon: <Pin />,
      testId: "sidebar-folder-pin",
      onSelect: () => setPinnedFolders(togglePinnedFolder(pinnedFolders, folder.key)),
    };
    setOpen({
      anchor,
      label: t("sidebar.projectMenu"),
      items:
        project === null
          ? [pin]
          : [
              pin,
              { kind: "separator", id: "sep-pin" },
              {
                id: "reveal",
                label: t("project.reveal"),
                icon: <Folder />,
                onSelect: () => void attempt(t, () => window.studio.revealProject(project.id)),
              },
              {
                id: "cleanupWorktrees",
                label: t("git.menu.cleanup"),
                icon: <Branch />,
                onSelect: () => void cleanupOrphans(t, project.id),
              },
              { kind: "separator", id: "sep-remove" },
              {
                // 只藏起来：任务不归档、在跑的照跑；再打开这个文件夹就回来（issue #9）。置顶留着，再打开还在置顶段。
                id: "remove",
                label: t("project.remove"),
                // × 而不是垃圾桶：只是从列表里拿掉，什么都不删。
                icon: <Close />,
                onSelect: () =>
                  void attempt(t, async () => {
                    await window.studio.removeProject(project.id);
                    await refreshProjects();
                  }),
              },
            ],
    });
  };

  const menu =
    open === null ? null : <Menu anchor={open.anchor} items={open.items} label={open.label} onClose={close} />;
  return { menu, openTaskMenu, openSessionMenu, openFolderMenu };
}
