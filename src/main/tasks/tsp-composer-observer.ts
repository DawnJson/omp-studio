// TSP 任务的输入框卡片派生状态：模型、思考强度、上下文、费用、待办阶段、自动压缩信息、会话开关和 `/slow`，
// 都从 omp 发来的文档里读（composer-state.ts、toggles.ts 等），换算成 TaskState 的字段；变了才请宿主发布。
// 任务运行时（tsp-runner.ts）每次文档变化调用 `observe`。
import type { ModelKey, ModelOption, TaskId, TaskState, TaskThinkingLevel } from "../../shared/ipc.ts";
import { liveSurfaces, type TspDocument } from "../../shared/tsp/document.ts";
import type { StatusNote } from "../../shared/tsp/status-notes.ts";
import type { CommandReply } from "../../shared/tsp/command-reply.ts";
import { deriveComposerInfo, isShownModelName, type TspComposerInfo } from "../../shared/tsp/composer-state.ts";
import { deriveContextCompaction } from "../../shared/tsp/context-compaction.ts";
import {
  applyToggleObservation,
  emptySessionToggles,
  parseToggleToast,
  type SessionToggles,
} from "../../shared/omp-output/toggles.ts";
import { toTaskThinkingLevel } from "../../shared/ui/new-task-default.ts";
import { log } from "../log/log.ts";
import { totalUsage, type SessionTotals, type SessionUsageAccumulator } from "../history/session-usage.ts";
import type { TaskRecord } from "./task-registry.ts";
import type { TspDocScans } from "./tsp-doc-scans.ts";

export interface TspComposerObserverHost {
  readonly taskId: TaskId;
  /** 任务记录（当前值）。 */
  record(): TaskRecord;
  /** 记进任务记录（宿主同时换掉它手里的记录）。 */
  persistRecord(patch: Partial<Omit<TaskRecord, "id">>): Promise<void>;
  /** 任务记录里的模型（构造时按目录解析好的）；没有为 null。 */
  ownModel(): ModelOption | null;
  /** 上次读到的模型目录。 */
  catalog(): ModelOption[];
  /** 启动缓存里上次的模型目录（只用来显示）：`catalog()` 还空着时按它认模型。 */
  knownModels(): ModelOption[];
  disposed(): boolean;
  /** 文档的扫描缓存（tsp-doc-scans.ts）。 */
  scans(document: TspDocument): TspDocScans;
  /** 当前会话文件的增量读取；还没有会话文件时为 null。 */
  readSessionFile(): Promise<{ usage: SessionUsageAccumulator } | null>;
  /** 状态变了，请发布。 */
  publish(): void;
}

export interface DerivedComposerState {
  model: ModelOption | null;
  thinkingLevel: TaskThinkingLevel | null;
  /** null = 还没读到输入框卡片。 */
  thinkingLevels: TaskThinkingLevel[] | null;
  fastEnabled: boolean;
  contextUsage: TaskState["contextUsage"];
  sessionUsage: TaskState["sessionUsage"];
}

function sameKey(a: ModelKey, b: ModelKey): boolean {
  return a.provider === b.provider && a.modelId === b.modelId;
}

/** 这个模型能选的思考强度（目录里的 efforts 加 auto、off）；目录没给或模型不支持思考时为空。 */
function catalogLevelsOf(model: ModelOption): TaskThinkingLevel[] {
  if (!model.thinkingEfforts) return [];
  return ["auto", "off", ...model.thinkingEfforts];
}

export class TspComposerObserver {
  readonly #host: TspComposerObserverHost;
  /** 输入框卡片上最后一次读到的值（输入框被提问/审批换掉的那几帧沿用）。 */
  #composer: TspComposerInfo = {
    modelName: null,
    effort: null,
    context: null,
    cost: null,
    subagentCost: null,
    aiCredits: null,
    fast: false,
  };
  #derived: DerivedComposerState = {
    model: null,
    thinkingLevel: null,
    thinkingLevels: null,
    contextUsage: null,
    sessionUsage: null,
    fastEnabled: false,
  };
  /** 刚在选择器里选的模型：目录里有重名的显示名时以它为准。 */
  chosenKey: ModelKey | null = null;
  /** 会话文件里当前分支上最后切到的模型（`#readTotals` 读）：没有刚选的时，重名靠它认 provider。 */
  #sessionModel: ModelKey | null = null;
  /**
   * 切思考强度时实际转过一圈看到的档位（`provider/model-id` → 档位）：omp 的循环才是这个模型真能选的，比目录里的 efforts 准
   * （目录可能认错同名模型、比 omp 的发现结果旧）；有就用它。
   */
  #observedLevels = new Map<string, TaskThinkingLevel[]>();
  /** `#persistModelChoice` 的合并状态：正在写、写的时候值是否又变了。 */
  #persistingChoice = false;
  #choiceDirty = false;
  /** `/slow` 的状态：omp 没有状态节点，按回话记；一开始未知，当关。 */
  #slowEnabled = false;
  /** 会话开关（/skillful 等）：按 omp 的回话记（parseToggleToast），用户在输入框里自己敲的命令也同步；null 项 = 本会话没动过。 */
  #toggles: SessionToggles = emptySessionToggles();
  /** 上一次读到的回话（TspDocScans 的缓存数组，没变时是同一个；shared/tsp/command-reply.ts）：只读新出现的那些。 */
  #replies: readonly CommandReply[] = [];
  /** 已读过的状态行（`DocSurface.statusNotes` 里的对象；omp 原地换文字时那一条换成新对象，也算新的；toast 节点下一帧就没了，所以两条路都读）。 */
  #seenNotes = new WeakSet<StatusNote>();
  /** 文档里 HUD 待办节点换算出的阶段（todos.ts）；变了才发布。 */
  #todoPhases: TaskState["todoPhases"] = [];
  /** 输入框卡片上上下文 meter 里 omp 给的自动压缩信息（context-compaction.ts）；变了才发布。 */
  #contextCompaction: TaskState["contextCompaction"] = null;
  /** 会话文件里的 token 分项和请求数（见 #sessionUsageFor）。 */
  #totals: SessionTotals | null = null;
  /** `#refreshTotals` 的合并状态：正在读、读的时候是否又来了请求。 */
  #totalsReading = false;
  #totalsDirty = false;

  constructor(host: TspComposerObserverHost) {
    this.#host = host;
  }

  /** 输入框卡片上最后一次读到的值。 */
  get info(): TspComposerInfo {
    return this.#composer;
  }

  get derived(): DerivedComposerState {
    return this.#derived;
  }

  get todoPhases(): TaskState["todoPhases"] {
    return this.#todoPhases;
  }

  get contextCompaction(): TaskState["contextCompaction"] {
    return this.#contextCompaction;
  }

  get toggles(): SessionToggles {
    return this.#toggles;
  }

  get slowEnabled(): boolean {
    return this.#slowEnabled;
  }

  /** `/slow on|off` 的 toast 确认之后记下状态（发布由调用方做）。 */
  setSlowEnabled(enabled: boolean): void {
    this.#slowEnabled = enabled;
  }

  /** 切思考强度时转满一圈看到的档位：记成当前模型的档位并重算（变了会发布）。 */
  setObservedThinkingLevels(levels: TaskThinkingLevel[]): void {
    const model = this.#derived.model;
    if (model === null) return;
    this.#observedLevels.set(`${model.key.provider}/${model.key.modelId}`, levels);
    this.#derive();
  }

  /** 新进程：开关是会话（进程）级的，从配置默认值开始。 */
  resetSession(): void {
    this.#toggles = emptySessionToggles();
    this.#replies = [];
    this.#seenNotes = new WeakSet();
  }

  /** 文档变化：先读输入框卡片（`syncComposer`），再读 omp 新的回话（`#syncToggles`）。 */
  observe(document: TspDocument): void {
    this.syncComposer(document);
    this.#syncToggles(document);
  }

  /**
   * omp 显示的模型名 → 模型：重名时先取刚选的、再取会话文件里当前的、再取记录里的，最后取目录里第一个；
   * 目录里没有时用名字造一个只显示用的。
   * 目录还没读到（任务刚起来，服务进程的目录要一两秒）时先按启动缓存里上次的目录认，不然这段时间胶囊上没有思考档位。
   */
  #resolveModel(name: string): ModelOption {
    const live = this.#host.catalog();
    const catalog = live.length > 0 ? live : this.#host.knownModels();
    const candidates = catalog.filter((option) => isShownModelName(option.name, name));
    const own = this.#host.ownModel();
    if (own && isShownModelName(own.name, name) && !candidates.some((option) => sameKey(option.key, own.key)))
      candidates.push(own);
    const preferred = [this.chosenKey, this.#sessionModel, this.#host.record().model];
    for (const key of preferred) {
      const hit = key && candidates.find((option) => sameKey(option.key, key));
      if (hit) return hit;
    }
    return (
      candidates[0] ?? {
        key: { provider: "", modelId: name },
        name,
        contextWindow: null,
        reasoning: false,
        acceptsImages: false,
        maxTokens: null,
        thinkingEfforts: null,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        intelligence: null,
        catalogTps: null,
      }
    );
  }

  /**
   * 文档变化时读 omp 新的回话（18.x 的 toast、19.x 的 notice 行，shared/tsp/command-reply.ts）：认得出的开关状态
   * （parseToggleToast）合进 `#toggles`（包括用户自己在输入框里敲的 `/skillful` 等）；变了才发布。
   * `/slow` 的状态也在这里记（omp 没有慢速模式的状态节点）。重复读到同一句没有副作用（合并幂等）。
   */
  #syncToggles(document: TspDocument): void {
    const replies = this.#host.scans(document).replies;
    const notes = [...liveSurfaces(document)].flatMap((surface) => surface.statusNotes);
    const freshNotes = notes.filter((note) => !this.#seenNotes.has(note));
    for (const note of freshNotes) this.#seenNotes.add(note);
    const fresh = freshNotes.map((note) => note.text);
    if (replies !== this.#replies) {
      const seen = new Set(this.#replies.map((reply) => reply.key));
      for (const reply of replies) if (!seen.has(reply.key)) fresh.push(reply.text);
      this.#replies = replies;
    }
    let next = this.#toggles;
    let changed = false;
    for (const text of fresh) {
      const observation = parseToggleToast(text);
      if (observation === null) continue;
      if (observation.name === "slow") {
        if (this.#slowEnabled !== observation.on) {
          this.#slowEnabled = observation.on;
          changed = true;
        }
        continue;
      }
      next = applyToggleObservation(next, observation);
    }
    if (next !== this.#toggles) {
      this.#toggles = next;
      changed = true;
    }
    if (changed) this.#host.publish();
  }

  /**
   * 本会话用量：费用是 omp 输入框卡片上的值；token 分项和请求数 omp 的 TSP 卡片不给，从会话文件读（`#refreshTotals`）。
   * 读到之前 token 是 0。不用 stats.db 的 session_rollup：它只在 `omp stats` 运行时才同步，
   * 对正在进行的会话是旧的；会话信息对话框里才用它（session-info/session-stats.ts）。
   */
  #sessionUsageFor({ cost, subagentCost, aiCredits }: TspComposerInfo): TaskState["sessionUsage"] {
    if (cost === null) return null;
    const totals = this.#totals;
    return {
      tokens: totals?.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      cost,
      subagentCost: subagentCost ?? 0,
      premiumRequests: 0,
      ...(aiCredits !== null && { aiCredits }),
      ...(totals && { requests: totals.requests, wholeTokens: totals.wholeTokens }),
    };
  }

  /**
   * 读会话文件里的 token 和请求数；读失败只记日志（费用照常显示，token 保持上一次的值）。
   * 同一任务同时只读一次：读的时候又来的请求合并成这次读完后再读一次（文件在读的过程中可能又被 omp 追加或重写）。
   */
  async #refreshTotals(): Promise<void> {
    if (this.#totalsReading) {
      this.#totalsDirty = true;
      return;
    }
    this.#totalsReading = true;
    try {
      do {
        this.#totalsDirty = false;
        await this.#readTotals();
      } while (this.#totalsDirty && !this.#host.disposed());
    } finally {
      this.#totalsReading = false;
    }
  }

  async #readTotals(): Promise<void> {
    try {
      const session = await this.#host.readSessionFile();
      if (session === null || this.#host.disposed()) return;
      const totals = totalUsage(session.usage.summary());
      const sessionModel = session.usage.currentModel();
      const sameModel =
        sessionModel === null || this.#sessionModel === null
          ? sessionModel === this.#sessionModel
          : sameKey(sessionModel, this.#sessionModel);
      if (sameModel && JSON.stringify(totals) === JSON.stringify(this.#totals)) return;
      this.#totals = totals;
      this.#sessionModel = sessionModel;
      this.#derive();
    } catch (error) {
      log.warn("reading the session file for token totals failed", {
        taskId: this.#host.taskId,
        message: String(error),
      });
    }
  }

  /** 文档变化时调用：把输入框卡片上的模型名、思考强度、上下文、费用换算成 TaskState 的字段；变了才发布。 */
  syncComposer(document: TspDocument): void {
    // 待办 HUD 没变时缓存给同一个数组，不用再比内容。
    const todoPhases = this.#host.scans(document).todoPhases;
    if (todoPhases !== this.#todoPhases) {
      const changed = JSON.stringify(todoPhases) !== JSON.stringify(this.#todoPhases);
      this.#todoPhases = todoPhases;
      if (changed) this.#host.publish();
    }
    // 输入框被提问 / 审批换掉的那几帧（undefined）沿用上一次的值。
    const compaction = deriveContextCompaction(document);
    if (compaction !== undefined && JSON.stringify(compaction) !== JSON.stringify(this.#contextCompaction)) {
      this.#contextCompaction = compaction;
      this.#host.publish();
    }
    const info = deriveComposerInfo(document);
    if (!info) return; // 输入框被提问/审批换掉的那几帧：保留上一次的值
    const previous = this.#composer;
    const composer: TspComposerInfo = {
      modelName: info.modelName ?? previous.modelName,
      effort: info.effort ?? previous.effort,
      context: info.context ?? previous.context,
      cost: info.cost ?? previous.cost,
      subagentCost: info.subagentCost ?? previous.subagentCost,
      aiCredits: info.aiCredits ?? previous.aiCredits,
      fast: info.fast,
    };
    this.#composer = composer;
    // 费用或上下文用量变了 = 又结束了一次请求：会话文件里的 token 分项和请求数也该重读（见 #refreshTotals）。
    // 不能只看费用：费用读不出来（omp 改了写法）或一直是 0 时，token 分项会永远停在 0。
    // 模型名变了 = 切了模型（omp 往会话文件记了 model_change）：重读认出是哪一家。
    if (
      composer.cost !== previous.cost ||
      composer.context?.tokens !== previous.context?.tokens ||
      composer.modelName !== previous.modelName
    )
      void this.#refreshTotals();
    this.#derive();
  }

  /** 按输入框卡片上最后读到的值、会话文件里的用量和模型算 TaskState 的字段；变了才发布。 */
  #derive(): void {
    const composer = this.#composer;
    const model = composer.modelName === null ? null : this.#resolveModel(composer.modelName);
    // auto（omp 每轮按模型自选）也是任务的一档：照实显示、照实记进任务记录（下次 `--thinking auto`）。
    const thinkingLevel = toTaskThinkingLevel(composer.effort);
    const window = composer.context?.contextWindow ?? model?.contextWindow ?? null;
    const contextUsage =
      composer.context && window !== null
        ? {
            tokens: composer.context.tokens ?? Math.round((composer.context.percent / 100) * window),
            contextWindow: window,
            percent: composer.context.percent,
          }
        : null;
    const next: DerivedComposerState = {
      model,
      thinkingLevel,
      thinkingLevels:
        model === null
          ? null
          : (this.#observedLevels.get(`${model.key.provider}/${model.key.modelId}`) ?? catalogLevelsOf(model)),
      contextUsage,
      sessionUsage: this.#sessionUsageFor(composer),
      fastEnabled: composer.fast,
    };
    const changed = JSON.stringify(next) !== JSON.stringify(this.#derived);
    this.#derived = next;
    if (changed) this.#host.publish();
    void this.#persistModelChoice();
  }

  /**
   * 把当前模型和思考强度记进任务记录（下次 `--resume` 起来用）。只记目录里确有、且不会认错的模型：
   * 显示用的占位（provider 为空）和目录里重名、又没有明确选择或会话文件佐证的不记（记错 provider 会让下次 `--model` 指到别家）。
   * 同一时间只写一次；写的时候又变了（常见：先只记了思考强度，写的过程中会话文件读完、认出了是哪一家）就写完再按最新的值补一次，
   * 不能直接丢掉：之后输入框不再变化时就没有下一次了，记录里一直缺模型（Windows CI 上偶发，v0.8.5）。
   */
  async #persistModelChoice(): Promise<void> {
    if (this.#persistingChoice) {
      this.#choiceDirty = true;
      return;
    }
    this.#persistingChoice = true;
    try {
      do {
        this.#choiceDirty = false;
        if (this.#host.disposed()) return;
        const patch = this.#modelChoicePatch();
        if (patch === null) continue;
        try {
          await this.#host.persistRecord(patch);
        } catch (error) {
          log.warn(`task ${this.#host.taskId} persisting the model choice failed`, { message: String(error) });
        }
      } while (this.#choiceDirty);
    } finally {
      this.#persistingChoice = false;
    }
  }

  #modelChoicePatch(): Partial<Omit<TaskRecord, "id">> | null {
    const { model, thinkingLevel } = this.#derived;
    const record = this.#host.record();
    const patch: Partial<Omit<TaskRecord, "id">> = {};
    // 先做便宜的比较：模型和记录里的一样（绝大多数消息）就不用去目录里数重名。
    if (
      model !== null &&
      model.key.provider !== "" &&
      !(record.model && sameKey(model.key, record.model)) &&
      ((this.chosenKey !== null && sameKey(model.key, this.chosenKey)) ||
        (this.#sessionModel !== null && sameKey(model.key, this.#sessionModel)) ||
        this.#host.catalog().filter((option) => option.name === model.name).length === 1)
    )
      patch.model = model.key;
    if (thinkingLevel !== null && thinkingLevel !== record.thinkingLevel) patch.thinkingLevel = thinkingLevel;
    return Object.keys(patch).length === 0 ? null : patch;
  }
}
