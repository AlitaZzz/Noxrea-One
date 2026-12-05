import { describe, expect, it } from "vitest";

import { planAnchorTimes } from "@/features/canvas/timeline/preview/anchor-plan";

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
