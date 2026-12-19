/**
 * shared/asset 值契约测试：类型词表与 keyset 游标严格解析边界。
 */
import { describe, expect, it } from "vitest";

import {
  ASSET_BATCH_LIMIT,
  ASSET_DELETE_BY_FILE_KEYS_MAX,
  ASSET_TYPES,
  encodeAssetCursor,
  isAssetType,
  parseAssetCursor,
} from "@leosa/shared/asset";

describe("资产类型词表与上限常量", () => {
  it("类型枚举与批量上限为共享契约值", () => {
    expect(ASSET_TYPES).toEqual(["character", "scene", "object", "style", "audio", "other"]);
    expect(ASSET_BATCH_LIMIT).toBe(200);
    expect(ASSET_DELETE_BY_FILE_KEYS_MAX).toBe(50);
    expect(isAssetType("character")).toBe(true);
    expect(isAssetType("other")).toBe(true);
    expect(isAssetType("text")).toBe(false);
    expect(isAssetType(null)).toBe(false);
    expect(isAssetType(1)).toBe(false);
  });
});

describe("parseAssetCursor 严格边界", () => {
  it("编码 → 解析往返；合法极值通过", () => {
    expect(encodeAssetCursor(1727000000000, 42)).toBe("1727000000000_42");
    expect(parseAssetCursor("1727000000000_42")).toEqual({ createdAtMs: 1727000000000, id: 42 });
    expect(parseAssetCursor("0_1")).toEqual({ createdAtMs: 0, id: 1 });
    expect(parseAssetCursor("8640000000000000_2147483647")).toEqual({
      createdAtMs: 8_640_000_000_000_000,
      id: 2_147_483_647,
    });
  });

  it.each([
    "",
    "garbage",
    "12_34_56",
    "1_",
    "_1",
    " 1_2",
    "1_2 ",
    "1_2\n",
    "1_0",
    "1_-1",
    "-1_1",
    "1.5_2",
    "1_2.0",
    "0x1_2",
    "1_2147483648",
    `1_${"9".repeat(20)}`,
    "8640000000000001_1",
    "9007199254740992_1",
  ])("非法游标 %j 返回 null（越界值不进入数据库查询）", (raw) => {
    expect(parseAssetCursor(raw)).toBeNull();
  });
});
