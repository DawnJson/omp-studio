// omp 对斜杠命令（和别的操作）的文字回话：studio 等命令结果、读会话开关状态、拿 omp 的拒绝原文，都只经这里读。
// omp 的 `showStatus` 在不同版本里落成不同的节点，**不要在别处直接认 `omp.toast*` 或某个 `omp.notice.*`**（scripts/check.ts 拦）：
// - omp 18.x：`toast`（role `omp.toast.status`），常常复用同一个节点只换文字（`set u {text}`），节点下一帧可能就没了。
// - omp 19.x（19.6.1 实测，docs/architecture/session-toggles.md「回话的形式」）：默认的状态句是 main 里一行
//   `row role=omp.notice.info`（info 图标 + text），一直留在对话里，每次一个新 id；`kind: receipt|hint` 和带按钮的才还是 toast；
//   拒绝 / 出错是 `row role=omp.notice.warning|error`（18.14 起就是）。不少命令成功时什么都不说（`/todo start`、`/goal pause`），
//   只改状态节点：这类命令以状态为准，不能等回话。
// 新旧之分靠 key：notice 是 `<surface>/<id>`（id 只增不复用）；toast 是 `<surface>/<id>#<文字>`（同一个节点换文字算新回话，
// 同一个节点换成同样的文字认不出）。纯函数。
import {
  liveSurfaces,
  nodeRole,
  plainText,
  treeNodes,
  type DocNode,
  type DocSurface,
  type TspDocument,
} from "./document.ts";
import type { NodeDeps } from "./node-watch.ts";

export type ReplyTone = "toast" | "info" | "warning" | "error";

export interface CommandReply {
  readonly key: string;
  readonly tone: ReplyTone;
  readonly text: string;
}

const NOTICE_TONES: Readonly<Record<string, ReplyTone>> = {
  "omp.notice.info": "info",
  "omp.notice.warning": "warning",
  "omp.notice.error": "error",
};

/** `commandReplies` 读的节点（NodeWatch 缓存用）：toast 按 kind 认，notice 行按 role，文字在它们的 text 子节点里。 */
export const REPLY_NODE_DEPS: NodeDeps = { kinds: ["toast"], roles: Object.keys(NOTICE_TONES), children: true };

/**
 * omp 自己冒出来、和刚发的命令无关的回话：新进程起来约一秒后的 MCP 挂载通知（`xdev: xd://: mounted …`）、
 * 后台作业结束（`Background task … completed`）。等命令的回应时它们既不是结果也不是失败。
 */
const AMBIENT = /^(?:xdev: |Background task .* completed)/;

/** notice 行下所有 text 节点的文字（单行消息是一个 text；带正文的多行消息在一个 col 里，逐行连起来）。 */
function noticeText(surface: DocSurface, row: DocNode): string {
  const lines: string[] = [];
  for (const node of treeNodes(surface, row.id)) if (node.k === "text") lines.push(plainText(node));
  return lines.filter((line) => line !== "").join("\n");
}

/** 文档里 omp 的全部回话（文档顺序）。 */
export function commandReplies(doc: TspDocument): CommandReply[] {
  const replies: CommandReply[] = [];
  for (const surface of liveSurfaces(doc)) {
    for (const node of treeNodes(surface)) {
      if (node.k === "toast") {
        if (!(nodeRole(node) ?? "").startsWith("omp.toast")) continue;
        const text = plainText(node);
        if (text !== "") replies.push({ key: `${surface.id}/${node.id}#${text}`, tone: "toast", text });
        continue;
      }
      if (node.k !== "row") continue;
      const tone = NOTICE_TONES[nodeRole(node) ?? ""];
      if (tone === undefined) continue;
      const text = noticeText(surface, node);
      if (text !== "") replies.push({ key: `${surface.id}/${node.id}`, tone, text });
    }
  }
  return replies;
}

/** 发命令之前记下的已有回话。 */
export function replyMark(doc: TspDocument): ReadonlySet<string> {
  return new Set(commandReplies(doc).map((reply) => reply.key));
}

/** `before`（发命令前的 `replyMark`）之后新出现的回话，去掉 omp 自发的通知（AMBIENT）。 */
export function freshReplies(doc: TspDocument, before: ReadonlySet<string>): CommandReply[] {
  return commandReplies(doc).filter((reply) => !before.has(reply.key) && !AMBIENT.test(reply.text));
}

/**
 * 回话是不是 omp 的拒绝 / 出错：warning / error 行。toast 和 info 行是普通回话，对错要调用方按原文判
 * （19.x 里 `/jobs kill x` 的 "No running background job …" 是 info：omp 自己不当错误）。
 */
export function isRefusal(reply: CommandReply): boolean {
  return reply.tone === "warning" || reply.tone === "error";
}
