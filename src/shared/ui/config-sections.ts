// "高级"页和搜索结果的分门别类：大类（目录第一层）→ 小节（小标题）。按用户要改的那件事归，不按 key 的前缀：
// `providers.cacheRetention` 在"Provider 与账号 → 提示词缓存"，`providers.fetch` 在"集成 → 网页搜索与读取"。
// 隐藏与否仍由 config-groups 的 groupOf 决定；这个版本的 omp 还不认识的新键落进它 groupOf 那一组同名大类的"其他"小节。
import type { OmpConfigItem } from "../ipc.ts";
import { groupOf } from "./config-groups.ts";

const configCategories = [
  "models",
  "providers",
  "tools",
  "files",
  "exec",
  "context",
  "memory",
  "agents",
  "behavior",
  "integrations",
  "voice",
  "other",
] as const;
export type ConfigCategory = (typeof configCategories)[number];

/** 匹配：键完全相等，或以 `<匹配串>.` 开头（同 config-groups）。 */
type Matcher = string;

/** [大类, 小节, 匹配]：从上往下第一条命中的算数，所以具体的写在前面（`tools.approvalMode` 先于 `tools`）。小节按这里的顺序排。 */
const rules: readonly (readonly [ConfigCategory, string, readonly Matcher[]])[] = [
  [
    "models",
    "roles",
    [
      "modelRoles",
      "modelRoleStorage",
      "modelPreset",
      "modelPresets",
      "modelTags",
      "modelProviderOrder",
      "cycleOrder",
      "enabledModels",
      "defaultThinkingLevel",
    ],
  ],
  [
    "models",
    "thinking",
    [
      "hideThinkingBlock",
      "expandThinkingBlocks",
      "proseOnlyThinking",
      "omitThinking",
      "externalThinking",
      "thinkingProgressUpdates",
      "thinkingTitles",
      "thinkingBudgets",
      "providers.autoThinkingMaxEffort",
    ],
  ],
  [
    "models",
    "prompt",
    ["includeModelInPrompt", "includeWorkspaceTree", "personality", "systemPromptTemplates", "textVerbosity"],
  ],
  ["models", "sampling", ["temperature", "topP", "topK", "minP", "presencePenalty", "repetitionPenalty"]],
  ["models", "retry", ["retry", "providers.anthropic.serverSideFallback"]],
  ["models", "loopGuard", ["model.loopGuard", "model.toolCallLoopGuard", "features.unexpectedStopDetection"]],
  ["models", "prewalk", ["prewalk"]],
  ["models", "advisor", ["advisor", "tier.advisor"]],
  ["models", "images", ["images"]],
  ["models", "auxiliary", ["judgment", "models"]],
  [
    "integrations",
    "web",
    [
      "exa",
      "searxng",
      "fetch",
      "web_search",
      "providers.webSearchTimeoutSeconds",
      "providers.openaiExternalWebAccess",
      "providers.fetch",
      "providers.webSearchProviderChoice",
      "providers.webKeyless",
    ],
  ],
  ["providers", "tier", ["tier", "providers.fireworksTier"]],
  [
    "providers",
    "cache",
    [
      "providers.cacheRetention",
      "providers.cacheWarming",
      "providers.cacheWarmingStrategy",
      "providers.cacheWarmingCompactPercent",
      "providers.cacheWarmingCompactTokens",
      "providers.anthropic.cacheKeepalive",
    ],
  ],
  [
    "providers",
    "privacy",
    ["providers.anthropic.dumpRefusals", "providers.muse-code.storeResponses", "providers.openai-codex.daybreak"],
  ],
  ["providers", "resets", ["usage", "codexResets", "claudeResets"]],
  ["providers", "accounts", ["auth", "enabledProviders", "disabledProviders"]],
  ["providers", "tinyModel", ["providers.tinyModelDevice", "providers.tinyModelDtype"]],
  ["providers", "connection", ["providers", "provider"]],
  [
    "tools",
    "approval",
    [
      "tools.approvalMode",
      "tools.approval",
      "tools.approvalKeys",
      "tools.textToolCalls",
      "tools.textToolCallModels",
      "tools.restrictedFolders",
      "toolInterceptor",
      "bashInterceptor",
      "bash.patterns",
      "bash.allowCompoundCommands",
      "bash.allowedEnvVars",
      "bash.gitGuard",
      "secrets",
    ],
  ],
  [
    "tools",
    "available",
    [
      "bash.enabled",
      "generate_image.enabled",
      "todo.enabled",
      "glob.enabled",
      "grep.enabled",
      "astGrep.enabled",
      "astEdit.enabled",
      "find.enabled",
      "act.enabled",
      "debug.enabled",
      "launch.enabled",
      "speechgen.enabled",
      "computer.enabled",
      "ratchet.enabled",
      "archive.enabled",
      "commit.enabled",
      "checkpoint.enabled",
      "vault.enabled",
      "github.enabled",
      "gitlab.enabled",
      "security.enabled",
      "ask.enabled",
    ],
  ],
  [
    "tools",
    "discovery",
    [
      "tools.format",
      "tools.intentTracing",
      "tools.abortOnFabricatedResult",
      "tools.commands",
      "tools.commandDocs",
      "tools.commandInline",
      "tools.commandNotices",
      "inlineToolDescriptors",
    ],
  ],
  [
    "tools",
    "output",
    [
      "tools.artifactSpillThreshold",
      "tools.artifactTailBytes",
      "tools.artifactHeadBytes",
      "tools.artifactTailLines",
      "tools.artifactMaxBytes",
      "tools.outputMaxColumns",
      "tools.maxTimeout",
    ],
  ],
  ["tools", "todo", ["todo", "tasks"]],
  ["tools", "search", ["grep", "find"]],
  ["tools", "jobs", ["async", "launch", "wait"]],
  ["tools", "computer", ["computer", "tools.agentCursorStyle"]],
  ["tools", "forge", ["github", "gitlab", "commit"]],
  ["tools", "binary", ["disassembler", "ida", "ghidra", "binja"]],
  ["tools", "experimental", ["spotlight", "dev.perfSampling"]],
  ["files", "edit", ["edit"]],
  ["files", "read", ["read", "readLineNumbers"]],
  ["files", "lsp", ["lsp"]],
  ["exec", "bash", ["bash", "shellPath", "shellCommandPrefix", "ssh"]],
  ["exec", "minimizer", ["shellMinimizer"]],
  ["exec", "eval", ["eval", "python"]],
  ["context", "sources", ["contextFiles", "workspace", "skillful", "extendedContext", "contextPromotion", "context"]],
  ["context", "compaction", ["compaction", "branchSummary"]],
  ["context", "snapcompact", ["snapcompact"]],
  ["context", "ttsr", ["ttsr"]],
  ["memory", "local", ["memories"]],
  ["memory", "mnemopi", ["mnemopi"]],
  ["memory", "hindsight", ["hindsight"]],
  ["memory", "sharpshooter", ["sharpshooter"]],
  ["memory", "autolearn", ["autolearn"]],
  [
    "agents",
    "overrides",
    [
      "task.agentModelOverrides",
      "task.agentSoftRequestBudget",
      "task.agentServiceTierOverrides",
      "task.agentCompactionThresholdOverrides",
      "task.agentCacheRetentionOverrides",
      "task.agentAccountPools",
      "task.agentPrewalk",
      "task.agentPrewalkAuto",
      "task.agentMcp",
      "task.agentAdvisor",
      "task.maxEffortByModel",
      "task.disabledAgents",
    ],
  ],
  ["agents", "isolation", ["task.isolation", "isolation", "worktree", "ovnfs"]],
  ["agents", "subagents", ["task"]],
  ["agents", "modes", ["plan", "goal"]],
  ["agents", "titles", ["title"]],
  ["agents", "skills", ["skills", "commands"]],
  ["behavior", "messages", ["steeringMode", "followUpMode", "interruptMode", "steeringTarget", "tui.reactions", "btw"]],
  ["behavior", "prompts", ["ask", "completion", "error", "recap", "pty"]],
  ["behavior", "loop", ["loop"]],
  ["behavior", "magic", ["magicKeywords"]],
  ["behavior", "session", ["session", "git", "power"]],
  ["integrations", "mcp", ["mcp"]],
  ["integrations", "browser", ["browser"]],
  [
    "integrations",
    "extensions",
    ["extensions", "enabledExtensions", "disabledExtensions", "extensionHandlers", "extensionRenderers", "plugins"],
  ],
  ["integrations", "sharing", ["collab", "share", "stream"]],
  ["voice", "stt", ["stt"]],
  ["voice", "speech", ["speech"]],
  ["voice", "tts", ["tts"]],
  ["voice", "live", ["live"]],
  ["other", "storage", ["gc"]],
  ["other", "diagnostics", ["telemetry", "dev"]],
];

/** 每个大类的小节，按 rules 的顺序；"" 是"其他"（认不出的键），排在最后。 */
const configSections: ReadonlyMap<ConfigCategory, readonly string[]> = new Map(
  configCategories.map((category) => [
    category,
    [...new Set(rules.filter(([inCategory]) => inCategory === category).map(([, section]) => section)), ""],
  ]),
);

function matches(key: string, matcher: Matcher): boolean {
  return key === matcher || key.startsWith(`${matcher}.`);
}

export interface ConfigPlace {
  category: ConfigCategory;
  /** "" = 这个大类的"其他"。 */
  section: string;
}

/** 这一项放在哪；终端专用（不显示）的返回 null。 */
export function placeOf(key: string): ConfigPlace | null {
  const group = groupOf(key);
  if (group === null) return null;
  for (const [category, section, matchers] of rules)
    if (matchers.some((matcher) => matches(key, matcher))) return { category, section };
  return { category: group, section: "" };
}

/** 按大类 → 小节归类可见的项；小节内保持 omp 给出的顺序。没有项的大类、小节不出现。 */
export function placeConfigItems(items: readonly OmpConfigItem[]): Map<ConfigCategory, Map<string, OmpConfigItem[]>> {
  const byCategory = new Map<ConfigCategory, Map<string, OmpConfigItem[]>>();
  for (const item of items) {
    const place = placeOf(item.key);
    if (place === null) continue;
    let sections = byCategory.get(place.category);
    if (sections === undefined) byCategory.set(place.category, (sections = new Map()));
    const bucket = sections.get(place.section);
    if (bucket) bucket.push(item);
    else sections.set(place.section, [item]);
  }
  const result = new Map<ConfigCategory, Map<string, OmpConfigItem[]>>();
  for (const category of configCategories) {
    const sections = byCategory.get(category);
    if (sections === undefined) continue;
    const ordered = new Map<string, OmpConfigItem[]>();
    for (const section of configSections.get(category) ?? []) {
      const bucket = sections.get(section);
      if (bucket) ordered.set(section, bucket);
    }
    result.set(category, ordered);
  }
  return result;
}
