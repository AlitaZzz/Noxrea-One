/**
 * 预览直接编辑手势状态机：pending（阈值内）→ move / scale / rotate。
 *
 * 坐标口径：全部使用文档像素。指针从画布 CSS 坐标换算为文档坐标时使用
 * `spaceScale`；吸附与手柄命中阈值按屏幕像素 / spaceScale 换算。
 * 手势只产出瞬态更新，提交与取消由编辑器负责。
 */
import type { TimelineBlendMode } from "@/features/canvas/timeline/blend-mode";
import {
  clampTimelineClipTransform,
  type TimelineClipTransform,
} from "@/features/canvas/timeline/model";

import {
  angleOf,
  baseRectOf,
  cornerScaleFactor,
  edgeScaleFactor,
  moveTransform,
  type PreviewPoint,
  type PreviewRect,
  rotateTransform,
  snapScaleFactor,
  type TransformHandleKind,
  visualGeometryOf,
} from "./geometry";
import type { PreviewVisualTarget } from "./targets";

export type PreviewGestureMode = "pending" | "move" | "scale" | "rotate";

export interface PreviewGuide {
  readonly axis: "x" | "y";
  readonly position: number;
}

export interface PreviewEditUpdate {
  readonly trackId: string;
  readonly clipId: string;
  readonly transform: TimelineClipTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
}

export interface PreviewGestureSession {
  readonly pointerId: number;
  readonly spaceScale: number;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly primary: PreviewVisualTarget;
  readonly targets: readonly PreviewVisualTarget[];
  readonly startPoint: PreviewPoint;
  readonly startTransform: TimelineClipTransform;
  readonly startOpacity: number;
  readonly baseRect: PreviewRect;
  readonly center: PreviewPoint;
  readonly startAngle: number;
  readonly handle: TransformHandleKind | null;
  mode: PreviewGestureMode;
  moved: boolean;
  updates: readonly PreviewEditUpdate[];
  guides: readonly PreviewGuide[];
}

export interface PreviewGestureInput {
  pointerId: number;
  point: PreviewPoint;
  spaceScale: number;
  documentWidth: number;
  documentHeight: number;
  handle: TransformHandleKind | null;
  primary: PreviewVisualTarget;
  targets: readonly PreviewVisualTarget[];
}

/** 起拖阈值：任一轴位移超过 0.5 文档像素才进入拖移（spec §4.1）。 */
export const PREVIEW_DRAG_THRESHOLD_DOCUMENT_PX = 0.5;

export function beginPreviewGesture(input: PreviewGestureInput): PreviewGestureSession {
  const baseRect = baseRectOf(
    input.documentWidth,
    input.documentHeight,
    input.primary.displayWidth,
    input.primary.displayHeight,
  );
  const geometry = visualGeometryOf(
    input.documentWidth,
    input.documentHeight,
    input.primary.displayWidth,
    input.primary.displayHeight,
    input.primary.transform,
  );
  return {
    pointerId: input.pointerId,
    spaceScale: input.spaceScale,
    documentWidth: input.documentWidth,
    documentHeight: input.documentHeight,
    primary: input.primary,
    targets: input.targets,
    startPoint: input.point,
    startTransform: input.primary.transform,
    startOpacity: input.primary.opacity,
    baseRect,
    center: geometry.center,
    startAngle: angleOf(input.point, geometry.center),
    handle: input.handle,
    mode: input.handle === null
      ? "pending"
      : input.handle === "rotate" ? "rotate" : "scale",
    moved: false,
    updates: [],
    guides: [],
  };
}

function transformWithFactor(
  handle: TransformHandleKind,
  start: TimelineClipTransform,
  factor: number,
): TimelineClipTransform {
  const next = { ...start };
  if (handle.startsWith("corner")) {
    next.scaleX = start.scaleX * factor;
    next.scaleY = start.scaleY * factor;
  } else if (handle === "edge-left" || handle === "edge-right") {
    next.scaleX = start.scaleX * factor;
  } else if (handle === "edge-bottom") {
    next.scaleY = start.scaleY * factor;
  }
  return clampTimelineClipTransform(next);
}

/**
 * 指针更新：返回 true 表示瞬态值发生变化。
 * pending 未超过阈值时保持原状态，指针抬起按单击处理。
 */
export function updatePreviewGesture(
  session: PreviewGestureSession,
  point: PreviewPoint,
  snap: boolean,
): boolean {
  const dx = point.x - session.startPoint.x;
  const dy = point.y - session.startPoint.y;
  if (session.mode === "pending") {
    if (
      Math.abs(dx) <= PREVIEW_DRAG_THRESHOLD_DOCUMENT_PX
      && Math.abs(dy) <= PREVIEW_DRAG_THRESHOLD_DOCUMENT_PX
    ) {
      return false;
    }
    session.mode = "move";
  }
  session.moved = true;

  if (session.mode === "move") {
    const startGeometry = visualGeometryOf(
      session.documentWidth,
      session.documentHeight,
      session.primary.displayWidth,
      session.primary.displayHeight,
      session.startTransform,
    );
    const movedBox = {
      ...startGeometry.boundingBox,
      x: startGeometry.boundingBox.x + dx,
      y: startGeometry.boundingBox.y + dy,
    };
    const result = moveTransform(
      session.startTransform,
      dx,
      dy,
      session.documentWidth,
      session.documentHeight,
      session.spaceScale,
      snap,
      movedBox,
    );
    const appliedX = result.transform.positionX - session.startTransform.positionX;
    const appliedY = result.transform.positionY - session.startTransform.positionY;
    session.updates = session.targets.map((target) => ({
      trackId: target.trackId,
      clipId: target.clipId,
      opacity: target.opacity,
      blendMode: target.blendMode,
      transform: clampTimelineClipTransform({
        ...target.transform,
        positionX: target.transform.positionX + appliedX,
        positionY: target.transform.positionY + appliedY,
      }),
    }));
    session.guides = [
      ...(result.guideX !== null ? [{ axis: "x" as const, position: result.guideX }] : []),
      ...(result.guideY !== null ? [{ axis: "y" as const, position: result.guideY }] : []),
    ];
    return true;
  }

  if (session.mode === "rotate") {
    session.updates = [{
      trackId: session.primary.trackId,
      clipId: session.primary.clipId,
      opacity: session.startOpacity,
      blendMode: session.primary.blendMode,
      transform: rotateTransform(
        session.startTransform,
        session.startAngle,
        point,
        session.center,
        snap,
      ),
    }];
    session.guides = [];
    return true;
  }

  // scale
  const handle = session.handle;
  if (!handle || handle === "rotate") return false;
  const rawFactor = handle.startsWith("corner")
    ? cornerScaleFactor(point, session.center, session.startPoint)
    : edgeScaleFactor(
      handle as "edge-left" | "edge-right" | "edge-bottom",
      point,
      session.center,
      session.startTransform,
      session.baseRect,
    );
  const snapped = snap
    ? snapScaleFactor(
      handle,
      (factor) => visualGeometryOf(
        session.documentWidth,
        session.documentHeight,
        session.primary.displayWidth,
        session.primary.displayHeight,
        transformWithFactor(handle, session.startTransform, factor),
      ),
      rawFactor,
      session.documentWidth,
      session.documentHeight,
      session.spaceScale,
    )
    : { factor: rawFactor, guideX: null, guideY: null };
  session.updates = [{
    trackId: session.primary.trackId,
    clipId: session.primary.clipId,
    opacity: session.startOpacity,
    blendMode: session.primary.blendMode,
    transform: transformWithFactor(handle, session.startTransform, snapped.factor),
  }];
  session.guides = [
    ...(snapped.guideX !== null ? [{ axis: "x" as const, position: snapped.guideX }] : []),
    ...(snapped.guideY !== null ? [{ axis: "y" as const, position: snapped.guideY }] : []),
  ];
  return true;
}

export function previewUpdatesEqual(
  left: readonly PreviewEditUpdate[],
  right: readonly PreviewEditUpdate[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.trackId !== b.trackId || a.clipId !== b.clipId) return false;
    if (a.opacity !== b.opacity || a.blendMode !== b.blendMode) return false;
    const ta = a.transform;
    const tb = b.transform;
    if (
      ta.positionX !== tb.positionX
      || ta.positionY !== tb.positionY
      || ta.scaleX !== tb.scaleX
      || ta.scaleY !== tb.scaleY
      || ta.rotate !== tb.rotate
    ) {
      return false;
    }
  }
  return true;
}

export function startUpdatesOf(
  targets: readonly PreviewVisualTarget[],
): PreviewEditUpdate[] {
  return targets.map((target) => ({
    trackId: target.trackId,
    clipId: target.clipId,
    transform: { ...target.transform },
    opacity: target.opacity,
    blendMode: target.blendMode,
  }));
}
