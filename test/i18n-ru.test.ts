// 俄语是贡献者维护的部分字典（src/shared/i18n/index.ts 开头）：缺 key 退回英文可以，但不能有 en 没有的 key
// （en 删掉或改名的 key 会在 ru 里留成死文案），占位符要和 en 一致（少一个界面就漏数字），复数要有俄语的四类。
import { describe, expect, it } from "vitest";
import { createT, dictionaries, type MessageEntry } from "../src/shared/i18n/index.ts";

const placeholders = (entry: MessageEntry) =>
  [...new Set((typeof entry === "string" ? [entry] : Object.values(entry)).join(" ").match(/\{\w+\}/g) ?? [])].sort();

describe("ru 字典", () => {
  const problems: string[] = [];
  for (const [namespace, messages] of Object.entries(dictionaries.ru)) {
    for (const [key, entry] of Object.entries(messages)) {
      const english = dictionaries.en[namespace]?.[key];
      if (english === undefined) {
        problems.push(`${namespace}.${key}: en 里没有这个 key`);
        continue;
      }
      if (placeholders(entry).join() !== placeholders(english).join())
        problems.push(
          `${namespace}.${key}: 占位符 ${placeholders(entry).join()} ≠ en 的 ${placeholders(english).join()}`,
        );
      if (typeof entry !== "string" && !["one", "few", "many", "other"].every((form) => form in entry))
        problems.push(`${namespace}.${key}: 复数要有 one、few、many、other`);
      if (typeof entry !== typeof english)
        problems.push(`${namespace}.${key}: en 是${typeof english === "string" ? "字符串" : "复数"}`);
    }
  }

  it("只有 en 也有的 key，占位符和复数形式对得上", () => {
    expect(Object.keys(dictionaries.ru).length).toBeGreaterThan(10);
    expect(problems).toEqual([]);
  });

  const ru = createT("ru");

  it("俄语复数按俄语规则选", () => {
    expect([1, 3, 5, 21].map((count) => ru("git.bar.changed", { count }))).toEqual([
      "Изменён 1 файл",
      "Изменены 3 файла",
      "Изменено 5 файлов",
      "Изменён 21 файл",
    ]);
  });

  it("缺的 key 退回英文，复数也按英文选（俄语规则会把 21 选成 one）", () => {
    const messages = dictionaries.ru["git"]!;
    const saved = messages["bar.changed"]!;
    delete messages["bar.changed"];
    try {
      expect(ru("git.bar.changed", { count: 21 })).toBe(createT("en")("git.bar.changed", { count: 21 }));
      expect(ru("git.bar.changed", { count: 21 })).toMatch(/^21 changed files?/);
    } finally {
      messages["bar.changed"] = saved;
    }
  });

  it("运行过程照样是英文", () => {
    expect(ru("tool.bash.earlier", { count: 21 })).toBe("21 earlier lines");
  });
});
