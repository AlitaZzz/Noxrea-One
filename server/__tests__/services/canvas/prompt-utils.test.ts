/**
 * 提示词插值工具回归测试：
 * num 只接受规范十进制数字文本，拒绝 Number() 宽松语法（空白、科学计数法、十六进制、后缀）。
 */
import { describe, expect, it } from "vitest";

import {
  azimuthBase,
  clamp,
  num,
} from "@server/services/canvas/prompt-utils";

describe("num", () => {
  it("接受规范十进制文本（含正负号与小数）", () => {
    expect(num("0", 9)).toBe(0);
    expect(num("42", 9)).toBe(42);
    expect(num("-3", 9)).toBe(-3);
    expect(num("+2.5", 9)).toBe(2.5);
    expect(num(".5", 9)).toBe(0.5);
    expect(num("12.340", 9)).toBe(12.34);
  });

  it.each([
    undefined,
    "",
    " ",
    " 1",
    "1 ",
    "1e3",
    "Infinity",
    "-Infinity",
    "NaN",
    "0x10",
    "12abc",
    "1.",
    "1,5",
    "9".repeat(400),
  ])("非法或溢出文本 %j 回落 fallback", (value) => {
    expect(num(value, 7)).toBe(7);
  });
});

describe("clamp / azimuthBase", () => {
  it("clamp 限制到闭区间", () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(15, 0, 10)).toBe(10);
  });

  it("方位角按 8 方位映射并处理越界/负角", () => {
    expect(azimuthBase(0)).toBe("front");
    expect(azimuthBase(45)).toBe("front-right");
    expect(azimuthBase(359)).toBe("front");
    expect(azimuthBase(360)).toBe("front");
    expect(azimuthBase(-45)).toBe("front-left");
  });
});
