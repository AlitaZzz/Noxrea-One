import { describe, expect, it, vi } from "vitest";

import { RewindFrameRing } from "@/features/canvas/timeline/media-worker/rewind-ring";

function bitmap(width = 2, height = 2): ImageBitmap {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}

describe("RewindFrameRing", () => {
  it("只命中包含目标时间的帧，目标落在两帧之间不拿旧帧充数", () => {
    const ring = new RewindFrameRing({ maxFrames: 30, maxBytes: 1024 });
    ring.add({ sourceId: "a", time: 1, duration: 0.5, bitmap: bitmap() });
    ring.add({ sourceId: "a", time: 2, duration: 0.5, bitmap: bitmap() });

    const hit = ring.find("a", 2.1);
    expect(hit?.frame.time).toBe(2);
    hit?.release();
    // 3.0 落在两帧之间：scrub 与 exact 都不允许拿更早的帧充数。
    expect(ring.find("a", 3)).toBeNull();
    expect(ring.find("a", 9)).toBeNull();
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
    const hit = ring.find("a", 3.1);
    expect(hit?.frame.time).toBe(3);
    hit?.release();
    ring.clear();
  });

  it("超出预算时淘汰距播放头最远的帧，而不是最早写入的帧", () => {
    const ring = new RewindFrameRing({ maxFrames: 2, maxBytes: 1024 });
    const current = bitmap();
    const far = bitmap();
    const near = bitmap();
    // 逆序写入：最早写入的是播放头附近帧，若按 FIFO 会被错误淘汰。
    ring.add({ sourceId: "a", time: 10, duration: 0.5, bitmap: current }, 10);
    ring.add({ sourceId: "a", time: 0, duration: 0.5, bitmap: far }, 10);
    ring.add({ sourceId: "a", time: 9, duration: 0.5, bitmap: near }, 10);
    expect(far.close).toHaveBeenCalledTimes(1);
    expect(current.close).not.toHaveBeenCalled();
    expect(near.close).not.toHaveBeenCalled();
    const hit = ring.find("a", 9.1);
    expect(hit?.frame.bitmap).toBe(near);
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
    const hit = ring.find("a", 1.1);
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
    const aHit = ring.find("a", 1.1);
    const bHit = ring.find("b", 1.1);
    expect(aHit?.frame.bitmap).toBe(aFrames[0]);
    expect(bHit?.frame.bitmap).toBe(bFrame);
    aHit?.release();
    bHit?.release();
    expect(ring.size).toBe(2);

    // 预算是整个 Worker 共享的：第三个帧淘汰最旧的 a 帧，而不是各源一份。
    ring.add({ sourceId: "a", time: 2, duration: 0.5, bitmap: aFrames[1]! });
    expect(aFrames[0]!.close).toHaveBeenCalledTimes(1);
    expect(bFrame.close).not.toHaveBeenCalled();
    expect(ring.find("a", 1.1)).toBeNull();
    const remainingB = ring.find("b", 1.1);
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

  it("按源返回连续覆盖缺口，供方向预填只补未缓存区间", () => {
    const ring = new RewindFrameRing({ maxFrames: 10, maxBytes: 1024 });
    ring.add({ sourceId: "a", time: 1, duration: 1, bitmap: bitmap() });
    ring.add({ sourceId: "a", time: 3, duration: 1, bitmap: bitmap() });
    ring.add({ sourceId: "b", time: 2, duration: 1, bitmap: bitmap() });

    // b 的缓存不能填补 a 的缺口。
    expect(ring.missingIntervals("a", 0, 4)).toEqual([
      { start: 0, end: 1 },
      { start: 2, end: 3 },
    ]);
    expect(ring.missingIntervals("a", 1, 2)).toEqual([]);

    ring.add({ sourceId: "a", time: 2, duration: 1, bitmap: bitmap() });
    // 1–4 已连续覆盖，只剩源起点前的一段。
    expect(ring.missingIntervals("a", 0, 4)).toEqual([
      { start: 0, end: 1 },
    ]);
    expect(ring.missingIntervals("a", 1, 4)).toEqual([]);
    ring.clear();
  });

  it("覆盖查询按 [from,to] 裁剪并忽略小于容差的缝隙", () => {
    const ring = new RewindFrameRing({ maxFrames: 10, maxBytes: 1024 });
    ring.add({ sourceId: "a", time: 0, duration: 0.5, bitmap: bitmap() });
    ring.add({ sourceId: "a", time: 0.5 + 1e-9, duration: 0.5, bitmap: bitmap() });
    expect(ring.missingIntervals("a", 0, 1)).toEqual([]);
    expect(ring.missingIntervals("a", 0.25, 0.75)).toEqual([]);
    const gaps = ring.missingIntervals("a", 0.75, 1.5);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.start).toBeCloseTo(1, 6);
    expect(gaps[0]!.end).toBeCloseTo(1.5, 6);
    ring.clear();
  });

  it("暴露 ring 的帧数与字节上限，供 Worker 规划预填块", () => {
    const ring = new RewindFrameRing({ maxFrames: 120, maxBytes: 96 * 1024 * 1024 });
    expect(ring.frameLimit).toBe(120);
    expect(ring.byteLimit).toBe(96 * 1024 * 1024);
  });

  it("命中克隆期间被淘汰时延迟关闭位图", () => {
    const ring = new RewindFrameRing({ maxFrames: 1, maxBytes: 1024 });
    const first = bitmap();
    const second = bitmap();
    ring.add({ sourceId: "a", time: 1, duration: 1, bitmap: first });
    const hit = ring.find("a", 1.5);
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
