// 设置存储：userData/settings.json。启动时读一次，之后以内存为准：每次修改立即生效、推送 settings 事件，
// 并把主题同步给 nativeTheme（渲染进程只靠 prefers-color-scheme 和 <html data-theme>）；写盘在后台串行做（原子写），退出前等它写完。
import { app, nativeTheme } from "electron";
import path from "node:path";
import { backdropFilePattern, defaultFontSize, type Locale, type StudioSettings } from "../../shared/ipc.ts";
import {
  DEFAULT_PROMPT_ENHANCE_SETTINGS,
  PROMPT_ENHANCE_CUSTOM_MAX_CHARS,
  PROMPT_ENHANCE_STYLES,
  type PromptEnhanceSettings,
} from "../../shared/prompt-enhance.ts";
import { pickLocale } from "../../shared/i18n/index.ts";
import { themes } from "../../shared/themes.ts";
import { emitEvent } from "../ipc/events.ts";
import {
  parseBackdropMode,
  parseBackdropStrength,
  parseBoolean,
  parseFollowFontSize,
  parseFontSize,
  parseOneOf,
  parseLocalePreference,
  parseProxy,
  parseRecord,
  parseString,
  parseThemePreference,
} from "../ipc/validate.ts";
import { log } from "../log/log.ts";
import { writeFileAtomic } from "../tasks/atomic-write.ts";
import { registerShutdownHook } from "../window/shutdown.ts";
import { readJsonFile } from "./json-file.ts";

const defaults: StudioSettings = {
  locale: "system",
  theme: "system",
  backdrop: "theme",
  backdropStrength: "medium",
  customBackdrop: null,
  glass: false,
  reduceMotion: false,
  enterWhileRunning: "steer",
  soundOnDone: false,
  copyOnSelect: true,
  toolHeadsOnly: false,
  groupToolCalls: true,
  terminalShell: null,
  proxy: null,
  fontSize: defaultFontSize,
  chatFontSize: null,
  composerFontSize: null,
  petEnabled: true,
  petTalk: true,
  yoloConfirmed: false,
  promptEnhance: DEFAULT_PROMPT_ENHANCE_SETTINGS,
};

function parseBackdropFile(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value === "string" && backdropFilePattern.test(value)) return value;
  throw new Error("customBackdrop 不是 userData/backdrops 里的文件名");
}

/** 设置文件里的终端 shell：null 或绝对路径（文件在不在、能不能跑，开终端时才查）。 */
function parseTerminalShell(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value === "string" && value.length <= 1024 && path.isAbsolute(value)) return value;
  throw new Error("terminalShell 必须是绝对路径或 null");
}

/** nativeTheme 只认 system / light / dark：具名主题按它的深浅给（omp 的 theme 事件、网页的 prefers-color-scheme 都跟着 nativeTheme）。 */
function themeSource(): "system" | "light" | "dark" {
  const { theme } = settings;
  if (theme === "system") return "system";
  return themes[theme].dark ? "dark" : "light";
}

let settings: StudioSettings = defaults;
/** 串行的写盘链：一次只写一个，写的是轮到时的最新设置；排着队的那次没开始写之前再改，不再多排一次。 */
let saving: Promise<void> = Promise.resolve();
let saveQueued = false;

function settingsFile(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

function sanitizePromptEnhance(raw: unknown): PromptEnhanceSettings {
  let record: Record<string, unknown>;
  try {
    record = parseRecord(raw, "promptEnhance");
  } catch {
    return DEFAULT_PROMPT_ENHANCE_SETTINGS;
  }
  const field = <T>(parse: (value: unknown) => T, value: unknown, fallback: T): T => {
    try {
      return parse(value);
    } catch {
      return fallback;
    }
  };
  return {
    style: field(
      (value) => parseOneOf(value, "promptEnhance.style", PROMPT_ENHANCE_STYLES),
      record["style"],
      DEFAULT_PROMPT_ENHANCE_SETTINGS.style,
    ),
    customInstruction: field(
      (value) =>
        parseString(value, "promptEnhance.customInstruction", PROMPT_ENHANCE_CUSTOM_MAX_CHARS, { allowEmpty: true }),
      record["customInstruction"],
      DEFAULT_PROMPT_ENHANCE_SETTINGS.customInstruction,
    ),
    includeHistory: field(
      (value) => parseBoolean(value, "promptEnhance.includeHistory"),
      record["includeHistory"],
      DEFAULT_PROMPT_ENHANCE_SETTINGS.includeHistory,
    ),
    includeGit: field(
      (value) => parseBoolean(value, "promptEnhance.includeGit"),
      record["includeGit"],
      DEFAULT_PROMPT_ENHANCE_SETTINGS.includeGit,
    ),
  };
}

/** 逐字段校验，坏的字段回落到默认值（文件可能被手改，或来自别的版本）。 */
function sanitize(raw: unknown): StudioSettings {
  let record: Record<string, unknown> = {};
  try {
    record = parseRecord(raw, "settings");
  } catch {
    return defaults;
  }
  const field = <T>(parse: (value: unknown) => T, value: unknown, fallback: T): T => {
    try {
      return parse(value);
    } catch {
      return fallback;
    }
  };
  return {
    locale: field(parseLocalePreference, record["locale"], defaults.locale),
    theme: field(parseThemePreference, record["theme"], defaults.theme),
    backdrop: field(parseBackdropMode, record["backdrop"], defaults.backdrop),
    backdropStrength: field(parseBackdropStrength, record["backdropStrength"], defaults.backdropStrength),
    customBackdrop: field(parseBackdropFile, record["customBackdrop"], defaults.customBackdrop),
    glass: field((value) => parseBoolean(value, "glass"), record["glass"], defaults.glass),
    reduceMotion: field((value) => parseBoolean(value, "reduceMotion"), record["reduceMotion"], defaults.reduceMotion),
    enterWhileRunning: field(
      (value) => parseOneOf(value, "enterWhileRunning", ["steer", "followUp"]),
      record["enterWhileRunning"],
      defaults.enterWhileRunning,
    ),
    soundOnDone: field((value) => parseBoolean(value, "soundOnDone"), record["soundOnDone"], defaults.soundOnDone),
    copyOnSelect: field((value) => parseBoolean(value, "copyOnSelect"), record["copyOnSelect"], defaults.copyOnSelect),
    toolHeadsOnly: field(
      (value) => parseBoolean(value, "toolHeadsOnly"),
      record["toolHeadsOnly"],
      defaults.toolHeadsOnly,
    ),
    groupToolCalls: field(
      (value) => parseBoolean(value, "groupToolCalls"),
      record["groupToolCalls"],
      defaults.groupToolCalls,
    ),
    terminalShell: field(parseTerminalShell, record["terminalShell"], defaults.terminalShell),
    proxy: field(parseProxy, record["proxy"], defaults.proxy),
    fontSize: field(parseFontSize, record["fontSize"], defaults.fontSize),
    chatFontSize: field(parseFollowFontSize, record["chatFontSize"], defaults.chatFontSize),
    composerFontSize: field(parseFollowFontSize, record["composerFontSize"], defaults.composerFontSize),
    yoloConfirmed: field(
      (value) => parseBoolean(value, "yoloConfirmed"),
      record["yoloConfirmed"],
      defaults.yoloConfirmed,
    ),
    petEnabled: field((value) => parseBoolean(value, "petEnabled"), record["petEnabled"], defaults.petEnabled),
    petTalk: field((value) => parseBoolean(value, "petTalk"), record["petTalk"], defaults.petTalk),
    promptEnhance: sanitizePromptEnhance(record["promptEnhance"]),
  };
}

/** 必须在 app.setPath("userData") 之后、创建窗口之前调用：窗口首帧的背景色取决于主题。 */
export function loadSettings(): void {
  settings = sanitize(readJsonFile(settingsFile()));
  nativeTheme.themeSource = themeSource();
}

export function getSettings(): StudioSettings {
  return settings;
}

const listeners: ((next: StudioSettings) => void)[] = [];

/** 设置变化（每次 updateSettings，内存里的值已经更新）时调用；主进程里要跟着设置动的模块（TSP 会话的 motion 事件等）订阅。 */
export function onSettingsChanged(listener: (next: StudioSettings) => void): void {
  listeners.push(listener);
}

export function offSettingsChanged(listener: (next: StudioSettings) => void): void {
  const index = listeners.indexOf(listener);
  if (index >= 0) listeners.splice(index, 1);
}

export function updateSettings(patch: Partial<StudioSettings>): void {
  settings = { ...settings, ...patch };
  if (!saveQueued) {
    saveQueued = true;
    saving = saving
      .then(() => {
        saveQueued = false;
        return writeFileAtomic(settingsFile(), JSON.stringify(settings, null, 2), String(process.pid));
      })
      .catch((error: unknown) => log.error("saving settings.json failed", error));
  }
  nativeTheme.themeSource = themeSource();
  emitEvent("settings", settings);
  for (const listener of listeners) listener(settings);
}

// 退出前等设置写完。
registerShutdownHook(() => saving);

/**
 * 设置里选了语言就用它；"跟随系统"按系统显示语言（`app.getPreferredSystemLanguages`）。
 * 不用 `app.getLocale()`：那是 Chromium 的界面语言，只在打包了对应语言包时才等于系统语言，否则退回 en-US（俄语 Windows 上显示英文，#35）。
 */
export function resolveLocale(): Locale {
  if (settings.locale !== "system") return settings.locale;
  return pickLocale(app.getPreferredSystemLanguages());
}
