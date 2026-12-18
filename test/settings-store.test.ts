import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { StudioSettings } from "../src/shared/ipc.ts";
import { normalizeProxyUrl } from "../src/shared/proxy.ts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ userData: "" }));

vi.mock("electron", () => ({
  app: { getPath: () => hoisted.userData, getLocale: () => "en-US" },
  nativeTheme: { themeSource: "system" },
}));
vi.mock("../src/main/ipc/events.ts", () => ({ emitEvent: vi.fn() }));
vi.mock("../src/main/window/main-window.ts", () => ({ getMainWindow: () => null, isAppUrl: () => false }));

// vi.mock 提升到导入之前，被测模块必须在 mock 之后才加载：这里只能动态导入。
const { getSettings, loadSettings } = await import("../src/main/settings/settings-store.ts");
const { parseFollowFontSize, parseFontSize, parseProxy } = await import("../src/main/ipc/validate.ts");

async function loadWith(content: unknown): Promise<StudioSettings> {
  await writeFile(path.join(hoisted.userData, "settings.json"), JSON.stringify(content));
  loadSettings();
  return getSettings();
}

describe("settings.json 的 fontSize", () => {
  beforeAll(async () => {
    hoisted.userData = await mkdtemp(path.join(os.tmpdir(), "omp-studio-settings-"));
  });
  afterAll(async () => {
    await rm(hoisted.userData, { recursive: true, force: true });
  });

  it("合法档位原样保留", async () => {
    for (const size of [12, 14, 15, 18, 22]) expect((await loadWith({ fontSize: size })).fontSize).toBe(size);
  });

  it("缺失、非档位、类型不对的值回落到 15，其它字段不受影响", async () => {
    for (const bad of [undefined, 0, 11, 23, 15.5, 100, -15, "15", null, true, {}, [15], Number.NaN]) {
      const settings = await loadWith({ fontSize: bad, theme: "dark" });
      expect(settings.fontSize).toBe(15);
      expect(settings.theme).toBe("dark");
    }
  });

  it("整个文件不是对象时全部用默认值", async () => {
    expect((await loadWith([18])).fontSize).toBe(15);
  });

  it("IPC 入口校验：只收档位", () => {
    expect(parseFontSize(18)).toBe(18);
    for (const bad of [0, 11, 23, "18", null, undefined, 15.5]) expect(() => parseFontSize(bad)).toThrow();
    // 对话、输入框字号：null 是跟随；其余同界面字号的档位。
    expect(parseFollowFontSize(null)).toBeNull();
    expect(parseFollowFontSize(20)).toBe(20);
    for (const bad of [11, undefined, "20"]) expect(() => parseFollowFontSize(bad)).toThrow();
  });
});

describe("代理地址（issue #30）", () => {
  beforeAll(async () => {
    hoisted.userData = await mkdtemp(path.join(os.tmpdir(), "omp-studio-settings-"));
  });
  afterAll(async () => {
    await rm(hoisted.userData, { recursive: true, force: true });
  });

  it("http / https / socks5 规范成 scheme://host[:port]：去掉首尾空白和末尾 /，主机名小写", () => {
    expect(normalizeProxyUrl("http://127.0.0.1:7890")).toBe("http://127.0.0.1:7890");
    expect(normalizeProxyUrl("  socks5://127.0.0.1:7891/ ")).toBe("socks5://127.0.0.1:7891");
    expect(normalizeProxyUrl("HTTP://LocalHost:7890/")).toBe("http://localhost:7890");
    expect(normalizeProxyUrl("https://proxy.example.com:8443")).toBe("https://proxy.example.com:8443");
    expect(normalizeProxyUrl("http://[::1]:7890")).toBe("http://[::1]:7890");
  });

  it("不收：没写协议、别的协议、账号密码、路径参数、空主机", () => {
    for (const bad of [
      "",
      "127.0.0.1:7890",
      "localhost:7890",
      "socks4://127.0.0.1:1080",
      "ftp://127.0.0.1:21",
      "http://user:pw@127.0.0.1:7890",
      "socks5://user@127.0.0.1:7891",
      "http://127.0.0.1:7890/pac",
      "http://127.0.0.1:7890?x=1",
      "http://127.0.0.1:7890#a",
      "socks5://",
      "http://127.0.0.1:99999",
    ])
      expect(normalizeProxyUrl(bad), bad).toBeNull();
  });

  it("IPC 入口：null 是跟随系统代理，合法地址存规范写法，其余抛错", () => {
    expect(parseProxy(null)).toBeNull();
    expect(parseProxy("socks5://127.0.0.1:7891/")).toBe("socks5://127.0.0.1:7891");
    for (const bad of ["", "127.0.0.1:7890", "http://u:p@h:1", 7890, undefined, {}])
      expect(() => parseProxy(bad)).toThrow();
  });

  it("settings.json：缺失或坏值回落到 null（跟随系统代理），合法值保留", async () => {
    expect((await loadWith({})).proxy).toBeNull();
    expect((await loadWith({ proxy: "http://127.0.0.1:7890" })).proxy).toBe("http://127.0.0.1:7890");
    for (const bad of ["ftp://h:1", "127.0.0.1:7890", 7890, true]) {
      const settings = await loadWith({ proxy: bad, theme: "dark" });
      expect(settings.proxy).toBeNull();
      expect(settings.theme).toBe("dark");
    }
  });
});
