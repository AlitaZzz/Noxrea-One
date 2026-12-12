import { describe, expect, it } from "vitest";

import {
  planAnchorTimes,
  planAnchorTimesInRange,
} from "@/features/canvas/timeline/preview/anchor-plan";

describe("planAnchorTimes", () => {
  it("均分源时长并遵守最少帧数与最小间距", () => {
    expect(planAnchorTimes(10, { maxAnchors: 5, minSpacing: 0.5 })).toEqual([
      0, 2, 4, 6, 8,
    ]);
    expect(planAnchorTimes(1, { maxAnchors: 150, minSpacing: 0.5 })).toEqual([
      0, 0.5,
    ]);
    expect(planAnchorTimes(10, { maxAnchors: 1, minSpacing: 0.5 })).toEqual([0]);
  });

  it("非法时长返回空计划", () => {
    expect(planAnchorTimes(0, { maxAnchors: 10, minSpacing: 0.5 })).toEqual([]);
    expect(planAnchorTimes(Number.NaN, { maxAnchors: 10, minSpacing: 0.5 })).toEqual([]);
  });
});

describe("planAnchorTimesInRange（验收 1 窗口采样）", () => {
  it("只在窗口内均分：起点为窗口起点，不扫描窗口外", () => {
    // ±15s 窗口、1s 间距、31 帧上限：30s 窗口按 1s 排 30 个点
    expect(planAnchorTimesInRange(100, 130, { maxAnchors: 31, minSpacing: 1 })).toEqual(
      Array.from({ length: 30 }, (_, index) => 100 + index),
    );
    // 窗口长于 maxAnchors × minSpacing 时按窗口均分，仍受帧数上限
    const wide = planAnchorTimesInRange(95, 130, { maxAnchors: 31, minSpacing: 1 });
    expect(wide).toHaveLength(31);
    expect(wide[0]).toBe(95);
    expect(wide[wide.length - 1]).toBeLessThan(130);
    for (let index = 1; index < wide.length; index += 1) {
      expect(wide[index]! - wide[index - 1]!).toBeGreaterThanOrEqual(1 - 1e-9);
    }
  });

  it("起点负值钳到 0；空区间/非有限边界返回空计划", () => {
    expect(planAnchorTimesInRange(-5, 5, { maxAnchors: 10, minSpacing: 1 })).toEqual([
      0, 1, 2, 3, 4,
    ]);
    expect(planAnchorTimesInRange(10, 10, { maxAnchors: 10, minSpacing: 1 })).toEqual([]);
    expect(planAnchorTimesInRange(12, 10, { maxAnchors: 10, minSpacing: 1 })).toEqual([]);
    expect(planAnchorTimesInRange(Number.NaN, 10, { maxAnchors: 10, minSpacing: 1 })).toEqual([]);
    expect(planAnchorTimesInRange(0, Number.POSITIVE_INFINITY, {
      maxAnchors: 10,
      minSpacing: 1,
    })).toEqual([]);
  });

  it("maxAnchors 至少 1、minSpacing 有下限；毫秒取整去重", () => {
    expect(planAnchorTimesInRange(0, 10, { maxAnchors: 0, minSpacing: 1 })).toEqual([0]);
    // 0.05s 下限：0.3s 窗口排 0, 0.05, 0.1, 0.15, 0.2, 0.25
    expect(planAnchorTimesInRange(0, 0.3, { maxAnchors: 100, minSpacing: 0 })).toEqual([
      0, 0.05, 0.1, 0.15, 0.2, 0.25,
    ]);
  });

  it("全时长计划等价于从 0 开始的窗口", () => {
    expect(planAnchorTimes(10, { maxAnchors: 5, minSpacing: 0.5 })).toEqual(
      planAnchorTimesInRange(0, 10, { maxAnchors: 5, minSpacing: 0.5 }),
    );
  });
});
