// 防的是：运行过程的文案（run/ 下，两种语言共用英文）在中文界面按中文复数规则选成 "1 tool calls"；
// 以及其余界面的中文复数被英文规则带偏。
import { describe, expect, it } from "vitest";
import { createT, localeTag, pickLocale } from "../src/shared/i18n/index.ts";

describe("t() 的复数", () => {
  const zh = createT("zh-CN");
  const en = createT("en");

  it("运行过程在中文界面也是英文，单复数照英文选", () => {
    for (const t of [zh, en]) {
      expect(t("tool.bash.earlier", { count: 1 })).toBe("1 earlier line");
      expect(t("tool.output.unchanged", { count: 0 })).toBe("0 unchanged lines");
    }
  });

  it("其余界面照常按各自语言", () => {
    expect(zh("composer.queueRestored", { count: 1 })).toBe("已停止 · 1 条排队消息已放回输入框");
    expect(en("composer.queueRestored", { count: 1 })).toBe("Stopped · 1 queued message put back in the box");
  });
});

describe("跟随系统时的界面语言（#35）", () => {
  it("取系统显示语言列表里第一种有翻译的，区域格式不参与；都没有用英文", () => {
    expect(pickLocale(["ru-RU"])).toBe("ru");
    expect(pickLocale(["ru"])).toBe("ru");
    expect(pickLocale(["en-US", "ru-RU"])).toBe("en");
    expect(pickLocale(["de-DE", "ru-RU"])).toBe("ru");
    expect(pickLocale(["zh-Hans-CN"])).toBe("zh-CN");
    expect(pickLocale(["zh-TW"])).toBe("zh-CN");
    expect(pickLocale(["ja-JP", "fr-FR"])).toBe("en");
    expect(pickLocale([])).toBe("en");
  });
});

describe("系统区域名交给 Intl 之前先规整", () => {
  it("POSIX 写法换成语言标记，C / POSIX / 空串交给 Intl 默认，不抛错", () => {
    expect(localeTag("en_US.UTF-8")).toBe("en-US");
    expect(localeTag("ru-RU")).toBe("ru-RU");
    expect(localeTag("de_DE@euro")).toBe("de-DE");
    for (const raw of ["C", "C.UTF-8", "POSIX", ""]) {
      expect(localeTag(raw)).toBeUndefined();
      expect(() => new Intl.DateTimeFormat(localeTag(raw), { hour: "numeric" })).not.toThrow();
    }
  });
});
