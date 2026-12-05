import { describe, expect, it, vi } from "vitest";

import type { MemoryBudget } from "@/features/canvas/timeline/frame-service/types";
import { AnchorStore } from "@/features/canvas/timeline/preview/anchor-store";

function budget(anchorBytes: number): MemoryBudget {
  return {
    thumbnailBytes: 1024,
    anchorBytes,
    scrubBytes: 1024,
    exactAndTextureBytes: 1024,
    hardLimitBytes: 4096,
  };
}

function bitmap(width = 2, height = 2): ImageBitmap {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}

describe("AnchorStore", () => {
  it("按目标时间找最近 anchor，距离相同优先目标之前的帧", () => {
    const store = new AnchorStore(budget(1024));
    store.add("video-1", [
      { time: 1, bitmap: bitmap() },
      { time: 3, bitmap: bitmap() },
    ]);
    expect(store.nearest("video-1", 2)?.time).toBe(1);
    expect(store.nearest("video-1", 2.2)?.time).toBe(3);
    expect(store.nearest("video-1", 10)).toBeNull();
    expect(store.nearest("video-2", 2)).toBeNull();
    store.dispose();
  });

  it("超过 anchor 预算时驱逐并关闭位图", () => {
    const store = new AnchorStore(budget(32));
    const first = bitmap();
    const second = bitmap();
    store.add("video-1", [{ time: 0, bitmap: first }]);
    store.add("video-1", [{ time: 1, bitmap: second }]);
    // 2x2 RGBA = 16B，预算 32B 可容纳两帧；第三帧驱逐最久未用。
    const third = bitmap();
    store.add("video-1", [{ time: 2, bitmap: third }]);
    expect(store.size).toBe(2);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(store.byteLength).toBe(32);
    store.dispose();
    expect(second.close).toHaveBeenCalledTimes(1);
    expect(third.close).toHaveBeenCalledTimes(1);
  });

  it("单帧超过预算时拒绝并关闭，clearSource 释放该源全部位图", () => {
    const store = new AnchorStore(budget(32));
    const oversized = bitmap(4, 4);
    store.add("video-1", [{ time: 0, bitmap: oversized }]);
    expect(oversized.close).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(0);

    const kept = bitmap();
    store.add("video-1", [{ time: 1, bitmap: kept }]);
    store.add("video-2", [{ time: 1, bitmap: bitmap() }]);
    store.clearSource("video-1");
    expect(kept.close).toHaveBeenCalledTimes(1);
    expect(store.hasAnchors("video-1")).toBe(false);
    expect(store.hasAnchors("video-2")).toBe(true);
    store.dispose();
  });
});
