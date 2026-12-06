# 子代理：Agent Hub、聚焦和右栏子代理面板

任务里的子代理由 omp 自己管理，studio 通过 TSP 节点和 omp 的会话文件看它们，需要操作时在后台驱动 omp 的 Agent Hub。协议和节点见 [tsp-migration.md](tsp-migration.md)。omp 的 Agent Hub 文档是 `agent-hub.md`：Hub 里 `Enter` 聚焦一个本地子代理后，主界面的转录、状态行、编辑器都属于这个子代理，输入 `Enter` = steer（运行中）或 prompt（空闲）；没有本地可聚焦会话时用 Hub 自己的全屏转录页，只有"能发消息"的子代理才有输入行，语义相同。

## Agent Hub 和输入框（omp 18.12.5 实测）

studio 把 omp 的编辑器藏了、用自己的输入框，所以 Hub 开着时在输入框发的话会成为对主代理的插话（"Wait interrupted by message"）——这是要避免的。**实测（omp 18.12.5，`fixtures/tsp/hub-steer.jsonl`，由 NativeUiPlan 录制）**：Hub 是 inline surface 的 `layer` 里的 `picker`（标题 "Agents"，`tabs` 含 `agents` / `activity`，`items` 是子代理 id；`action agents.open`（`omp.hud.seg`）或 `send "/hub"` 打开），不是 `mode: "screen"`。对 `picker` `activate` 一个子代理（`item: "Beta"`）后 Hub 关掉，omp 进入聚焦模式：dock 里多一行 `omp.composer.focus`（"Viewing subagent Beta: what you send goes to it"，退出按钮 `omp.composer.exit`，`actions.click: "focus:Main"`），编辑器占位符 "Message Beta"；往**同一个编辑器 id**（`j.line/input`）`send` 就 steer 那个子代理（Beta.jsonl 收到消息，主会话没有），Esc 回主会话（toast "Returned to main session"）。

所以**路由不需要新协议**：聚焦模式下 studio 照常 `sendPrompt` 就是 steer 子代理；要拦的只是 Hub 的 `picker` 开着、没选子代理的那段（`hasAgentHub`，`findMessageTarget` 返回 `panel`，`sendPrompt` reject `screen_open:`，输入框禁用发送并提示）。全屏 surface（`/settings` 等）同样拦。规则和测试见 [tsp-migration.md](tsp-migration.md) §10.7、`test/tsp-gate.test.ts`。用户自己在聚焦模式下（studio 的面板之外进入的，如在 omp 里手动聚焦）输入框占位符还是主任务的、Stop 键发的 Esc 在聚焦模式下是"回主会话"不是停止：这两处 studio 没有特殊处理。

## 右栏的子代理面板（spec §4.28）

`features/agents/` 的面板替代 `👥` 打开的 omp Agent Hub：列表读文档、记录读 omp 存档、插话 / 结束 / 恢复在后台驱动 Hub。后台驱动 Hub 只用于这三个动作（和聚焦）（仓库所有者批准，2026-10-21）。

### 数据：三个来源，两个不碰 omp

| 数据 | 来源 | 代码 |
|---|---|---|
| 列表（名字、类型、状态、模型、当前工具和意图、统计、`background` 徽章） | TSP 文档里的 `agent` 节点（规范 §7.6，公开契约）：task 工具卡片下的 `<卡片id>.<名字>`（omp 重排转录时卡片 id 会变，录制里先后是 `r.` / `t.` / `1a.`，父节点都是 `omp.tool.task`），按名字去重取更活的（运行 > 等待 > 空闲 / 挂起 > 结束）；状态取值 `pending / running / done / failed / aborted / idle / parked`。**被结束的子代理节点变 `aborted`，不会消失** | `shared/tsp/agent-hub.ts` 的 `listAgents`；渲染进程 `useTspDerived`，不需要 IPC |
| 最终输出、对话记录 | 会话文件旁的同名目录 `<会话文件去掉 .jsonl>/<名字>.md` 和 `<名字>.jsonl`（omp 18.12.5 实测路径；格式同主会话，每行 `{type:"message", message}`）。只读，不写 `~/.omp` | `main/tsp/subagent-file.ts`，IPC `getTspSubagentRecord` |
| 聚焦、插话、结束、恢复 | 只有 Agent Hub（`picker`）的动作：没有别的通道 | `main/tasks/tsp-hub-driver.ts`，IPC `focusTspSubagent` / `steerTspSubagent` / `killTspSubagent` / `reviveTspSubagent` |

**列表顺序 = 文档顺序**（surface 按打开顺序，surface 里深度优先；同名的留第一次出现的位置），不按节点表的插入顺序：omp 每次更新子代理卡片是把 `agent` 节点删了重新 `add`（实测 omp 18.12.6 `agent-progress.jsonl`：每个 `agent` 节点被重新 add 一百多次），节点在 Map 里就挪到表尾，按它排时两个运行中的子代理每秒对调几次，没选中时详情跟着第一行来回换（所有者定：杜绝这类问题，2026-11-10）。规则对所有按文档推导的界面数据都成立：遍历用 `shared/tsp/document.ts` 的 `treeNodes` / `liveSurfaces`，不直接迭代 `surface.nodes` / `doc.live`（`scripts/check.ts` 的 `node-map-order` 扫描拦着，顺序无关的用法登记在它的 `ALLOW` 里）；`test/tsp-tree-order.test.ts` 逐条回放 `fixtures/tsp/` 的全部录制，把节点表和 `doc.live` 按固定种子打乱插入顺序，各个推导的结果必须和原文档相同——新加推导函数时加进它的 `PROBES`。

子代理名来自渲染进程，不可信：`isAgentName`（`AGENT_NAME_PATTERN`）在 IPC 校验，主进程再确认它是文档里确有的子代理；记录路径由主进程用会话文件拼，并确认落在会话目录内（拒绝 `../x`、`a/b`）。读不到文件给 `unavailable: no_session | no_file | error` + 原因，界面显示原因。记录只读末尾、只留最近若干条消息，上限见 `shared/subagents.ts` 的 `subagentLimits`（`trimSubagentMessages`）。

### 界面

面板（`AgentsPanel`，和文件面板同一栏、同时只开一个）：列表（`AgentRow`：状态点、名字、`后台` 标签、当前工具或任务第一句）→ **点一行 = 选中它、在列表下方看详情**（`AgentDetail`：名字 + 模型 + 进入对话 / 结束 / 恢复，统计格，任务说明原文 Markdown（`HubAgent.assignment`），最终输出、完整记录——工具卡片按顺序排，用的是 `conversation/ProcessDetails` / `ToolViews` 的精简版，不含 task / wait 卡），详情头部的"进入对话"才进这个子代理的对话（聚焦，见下面「聚焦」一节）→ 插话框（`SteerBox`，钉在面板底边）。没选过时详情是列表第一行（同 omp 的 Hub）；列表顺序稳定，所以它不会跳。输入框上方的药丸 `[👥 N | ⚡ N]` 左半段（运行中的子代理数，`countActiveAgents`）点击 = 打开 / 收起这个面板；顶栏文件按钮右边的子代理按钮（`AgentsToggle`，`topbar-agents`）也一样，而且一直在，子代理都结束、药丸左半段消失后仍能打开。驱动 Hub 期间面板顶部显示"正在切到 / 发给 / 结束 / 恢复 <名字>"，omp 的 Hub 一帧也不画。命令面板 `agents.cmd`、斜杠命令（`agents-slash.ts`）同样打开它。

### 实测：kill / revive（`fixtures/tsp/hub-kill.jsonl`，omp 18.12.5，`deepseek/deepseek-v4-flash`，S1Agents 录制，真实 omp、临时 agent 目录）

场景：主代理派两个后台子代理 Alpha / Beta（各 `sleep 90`），打开 Hub，`select` 一个**不是默认选中**的子代理，`kill`，等主代理反应过，再 `revive`，Esc。

- **`select`**：`{ev:"select", sf, id:<picker>, item:<名字>}`，picker 的 `selected` 随之改变；kill / revive 作用于**选中项**，所以要先 select。
- **`kill`**：`{ev:"action", sf, id:<picker>, act:"kill"}`（底栏动作 `kill`，`danger`，没有 `disabled` 字段）。**没有 `confirm`**，没有任何对话框；只有一条 toast "Background task Beta completed · 6.1s"。结果：该项 `dot` 由 `pending` 变 **`error`**，`revive` 动作的 `disabled` 去掉，task 卡片 / hud 里的 `agent` 节点变 `aborted`，另一个子代理不受影响（`running`）。
- **`revive`**：`{ev:"action", …, act:"revive"}`。运行中的项上 `revive` 带 `disabled: "Only parked or killed agents can be revived"`（studio 把这句原文作为错误给用户）。对被结束的项：`dot` 变 **`success`**（复活后空闲，等消息），`revive` 又被禁用。**复活后 `agent` 节点的 `status` 在录制的 1.5 秒内仍是 `aborted`**，所以面板的"恢复"按钮按文档状态可能晚一点才变；操作的完成判定用 Hub 项的 `dot`，不用 `agent` 节点。
- **关 Hub**：Esc 键（按键，不进 `.jsonl`）；此时 Hub 的 `layer` 被删。
- **竞争**：主代理看到取消后可能自己用 IRC 工具把子代理复活（录制时出现过，`hub-kill.jsonl` 是在提示里禁止主代理复活后录的干净序列），这时 studio 发的 `revive` 对已在运行的项是无效操作。所以恢复前 studio 看 Hub 里 `revive` 是否可用，禁用就以 omp 的原文报错。
- **没测到**：`select` 之后 `kill` 一个已 `done` 的子代理会怎样；`failed` 的子代理被 `activate` 会怎样；嵌套子代理（名字带点号）在 Hub 里的 item id。（`aborted` 被 `activate` 聚焦见「聚焦」一节：能进，等于复活。）

### 实测：历史子代理和 `--resume`（omp 18.12.6，`deepseek/deepseek-v4-flash`，真实 omp、临时 agent 目录，一次性探针，未存为 fixture）

同一会话两个回合各派子代理（Alpha、Beta，然后 Gamma），再退出、`--resume=<会话文件>` 重开。

- **同一进程**：回合结束后 `agent` 节点留在各自的 task 卡片下（`<卡片id>.<名字>`，`status:"done"`，统计齐全），两个回合的都在；没有子代理在跑时 hud 里没有 `agents.open`。omp 的 Hub（`/hub`）默认落在 Activity 页，Agents 页列出全部三个（`dot:"success"`，详情徽标叫 `idle`）。所以面板天然显示历史子代理，不用另读。
- **任务说明**：`agent` 节点的 `task` 属性被压成一行（换行变空格，`# Target No files. # Change 1. …`）；带换行的原文在子节点 `<id>/0`（`k:"md"`，`role:"omp.task.assignment"`）。Hub 的 item `detail` 也是压平的一行。面板详情用原文（`HubAgent.assignment`），列表行用压平的那句。
- **磁盘**：会话文件旁的同名目录里每个子代理一对 `<名字>.jsonl` + `<名字>.md`，不按回合分。子代理 `.jsonl` 第一条 user 消息是 `Complete assignment thoroughly:\n\n<原文>`，换行保留。
- **`--resume` 之后**：旧 task 卡片重放出来是 `done`，卡下的 `agent` 节点却**一律是 `status:"pending"`**，没有 `model`，`stats` 只有 `took:0`（用量丢了），几秒后仍是 pending；omp 的 Hub 把它们列成 `dot:"muted"`、徽标 `parked`，`revive` 可用。所以 `listAgents` 把"卡片已结束（不是 pending / running）而节点还写着 pending / running"的子代理当作 `parked`；判断任务后台还有没有工作的 `hasRunningWork`（`shared/tsp/task-status.ts`）同样不算它们，否则恢复过、用过子代理的任务永远不能重开会话：不算运行中（药丸不亮、不能结束），可以恢复和插话。录制里（`hub-steer` / `hub-kill`）子代理在跑时卡片一直是 pending / running，不受影响。

### 实测：完成度估计（`fixtures/tsp/agent-progress.jsonl`，omp 18.12.6，`deepseek/deepseek-v4-flash`，真实 omp、临时 agent 目录）

两个后台子代理各串行跑三次 `sleep 80`，主代理 `wait`。

- omp 的 `task.completionProbe` 设置（默认开）：子代理跑了 2、5、10、30 分钟后各问它一次完成了多少，之后每小时一次。录制里约 130 秒时第一次出现。
- 结果进 `agent` 节点 `stats.done`（0–1，Alpha `0.66`、Beta `0.55`），`listAgents` 解析成 `HubAgent.stats.done`。同时 wait 卡片的磁贴头上多一个 `meter` 节点：`role:"omp.job.tile.ring"`、`style:"ring"`、`size:"sm"`、`value`、`label:"66%"`、`title:"The agent's own completion estimate: 66%"`；studio 按 meter 正常画，CSS 只把百分比改成强调色加粗。
- 子代理面板：只在 `running` 且有 `done` 时，行右端的状态文字换成小进度环 + 百分比，详情统计多一格"完成度"；结束后不再显示（估计已过时）。
- 同一录制里 `agent` 节点的 `stats.age` 一直是 `0`（运行中的用时在 `tool.age`）。omp 19.2.1 的后台子代理也一样：后台 job 的进度回调把用量、工具、完成度抄进卡片的数据，唯独没抄 `durationMs`，运行中的 `stats.age` 一直是 0，而 wait 卡片磁贴的用时来自 job 自己的计时，所以对话里磁贴在走、面板行停在 `0s`（从 omp 19.2.1 可执行文件里的源码看出来的，没录制）。studio 的补法：主进程在每次文档变化时记下每个在跑子代理第一次被看到在跑的时刻（`TaskState.agentStartedAt`，`trackAgentStarts`，新进程清空），运行中 age 不是正数时面板行和对话里的 agent 行都从这个时刻起算（`useAge` 的 `startedAt`）；omp 给了正的 age 就用 omp 的。开始时刻是 studio 收到帧的时刻，比 omp 真正起子代理晚一个帧的延迟。用时放在列表行上、进度环左边，不在详情统计格里（所有者定，2026-11-08）。
- `agent` 节点的 `thinking` 是思考强度的颜色 token（`thinkingLow`、`thinkingHigh`，本录制和 `hub-steer.jsonl` 都有），`listAgents` 认成档位（`HubAgent.thinking`），详情头行跟在模型后面显示（`· Low`）；认不出的 token 不画。
- 折叠默认值（omp 发的，studio 照画，没有例外）：Task 卡片（`omp.tool.task`）`collapsed:true`、`preview:"none"`，只剩标题行 `Task 2 agents`；里面每个 `agent` 节点也是 `collapsed:true`。wait 卡片（`omp.tool.wait`）同样 `collapsed:true`，但 `preview:"children"`，所以磁贴（状态点、名字、用时、进度环）收起时也一直显示：默认看得见的子代理进度就是这排磁贴。**仓库所有者说的"子代理进度默认展开"指的就是这排磁贴，不是展开 Task 卡片**（2026-10-22）。录制里约 41 秒时 Task 卡片变成 `collapsed:false`，是因为探针点了卡片头、studio 发了 `toggle`，omp 不会自己展开；fixture 里保留了这条 `toggle`，e2e 先点开卡片头才回放得下去。

### 实测：运行中的记录（omp 18.12.6，`deepseek/deepseek-v4-flash`，真实 omp、临时 agent 目录，一次性探针，未存为 fixture）

- omp 的 Hub 详情里有 "Recent activity"（时间、工具名、意图，点开跳记录）；studio 的对应物是面板详情里的"对话记录"（读 `<名字>.jsonl`）。omp 默认展开它，studio 默认收起（仓库所有者定：不默认摆出工具调用的细节，2026-10-27）。打开 Hub 时 omp 总有一个选中项（`selected`，录制里是列表第一个），面板没选过时也显示第一个的详情。
- 子代理在跑时 omp **边跑边写** `<名字>.jsonl`：一次工具调用开始时 assistant 消息（带 `toolCall`）已经落盘，`toolResult` 要等调用结束才写。所以记录里"有调用、没结果"= 正在执行（子代理已结束时 = 被中断）。
- 面板按 `agent` 节点的 `status` + `stats.tools` 重读记录：每多一次工具调用读一次，结束时再读一次（拿 `.md` 里的最终输出）。实测 `sleep 20` 跑着时记录里那次调用显示转圈 + `Running`，结束后变成 `Done 20.0s`，不用点"重新读取"。
- 正在跑的那一轮不拿最后一句叙述当结论：它还没有结论，`I'll execute the steps in order.` 这种话会被画到最下面当回答。

### 实测：给已完成的子代理派新任务（issue #23；omp 19.0.1，2026-11-20，`deepseek-flash`，真实 omp、临时 agent 目录，一次性探针，未存为 fixture）

主代理派后台子代理 Alpha（`sleep 5`），等它完成；下一轮让主代理给 Alpha 派新任务（`sleep 60`）。主代理用 `write` 工具给 Alpha 发 IRC（工具卡片显示 `IRC Alpha · woken`），omp 唤醒同一个 Alpha，最后 IRC 卡片（`omp.irc.incoming`）带回 Alpha 的第二次回复。

- 复活后的 Alpha 在跑的约 60 秒里，原 task 卡片下的 `agent` 节点（`r.Alpha`）一直是 `status:"done"`，`stats.took` 停在第一轮的值，期间这个节点没有更新过，也没有出现新的 `agent` 节点；hud 里也没有 `agents.open`（"1 agent running"）。
- 只有主代理 `wait` 卡片的磁贴显示它在跑：`omp.job.tile.title` 是 `Alpha-2`，状态点在跳。主代理不 `wait` 时，文档里找不到任何"Alpha 在跑"的痕迹。
- 所以只看 `agent` 节点的话，面板（`listAgents`）、药丸（`countActiveAgents`）、`hasRunningWork` 都会把这段时间的 Alpha 当作已完成。这是 omp 没把唤醒反映到 TSP 上。
- 子代理的记录文件照常边跑边写（第二次探针，同版本同模型，派的是 `sleep 40` + `sleep 5`）：第一轮以 `message`/assistant、`stopReason:"stop"`（"FIRST"）结束，`.md` 写出；被唤醒时先追加一条 `{"type":"custom_message","customType":"irc:incoming"}`（主代理发来的原文），1.6 秒后出现带 `toolCall` 的 assistant 消息，之后每次工具调用、结果照常落盘，最后又以 assistant `stopReason:"stop"`（"SECOND"）结束，`.md` 被重写。这期间 `agent` 节点一直是 `done`。
- 所有者机器上约 2000 个子代理记录文件（只读统计条目类型）：一轮常以 `yield` 工具成功返回结束（有时和别的工具并行，`yield` 的结果不一定在最后），也常以 assistant `stop` 结束；一轮结束后还会追加 `advisor`、`async-result` 等 `custom_message`，不代表在跑；约 1/8 的文件有"停着时收到 `irc:incoming`"，即被唤醒过。

### 被唤醒的子代理：studio 看记录文件（issue #23）

- **判定**（`shared/tsp/subagent-revival.ts` 的 `stepRevival`）：按条目推进"停着 / 在跑"。assistant 的 `stopReason` 是 `toolUse` → 在跑，别的值 → 停着；`yield` 成功返回 → 停着；user 消息 → 在跑；其余条目（`custom_message`、`custom`、其他工具结果）不改变状态。`irc:incoming` 本身不算：omp 19.0.1 的 irc-bridge 在接收方开着 plan mode 时只记下这条、不唤醒（`deliver()` 返回 `injected`，读的是 omp 二进制里的源码，没实测），按它算会一直显示在跑；代价是收到 IRC 到第一次工具调用之间（实测约 1.6 秒）还显示已完成。
- **主进程**（`main/tsp/subagent-revival-watch.ts`，`TspRunner` 持有）：文档里状态是 `done` 的子代理（`TspDocScans.doneAgents`）从它变成 done 时的文件末尾起看，每秒 stat 一次，只读新增部分；在跑的放进 `TaskState.revivedSubagents`（名字 → 已读字节数）。节点不再是 done、进程退出、换会话时丢掉。集合不空时 `restartable` 为假、回溯和分叉拒绝，和有子代理节点在跑时一样。
- **不用 `fs.watch`**：omp 一直开着记录文件的句柄往里追加，Windows 上目录监视收不到（2026-11-20 实测：Node 开着句柄追加 6 次，`fs.watch` 0 个事件，`stat` 的大小是对的；真实 omp 下用 `fs.watch` 一次也没认出来）。
- **渲染进程**：`withRevived` 把这些 done 的子代理改成 `running`、填上 `revived`；列表行显示"运行中"、不显示用时（omp 给的还是上一轮的，`agentElapsed` 为 null），统计格照旧显示 omp 给的累计值；记录和 Activity 页的重读键带上 `revived`，每写一点就重读。👥 计数加上集合里的个数。进入对话、插话、结束、恢复按 omp 那边的状态（`hubStatus`，即 done）判断，不提供：这几样要经过 omp 的 Hub，它对被唤醒的子代理怎么处理没测过。
- **限制**：被唤醒的这一轮中途停下、没写出结束的消息而进程还活着时，会一直显示运行中，直到进程退出。只对 `done` 的子代理看文件：`aborted` / `failed` 的不看（被结束的记录末尾常是没有结果的工具调用）；`--resume` 之后旧子代理是 `parked`，重开过的会话里再唤醒它们认不出来。每个 done 的子代理每秒 stat 一次，进程活着就一直看。
- **测试**：`test/tsp-subagent-revival.test.ts`（判定）；`test/task-tsp.test.ts` "已完成的子代理被 IRC 唤醒"（回放 `task` 录制，开着句柄往 `FixOps.jsonl` 追加：进出集合、能否重开）；`test/agent-model.test.ts`（`withRevived`、用时）；e2e `test/e2e/tsp.e2e.ts` "子代理被 IRC 唤醒"（行状态、用时、👥、重开按钮、没有进入对话 / 结束 / 插话）。

### 实测：退出聚焦（真实 omp，一次性探针，未存为 fixture）

`hub-steer` 的录制里用户用 Esc 键退出聚焦，键不进录制。另用真实 omp 跑了 `activate Beta` → 聚焦行出现 → `send` → omp 回显 → 对聚焦行里的退出按钮（`omp.composer.exit`）发 `{ev:"action", sf, id:"j.focus/exit", act:"focus:Main"}`：聚焦行消失，toast "Returned to main session"，两个子代理仍是 `running`，输入框恢复成 `sendable`（`findMessageTarget` 为 ready）。所以退出聚焦用这个 action（不是中断子代理的键）；它不灵时再退到 Esc。`send` 后回显：`omp.user` / `omp.queue` 节点个数增加（`hub-steer` 帧 168 / 170），等不到不算失败（软等待）。

### 聚焦：进入子代理的对话（omp 18.12.6）

omp 的行为（`omp://agent-hub.md`）：Hub 里 `Enter` / 点击一个本地子代理 = 主界面聚焦它的会话并关掉 Hub，聚焦 parked / killed 的会先复活；之后过程区、状态行、编辑器都属于它，发消息 = steer（运行中）或 prompt（空闲），Esc（编辑器空）或双击 ← 回主会话。studio 的面板：**详情头部的"进入对话"（`agents-focus`）= 聚焦；点行只选中**（仓库所有者定：点行就跳进对话不对，2026-10-26）。

- **步骤**（`HubDriver.focus`）：打开 Hub → `{ev:"activate", sf, id:<picker>, item:<名字>}`（逐字同 `hub-steer.jsonl`）→ 等聚焦行 `findFocus().name == 名字` → **不恢复**，Hub 已被 omp 关掉，留在聚焦模式；`TspRunner.#hubDriving` 在聚焦成功后立刻复位（输入框的话直接 `send` 到子代理）。失败照常走恢复（Hub 开着发 Esc、聚焦着发 `focus:Main`），以 omp 的原因报错。前置检查同插话（名字在文档里、没有提问 / 审批在等）。IPC `focusTspSubagent(taskId, name)`：`parseTaskId` + `isAgentName`，任务必须是运行着 omp 的 TSP 任务（`unknown subagent` 兜底）。
- **渲染进程**：`agents-actions.ts` 的 `focusAgent`：`beginTspDrive({op:"focus"})` 包住 IPC → 成功后 `closeAgentsPanel(false)`（收起面板、让过程区露出来）、焦点回 `[data-composer-input]`；输入框上方的聚焦提示（`FocusBanner`）出现，"回到主会话"发 `focus:Main`。不弹 toast。
- **过程区和发送不被拦**：`TspView` 只在 `useTspDrive` 为真时压暗过程区、不画 layer，聚焦成功、`endTspDrive` 之后恢复照常画——画的就是 omp 在 main 里画的子代理会话（真实 omp 实测：`Viewing agent Beta — … returns to main` 一行 + 子代理的第一条用户消息 + 它的工具卡片）。输入框发送走 `sendPrompt`，`TspRunner.#awaitComposer` 只在 `#hubDriving` / `#btwDriving` 时等待，聚焦后没有 Hub、驱动已结束，所以不拦；e2e 用回放验证发出的 `send` 事件和录制里聚焦后用户发的那一条相同。
- **驱动结束前等镜像追上**：主进程按自己的文档判定"聚焦成功"（同一帧里 omp 加聚焦行、删 Hub），而批次是每隔 `BATCH_INTERVAL_MS` 合并、以事件发给渲染进程的；IPC 回复和事件不保证按发出顺序到，负载高时回复先到几十毫秒（实测），渲染进程 `endTspDrive` 后就会把 omp 已经关掉的 Hub 画出一帧（全量 e2e 里"Hub 一帧没画"偶发失败）。只在主进程回复前先推批次不够（推了也照样晚到）。所以 `endTspDrive` 先调 `getTspSeq`（主进程先推出攒着的批次，返回最后一条的序号），等渲染进程镜像的 `seq` 追上再放开遮挡；拉快照失败时直接放开。上下文报告（`ContextBreakdown`）的驱动同理。
- **聚焦期间面板的列表是空的**：回放 `hub-steer.jsonl` 逐帧看，聚焦后（第 83 帧起）文档里没有任何 `agent` 节点，`listAgents` 为空（回到主会话后恢复）。聚焦中再聚焦别的子代理 / 插话 / 结束 / 恢复都按「不是文档里的子代理」拒绝（要先回主会话）。
- **哪些状态可聚焦（真实 omp 18.12.6，`deepseek/deepseek-v4-flash`，临时 agent 目录，一次性探针，未存为 fixture）**：Alpha（`sleep 3`）、Beta（`sleep 150`）两个后台子代理。① **running**（Beta）：`activate` 后聚焦行出现，占位符 `Message Beta`，在 studio 输入框发 "Reply with the single word PONG" → 子代理回 `PONG`（过程区里 Beta 的会话，`Backgrounded early to handle an incoming message; the command keeps running`）；回到主会话 toast `Returned to main session`。② **aborted**（用 `kill` 结束 Beta 后）：`activate` 成功、聚焦行出现，过程区是 Beta 的会话（任务说明），回主会话正常；节点的 `status` 回来前仍是 `aborted`（和 revive 的实测一致，节点更新晚于 Hub）。③ **pending**：探针里 Alpha 的节点状态是 `pending`（它的 `sleep 3` 已跑完，之后变 `done`），点它聚焦被 omp 拒绝：`Alpha is not listed in omp's Agent Hub`（Hub 没有这一行）；错误原样 toast，Hub 已关、没有残留聚焦。面板因此**不对 `pending` 提供聚焦**（`canFocus` 不含它，详情里没有"进入对话"）。④ **idle / parked / failed / done 没单独实测**（parked 只能 `--resume` 后出现，没有跑）：按 omp 文档 parked 聚焦会复活，面板对 idle / parked 同 running 处理（有"进入对话"，失败时 omp 的原因照样 toast）；`done` / `failed` 没有。
- **测试**：`test/tsp-hub-driver.test.ts`（回放：事件逐字同录制、不发 `focus:Main` / Esc、驱动标志复位；聚焦期间文档没有 agent 节点所以再聚焦 / 插话被拒；omp 没切过去时以原因报错并 Esc 关 Hub）；e2e `test/e2e/tsp.e2e.ts` "子代理面板:点行只显示详情、不进入对话;点进入对话才聚焦"（点行 → 详情是 Beta、行 `aria-current`、没有 `run-focus`、omp 没收到 `agents.open` / `activate`；点"进入对话" → 面板收起、`run-focus` 出现且占位符 `Message Beta`、输入框获得焦点、收到 `agents.open` / `activate`、没有 `focus:Main`、Hub 一帧没画、过程区没压暗；输入框发话 → `send`；聚焦中打开面板有空状态说明；回到主会话 → `focus:Main`）。

### 后台驱动 Hub（`HubDriver`）

每个操作都在任务的界面操作队列里（`TspRunner.#exclusive`，和切模型共用），步骤、事件和等待条件（各步超时见 `tsp-hub-driver.ts` 的 `HUB_*_MS`）：

| 操作 | 步骤（事件逐字取自录制） |
|---|---|
| 打开 Hub | hud 里有 `actions.click == "agents.open"` 的节点（`👥`）→ `{ev:"action", sf, id, act:"agents.open"}`；没有（没子代理在跑）→ 给输入框 `send "/hub"`；打开后页签不是 agents 就 `{ev:"action", act:"tab", value:"agents"}`（和 Picker 点页签发的一样）。等 `findAgentHub` |
| 插话 | 打开 → `{ev:"activate", sf, id:<picker>, item:<名字>}` → 等聚焦行 `findFocus().name == 名字` → `{ev:"send", sf, id:<输入框>, text}`（输入框是 `findMessageTarget` 的 ready 目标）→ 等回显（软）→ 恢复 |
| 聚焦 | 打开 → `{ev:"activate", sf, id:<picker>, item:<名字>}` → 等聚焦行 `findFocus().name == 名字` → **不恢复**（留在聚焦模式）；失败才恢复 |
| 结束 | 打开 → 要先 `select`（`selected != 名字` 才发，等 `selected == 名字`）→ `kill` 可用性（缺失 / 被禁用以 omp 原因抛错）→ `{act:"kill"}` → 等该项 `dot == "error"` → 恢复；已经是 `error` 的什么也不做 |
| 恢复 | 打开 → select → `revive` 可用性（被禁用以 omp 原因抛错）→ `{act:"revive"}` → 等该项不再 `error` → 恢复 |
| **恢复主输入框** | 无论成败都做：Hub 还开着 → Esc 键，等 `findAgentHub == null`；聚焦着 → 发退出按钮的 `focus:Main`（没有按钮就 Esc），没退掉再发 Esc 再等一次。恢复不了才以 `HUB_RESTORE_FAILED` 抛出（先报原来的错）；进程已退出不算失败 |

前置检查：名字必须是文档里确有的子代理（`unknown subagent`）；有提问 / 审批在等时不碰 Hub（`TSP_COMPOSER_UNAVAILABLE`，聚焦后的 `send` 会拒绝审批）。驱动期间 `TspRunner.#hubDriving` 为真：`#awaitComposer` 把别的发消息操作挂起、驱动结束（`setDriving(false)`）时唤醒，所以用户这时在主输入框发的话会等到主会话恢复再发出，不会变成对子代理的插话。渲染进程这一侧：`tsp-store.beginTspDrive / endTspDrive` 包住 IPC 调用，`TspView` 在此期间不画 layer 区（omp 的 Hub 一帧也不出现）、过程区压暗，`useTspPanelOpen` 不把这个 Hub 当面板开着。

### Activity 页和 Ctx（omp 18.12.6；spec §4.28）

omp 的 Agent Hub 有两页（`pyu`：`1 Agents` / `2 Activity`，源码 `overlays/agent-hub.ts`），Agents 页的表格列是 Cost / Time / Req / Tools / Tok / Ctx（`hyu`，`Ctx` 是 `format: "bar"`），Activity 页有 Agent / Time 两列和 `All / Errors / Responses / Tools` 四个过滤（`Ves` / `Tyu`，活动种类图标 `response / tool / irc / lifecycle`）。studio 补上这两样：

- **Ctx**：数据是 `agent` 节点的 `stats.context`（TSP 规范 §7.6 的 `TspAgentProps.stats.context`，0–1 的占用比例；实测 `fixtures/tsp/agent-progress.jsonl` 里 `0.008099`，同一个 `stats` 里 `contextLabel` 是 `"8.1K / 1M"`）。`listAgents` 解析成 `HubAgent.stats.context`（`contextFraction`：> 1 的值按百分数，同 TSP 节点渲染 `nodes/work.tsx` 的约定，限制在 0–1；没给为 null——`--resume` 重放出来的 pending 节点只剩 `took:0`，所以历史子代理没有 Ctx）。列表行（`AgentRow`）在状态文字左边画细条 + 百分比（`agents-row-ctx`，接近满时错误色），悬停带 `contextLabel`；详情的 Context 统计格 = `43% · 8.1K / 1M`。它是会话的属性，子代理结束后仍显示（不像完成度估计）。**不读记录文件算**：记录文件里 assistant 消息的 `usage` 没有上下文窗口大小，算不出占用比例。
- **Activity 页**：数据来自面板本来就在读的子代理记录文件（`<名字>.jsonl`，同详情的"对话记录"，IPC `getTspSubagentRecord`；不新增 IPC、不读 omp 的内存状态）。`shared/tsp/agent-activity.ts`：助手消息里的 `toolCall` 块 = 工具调用（文字取 `intent`，没有就取参数里第一个有意义的 `command / path / file_path / pattern / query / url / task / description / id`）；`text` 块 = 回复（第一段、压成一行；空白不算）；`stopReason:"error"` 的助手消息 = 出错（`errorMessage`）；`toolResult` 且 `isError` = 出错（结果文字），并把对应那次调用（`toolCallId`）标成失败；时间取消息的 `completedAt`，没有取 `timestamp`（毫秒）。`mergeActivity` 把所有子代理合成一条按时间从新到旧的流（同一时间后面的子代理 / 后写的在前，条数上限 `ACTIVITY_MAX_ITEMS`），`filterActivity` 做 All / Errors / Responses / Tools（Tools 含失败的调用，Errors 只含 error）。omp 的 `irc`（子代理之间的消息）、`lifecycle`（开始 / 结束）两种活动 studio 没有：记录文件里没有可靠的位置，没做。
- **取数**（`use-agents-records.ts`，时间线页共用）：切到 Activity 或时间线页才读；每个子代理一份缓存，缓存键 = 状态 + 工具调用数（和详情重读记录的键相同：每多一次工具调用、运行 → 结束各读一次），只重读键变了的；子代理从列表里消失就丢缓存；响应过期（切任务 / 又来了新一轮）丢弃；某个子代理读失败时跳过它、其余照常，下一轮变化再试（不弹错：这页是汇总，单个读不到不是用户要处理的错）。运行中子代理的新活动在它下一次工具调用 / 结束时才出现（和详情的对话记录同样的节奏，不轮询文件）。
- **界面**：头部下面一条 `Tabs`（Agents 带个数 / Activity / 时间线），Activity 页 = 过滤页签 + 一行四列的活动流（时间 `HH:mm:ss`、子代理、种类、文字）；点一行回到 Agents 页并选中那个子代理（对应 omp 里 Activity 页 Enter 跳到该子代理）。页签状态在面板自己里，关闭面板后回到 Agents 页。
- **测试**：`test/tsp-agent-activity.test.ts`（按 omp 18.12.6 行格式构造的子代理记录文件，经 `parseSubagentMessages` 读：工具调用 / 回复 / 错误的解析、失败调用标记、合并顺序、上限、四种过滤）；`test/tsp-agent-hub.test.ts`（`agent-progress` 录制里的 `context` / `contextLabel`）；`test/agent-model.test.ts`（`agentContextPercent`）；e2e `test/e2e/tsp.e2e.ts` "子代理完成度"（行上的 Ctx、Activity 页的顺序 / 过滤 / 点行跳转，没有运行）。

### 时间线页（omp 19.4.5 实测，2026-12-05；spec §4.28）

omp 19.4 给声明了 `tray` 的宿主一张 Tape（每个子代理一条时间线），但声明 `tray` 会让 `/hub` 改开 Tape、后台驱动 Hub 失效（见下面「风险和限制」），所以 studio 不接 omp 的 Tape，用 Activity 页同一份子代理记录自己算（`shared/tsp/agent-timeline.ts`，读取 `use-agents-records.ts`，两页共用）。

- **实测记录里的时间**（真实 omp、临时 agent 目录，一个子代理在同一条消息里并行调 bash `sleep 4` 和 read）：助手消息有 `timestamp`（开始生成）和 `completedAt`（说完）；记录里另有 `custom` 条目 `tool_execution_start`（`startedAt`），和 `completedAt` 只差几毫秒，所以调用的开始直接取 `completedAt`，不读 custom 条目。`toolResult.timestamp` 是结果落盘的时刻：**并行的调用要等最慢的那个做完才一起落盘**（read 只要几毫秒，结果却和 4 秒的 bash 同一刻）；bash 的 `details.wallTimeMs` 是实际耗时，有它就按 开始 + `wallTimeMs` 算结束，没有（read 等）就只能取落盘时刻。
- **运行中**：发起调用的助手消息一说完就落盘（运行中每 0.7 秒拷一次记录看到的），结果没出来前这次调用就是"在跑"，画到现在；子代理已经不在跑却没结果的调用画成错误。
- **模型段**：发起调用那条消息的 `timestamp` → `completedAt` 画成最淡的"思考"段。不画的话一行里大多是空白：read 这类调用只有几毫秒，模型想的时间才是大头。
- **没有的**：omp Tape 里的"等审批"段、后台 bash 作业的行。子代理记录里看不出在等审批；后台作业不在子代理记录里。
- **测试**：`test/tsp-agent-timeline.test.ts`（按实测行格式构造：并行调用的结束、小轨、运行中 / 没跑完、出错、行排序、刻度）；e2e `test/e2e/tsp.e2e.ts` "子代理完成度"（时间线页的行、段的状态和先后、点行跳转、900 宽中英文不越界）。

### 风险和限制

- Hub 的 role / action / `dot` 取值都是 omp 自己的、不在 TSP 规范里：`agents.open`、`kill`、`revive`、`tab`、`omp.composer.focus`、`omp.composer.exit`、`focus:Main`、`dot: error / success`。判断都集中在 `shared/tsp/agent-hub.ts`，omp 改名时操作超时失败、走恢复；列表和记录不受影响。
- 聚焦模式期间过程区显示那个子代理的会话（omp 把聚焦的会话画在 main 里）；面板的"进入对话"成功后留在这个状态，由输入框上方的聚焦提示回主会话。插话期间的聚焦只有一两秒，面板压暗过程区、不让点。聚焦期间用户若按停止键（Esc）会退出聚焦（omp 的行为）。
- 驱动 Hub 会让 omp 的 `agents.open` 对应的 hud 状态瞬间变化（打开 / 关闭 Hub）；不碰主会话的消息和模型。
- `done` / `failed` 的子代理面板不提供聚焦（没测）；`pending` 的子代理 omp 的 Hub 里还没有，不提供聚焦（见「聚焦」）。
- 不在 hello 里声明 `tray`（omp 19.4）：声明后 `/hub` 打开的是 Tape 而不是 Agent Hub，没有子代理在跑时的聚焦 / 插话会超时（实测 omp 19.4.4，[tsp-real-omp-probes.md](tsp-real-omp-probes.md) §21）。时间线由 studio 自己画（见「时间线页」）。

### 测试

`test/tsp-agent-hub.test.ts`（纯函数，逐帧重放 `hub-steer.jsonl` 和 `hub-kill.jsonl`：列表 running → done、Hub 与聚焦的识别、事件和录制逐字相同）；`test/tsp-tree-order.test.ts`（全部录制逐条回放，打乱节点表插入顺序后各推导结果不变，见上面「列表顺序」）；`test/tsp-hub-driver.test.ts`（回放宿主：驱动发的事件必须和录制相同才放下一批帧，退出手势才放出"关 Hub / 退出聚焦"的帧；含恢复失败、不认识的名字、恢复运行中的子代理）；`test/tsp-subagent-file.test.ts`（记录文件读取、路径校验、`trimSubagentMessages`）；`test/agent-model.test.ts`；e2e `test/e2e/tsp.e2e.ts` "子代理面板"（假 omp 回放 `hub-steer.jsonl`：👥 点击被拦截、面板列出 Alpha / Beta、插话期间"正在发给 Beta"出现且 omp 的 Hub 一帧没画、事件序列和录制一致、输入框恢复）。
