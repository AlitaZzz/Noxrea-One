import { describe, expect, it } from "vitest";

import {
  MAX_PREFILL_BLOCK_SECONDS,
  MIN_PREFILL_BLOCK_SECONDS,
  planPrefillBlock,
  planPrefillCatchUp,
} from "@/features/canvas/timeline/media-worker/prefill-plan";

const MIB = 1024 * 1024;

function planFrame(width: number, height: number, overrides: Partial<Parameters<typeof planPrefillBlock>[0]> = {}) {
  return planPrefillBlock({
    byteLimit: 96 * MIB,
    frameLimit: 120,
    bytesPerFrame: width * height * 4,
    fps: 30,
    requestedSeconds: 1,
    ...overrides,
  });
}

describe("planPrefillBlock", () => {
  it("按字节预算计算 1600×900 的块长，并受 1s 上限约束", () => {
    const plan = planFrame(1600, 900);
    // floor(96MiB × 0.75 / 5,760,000) = 13 帧；13 / 30 ≈ 0.433s。
    expect(plan.capacityMiss).toBe(false);
    expect(plan.frameCapacity).toBe(13);
    expect(plan.blockSeconds).toBeCloseTo(13 / 30, 6);
  });

  it("低分辨率先触达 1s 上限，不会被字节预算放大", () => {
    const plan = planFrame(800, 450);
    expect(plan.capacityMiss).toBe(false);
    expect(plan.blockSeconds).toBe(MAX_PREFILL_BLOCK_SECONDS);
  });

  it("帧数安全上限限制极低分辨率块", () => {
    const plan = planPrefillBlock({
      byteLimit: 96 * MIB,
      frameLimit: 120,
      bytesPerFrame: 73 * 41 * 4,
      fps: 30,
      requestedSeconds: 1,
    });
    expect(plan.capacityMiss).toBe(false);
    expect(plan.blockSeconds).toBe(MAX_PREFILL_BLOCK_SECONDS);
  });

  it("多源均分预算后装不下 0.25s 时返回 capacityMiss", () => {
    const plan = planFrame(1600, 900, { blockBudgetRatio: 0.375 });
    // floor(96MiB × 0.375 / 5,760,000) = 6 帧；6 / 30 = 0.2s < 0.25s。
    expect(plan.frameCapacity).toBe(6);
    expect(plan.capacityMiss).toBe(true);
    expect(plan.blockSeconds).toBe(0);
  });

  it("4K 单帧在 75% 预算下也装不下最小块", () => {
    const plan = planFrame(3840, 2160);
    expect(plan.capacityMiss).toBe(true);
    expect(plan.blockSeconds).toBe(0);
  });

  it("请求窗口只能缩小块，实际块仍受预算约束且不低于 0.25s", () => {
    // 预算只够 13 帧（≈0.433s），请求 0.5s 时取预算值。
    expect(planFrame(1600, 900, { requestedSeconds: 0.5 }).blockSeconds)
      .toBeCloseTo(13 / 30, 6);
    expect(planFrame(1600, 900, { requestedSeconds: 0.1 }).blockSeconds)
      .toBe(MIN_PREFILL_BLOCK_SECONDS);
  });

  it("比例参数收敛到 (0, 0.75]，非法帧尺寸直接跳过", () => {
    const clampedHigh = planFrame(800, 450, { blockBudgetRatio: 2 });
    const clampedLow = planFrame(800, 450, { blockBudgetRatio: 0.001 });
    expect(clampedHigh.blockSeconds).toBe(MAX_PREFILL_BLOCK_SECONDS);
    expect(clampedLow.capacityMiss).toBe(true);
    expect(planFrame(0, 0).capacityMiss).toBe(true);
    expect(planFrame(800, 450, { fps: 0 }).capacityMiss).toBe(true);
  });
});

describe("planPrefillCatchUp", () => {
  const FD = 1 / 30;
  // 实测慢块：窗口 [8.233s, 9.233s] 内缺口 0.7s，块预算 43 帧，
  // 缺口估算 21 帧，剩余 22 帧可回追到 7.5s；关键帧 6.875s 更早。
  function planCatchUp(overrides: Partial<Parameters<typeof planPrefillCatchUp>[0]> = {}) {
    return planPrefillCatchUp({
      windowFrom: 8.233,
      frameCapacity: 43,
      writtenFrames: 0,
      remainingGapSeconds: 0.7,
      frameDuration: FD,
      keyframeTime: 6.875,
      ...overrides,
    });
  }

  it("用剩余帧预算把覆盖下沿延伸到关键帧之上", () => {
    const plan = planCatchUp();
    expect(plan.frameBudget).toBe(22);
    expect(plan.floorSeconds).toBeCloseTo(8.233 - 22 / 30, 6);
    // 关键帧早于预算下沿：从预算下沿开始，不额外 seek。
    expect(plan.startSeconds).toBeCloseTo(8.233 - 22 / 30, 6);
  });

  it("关键帧晚于预算下沿时从关键帧开始，避免回退 seek", () => {
    const plan = planCatchUp({ keyframeTime: 7.8 });
    expect(plan.frameBudget).toBe(22);
    expect(plan.floorSeconds).toBeCloseTo(8.233 - 22 / 30, 6);
    expect(plan.startSeconds).toBe(7.8);
  });

  it("关键帧在窗口内时不回追", () => {
    const plan = planCatchUp({ keyframeTime: 8.3 });
    expect(plan.frameBudget).toBe(0);
    expect(plan.startSeconds).toBeCloseTo(8.233, 6);
  });

  it("关键帧未知、窗口缺口已占满预算或已到源起点时不回追", () => {
    expect(planCatchUp({ keyframeTime: null }).frameBudget).toBe(0);
    expect(planCatchUp({ writtenFrames: 30 }).frameBudget).toBe(0);
    expect(planCatchUp({ windowFrom: 0 }).frameBudget).toBe(0);
  });

  it("回追下沿不越过源起点", () => {
    const plan = planCatchUp({ windowFrom: 0.3, remainingGapSeconds: 0.1, keyframeTime: 0, frameCapacity: 100 });
    expect(plan.frameBudget).toBe(97);
    expect(plan.floorSeconds).toBe(0);
    expect(plan.startSeconds).toBe(0);
  });
});
