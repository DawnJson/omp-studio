import { describe, expect, it } from "vitest";
import { descriptionFingerprint, settingTables, settingText } from "../src/shared/i18n/omp-settings/index.ts";

const zh = settingTables["zh-CN"] ?? {};
const en = settingTables.en ?? {};

describe("omp 高级设置的翻译表", () => {
  it("指纹是 FNV-1a 32 位，和生成表时用的算法一致", () => {
    expect(descriptionFingerprint("")).toBe("811c9dc5");
    expect(descriptionFingerprint("abc")).toBe("1a47e90b");
  });

  it("omp 原文没变时用译文；omp 改了说明就退回原文，标签照用", () => {
    // enabledModels 在 omp 里没有说明（原文是空串），译文的指纹就是空串的指纹。
    const text = zh["enabledModels"];
    expect(text?.[2]).toBe(descriptionFingerprint(""));
    expect(settingText("zh-CN", "enabledModels", "")).toEqual({ label: text?.[0], description: text?.[1] });
    expect(settingText("zh-CN", "enabledModels", "Models shown in the picker")).toEqual({
      label: text?.[0],
      description: null,
    });
  });

  it("没有表的语言用英文标签和 omp 原文；表里没有的键没有标签", () => {
    const key = Object.keys(en)[0] ?? "";
    const saved = settingTables.ru;
    try {
      Reflect.deleteProperty(settingTables, "ru");
      expect(settingText("ru", key, "anything")).toEqual({ label: en[key]?.[0], description: null });
    } finally {
      if (saved) Object.assign(settingTables, { ru: saved });
    }
    expect(settingText("zh-CN", "brandNewSetting", "")).toEqual({ label: null, description: null });
  });

  it("俄语说明只在原文匹配时显示，过期后保留俄语标签", () => {
    const key = "auth.broker.url";
    const text = settingTables.ru?.[key];
    expect(text?.[0]).toMatch(/[а-яё]/i);
    expect(text?.[1]).toMatch(/[а-яё]/i);
    expect(settingText("ru", key, "")).toEqual({ label: text?.[0], description: text?.[1] });
    expect(settingText("ru", key, "Updated")).toEqual({ label: text?.[0], description: null });
    const source = "What to do on exit with worktrees created since omp started (on start or with `/wt`)";
    const exit = settingText("ru", "worktree.onExit", source);
    expect(exit.description).toMatch(/[а-яё]/i);
    expect(settingText("ru", "worktree.onExit", source + "!")).toEqual({ label: exit.label, description: null });
  });

  it("中文表每项都有说明和指纹，英文表都有同一项（其他语言缺键时退回英文标签）", () => {
    const broken = Object.entries(zh).filter(([key, [label, description, source]]) => {
      return !label || !description || !/^[0-9a-f]{8}$/.test(source ?? "") || en[key] === undefined;
    });
    expect(broken.map(([key]) => key)).toEqual([]);
  });
});
