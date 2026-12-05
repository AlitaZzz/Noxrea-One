import { describe, expect, it, vi } from "vitest";

import { RewindFrameRing } from "@/features/canvas/timeline/media-worker/rewind-ring";

function bitmap(width = 2, height = 2): ImageBitmap {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}

describe("RewindFrameRing", () => {
  it("优先精确命中包含目标时间的帧，scrub 才允许回退到更早的帧", () => {
    const ring = new RewindFrameRing({ maxFrames: 30, maxBytes: 1024 });
    ring.add({ sourceId: "a", time: 1, duration: 0.5, bitmap: bitmap() });
    ring.add({ sourceId: "a", time: 2, duration: 0.5, bitmap: bitmap() });

    const exactHit = ring.find("a", 2.1, false, 2);
    expect(exactHit?.exact).toBe(true);
    expect(exactHit?.frame.time).toBe(2);
    exactHit?.release();
    // 3.0 落在两帧之间：exact 请求不允许拿旧帧充数。
    expect(ring.find("a", 3, false, 2)).toBeNull();
    const approximateHit = ring.find("a", 3, true, 2);
    expect(approximateHit?.exact).toBe(false);
    expect(approximateHit?.frame.time).toBe(2);
    approximateHit?.release();
    // 超过最大回退距离。
    expect(ring.find("a", 9, true, 2)).toBeNull();
    ring.clear();
  });

  it("按帧数与字节预算淘汰最久写入的帧并关闭位图", () => {
    // 字节预算 70B：两帧 2x2（32B）可共存，加入 4x4（64B）后按最旧顺序腾出空间。
    const ring = new RewindFrameRing({ maxFrames: 2, maxBytes: 70 });
    const first = bitmap();
    const second = bitmap();
    const third = bitmap();
    ring.add({ sourceId: "a", time: 0, duration: 1, bitmap: first });
    ring.add({ sourceId: "a", time: 1, duration: 1, bitmap: second });
    ring.add({ sourceId: "a", time: 2, duration: 1, bitmap: third });
    expect(ring.size).toBe(2);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(ring.byteLength).toBe(32);

    const large = bitmap(4, 4);
    ring.add({ sourceId: "a", time: 3, duration: 1, bitmap: large });
    expect(second.close).toHaveBeenCalledTimes(1);
    expect(third.close).toHaveBeenCalledTimes(1);
    expect(large.close).not.toHaveBeenCalled();
    const hit = ring.find("a", 3.1, false, 1);
    expect(hit?.frame.time).toBe(3);
    hit?.release();
    ring.clear();
  });

  it("单帧超过字节预算时拒绝并保留调用方所有权", () => {
    const ring = new RewindFrameRing({ maxFrames: 30, maxBytes: 20 });
    const large = bitmap(4, 4);
    expect(ring.add({ sourceId: "a", time: 0, duration: 1, bitmap: large })).toBe(false);
    expect(large.close).not.toHaveBeenCalled();
    expect(ring.size).toBe(0);
  });

  it("相同时间戳重复写入只保留最新位图", () => {
    const ring = new RewindFrameRing({ maxFrames: 30, maxBytes: 1024 });
    const first = bitmap();
    const replacement = bitmap(3, 3);
    ring.add({ sourceId: "a", time: 1, duration: 0.5, bitmap: first });
    ring.add({ sourceId: "a", time: 1, duration: 0.5, bitmap: replacement });
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(ring.size).toBe(1);
    const hit = ring.find("a", 1.1, false, 1);
    expect(hit?.frame.bitmap).toBe(replacement);
    hit?.release();
    ring.clear();
  });

  it("共享环按 sourceId 隔离命中，帧数与字节预算全局生效", () => {
    const ring = new RewindFrameRing({ maxFrames: 2, maxBytes: 1024 });
    const aFrames = [bitmap(), bitmap()];
    const bFrame = bitmap();
    ring.add({ sourceId: "a", time: 1, duration: 0.5, bitmap: aFrames[0]! });
    ring.add({ sourceId: "b", time: 1, duration: 0.5, bitmap: bFrame });
    // 不同源使用同一时间点也不会互相命中，更不会被当成重复帧替换。
    const aHit = ring.find("a", 1.1, false, 2);
    const bHit = ring.find("b", 1.1, false, 2);
    expect(aHit?.frame.bitmap).toBe(aFrames[0]);
    expect(bHit?.frame.bitmap).toBe(bFrame);
    aHit?.release();
    bHit?.release();
    expect(ring.size).toBe(2);

    // 预算是整个 Worker 共享的：第三个帧淘汰最旧的 a 帧，而不是各源一份。
    ring.add({ sourceId: "a", time: 2, duration: 0.5, bitmap: aFrames[1]! });
    expect(aFrames[0]!.close).toHaveBeenCalledTimes(1);
    expect(bFrame.close).not.toHaveBeenCalled();
    expect(ring.find("a", 1.1, false, 2)).toBeNull();
    const remainingB = ring.find("b", 1.1, false, 2);
    expect(remainingB?.frame.bitmap).toBe(bFrame);
    remainingB?.release();

    // 清理单个源不影响其它源。
    ring.clear("a");
    expect(aFrames[1]!.close).toHaveBeenCalledTimes(1);
    expect(bFrame.close).not.toHaveBeenCalled();
    expect(ring.size).toBe(1);
    ring.clear();
    expect(bFrame.close).toHaveBeenCalledTimes(1);
  });

  it("命中克隆期间被淘汰时延迟关闭位图", () => {
    const ring = new RewindFrameRing({ maxFrames: 1, maxBytes: 1024 });
    const first = bitmap();
    const second = bitmap();
    ring.add({ sourceId: "a", time: 1, duration: 1, bitmap: first });
    const hit = ring.find("a", 1.5, false, 1);
    expect(hit).not.toBeNull();

    // 其它源的写入淘汰了正在被克隆的帧：引用未释放前不得关闭。
    ring.add({ sourceId: "b", time: 2, duration: 1, bitmap: second });
    expect(first.close).not.toHaveBeenCalled();
    hit?.release();
    expect(first.close).toHaveBeenCalledTimes(1);
    // release 幂等，不会重复关闭。
    hit?.release();
    expect(first.close).toHaveBeenCalledTimes(1);
    ring.clear();
  });
});
