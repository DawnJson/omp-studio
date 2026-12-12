// 对话里的文件引用（src/shared/ui/file-ref.ts）：行内代码哪些算路径，位置后缀怎么拆。
import { describe, expect, it } from "vitest";
import { inlineCodeFileRef, splitPosition } from "../src/shared/ui/file-ref.ts";

describe("splitPosition", () => {
  it("拆出各种行号写法，列号不用，倒写的范围按从小到大", () => {
    expect(splitPosition("src/a.ts:12")).toEqual({ path: "src/a.ts", lines: { from: 12, to: 12 } });
    expect(splitPosition("src/a.ts:12:5")).toEqual({ path: "src/a.ts", lines: { from: 12, to: 12 } });
    expect(splitPosition("src/a.ts:12-20")).toEqual({ path: "src/a.ts", lines: { from: 12, to: 20 } });
    expect(splitPosition("a.ts#L3")).toEqual({ path: "a.ts", lines: { from: 3, to: 3 } });
    expect(splitPosition("a.ts#L9-L3")).toEqual({ path: "a.ts", lines: { from: 3, to: 9 } });
    expect(splitPosition("a.ts#L3-9")).toEqual({ path: "a.ts", lines: { from: 3, to: 9 } });
    expect(splitPosition("C:/x/a.ts")).toEqual({ path: "C:/x/a.ts", lines: null });
    expect(splitPosition("a.ts:0")).toEqual({ path: "a.ts", lines: null });
  });
});

describe("inlineCodeFileRef", () => {
  it("算路径：带目录的相对路径、绝对路径（含带空格的盘符路径）、~ ./ ../ 开头", () => {
    for (const code of [
      "src/main/index.ts",
      "src\\main\\index.ts:40",
      "C:\\Program Files\\x\\a.json",
      "D:/项目 目录/说明.md#L2-L4",
      "/etc/hosts.conf",
      "~/notes/todo.txt",
      "./a.py",
      "../b/c.rs:7:2",
    ])
      expect(inlineCodeFileRef(code), code).not.toBeNull();
    expect(inlineCodeFileRef(" src/a.ts:3 ")).toEqual({ path: "src/a.ts", lines: { from: 3, to: 3 } });
  });
  it("不算：只有文件名、没有扩展名、命令、包名、网址、网络路径、通配符", () => {
    for (const code of [
      "package.json",
      "node.js",
      "src/main",
      "/usr/bin",
      "npm run build",
      "@types/node",
      "and/or",
      "https://example.com/a.js",
      "file:///C:/a.ts",
      "\\\\server\\share\\a.txt",
      "//server/a.txt",
      "src/**/*.ts",
      "a/b.ts c/d.ts",
      "v1.2/3.4",
    ])
      expect(inlineCodeFileRef(code), code).toBeNull();
  });
});
