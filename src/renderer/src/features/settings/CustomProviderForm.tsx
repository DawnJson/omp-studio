// 自定义提供商的添加 / 编辑对话框：ID、Base URL、接口类型、key、模型（CustomModelList）。
// 写 models.yml（和环境变量形式的 key 写进的 agent 目录 `.env`）在主进程（src/main/omp-config/models-file.ts）；
// 这里只收集输入、把主进程返回的错误码翻成文案。
import { useEffect, useId, useRef, useState } from "react";
import {
  catalogSaysImage,
  defaultDiscoveryType,
  defaultEnvName,
  formApis,
  imageModelField,
  isFetchableApi,
  isValidEnvName,
  parseTokenCount,
  type CustomKeyInput,
  type CustomModelMeta,
  type CustomModelsOutcome,
  type CustomProviderInfo,
  type CustomProviderInput,
  type EnvSource,
  type FetchedModel,
  type ModelCapabilities,
} from "../../../../shared/custom-models.ts";
import type { TFunction } from "../../../../shared/i18n/index.ts";
import { pushToast } from "../dialogs/toast-store.ts";
import { describeError, reportErrorNow } from "../../ui/errors.ts";
import { useT } from "../../i18n/use-t.ts";
import { Button, FormField, IconButton, Notice, Segmented, TextField, type Option } from "../../ui/controls.tsx";
import { MorphIcon } from "../../ui/MorphIcon.tsx";
import { EYE_GLYPH, EYE_OFF_GLYPH } from "../../ui/morph-glyphs.ts";
import { Dialog } from "../../ui/Dialog.tsx";
import { Select, type SelectOption } from "../../ui/Select.tsx";
import { Reserve } from "../../ui/Reserve.tsx";
import { useAccountLoad } from "./accounts-store.ts";
import { CustomModelList, imageRowPatch, type FetchNotice, type ModelRow } from "./CustomModelList.tsx";
import { setFetchFailure, type FetchFailure } from "./custom-models-store.ts";
import { useAsyncAction } from "./use-async-action.ts";
import "./custom-providers.css";

/** 接口类型的名字（协议名，不翻译）和这种接口常见的服务（`custom.api.<api>` 第二行小字），以及 Base URL 的示例。 */
const apiLabels: Record<string, string> = {
  "openai-completions": "OpenAI Chat Completions",
  "openai-responses": "OpenAI Responses",
  "anthropic-messages": "Anthropic Messages",
  "google-generative-ai": "Google Gemini",
  "azure-openai-responses": "Azure OpenAI",
  "bedrock-converse-stream": "Amazon Bedrock",
};
const baseUrlExamples: Record<string, string> = {
  "google-generative-ai": "https://generativelanguage.googleapis.com/v1beta",
  "azure-openai-responses": "https://<resource>.openai.azure.com/openai/v1",
  "bedrock-converse-stream": "https://bedrock-runtime.us-east-1.amazonaws.com",
};

/** 主进程返回的错误码（`err.*` / `fetchErr.*`）→ 当前语言的一句话。 */
export function customErrorText(t: TFunction, code: string, status?: number): string {
  return t(`custom.${code}` as Parameters<TFunction>[0], { status: status ?? "" });
}

/** 写进 `.env` 的变量在系统环境变量里也有：omp 用系统的那个，提醒一句。 */
export function warnIfShadowed(t: TFunction, outcome: CustomModelsOutcome): void {
  if (outcome.ok && outcome.envShadowed !== undefined)
    pushToast({ level: "warning", message: t("custom.form.key.envShadowed", { name: outcome.envShadowed }) });
}

export type KeyMode = "keep" | "literal" | "env" | "none";

/**
 * 环境变量形式的 key：变量名现在设在哪（主进程查，只回位置）。名字改动后 200ms 再查；查到之前是 null。
 * `active` 为 false（不是环境变量写法）时不查，返回 null。
 */
export function useEnvSource(name: string, active: boolean): EnvSource | null {
  const [found, setFound] = useState<{ name: string; source: EnvSource } | null>(null);
  const trimmed = name.trim();
  useEffect(() => {
    if (!active || !isValidEnvName(trimmed)) return;
    let live = true;
    const timer = setTimeout(() => {
      void window.studio.envKeySource(trimmed).then((source) => {
        if (live) setFound({ name: trimmed, source });
      }, reportErrorNow);
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [trimmed, active]);
  if (!active) return null;
  if (!isValidEnvName(trimmed)) return "missing";
  return found?.name === trimmed ? found.source : null;
}

/**
 * 这种写法下 key 填够了没有：直接填要有 key；环境变量要有合法变量名，并且这里填了值、或者变量已经设好（系统 / `.env`）
 * ——否则存进去的是一个哪儿都没设的变量名，omp 拿不到 key；保持不变 / 无需 key 不用填。
 */
export function keyComplete(mode: KeyMode, text: string, envValue: string, source: EnvSource | null): boolean {
  if (mode === "literal") return text.trim() !== "";
  if (mode === "env")
    return isValidEnvName(text.trim()) && (envValue.trim() !== "" || source === "system" || source === "env-file");
  return true;
}

interface KeyFieldsProps {
  mode: KeyMode;
  /** 分段里有的几种写法：按其中最高的那种占位，切换时对话框大小不变。 */
  modes: readonly KeyMode[];
  /** 直接填的 key，或环境变量名。 */
  text: string;
  onText(value: string): void;
  /** 环境变量的值：保存时写进 agent 目录的 `.env`；留空 = 不动 `.env`（变量已经设好时）。 */
  envValue: string;
  onEnvValue(value: string): void;
  /** 变量名现在设在哪（`useEnvSource`）。 */
  source: EnvSource | null;
  /** 输入框 `testId`；环境变量的值是 `${testId}-env-value`，显示切换是 `${testId}-toggle`。 */
  testId: string;
  /** 直接填写那一格的读屏名和说明；默认是自定义 provider 的 key（MCP 的 token 另给）。 */
  literalLabel?: string | undefined;
  literalTip?: string | undefined;
}

/**
 * key 分段下面的输入框和一行说明：直接填 → 一个遮住的框；环境变量 → 变量名 + 值两个框；保持不变 / 无需 key → 没有。
 * 变量已经设好时提示：`.env` 里已有 → 值留空保持；系统环境变量里有 → omp 用系统的。
 */
export function KeyFields({
  mode,
  modes,
  text,
  onText,
  envValue,
  onEnvValue,
  source,
  testId,
  literalLabel,
  literalTip,
}: KeyFieldsProps) {
  const t = useT();
  const [show, setShow] = useState(false);
  const noop = () => undefined;
  // 显示 / 隐藏：眼睛 ↔ 划掉的眼睛形变；按钮名照旧写这一下要做的事。
  const toggle = (live: boolean) => (
    <IconButton
      label={show ? t("custom.form.key.hide") : t("custom.form.key.show")}
      onClick={() => setShow((shown) => !shown)}
      testId={live ? `${testId}-toggle` : undefined}
    >
      <MorphIcon glyph={show ? EYE_OFF_GLYPH : EYE_GLYPH} size={14} />
    </IconButton>
  );
  // live = false 时是只占位的那份：没有 testId、不接输入。
  const panel = (which: KeyMode, live: boolean, systemHint: boolean) => {
    if (which === "literal")
      return (
        <>
          <TextField
            mono
            width="100%"
            type={show ? "text" : "password"}
            autoComplete="off"
            value={live ? text : ""}
            aria-label={literalLabel ?? t("custom.form.key")}
            testId={live ? testId : undefined}
            onChange={live ? onText : noop}
            trailing={toggle(live)}
          />
          <p className="ui-help">{literalTip ?? t("custom.form.key.literal.tip")}</p>
        </>
      );
    if (which === "env")
      return (
        <>
          <TextField
            mono
            width="100%"
            autoComplete="off"
            value={live ? text : ""}
            placeholder={t("custom.form.key.env.placeholder")}
            aria-label={t("custom.form.key.env")}
            testId={live ? testId : undefined}
            onChange={live ? onText : noop}
          />
          <TextField
            mono
            width="100%"
            type={show ? "text" : "password"}
            autoComplete="off"
            value={live ? envValue : ""}
            placeholder={
              live && source === "env-file"
                ? t("custom.form.key.envValue.keep")
                : t("custom.form.key.envValue.placeholder")
            }
            aria-label={t("custom.form.key.envValue")}
            testId={live ? `${testId}-env-value` : undefined}
            onChange={live ? onEnvValue : noop}
            trailing={toggle(live)}
          />
          <p className="ui-help" data-testid={live && systemHint ? `${testId}-system` : undefined}>
            {systemHint ? t("custom.form.key.envSystem", { name: text.trim() }) : t("custom.form.key.env.tip")}
          </p>
        </>
      );
    return null;
  };
  const ghosts = modes.flatMap((which) =>
    which === "env" ? [panel("env", false, false), panel("env", false, true)] : [panel(which, false, false)],
  );
  return <Reserve ghosts={ghosts}>{panel(mode, true, mode === "env" && source === "system")}</Reserve>;
}

function initialKeyMode(provider: CustomProviderInfo | undefined): KeyMode {
  if (provider === undefined) return "literal";
  if (provider.key.kind === "none") return "none";
  return provider.key.kind === "env" ? "env" : "keep";
}

export const tokenText = (value: number | null) => (value === null ? "" : String(value));

/** omp 不知道这一项（新模型、还没加载、文件里写了值）时的提示：全 null。 */
export const noHint: CustomModelMeta = { reasoning: null, images: null, contextWindow: null, maxTokens: null };

/** 文件里这个模型的能力参数：`models[]` 的条目，其次 `modelOverrides` 的覆盖项（自动发现的模型）；都没写的全是 null。 */
function savedMetaOf(provider: CustomProviderInfo | undefined, modelId: string): CustomModelMeta {
  return (
    provider?.models.find((model) => model.id === modelId) ??
    provider?.overrides.find((model) => model.id === modelId) ??
    noHint
  );
}

/**
 * omp 给认不出的模型补的兜底值里，用来判断"omp 认不认识"的两项（omp 18.12.6 – 18.22.2 实测，custom-models.md「模型的能力参数」）。
 * 思考不参与：兜底随 omp 版本变（18.13 不思考，18.22.2 全档位思考），认不出的模型也可能是"思考"。
 */
const ompFallback = { images: false, contextWindow: 128_000 };

/**
 * 用公开模型目录查到的能力填还是"自动"的格子。思考按目录填"支持"或"不支持"：omp 的兜底会变（18.22.2 把认不出的模型当思考模型），
 * 留自动不等于不支持。图片输入只填"支持"（兜底只收文字，目录说不支持的留自动）；只有新模型的上下文填目录的值。
 */
function prefillRow(row: ModelRow, caps: ModelCapabilities, newModel: boolean): ModelRow {
  return {
    ...row,
    reasoning: row.reasoning === null ? caps.reasoning : row.reasoning,
    images: row.images === null && caps.images ? true : row.images,
    contextWindow:
      newModel && row.contextWindow === "" && caps.contextWindow !== null
        ? String(caps.contextWindow)
        : row.contextWindow,
  };
}

interface CustomProviderFormProps {
  mode: "add" | "edit";
  provider?: CustomProviderInfo;
  onSaved(): void;
  /** 对话框退出动画放完、卸载时调用。 */
  onClose(): void;
}

export function CustomProviderForm({ mode, provider, onSaved, onClose }: CustomProviderFormProps) {
  const t = useT();
  const uid = useId();
  const [open, setOpen] = useState(true);
  const [id, setId] = useState(provider?.id ?? "");
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? "");
  const [api, setApi] = useState(provider?.api ?? "openai-completions");
  const [keyMode, setKeyMode] = useState<KeyMode>(initialKeyMode(provider));
  const envName = provider?.key.kind === "env" ? provider.key.name : "";
  const [keyText, setKeyText] = useState(envName);
  const [envValue, setEnvValue] = useState("");
  // 变量名是按 ID 自动补的、用户还没改过：改 ID 时跟着改。
  const [nameTouched, setNameTouched] = useState(envName !== "");
  const envSource = useEnvSource(keyText, keyMode === "env");
  const [rows, setRows] = useState<ModelRow[]>(
    () =>
      provider?.models.map((model) => ({
        id: model.id,
        reasoning: model.reasoning,
        images: model.images,
        contextWindow: tokenText(model.contextWindow),
        maxTokens: tokenText(model.maxTokens),
        image: model.image,
      })) ?? [],
  );
  const [notice, setNotice] = useState<FetchNotice | null>(null);
  const { busy: fetching, run: runFetch } = useAsyncAction((error) =>
    setNotice({ tone: "error", text: describeError(t, error) }),
  );
  // 最近一次成功拉取到的模型（选择浮层的内容，也用来标列表里的"已失效"）；拉取失败时清掉，什么都不标。
  const [fetched, setFetched] = useState<FetchedModel[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [discovery, setDiscovery] = useState(provider?.discovery ?? false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const { busy: saving, run } = useAsyncAction((error) =>
    setSaveError(t("custom.saveFailed", { message: describeError(t, error) })),
  );
  // 连接（Base URL、接口类型、key）的指纹：最近一次拉取用的连接和最后保存的一致时，结果才记到卡片上（custom-models-store）。
  const conn = JSON.stringify([baseUrl, api, keyMode, keyText, envValue]);
  const [initialConn] = useState(conn);
  const [lastFetch, setLastFetch] = useState<{ conn: string; failure: FetchFailure | null } | null>(null);

  // "自动"后面显示 omp 现在用的值：只对 omp 已经加载、文件里没写这一项的模型（写了的话 omp 的值就是文件里的值，换回自动后不再适用）；
  // 自动发现的模型同样（文件里的值在 modelOverrides）。
  const accounts = useAccountLoad();
  const loaded = new Map(
    accounts.kind === "ready" && provider !== undefined
      ? accounts.data.models
          .filter((model) => model.key.provider === provider.id)
          .map((model) => [model.key.modelId, model] as const)
      : [],
  );
  const hintOf = (modelId: string): CustomModelMeta => {
    const live = loaded.get(modelId);
    if (live === undefined) return noHint;
    const file = savedMetaOf(provider, modelId);
    return {
      reasoning: file.reasoning === null ? live.reasoning : null,
      images: file.images === null ? live.acceptsImages : null,
      contextWindow: file.contextWindow === null ? live.contextWindow : null,
      maxTokens: file.maxTokens === null ? live.maxTokens : null,
    };
  };
  // 已保存的模型里，omp 给"自动"的项补出了不是兜底的值 = omp 认识它（内置表里有），不拿公开目录的值覆盖。
  // 不看最大输出：开了自动发现时 omp 会用中转站 /models 给的 max_completion_tokens，认不出的模型也可能不是 16384。
  // 不看思考：见 ompFallback。只收文字、128K 的已知模型因此会被当成认不出，按公开目录预填允许预填的项。
  const ompKnows = (modelId: string): boolean => {
    const live = loaded.get(modelId);
    if (live === undefined) return false;
    const file = savedMetaOf(provider, modelId);
    return (
      (file.images === null && live.acceptsImages !== ompFallback.images) ||
      (file.contextWindow === null && live.contextWindow !== ompFallback.contextWindow)
    );
  };
  const ompKnowsRef = useRef(ompKnows);
  ompKnowsRef.current = ompKnows;
  const apiRef = useRef(api);
  apiRef.current = api;

  // 每个模型 id 查一次公开模型目录（models.dev），omp 认不出的模型按查到的值预填；已保存模型的空上下文保留为"自动"。
  // 新加的模型目录说是生图模型的，类型填成生图。保存才写进文件。编辑时等 omp 的模型列表读完（判断 omp 认不认识要用它）再查。
  const settled =
    provider === undefined || accounts.kind === "error" || (accounts.kind === "ready" && !accounts.refreshing);
  const looked = useRef(new Set<string>());
  const idsKey = rows.map((row) => row.id).join("\n");
  useEffect(() => {
    if (!settled) return;
    const ids = idsKey.split("\n").filter((modelId) => modelId !== "" && !looked.current.has(modelId));
    if (ids.length === 0) return;
    for (const modelId of ids) looked.current.add(modelId);
    window.studio
      .lookupModelCapabilities(ids)
      .then((found) =>
        setRows((current) =>
          current.map((row) => {
            const caps = found[row.id];
            if (caps === undefined || row.image === true || ompKnowsRef.current(row.id)) return row;
            // 发现的模型写不了生图（那要写进 models[]），只预填能力参数。
            if (row.image === undefined && row.discovered !== true && catalogSaysImage(apiRef.current, caps))
              return { ...row, ...imageRowPatch };
            const saved =
              provider?.models.some((model) => model.id === row.id) === true ||
              (row.discovered === true &&
                (provider?.discovery === true || provider?.overrides.some((model) => model.id === row.id) === true));
            return prefillRow(row, caps, !saved);
          }),
        ),
      )
      .catch((error: unknown) => reportErrorNow(error));
  }, [idsKey, settled, provider]);

  const keyInput = (): CustomKeyInput => {
    if (keyMode === "literal") return { kind: "literal", value: keyText };
    if (keyMode === "env") return { kind: "env", name: keyText.trim(), value: envValue.trim() };
    return { kind: keyMode };
  };

  const keyOptions: Option<KeyMode>[] = [];
  if (provider?.key.kind === "literal" || provider?.key.kind === "command")
    keyOptions.push({ value: "keep", label: t("custom.form.key.keep") });
  keyOptions.push(
    { value: "literal", label: t("custom.form.key.literal") },
    { value: "env", label: t("custom.form.key.env") },
    { value: "none", label: t("custom.form.key.none") },
  );

  const apiOptions: SelectOption<string>[] = formApis.map((value) => ({
    value,
    label: apiLabels[value] ?? value,
    note: t(`custom.api.${value}`),
  }));
  if (!apiOptions.some((option) => option.value === api)) apiOptions.push({ value: api, label: api });

  const keyReady = keyComplete(keyMode, keyText, envValue, envSource);
  // 接口类型改成没有通用发现方式的：开关停用，开着也不写；条目里本来就有 discovery 的照旧能保存（原样保留）。
  const discoverySupported = defaultDiscoveryType(api) !== null || provider?.discovery === true;
  const discoveryOn = discovery && discoverySupported;
  // 发现的行只在开着自动发现时显示和保存（接口类型改成不支持发现时也藏起来）。
  const shownRows = discoveryOn ? rows : rows.filter((row) => row.discovered !== true);
  const countsValid = shownRows.every(
    (row) => parseTokenCount(row.contextWindow) !== undefined && parseTokenCount(row.maxTokens) !== undefined,
  );
  // 接口类型改成不能生图的：文件里本来就是生图的模型原样保留，新标成生图的存不了。
  const imageSupported = imageModelField(api) !== null;
  const imageRowsOk =
    imageSupported ||
    rows.every((row) => row.image !== true || provider?.models.some((m) => m.id === row.id && m.image) === true);
  const canSave =
    (mode === "edit" || id.trim() !== "") &&
    baseUrl.trim() !== "" &&
    keyReady &&
    countsValid &&
    imageRowsOk &&
    (shownRows.length > 0 || discoveryOn);

  // 开着自动发现时表里接上 omp 发现的模型（discovered 行，能力参数写进 modelOverrides）。文件里已经有 discovery：取 omp 现在给这个
  // provider 列出的（listModels，和 ProviderOverrideDialog 一样）。刚打开开关、还没保存：omp 还没读过这个条目，也没有命令或 RPC
  // 让它发现一个没写进文件的 provider，所以按新写的 discovery 类型（openai-models-list / proxy）读的同一个列表接口预览
  // （fetchProviderModels：`<baseUrl>/models`、Anthropic `/v1/models`），保存后表里换成 omp 自己发现的。不为预览先写 models.yml：取消时文件不该变。
  const ompDiscovers = provider?.discovery === true;
  const [preview, setPreview] = useState<{ conn: string; ids: string[] } | null>(null);
  let discoveredIds: string[] | null = null;
  if (discoveryOn && ompDiscovers) discoveredIds = accounts.kind === "ready" ? [...loaded.keys()] : null;
  else if (discoveryOn && preview?.conn === conn) discoveredIds = preview.ids;
  const discoveredKey = discoveredIds?.join("\n") ?? null;
  useEffect(() => {
    if (discoveredKey === null) return;
    const listed = new Set(discoveredKey === "" ? [] : discoveredKey.split("\n"));
    setRows((current) => {
      // models[] 里有的（文件里的、这次手动加的）不再另列一行。
      const own = new Set(current.filter((row) => row.discovered !== true).map((row) => row.id));
      const kept = current.filter((row) => row.discovered !== true || (listed.has(row.id) && !own.has(row.id)));
      const have = new Set(kept.map((row) => row.id));
      const added = [...listed]
        .filter((modelId) => !have.has(modelId))
        .map((modelId): ModelRow => {
          const meta = savedMetaOf(provider, modelId);
          return {
            id: modelId,
            discovered: true,
            reasoning: meta.reasoning,
            images: meta.images,
            contextWindow: tokenText(meta.contextWindow),
            maxTokens: tokenText(meta.maxTokens),
          };
        });
      return added.length === 0 && kept.length === current.length ? current : [...kept, ...added];
    });
  }, [discoveredKey, provider]);

  /** 读这个地址的模型列表；失败时把原因写在工具栏下、返回 null。连接指纹和结果记下来（保存时标到卡片上）。 */
  const fetchList = async (): Promise<FetchedModel[] | null> => {
    setNotice(null);
    const fetchedConn = conn;
    const outcome = await window.studio.fetchProviderModels({
      baseUrl,
      api,
      key: keyInput(),
      ...(provider !== undefined && { providerId: provider.id }),
    });
    if (!outcome.ok) {
      setNotice({ tone: "error", text: customErrorText(t, `fetchErr.${outcome.code}`, outcome.status) });
      // 接口类型不支持拉取、key 是命令：说明不了 key 和地址能不能用，不记。
      if (outcome.code !== "unsupported" && outcome.code !== "command-key")
        setLastFetch({
          conn: fetchedConn,
          failure: { code: outcome.code, ...(outcome.status !== undefined && { status: outcome.status }) },
        });
      return null;
    }
    setLastFetch({ conn: fetchedConn, failure: null });
    return outcome.models;
  };

  const fetchModels = () =>
    runFetch(async () => {
      setFetched(null);
      setPicking(false);
      const models = await fetchList();
      if (models === null) return;
      setFetched(models);
      setPicking(true);
    });

  // 预览：打开开关、或开着时改了地址 / 接口类型 / key（停 400ms 再读，打字时不连发）。失败时表里清空、原因写在工具栏下。
  const previewWanted = discoveryOn && !ompDiscovers && baseUrl.trim() !== "" && isFetchableApi(api) && keyReady;
  const loadPreview = () =>
    runFetch(async () => {
      const fetchedConn = conn;
      const models = await fetchList();
      setPreview({ conn: fetchedConn, ids: models?.map((model) => model.id) ?? [] });
    });
  const loadPreviewRef = useRef(loadPreview);
  loadPreviewRef.current = loadPreview;
  useEffect(() => {
    if (!previewWanted) return;
    const timer = setTimeout(() => void loadPreviewRef.current(), 400);
    return () => clearTimeout(timer);
  }, [previewWanted, conn]);

  // 选择浮层里选中的模型追加到列表。
  const addFetched = (models: FetchedModel[]) => {
    setPicking(false);
    setRows((current) => [
      ...current,
      ...models
        .filter((model) => !current.some((row) => row.id === model.id))
        .map((model) => ({
          id: model.id,
          ...(model.name !== null && { name: model.name }),
          reasoning: null,
          images: null,
          contextWindow: "",
          maxTokens: "",
          // 中转站的列表说了是不是生图模型就照它（接口类型不能生图时不标）；没说的等查公开模型目录（上面的 effect）。
          ...(model.imageModel !== null && { image: model.imageModel && imageModelField(api) !== null }),
        })),
    ]);
  };

  const save = () =>
    run(async () => {
      setSaveError(null);
      const input: CustomProviderInput = {
        id: (provider?.id ?? id).trim(),
        baseUrl,
        api,
        key: keyInput(),
        // 发现的模型不进 models[]（写进去就钉住了，上游下架后 omp 照样列它），能力参数写进 modelOverrides。
        models: rows
          .filter((row) => row.discovered !== true)
          .map((row) => ({
            id: row.id,
            ...(row.name !== undefined && { name: row.name }),
            reasoning: row.reasoning,
            images: row.images,
            contextWindow: parseTokenCount(row.contextWindow) ?? null,
            maxTokens: parseTokenCount(row.maxTokens) ?? null,
            image: row.image === true,
          })),
        discovery: discoveryOn,
        ...(discoveryOn && {
          overrides: rows
            .filter((row) => row.discovered === true)
            .map((row) => ({
              id: row.id,
              reasoning: row.reasoning,
              images: row.images,
              contextWindow: parseTokenCount(row.contextWindow) ?? null,
              maxTokens: parseTokenCount(row.maxTokens) ?? null,
            })),
        }),
      };
      const outcome = await window.studio.saveCustomProvider(mode, input);
      if (outcome.ok) {
        warnIfShadowed(t, outcome);
        if (lastFetch?.conn === conn) setFetchFailure(input.id, lastFetch.failure);
        else if (conn !== initialConn) setFetchFailure(input.id, null); // 连接改了、没再拉取：原来的结果不再适用
        onSaved();
      } else setSaveError(customErrorText(t, `err.${outcome.code}`));
    });

  // 不保存就关：只有拉取用的是文件里原样的连接时，结果才说明得了卡片上的这个 provider。
  const close = () => {
    if (provider !== undefined && lastFetch?.conn === initialConn) setFetchFailure(provider.id, lastFetch.failure);
    setOpen(false);
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      onExited={onClose}
      title={mode === "add" ? t("custom.form.title.add") : t("custom.form.title.edit", { id: provider?.id ?? "" })}
      testId="custom-provider-form"
      className="cp-dialog"
      footer={
        <>
          <Button onClick={close} testId="custom-cancel">
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!canSave}
            loading={saving}
            onClick={() => void save()}
            testId="custom-save"
          >
            {t("custom.form.save")}
          </Button>
        </>
      }
    >
      <form
        className="cp-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave && !saving) void save();
        }}
      >
        <div className="cp-conn">
          <FormField label={t("custom.form.id")} htmlFor={`${uid}-id`}>
            <TextField
              id={`${uid}-id`}
              mono
              width="100%"
              autoComplete="off"
              value={id}
              disabled={mode === "edit"}
              data-autofocus={mode === "add" ? "" : undefined}
              placeholder="my-proxy"
              testId="custom-id"
              onChange={(next) => {
                setId(next);
                if (keyMode === "env" && !nameTouched) setKeyText(defaultEnvName(next));
              }}
            />
          </FormField>
          <FormField label={t("custom.form.api")}>
            <Select
              value={api}
              options={apiOptions}
              label={t("custom.form.api")}
              width="100%"
              onChange={setApi}
              testId="custom-api"
            />
          </FormField>
          <FormField label={t("custom.form.baseUrl")} htmlFor={`${uid}-url`}>
            <TextField
              id={`${uid}-url`}
              mono
              width="100%"
              autoComplete="off"
              value={baseUrl}
              placeholder={baseUrlExamples[api] ?? t("custom.form.baseUrl.placeholder")}
              testId="custom-base-url"
              onChange={setBaseUrl}
            />
          </FormField>
          <FormField className="cp-key" label={t("custom.form.key")}>
            <Segmented
              value={keyMode}
              options={keyOptions}
              label={t("custom.form.key")}
              onChange={(next) => {
                setKeyMode(next);
                setKeyText(next === "env" ? (envName !== "" ? envName : defaultEnvName(id)) : "");
                setNameTouched(next === "env" && envName !== "");
                setEnvValue("");
              }}
              testId="custom-key-mode"
            />
            <KeyFields
              mode={keyMode}
              modes={keyOptions.map((option) => option.value)}
              text={keyText}
              onText={(next) => {
                setKeyText(next);
                if (keyMode === "env") setNameTouched(true);
              }}
              envValue={envValue}
              onEnvValue={setEnvValue}
              source={envSource}
              testId="custom-key"
            />
          </FormField>
        </div>
        <FormField className="cp-models-field" label={t("custom.form.models")}>
          <CustomModelList
            rows={shownRows}
            onRows={setRows}
            hintOf={hintOf}
            notice={notice}
            onNotice={setNotice}
            // 开着自动发现时表里跟着 omp 发现的列表走：不拉取挑选，也就没有"已失效"。
            {...(!discoveryOn && {
              fetch: {
                busy: fetching,
                disabled: baseUrl.trim() === "" || !isFetchableApi(api),
                run: () => void fetchModels(),
                // 拉取之后改了地址、接口类型或 key：拉到的是旧服务的列表，不再拿它标"已失效"。
                fetched: lastFetch?.conn === conn ? fetched : null,
                picking,
                onPickClose: () => setPicking(false),
                onAdd: addFetched,
              },
            })}
            discovery={{
              on: discoveryOn,
              supported: discoverySupported,
              onChange: (next) => {
                setDiscovery(next);
                if (next) return;
                // 关掉：回到手动挑选，发现的行去掉（再打开时重新列出）。
                setRows((current) => current.filter((row) => row.discovered !== true));
                setPreview(null);
                setNotice(null);
              },
            }}
            image={{ supported: imageSupported }}
          />
        </FormField>
        {saveError !== null && (
          <Notice tone="error" testId="custom-save-error">
            {saveError}
          </Notice>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
