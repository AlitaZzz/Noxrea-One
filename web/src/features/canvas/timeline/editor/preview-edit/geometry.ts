/**
 * 预览直接编辑的几何纯函数：基础矩形、变换四边形、命中、包围盒、手柄与吸附。
 *
 * 坐标口径（`specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 2、3、4 节）：
 * - 文档坐标即合成画布逻辑像素；源先按显示尺寸 contain 到画布得到基础矩形；
 * - 元素以基础矩形中心 + position 为中心，绕自身中心缩放/旋转；
 * - 屏幕坐标是画布 CSS 矩形内的像素，`spaceScale = css 宽 / 文档宽`。
 */
import {
  TIMELINE_TRANSFORM_SCALE_MAX,
  TIMELINE_TRANSFORM_SCALE_MIN,
  type TimelineClipTransform,
} from "@/features/canvas/timeline/model";
import { containRect, type PreviewFrameRect } from "@/features/canvas/timeline/preview/frame";

export interface PreviewPoint {
  x: number;
  y: number;
}

export interface PreviewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 四边形固定顺序：左上、右上、右下、左下。 */
export type PreviewQuad = readonly [PreviewPoint, PreviewPoint, PreviewPoint, PreviewPoint];

export interface VisualGeometry {
  /** 未变换的 contain 基础矩形 */
  baseRect: PreviewRect;
  center: PreviewPoint;
  /** 变换后的四边形 */
  quad: PreviewQuad;
  boundingBox: PreviewRect;
}

export type TransformHandleKind =
  | "corner-nw"
  | "corner-ne"
  | "corner-se"
  | "corner-sw"
  | "edge-left"
  | "edge-right"
  | "edge-top"
  | "edge-bottom"
  | "rotate";

export interface TransformHandle {
  kind: TransformHandleKind;
  point: PreviewPoint;
}

export const PREVIEW_DRAG_THRESHOLD_PX = 0.5;
export const PREVIEW_HANDLE_HIT_RADIUS_PX = 12;
export const PREVIEW_ROTATION_HANDLE_OFFSET_PX = 24;
export const PREVIEW_SNAP_THRESHOLD_PX = 8;
export const PREVIEW_ROTATION_SNAP_TOLERANCE_DEG = 5;

const DEG = Math.PI / 180;

function rotatePoint(point: PreviewPoint, radians: number): PreviewPoint {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

/** 源显示尺寸在合成画布内 contain 后的基础矩形。 */
export function baseRectOf(
  canvasWidth: number,
  canvasHeight: number,
  sourceWidth: number,
  sourceHeight: number,
): PreviewRect {
  return containRect(canvasWidth, canvasHeight, sourceWidth, sourceHeight);
}

/** 以基础矩形中心为不动点应用片段变换，返回变换后的四边形。 */
export function transformedQuad(
  baseRect: PreviewRect,
  transform: TimelineClipTransform,
): PreviewQuad {
  const center = {
    x: baseRect.x + baseRect.width / 2 + transform.positionX,
    y: baseRect.y + baseRect.height / 2 + transform.positionY,
  };
  const halfWidth = (baseRect.width * transform.scaleX) / 2;
  const halfHeight = (baseRect.height * transform.scaleY) / 2;
  const radians = transform.rotate * DEG;
  const corners: PreviewPoint[] = [
    { x: -halfWidth, y: -halfHeight },
    { x: halfWidth, y: -halfHeight },
    { x: halfWidth, y: halfHeight },
    { x: -halfWidth, y: halfHeight },
  ].map((corner) => {
    const rotated = rotatePoint(corner, radians);
    return { x: center.x + rotated.x, y: center.y + rotated.y };
  });
  return [corners[0], corners[1], corners[2], corners[3]];
}

export function quadBoundingBox(quad: PreviewQuad): PreviewRect {
  const xs = quad.map((point) => point.x);
  const ys = quad.map((point) => point.y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** 以文档坐标基础矩形计算变换几何；视频用 contain 矩形，文本用排版位图矩形。 */
export function geometryOfRect(
  baseRect: PreviewRect,
  transform: TimelineClipTransform,
): VisualGeometry {
  const quad = transformedQuad(baseRect, transform);
  return {
    baseRect,
    center: {
      x: baseRect.x + baseRect.width / 2 + transform.positionX,
      y: baseRect.y + baseRect.height / 2 + transform.positionY,
    },
    quad,
    boundingBox: quadBoundingBox(quad),
  };
}

export function visualGeometryOf(
  canvasWidth: number,
  canvasHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  transform: TimelineClipTransform,
): VisualGeometry {
  return geometryOfRect(baseRectOf(canvasWidth, canvasHeight, sourceWidth, sourceHeight), transform);
}

/** 点是否在四边形内（含旋转）；不读取像素 alpha。 */
export function pointInQuad(point: PreviewPoint, quad: PreviewQuad): boolean {
  let positive = false;
  let negative = false;
  for (let index = 0; index < quad.length; index += 1) {
    const a = quad[index]!;
    const b = quad[(index + 1) % quad.length]!;
    const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
    if (cross > 1e-9) positive = true;
    else if (cross < -1e-9) negative = true;
    if (positive && negative) return false;
  }
  return true;
}

/** 按画布 CSS 矩形与文档宽度换算的缩放。 */
export function previewSpaceScale(frameWidth: number, documentWidth: number): number {
  if (!(frameWidth > 0) || !(documentWidth > 0)) return 1;
  return frameWidth / documentWidth;
}

export function screenPointToDocument(
  point: PreviewPoint,
  frame: PreviewFrameRect,
  documentWidth: number,
): PreviewPoint {
  const scale = previewSpaceScale(frame.width, documentWidth);
  return { x: (point.x - frame.x) / scale, y: (point.y - frame.y) / scale };
}

export function documentPointToScreen(
  point: PreviewPoint,
  frame: PreviewFrameRect,
  documentWidth: number,
): PreviewPoint {
  const scale = previewSpaceScale(frame.width, documentWidth);
  return { x: frame.x + point.x * scale, y: frame.y + point.y * scale };
}

/**
 * 手柄位置（文档坐标）：四角 + 左/右/上/底边中点；旋转手柄沿元素本地「上」方向
 * 外移固定屏幕像素，因此需要传入 spaceScale。
 */
export function transformHandles(
  geometry: VisualGeometry,
  transform: TimelineClipTransform,
  spaceScale: number,
): TransformHandle[] {
  const { center, baseRect } = geometry;
  const halfWidth = (baseRect.width * transform.scaleX) / 2;
  const halfHeight = (baseRect.height * transform.scaleY) / 2;
  const radians = transform.rotate * DEG;
  const toDocument = (local: PreviewPoint): PreviewPoint => {
    const rotated = rotatePoint(local, radians);
    return { x: center.x + rotated.x, y: center.y + rotated.y };
  };
  const rotationOffset = PREVIEW_ROTATION_HANDLE_OFFSET_PX / Math.max(spaceScale, 1e-9);
  return [
    { kind: "corner-nw", point: toDocument({ x: -halfWidth, y: -halfHeight }) },
    { kind: "corner-ne", point: toDocument({ x: halfWidth, y: -halfHeight }) },
    { kind: "corner-se", point: toDocument({ x: halfWidth, y: halfHeight }) },
    { kind: "corner-sw", point: toDocument({ x: -halfWidth, y: halfHeight }) },
    { kind: "edge-left", point: toDocument({ x: -halfWidth, y: 0 }) },
    { kind: "edge-right", point: toDocument({ x: halfWidth, y: 0 }) },
    { kind: "edge-top", point: toDocument({ x: 0, y: -halfHeight }) },
    { kind: "edge-bottom", point: toDocument({ x: 0, y: halfHeight }) },
    { kind: "rotate", point: toDocument({ x: 0, y: -halfHeight - rotationOffset }) },
  ];
}

/** 手柄命中（屏幕距离）；指针在文档坐标，阈值按屏幕像素换算。 */
export function hitTestHandle(
  point: PreviewPoint,
  handles: readonly TransformHandle[],
  spaceScale: number,
): TransformHandle | null {
  const radius = PREVIEW_HANDLE_HIT_RADIUS_PX / Math.max(spaceScale, 1e-9);
  let best: TransformHandle | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const handle of handles) {
    const dx = handle.point.x - point.x;
    const dy = handle.point.y - point.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= radius && distance < bestDistance) {
      best = handle;
      bestDistance = distance;
    }
  }
  return best;
}

/** 画布中心线与四条边线，作为位置/缩放吸附目标。 */
export function canvasSnapLines(width: number, height: number): { x: number[]; y: number[] } {
  return {
    x: [0, width / 2, width],
    y: [0, height / 2, height],
  };
}

export interface SnapResult {
  dx: number;
  dy: number;
  guideX: number | null;
  guideY: number | null;
}

/**
 * 拖移吸附：以元素包围盒的左/中/右、上/中/下分别匹配画布线，取最近的一组。
 * 阈值按屏幕像素换算到文档像素；返回需要附加的位移与生效参考线。
 */
export function snapMove(
  boundingBox: PreviewRect,
  width: number,
  height: number,
  spaceScale: number,
  thresholdPx = PREVIEW_SNAP_THRESHOLD_PX,
): SnapResult {
  const threshold = thresholdPx / Math.max(spaceScale, 1e-9);
  const lines = canvasSnapLines(width, height);
  const xCandidates = [
    boundingBox.x,
    boundingBox.x + boundingBox.width / 2,
    boundingBox.x + boundingBox.width,
  ];
  const yCandidates = [
    boundingBox.y,
    boundingBox.y + boundingBox.height / 2,
    boundingBox.y + boundingBox.height,
  ];
  let dx = 0;
  let guideX: number | null = null;
  let bestX = threshold;
  for (const line of lines.x) {
    for (const candidate of xCandidates) {
      const delta = line - candidate;
      if (Math.abs(delta) <= bestX) {
        bestX = Math.abs(delta);
        dx = delta;
        guideX = line;
      }
    }
  }
  let dy = 0;
  let guideY: number | null = null;
  let bestY = threshold;
  for (const line of lines.y) {
    for (const candidate of yCandidates) {
      const delta = line - candidate;
      if (Math.abs(delta) <= bestY) {
        bestY = Math.abs(delta);
        dy = delta;
        guideY = line;
      }
    }
  }
  return { dx, dy, guideX, guideY };
}

/** 拖移：文档位移换算并四舍五入到 0.01 文档像素。 */
export function moveTransform(
  start: TimelineClipTransform,
  deltaX: number,
  deltaY: number,
  width: number,
  height: number,
  spaceScale: number,
  snap: boolean,
  elementBoundingBox: PreviewRect,
): { transform: TimelineClipTransform; guideX: number | null; guideY: number | null } {
  const round = (value: number): number => Math.round(value * 100) / 100;
  let dx = deltaX;
  let dy = deltaY;
  let guideX: number | null = null;
  let guideY: number | null = null;
  if (snap) {
    const result = snapMove(elementBoundingBox, width, height, spaceScale);
    dx += result.dx;
    dy += result.dy;
    guideX = result.guideX;
    guideY = result.guideY;
  }
  return {
    transform: {
      ...start,
      positionX: Math.min(100_000, Math.max(-100_000, round(start.positionX + dx))),
      positionY: Math.min(100_000, Math.max(-100_000, round(start.positionY + dy))),
    },
    guideX,
    guideY,
  };
}

/** 指针相对元素中心的本地轴投影。 */
export function localOffset(
  point: PreviewPoint,
  center: PreviewPoint,
  rotate: number,
): PreviewPoint {
  const radians = rotate * DEG;
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

/** 指针到中心距离比，用于角手柄等比缩放。 */
export function cornerScaleFactor(
  point: PreviewPoint,
  center: PreviewPoint,
  startPoint: PreviewPoint,
): number {
  const startDistance = Math.hypot(startPoint.x - center.x, startPoint.y - center.y);
  if (startDistance <= 1e-9) return 1;
  return Math.hypot(point.x - center.x, point.y - center.y) / startDistance;
}

/**
 * 边手柄单轴缩放：指针在本地轴上的带符号投影 / 起始半宽或半高。
 * 左/右手柄按各自方向取号（左手柄在中心左侧为正），越过中心得到负因子，
 * 由调用方钳到最小缩放；不得取绝对值，否则跨过中心后缩放会镜像回弹。
 */
export function edgeScaleFactor(
  kind: "edge-left" | "edge-right" | "edge-bottom",
  point: PreviewPoint,
  center: PreviewPoint,
  startTransform: TimelineClipTransform,
  baseRect: PreviewRect,
): number {
  const local = localOffset(point, center, startTransform.rotate);
  const halfWidth = (baseRect.width * startTransform.scaleX) / 2;
  const halfHeight = (baseRect.height * startTransform.scaleY) / 2;
  if (kind === "edge-bottom") return halfHeight > 1e-9 ? local.y / halfHeight : 1;
  const direction = kind === "edge-left" ? -1 : 1;
  return halfWidth > 1e-9 ? (direction * local.x) / halfWidth : 1;
}

/** 缩放钳制；中心与另一轴不变。 */
export function scaleTransform(
  start: TimelineClipTransform,
  factorX: number,
  factorY: number,
): TimelineClipTransform {
  const clampScale = (value: number): number =>
    Math.min(TIMELINE_TRANSFORM_SCALE_MAX, Math.max(TIMELINE_TRANSFORM_SCALE_MIN, value));
  return {
    ...start,
    scaleX: clampScale(start.scaleX * factorX),
    scaleY: clampScale(start.scaleY * factorY),
  };
}

/** 角度（度），y 向下时顺时针为正。 */
export function angleOf(point: PreviewPoint, center: PreviewPoint): number {
  return (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI;
}

/** 最短角差，结果落在 (-180, 180]。 */
export function shortestAngleDelta(delta: number): number {
  let next = delta % 360;
  if (next > 180) next -= 360;
  if (next <= -180) next += 360;
  return next;
}

/** 旋转提交：按 90° 吸附（容差 5°，Shift 关闭），再归一化到 (-180, 180]。 */
export function rotateTransform(
  start: TimelineClipTransform,
  startPointerAngle: number,
  point: PreviewPoint,
  center: PreviewPoint,
  snap: boolean,
): TimelineClipTransform {
  const delta = shortestAngleDelta(angleOf(point, center) - startPointerAngle);
  let rotate = start.rotate + delta;
  if (snap) {
    const nearest = Math.round(rotate / 90) * 90;
    if (Math.abs(rotate - nearest) <= PREVIEW_ROTATION_SNAP_TOLERANCE_DEG) rotate = nearest;
  }
  let normalized = rotate % 360;
  if (normalized > 180) normalized -= 360;
  if (normalized <= -180) normalized += 360;
  return { ...start, rotate: normalized };
}

/**
 * 缩放吸附：把元素包围盒的对应边缘吸到画布线上。
 * 返回调整后的缩放因子；中心线不作为缩放吸附目标。
 */
export function snapScaleFactor(
  kind: TransformHandleKind,
  geometryAtFactor: (factor: number) => VisualGeometry,
  factor: number,
  width: number,
  height: number,
  spaceScale: number,
  thresholdPx = PREVIEW_SNAP_THRESHOLD_PX,
): { factor: number; guideX: number | null; guideY: number | null } {
  if (kind === "rotate") return { factor, guideX: null, guideY: null };
  const threshold = thresholdPx / Math.max(spaceScale, 1e-9);
  const lines = canvasSnapLines(width, height);
  const box = geometryAtFactor(factor).boundingBox;
  const xEdges = kind.startsWith("corner")
    ? [box.x, box.x + box.width]
    : kind === "edge-left"
      ? [box.x]
      : kind === "edge-right"
        ? [box.x + box.width]
        : [];
  const yEdges = kind.startsWith("corner")
    ? [box.y, box.y + box.height]
    : kind === "edge-bottom"
      ? [box.y + box.height]
      : [];
  let guideX: number | null = null;
  let deltaFactorX = 0;
  let bestX = threshold;
  for (const line of [lines.x[0]!, lines.x[2]!]) {
    for (const edge of xEdges) {
      const delta = line - edge;
      if (Math.abs(delta) <= bestX) {
        bestX = Math.abs(delta);
        guideX = line;
        const center = geometryAtFactor(factor).center.x;
        // 有符号投影：左边缩放时边缘在中心左侧，同一画布线需要反向缩放。
        deltaFactorX = edge !== center ? delta / (edge - center) : 0;
      }
    }
  }
  let guideY: number | null = null;
  let deltaFactorY = 0;
  let bestY = threshold;
  for (const line of [lines.y[0]!, lines.y[2]!]) {
    for (const edge of yEdges) {
      const delta = line - edge;
      if (Math.abs(delta) <= bestY) {
        bestY = Math.abs(delta);
        guideY = line;
        const center = geometryAtFactor(factor).center.y;
        deltaFactorY = edge !== center ? delta / (edge - center) : 0;
      }
    }
  }
  let nextFactor = factor;
  if (kind.startsWith("corner")) {
    nextFactor += deltaFactorX !== 0 ? deltaFactorX : deltaFactorY;
  } else if (kind === "edge-left" || kind === "edge-right") {
    nextFactor += deltaFactorX;
  } else if (kind === "edge-bottom") {
    nextFactor += deltaFactorY;
  }
  return { factor: Math.max(0.01, Math.min(1000, nextFactor)), guideX, guideY };
}
