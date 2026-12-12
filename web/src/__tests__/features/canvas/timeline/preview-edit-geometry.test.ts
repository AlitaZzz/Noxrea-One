import { describe, expect, it } from "vitest";

import {
  angleOf,
  baseRectOf,
  canvasSnapLines,
  cornerScaleFactor,
  documentPointToScreen,
  edgeScaleFactor,
  hitTestHandle,
  moveTransform,
  pointInQuad,
  previewSpaceScale,
  rotateTransform,
  scaleTransform,
  screenPointToDocument,
  shortestAngleDelta,
  snapMove,
  transformedQuad,
  transformHandles,
  visualGeometryOf,
} from "@/features/canvas/timeline/editor/preview-edit/geometry";
import {
  createTimelineClipTransform,
  type TimelineClipTransform,
} from "@/features/canvas/timeline/model";

function transformOf(overrides: Partial<TimelineClipTransform>): TimelineClipTransform {
  return { ...createTimelineClipTransform(), ...overrides };
}

describe("预览编辑几何：基础矩形与变换四边形", () => {
  it("源显示尺寸按 contain 放入画布", () => {
    expect(baseRectOf(1920, 1080, 1080, 1920)).toEqual({
      x: 656.25,
      y: 0,
      width: 607.5,
      height: 1080,
    });
    expect(baseRectOf(1080, 1920, 1920, 1080)).toEqual({
      x: 0,
      y: 656.25,
      width: 1080,
      height: 607.5,
    });
  });

  it("以基础中心为不动点应用位置、缩放与旋转", () => {
    const quad = transformedQuad(
      { x: 100, y: 50, width: 800, height: 400 },
      transformOf({
        positionX: 30,
        positionY: -20,
        scaleX: 1.5,
        scaleY: 0.5,
        rotate: 90,
      }),
    );

    expect(quad[0]!.x).toBeCloseTo(630, 6);
    expect(quad[0]!.y).toBeCloseTo(-370, 6);
    expect(quad[1]!.x).toBeCloseTo(630, 6);
    expect(quad[1]!.y).toBeCloseTo(830, 6);
    expect(quad[2]!.x).toBeCloseTo(430, 6);
    expect(quad[2]!.y).toBeCloseTo(830, 6);
    expect(quad[3]!.x).toBeCloseTo(430, 6);
    expect(quad[3]!.y).toBeCloseTo(-370, 6);

    const geometry = visualGeometryOf(
      1920,
      1080,
      800,
      400,
      transformOf({ positionX: 30, positionY: -20, scaleX: 1.5, scaleY: 0.5, rotate: 90 }),
    );
    // 800×400 在 1920×1080 画布内按宽度 contain：基础矩形 1920×960，中心 (960,540)
    expect(geometry.center).toEqual({ x: 990, y: 520 });
    expect(geometry.boundingBox.x).toBeCloseTo(750, 6);
    expect(geometry.boundingBox.width).toBeCloseTo(480, 6);
    expect(geometry.boundingBox.height).toBeCloseTo(2880, 6);
  });

  it("命中判断包含旋转后的四边形内部", () => {
    const quad = transformedQuad(
      { x: 100, y: 50, width: 800, height: 400 },
      transformOf({ positionX: 30, positionY: -20, scaleX: 1.5, scaleY: 0.5, rotate: 90 }),
    );
    expect(pointInQuad({ x: 530, y: 230 }, quad)).toBe(true);
    expect(pointInQuad({ x: 530, y: -300 }, quad)).toBe(true);
    expect(pointInQuad({ x: 0, y: 0 }, quad)).toBe(false);
    expect(pointInQuad({ x: 700, y: 230 }, quad)).toBe(false);
  });
});

describe("预览编辑几何：屏幕/文档坐标与手柄", () => {
  it("spaceScale 由画布 CSS 宽度与文档宽度换算", () => {
    expect(previewSpaceScale(960, 1920)).toBe(0.5);
    expect(previewSpaceScale(0, 1920)).toBe(1);
    expect(previewSpaceScale(960, 0)).toBe(1);
    const frame = { x: 10, y: 20, width: 960, height: 540 };
    expect(screenPointToDocument({ x: 490, y: 290 }, frame, 1920)).toEqual({
      x: 960,
      y: 540,
    });
    expect(documentPointToScreen({ x: 960, y: 540 }, frame, 1920)).toEqual({
      x: 490,
      y: 290,
    });
  });

  it("四角、左/右/上/底边手柄与旋转手柄位置（旋转偏移按屏幕像素换算）", () => {
    const geometry = visualGeometryOf(1000, 1000, 1000, 1000, createTimelineClipTransform());
    const handles = transformHandles(geometry, createTimelineClipTransform(), 0.5);
    const byKind = Object.fromEntries(handles.map((handle) => [handle.kind, handle.point]));

    expect(byKind["corner-nw"]).toEqual({ x: 0, y: 0 });
    expect(byKind["corner-ne"]).toEqual({ x: 1000, y: 0 });
    expect(byKind["corner-se"]).toEqual({ x: 1000, y: 1000 });
    expect(byKind["corner-sw"]).toEqual({ x: 0, y: 1000 });
    expect(byKind["edge-left"]).toEqual({ x: 0, y: 500 });
    expect(byKind["edge-right"]).toEqual({ x: 1000, y: 500 });
    expect(byKind["edge-top"]).toEqual({ x: 500, y: 0 });
    expect(byKind["edge-bottom"]).toEqual({ x: 500, y: 1000 });
    // 24 屏幕像素在 spaceScale=0.5 时是 48 文档像素
    expect(byKind.rotate).toEqual({ x: 500, y: -48 });
  });

  it("手柄命中按屏幕半径换算，取最近的手柄", () => {
    const geometry = visualGeometryOf(1000, 1000, 1000, 1000, createTimelineClipTransform());
    const handles = transformHandles(geometry, createTimelineClipTransform(), 0.5);

    expect(hitTestHandle({ x: 500, y: -60 }, handles, 0.5)?.kind).toBe("rotate");
    expect(hitTestHandle({ x: 500, y: -80 }, handles, 0.5)).toBeNull();
    expect(hitTestHandle({ x: 5, y: 5 }, handles, 1)?.kind).toBe("corner-nw");
    expect(hitTestHandle({ x: 20, y: 20 }, handles, 1)).toBeNull();
  });
});

describe("预览编辑几何：吸附与位移", () => {
  it("拖移吸附以包围盒边缘/中心匹配画布边线", () => {
    const lines = canvasSnapLines(1000, 500);
    expect(lines).toEqual({ x: [0, 500, 1000], y: [0, 250, 500] });

    const snapped = snapMove(
      { x: 445, y: 100, width: 100, height: 100 },
      1000,
      500,
      1,
    );
    expect(snapped.dx).toBe(5);
    expect(snapped.guideX).toBe(500);
    expect(snapped.dy).toBe(0);
    expect(snapped.guideY).toBeNull();

    const outside = snapMove({ x: 430, y: 100, width: 100, height: 100 }, 1000, 500, 1);
    expect(outside.dx).toBe(0);
    expect(outside.guideX).toBeNull();
  });

  it("位移按文档像素累加并四舍五入到 0.01，超出范围钳制", () => {
    const moved = moveTransform(
      transformOf({ positionX: 10, positionY: 20 }),
      2.345,
      -5.678,
      1000,
      1000,
      1,
      false,
      { x: 0, y: 0, width: 100, height: 100 },
    );
    expect(moved.transform.positionX).toBe(12.35);
    expect(moved.transform.positionY).toBe(14.32);
    expect(moved.guideX).toBeNull();

    const clamped = moveTransform(
      transformOf({ positionX: 100_000 }),
      50,
      0,
      1000,
      1000,
      1,
      false,
      { x: 0, y: 0, width: 100, height: 100 },
    );
    expect(clamped.transform.positionX).toBe(100_000);
  });
});

describe("预览编辑几何：缩放与旋转", () => {
  it("角手柄按指针到中心距离等比缩放，边手柄只缩放单轴", () => {
    expect(cornerScaleFactor(
      { x: 200, y: 0 },
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    )).toBeCloseTo(2, 9);

    const baseRect = { x: 0, y: 0, width: 400, height: 200 };
    const center = { x: 200, y: 100 };
    const start = createTimelineClipTransform();
    expect(edgeScaleFactor("edge-right", { x: 400, y: 100 }, center, start, baseRect))
      .toBeCloseTo(1, 9);
    expect(edgeScaleFactor("edge-right", { x: 600, y: 100 }, center, start, baseRect))
      .toBeCloseTo(2, 9);
    expect(edgeScaleFactor("edge-bottom", { x: 200, y: 300 }, center, start, baseRect))
      .toBeCloseTo(2, 9);

    // 指针越过中心到对侧：方向投影为负因子，由调用方钳制到最小缩放；
    // 不得用绝对值镜像回弹导致缩放变大。
    expect(edgeScaleFactor("edge-left", { x: 300, y: 100 }, center, start, baseRect))
      .toBeCloseTo(-0.5, 9);
    expect(edgeScaleFactor("edge-right", { x: 100, y: 100 }, center, start, baseRect))
      .toBeCloseTo(-0.5, 9);

    expect(scaleTransform(start, 0.001, 2000)).toEqual({
      ...start,
      scaleX: 0.01,
      scaleY: 5,
    });
  });

  it("角度差走最短路径，旋转按 90° 吸附并可归一化", () => {
    expect(shortestAngleDelta(200)).toBe(-160);
    expect(shortestAngleDelta(-200)).toBe(160);
    expect(shortestAngleDelta(180)).toBe(180);
    expect(shortestAngleDelta(-180)).toBe(180);

    const center = { x: 0, y: 0 };
    expect(angleOf({ x: 100, y: 0 }, center)).toBe(0);
    expect(angleOf({ x: 0, y: 100 }, center)).toBe(90);

    const startAngle = angleOf({ x: 0, y: -100 }, center);
    const rotated = rotateTransform(
      createTimelineClipTransform(),
      startAngle,
      { x: 100, y: 0 },
      center,
      false,
    );
    expect(rotated.rotate).toBe(90);

    // 86.5° 距 90° 不足 5°，吸附；Shift 关闭时保留
    const nearSnapPoint = {
      x: Math.cos((-3.5 * Math.PI) / 180) * 100,
      y: Math.sin((-3.5 * Math.PI) / 180) * 100,
    };
    expect(rotateTransform(
      createTimelineClipTransform(),
      startAngle,
      nearSnapPoint,
      center,
      true,
    ).rotate).toBe(90);
    expect(rotateTransform(
      createTimelineClipTransform(),
      startAngle,
      nearSnapPoint,
      center,
      false,
    ).rotate).toBeCloseTo(86.5, 9);

    // 170 + 90 = 260 归一化为 -100
    expect(rotateTransform(
      transformOf({ rotate: 170 }),
      startAngle,
      { x: 100, y: 0 },
      center,
      false,
    ).rotate).toBe(-100);
  });
});
