import { describe, expect, it } from "vitest";
import { settingTables } from "../src/shared/i18n/omp-settings/index.ts";
import { placeOf } from "../src/shared/ui/config-sections.ts";

describe("omp 设置的大类和小节", () => {
  it("按要改的那件事归类，不按 key 前缀", () => {
    expect(placeOf("providers.fetch")).toEqual({ category: "integrations", section: "web" });
    expect(placeOf("providers.cacheRetention")).toEqual({ category: "providers", section: "cache" });
    expect(placeOf("providers.streamIdleTimeoutSeconds")).toEqual({ category: "providers", section: "connection" });
    expect(placeOf("tier.advisor")).toEqual({ category: "models", section: "advisor" });
    expect(placeOf("tier.openai")).toEqual({ category: "providers", section: "tier" });
    expect(placeOf("bash.gitGuard")).toEqual({ category: "tools", section: "approval" });
    expect(placeOf("bash.direnv")).toEqual({ category: "exec", section: "bash" });
    expect(placeOf("task.agentMcp")).toEqual({ category: "agents", section: "overrides" });
    expect(placeOf("task.isolation.apply")).toEqual({ category: "agents", section: "isolation" });
  });

  it("终端专用的项隐藏；omp 新加、认不出的键进它所在组同名大类的“其他”", () => {
    expect(placeOf("theme.dark")).toBeNull();
    expect(placeOf("statusLine.preset")).toBeNull();
    expect(placeOf("tools.somethingNew")).toEqual({ category: "tools", section: "" });
    expect(placeOf("brandNewSetting")).toEqual({ category: "other", section: "" });
  });

  it("翻译过的项都在有名字的小节里，没有落进“其他”或被隐藏", () => {
    const loose = Object.keys(settingTables["zh-CN"] ?? {}).filter((key) => {
      const place = placeOf(key);
      return place === null || place.section === "";
    });
    expect(loose).toEqual([]);
  });
});
