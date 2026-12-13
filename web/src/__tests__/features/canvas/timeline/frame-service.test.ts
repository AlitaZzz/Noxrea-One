// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { frameKeyOf, frameTickOf } from "@/features/canvas/timeline/frame-service/frame-key";
import {
  DEFAULT_MEMORY_BUDGET,
  sourceTextureBudgetBytes,
} from "@/features/canvas/timeline/frame-service/memory-governor";
import type { MediaId } from "@/features/canvas/timeline/frame-service/types";

describe("frame identity", () => {
  it("identifies frames by 1/120000 source-time tick and separates qualities", () => {
    const mediaId = "video:abc" as MediaId;
    // 源时间键与项目帧率无关：1.02s 对应 122400 tick（规则 5.8）
    expect(frameTickOf(1.02)).toBe(122400);
    expect(frameKeyOf(mediaId, 1, "scrub").tick).toBe(120000);
    expect(frameKeyOf(mediaId, 1, "scrub")).not.toEqual(frameKeyOf(mediaId, 1, "exact"));
  });
});

describe("sourceTextureBudgetBytes（预览纹理预算 §3.1）", () => {
  it("无混合图层使用完整纹理预算", () => {
    expect(sourceTextureBudgetBytes({
      backingWidth: 4000,
      backingHeight: 3000,
      hasBlendLayer: false,
    })).toBe(DEFAULT_MEMORY_BUDGET.exactAndTextureBytes);
  });

  it("混合图层预留 3 张 backing 纹理", () => {
    // 2,000×2,000 是预览 backing 的 4 MP 上限，混合场景预留 48 MB。
    expect(sourceTextureBudgetBytes({
      backingWidth: 2000,
      backingHeight: 2000,
      hasBlendLayer: true,
    })).toBe(DEFAULT_MEMORY_BUDGET.exactAndTextureBytes - 2000 * 2000 * 4 * 3);
  });

  it("非法 backing 不产生负预算，预留超过总预算时收敛为 0", () => {
    expect(sourceTextureBudgetBytes({
      backingWidth: Number.NaN,
      backingHeight: 3000,
      hasBlendLayer: true,
    })).toBe(DEFAULT_MEMORY_BUDGET.exactAndTextureBytes);
    expect(sourceTextureBudgetBytes({
      backingWidth: 100_000,
      backingHeight: 100_000,
      hasBlendLayer: true,
    })).toBe(0);
  });
});
