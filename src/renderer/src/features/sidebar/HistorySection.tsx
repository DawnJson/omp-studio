// 侧栏的"任务"列表（spec §4.2–§4.5）：studio 任务和 omp 里还没挂在任务上的会话合在这一个列表里。
// 标题右边分段：
// - 项目：studio 项目和会话的 cwd 合并成文件夹，文件夹顺序由用户拖动决定，文件夹里任务和会话按最近活动混排；默认文件夹不在这里；
//   置顶的文件夹在最上面（下面一条分隔线），很久没动的收进底部默认收起的"更早"（sectionFolders）；
// - 对话：默认文件夹（不属于任何项目）里的任务和会话平铺一列，按最近活动从新到旧；
// 这两段记在外壳状态里（historyOrder）。
// - 归档（有归档的会话时才有这一段）：归档了的会话平铺一列，点开恢复成任务。
// 分叉出来的会话缩进在原会话下面，原会话那一行可以收起它下面的分叉（collapsedForks）。搜索时只列匹配的行，项目里有匹配的文件夹全部展开。
// 点会话行 = 恢复成任务。
import type { HistoryOrder, TaskId } from "../../../../shared/ipc.ts";
import type { MenuAnchor } from "../../ui/Menu.tsx";
import type { TFunction } from "../../../../shared/i18n/index.ts";
import {
  visibleItems,
  type FolderSections,
  type SidebarFolder,
  type SidebarItem,
} from "../../../../shared/ui/sidebar-model.ts";
import { useState } from "react";
import { Segmented } from "../../ui/controls.tsx";
import { FolderGroup, type DropEdge } from "./FolderGroup.tsx";
import { ChevronIcon } from "./icons.tsx";
import { ItemRow } from "./ItemRow.tsx";
import { initialPerFolder, moreNavId, olderNavId, showMoreStep, flatLimitKey, initialFlat } from "./list-view.ts";
import type { RowHandlers } from "./TaskRow.tsx";

export type HistoryMode = HistoryOrder | "archived";

/**
 * 区块标题行（"任务" + 分段）。放在滚动区外面（Sidebar.tsx），滚动时不动；毛玻璃下也一样（钉在滚动区里的标题行
 * 挡不住下面滚过的行，只能跟着滚走，见 sidebar.css）。`unread`：哪几段里有跑完没看过的任务，分段右上角画绿点。
 */
export function HistoryHead({
  mode,
  hasArchived,
  unread,
  t,
  onModeChange,
}: {
  mode: HistoryMode;
  /** 有归档的任务（不看搜索）：才显示"归档"这一段。 */
  hasArchived: boolean;
  unread: ReadonlySet<HistoryOrder>;
  t: TFunction;
  onModeChange(mode: HistoryMode): void;
}) {
  return (
    <div className="sb-history-head">
      <p className="sb-group-title">{t("sidebar.searchHistory")}</p>
      <Segmented
        size="sm"
        label={t("sidebar.historyOrder")}
        testId="sidebar-history-by"
        value={mode}
        options={[
          {
            value: "folder",
            label: t("sidebar.historyProjects"),
            dot: unread.has("folder") ? t("status.unread") : undefined,
          },
          {
            value: "chats",
            label: t("sidebar.historyChats"),
            dot: unread.has("chats") ? t("status.unread") : undefined,
          },
          ...(hasArchived ? [{ value: "archived" as const, label: t("sidebar.historyArchived") }] : []),
        ]}
        onChange={onModeChange}
      />
    </div>
  );
}

interface HistorySectionProps {
  mode: HistoryMode;
  /** "项目"分段的文件夹（不含默认文件夹），分成置顶 / 中间 / "更早"三段。 */
  sections: FolderSections;
  /** "更早"展开着（只在内存，默认收起）。 */
  olderOpen: boolean;
  onToggleOlder(open: boolean): void;
  /** 平铺的列表："对话"里的任务和会话，或归档的会话。 */
  flat: readonly SidebarItem[];
  searching: boolean;
  isOpen(folder: SidebarFolder): boolean;
  /** 已展开的行数上限，键是文件夹 key 或 flatLimitKey。 */
  limits: Readonly<Record<string, number>>;
  /** 收起了分叉的行（key）；搜索时是空集合。 */
  collapsedForks: ReadonlySet<string>;
  selectedTaskId: TaskId | null;
  tabStopId: string;
  renamingId: TaskId | null;
  rows: RowHandlers;
  onToggle(folder: SidebarFolder, open: boolean): void;
  onShowMore(key: string): void;
  onNewTask(folder: SidebarFolder): void;
  onOpenFolderMenu(folder: SidebarFolder, anchor: MenuAnchor): void;
  /** 把文件夹移到它那一段（section）里的第 to 个（不含它自己，0 起），见 sidebar-model 的 moveFolder。 */
  onMoveFolder(folder: SidebarFolder, section: readonly SidebarFolder[], to: number): void;
}

export function HistorySection(props: HistorySectionProps) {
  const { rows, searching, mode } = props;
  const { t } = rows;
  // 正在拖的文件夹和插入线的位置（在哪个文件夹的上边 / 下边）。
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ key: string; edge: DropEdge } | null>(null);
  const { pinned, recent, older } = props.sections;
  const olderShown = props.olderOpen && older.length > 0;
  /** 文件夹在哪一段：只能在同一段里拖。 */
  const sectionOf = (key: string | null): readonly SidebarFolder[] | undefined =>
    [pinned, recent, older].find((section) => section.some((folder) => folder.key === key));
  /** 放下的位置换算成 moveFolder 的 to。 */
  const dropIndex = (section: readonly SidebarFolder[], moving: string, target: string, edge: DropEdge): number => {
    const rest = section.map((folder) => folder.key).filter((key) => key !== moving);
    const at = rest.indexOf(target);
    return at === -1 ? 0 : at + (edge === "after" ? 1 : 0);
  };
  const endDrag = () => {
    setDragging(null);
    setDrop(null);
  };
  const flatLimit = searching ? Infinity : (props.limits[flatLimitKey] ?? initialFlat);
  const flat = visibleItems(props.flat, flatLimit, props.selectedTaskId, props.collapsedForks);
  const flatMoreId = moreNavId(flatLimitKey);

  return (
    <section className="sb-group sb-history" aria-label={t("sidebar.searchHistory")} data-testid="sidebar-history">
      {mode !== "folder" ? (
        <>
          {flat.shown.map((item) => (
            <ItemRow
              key={item.key}
              item={item}
              forks={flat.forks.get(item.key)}
              collapsed={props.collapsedForks.has(item.key)}
              selectedTaskId={props.selectedTaskId}
              tabStopId={props.tabStopId}
              renamingId={props.renamingId}
              rows={rows}
            />
          ))}
          {flat.remaining > 0 && (
            <button
              type="button"
              className="sb-show-more sb-show-more-flat"
              data-nav={flatMoreId}
              data-testid="sidebar-history-more"
              tabIndex={props.tabStopId === flatMoreId ? 0 : -1}
              onFocus={() => rows.onFocusItem(flatMoreId)}
              onClick={() => props.onShowMore(flatLimitKey)}
            >
              {t("sidebar.showMore", { n: Math.min(flat.remaining, showMoreStep) })}
            </button>
          )}
        </>
      ) : (
        <>
          {pinned.map((folder) => renderFolder(folder, pinned, true))}
          {pinned.length > 0 && recent.length + older.length > 0 && <hr className="sb-folder-sep" />}
          {recent.map((folder) => renderFolder(folder, recent, false))}
          {older.length > 0 && (
            <div className="sb-group-head sb-older-head">
              <button
                type="button"
                className="sb-group-toggle"
                data-nav={olderNavId}
                data-collapsed={!olderShown}
                data-testid="sidebar-older"
                tabIndex={props.tabStopId === olderNavId ? 0 : -1}
                aria-expanded={olderShown}
                onFocus={() => rows.onFocusItem(olderNavId)}
                onClick={() => props.onToggleOlder(!olderShown)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft" && olderShown) {
                    event.preventDefault();
                    props.onToggleOlder(false);
                  } else if (event.key === "ArrowRight" && !olderShown) {
                    event.preventDefault();
                    props.onToggleOlder(true);
                  }
                }}
              >
                <span className="sb-group-name">{t("sidebar.olderFolders")}</span>
                <span className="sb-chevron">
                  <ChevronIcon />
                </span>
                <span className="sb-group-count" data-shown>
                  {older.length}
                </span>
              </button>
            </div>
          )}
          {olderShown && older.map((folder) => renderFolder(folder, older, false))}
        </>
      )}
    </section>
  );

  function renderFolder(folder: SidebarFolder, section: readonly SidebarFolder[], isPinned: boolean) {
    return (
      <FolderGroup
        key={folder.key}
        folder={folder}
        open={props.isOpen(folder)}
        pinned={isPinned}
        limit={searching ? Infinity : (props.limits[folder.key] ?? initialPerFolder)}
        collapsedForks={props.collapsedForks}
        selectedTaskId={props.selectedTaskId}
        tabStopId={props.tabStopId}
        renamingId={props.renamingId}
        rows={rows}
        onToggle={props.onToggle}
        onShowMore={(target) => props.onShowMore(target.key)}
        onNewTask={props.onNewTask}
        onOpenFolderMenu={props.onOpenFolderMenu}
        dragging={dragging === folder.key}
        dropEdge={dragging !== null && drop?.key === folder.key ? drop.edge : undefined}
        onDragStart={() => setDragging(folder.key)}
        onDragOver={(edge) => {
          if (dragging === null || sectionOf(dragging) !== section) return false;
          if (drop?.key !== folder.key || drop.edge !== edge) setDrop({ key: folder.key, edge });
          return true;
        }}
        onDrop={() => {
          const moving = section.find((candidate) => candidate.key === dragging);
          if (moving !== undefined && drop !== null)
            props.onMoveFolder(moving, section, dropIndex(section, moving.key, drop.key, drop.edge));
          endDrag();
        }}
        onDragEnd={endDrag}
        onMoveBy={(delta) => {
          const at = section.indexOf(folder);
          if (at !== -1) props.onMoveFolder(folder, section, at + delta);
        }}
      />
    );
  }
}
