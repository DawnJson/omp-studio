# 会话开关菜单与模型预设（S4）

输入框工具行的"会话开关"菜单，加模型选择器里的"预设"一节。界面规格见 spec §4.14（"会话开关菜单与模型预设"）。实测 omp 18.12.5（2026-10-21，临时 `PI_CODING_AGENT_DIR`，`deepseek/deepseek-v4-flash`）。

## 命令面

| 命令 | 实测（TSP 状态 toast 原文） | studio 发的命令 |
|---|---|---|
| `/skillful` | 不带参数 = **切换**："Skill listing disabled for this session."；`/skillful status` → "Skill listing: on." | `/skillful on\|off` |
| `/extended-context` | 切换："Extended context enabled."；`status` → "Extended context is off." | `/extended-context on\|off`（omp settings.md、models.md） |
| `/computer` | 切换："Computer use enabled for this session. Computer use: enabled · prelude: active · …"；`status` → "Computer use: disabled · …" | `/computer on\|off`（computer-use.md） |
| `/advisor` | 切换："Advisor enabled."；`/advisor status` 在 TSP 里开弹窗，所以只用开关命令自己的 toast | `/advisor on\|off`（advisor-watchdog.md） |
| `/browser` | "Browser mode: visible"；`/browser status` → usage 文字（不是状态查询） | `/browser visible\|headless` |
| `/prewalk` | "prewalk: Prewalk: target … already matches …; nothing to switch."；`/prewalk status` → usage 文字 | 模型选择器的 Prewalk 一行：`/prewalk`（arm）、`/prewalk restart`、`/prewalk off`；斜杠 `/prewalk` 不带参数直接 arm，`/prewalk status` 打开模型选择器 |
| `/fast` `/slow` | 不支持的模型：`/fast` → "…no service-tier control…"、`/slow` → "The current model has no slow mode: …" | 只在模型选择器里（`SpeedToggle`，`setTaskFastMode` / `setTaskSlowMode`），不在会话开关菜单 |
| `/modelpreset` | 无预设时 "No model presets saved. …" | `/modelpreset save\|switch\|delete <名字>`、`/modelpreset clear` |

**没有实测、按 omp 文档 / 对称措辞推断的**：各开关"关"那一半的措辞、`/browser headless` 的 toast、`/prewalk restart|off` 的 toast、`/modelpreset save|switch|delete` 的结果文字。所以 `parseToggleToast` 的动词表同时接受 `enabled|disabled|on|off`，措辞小改也能认；认不出返回 null，界面把 omp 原文弹成 toast，不吞。`fixtures/tsp/status-toggles.jsonl` 里只有 `Browser mode: headless` 是推断的，其余 toast 原文来自 `tsp-slash-overlays` / `tsp-status-subcommands` 实录；`send` 的文字改成了显式 `on/off`（录制里是不带参数的切换），帧结构照录制。

**`/modelpreset switch` 不是只对本会话生效**（omp 19.6.1 源码）：它只写配置 `modelPreset: <名字>`（新会话的默认预设），同时切换当前会话，不再改写 `modelRoles`；`/modelpreset clear` 去掉 `modelPreset`。新会话的默认模型 = `modelPresets[modelPreset].modelRoles.default`（预设里列出的角色盖过 `modelRoles`，值为 `null` 去掉该角色），否则 `modelRoles.default`；思考强度 = 预设的 `defaultThinkingLevel`，否则全局的；`modelPreset` 指着不存在的预设时忽略。`omp config list --json` 不套预设，所以 studio 读默认模型和角色表时自己套（`model-defaults.ts` 的 `effectiveModelConfig`），`modelPreset` 也在服务进程重读默认模型的监听项里。`save` 只写全局配置里那一项。预设应用后重读配置快照并关闭选择器。

## 回话的形式（omp 19.6.1 实测，2026-12-14，临时 `PI_CODING_AGENT_DIR`、`--no-session`）

omp 19 的 `showStatus` 按调用方给的 kind 选形式：默认（大部分命令）是 main 里一行 `row role=omp.notice.info`（info 图标 + text），**一直留在对话里**、每次一个新 id；`kind: receipt` 或带按钮的才还是 toast（`omp.toast.status`，tone success）；`kind: hint` 是 info toast；`kind: state` 在 TSP 里什么都不发。拒绝和出错是 `omp.notice.warning|error` 行（18.14 起）。上表的文字 19.6.1 没变。studio 只在 `shared/tsp/command-reply.ts` 一处认这些节点（`commandReplies` / `replyMark` / `freshReplies`，按节点 key 判新旧），`scripts/check.ts` 的 `omp-reply-role` 拦别处直接认 toast / notice（#38：只认 toast 的代码在 19 上全部超时，顾问开关打不开也关不掉）。

| 命令 | omp 19.6.1 的回应 | studio 的成功判据 |
|---|---|---|
| 会话开关、`/slow` | info 行（"Advisor enabled." …） | 认得出的回话 |
| `/advisor on`，advisor 角色没有能用的模型 | info 行 "Advisor setting enabled, but no model is assigned to the 'advisor' role."，设置已经开了 | 算"开"，原文另弹 toast（`toggleReplyHasCaveat`） |
| `/modelpreset save\|switch\|clear\|delete` | 成功不说话（改了配置，`kind: state`）；失败 warning 行（"Preset "x" not applied: …"、没 key 时 switch / clear 都是这种） | `runQuietCommand` 静默算成功，warning 原文报错；18.x 成功的 toast 按 `MODEL_PRESET_DONE` 认 |
| `/todo append\|start\|done\|rm` | 成功不说话，只改 HUD 待办；匹配不到是 error 行 | HUD 待办变了（`runTodoCommand`） |
| `/goal pause\|resume` | 成功不说话，事实行图标换成 pause / goal | 目标状态变成预期（`goal`） |
| `/goal <文字>` 已有目标、`/plan` 时 `/goal` | info / warning 行（"Goal mode is already active…"、"Exit plan mode first."） | 原文报错 |
| `/jobs kill <id>` | info 行（未知 id 是 "No running background job with id …"） | info 行原文返回给界面弹出，不当成功吞掉 |
| `/fast on` | 无回话时看输入框模型名后的闪电 | 回话或闪电（`setFastMode`） |

录制 `fixtures/tsp/status-replies-19.jsonl`（扮演终端的一次性脚本，不调模型）；`test/task-tsp.test.ts` 回放它走一遍上表，`test/command-replies-real-omp.test.ts`（`STUDIO_REAL_OMP=1`）对 PATH 上的真实 omp 跑同一组命令，升级托管 omp 前跑。

## 数据流

```
omp（任务进程）──回话（toast / notice 行）──▶ TspRunner.#syncToggles ──parseToggleToast──▶ TaskState.sessionToggles ──▶ SessionTogglesMenu
                                       ▲（每次文档变化，读 statusNotes + commandReplies）
菜单 / 斜杠命令 ──runTaskCommand(TaskCommand)──▶ 主进程拼 `/命令` 文本 ──▶ TspRunner.runSessionCommand（send 事件）
```

- 状态来源只有 omp 的回话：用户自己敲 `/skillful` 也会同步。两条读取路径都要读：`DocSurface.statusNotes`（只记 18.x toast `add` 的那一帧，见 `tsp-migration.md` 状态行一节）和仍在文档里的回话（`commandReplies`：18.x 会复用同一个 toast 节点 `set` 换文字，key 带文字；19.x 的 notice 行 key 是节点 id）。重复读到同一句没有副作用（合并幂等）。
- 顾问模型一行的图标按钮打开模型选择器的角色范围、只列 advisor：顾问用 `modelRoles.advisor` 的模型，开关只管开不开（#38，所有者让自定，2026-12-14）。
- `TaskState.sessionToggles`：`{skillful, extendedContext, computer, advisor, browser, prewalk}`，`null` = 本会话没动过。新进程（任务重启、重开会话）清零。
- **哪些开关写 omp 配置**（omp 18.12.6 实测）：`/extended-context on` 往 agent 目录 `config.yml` 写 `extendedContext: true`，`/browser headless` 写 `browser.headless: true`；`/skillful`、`/computer`、`/advisor` 不写配置，重开会话后回到配置默认值（对话上下文还在）。所以界面上这两项不标"本会话"、改完重读配置快照（`SAVED_TO_CONFIG`，`shared/omp-output/toggles.ts`），说明写"写进 omp 配置"。`/slow` 的状态顺便在同一处记进 `#slowEnabled`（用户自己敲也同步）；`/fast` 的状态从输入框卡片读（`composer-state`）。
- 初始值 = 配置默认值：渲染进程用设置页同一份快照（`omp config list --json`）的 `skillful`、`extendedContext`、`computer.enabled`、`advisor.enabled`、`browser.headless`、`prewalk.enabled` 补"没动过"的开关（`toggleDefaults` / `toggleView`），和默认不同时画圆点；读不到快照时按关显示、不画圆点。不在主进程再起一个 `omp config list`：快照现成、设置页刷新时跟着更新。
- `/computer on`（菜单或斜杠）必须先确认（仓库所有者定，2026-10-21）：确认页在菜单里就地换出，取消不发命令。
- 回话怎么显示（`runToggleCommand`）：菜单和模型选择器里点的，认得出的状态 toast 只更新控件，认不出的原文弹 toast（Prewalk 一行另把回话写在按钮下面）；斜杠命令直接执行的（`/skillful on`、`/browser headless`、`/prewalk`、`/modelpreset switch …`）回话**总是**弹 toast，因为输入框里看不到任何变化，不弹就像没反应。
- `/prewalk` 不带参数直接启用，和终端一致（所有者定，2026-11-12）。

## 代码

- `src/shared/tsp/command-reply.ts`：omp 回话的唯一读取口；`test/command-reply.test.ts`（19.6.1 录制逐条命令）。
- `src/shared/omp-output/toggles.ts`：`parseToggleToast`、`applyToggleObservation`、`toggleDefaults`、`toggleView`、`listModelPresets`、`presetNameUsable`（新名字，save）、`presetRefUsable`（已有名字，switch / delete）。纯函数，`test/session-toggles.test.ts`（全部实录原文 + 状态 toast 回放）。
- **`/modelpreset` 名字（omp 18.12.5 实测）**：命令把参数按空白切开、再用单个空格拼回名字，所以 `switch my preset` 成功，名字里的连续空格找不到；`save` 另外校验 `^[a-zA-Z][\w-]*$`，`delete` 同 `switch` 不校验。所以 switch / delete 接受"单个空格隔开的词"，save 只收规范名字。
- `src/shared/omp-output/index.ts`：`TaskCommand` 的 `toggle` / `browserMode` / `prewalk` / `modelPreset` 成员和文本映射。
- `src/main/tasks/tsp-composer-observer.ts`：`#syncToggles`、`#toggles`；`test/task-tsp.test.ts` "会话开关"用 fake-tsp-omp 回放 `fixtures/tsp/status-toggles.jsonl`。
- `src/renderer/src/features/session-toggles/`：`SessionTogglesMenu`、`ToggleRow`、`PresetSection`（ModelPicker 里）、`toggle-slash.ts`（斜杠参数判定，`test/toggle-slash.test.ts`）、`toggle-actions.ts`、`toggle-bus.ts`（斜杠命令请求打开菜单）、`toggles-slash.ts`（命令表里的行）。
- e2e：`test/e2e/session-toggles.e2e.ts`（fake-tsp-omp 回放；`getOmpConfig` 在主进程里被替换成固定的配置默认值）。
- 界面控件：会话开关浮层用 `ui/Switch` / `ui/Segmented` / `ui/Badge`（"本会话"，testid `toggle-<name>-session`）；"电脑操作"确认是 `Popover kind="confirm"`。模型选择器里 Prewalk 一行是三个按钮（启用 / 重来 / 停用：不写"关闭"，免得和对话框"关闭"同字不同义），预设是 `ui/Select`（选一项即应用，testid `model-preset-select`；命名保存时换成 `ui/TextField` + 取消 / 保存）。
