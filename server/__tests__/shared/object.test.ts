/**
 * 通用值形态守卫回归测试（shared/object）。
 */
import { describe, expect, it } from "vitest";

import { isFiniteNumber, isNonEmptyString, isRecord } from "@leosa/shared/object";

describe("isRecord", () => {
  it("普通对象为 true，null / 数组 / 原始值 / 函数为 false", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord("x")).toBe(false);
    expect(isRecord(1)).toBe(false);
    expect(isRecord(true)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord(() => undefined)).toBe(false);
  });
});

describe("isNonEmptyString", () => {
  it("仅排除空串，不做 trim", () => {
    expect(isNonEmptyString("a")).toBe(true);
    expect(isNonEmptyString(" ")).toBe(true);
    expect(isNonEmptyString("")).toBe(false);
    expect(isNonEmptyString(0)).toBe(false);
    expect(isNonEmptyString(null)).toBe(false);
  });
});

describe("isFiniteNumber", () => {
  it("有限数值为 true，NaN / ±Infinity / 非数值为 false", () => {
    expect(isFiniteNumber(0)).toBe(true);
    expect(isFiniteNumber(-1.5)).toBe(true);
    expect(isFiniteNumber(Number.NaN)).toBe(false);
    expect(isFiniteNumber(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isFiniteNumber(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isFiniteNumber("1")).toBe(false);
    expect(isFiniteNumber(null)).toBe(false);
  });
});
