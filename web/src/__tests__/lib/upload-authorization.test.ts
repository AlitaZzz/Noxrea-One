import { describe, expect, it } from "vitest";

import { createDerivedIntentId } from "@/lib/utils/upload-authorization";

describe("derived 导出会话标识", () => {
  it("符合服务端授权字符集（不接受节点 ID/分辨率里的冒号）", () => {
    // 与服务端 server/schemas/storage.ts 的 intentId 契约保持一致
    for (let index = 0; index < 100; index += 1) {
      expect(createDerivedIntentId()).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    }
  });

  it("连续两次导出生成不同标识", () => {
    expect(createDerivedIntentId()).not.toBe(createDerivedIntentId());
  });
});
