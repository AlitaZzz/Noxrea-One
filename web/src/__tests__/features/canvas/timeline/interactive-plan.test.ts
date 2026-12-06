import { describe, expect, it } from "vitest";

import {
  coarseFrameAllowed,
  planInteractiveSampleStart,
} from "@/features/canvas/timeline/media-worker/interactive-plan";

describe("planInteractiveSampleStart", () => {
  it("没有粗帧意图或关键帧未知时直接从目标开始", () => {
    expect(planInteractiveSampleStart(8, 2, 0, false)).toBe(8);
    expect(planInteractiveSampleStart(8, undefined, null, true)).toBe(8);
  });

  it("关键帧位于当前画面与目标之间时从关键帧开始", () => {
    expect(planInteractiveSampleStart(8, 2, 3, true)).toBe(3);
    expect(planInteractiveSampleStart(8, 2, 5, true)).toBe(5);
  });

  it("关键帧不在区间内时从当前画面后 0.5s 起解码并钳制到目标", () => {
    expect(planInteractiveSampleStart(8, 2, 1, true)).toBe(2.5);
    expect(planInteractiveSampleStart(8, 2, 0, true)).toBe(2.5);
    expect(planInteractiveSampleStart(8, 2, 9, true)).toBe(8);
  });

  it("无已上屏帧时从关键帧开始，负关键帧钳制为 0", () => {
    expect(planInteractiveSampleStart(8, undefined, 3, true)).toBe(3);
    expect(planInteractiveSampleStart(8, undefined, -1, true)).toBe(0);
  });

  it("起始点不会超过目标", () => {
    expect(planInteractiveSampleStart(1, 0.8, 0, true)).toBe(1);
    expect(planInteractiveSampleStart(0.2, undefined, 1, true)).toBe(0.2);
  });
});

describe("coarseFrameAllowed", () => {
  const frame = { timestamp: 5, duration: 0.1 };

  it("帧区间完全位于目标之前才允许", () => {
    expect(coarseFrameAllowed(frame, 5.1, undefined, 0, 0, 1000)).toBe(true);
    expect(coarseFrameAllowed(frame, 5.05, undefined, 0, 0, 1000)).toBe(false);
    expect(coarseFrameAllowed(frame, 4.9, undefined, 0, 0, 1000)).toBe(false);
  });

  it("必须严格越过当前已上屏源时间", () => {
    expect(coarseFrameAllowed(frame, 8, 4.9, 0, 0, 1000)).toBe(true);
    expect(coarseFrameAllowed(frame, 8, 5, 0, 0, 1000)).toBe(false);
    expect(coarseFrameAllowed(frame, 8, 5.1, 0, 0, 1000)).toBe(false);
  });

  it("粗帧源间距至少 0.5s", () => {
    expect(coarseFrameAllowed(frame, 8, undefined, 4.5, 0, 1000)).toBe(true);
    expect(coarseFrameAllowed(frame, 8, undefined, 4.6, 0, 1000)).toBe(false);
  });

  it("粗帧墙钟间距至少 60ms", () => {
    expect(coarseFrameAllowed(frame, 8, undefined, 0, 1000, 1060)).toBe(true);
    expect(coarseFrameAllowed(frame, 8, undefined, 0, 1000, 1059)).toBe(false);
  });
});
