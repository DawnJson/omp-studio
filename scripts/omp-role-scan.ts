// studio 认 omp 节点靠 role（`omp.jobs.tabs`、`omp.btw.aside`…），它们是 omp 自己的命名，不在 TSP 规范里：omp 改名时类型检查、
// 录制回放都照样通过，界面却悄悄失灵（19.8 一次改掉了作业弹窗和 /btw 便签两套，药丸数不到作业、旁路提问读不到答案，都没人发现）。
// 这里拿 omp 源码里出现过的 role（omp-roles.generated.json）逐个对照 src/ 里写的。check.ts（离线，每次提交）和 omp-roles.ts（对最新版 omp）共用。
import { dictionaries } from "../src/shared/i18n/index.ts";

export interface OmpRoles {
  version: string;
  /** omp 源码里写全的 role。 */
  roles: string[];
  /** 拼出来的 role 的开头（`omp.tool.${name}`）。 */
  prefixes: string[];
}

export interface RoleUse {
  file: string;
  line: number;
  role: string;
}

/** 当前 omp 已经没有、为了旧版（最低支持版本见 src/shared/omp-version.ts）还留着的 role → 哪一版起换成了什么。 */
export const LEGACY_ROLES: Record<string, string> = {
  "omp.btw.note": "19.0–19.8.9 的 /btw 便签，之后是 omp.btw.aside",
  "omp.btw.note.active": "同 omp.btw.note",
  "omp.btw.note.folded": "同 omp.btw.note",
  "omp.btw.note.question": "同 omp.btw.note",
  "omp.btw.note.status": "同 omp.btw.note",
  "omp.btw.note.turn": "同 omp.btw.note",
  "omp.context.cat": "18.12 的 /context 分类行，18.13 起是 /categories 列表",
  "omp.context.cats": "同 omp.context.cat",
  "omp.jobs.master": "19.7 及以前作业弹窗左边的列表，之后是页签 omp.jobs.tabs",
  "omp.jobs.split": "同 omp.jobs.master",
  "omp.jobs.id": "同 omp.jobs.master",
  "omp.jobs.state": "同 omp.jobs.master",
  "omp.jobs.status": "同 omp.jobs.master",
  "omp.jobs.summary": "同 omp.jobs.master",
};

const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;
const SCANNED = /^src\/(main|renderer|shared)\/.*\.(ts|tsx|css)$/;
const SKIPPED = /\.generated\.ts$|^src\/main\/client-accounts\/extension\/|^src\/shared\/i18n\//;

/** src/ 里写成字符串的 role；`omp.` 命名空间的界面文案 key 和 role 长得一样，按字典排除。 */
export function roleUses(files: readonly { path: string; lines: readonly string[] }[]): RoleUse[] {
  const messages = dictionaries["zh-CN"] as unknown as Record<string, Record<string, unknown>>;
  const isMessage = (text: string) => Object.hasOwn(messages["omp"] ?? {}, text.slice("omp.".length));
  return files
    .filter((file) => SCANNED.test(file.path) && !SKIPPED.test(file.path))
    .flatMap((file) =>
      file.lines.flatMap((text, index) =>
        COMMENT_LINE.test(text)
          ? []
          : [...text.matchAll(/["'`](omp\.[A-Za-z][\w.-]*)["'`]/g)]
              .map((match) => match[1] as string)
              .filter((role) => !isMessage(role))
              .map((role) => ({ file: file.path, line: index + 1, role })),
      ),
    );
}

/** omp 里认不出的用处。以 `.` 结尾、或只是别的 role 的开头（`startsWith` / `^=` 用的）的，有任何一个 role 以它开头就算在。 */
export function unknownRoles(uses: readonly RoleUse[], upstream: OmpRoles): RoleUse[] {
  const known = new Set(upstream.roles);
  return uses.filter(({ role }) => {
    if (known.has(role) || Object.hasOwn(LEGACY_ROLES, role)) return false;
    if (upstream.prefixes.some((prefix) => role.startsWith(prefix) || prefix.startsWith(role))) return false;
    const stem = role.endsWith(".") ? role : `${role}.`;
    return !upstream.roles.some((name) => name.startsWith(stem));
  });
}
