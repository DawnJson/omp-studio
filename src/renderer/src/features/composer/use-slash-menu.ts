// 斜杠菜单的状态和按键（Composer 和 DraftComposer 共用）：↑↓ 选，Tab 补全，Enter 只在候选是前缀匹配且还没输完整命令名时补全，Esc 收起。
// 只是"包含"匹配（/tree 命中别名 worktree 的 /wt）时 Enter 照常发送，交给斜杠命令守卫，不能悄悄换成别的命令。
// text / caret 是输入框里显示的文本和光标（和 `@` 文件菜单同一套坐标）；哪些词算命令词见 slash-match.ts。
import { useState, type KeyboardEvent, type RefObject } from "react";
import type { AvailableSlashCommand } from "../../../../shared/omp-wire/rpc-wire.generated.ts";
import { primaryMod } from "../../app/platform-keys.ts";
import { applySlashCompletion, isPrefixMatch, matchSlashToken, slashToken, type SlashToken } from "./slash-match.ts";
import { useSlashUsage } from "./slash-usage.ts";

export interface SlashMenu {
  open: boolean;
  /** 光标处的命令词（菜单关着也可能有）。 */
  token: SlashToken | null;
  matches: AvailableSlashCommand[];
  active: number;
  setActive(index: number): void;
  pick(command: AvailableSlashCommand): void;
  /** 菜单开着时处理按键；返回 true = 已处理。 */
  onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean;
  /** 文字变了：高亮回到第一项。 */
  reset(): void;
}

/** enabled 为 false 时（比如刚用 ↑ 翻出一条历史）菜单不开；setText 写回文本并把光标放到 caret。 */
export function useSlashMenu(
  commands: readonly AvailableSlashCommand[],
  text: string,
  caret: number,
  enabled: boolean,
  setText: (text: string, caret: number) => void,
  field: RefObject<HTMLTextAreaElement | null>,
): SlashMenu {
  const [index, setIndex] = useState(0);
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const token = enabled && commands.length > 0 ? slashToken(text, Math.min(caret, text.length)) : null;
  const typed = token === null ? null : text.slice(token.start, token.end);
  const tokenKey = token === null ? null : `${token.start}:${typed}`;
  const live = token !== null && closedFor !== tokenKey;
  const usage = useSlashUsage();
  const matches = live ? matchSlashToken(commands, token, usage) : [];
  // 正文里的 `/词` 可能只是路径（`/usr/bin`）：没有匹配的 skill 时不开菜单。
  const open = live && (!token.inline || matches.length > 0);
  const active = Math.min(index, Math.max(matches.length - 1, 0));

  const pick = (command: AvailableSlashCommand) => {
    if (token === null) return;
    const done = applySlashCompletion(text, token, command.name);
    setText(done.text, done.caret);
    setIndex(0);
    field.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || token === null || event.nativeEvent.isComposing || event.keyCode === 229) return false;
    const picked = matches[active];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const count = Math.max(matches.length, 1);
      setIndex((active + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setClosedFor(tokenKey);
      return true;
    }
    const prefixHit = picked !== undefined && isPrefixMatch(picked, token);
    if (
      picked &&
      (event.key === "Tab" ||
        (event.key === "Enter" && !event.shiftKey && !primaryMod(event) && prefixHit && typed !== `/${picked.name}`))
    ) {
      event.preventDefault();
      pick(picked);
      return true;
    }
    return false;
  };

  return { open, token, matches, active, setActive: setIndex, pick, onKeyDown, reset: () => setIndex(0) };
}
