# 提问、审批和一次性提示

所有任务都是 TSP（交互式 omp 跑在伪终端里，见 [tsp-migration.md](tsp-migration.md)）：omp 的提问（`ask` 工具）和工具审批都由 omp 画成节点，studio 渲染节点、把点击和按键变成 TSP 事件写回去。主进程没有自己的"门"请求表，也没有应答校验：能不能答、答什么由 omp 判断。

## 门在哪里

- **节点**：提问是 dock 里的 `col role=omp.editor.ask`；审批是 `col role=omp.editor.ask.approval`（插在输入框卡片前面，不换掉它）。实测依据和逐帧结构见 [tsp-migration.md](tsp-migration.md) §10.1、§10.6（提问）、§10.7（审批），录制 `fixtures/tsp/{ask,ask-multi,approval}.jsonl`（omp 18.12）、`button-ask.jsonl`、`button-approval.jsonl`（omp 18.18.6）。
- **按钮的两种形状**：studio 在 hello 里声明了 `button`，omp ≥18.14.2 把门里的按钮发成 `button` 节点（role 仍是 `omp.btn`，文字、`keys`、`variant`、`actions.click` 在 props 里，没有子节点；审批 Details 点开后文字变 `Less`），更早的 omp 发 `row omp.btn`（子节点是文字和 `kbd`）。实测 omp 18.18.6：审批卡 `t.actions/expand|deny|approve`、提问底栏 `t.actions/hide|cancel|submit`、`/context` 的 Close 都是 `button`。`gate.ts`、`btw.ts`、`context-report.ts` 只看 role 和 `actions.click`，两种都认（`test/tsp-gate.test.ts`、`test/context-report.test.ts` 用新录制钉住）。
- **渲染**：`features/tsp/interactive/AskGate.tsx`（提问，含多题 / 多选 / Review 页）；按钮由 `interactive/Button.tsx` 画成真 `<button>`（两种形状同一个组件，点 = 节点自己的 `actions.click`，`disabled` / `busy` 不发，不抢焦点）；键盘由对话框根节点接，按键编码后写进伪终端（`keys.ts`）。纯函数在 `src/shared/tsp/ask-gate.ts`、`gate.ts`。
- **输入框的行为**（`shared/tsp/gate.ts` 的 `findMessageTarget`）：提问在等时输入框不能发送（placeholder 提示先回答）；审批在等时输入框里写的字 = 拒绝并说明理由，omp 把这条消息当插话交给模型（omp 18.12.5 实测，[tsp-real-omp-probes.md](tsp-real-omp-probes.md) §14）；Ctrl+Enter 批准，Ctrl+O 看详情；焦点在门里时 Esc 写给 omp（由 omp 决定），焦点在输入框时 Esc 走 spec §5.2（停止）。
- **omp 19.8.2 的审批**（实测 2026-12-19，录制 `fixtures/tsp/approval-19.jsonl`：点 Approve；`approval-19-deny.jsonl`：输入框写字发出 = 拒绝并说明理由，omp 回 `Tool call denied by user: bash`）：门改成 `dock/composer/approval`（`omp.dock.dialog`）里的 `col role=omp.approval`，18 的 `omp.editor.ask*` 在 19.8.2 里一个都没有了。里面是 `omp.approval.term`（`omp.approval.bar`：工具图标 + `omp.approval.title` 工具名；`omp.approval.code` 命令）、`omp.approval.choices`（只剩"Approve bash for this session"这类授权，选中即提交）、底栏 Deny（`deny`，Esc）/ Approve（`approve`，Ctrl+Enter）。所以这两个按钮照画，只有 18 的门（选项里有 Approve / Deny）才藏底栏重复按钮（`gate.ts` 的 `isApprovalDuplicateButton` 看按钮的祖父节点）。任务状态、输入框的"拒绝并说明理由"、Ctrl+Enter 批准都按两种 role 认（`task-status.ts` 的 `isDockGateRole`）；标题取 `omp.approval.title`，只有工具名。门出现后 500 ms 内 omp 不认批准（源码 `jDt = 500`，防误按；真实 omp 实测门一出现就 Ctrl+Enter 不生效，等过 500 ms 再按就批准了）。
- **ask 表单的 `<booldeck>`**（omp 19.8.2 实测，2026-12-19，录制 `fixtures/tsp/ask-booldeck.jsonl`：往右扔第一张、按钮否掉第二张、Submit）：卡片题换成 `omp.swipe.*`。`omp.ask.card.body` 里是 `omp.swipe.deck`（依次 `omp.swipe.next` 下一张、`omp.swipe.card` 当前张、刚用按钮答掉的 `omp.swipe.gone`，`tone` = 答案）、`omp.swipe.pips`（点 = `go:<i>`）、`omp.swipe.buttons`（undo / no / note / yes / skip）。每张卡末尾三个 `omp.swipe.stamp`（是 / 否 / 跳过）是拖动时的戳记，不是正文。当前张带规范的 `actions.swipe`（左 no、右 yes、上 skip）：studio 通用实现在 `features/tsp/swipe-actions.ts`（拖动、过阈值飞出后发 `action`，id 是卡片节点，omp 用 id 末尾的 `k<i>` 核对是不是当前张），叠放和戳记的样式在 `interactive.css`。键盘的方向键照常写给 omp。
- **omp 19 的提问**（实测 19.2.1，2026-11-26，录制 `fixtures/tsp/ask-19.jsonl`：单选 / 多选 / 文字三题；`ask-19-other.jsonl`：选 Other… 后打字）：提问不再换掉 dock 里的输入框，改成 main 里的一张卡 `col role=omp.ask.card`。打开的一题是 `omp.ask.open`（`omp.ask.legend` / `omp.ask.label` + `list` 或文字 `input`），其余折成 `omp.ask.fold`（点 = `action open:<i>`，里面的 `omp.ask.pill` 直接答），底栏 `omp.btn` 的 cancel / note / submit，没有 Review 页。单选点一项只选中、不跳题（选中项带 `tone:"accent"`，studio 的单选圈看它，`askItemChecked`），Enter 选中并跳到下一题；多选照旧 `select` 切换勾选。卡片根节点接键盘（surface 的 `focus` 一直是 null）。任务状态和输入框都按提问门处理（`findAskCard`：`deriveTaskStatus` 给 `needs_you` + 第一题做标题，`findMessageTarget` 给 `ask`），所以 studio 的输入框在提问时不能发送、不提供 omp 的"打字跳过"。单选不跳题是照 omp 19 的行为（所有者定，2026-11-26）。

## 任务状态里的"门"

主进程从文档推导任务状态（`shared/tsp/task-status.ts`）：dock 里有 role 以 `omp.editor.ask` 开头的节点 = `needs_you`。`TspRunner` 据此给 `TaskState.dialogs` 放一个**合成**的 `DialogRequest`（`kind: "confirm"`，id 固定为 `tsp-ask` 或 `tsp-approval`，`title` 取问题 / 审批标题，`receivedAt` 是收到的时间），门消失时移除。它不显示成对话框，只为让 `needs_you` 的任务有内容可写：

- 侧栏的"等你确认"点、托盘提示；
- `GateNotifier`（`src/main/tasks/gate-notifier.ts`）的系统通知：任务进入 `needs_you`、窗口没有焦点、设置里开着时发一条，正文是 `dialogSummary`（标题第一行，如 `Allow tool: bash`）；同一次等待只通知一次；窗口隐藏在托盘或最小化时，任务跑完 / 出错也发一条；点击通知聚焦窗口并选中任务。

状态机见 [task-model.md](task-model.md)：有 `dialogs` 一定是 `needs_you`，`dialog_close` 清空后按 `working` 回到 `running` / `idle`。

## 一次性提示（`NoticeLayer`）

`src/renderer/src/features/dialogs/`：

- **toast**：主区面板上沿正中的气泡，同类合并；`pushToast` 是各功能共用的入口。
- **`TaskNotice`**（主进程 → 渲染进程，不进对话）只有一种 `goal_complete`：目标完成（目标条消失且会话文件里最后一条目标记录是 complete）时弹一条 info toast。
- **别的任务进入"等你确认"**：渲染进程比较任务状态，当前任务之外的任务从别的状态进入 `needs_you` 时弹一条 warning toast（带"查看"按钮选中该任务）。

omp 自己的 toast（`omp.toast.status`，如 "Session-only model: …"）不弹层，而是作为对话里的一行暗字留下（[tsp-migration.md](tsp-migration.md) §10.1 "状态行"）。

## 审批模式

omp 的 `tools.approvalMode`（`always-ask` / `always-ask-cached` / `write` / `yolo`，默认 `yolo` 不出现审批）由输入框的审批胶囊读写，写的是 omp 的全局配置；项目 `.omp/config.yml` 盖过全局时胶囊只读。详见 [omp-settings.md](omp-settings.md)「审批模式」。studio 启动 omp 时从不传 `--approval-mode`。

审批的识别靠节点 role `omp.editor.ask.approval`（`deriveTaskStatus().ask.approval`）。role 是 omp 自己的命名，不在 TSP 规范里：omp 改名这条规则就失效，所以判断集中在 `shared/tsp/`，由 `test/tsp-task-status.test.ts`、`test/tsp-gate.test.ts` 用录制的帧固定。

## 测试

`test/tsp-task-status.test.ts`、`test/tsp-gate.test.ts`、`test/tsp-ask-gate.test.ts`（纯函数，逐帧重放录制）、`test/task-gate-notifier.test.ts`（通知规则）、`test/task-machine.test.ts`、`test/task-tsp.test.ts`（合成的 `dialogs`）；e2e `test/e2e/tsp.e2e.ts` 的"审批"、"提问"、"多题提问"，以及 omp 18.18.6 `button` 节点的"提问(omp 18.18.6 录制…)"、"审批(omp 18.18.6 录制…)"。
