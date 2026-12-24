// 提问/审批门和全屏面板（Agent Hub 等）对"输入框往哪发"的影响。纯函数，主进程和渲染进程共用。
//
// 依据是 omp 18.12.x 的实测录制（fixtures/tsp/{approval,ask,slash}.jsonl，test/tsp-gate.test.ts 逐帧验证），文档见
// docs/architecture/tsp-migration.md §10.7「审批门与全屏面板(Agent Hub)时的输入框」：
// - 审批：审批卡（18 的 `omp.editor.ask.approval`，19.8.2 的 `omp.approval`）插进 dock、在 composer（`omp.editor`）前面，composer 的编辑器一直是
//   `sendable`。omp 文档（approval-mode.md）：有审批在等时发消息 = 拒绝所有待批的调用并把这条消息当插话，
//   所以 `send` 事件原样发给 composer 就是"拒绝并说明理由"，和 TUI 里在输入框打字再回车一样。
// - 提问：18 的提问卡（`omp.editor.ask`）把 composer 整个换掉（`del j`），没有可发的地方。19 的提问卡（`omp.ask.card`）在 main 里，
//   composer 还在、omp 认为发一句话 = 跳过提问；studio 不提供"打字跳过"，两种都按 `ask` 处理（docs/architecture/dialogs.md）。
// - 面板：全屏 surface（`mode: "screen"`，`/settings` 的录制里是 s:2）盖住会话；Agent Hub 是 inline surface 的 `layer` 里的
//   `picker`（omp 18.12.5 录制 tsp-hub-steer）。这两种开着时一律不往主会话的 composer 发（否则消息会变成对主代理的插话）。
//   Hub 里 `activate` 一个子代理进入聚焦模式后，同一个编辑器的 `send` 就是 steer 那个子代理（实测），所以聚焦模式照常能发。
// role 和 action 名是 omp 自己的，不在 TSP 规范里：omp 改名这条规则就失效，所以判断集中在这里。
import { isRecord } from "../type-guards.ts";
import { COMPOSER_ROLE } from "./composer-state.ts";
import { findNode, liveSurfaces, nodeRole, type DocNode, type TspDocument } from "./document.ts";
import { APPROVAL_ROLE, deriveTaskStatus, isDockGateRole } from "./task-status.ts";

/** 主进程为"在等用户"合成的门（TaskState.dialogs）的 id：审批和提问分开，输入框按它区分；`tsp-modal` 是 omp 的模态弹窗（`omp.overlay.hook-*` 等，task-status.ts）。 */
export const TSP_ASK_DIALOG_ID = "tsp-ask";
export const TSP_APPROVAL_DIALOG_ID = "tsp-approval";
export const TSP_MODAL_DIALOG_ID = "tsp-modal";

/** 审批卡按钮（role `omp.btn`）的 click 动作名。 */
export const GATE_ACTION_DETAILS = "expand";
export const GATE_ACTION_DENY = "deny";
export const GATE_ACTION_APPROVE = "approve";

/**
 * 审批卡底栏的 Deny / Approve 按钮和上面选项列表里的 Approve / Deny 是同一件事，studio 不画这两个按钮（2026-10-22 仓库所有者：
 * "右下角怎么是单独的"）；Details 照画（放到标题那一行）。节点仍在文档里，Ctrl+Enter 批准照样找得到它（findGateButton）。
 * 只限 18 的门（`omp.editor.ask.approval`，按钮在它的底栏行里）：19.8.2 的 `omp.approval` 选项里只剩"本会话都批准"这类授权，
 * 批准一次 / 拒绝只有这两个按钮，必须画。`peek` 按 id 取节点（找按钮的祖父节点）。
 */
export function isApprovalDuplicateButton(node: DocNode, peek: (id: string) => DocNode | null): boolean {
  if (nodeRole(node) !== BUTTON_ROLE || !isRecord(node.p.actions)) return false;
  const click = node.p.actions.click;
  if (click !== GATE_ACTION_APPROVE && click !== GATE_ACTION_DENY) return false;
  const row = node.parent === null ? null : peek(node.parent);
  const gate = row?.parent == null ? null : peek(row.parent);
  return gate !== null && nodeRole(gate) === APPROVAL_ROLE;
}

/**
 * 面板开着时往 omp 发消息的 reject 消息（IPC 只带得过 message，渲染进程按 `screen_open` 识别后给文案）。
 */
export const TSP_SCREEN_OPEN = "screen_open: an omp panel (such as the Agent Hub) is open; close it before sending";

const BUTTON_ROLE = "omp.btn";

export type TspMessageTarget =
  /** 可以发：`send` 事件的目标。`approval` = 有审批在等，这条消息会拒绝它。 */
  | { kind: "ready"; sf: string; id: string; approval: boolean }
  /** 提问把输入框换掉了。 */
  | { kind: "ask" }
  /** 有全屏面板或 Agent Hub 选择器开着。 */
  | { kind: "panel" }
  /** 输入框还没出现（启动中）。 */
  | { kind: "pending" };

/** 有没有还活着的全屏 surface（`mode: "screen"`，没收到 `x`）。 */
export function hasLiveScreen(doc: TspDocument): boolean {
  for (const surface of liveSurfaces(doc)) {
    if (surface.mode === "screen") return true;
  }
  return false;
}

/**
 * Agent Hub 的列表：`layer` 里的 `picker`，`tabs` 里有 `agents` 页（omp 18.12.5 实测，`action agents.open` / `/hub` 打开，标题 "Agents"）。
 * 它开着时输入框不是发送目标；`activate` 一个子代理后 Hub 关掉、omp 进入聚焦模式（dock 里 `omp.composer.focus`），
 * 这时往同一个编辑器 `send` 就是 steer 那个子代理（实测），不需要特别处理。
 */
function hasAgentHub(doc: TspDocument): boolean {
  for (const surface of liveSurfaces(doc)) {
    if (!surface.nodes.has("layer")) continue;
    const hub = findNode(
      surface,
      (node) =>
        node.k === "picker" &&
        Array.isArray(node.p.tabs) &&
        node.p.tabs.some((tab: unknown) => isRecord(tab) && tab.id === "agents"),
      "layer",
    );
    if (hub) return true;
  }
  return false;
}

/**
 * 扩展的自绘界面（`ctx.ui.custom` 返回 `{ render, handleInput }` 的那种）：omp 画成一个 `rows` 节点，键盘归它，
 * 按键要原样写进伪终端（扩展的 `handleInput` 收原始字节）。omp 19.4.9 实测，没有 `focus` 操作、也没有 role，只能看位置：
 * - `{ overlay: true }`：layer 里一个 modal 的 `overlay`（`layer/extension`），`rows` 是它的子节点；
 * - 不带 overlay（`fullscreen: true` 也一样）：`rows` 换掉 dock 里 omp 输入框卡片所在的那一列（`dock/composer`）里的卡片。
 *   omp 19.8（实测 19.8.12）不再换掉输入框，在同一列里输入框上方加一个 `omp.dock.dialog`，`rows` 在它里面。
 * 扩展的小部件（`setWidget` 的 rows）在 dock 的别的列里，不拿键盘。
 */
const EXTENSION_COMPOSER_COLUMN = "dock/composer";
const DOCK_DIALOG_ROLE = "omp.dock.dialog";

export function isExtensionView(node: DocNode, parent: DocNode | null): boolean {
  if (node.k !== "rows" || parent === null) return false;
  return (
    (parent.k === "overlay" && parent.p.modal === true) ||
    parent.id === EXTENSION_COMPOSER_COLUMN ||
    nodeRole(parent) === DOCK_DIALOG_ROLE
  );
}

/** 只看可能的几处父节点（layer 下的弹窗、dock 的输入框列和它里面的对话框），不扫整棵对话树：面板状态每批消息都重算。 */
function hasExtensionView(doc: TspDocument): boolean {
  for (const surface of liveSurfaces(doc)) {
    const column = surface.nodes.get(EXTENSION_COMPOSER_COLUMN);
    const parents = [column, ...(column?.c ?? []).map((id) => surface.nodes.get(id))];
    for (const id of surface.nodes.get("layer")?.c ?? []) parents.push(surface.nodes.get(id));
    for (const parent of parents) {
      if (parent === undefined) continue;
      for (const id of parent.c) {
        const child = surface.nodes.get(id);
        if (child !== undefined && isExtensionView(child, parent)) return true;
      }
    }
  }
  return false;
}

/**
 * 有 omp 的面板盖在会话上（全屏 surface、Agent Hub、扩展的自绘界面），这时往主会话的输入框发话会变成对主代理的插话
 * （扩展界面不带 overlay 时 omp 的输入框整个被换掉，根本没有可发的地方）。
 */
export function hasBlockingPanel(doc: TspDocument): boolean {
  return hasLiveScreen(doc) || hasAgentHub(doc) || hasExtensionView(doc);
}

/** 发一句话该往哪发；见文件头。 */
export function findMessageTarget(doc: TspDocument): TspMessageTarget {
  if (hasBlockingPanel(doc)) return { kind: "panel" };
  const ask = deriveTaskStatus(doc).ask;
  if (ask !== null && !ask.approval) return { kind: "ask" };
  for (const surface of liveSurfaces(doc)) {
    if (!surface.nodes.has("dock")) continue;
    const card = findNode(surface, (node) => nodeRole(node) === COMPOSER_ROLE, "dock");
    if (!card) continue;
    const editor = findNode(surface, (node) => node.k === "editor" && node.p.sendable === true, card.id);
    if (editor) return { kind: "ready", sf: surface.id, id: editor.id, approval: ask !== null };
  }
  return { kind: "pending" };
}

/** 审批/提问卡上点击动作为 `act` 的按钮（给 `action` 事件用）；没有门或没有这个按钮为 null。 */
export function findGateButton(doc: TspDocument, act: string): { sf: string; id: string } | null {
  for (const surface of liveSurfaces(doc)) {
    if (!surface.nodes.has("dock")) continue;
    const gate = findNode(surface, (node) => isDockGateRole(nodeRole(node)), "dock");
    if (!gate) continue;
    const button = findNode(
      surface,
      (node) => nodeRole(node) === BUTTON_ROLE && isRecord(node.p.actions) && node.p.actions.click === act,
      gate.id,
    );
    if (button) return { sf: surface.id, id: button.id };
  }
  return null;
}
