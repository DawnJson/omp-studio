// 草稿页（还没有任务）的斜杠命令：菜单列表是服务进程的命令加上草稿页能用的 studio 命令（宿主 "draft"）；菜单本身见 use-slash-menu.ts。
import { useMemo } from "react";
import type { TFunction } from "../../../../shared/i18n/index.ts";
import type { AvailableSlashCommand } from "../../../../shared/omp-wire/rpc-wire.generated.ts";
import { useDraftSlashCommands } from "../palette/slash-commands.ts";
import { findStudioSlash, handledCommands, withStudioSlash } from "./studio-slash.ts";
import { studioSlashCommands } from "./studio-slash-table.ts";

/** 草稿开头是草稿页能处理的 studio 命令时，返回要执行的动作；否则 null（照常当第一条消息发出）。 */
export function draftSlashRunner(text: string, t: TFunction): (() => Promise<void> | void) | null {
  const hit = findStudioSlash(text, handledCommands(studioSlashCommands, "draft"));
  if (hit === null) return null;
  const { command, args } = hit;
  return () => command.draft?.(args, t);
}

/** 草稿页斜杠菜单的命令表；服务进程的列表还没载入时为空。 */
export function useDraftSlashCommandList(t: TFunction): readonly AvailableSlashCommand[] {
  const omp = useDraftSlashCommands();
  return useMemo(() => (omp.length === 0 ? omp : withStudioSlash(omp, studioSlashCommands, t, "draft")), [omp, t]);
}
