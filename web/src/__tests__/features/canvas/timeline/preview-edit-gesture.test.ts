import { describe, expect, it } from "vitest";

import {
  baseRectOf,
  geometryOfRect,
  transformedQuad,
} from "@/features/canvas/timeline/editor/preview-edit/geometry";
import {
  beginPreviewGesture,
  type PreviewEditUpdate,
  type PreviewGestureSession,
  previewUpdatesEqual,
  startUpdatesOf,
  updatePreviewGesture,
} from "@/features/canvas/timeline/editor/preview-edit/gesture";
import type {
  PreviewTransformTarget,
  PreviewVisualTarget,
} from "@/features/canvas/timeline/editor/preview-edit/targets";
import {
  type PreviewTextTarget,
  previewTransformHandles,
} from "@/features/canvas/timeline/editor/preview-edit/text-targets";
import {
  createTimelineClipTransform,
  createTimelineTextStyle,
  type TimelineClipTransform,
} from "@/features/canvas/timeline/model";
import {
  cachedTimelineTextLayout,
  timelineTextHorizontalInset,
  timelineTextVerticalInset,
} from "@/features/canvas/timeline/text/text-layout";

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

function textTarget(overrides: Partial<PreviewTextTarget> = {}): PreviewTextTarget {
  const style = overrides.style ?? { ...createTimelineTextStyle(1000), fontSize: 100, lineHeight: 1, textAlign: "left" };
  const text = overrides.text ?? "abc";
  const boxWidth = overrides.boxWidth;
  const boxHeight = overrides.boxHeight;
  const transform = overrides.transform ?? createTimelineClipTransform();
  const layout = cachedTimelineTextLayout({
    text,
    style,
    ...(boxWidth !== undefined ? { boxWidth } : {}),
    ...(boxHeight !== undefined ? { boxHeight } : {}),
    documentWidth: 1920,
    documentHeight: 1080,
  });
  return {
    trackId: "t-text",
    clipId: "tc-1",
    trackIndex: 1,
    clipIndex: 0,
    baseRect: layout.bitmap,
    transform,
    opacity: 1,
    blendMode: "normal",
    layout,
    quad: transformedQuad(layout.bitmap, transform),
    ...(boxWidth !== undefined ? { boxWidth } : {}),
    ...(boxHeight !== undefined ? { boxHeight } : {}),
    autoBoxWidth: layout.contentWidth + timelineTextHorizontalInset(style) * 2,
    autoBoxHeight: layout.contentHeight + timelineTextVerticalInset(style) * 2,
    text,
    style,
    ...overrides,
  };
}

function verticalTextStyle() {
  return {
    ...createTimelineTextStyle(1000),
    fontSize: 100,
    lineHeight: 1,
    textAlign: "left" as const,
    writingMode: "vertical" as const,
  };
}

function begin(overrides: {
  primary?: PreviewTransformTarget;
  targets?: readonly PreviewTransformTarget[];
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

describe("预览编辑手势：文本盒宽", () => {
  it("自动文本的左右手柄按中心对称调整盒宽，并以切换前块中心做一次性补偿", () => {
    const primary = textTarget();
    const session = begin({ primary, handle: "edge-right", point: { x: 178, y: 540 } });
    expect(session.mode).toBe("box-width");
    expect(session.boxStartWidth).toBe(165);

    expect(updatePreviewGesture(session, { x: 228, y: 540 }, false)).toBe(true);
    const update = session.updates[0]!;
    expect(update.boxWidth).toBe(265);
    const compensation = primary.baseRect.x + primary.baseRect.width / 2 - 960;
    expect(update.transform.positionX).toBeCloseTo(compensation, 9);
    expect(update.transform.scaleX).toBe(1);

    const leftSession = begin({ primary, handle: "edge-left", point: { x: 178, y: 540 } });
    updatePreviewGesture(leftSession, { x: 228, y: 540 }, false);
    expect(leftSession.updates[0]!.boxWidth).toBe(65);
  });

  it("盒宽限制在 [1, 100000]，显式起点不做位置补偿，拖回起点撤销瞬态", () => {
    const explicit = textTarget({ boxWidth: 600, transform: transformOf({ positionX: 30 }) });
    const session = begin({ primary: explicit, handle: "edge-right", point: { x: 0, y: 0 } });
    expect(session.mode).toBe("box-width");
    expect(session.boxStartWidth).toBe(600);

    updatePreviewGesture(session, { x: 25, y: 0 }, false);
    expect(session.updates[0]!.boxWidth).toBe(650);
    expect(session.updates[0]!.transform.positionX).toBe(30);

    updatePreviewGesture(session, { x: 0, y: 0 }, false);
    expect(session.updates).toEqual([]);

    updatePreviewGesture(session, { x: -1000, y: 0 }, false);
    expect(session.updates[0]!.boxWidth).toBe(1);
    updatePreviewGesture(session, { x: 2000, y: 0 }, false);
    // 显式盒宽不再受文档宽限制：600 + 2×2000 = 4600。
    expect(session.updates[0]!.boxWidth).toBe(4600);
    updatePreviewGesture(session, { x: 60000, y: 0 }, false);
    expect(session.updates[0]!.boxWidth).toBe(100_000);
  });

  it("旋转与缩放参与盒宽局部增量投影", () => {
    const primary = textTarget({ transform: transformOf({ rotate: 90, scaleX: 2 }) });
    const session = begin({ primary, handle: "edge-right", point: { x: 0, y: 0 } });
    updatePreviewGesture(session, { x: 0, y: 100 }, false);
    expect(session.updates[0]!.boxWidth).toBe(265);
  });

  it("角手柄与多选保持缩放语义", () => {
    const primary = textTarget();
    const corner = begin({ primary, handle: "corner-se", point: { x: 100, y: 100 } });
    expect(corner.mode).toBe("scale");

    const other = target({ trackId: "t-primary", clipId: "c2", clipIndex: 1 });
    const multi = begin({
      primary,
      targets: [primary, other],
      handle: "edge-right",
      point: { x: 100, y: 100 },
    });
    expect(multi.mode).toBe("scale");
    updatePreviewGesture(multi, { x: 200, y: 100 }, false);
    expect(multi.updates).toHaveLength(1);
    expect("boxWidth" in multi.updates[0]!).toBe(false);
    expect("boxHeight" in multi.updates[0]!).toBe(false);
  });
});

describe("预览编辑手势：文本盒高（竖排）", () => {
  it("上下手柄按中心对称调整盒高：上边向上、下边向下均增大", () => {
    const primary = textTarget({ style: verticalTextStyle() });
    const startHeight = primary.autoBoxHeight;
    const bottom = begin({ primary, handle: "edge-bottom", point: { x: 900, y: 500 } });
    expect(bottom.mode).toBe("box-height");
    expect(bottom.boxStartHeight).toBe(Math.round(startHeight));

    expect(updatePreviewGesture(bottom, { x: 900, y: 550 }, false)).toBe(true);
    expect(bottom.updates[0]!.boxHeight).toBe(Math.round(startHeight) + 100);
    expect(bottom.updates[0]!.transform.positionY).toBe(primary.transform.positionY);

    const top = begin({ primary, handle: "edge-top", point: { x: 900, y: 500 } });
    updatePreviewGesture(top, { x: 900, y: 450 }, false);
    expect(top.updates[0]!.boxHeight).toBe(Math.round(startHeight) + 100);
  });

  it("显式盒高小于内容有效高度时从显示盒高起拖，首次位移不跳变", () => {
    const primary = textTarget({ style: verticalTextStyle(), boxHeight: 1 });
    const session = begin({ primary, handle: "edge-bottom", point: { x: 900, y: 500 } });
    expect(primary.layout.contentHeight + timelineTextVerticalInset(primary.style) * 2)
      .toBeGreaterThan(1);
    expect(session.boxStartHeight).toBe(Math.round(primary.autoBoxHeight));

    updatePreviewGesture(session, { x: 900, y: 500.2 }, false);
    expect(session.updates).toEqual([]);
  });

  it("旋转与 scaleY 参与局部纵向增量换算；拖回起点撤销瞬态", () => {
    const primary = textTarget({
      style: verticalTextStyle(),
      transform: transformOf({ rotate: 90, scaleY: 2 }),
    });
    const session = begin({ primary, handle: "edge-bottom", point: { x: 0, y: 0 } });
    updatePreviewGesture(session, { x: 0, y: 100 }, false);
    // rotate=90 时屏幕 y 增量投影到本地 y 为 0，盒高不变。
    expect(session.updates).toEqual([]);

    updatePreviewGesture(session, { x: -100, y: 0 }, false);
    // rotate=90、scaleY=2：本地纵向增量 = 100/2 = 50。
    expect(session.updates[0]!.boxHeight).toBe(Math.round(primary.autoBoxHeight) + 100);

    updatePreviewGesture(session, { x: 0, y: 0 }, false);
    expect(session.updates).toEqual([]);
  });

  it("盒高限制在 [1, 100000]，且更新只写 boxHeight", () => {
    const primary = textTarget({ style: verticalTextStyle() });
    const session = begin({ primary, handle: "edge-bottom", point: { x: 0, y: 0 } });
    updatePreviewGesture(session, { x: 0, y: -1000 }, false);
    expect(session.updates[0]!.boxHeight).toBe(1);

    updatePreviewGesture(session, { x: 0, y: 60000 }, false);
    expect(session.updates[0]!.boxHeight).toBe(100_000);
    expect("boxWidth" in session.updates[0]!).toBe(false);
  });
});

describe("预览编辑手柄：文本片段", () => {
  it("横排文本只提供左右盒宽手柄，图片/视频保留左/右/底边缩放且无上边", () => {
    const text = textTarget();
    const textKinds = previewTransformHandles(
      text,
      text.transform,
      geometryOfRect(text.baseRect, text.transform),
      1,
    ).map((handle) => handle.kind);
    expect(textKinds).toEqual([
      "corner-nw",
      "corner-ne",
      "corner-se",
      "corner-sw",
      "edge-left",
      "edge-right",
      "rotate",
    ]);

    const visual = target();
    const visualKinds = previewTransformHandles(
      visual,
      visual.transform,
      geometryOfRect(visual.baseRect, visual.transform),
      1,
    ).map((handle) => handle.kind);
    expect(visualKinds).toEqual([
      "corner-nw",
      "corner-ne",
      "corner-se",
      "corner-sw",
      "edge-left",
      "edge-right",
      "edge-bottom",
      "rotate",
    ]);
  });

  it("竖排文本只提供上下盒高手柄，不含左右", () => {
    const text = textTarget({ style: verticalTextStyle() });
    const kinds = previewTransformHandles(
      text,
      text.transform,
      geometryOfRect(text.baseRect, text.transform),
      1,
    ).map((handle) => handle.kind);
    expect(kinds).toEqual([
      "corner-nw",
      "corner-ne",
      "corner-se",
      "corner-sw",
      "edge-top",
      "edge-bottom",
      "rotate",
    ]);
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

  it("boxWidth / boxHeight 仅在定义侧参与比较，null 与缺省视为相同", () => {
    expect(previewUpdatesEqual([{ ...update, boxWidth: 600 }], [{ ...update, boxWidth: 600 }])).toBe(true);
    expect(previewUpdatesEqual([{ ...update, boxWidth: 600 }], [{ ...update, boxWidth: 601 }])).toBe(false);
    expect(previewUpdatesEqual([{ ...update, boxWidth: null }], [update])).toBe(true);
    expect(previewUpdatesEqual([update], [{ ...update, boxWidth: 600 }])).toBe(true);
    expect(previewUpdatesEqual([{ ...update, boxHeight: 320 }], [{ ...update, boxHeight: 320 }])).toBe(true);
    expect(previewUpdatesEqual([{ ...update, boxHeight: 320 }], [{ ...update, boxHeight: 321 }])).toBe(false);
    expect(previewUpdatesEqual([{ ...update, boxHeight: null }], [update])).toBe(true);
  });

  it("文本目标的起始快照携带 boxWidth / boxHeight；视觉目标不带盒字段", () => {
    expect(startUpdatesOf([textTarget()])[0]!.boxWidth).toBeNull();
    expect(startUpdatesOf([textTarget()])[0]!.boxHeight).toBeNull();
    expect(startUpdatesOf([textTarget({ boxWidth: 600, boxHeight: 320 })])[0]!.boxWidth).toBe(600);
    expect(startUpdatesOf([textTarget({ boxWidth: 600, boxHeight: 320 })])[0]!.boxHeight).toBe(320);
    expect("boxWidth" in startUpdatesOf([target()])[0]!).toBe(false);
    expect("boxHeight" in startUpdatesOf([target()])[0]!).toBe(false);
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
