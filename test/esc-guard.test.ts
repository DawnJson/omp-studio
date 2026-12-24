// 防的是：Esc 关掉弹窗之后手一抖多按了一下，正在跑的任务被停掉（#46）。
import { describe, expect, it } from "vitest";
import { ESC_ECHO_MS, EscGuard } from "../src/shared/ui/esc-guard.ts";

describe("EscGuard", () => {
  it("第一下就能用（停任务、写给 omp），不用等", () => {
    const guard = new EscGuard();
    guard.press(1000, () => false);
    expect(guard.isEcho(1000)).toBe(false);
    expect(guard.claim(1000)).toBe(true);
  });

  it("上一下关掉了一层：紧接着的一下是手抖，过一会儿的照常", () => {
    const guard = new EscGuard();
    guard.press(1000, () => true);
    guard.press(1200, () => false);
    expect(guard.isEcho(1200)).toBe(true);
    guard.press(1000 + ESC_ECHO_MS, () => false);
    expect(guard.isEcho(1000 + ESC_ECHO_MS)).toBe(false);
  });

  it("上一下没人用（什么也没关）：不影响下一下", () => {
    const guard = new EscGuard();
    guard.press(1000, () => false);
    guard.press(1100, () => false);
    expect(guard.isEcho(1100)).toBe(false);
  });

  it("写给 omp 的 Esc 半秒内只写一次：弹窗还没撤时的第二下、× 上的双击都不写", () => {
    const guard = new EscGuard();
    expect(guard.claim(1000)).toBe(true);
    expect(guard.claim(1150)).toBe(false);
    expect(guard.claim(1000 + ESC_ECHO_MS)).toBe(true);
  });

  it("一直按也停得下来：被吞掉的那几下不顺延", () => {
    const guard = new EscGuard();
    guard.press(1000, () => true);
    for (const at of [1200, 1400]) {
      guard.press(at, () => true);
      expect(guard.isEcho(at)).toBe(true);
    }
    guard.press(1600, () => true);
    expect(guard.isEcho(1600)).toBe(false);
  });
});
