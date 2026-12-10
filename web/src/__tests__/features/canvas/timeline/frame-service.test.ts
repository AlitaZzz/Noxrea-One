// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { frameKeyOf, frameTickOf } from "@/features/canvas/timeline/frame-service/frame-key";
import {
  DEFAULT_MEMORY_BUDGET,
  MemoryGovernor,
  sourceTextureBudgetBytes,
} from "@/features/canvas/timeline/frame-service/memory-governor";
import type { FrameKey, MediaId, MemoryBudget } from "@/features/canvas/timeline/frame-service/types";

function key(mediaId: string, tick: number, quality: FrameKey["quality"]): FrameKey {
  return { mediaId: mediaId as MediaId, tick: tick as FrameKey["tick"], quality };
}

function budget(overrides: Partial<MemoryBudget> = {}): MemoryBudget {
  return {
    thumbnailBytes: 100,
    anchorBytes: 100,
    scrubBytes: 120,
    exactAndTextureBytes: 100,
    hardLimitBytes: 500,
    ...overrides,
  };
}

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

describe("MemoryGovernor", () => {
  it("evicts the oldest source first and rejects the newest frame when it is the victim", () => {
    const governor = new MemoryGovernor(budget());
    expect(governor.register(key("a", 1, "scrub"), 60)).toBe(true);
    expect(governor.register(key("b", 1, "scrub"), 60)).toBe(true);
    expect(governor.register(key("a", 2, "scrub"), 60)).toBe(true);

    expect(governor.register(key("b", 2, "scrub"), 60)).toBe(true);
    expect(governor.usage().scrub).toBe(120);
    expect(governor.has(key("a", 1, "scrub"))).toBe(false);
    expect(governor.has(key("b", 2, "scrub"))).toBe(true);
  });

  it("keeps pinned frames and rejects oversized frames", () => {
    const governor = new MemoryGovernor(budget({ thumbnailBytes: 120 }));
    const pinned = key("a", 1, "thumbnail");
    expect(governor.register(pinned, 80, true)).toBe(true);
    governor.pin(pinned, true);
    expect(governor.register(key("b", 1, "thumbnail"), 60)).toBe(false);
    expect(governor.enforce()).toEqual([]);
    expect(governor.register(key("c", 1, "thumbnail"), 120)).toBe(false);
  });

  it("驱逐时通知所有者释放资源，unregister 不触发", () => {
    const onEvict = vi.fn();
    const governor = new MemoryGovernor(budget({ thumbnailBytes: 120 }), { onEvict });
    governor.register(key("a", 1, "thumbnail"), 80);
    expect(governor.register(key("b", 1, "thumbnail"), 60)).toBe(true);

    expect(onEvict).toHaveBeenCalledTimes(1);
    expect(onEvict).toHaveBeenCalledWith(key("a", 1, "thumbnail"));
    governor.unregister(key("b", 1, "thumbnail"));
    expect(onEvict).toHaveBeenCalledTimes(1);
  });

  it("returns all registered keys on dispose and starts empty", () => {
    const governor = new MemoryGovernor(budget());
    governor.register(key("a", 1, "exact"), 20);
    expect(governor.dispose()).toHaveLength(1);
    expect(governor.byteLength).toBe(0);
    expect(governor.usage().exact).toBe(0);
  });
});
