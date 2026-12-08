import { describe, expect, it } from "vitest";

import { baseRectOf } from "@/features/canvas/timeline/editor/preview-edit/geometry";
import {
  beginPreviewGesture,
  type PreviewEditUpdate,
  type PreviewGestureSession,
  previewUpdatesEqual,
  startUpdatesOf,
  updatePreviewGesture,
} from "@/features/canvas/timeline/editor/preview-edit/gesture";
import type { PreviewVisualTarget } from "@/features/canvas/timeline/editor/preview-edit/targets";
import {
  createTimelineClipTransform,
  type TimelineClipTransform,
} from "@/features/canvas/timeline/model";

function transformOf(overrides: Partial<TimelineClipTransform>): TimelineClipTransform {
  return { ...createTimelineClipTransform(), ...overrides };
}

function target(overrides: Partial<PreviewVisualTarget> = {}): PreviewVisualTarget {
  const displayWidth = overrides.displayWidth ?? 1920;
  const displayHeight = overrides.displayHeight ?? 1080;
  return {
    trackId: "t-primary",
    clipId: "c1",
    trackIndex: 0,
    clipIndex: 0,
    baseRect: baseRectOf(1920, 1080, displayWidth, displayHeight),
    displayWidth,
    displayHeight,
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
    ...overrides,
  };
}

function begin(overrides: {
  primary?: PreviewVisualTarget;
  targets?: readonly PreviewVisualTarget[];
  handle?: PreviewGestureSession["handle"];
  point?: { x: number; y: number };
  documentWidth?: number;
  documentHeight?: number;
  spaceScale?: number;
} = {}): PreviewGestureSession {
  const primary = overrides.primary ?? target();
  return beginPreviewGesture({
    pointerId: 1,
    point: overrides.point ?? { x: 960, y: 540 },
    spaceScale: overrides.spaceScale ?? 1,
    documentWidth: overrides.documentWidth ?? 1920,
    documentHeight: overrides.documentHeight ?? 1080,
    handle: overrides.handle ?? null,
    primary,
    targets: overrides.targets ?? [primary],
  });
}

describe("预览编辑手势：拖移阈值与整组位移", () => {
  it("0.5 文档像素内的移动保持 pending，不产生瞬态更新", () => {
    const session = begin();
    expect(session.mode).toBe("pending");

    expect(updatePreviewGesture(session, { x: 960.4, y: 540.3 }, false)).toBe(false);
    expect(session.mode).toBe("pending");
    expect(session.moved).toBe(false);
    expect(session.updates).toEqual([]);
  });

  it("越过阈值进入 move，只移动位置且所有选中目标保持相对偏移", () => {
    const primary = target({ transform: transformOf({ positionX: 10, positionY: 20 }) });
    const second = target({
      trackId: "t-overlay",
      clipId: "c2",
      clipIndex: 1,
      transform: transformOf({ positionX: 50, positionY: 30 }),
      opacity: 0.4,
    });
    const session = begin({ primary, targets: [primary, second] });

    expect(updatePreviewGesture(session, { x: 1000, y: 570 }, false)).toBe(true);
    expect(session.mode).toBe("move");
    expect(session.updates).toEqual([
      {
        trackId: "t-primary",
        clipId: "c1",
        transform: transformOf({ positionX: 50, positionY: 50 }),
        opacity: 1,
        blendMode: "normal",
      },
      {
        trackId: "t-overlay",
        clipId: "c2",
        transform: transformOf({ positionX: 90, positionY: 60 }),
        opacity: 0.4,
        blendMode: "normal",
      },
    ]);
  });

  it("开启吸附时靠近画布边线的位置位移被校正并返回参考线", () => {
    const session = begin();
    expect(updatePreviewGesture(session, { x: 965, y: 540 }, true)).toBe(true);
    expect(session.updates[0]!.transform.positionX).toBe(0);
    expect(session.guides.length).toBeGreaterThan(0);
    expect(session.guides.some((guide) => guide.axis === "x")).toBe(true);
  });

  it("Shift 关闭吸附时保留原始位移", () => {
    const session = begin();
    updatePreviewGesture(session, { x: 965, y: 550 }, false);
    expect(session.updates[0]!.transform.positionX).toBe(5);
    expect(session.updates[0]!.transform.positionY).toBe(10);
    expect(session.guides).toEqual([]);
  });
});

describe("预览编辑手势：缩放与旋转", () => {
  it("角手柄围绕中心等比缩放", () => {
    const primary = target({
      displayWidth: 1000,
      displayHeight: 1000,
      baseRect: baseRectOf(1000, 1000, 1000, 1000),
      transform: createTimelineClipTransform(),
    });
    const session = begin({
      primary,
      handle: "corner-se",
      point: { x: 1000, y: 1000 },
      documentWidth: 1000,
      documentHeight: 1000,
    });
    expect(session.mode).toBe("scale");

    updatePreviewGesture(session, { x: 1500, y: 1500 }, false);
    expect(session.updates[0]!.transform.scaleX).toBeCloseTo(2, 9);
    expect(session.updates[0]!.transform.scaleY).toBeCloseTo(2, 9);
    expect(session.updates[0]!.transform.positionX).toBe(0);
    expect(session.updates[0]!.opacity).toBe(1);
  });

  it("左边/右边/底边手柄只缩放单轴", () => {
    const primary = target({
      displayWidth: 1000,
      displayHeight: 1000,
      baseRect: baseRectOf(1000, 1000, 1000, 1000),
      transform: createTimelineClipTransform(),
    });
    const session = begin({
      primary,
      handle: "edge-right",
      point: { x: 1000, y: 500 },
      documentWidth: 1000,
      documentHeight: 1000,
    });

    updatePreviewGesture(session, { x: 1250, y: 500 }, false);
    expect(session.updates[0]!.transform.scaleX).toBeCloseTo(1.5, 9);
    expect(session.updates[0]!.transform.scaleY).toBe(1);
  });

  it("旋转手柄按绕中心角度差旋转，±5° 吸附 90° 网格，关闭吸附时保留原值", () => {
    const primary = target({
      displayWidth: 1000,
      displayHeight: 1000,
      baseRect: baseRectOf(1000, 1000, 1000, 1000),
      opacity: 0.4,
    });
    const session = begin({
      primary,
      handle: "rotate",
      point: { x: 500, y: -24 },
      documentWidth: 1000,
      documentHeight: 1000,
    });
    expect(session.mode).toBe("rotate");

    updatePreviewGesture(session, { x: 524, y: 500 }, false);
    expect(session.updates[0]!.transform.rotate).toBeCloseTo(90, 9);
    expect(session.updates[0]!.opacity).toBe(0.4);

    const nearSnap = {
      x: 500 + Math.cos((-3.5 * Math.PI) / 180) * 524,
      y: 500 + Math.sin((-3.5 * Math.PI) / 180) * 524,
    };
    updatePreviewGesture(session, nearSnap, true);
    expect(session.updates[0]!.transform.rotate).toBe(90);

    updatePreviewGesture(session, nearSnap, false);
    expect(session.updates[0]!.transform.rotate).toBeCloseTo(86.5, 6);
  });
});

describe("预览编辑更新比较与起始快照", () => {
  const update: PreviewEditUpdate = {
    trackId: "t",
    clipId: "c",
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: "normal",
  };

  it("按字段比较瞬态更新，用于避免重复重绘", () => {
    expect(previewUpdatesEqual([update], [{ ...update, transform: { ...update.transform } }])).toBe(true);
    expect(previewUpdatesEqual([update], [{ ...update, opacity: 0.5 }])).toBe(false);
    expect(previewUpdatesEqual([update], [{ ...update, blendMode: "multiply" }])).toBe(false);
    expect(previewUpdatesEqual([update], [{
      ...update,
      transform: transformOf({ rotate: 10 }),
    }])).toBe(false);
    expect(previewUpdatesEqual([update], [])).toBe(false);
    expect(previewUpdatesEqual([], [])).toBe(true);
  });

  it("起始快照复制变换对象，手势修改不会污染文档值", () => {
    const visual = target({ transform: transformOf({ positionX: 30 }), opacity: 0.6 });
    const updates = startUpdatesOf([visual]);
    expect(updates).toEqual([{
      trackId: visual.trackId,
      clipId: visual.clipId,
      transform: transformOf({ positionX: 30 }),
      opacity: 0.6,
      blendMode: "normal",
    }]);
    expect(updates[0]!.transform).not.toBe(visual.transform);
  });

  it("手势更新保留片段自己的混合模式", () => {
    const primary = target({ blendMode: "screen" });
    const session = begin({ primary });
    updatePreviewGesture(session, { x: 1000, y: 570 }, false);
    expect(session.updates[0]!.blendMode).toBe("screen");
    expect(startUpdatesOf([primary])[0]!.blendMode).toBe("screen");
  });
});
