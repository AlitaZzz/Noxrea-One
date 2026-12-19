/**
 * shared/integer 严格正整数文本解析测试：
 * 路径参数、查询参数与请求体 id 不允许空白、符号、小数、科学计数法或溢出 PG int4。
 */
import { describe, expect, it } from "vitest";

import { parsePositivePgIntText, PG_INT_MAX } from "@leosa/shared/integer";

describe("parsePositivePgIntText", () => {
  it("接受 [1, PG_INT_MAX] 的纯 ASCII 数字文本", () => {
    expect(PG_INT_MAX).toBe(2_147_483_647);
    expect(parsePositivePgIntText("1")).toBe(1);
    expect(parsePositivePgIntText("42")).toBe(42);
    expect(parsePositivePgIntText("00042")).toBe(42);
    expect(parsePositivePgIntText(String(PG_INT_MAX))).toBe(PG_INT_MAX);
  });

  it.each([
    null,
    undefined,
    "",
    "0",
    "00",
    "-1",
    "+1",
    "1.5",
    "1e3",
    "0x10",
    " 1",
    "1 ",
    "1\n",
    "\t2",
    "１２",
    "12abc",
    String(PG_INT_MAX + 1),
    "99999999999999999999",
  ])("非法值 %j 返回 null", (raw) => {
    expect(parsePositivePgIntText(raw)).toBeNull();
  });
});
