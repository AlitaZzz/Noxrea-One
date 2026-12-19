/**
 * 共享数值文本规范（shared/numeric-text.ts）：设置存储、环境变量引导配置与管理后台
 * 输入框共用的解析 / 格式化规则；拒绝空串、空白、负号、科学计数法等 Number() 宽松输入。
 */
import {
  formatPlainDecimal,
  parseDecimalText,
  parseIntegerText,
} from "@leosa/shared/numeric-text";
import { describe, expect, it } from "vitest";

describe("parseIntegerText", () => {
  it("接受纯数字文本并返回安全整数", () => {
    expect(parseIntegerText("0")).toEqual({ ok: true, value: 0 });
    expect(parseIntegerText("60")).toEqual({ ok: true, value: 60 });
    expect(parseIntegerText("0060")).toEqual({ ok: true, value: 60 });
    expect(parseIntegerText(String(Number.MAX_SAFE_INTEGER))).toEqual({
      ok: true,
      value: Number.MAX_SAFE_INTEGER,
    });
  });

  it("拒绝非纯数字形态", () => {
    for (const text of ["", " ", " 60", "60 ", "-1", "+1", "1.5", "1.", ".5", "1e3", "0x10", "abc", "Infinity"]) {
      expect(parseIntegerText(text), JSON.stringify(text)).toEqual({
        ok: false,
        reason: "not-plain-digits",
      });
    }
  });

  it("超过安全整数域返回 unsafe-integer", () => {
    expect(parseIntegerText(String(Number.MAX_SAFE_INTEGER + 1))).toEqual({
      ok: false,
      reason: "unsafe-integer",
    });
    expect(parseIntegerText("9".repeat(30))).toEqual({
      ok: false,
      reason: "unsafe-integer",
    });
  });
});

describe("parseDecimalText", () => {
  it("接受规范十进制文本", () => {
    expect(parseDecimalText("0")).toBe(0);
    expect(parseDecimalText("60")).toBe(60);
    expect(parseDecimalText("060")).toBe(60);
    expect(parseDecimalText("0.5")).toBe(0.5);
    expect(parseDecimalText("0.0000001")).toBe(1e-7);
    expect(parseDecimalText("12.340")).toBe(12.34);
  });

  it("拒绝非规范形态与溢出至 Infinity 的文本", () => {
    for (const text of [
      "",
      " ",
      " 1",
      "1 ",
      "-1",
      "+1",
      ".5",
      "1.",
      "1e3",
      "1E-7",
      "1.2.3",
      "abc",
      "Infinity",
      "NaN",
    ]) {
      expect(parseDecimalText(text), JSON.stringify(text)).toBeNull();
    }
    expect(parseDecimalText("9".repeat(400))).toBeNull();
  });
});

describe("formatPlainDecimal", () => {
  it("普通有限数值与 String() 一致", () => {
    expect(formatPlainDecimal(0)).toBe("0");
    expect(formatPlainDecimal(60)).toBe("60");
    expect(formatPlainDecimal(0.5)).toBe("0.5");
    expect(formatPlainDecimal(-12.34)).toBe("-12.34");
  });

  it("把科学计数法展开为不含指数的十进制文本", () => {
    expect(formatPlainDecimal(1e-7)).toBe("0.0000001");
    expect(formatPlainDecimal(-1e-7)).toBe("-0.0000001");
    expect(formatPlainDecimal(1.5e-7)).toBe("0.00000015");
    expect(formatPlainDecimal(1.23e-10)).toBe("0.000000000123");
    expect(formatPlainDecimal(1e21)).toBe("1000000000000000000000");
    expect(formatPlainDecimal(1.5e21)).toBe("1500000000000000000000");
    expect(formatPlainDecimal(-1.5e-7)).toBe("-0.00000015");
  });

  it("非有限值原样返回 String()", () => {
    expect(formatPlainDecimal(Number.POSITIVE_INFINITY)).toBe("Infinity");
    expect(formatPlainDecimal(Number.NaN)).toBe("NaN");
  });

  it("输出可被 parseDecimalText 还原为同一数值（往返一致）", () => {
    for (const value of [1e-7, 1.5e-7, 0.1, 60, 1e21, 123456789]) {
      const text = formatPlainDecimal(value);
      expect(text).not.toMatch(/[eE]/);
      expect(parseDecimalText(text)).toBe(value);
    }
  });
});
