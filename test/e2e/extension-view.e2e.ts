// 扩展的自绘界面（`ctx.ui.custom` 返回 `{ render, handleInput }`，issue #31）：omp 画成 `rows` 节点，键盘归它，
// 按键、打字原样写进伪终端交给扩展（判定见 shared/tsp/gate.ts 的 isExtensionView）。弹窗（overlay）和换掉输入框两种位置都查。
// 真实 omp（PATH 上的）+ 临时 PI_CODING_AGENT_DIR（里面放一个测试扩展）+ 本地假的 OpenAI 兼容服务；不连任何真实服务。
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { startFakeOpenAi } from "../fake-openai/server.ts";
import { launchApp } from "./launch.ts";

// 两个命令：/pick-overlay 画在弹窗里，/pick-inline 换掉输入框。↑↓ 移动，打的字记在最后一行，Enter 选定（notify 结果），Esc 取消。
// 一个 setWidget 小部件（也是 rows）在输入框上方，不该拿键盘。
const EXTENSION = `
function view(done) {
  let selected = 0;
  let typed = "";
  return {
    render() {
      return ["Pick one", ...[0, 1, 2].map((i) => (i === selected ? "> " : "  ") + "item" + i), "typed:" + typed];
    },
    handleInput(data) {
      if (data === "\\x1b[B") selected = Math.min(2, selected + 1);
      else if (data === "\\x1b[A") selected = Math.max(0, selected - 1);
      else if (data === "\\r") done("item" + selected);
      else if (data === "\\x1b") done(undefined);
      else if (data >= " ") typed += data;
    },
  };
}
export default function (pi) {
  pi.on("session_start", async (_event, ctx) => {
    ctx.ui.setWidget("probe", () => ({ render: () => ["WIDGET"] }), { placement: "aboveEditor" });
  });
  for (const [name, options] of [["pick-overlay", { overlay: true }], ["pick-inline", {}]]) {
    pi.registerCommand(name, {
      description: name,
      handler: async (_args, ctx) => {
        const picked = await ctx.ui.custom((_ui, _theme, _keys, done) => view(done), options);
        ctx.ui.notify(name + " picked " + picked, "info");
      },
    });
  }
}
`;

test("扩展自绘界面：弹窗里和换掉输入框时，方向键、打字、Enter 都交给扩展；输入框在它开着时不能发送", async () => {
  test.setTimeout(120_000);
  const fake = await startFakeOpenAi({ models: ["fake-chat"], reply: "好的" });
  const work = await mkdtemp(path.join(os.tmpdir(), "omp 扩展界面 "));
  const agentDir = path.join(work, "agent");
  const project = path.join(work, "项目 目录");
  await mkdir(path.join(agentDir, "extensions"), { recursive: true });
  await mkdir(project);
  await writeFile(path.join(agentDir, "extensions", "pick.ts"), EXTENSION, "utf8");
  await writeFile(
    path.join(agentDir, "models.yml"),
    `providers:\n  fake:\n    baseUrl: ${fake.baseUrl}\n    apiKey: sk-fake\n    api: openai-completions\n    models:\n      - id: fake-chat\n        name: Fake Chat\n`,
    "utf8",
  );
  await writeFile(
    path.join(agentDir, "config.yml"),
    "modelRoles:\n  default: fake/fake-chat\nstartup:\n  setupWizard: false\n",
    "utf8",
  );
  const launched = await launchApp({ PI_CODING_AGENT_DIR: agentDir });
  try {
    const { page, app } = launched;
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, project);
    await page.getByTestId("sidebar-open-folder").click();
    const composer = page.getByTestId("composer-input");
    const view = page.getByTestId("tsp-view");
    const rows = view.locator(".tsp-rows").filter({ hasText: "Pick one" });

    for (const name of ["pick-overlay", "pick-inline"]) {
      await composer.fill(`/${name}`);
      await composer.press("Enter");
      await expect(rows).toContainText("> item0", { timeout: 60_000 });
      // 输入框按"omp 面板开着"处理（占位符提示先按 Esc 关掉），也不拿着键盘。
      await expect(composer).toHaveAttribute("placeholder", /Esc/);
      await expect(composer).not.toBeFocused();
      // 不用先点界面：键盘已经在它那里。
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowUp");
      await expect(rows).toContainText("> item1");
      await page.keyboard.type("ab");
      await expect(rows).toContainText("typed:ab");
      await page.keyboard.press("Enter");
      await expect(view).toContainText(`${name} picked item1`);
      await expect(rows).toHaveCount(0);
      await expect(composer).toBeEnabled();
      await expect(composer).not.toHaveAttribute("placeholder", /Esc/);
    }

    // 小部件只是显示，焦点在输入框时打字进输入框。
    await expect(view.locator(".tsp-rows").filter({ hasText: "WIDGET" })).toBeVisible();
    await expect(view.locator(".tsp-rows .tspi-hidden-input")).toHaveCount(0);
  } finally {
    await launched.close();
    await fake.close();
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
