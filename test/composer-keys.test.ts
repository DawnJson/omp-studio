// 防的是：输入法选词时按 Enter 把半截拼音发出去；运行中 Enter/Ctrl+Enter 的含义混了；有门时误批准。
import { describe, expect, it } from "vitest";
import { decideEnter, type KeyInfo, type SendContext } from "../src/renderer/src/features/composer/send-logic.ts";

const key = (overrides: Partial<KeyInfo> = {}): KeyInfo => ({
  key: "Enter",
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  isComposing: false,
  keyCode: 13,
  ...overrides,
});
const ctx = (overrides: Partial<SendContext> = {}): SendContext => ({
  running: false,
  gate: false,
  hasContent: true,
  queued: false,
  swapped: false,
  ...overrides,
});

describe("输入法组合态", () => {
  it("isComposing 时 Enter 不发送", () => {
    expect(decideEnter(key({ isComposing: true }), ctx())).toBe("default");
  });
  it("keyCode 229（Chromium 在组合结束那一下的 Enter）也不发送", () => {
    expect(decideEnter(key({ keyCode: 229 }), ctx())).toBe("default");
  });
  it("运行中、有门时同样不发送", () => {
    expect(decideEnter(key({ isComposing: true }), ctx({ running: true }))).toBe("default");
    expect(decideEnter(key({ isComposing: true }), ctx({ gate: true }))).toBe("default");
  });
});

describe("发送行为表", () => {
  it("空闲：Enter 和 Ctrl+Enter 都发送，Shift+Enter 换行，空草稿什么都不发", () => {
    expect(decideEnter(key(), ctx())).toBe("send");
    expect(decideEnter(key({ ctrlKey: true }), ctx())).toBe("send");
    expect(decideEnter(key({ shiftKey: true }), ctx())).toBe("default");
    expect(decideEnter(key(), ctx({ hasContent: false }))).toBe("default");
  });
  it("运行中：Enter 插话，Ctrl+Enter 稍后；设置对调后相反", () => {
    expect(decideEnter(key(), ctx({ running: true }))).toBe("steer");
    expect(decideEnter(key({ ctrlKey: true }), ctx({ running: true }))).toBe("followUp");
    expect(decideEnter(key(), ctx({ running: true, swapped: true }))).toBe("followUp");
    expect(decideEnter(key({ ctrlKey: true }), ctx({ running: true, swapped: true }))).toBe("steer");
  });
  it("运行中有排队消息：空输入框再次 Enter 立即处理队列，发送键对调不改变这个动作", () => {
    const queued = ctx({ running: true, hasContent: false, queued: true });
    expect(decideEnter(key(), queued)).toBe("submitQueue");
    expect(decideEnter(key(), { ...queued, swapped: true })).toBe("submitQueue");
    expect(decideEnter(key(), { ...queued, queued: false })).toBe("default");
    expect(decideEnter(key(), { ...queued, running: false })).toBe("default");
    expect(decideEnter(key(), { ...queued, hasContent: true })).toBe("steer");
  });
  it("队列不抢输入法、换行、组合键和审批门的 Enter", () => {
    const queued = ctx({ running: true, hasContent: false, queued: true });
    for (const input of [
      key({ isComposing: true }),
      key({ keyCode: 229 }),
      key({ shiftKey: true }),
      key({ altKey: true }),
      key({ ctrlKey: true }),
      key({ metaKey: true }),
    ])
      expect(decideEnter(input, queued)).toBe("default");
    expect(decideEnter(key(), { ...queued, gate: true })).toBe("default");
    expect(decideEnter(key({ ctrlKey: true }), { ...queued, gate: true })).toBe("gatePrimary");
  });
  it('审批门：Enter 有草稿才"拒绝并发送"，空草稿不会隐式批准；Ctrl+Enter 一律批准（有没有草稿都一样），不当成稍后发送', () => {
    const approval = { gate: true, running: true };
    expect(decideEnter(key(), ctx(approval))).toBe("denyAndSend");
    expect(decideEnter(key(), ctx({ ...approval, hasContent: false }))).toBe("default");
    expect(decideEnter(key({ ctrlKey: true }), ctx(approval))).toBe("gatePrimary");
    expect(decideEnter(key({ ctrlKey: true }), ctx({ ...approval, hasContent: false }))).toBe("gatePrimary");
    expect(decideEnter(key({ ctrlKey: true }), ctx({ ...approval, swapped: true }))).toBe("gatePrimary");
    expect(decideEnter(key({ isComposing: true }), ctx(approval))).toBe("default");
  });
  it("别的键不拦截", () => {
    expect(decideEnter(key({ key: "a" }), ctx())).toBe("default");
  });
});

import {
  applySlashCompletion,
  matchSlashToken,
  slashToken,
} from "../src/renderer/src/features/composer/slash-match.ts";

describe("斜杠菜单匹配", () => {
  const commands = [
    { name: "compact", source: "builtin" as const },
    { name: "model", source: "builtin" as const, aliases: ["m"] },
    { name: "security", source: "extension" as never },
    { name: "skill:pdf", source: "skill" as const },
    { name: "skill:docx", source: "skill" as const },
  ];
  const query = (text: string, caret = text.length) => slashToken(text, caret)?.query ?? null;
  const names = (text: string, caret = text.length) =>
    matchSlashToken(commands, slashToken(text, caret)!).map((c) => c.name);
  it("行首形式：整段草稿是 /命令名（还没有空格）", () => {
    expect(query("/co")).toBe("co");
    expect(query("/")).toBe("");
    expect(query("/compact ")).toBeNull();
    expect(query("/a/b")).toBeNull();
    expect(slashToken("/co", 0)?.inline).toBe(false);
  });
  it("正文形式：光标前空白之后的 /词，只列 skill", () => {
    const token = slashToken("帮我看下 /sk", 8);
    expect(token).toEqual({ start: 5, end: 8, query: "sk", inline: true });
    expect(matchSlashToken(commands, token!).map((c) => c.name)).toEqual(["skill:pdf", "skill:docx"]);
    expect(names("hi /")).toEqual(["skill:pdf", "skill:docx"]);
    // 去掉 skill: 的名字也算前缀匹配，排在只是包含的前面。
    expect(names("hi /d")).toEqual(["skill:docx", "skill:pdf"]);
    expect(names("hi /pd")).toEqual(["skill:pdf"]);
    expect(names("hi /co")).toEqual([]);
    // 光标在词中间：词包括光标后面的部分。
    expect(slashToken("hi /skill:p more", 7)).toEqual({ start: 3, end: 11, query: "ski", inline: true });
  });
  it("组内常用的在前（别名的次数算在命令上，一样多看最近）；前缀组永远在包含组前；已敲全的命令名排第一", () => {
    const listed = [
      { name: "compact", source: "builtin" as const },
      { name: "commit", source: "builtin" as const },
      { name: "context", source: "builtin" as const, aliases: ["ctx"] },
      { name: "recompile", source: "builtin" as const },
      { name: "co", source: "builtin" as const },
    ];
    const ranked = (text: string, usage: Parameters<typeof matchSlashToken>[2]) =>
      matchSlashToken(listed, slashToken(text, text.length)!, usage).map((c) => c.name);
    expect(ranked("/com", {})).toEqual(["compact", "commit", "recompile"]);
    expect(ranked("/com", { commit: { count: 3, last: 1 }, recompile: { count: 9, last: 9 } })).toEqual([
      "commit",
      "compact",
      "recompile",
    ]);
    expect(
      ranked("/c", { ctx: { count: 2, last: 1 }, context: { count: 1, last: 2 }, commit: { count: 2, last: 5 } }),
    ).toEqual(["context", "commit", "compact", "co", "recompile"]);
    expect(ranked("/c", { compact: { count: 1, last: 1 }, commit: { count: 1, last: 2 } }).slice(0, 2)).toEqual([
      "commit",
      "compact",
    ]);
    expect(ranked("/co", { context: { count: 9, last: 9 } })[0]).toBe("co");
  });
  it("正文形式不成立的情况", () => {
    expect(query("hi/co")).toBeNull();
    expect(query("hi /co x")).toBeNull();
    // 草稿以别的命令或 ! $ 开头时 omp 不把正文里的 /skill: 当调用。
    expect(query("/model x /sk")).toBeNull();
    expect(query("!ls /sk")).toBeNull();
    expect(query("$print /sk")).toBeNull();
    // 芯片里的文件名不算命令词。
    expect(query("a \u2061file /x\u2064")).toBeNull();
  });
  it("补全：行首换掉整段，正文只换这个词并补空格", () => {
    expect(applySlashCompletion("/co", slashToken("/co", 3)!, "compact")).toEqual({ text: "/compact ", caret: 9 });
    expect(applySlashCompletion("hi /pd", slashToken("hi /pd", 6)!, "skill:pdf")).toEqual({
      text: "hi /skill:pdf ",
      caret: 14,
    });
    const mid = "hi /p rest";
    expect(applySlashCompletion(mid, slashToken(mid, 5)!, "skill:pdf")).toEqual({
      text: "hi /skill:pdf rest",
      caret: 14,
    });
  });
  it("前缀匹配在前、包含匹配在后，别名也算", () => {
    expect(names("/co")).toEqual(["compact"]);
    expect(names("/m")).toEqual(["model", "compact"]);
    expect(names("/zzz")).toEqual([]);
  });
});
