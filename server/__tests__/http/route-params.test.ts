import { describe, expect, it } from "vitest";

import { parsePositiveInt } from "@server/http/route-params";

describe("parsePositiveInt 严格十进制正整数解析", () => {
  it.each(["1", "12", "001", "2147483647"])("接受 %j", (raw) => {
    expect(parsePositiveInt(raw)).toBe(Number(raw));
  });

  it.each([
    "",
    null,
    undefined,
    "0",
    "-1",
    "1.5",
    "12abc",
    "abc",
    " 1",
    "1 ",
    "12\n",
    "\n12",
    "1e2",
    "+1",
    "2147483648",
    "99999999999999999999",
    "１２",
  ])("拒绝 %j", (raw) => {
    expect(parsePositiveInt(raw)).toBeNull();
  });
});
