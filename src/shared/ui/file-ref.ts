// 对话里提到的本地文件：链接 href 或行内代码里的路径，拆成路径 + 行号（docs/architecture/file-preview.md「文件链接直接预览」）。纯函数。

/** 要看的行（从 1 数，含两端）。 */
export interface LineRange {
  from: number;
  to: number;
}

export interface FileRef {
  path: string;
  lines: LineRange | null;
}

// `#L12`、`#L12-L20`、`#L12-20`；`:12`、`:12:5`（列不用）、`:12-20`。
const POSITION = /(?:#L(\d+)(?:-L?(\d+))?|:(\d+)(?::\d+|-(\d+))?)$/;

/** 路径末尾的位置后缀拆出来；没有后缀时 lines 为 null。行号倒着写（20-12）时按从小到大。 */
export function splitPosition(text: string): FileRef {
  const match = POSITION.exec(text);
  if (match === null || match.index === 0) return { path: text, lines: null };
  const from = Number(match[1] ?? match[3]);
  const to = Number(match[2] ?? match[4] ?? from);
  if (from < 1 || to < 1) return { path: text.slice(0, match.index), lines: null };
  return { path: text.slice(0, match.index), lines: { from: Math.min(from, to), to: Math.max(from, to) } };
}

/** 最后一段要有扩展名（1-10 个字母数字、至少一个字母）：目录、命令（`git push`）、包名（`@types/node`）、版本号都不算。 */
const HAS_EXTENSION = /[^\\/.][^\\/]*\.(?=[0-9]*[A-Za-z])[A-Za-z0-9]{1,10}$/;

/**
 * 行内代码整段是不是一个本地文件路径（可带位置后缀）：
 * - 绝对路径 `C:\…` / `C:/…` / `/…`，或 `~/`、`./`、`../` 开头，或相对路径里至少有一个 `/` `\`（`src/a.ts`）；
 * - 只有文件名（`package.json`）不算：太容易撞上 `node.js`、`example.com` 这类词；
 * - 带协议的（`https://`、`file://` 由链接处理）、带空白（Windows 盘符路径除外）、带 `*?"<>|` 的都不算。
 */
export function inlineCodeFileRef(code: string): FileRef | null {
  const text = code.trim();
  if (text === "" || text.length > 400 || /[*?"<>|]/.test(text)) return null;
  const drive = /^[A-Za-z]:[\\/]/.test(text);
  if (!drive && /\s/.test(text)) return null;
  if (!drive && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(text)) return null;
  const ref = splitPosition(text);
  const { path } = ref;
  const anchored = drive || /^(?:\/|~[\\/]|\.{1,2}[\\/])/.test(path);
  if (!anchored && !/[\\/]/.test(path)) return null;
  if (/^[\\/]{2}/.test(path) || !HAS_EXTENSION.test(path)) return null;
  return ref;
}
