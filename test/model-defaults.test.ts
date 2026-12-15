// 防：给角色指定模型时弄丢别的角色、写出空映射，或读默认值时没读到项目目录里生效的值。
import { describe, expect, it } from "vitest";
import {
  readModelDefaults,
  readModelRoles,
  writeModelRole,
  type ModelDefaultsDeps,
} from "../src/main/omp-config/model-defaults.ts";

const model = { provider: "deepseek", modelId: "deepseek-v4-flash" };

/** 假的 omp config：项目目录里看到 projectValues 盖在 globalValues 上，别处只看到 globalValues；记录全局写入。 */
function fakeOmp(globalValues: Record<string, unknown>, projectValues: Record<string, unknown>) {
  const writes: (Record<string, unknown> | null)[] = [];
  const wrap = (values: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }]));
  const deps: ModelDefaultsDeps = {
    list: async (cwd) => wrap(cwd === null ? globalValues : { ...globalValues, ...projectValues }),
    setGlobalRoles: async (roles) => {
      writes.push(roles);
    },
  };
  return { deps, writes };
}

describe("给角色指定模型", () => {
  it("写全局，只换目标角色，其它角色原样保留", async () => {
    const omp = fakeOmp({ modelRoles: { smol: "openai/gpt-4.1-mini", task: "c/d:high" } }, {});
    await writeModelRole(omp.deps, "default", model, null);
    expect(omp.writes).toEqual([
      { smol: "openai/gpt-4.1-mini", task: "c/d:high", default: "deepseek/deepseek-v4-flash" },
    ]);
  });

  it("以全局角色表为底：项目里自带的角色不会被抄进全局", async () => {
    const omp = fakeOmp(
      { modelRoles: { default: "a/b" } },
      { modelRoleStorage: "project", modelRoles: { default: "x/y", plan: "p/q" } },
    );
    await writeModelRole(omp.deps, "smol", model, null);
    expect(omp.writes).toEqual([{ default: "a/b", smol: "deepseek/deepseek-v4-flash" }]);
  });

  it("去掉唯一的角色时 reset，而不是写一个空对象", async () => {
    const omp = fakeOmp({ modelRoles: { default: "deepseek/deepseek-v4-pro" } }, {});
    await writeModelRole(omp.deps, "default", null, null);
    expect(omp.writes).toEqual([null]);
  });

  it("带思考强度写成 provider/model:level；换成不带强度的就去掉后缀", async () => {
    const omp = fakeOmp({ modelRoles: { default: "deepseek/deepseek-v4-flash:high" } }, {});
    await writeModelRole(omp.deps, "default", model, "xhigh");
    await writeModelRole(omp.deps, "default", model, null);
    expect(omp.writes).toEqual([
      { default: "deepseek/deepseek-v4-flash:xhigh" },
      { default: "deepseek/deepseek-v4-flash" },
    ]);
  });

  it("模型 id 自己带冒号时，强度接在最后", async () => {
    const omp = fakeOmp({}, {});
    await writeModelRole(omp.deps, "smol", { provider: "openrouter", modelId: "meta/llama:free" }, "low");
    expect(omp.writes).toEqual([{ smol: "openrouter/meta/llama:free:low" }]);
  });
});

describe("读默认值和角色表", () => {
  it("读角色表只留字符串值", async () => {
    const omp = fakeOmp({ modelRoles: { default: "a/b", odd: 3 } }, {});
    expect(await readModelRoles(omp.deps, null)).toEqual({ default: "a/b" });
  });

  it("读到的是项目目录里生效的值", async () => {
    const omp = fakeOmp(
      { modelRoles: { default: "g/m" }, defaultThinkingLevel: "high" },
      { modelRoles: { default: "p/m:low" } },
    );
    expect(await readModelDefaults(omp.deps, "C:\\proj")).toEqual({ model: "p/m:low", thinkingLevel: "high" });
    expect(await readModelDefaults(omp.deps, null)).toEqual({ model: "g/m", thinkingLevel: "high" });
  });
});

// omp 19.6.1 起 `/modelpreset switch` 只写 modelPreset，config list 不套预设：不自己套，胶囊和新任务就显示旧模型。
describe("生效的模型预设", () => {
  const presets = {
    deep: { modelRoles: { default: "d/deep", smol: null }, defaultThinkingLevel: "xhigh" },
    rolesOnly: { modelRoles: { plan: "p/plan" } },
  };

  it("预设的 default 模型和思考强度盖过 modelRoles / defaultThinkingLevel", async () => {
    const omp = fakeOmp(
      { modelRoles: { default: "g/m" }, defaultThinkingLevel: "low", modelPresets: presets, modelPreset: "deep" },
      {},
    );
    expect(await readModelDefaults(omp.deps, null)).toEqual({ model: "d/deep", thinkingLevel: "xhigh" });
  });

  it("预设里值为 null 的角色被去掉，没列出的角色保留", async () => {
    const omp = fakeOmp(
      { modelRoles: { default: "g/m", smol: "s/m", task: "t/m" }, modelPresets: presets, modelPreset: "deep" },
      {},
    );
    expect(await readModelRoles(omp.deps, null)).toEqual({ default: "d/deep", task: "t/m" });
  });

  it("预设没写 default 和思考强度时沿用全局的", async () => {
    const omp = fakeOmp(
      { modelRoles: { default: "g/m" }, defaultThinkingLevel: "low", modelPresets: presets, modelPreset: "rolesOnly" },
      {},
    );
    expect(await readModelDefaults(omp.deps, null)).toEqual({ model: "g/m", thinkingLevel: "low" });
    expect(await readModelRoles(omp.deps, null)).toEqual({ default: "g/m", plan: "p/plan" });
  });

  it("modelPreset 指着不存在的预设时忽略", async () => {
    const omp = fakeOmp(
      { modelRoles: { default: "g/m" }, defaultThinkingLevel: "low", modelPresets: presets, modelPreset: "gone" },
      {},
    );
    expect(await readModelDefaults(omp.deps, null)).toEqual({ model: "g/m", thinkingLevel: "low" });
  });

  it("给角色指定模型仍写原始 modelRoles，不把预设的值烤进去", async () => {
    const omp = fakeOmp({ modelRoles: { smol: "s/m" }, modelPresets: presets, modelPreset: "deep" }, {});
    await writeModelRole(omp.deps, "task", model, null);
    expect(omp.writes).toEqual([{ smol: "s/m", task: "deepseek/deepseek-v4-flash" }]);
  });
});
