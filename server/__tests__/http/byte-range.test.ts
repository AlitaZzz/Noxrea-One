/**
 * HTTP Range 头解析（RFC 9110 单区间语义）回归测试。
 * none = 忽略 Range 走 200；unsatisfiable = 416；range = 钳制后的闭区间。
 */
import { describe, expect, it } from "vitest";

import { parseByteRange } from "@server/http/byte-range";

describe("parseByteRange", () => {
  it.each([
    "",
    "items=0-1",
    "bytes",
    "bytes=",
    "bytes=-",
    "bytes=1-2,3-4",
    "bytes=1-2-3",
    "bytes=a-b",
    "bytes=1-b",
    "bytes=--1",
  ])("非 bytes 单位、多区间或语法非法 %j → none", (header) => {
    expect(parseByteRange(header, 100)).toEqual({ kind: "none" });
  });

  it.each([
    ["bytes=0-0", 0],
    ["bytes=0-", 0],
    ["bytes=-1", 0],
    ["bytes=5-9", 5],
    ["bytes=5-", 5],
    ["bytes=5-3", 10],
    ["bytes=-0", 10],
    ["bytes=9999999999999999-", 10],
  ])("合法语法但不可满足 %j（size=%i）→ unsatisfiable", (header, size) => {
    expect(parseByteRange(header, size)).toEqual({ kind: "unsatisfiable" });
  });

  it.each([
    ["bytes=0-9", 100, 0, 9],
    ["bytes=10-", 100, 10, 99],
    ["bytes=0-999", 100, 0, 99],
    ["bytes=-10", 100, 90, 99],
    ["bytes=-999", 100, 0, 99],
    ["bytes=-9999999999999999", 100, 0, 99],
    ["BYTES=0-0", 100, 0, 0],
    ["bytes=000-002", 100, 0, 2],
    ["bytes=-005", 100, 95, 99],
    ["  bytes= 10 - 20  ", 100, 10, 20],
    ["bytes=99-", 100, 99, 99],
  ])("可满足区间 %j（size=%i）→ [%i, %i]", (header, size, start, end) => {
    expect(parseByteRange(header, size)).toEqual({ kind: "range", start, end });
  });

  it("超过 15 位有效数字的 end 视为越界并钳制到文件末尾", () => {
    expect(parseByteRange("bytes=10-9999999999999999", 100)).toEqual({
      kind: "range",
      start: 10,
      end: 99,
    });
  });
});
