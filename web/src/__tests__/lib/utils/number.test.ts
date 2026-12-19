/**
 * 通用数值工具回归测试：正有限数守卫与 [0, 1] 钳制。
 */
import { describe, expect, it } from "vitest";

import { clamp, clamp01, isPositiveFinite } from "@/lib/utils/number";

describe("isPositiveFinite", () => {
  it("接受正有限数（含小数与最小正数）", () => {
    expect(isPositiveFinite(1)).toBe(true);
    expect(isPositiveFinite(0.5)).toBe(true);
    expect(isPositiveFinite(Number.MIN_VALUE)).toBe(true);
    expect(isPositiveFinite(Number.MAX_VALUE)).toBe(true);
  });

  it.each([
    0,
    -0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "1",
    null,
    undefined,
    true,
    {},
    [],
  ])("拒绝非正数、非有限数与非数值 %j", (value) => {
    expect(isPositiveFinite(value)).toBe(false);
  });
});

describe("clamp01", () => {
  it("限制到 [0, 1]，非有限值按 0 处理", () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0)).toBe(0);
    expect(clamp01(0.25)).toBe(0.25);
    expect(clamp01(1)).toBe(1);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clamp01(Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe("clamp", () => {
  it("按上下界钳制，省略任一边界时只应用另一边", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
    expect(clamp(5, undefined, 10)).toBe(5);
    expect(clamp(15, undefined, 10)).toBe(10);
    expect(clamp(5, 0, undefined)).toBe(5);
    expect(clamp(-5, 0, undefined)).toBe(0);
    expect(clamp(7)).toBe(7);
  });
});
