// 设置 → 模型与账号 → 自定义提供商（阶段 2.6）：添加（含一键拉取后在浮层里挑选、手动添加）→ 编辑（× 移除、标出失效的）→ 删除，直接改 models.yml。
// 真实 omp（PATH 上的）+ 临时 PI_CODING_AGENT_DIR + 本地假的 OpenAI 兼容服务；不连任何真实服务。
import { execFileSync } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { parse as parseYaml } from "yaml";
import { startFakeOpenAi } from "../fake-openai/server.ts";
import { expectNoOverflow, launchSettings as launchSettingsPage, setLocaleTheme, type LaunchedApp } from "./launch.ts";

const SECRET = "sk-fake-e2e-secret";
/** 公开模型目录（models.dev）默认指到连不上的本机端口：表单查不到就不预填，测试不连真实服务。 */
const NO_CATALOG = "http://127.0.0.1:9/api.json";

/** 设置 → 模型与账号；agent 目录名带空格和中文。 */
function launchSettings(
  options: { catalogUrl?: string; prepare?(agentDir: string): Promise<void> } = {},
): Promise<{ launched: LaunchedApp; agentDir: string }> {
  return launchSettingsPage(
    { STUDIO_MODELS_DEV_URL: options.catalogUrl ?? NO_CATALOG },
    { prepare: options.prepare, section: "providers", height: 900, agentDirPrefix: "omp-studio 代理 agent-" },
  );
}

/** 拉取模型 → 在弹出的选择浮层里勾上这些 → 添加；浮层关掉。 */
async function pickModels(page: Page, ids: readonly string[]): Promise<void> {
  await page.getByTestId("custom-fetch").click();
  const picker = page.getByTestId("custom-picker");
  for (const id of ids) await picker.getByTestId(`custom-pick-${id}`).check();
  await picker.getByTestId("custom-picker-add").click();
  await expect(picker).toHaveCount(0);
}

test("自定义提供商：添加（拉取后在浮层里挑选、手动添加）→ 新模型出现在 omp 的模型列表 → 编辑（× 移除）→ 删除；注释和其它 provider 原样保留", async () => {
  const fake = await startFakeOpenAi({ apiKey: SECRET, models: ["fake-chat", "fake-mini", "fake-extra"] });
  const { launched, agentDir } = await launchSettings();
  const file = path.join(agentDir, "models.yml");
  try {
    const { page } = launched;
    await writeFile(
      file,
      "# 我自己的模型配置\nproviders:\n  # 本地的\n  other-local:\n    baseUrl: http://127.0.0.1:9/v1\n    auth: none\n    api: openai-completions\n    models:\n      - id: keep-me # 别动\n",
      "utf8",
    );
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-nav-providers").click();
    await setLocaleTheme(page, "zh-CN", "light");

    const card = page.getByTestId("custom-providers");
    await expect(card.getByTestId("custom-provider-other-local")).toBeVisible();

    // 添加：先拉取（key 错 → 看得见的错误），改对后拉取成功。
    await page.getByTestId("custom-add").click();
    const form = page.getByTestId("custom-provider-form");
    await expect(form).toBeVisible();
    // 接口类型的下拉在对话框里能选（列表挂在 body 上，层级要在遮罩之上）：换成 Responses 再换回来。
    const api = page.getByTestId("custom-api");
    await api.click();
    await page.getByTestId("custom-api-list").getByRole("option").nth(1).click();
    await expect(api).toHaveAttribute("aria-expanded", "false");
    await expect(form).toBeVisible();
    await expect(api).toContainText("Responses");
    await api.click();
    // 常用服务的几种接口都在，每种带一行常见服务的说明；选 Gemini 后 Base URL 的示例换成 Gemini 的地址。
    const apiList = page.getByTestId("custom-api-list");
    await expect(apiList.getByRole("option")).toHaveText([
      /OpenAI Chat Completions.*DeepSeek/,
      /OpenAI Responses/,
      /Anthropic Messages/,
      /Google Gemini/,
      /Azure OpenAI/,
      /Amazon Bedrock/,
    ]);
    await expectNoOverflow(apiList);
    await apiList.getByRole("option", { name: /Google Gemini/ }).click();
    await expect(page.getByTestId("custom-base-url")).toHaveAttribute(
      "placeholder",
      "https://generativelanguage.googleapis.com/v1beta",
    );
    await api.click();
    await apiList.getByRole("option").first().click();
    await expect(page.getByTestId("custom-base-url")).toHaveAttribute("placeholder", "https://api.example.com/v1");
    // 窄窗口（900 宽）下中英文的说明都不越界。
    await page.setViewportSize({ width: 900, height: 900 });
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await api.click();
      await expectNoOverflow(apiList);
      await apiList.getByRole("option").first().click();
    }
    await setLocaleTheme(page, "zh-CN", "light");
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(api).not.toContainText("Responses");
    await page.getByTestId("custom-id").fill("fake-proxy");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key").fill("wrong-key");
    await expect(page.getByTestId("custom-key")).toHaveAttribute("type", "password");
    await page.getByTestId("custom-fetch").click();
    await expect(page.getByTestId("custom-fetch-notice")).toContainText("拒绝");
    await expect(page.getByTestId("custom-fetch-notice")).toHaveAttribute("role", "alert");

    await page.getByTestId("custom-key").fill(SECRET);
    // 显示 / 隐藏是图标按钮（眼睛 ↔ 划掉的眼睛），读屏名写这一下要做的事。
    await expect(page.getByTestId("custom-key-toggle")).toHaveAttribute("aria-label", "显示");
    await page.getByTestId("custom-key-toggle").click();
    await expect(page.getByTestId("custom-key")).toHaveAttribute("type", "text");
    await expect(page.getByTestId("custom-key-toggle")).toHaveAttribute("aria-label", "隐藏");
    // 拉取成功：弹出选择浮层（不弹气泡），拉到的模型都在、都没选，焦点在搜索框；列表里还是空的，不能保存。
    await page.getByTestId("custom-fetch").click();
    const picker = page.getByTestId("custom-picker");
    await expect(picker.locator('[data-testid^="custom-pick-fake-"]')).toHaveCount(3);
    await expect(picker.getByTestId("custom-pick-fake-chat")).not.toBeChecked();
    await expect(page.getByTestId("custom-picker-search")).toBeFocused();
    await expect(page.getByTestId("custom-picker-add")).toBeDisabled();
    await expect(page.getByTestId("custom-fetch-notice")).toHaveCount(0);
    await expect(page.getByTestId("toasts").getByText(/拉取/)).toHaveCount(0);
    await expect(page.getByTestId("custom-model-list")).toHaveCount(0);
    await expect(page.getByTestId("custom-save")).toBeDisabled();
    // 搜索只留匹配的；"全部"只勾搜索出来的那些，取消也只取消它们；勾两个、添加：只有这两个进列表，没勾的不进。
    await page.getByTestId("custom-picker-search").fill("mini");
    await expect(picker.locator('[data-testid^="custom-pick-fake-"]')).toHaveCount(1);
    await picker.getByTestId("custom-picker-all").check();
    await expect(picker.getByTestId("custom-pick-fake-mini")).toBeChecked();
    await page.getByTestId("custom-picker-search").fill("");
    await expect(picker.getByTestId("custom-pick-fake-chat")).not.toBeChecked();
    await picker.getByTestId("custom-picker-all").check();
    await expect(page.getByTestId("custom-picker-add")).toHaveText("添加 3 个");
    await picker.getByTestId("custom-picker-all").uncheck();
    await expect(page.getByTestId("custom-picker-add")).toBeDisabled();
    await picker.getByTestId("custom-pick-fake-mini").check();
    await picker.getByTestId("custom-pick-fake-chat").check();
    await expect(page.getByTestId("custom-picker-add")).toHaveText("添加 2 个");
    await page.getByTestId("custom-picker-add").click();
    await expect(picker).toHaveCount(0);
    await expect(page.getByTestId("custom-model-fake-chat")).toBeVisible();
    await expect(page.getByTestId("custom-model-fake-mini")).toBeVisible();
    await expect(page.getByTestId("custom-model-fake-extra")).toHaveCount(0);
    // 列表里的就是要保存的：没有勾选框、全选和"已选 n / m"；上游都还在，没有"已失效"。
    await expect(page.getByTestId("custom-model-list").getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByTestId("custom-select-all")).toHaveCount(0);
    await expect(page.getByTestId("custom-selected-count")).toHaveCount(0);
    await expect(page.getByTestId("custom-remove-vanished")).toHaveCount(0);
    // 再拉一次：已在列表里的显示为已选、不能再选；Esc 只关浮层。
    await page.getByTestId("custom-fetch").click();
    await expect(picker.getByTestId("custom-pick-fake-chat")).toBeChecked();
    await expect(picker.getByTestId("custom-pick-fake-chat")).toBeDisabled();
    await expect(picker.getByTestId("custom-pick-fake-extra")).toBeEnabled();
    await expect(page.getByTestId("custom-picker-search")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await expect(form).toBeVisible();

    await page.getByTestId("custom-manual-model").fill("manual-x");
    await page.getByTestId("custom-manual-model").press("Enter");
    await expect(page.getByTestId("custom-model-manual-x")).toBeVisible();
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    const row = page.getByTestId("custom-provider-fake-proxy");
    // 卡片：模型一行一个模型一个标签（不写 key 来源）。
    const chips = (id: string) => page.getByTestId(`custom-models-${id}`).locator(".cp-chip:not(.cp-chip-more)");
    await expect(chips("fake-proxy")).toHaveCount(3);
    await expect(row.getByTestId("custom-models-fake-proxy")).toContainText("manual-x");
    // 界面上任何地方都看不到 key。
    expect(await page.locator("body").innerText()).not.toContain(SECRET);

    // 文件：新条目写进去，注释和别的 provider 原样。
    const written = await readFile(file, "utf8");
    expect(written).toContain("# 我自己的模型配置");
    expect(written).toContain("# 本地的");
    expect(written).toContain("# 别动");
    expect(written).toContain("other-local:");
    expect(written).toContain(`apiKey: ${SECRET}`);
    expect(written).toContain("- id: manual-x");

    // 新模型出现在 omp 的模型列表里（服务进程已重启）。
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            globalThis.studio
              .listModels(true)
              .then((models) =>
                models.filter((model) => model.key.provider === "fake-proxy").map((model) => model.key.modelId),
              ),
          ),
        { timeout: 30_000 },
      )
      .toEqual(["fake-chat", "fake-mini", "manual-x"]);
    // 默认模型下拉（"模型"一节）里能搜到它（下拉按 provider 折叠，搜索时匹配的组都展开）。
    // 模型列表是保存后异步重读的；重读完成前下拉里还是旧的，所以整段重试。
    await page.getByTestId("settings-nav-models").click();
    await expect(async () => {
      if (await page.getByRole("listbox").isVisible()) await page.keyboard.press("Escape");
      await page.getByTestId("setting-default-model").click();
      await page.getByTestId("setting-default-model-search").fill("manual");
      await expect(page.getByRole("listbox")).toContainText("manual-x", { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await page.getByTestId("settings-nav-providers").click();

    // 编辑：× 移除手动添加的那个（悬停那一行才显示），key 保持不变。
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-edit-fake-proxy").click();
    await expect(page.getByTestId("custom-id")).toBeDisabled();
    const manualRow = page.getByTestId("custom-model-manual-x");
    const removeManual = manualRow.getByTestId("custom-model-remove-manual-x");
    await page.mouse.move(0, 0);
    await expect(removeManual).toHaveCSS("opacity", "0");
    await manualRow.hover();
    await expect(removeManual).toHaveCSS("opacity", "1");
    await expect(removeManual).toHaveAttribute("title", "移除");
    await removeManual.click();
    await expect(manualRow).toHaveCount(0);
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    await expect(chips("fake-proxy")).toHaveCount(2);
    const edited = await readFile(file, "utf8");
    expect(edited).not.toContain("manual-x");
    expect(edited).toContain(`apiKey: ${SECRET}`);
    expect(edited).toContain("# 别动");

    // 校验错误显示在表单里：Base URL 不是 http(s)。
    await page.getByTestId("custom-edit-fake-proxy").click();
    await page.getByTestId("custom-base-url").fill("ftp://example.com");
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-save-error")).toContainText("http");
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
    await expect(page.getByTestId("settings")).toBeVisible(); // Esc 只关了表单

    // 删除：卡片上铅笔和垃圾桶两个图标按钮，垃圾桶先弹确认。先取消，再确认；取消后马上再点（上一个确认框还在放退出动画）也要能打开新的。
    await row.getByTestId("custom-delete-fake-proxy").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "取消" }).click();
    await expect(row).toBeVisible();
    await row.getByTestId("custom-delete-fake-proxy").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "删除" }).click();
    await expect(row).toHaveCount(0);
    const after = await readFile(file, "utf8");
    expect(after).not.toContain("fake-proxy");
    expect(after).toContain("# 我自己的模型配置");
    expect(after).toContain("keep-me # 别动");
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("窗口很矮时：接口类型下拉不出窗（展开那一侧放不下时列表在里面滚）；拉取后向下展开的选择浮层最高到可见区域底边", async () => {
  const models = Array.from({ length: 30 }, (_, index) => `fake-model-${index}`);
  const fake = await startFakeOpenAi({ apiKey: SECRET, models });
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-add").click();
    await expect(page.getByTestId("custom-provider-form")).toBeVisible();
    // 窗口最小（800×560）、字号最大（22，缩放 22/15）时的视口。
    await page.setViewportSize({ width: 545, height: 382 });
    const inWindow = async (selector: string) => {
      const box = (await page.locator(selector).first().boundingBox())!;
      return box.y >= 0 && box.y + box.height <= 382;
    };

    const api = page.getByTestId("custom-api");
    await api.scrollIntoViewIfNeeded();
    await api.click();
    const list = page.getByTestId("custom-api-list");
    await expect(list.getByRole("option")).toHaveCount(6);
    await expect.poll(() => inWindow('.ui-menu[data-floating]:has([data-testid="custom-api-list"])')).toBe(true);
    // 最后一项滚过去点得到。
    await list.getByRole("option").last().scrollIntoViewIfNeeded();
    await expect(list.getByRole("option").last()).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");

    await page.getByTestId("custom-id").fill("fake-proxy");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key").fill(SECRET);
    const fetch = page.getByTestId("custom-fetch");
    await fetch.scrollIntoViewIfNeeded();
    await fetch.click();
    const picker = page.getByTestId("custom-picker");
    await expect(picker.locator('[data-testid^="custom-pick-fake-model-"]')).toHaveCount(30);
    await expect.poll(() => inWindow(".cp-fetch > .ui-popover")).toBe(true);
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("自定义提供商：浮层只添加勾选的模型；换到不再列出某个模型的服务后拉取 → 标「已失效」、「移除失效的」一键去掉，保存后 models.yml 只剩上游还有的；拉取失败什么都不标", async () => {
  const before = await startFakeOpenAi({ models: ["model-a", "model-b", "model-c"] });
  const after = await startFakeOpenAi({ models: ["model-a"] });
  const { launched, agentDir } = await launchSettings();
  const file = path.join(agentDir, "models.yml");
  const savedIds = async () =>
    (parseYaml(await readFile(file, "utf8")) as { providers: Record<string, { models: { id: string }[] }> }).providers[
      "gone-relay"
    ]?.models.map((model) => model.id);
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    const form = page.getByTestId("custom-provider-form");
    await page.getByTestId("custom-add").click();
    await page.getByTestId("custom-id").fill("gone-relay");
    await page.getByTestId("custom-base-url").fill(before.baseUrl);
    await page.getByTestId("custom-key-mode-none").click();
    // 浮层里只勾 A、B：没勾的 C 不进列表。
    await pickModels(page, ["model-a", "model-b"]);
    await expect(page.getByTestId("custom-model-model-c")).toHaveCount(0);
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    expect(await savedIds()).toEqual(["model-a", "model-b"]);

    // 编辑：拉取失败（地址不通）什么都不标。
    await page.getByTestId("custom-edit-gone-relay").click();
    await page.getByTestId("custom-base-url").fill("http://127.0.0.1:1/v1");
    await page.getByTestId("custom-fetch").click();
    await expect(page.getByTestId("custom-fetch-notice")).toBeVisible();
    await expect(page.getByTestId("custom-model-vanished-model-b")).toHaveCount(0);
    await expect(page.getByTestId("custom-remove-vanished")).toHaveCount(0);

    // 换到只列 A 的服务、拉取成功：浮层里 A 是已添加；关掉浮层后 B 标"已失效"（悬停说明），工具栏出现"移除失效的 1 个"。
    await page.getByTestId("custom-base-url").fill(after.baseUrl);
    await page.getByTestId("custom-fetch").click();
    await expect(page.getByTestId("custom-pick-model-a")).toBeChecked();
    await expect(page.getByTestId("custom-pick-model-a")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("custom-picker")).toHaveCount(0);
    const badge = page.getByTestId("custom-model-vanished-model-b");
    await expect(badge).toHaveText("已失效");
    await expect(badge).toHaveAttribute("title", "刚拉取的模型列表里没有它");
    await expect(page.getByTestId("custom-model-vanished-model-a")).toHaveCount(0);
    const removeVanished = page.getByTestId("custom-remove-vanished");
    await expect(removeVanished).toHaveText("移除失效的 1 个");
    await removeVanished.click();
    await expect(page.getByTestId("custom-model-model-b")).toHaveCount(0);
    await expect(removeVanished).toHaveCount(0);
    await expect(page.getByTestId("custom-model-model-a")).toBeVisible();
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    expect(await savedIds()).toEqual(["model-a"]);
  } finally {
    await launched.close();
    await before.close();
    await after.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("只覆盖内置 provider 的条目（anthropic 下只有 modelOverrides）：编辑里改 key 和各模型的上下文，别的覆盖项原样，omp 真的用上", async () => {
  const { launched, agentDir } = await launchSettings();
  const file = path.join(agentDir, "models.yml");
  // 真实 omp 认的 anthropic 凭据：models.yml 的 apiKey 优先于订阅和凭据库（docs/architecture/custom-models.md）。
  const ompToken = () => {
    const env: NodeJS.ProcessEnv = { ...process.env, PI_CODING_AGENT_DIR: agentDir };
    delete env["ANTHROPIC_API_KEY"];
    delete env["ANTHROPIC_OAUTH_TOKEN"];
    try {
      return execFileSync("omp", ["token", "anthropic"], { env, encoding: "utf8", windowsHide: true }).trim();
    } catch {
      return null;
    }
  };
  try {
    const { page } = launched;
    await writeFile(
      file,
      "providers:\n  anthropic:\n    # 上下文窗口\n    modelOverrides:\n      claude-opus-5:\n        contextWindow: 1000000\n      claude-named:\n        name: Corp\n",
      "utf8",
    );
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-nav-providers").click();
    await setLocaleTheme(page, "zh-CN", "light");

    const row = page.getByTestId("custom-provider-anthropic");
    // 覆盖内置 provider 没有自己的端点：模型行列它覆盖了的模型。
    const overridden = row.getByTestId("custom-models-anthropic").locator(".cp-chip:not(.cp-chip-more)");
    await expect(overridden).toHaveText(["claude-opus-5"]);

    // 编辑：文件里写了上下文的模型勾着、带着原值；key 是"不设置"。
    await row.getByTestId("custom-edit-anthropic").click();
    const dialog = page.getByTestId("custom-override-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("custom-model-claude-opus-5")).toBeChecked();
    await expect(dialog.getByTestId("custom-model-contextWindow-claude-opus-5")).toHaveValue("1000000");
    await expect(dialog.getByTestId("custom-override-key-mode-none")).toHaveAttribute("aria-checked", "true");

    // 设 key、改上下文、手动加一个模型并设上下文。
    await dialog.getByTestId("custom-override-key-mode-literal").click();
    await expect(page.getByTestId("custom-override-save")).toBeDisabled();
    await dialog.getByTestId("custom-override-key").fill("sk-ant-e2e-key");
    await dialog.getByTestId("custom-model-contextWindow-claude-opus-5").fill("350k");
    await dialog.getByTestId("custom-manual-model").fill("claude-sonnet-5");
    await dialog.getByTestId("custom-manual-model").press("Enter");
    await dialog.getByTestId("custom-model-contextWindow-claude-sonnet-5").fill("400000");
    await expectNoOverflow(dialog);
    await page.getByTestId("custom-override-save").click();
    await expect(dialog).toHaveCount(0);
    await expect(overridden).toHaveText(["claude-opus-5", "claude-sonnet-5"]);
    const saved = await readFile(file, "utf8");
    expect(saved).toContain("apiKey: sk-ant-e2e-key");
    expect(saved).toContain("# 上下文窗口");
    expect(parseYaml(saved)).toMatchObject({
      providers: {
        anthropic: {
          modelOverrides: {
            "claude-opus-5": { contextWindow: 350000 },
            "claude-named": { name: "Corp" },
            "claude-sonnet-5": { contextWindow: 400000 },
          },
        },
      },
    });
    expect(ompToken()).toBe("sk-ant-e2e-key");
    // omp 采用了写进去的上下文窗口。
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            globalThis.studio
              .listModels(true)
              .then((models) =>
                models
                  .filter((model) => model.key.provider === "anthropic" && model.key.modelId === "claude-opus-5")
                  .map((model) => model.contextWindow),
              ),
          ),
        { timeout: 30_000 },
      )
      .toEqual([350000]);

    // 再编辑：key 改回不设置、取消 claude-sonnet-5 → apiKey 和它的覆盖项去掉，别的原样。
    await row.getByTestId("custom-edit-anthropic").click();
    await dialog.getByTestId("custom-override-key-mode-none").click();
    await dialog.getByTestId("custom-model-claude-sonnet-5").uncheck();
    await page.getByTestId("custom-override-save").click();
    await expect(dialog).toHaveCount(0);
    await expect(overridden).toHaveText(["claude-opus-5"]);
    const cleared = await readFile(file, "utf8");
    expect(cleared).not.toContain("apiKey");
    expect(cleared).not.toContain("claude-sonnet-5");
    expect(cleared).toContain("contextWindow: 350000");
    expect(cleared).toContain("name: Corp");
    expect(ompToken()).not.toBe("sk-ant-e2e-key");
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("自定义提供商：模型行里设思考、图片输入、上下文窗口、最大输出 → 写进 models.yml、omp 采用；自动的格子显示 omp 补的值", async () => {
  const fake = await startFakeOpenAi({ models: ["house-model", "house-plain"] });
  const { launched, agentDir } = await launchSettings();
  const file = path.join(agentDir, "models.yml");
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-add").click();
    await page.getByTestId("custom-id").fill("meta-proxy");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key-mode-none").click();
    await pickModels(page, ["house-model", "house-plain"]);

    for (const column of ["reasoning", "images"]) {
      await page.getByTestId(`custom-model-${column}-house-model`).click();
      await page
        .getByTestId(`custom-model-${column}-house-model-list`)
        .getByRole("option", { name: "支持", exact: true })
        .click();
    }
    const context = page.getByTestId("custom-model-contextWindow-house-model");
    // 写不成 token 数的不能保存。
    await context.fill("很大");
    await expect(context).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByTestId("custom-save")).toBeDisabled();
    await context.fill("272k");
    await page.getByTestId("custom-model-maxTokens-house-model").fill("32,000");
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);

    const written = await readFile(file, "utf8");
    expect(written).toContain("reasoning: true");
    expect(written).toContain("input: [ text, image ]");
    expect(written).toContain("contextWindow: 272000");
    expect(written).toContain("maxTokens: 32000");
    // 全是"自动"的模型只写 id。
    expect(written).toMatch(/- id: house-plain\s*$/);

    // omp 采用了写进去的值；house-plain 用 omp 的兜底。兜底的思考随 omp 版本变（18.13 不思考，18.22.2 思考），按 omp 报的值比。
    const metaModels = () =>
      page.evaluate(() =>
        globalThis.studio
          .listModels(true)
          .then((models) =>
            models
              .filter((model) => model.key.provider === "meta-proxy")
              .map((model) => [
                model.key.modelId,
                model.reasoning,
                model.acceptsImages,
                model.contextWindow,
                model.maxTokens,
              ]),
          ),
      );
    // house-plain 的思考不在这里比（见上），后面按 omp 报的值核对"自动"后面的提示。
    const withoutPlainReasoning = (rows: unknown[][]) =>
      rows.map(([id, reasoning, ...rest]) => (id === "house-plain" ? [id, ...rest] : [id, reasoning, ...rest]));
    await expect
      .poll(async () => withoutPlainReasoning(await metaModels()), { timeout: 30_000 })
      .toEqual([
        ["house-model", true, true, 272000, 32000],
        ["house-plain", false, 128000, 16384],
      ]);
    const plainReasoning = (await metaModels()).find((row) => row[0] === "house-plain")?.[1];

    // 再打开：写过的显示原值；自动的格子后面是 omp 现在用的值。
    await page.getByTestId("custom-edit-meta-proxy").click();
    await expect(page.getByTestId("custom-model-contextWindow-house-model")).toHaveValue("272000");
    await expect(page.getByTestId("custom-model-reasoning-house-model")).toContainText("支持");
    await expect(page.getByTestId("custom-model-contextWindow-house-plain")).toHaveAttribute(
      "placeholder",
      "自动 · 128K",
    );
    await expect(page.getByTestId("custom-model-reasoning-house-plain")).toContainText(
      plainReasoning === true ? "自动 · 支持" : "自动 · 不支持",
    );
    await expectNoOverflow(page.getByTestId("custom-provider-form"));

    // 换回自动 → 这一项从文件里去掉。
    await page.getByTestId("custom-model-contextWindow-house-model").fill("");
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    const cleared = await readFile(file, "utf8");
    expect(cleared).not.toContain("contextWindow");
    expect(cleared).toContain("maxTokens: 32000");
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("自定义提供商：模型标成生图 → models.yml 写 api: openai-images、omp 当生图模型列出；角色 Image 里选得到；工具页打开图片生成", async () => {
  const fake = await startFakeOpenAi({ models: ["chat-a", "img-a"] });
  const { launched, agentDir } = await launchSettings();
  const file = path.join(agentDir, "models.yml");
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-add").click();
    const form = page.getByTestId("custom-provider-form");
    await page.getByTestId("custom-id").fill("img-proxy");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key-mode-none").click();
    await pickModels(page, ["chat-a", "img-a"]);

    // 标成生图：对话的四项参数不再出现。
    await expect(page.getByTestId("custom-model-kind-img-a")).toContainText("对话");
    await page.getByTestId("custom-model-kind-img-a").click();
    await page.getByTestId("custom-model-kind-img-a-list").getByRole("option", { name: "生图", exact: true }).click();
    await expect(page.getByTestId("custom-model-kind-img-a")).toContainText("生图");
    await expect(page.getByTestId("custom-model-reasoning-img-a")).toHaveCount(0);
    await expect(page.getByTestId("custom-model-contextWindow-img-a")).toHaveCount(0);
    await expect(page.getByTestId("custom-model-reasoning-chat-a")).toBeVisible();
    await page.setViewportSize({ width: 900, height: 900 });
    for (const locale of ["zh-CN", "ru", "en"] as const) {
      await setLocaleTheme(page, locale, "light");
      await expectNoOverflow(form);
    }
    await setLocaleTheme(page, "zh-CN", "light");
    await page.setViewportSize({ width: 1200, height: 900 });

    // Anthropic 接口不能生图：新标的生图模型存不了，对话模型的类型改不成生图。
    const api = page.getByTestId("custom-api");
    await api.click();
    await page
      .getByTestId("custom-api-list")
      .getByRole("option", { name: /Anthropic Messages/ })
      .click();
    await expect(page.getByTestId("custom-save")).toBeDisabled();
    await expect(page.getByTestId("custom-model-kind-chat-a")).toBeDisabled();
    await api.click();
    await page
      .getByTestId("custom-api-list")
      .getByRole("option", { name: /OpenAI Chat Completions/ })
      .click();
    await expect(page.getByTestId("custom-save")).toBeEnabled();
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);

    const written = parseYaml(await readFile(file, "utf8")) as {
      providers: Record<string, { api: string; models: Record<string, unknown>[] }>;
    };
    expect(written.providers["img-proxy"]?.api).toBe("openai-completions");
    expect(written.providers["img-proxy"]?.models).toEqual([{ id: "chat-a" }, { id: "img-a", api: "openai-images" }]);

    // omp 把它当生图模型（不在对话模型里）。
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            globalThis.studio
              .listRunnerModels()
              .then((models) =>
                models
                  .filter((model) => model.key.provider === "img-proxy")
                  .map((model) => [model.key.modelId, model.kind]),
              ),
          ),
        { timeout: 30_000 },
      )
      .toEqual([["img-a", "image"]]);

    // 模型角色 → Image：选得到这个模型，写 modelRoles.image。
    const config = path.join(agentDir, "config.yml");
    const settings = async () =>
      (parseYaml(await readFile(config, "utf8").catch(() => "")) ?? {}) as Record<string, unknown>;
    await page.getByTestId("settings-nav-models").click();
    await page.getByTestId("setting-role-image").click();
    await page.getByTestId("setting-role-image-search").fill("img-a");
    await expect(page.getByRole("option", { name: "chat-a" })).toHaveCount(0);
    await page.getByRole("option", { name: "img-a" }).click();
    await expect
      .poll(async () => ((await settings())["modelRoles"] as Record<string, string> | undefined)?.["image"], {
        timeout: 30_000,
      })
      .toBe("img-proxy/img-a");

    // 工具与权限：图片生成在常用项里，打开写 generate_image.enabled。
    await page.getByTestId("settings-nav-tools").click();
    const toggle = page.getByTestId("cfg-generate_image.enabled").getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "false", { timeout: 30_000 });
    await toggle.click();
    await expect
      .poll(async () => ((await settings())["generate_image"] as Record<string, unknown> | undefined)?.["enabled"], {
        timeout: 10_000,
      })
      .toBe(true);

    // 再打开：类型还是生图。
    await page.getByTestId("settings-nav-providers").click();
    await page.getByTestId("custom-edit-img-proxy").click();
    await expect(page.getByTestId("custom-model-kind-img-a")).toContainText("生图");
    await expect(page.getByTestId("custom-model-kind-chat-a")).toContainText("对话");
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("自定义提供商：认得出的生图模型类型自动填成生图（中转站标了生图端点 / 公开目录说只出图；只列 openai 端点不算不是）；改回对话后不再改", async () => {
  const catalog = {
    // 上下文只用来看出编辑时目录查完了（对话模型才预填）。
    openai: {
      models: { "dall-e-x": { modalities: { input: ["text"], output: ["image"] }, limit: { context: 4096 } } },
    },
    bfl: { models: { "flux-x": { modalities: { input: ["text"], output: ["image"] } } } },
    google: { models: { "gem-image-x": { modalities: { input: ["text", "image"], output: ["text", "image"] } } } },
    vendor: { models: { "seedream-x": { modalities: { input: ["text", "image"], output: ["image"] } } } },
  };
  const fake = await startFakeOpenAi({
    models: ["chat-b", "relay-img", "dall-e-x", "gem-image-x", "seedream-x"],
    // new-api 按名字猜端点：名字不在它表里的生图模型（seedream-x）只列 openai，要靠公开目录认出来。
    endpointTypes: { "chat-b": ["openai"], "relay-img": ["image-generation", "openai"], "seedream-x": ["openai"] },
    catalog,
  });
  const { launched, agentDir } = await launchSettings({ catalogUrl: fake.catalogUrl });
  const file = path.join(agentDir, "models.yml");
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-add").click();
    await page.getByTestId("custom-id").fill("auto-img");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key-mode-none").click();
    await pickModels(page, ["chat-b", "relay-img", "dall-e-x", "gem-image-x", "seedream-x"]);
    const kind = (modelId: string) => page.getByTestId(`custom-model-kind-${modelId}`);
    await expect(kind("relay-img")).toContainText("生图");
    await expect(kind("dall-e-x")).toContainText("生图");
    // 又出文字又出图的（Gemini 图片模型）在 OpenAI 兼容接口下不当生图。
    await expect(kind("gem-image-x")).toContainText("对话");
    await expect(kind("chat-b")).toContainText("对话");
    await expect(kind("seedream-x")).toContainText("生图");
    await expect(page.getByTestId("custom-model-reasoning-relay-img")).toHaveCount(0);

    // 手动加的也认。
    await page.getByTestId("custom-manual-model").fill("flux-x");
    await page.getByTestId("custom-manual-add").click();
    await expect(kind("flux-x")).toContainText("生图");

    // 用户改回对话：不再被改回去。
    await kind("dall-e-x").click();
    await page
      .getByTestId("custom-model-kind-dall-e-x-list")
      .getByRole("option", { name: "对话", exact: true })
      .click();
    await expect(kind("dall-e-x")).toContainText("对话");
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    const written = parseYaml(await readFile(file, "utf8")) as {
      providers: Record<string, { models: Record<string, unknown>[] }>;
    };
    expect(written.providers["auto-img"]?.models).toEqual([
      { id: "chat-b" },
      { id: "relay-img", api: "openai-images" },
      { id: "dall-e-x" },
      // 当对话模型照常预填（图片输入；目录没说思考 = 不思考，明确写上）。
      { id: "gem-image-x", reasoning: false, input: ["text", "image"] },
      { id: "seedream-x", api: "openai-images" },
      { id: "flux-x", api: "openai-images" },
    ]);

    await page.getByTestId("custom-edit-auto-img").click();
    await expect(kind("relay-img")).toContainText("生图");
    await expect(page.getByTestId("custom-model-reasoning-dall-e-x")).not.toContainText("自动", { timeout: 30_000 });
    await expect(page.getByTestId("custom-model-contextWindow-dall-e-x")).toHaveValue("");
    await expect(kind("dall-e-x")).toContainText("对话");
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("自定义提供商：已保存模型的自动上下文不预填，新模型按公开目录预填；omp 认识的不动", async () => {
  // kimi-k3 在 omp 的内置表里（能思考、1M 上下文），目录里故意写成别的值：不能拿来覆盖。
  // 认不出的那个用虚构 id：真实模型名迟早进 omp 的内置表（omp 18.20.2 已认识 kimi-k3.1-pro），前提就不成立了。
  const catalog = {
    moonshotai: {
      models: {
        "kimi-e2e-unlisted": {
          reasoning: true,
          modalities: { input: ["text", "image"] },
          limit: { context: 1_048_576 },
        },
        "kimi-k3": { reasoning: true, modalities: { input: ["text", "image"] }, limit: { context: 262_144 } },
        // 目录说不思考：要明确填成不支持，留自动的话 omp 18.22.2 会把它当思考模型。
        "plain-e2e-unlisted": { reasoning: false, modalities: { input: ["text"] }, limit: { context: 32_000 } },
      },
    },
  };
  const fake = await startFakeOpenAi({ models: ["kimi-e2e-unlisted", "plain-e2e-unlisted", "house-plain"], catalog });
  const { launched, agentDir } = await launchSettings({
    catalogUrl: fake.catalogUrl,
    prepare: (dir) =>
      writeFile(
        path.join(dir, "models.yml"),
        `providers:\n  saved-relay:\n    baseUrl: ${fake.baseUrl}\n    apiKey: sk-test\n    api: openai-completions\n    models:\n      - id: kimi-e2e-unlisted\n      - id: kimi-k3\n`,
      ),
  });
  const file = path.join(agentDir, "models.yml");
  const modelsOf = async (provider: string) =>
    (parseYaml(await readFile(file, "utf8")) as { providers: Record<string, { models: Record<string, unknown>[] }> })
      .providers[provider]?.models;
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");

    // 已保存、全是自动：等目录预填完思考和图片输入，上下文仍留自动；omp 认识的 kimi-k3 也不动。
    await page.getByTestId("custom-edit-saved-relay").click();
    for (const column of ["reasoning", "images"]) {
      const cell = page.getByTestId(`custom-model-${column}-kimi-e2e-unlisted`);
      await expect(cell).not.toContainText("自动", { timeout: 30_000 });
      await expect(cell).toContainText("支持");
    }
    await expect(page.getByTestId("custom-model-contextWindow-kimi-e2e-unlisted")).toHaveValue("");
    await expect(page.getByTestId("custom-model-contextWindow-kimi-e2e-unlisted")).toHaveAttribute(
      "placeholder",
      /^自动/,
    );
    expect(await modelsOf("saved-relay")).toEqual([{ id: "kimi-e2e-unlisted" }, { id: "kimi-k3" }]);
    await expect(page.getByTestId("custom-model-reasoning-kimi-k3")).toContainText("自动 · 支持");
    await expect(page.getByTestId("custom-model-contextWindow-kimi-k3")).toHaveValue("");
    // 在已有 provider 中手动新增的模型仍预填，不能简单地按 provider 是否已保存判断。
    await page.getByTestId("custom-manual-model").fill("plain-e2e-unlisted");
    await page.getByTestId("custom-manual-add").click();
    await expect(page.getByTestId("custom-model-contextWindow-plain-e2e-unlisted")).toHaveValue("32000");
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    expect(await modelsOf("saved-relay")).toEqual([
      { id: "kimi-e2e-unlisted", reasoning: true, input: ["text", "image"] },
      { id: "kimi-k3" },
      { id: "plain-e2e-unlisted", reasoning: false, contextWindow: 32_000 },
    ]);

    // 新拉取的：目录里有的预填，没有的还是自动。
    await page.getByTestId("custom-add").click();
    await page.getByTestId("custom-id").fill("new-relay");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key-mode-none").click();
    await pickModels(page, ["kimi-e2e-unlisted", "plain-e2e-unlisted", "house-plain"]);
    await expect(page.getByTestId("custom-model-contextWindow-kimi-e2e-unlisted")).toHaveValue("1048576");
    await expect(page.getByTestId("custom-model-contextWindow-plain-e2e-unlisted")).toHaveValue("32000");
    await expect(page.getByTestId("custom-model-reasoning-plain-e2e-unlisted")).toContainText("不支持");
    await expect(page.getByTestId("custom-model-reasoning-plain-e2e-unlisted")).not.toContainText("自动");
    await expect(page.getByTestId("custom-model-reasoning-house-plain")).toContainText("自动");
    await expect(page.getByTestId("custom-model-contextWindow-house-plain")).toHaveValue("");
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    expect(await modelsOf("new-relay")).toEqual([
      { id: "kimi-e2e-unlisted", reasoning: true, input: ["text", "image"], contextWindow: 1_048_576 },
      { id: "plain-e2e-unlisted", reasoning: false, contextWindow: 32_000 },
      { id: "house-plain" },
    ]);

    // 清空已保存的 1M 并重开；思考也暂设自动，用它确认重开后目录查询已经完成。
    await page.getByTestId("custom-edit-new-relay").click();
    await expect(page.getByTestId("custom-model-contextWindow-kimi-e2e-unlisted")).toHaveValue("1048576");
    await page.getByTestId("custom-model-contextWindow-kimi-e2e-unlisted").fill("");
    await page.getByTestId("custom-model-reasoning-kimi-e2e-unlisted").click();
    await page
      .getByTestId("custom-model-reasoning-kimi-e2e-unlisted-list")
      .getByRole("option", { name: /^自动/ })
      .click();
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    expect((await modelsOf("new-relay"))?.[0]).toEqual({ id: "kimi-e2e-unlisted", input: ["text", "image"] });

    await page.getByTestId("custom-edit-new-relay").click();
    await expect(page.getByTestId("custom-model-reasoning-kimi-e2e-unlisted")).not.toContainText("自动", {
      timeout: 30_000,
    });
    await expect(page.getByTestId("custom-model-contextWindow-kimi-e2e-unlisted")).toHaveValue("");
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    expect((await modelsOf("new-relay"))?.[0]).toEqual({
      id: "kimi-e2e-unlisted",
      reasoning: true,
      input: ["text", "image"],
    });

    // 新 provider 的自动发现预览也是新模型，仍按目录预填。
    await page.getByTestId("custom-add").click();
    await page.getByTestId("custom-id").fill("new-discovery");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key-mode-none").click();
    await page.getByTestId("custom-discovery").click();
    await expect(page.getByTestId("custom-model-contextWindow-kimi-e2e-unlisted")).toHaveValue("1048576", {
      timeout: 30_000,
    });
    await expect(page.getByTestId("custom-model-contextWindow-plain-e2e-unlisted")).toHaveValue("32000");
    await page.getByTestId("custom-cancel").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("自定义提供商：已发现模型清空上下文并保存后，重新编辑仍为自动", async () => {
  const modelId = "discovery-e2e-unlisted";
  const catalog = {
    vendor: { models: { [modelId]: { reasoning: true, limit: { context: 1_048_576 } } } },
  };
  const fake = await startFakeOpenAi({ models: [modelId], catalog });
  const { launched, agentDir } = await launchSettings({
    catalogUrl: fake.catalogUrl,
    prepare: (dir) =>
      writeFile(
        path.join(dir, "models.yml"),
        `providers:\n  saved-discovery:\n    baseUrl: ${fake.baseUrl}\n    auth: none\n    api: openai-completions\n    discovery: { type: openai-models-list }\n    modelOverrides:\n      ${modelId}:\n        contextWindow: 1048576\n`,
      ),
  });
  const file = path.join(agentDir, "models.yml");
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-edit-saved-discovery").click();
    const context = page.getByTestId(`custom-model-contextWindow-${modelId}`);
    const reasoning = page.getByTestId(`custom-model-reasoning-${modelId}`);
    await expect(context).toHaveValue("1048576", { timeout: 30_000 });
    await expect(reasoning).not.toContainText("自动", { timeout: 30_000 });
    await context.fill("");
    await reasoning.click();
    await page.getByTestId(`custom-model-reasoning-${modelId}-list`).getByRole("option", { name: /^自动/ }).click();
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    expect(await readFile(file, "utf8")).not.toContain("contextWindow");

    await page.getByTestId("custom-edit-saved-discovery").click();
    await expect(reasoning).not.toContainText("自动", { timeout: 30_000 });
    await expect(context).toHaveValue("");
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    expect(await readFile(file, "utf8")).not.toContain("contextWindow");
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("自定义提供商：自动发现模型——开关写 discovery、不用勾模型；表里就是发现的模型（保存前按同一个列表接口预览），不能逐个移除、能设能力参数（写进 modelOverrides）；上游下架后刷新模型就消失；关掉后回到手动挑选、去掉 discovery", async () => {
  // 可变的模型列表：后面去掉 disc-b，看它在 omp 刷新后从表里消失。
  const upstream = ["disc-a", "disc-b"];
  const fake = await startFakeOpenAi({ models: upstream });
  const { launched, agentDir } = await launchSettings();
  const file = path.join(agentDir, "models.yml");
  try {
    const { page } = launched;
    await writeFile(
      file,
      "# 我自己的模型配置\nproviders:\n  # 本地的\n  other-local:\n    baseUrl: http://127.0.0.1:9/v1\n    auth: none\n    api: openai-completions\n    models:\n      - id: keep-me # 别动\n",
      "utf8",
    );
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-nav-providers").click();
    await setLocaleTheme(page, "zh-CN", "light");
    await expect(page.getByTestId("custom-provider-other-local")).toBeVisible();

    await page.getByTestId("custom-add").click();
    const form = page.getByTestId("custom-provider-form");
    await expect(form).toBeVisible();
    await page.getByTestId("custom-id").fill("fake-disco");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key-mode-none").click();
    // 没勾任何模型、也没开自动发现：不能保存；打开开关后可以。
    await expect(page.getByTestId("custom-save")).toBeDisabled();
    await page.getByTestId("custom-discovery").click();
    await expect(page.getByTestId("custom-discovery")).toHaveAttribute("aria-checked", "true");
    // 开关的悬停说明：上游的模型自动出现和消失，开着时不能逐个移除，要自己挑就关掉。
    // 刚点过开关：提示收起、指针离开之前不再出（title 被自绘提示拿着，不放回，免得出原生提示）。移开再悬停，断言画出来的提示。
    await page.getByTestId("custom-id").hover();
    await page.getByTestId("custom-discovery-label").hover();
    await expect(page.getByTestId("tooltip")).toContainText(/不能逐个移除.*关掉/);
    // 还没保存：omp 没读过这个条目，表里按同一个列表接口预览发现的模型；拉取按钮和 × 都没有，发现的行没有类型列。
    await expect(page.getByTestId("custom-model-disc-a")).toBeVisible();
    await expect(page.getByTestId("custom-model-disc-b")).toBeVisible();
    await expect(page.getByTestId("custom-fetch")).toHaveCount(0);
    await expect(page.getByTestId("custom-model-remove-disc-a")).toHaveCount(0);
    await expect(page.getByTestId("custom-model-kind-disc-a")).toHaveCount(0);
    await page.getByTestId("custom-model-contextWindow-disc-a").fill("272k");
    await expect(page.getByTestId("custom-save")).toBeEnabled();
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    await expect(page.getByTestId("custom-provider-fake-disco")).toContainText("运行时发现模型");

    // 文件：只加了 fake-disco 这一层，里面是默认的 discovery.type；别的内容原样。
    const written = await readFile(file, "utf8");
    expect(written).toContain("# 我自己的模型配置");
    expect(written).toContain("# 本地的");
    expect(written).toContain("keep-me # 别动");
    expect(written).toMatch(/fake-disco:[\s\S]*discovery:\s+type: openai-models-list/);
    expect(written).not.toContain("- id: disc-a"); // 发现的模型不写进 models[]
    expect(written).toMatch(/fake-disco:[\s\S]*modelOverrides:\s+disc-a:\s+contextWindow: 272000/);
    expect(written).not.toMatch(/modelOverrides:[\s\S]*disc-b/); // 全是自动的不写覆盖项

    // omp 重新加载后从假服务的 /models 读到模型，disc-a 用上覆盖项里的上下文窗口。
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            globalThis.studio
              .listModels(true)
              .then((models) =>
                models
                  .filter((model) => model.key.provider === "fake-disco")
                  .map((model) => [model.key.modelId, model.contextWindow]),
              ),
          ),
        { timeout: 30_000 },
      )
      .toEqual([
        ["disc-a", 272000],
        ["disc-b", 128000],
      ]);

    // 编辑：开关是开的；表里是 omp 发现的模型，和别的行一样能设参数、没有 ×；"自动"后面是 omp 现在的值。
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-edit-fake-disco").click();
    await expect(page.getByTestId("custom-discovery")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("custom-model-contextWindow-disc-a")).toHaveValue("272000", { timeout: 30_000 });
    await expect(page.getByTestId("custom-model-contextWindow-disc-b")).toHaveAttribute("placeholder", "自动 · 128K");
    await expect(page.getByTestId("custom-model-remove-disc-b")).toHaveCount(0);
    await page.getByTestId("custom-cancel").click();
    await expect(form).toHaveCount(0);

    // 上游下架 disc-b，刷新模型（omp models refresh 跑完，按钮回到可点，成功不弹气泡）后它从 omp 的列表和表里消失。
    upstream.splice(1, 1);
    await page.getByTestId("custom-refresh").click();
    await expect(page.getByTestId("custom-refresh")).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("custom-refresh")).toBeEnabled({ timeout: 90_000 });
    await expect(page.getByTestId("custom-load-failed")).toHaveCount(0);

    await expect
      .poll(
        () =>
          page.evaluate(() =>
            globalThis.studio
              .listModels(true)
              .then((models) =>
                models.filter((model) => model.key.provider === "fake-disco").map((model) => model.key.modelId),
              ),
          ),
        { timeout: 30_000 },
      )
      .toEqual(["disc-a"]);

    // 再编辑：只剩 disc-a。关掉开关回到手动挑选：发现的行消失、拉取按钮回来；手动加一个模型再保存 → discovery 去掉，别的内容不动。
    await setLocaleTheme(page, "zh-CN", "light");
    await page.getByTestId("custom-edit-fake-disco").click();
    await expect(page.getByTestId("custom-model-disc-a")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("custom-model-disc-b")).toHaveCount(0);
    await page.getByTestId("custom-discovery").click();
    await expect(page.getByTestId("custom-model-disc-a")).toHaveCount(0);
    await expect(page.getByTestId("custom-fetch")).toBeVisible();
    await expect(page.getByTestId("custom-save")).toBeDisabled(); // 没有模型、也没开发现
    await page.getByTestId("custom-manual-model").fill("manual-only");
    await page.getByTestId("custom-manual-model").press("Enter");
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    const off = await readFile(file, "utf8");
    expect(off).not.toContain("discovery:");
    expect(off).toContain("- id: manual-only");
    expect(off).toContain("keep-me # 别动");
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("自定义提供商：环境变量形式的 key——models.yml 只写变量名，key 写进 agent 目录的 .env；删除后没人用的那一行也删掉，别的行原样", async () => {
  const fake = await startFakeOpenAi({ apiKey: SECRET, models: ["fake-chat"] });
  const { launched, agentDir } = await launchSettings();
  const file = path.join(agentDir, "models.yml");
  const envFile = path.join(agentDir, ".env");
  try {
    const { page } = launched;
    await writeFile(envFile, "# 我的 key\r\nHF_TOKEN=hf-keep\r\n", "utf8");
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-nav-providers").click();
    await setLocaleTheme(page, "zh-CN", "light");

    await page.getByTestId("custom-add").click();
    const form = page.getByTestId("custom-provider-form");
    await page.getByTestId("custom-id").fill("env-proxy");
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-key-mode-env").click();
    // 变量名按 ID 预填。
    await expect(page.getByTestId("custom-key")).toHaveValue("ENV_PROXY_API_KEY");
    await page.getByTestId("custom-key").fill("Pro_E2E_KEY");
    const value = page.getByTestId("custom-key-env-value");
    await expect(value).toHaveAttribute("type", "password");
    await value.fill(SECRET);
    // 拉取用刚填的值（还没写进 .env）。
    await pickModels(page, ["fake-chat"]);
    // 这个变量哪里都没有值：值清空就不能保存。
    const save = page.getByTestId("custom-save");
    await expect(save).toBeEnabled();
    await value.fill("");
    await expect(save).toBeDisabled();
    await value.fill(SECRET);
    await save.click();
    await expect(form).toHaveCount(0);

    const row = page.getByTestId("custom-provider-env-proxy");
    await expect(row).toBeVisible();
    expect(await page.locator("body").innerText()).not.toContain(SECRET);
    const yml = await readFile(file, "utf8");
    expect(yml).toContain("apiKey: Pro_E2E_KEY");
    expect(yml).not.toContain(SECRET);
    expect(await readFile(envFile, "utf8")).toBe(`# 我的 key\r\nHF_TOKEN=hf-keep\r\nPro_E2E_KEY=${SECRET}\r\n`);

    // 编辑：变量名没改时值框提示“已设置”，留空保存不动 .env。
    await page.getByTestId("custom-edit-env-proxy").click();
    await expect(page.getByTestId("custom-key")).toHaveValue("Pro_E2E_KEY");
    await expect(page.getByTestId("custom-key-env-value")).toHaveAttribute("placeholder", "已设置，留空保持不变");
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    expect(await readFile(envFile, "utf8")).toContain(`Pro_E2E_KEY=${SECRET}`);

    await row.getByTestId("custom-delete-env-proxy").click();
    await expect(page.getByRole("alertdialog")).toContainText(".env");
    await page.getByRole("alertdialog").getByRole("button", { name: "删除" }).click();
    // 删除后主进程先关掉服务进程的 omp、等它退出（reloadServiceModels）再返回，行才消失：等的是 omp。
    await expect(row).toHaveCount(0, { timeout: 30_000 });
    expect(await readFile(envFile, "utf8")).toBe("# 我的 key\r\nHF_TOKEN=hf-keep\r\n");
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("自定义提供商：读不懂的 models.yml 显示错误，不覆盖文件", async () => {
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await writeFile(path.join(agentDir, "models.yml"), "providers: [1, 2", "utf8");
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-nav-providers").click();
    await setLocaleTheme(page, "en", "light");
    await expect(page.getByTestId("custom-load-failed")).toBeVisible();
    await expect(page.getByTestId("custom-add")).toBeDisabled();
    expect(await readFile(path.join(agentDir, "models.yml"), "utf8")).toBe("providers: [1, 2");
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("自定义提供商：编辑里用文件里的连接拉取失败 → 卡片元信息行开头标出 key 无效 / 地址不通；换了能用的 key 拉取成功或改了地址后去掉", async () => {
  const fake = await startFakeOpenAi({ apiKey: SECRET, models: ["fake-chat"] });
  const { launched, agentDir } = await launchSettings();
  try {
    const { page } = launched;
    await writeFile(
      path.join(agentDir, "models.yml"),
      [
        "providers:",
        "  bad-key:",
        `    baseUrl: ${fake.baseUrl}`,
        "    apiKey: wrong-key",
        "    api: openai-completions",
        "    models:",
        "      - id: fake-chat",
        "  bad-url:",
        "    baseUrl: http://127.0.0.1:1/v1",
        "    auth: none",
        "    api: openai-completions",
        "    models:",
        "      - id: fake-chat",
        "",
      ].join("\n"),
      "utf8",
    );
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-nav-providers").click();
    await setLocaleTheme(page, "zh-CN", "light");
    const badKey = page.getByTestId("custom-provider-bad-key");
    const badUrl = page.getByTestId("custom-provider-bad-url");
    await expect(badKey).toBeVisible();
    await expect(page.getByTestId("custom-fetch-failed-bad-key")).toHaveCount(0);

    // key 被拒：不改连接直接拉取，取消后卡片上标出来，悬停是完整原因。
    const form = page.getByTestId("custom-provider-form");
    await badKey.getByTestId("custom-edit-bad-key").click();
    await page.getByTestId("custom-fetch").click();
    await expect(page.getByTestId("custom-fetch-notice")).toBeVisible();
    await page.getByTestId("custom-cancel").click();
    await expect(form).toHaveCount(0);
    const keyBadge = badKey.getByTestId("custom-fetch-failed-bad-key");
    await expect(keyBadge).toHaveText("key 无效");
    await expect(keyBadge).toHaveAttribute("title", /拒绝了这个 key（401）/);

    // 地址不通。
    await badUrl.getByTestId("custom-edit-bad-url").click();
    await page.getByTestId("custom-fetch").click();
    await expect(page.getByTestId("custom-fetch-notice")).toBeVisible();
    await page.getByTestId("custom-cancel").click();
    await expect(form).toHaveCount(0);
    await expect(badUrl.getByTestId("custom-fetch-failed-bad-url")).toHaveText("地址不通");
    await expectNoOverflow(page.getByTestId("custom-providers"));

    // 拉取用的是改过、没保存的连接：取消后卡片不变。
    await badKey.getByTestId("custom-edit-bad-key").click();
    await page.getByTestId("custom-key-mode-literal").click();
    await page.getByTestId("custom-key").fill(SECRET);
    await page.getByTestId("custom-fetch").click();
    // 拉取成功：选择浮层里已保存的模型显示为已添加。
    await expect(page.getByTestId("custom-pick-fake-chat")).toBeDisabled();
    await page.getByTestId("custom-cancel").click();
    await expect(form).toHaveCount(0);
    await expect(keyBadge).toHaveText("key 无效");

    // 换上能用的 key、拉取成功再保存：去掉。
    await badKey.getByTestId("custom-edit-bad-key").click();
    await page.getByTestId("custom-key-mode-literal").click();
    await page.getByTestId("custom-key").fill(SECRET);
    await page.getByTestId("custom-fetch").click();
    await expect(page.getByTestId("custom-fetch-notice")).toHaveCount(0);
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    await expect(keyBadge).toHaveCount(0);

    // 改了地址、没再拉取就保存：原来的结果不再适用，也去掉。
    await badUrl.getByTestId("custom-edit-bad-url").click();
    await page.getByTestId("custom-base-url").fill(fake.baseUrl);
    await page.getByTestId("custom-save").click();
    await expect(form).toHaveCount(0);
    await expect(badUrl.getByTestId("custom-fetch-failed-bad-url")).toHaveCount(0);
  } finally {
    await launched.close();
    await fake.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("自定义提供商：anthropic-messages 没写 auth → 卡片标出缓存不命中；编辑后保存一次补上 auth: apiKey、徽标消失", async () => {
  const { launched, agentDir } = await launchSettings();
  const file = path.join(agentDir, "models.yml");
  try {
    const { page } = launched;
    await writeFile(
      file,
      [
        "providers:",
        "  relay-with-a-rather-long-provider-name:",
        "    baseUrl: http://127.0.0.1:9",
        `    apiKey: ${SECRET}`,
        "    api: anthropic-messages",
        "    models:",
        "      - id: kimi-k3",
        "",
      ].join("\n"),
      "utf8",
    );
    await page.getByTestId("settings-nav-general").click();
    await page.getByTestId("settings-nav-providers").click();
    const id = "relay-with-a-rather-long-provider-name";
    const card = page.getByTestId(`custom-provider-${id}`);
    const badge = card.getByTestId(`custom-oauth-shaping-${id}`);
    await page.setViewportSize({ width: 900, height: 800 });
    for (const [locale, text] of [
      ["zh-CN", "缓存不命中"],
      ["en", "Cache misses"],
    ] as const) {
      await setLocaleTheme(page, locale, "light");
      await expect(badge).toHaveText(text);
      await expectNoOverflow(page.getByTestId("custom-providers"));
    }
    await expect(badge).toHaveAttribute("title", /Edit/);

    await card.getByTestId(`custom-edit-${id}`).click();
    await page.getByTestId("custom-save").click();
    await expect(page.getByTestId("custom-provider-form")).toHaveCount(0);
    await expect(badge).toHaveCount(0);
    const saved = parseYaml(await readFile(file, "utf8")) as { providers: Record<string, Record<string, unknown>> };
    expect(saved.providers[id]).toMatchObject({ apiKey: SECRET, api: "anthropic-messages", auth: "apiKey" });
    // 补写的 auth 紧跟在 apiKey 后面，不落在 models 下面。
    expect(Object.keys(saved.providers[id] ?? {})).toEqual(["baseUrl", "apiKey", "auth", "api", "models"]);
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("自定义提供商卡片：端点去掉协议；模型一行放不下收成 +N（悬停列全部）；图标按第一个模型的品牌；窄了 +N 跟着变", async () => {
  const many = [
    "gpt-5.6-sol",
    "gpt-6-astra",
    "gpt-6.1-terra",
    "gpt-6.1-luna",
    "gpt-6.2-nova",
    "gpt-6.2-vega",
    "gpt-6.3-orion",
  ];
  const { launched, agentDir } = await launchSettings({
    prepare: (dir) =>
      writeFile(
        path.join(dir, "models.yml"),
        "providers:\n" +
          "  relay-gpt:\n    baseUrl: https://relay.example.com/v1/\n    auth: none\n    api: openai-responses\n    models:\n" +
          many.map((id) => `      - id: ${id}\n`).join("") +
          "  relay-misc:\n    baseUrl: http://127.0.0.1:9/v1\n    auth: none\n    api: openai-completions\n    models:\n      - id: house-model\n",
        "utf8",
      ),
  });
  try {
    const { page } = launched;
    await setLocaleTheme(page, "zh-CN", "light");
    const row = page.getByTestId("custom-provider-relay-gpt");
    await expect(row.locator(".cp-endpoint")).toHaveText("relay.example.com/v1");
    await expect(row.locator(".cp-endpoint")).toHaveAttribute("title", "https://relay.example.com/v1/");
    await expect(row.locator("[data-logo]")).toHaveAttribute("data-logo", "openai");
    await expect(page.getByTestId("custom-provider-relay-misc").locator("[data-logo]")).toHaveCount(0);

    const chips = row.getByTestId("custom-models-relay-gpt");
    await expect(chips).toHaveAttribute("title", many.join("\n"));
    const shown = chips.locator(".cp-chip:not(.cp-chip-more):not([data-cut])");
    const more = chips.locator(".cp-chip-more");
    /** 露出的标签数 + N 恰好是全部；+N 在最后一个露出的标签后面、不出框。 */
    const check = async (): Promise<number> => {
      const count = await shown.count();
      expect(count).toBeGreaterThan(0);
      await expect(more).toBeVisible();
      await expect(more).toHaveText(`+${many.length - count}`);
      const box = (await chips.boundingBox())!;
      const last = (await shown.nth(count - 1).boundingBox())!;
      const plus = (await more.boundingBox())!;
      expect(last.x + last.width).toBeLessThanOrEqual(plus.x);
      expect(plus.x + plus.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      return count;
    };
    await expect.poll(() => shown.count()).toBeLessThan(many.length);
    const wide = await check();
    await page.setViewportSize({ width: 900, height: 900 });
    await expect.poll(() => shown.count()).toBeLessThan(wide);
    await check();
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
