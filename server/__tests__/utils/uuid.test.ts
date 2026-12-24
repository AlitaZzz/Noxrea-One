import { describe, expect, it } from "vitest";

import { newUuidV7 } from "@server/utils/uuid";
import { isUuid } from "@leosa/shared/uuid";

describe("newUuidV7", () => {
  it("产出规范小写 UUID，版本位 7、variant 10xx，并编码毫秒时间戳", () => {
    const before = Date.now();
    const id = newUuidV7();
    const after = Date.now();

    expect(isUuid(id)).toBe(true);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const millis = Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
    expect(millis).toBeGreaterThanOrEqual(before);
    expect(millis).toBeLessThanOrEqual(after);
  });

  it("连续生成不重复", () => {
    const ids = new Set(Array.from({ length: 500 }, () => newUuidV7()));
    expect(ids.size).toBe(500);
  });
});
