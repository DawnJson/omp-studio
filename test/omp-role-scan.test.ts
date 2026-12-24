// 防的是：omp 改了节点的 role，studio 照着旧名字找，界面悄悄失灵（19.8 的作业弹窗、/btw 便签）。
import { describe, expect, it } from "vitest";
import { roleUses, unknownRoles, type OmpRoles } from "../scripts/omp-role-scan.ts";

const upstream: OmpRoles = {
  version: "1.0.0",
  roles: ["omp.jobs.tabs", "omp.toast.status"],
  prefixes: ["omp.tool."],
};
const scan = (...lines: string[]) =>
  unknownRoles(roleUses([{ path: "src/shared/tsp/x.ts", lines }]), upstream).map((use) => use.role);

describe("omp role 对照", () => {
  it("omp 里没有的 role 报出来，样式选择器里的也算", () => {
    expect(scan('const ROLE = "omp.jobs.sidebar";')).toEqual(["omp.jobs.sidebar"]);
    const css = [{ path: "src/renderer/src/a.css", lines: ['[data-role="omp.jobs.sidebar"] {'] }];
    expect(unknownRoles(roleUses(css), upstream)).toMatchObject([{ line: 1, role: "omp.jobs.sidebar" }]);
  });

  it("写全的、拼出来的、只当开头用的、登记过的旧名字、界面文案 key、注释都不报", () => {
    expect(
      scan(
        'a = "omp.jobs.tabs";',
        'b = "omp.tool.bash";',
        'c = role.startsWith("omp.toast");',
        'd = "omp.jobs.master";',
        't("omp.checkUpdate");',
        '// "omp.gone"',
      ),
    ).toEqual([]);
  });
});
