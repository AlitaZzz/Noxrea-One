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
  TIMELINE_TEXT_BOX_HEIGHT_MAX,
  TIMELINE_TEXT_BOX_WIDTH_MAX,
  type TimelineClipTransform,
} from "@/features/canvas/timeline/model";

import {
  angleOf,
  cornerScaleFactor,
  edgeScaleFactor,
  geometryOfRect,
  moveTransform,
  type PreviewPoint,
  type PreviewRect,
  rotateTransform,
  snapScaleFactor,
  type TransformHandleKind,
} from "./geometry";
import type { PreviewTransformTarget } from "./targets";
import { isPreviewTextTarget, previewBoxHandleAxis } from "./text-targets";

export type PreviewGestureMode =
  | "pending"
  | "move"
  | "scale"
  | "rotate"
  | "box-width"
  | "box-height";
const DEG = Math.PI / 180;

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
  /** 文本盒宽：number 写显式值，null 恢复自动，undefined 不修改。 */
  readonly boxWidth?: number | null;
  /** 文本盒高：number 写显式值，null 恢复自动，undefined 不修改。 */
  readonly boxHeight?: number | null;
}

export interface PreviewGestureSession {
  readonly pointerId: number;
  readonly spaceScale: number;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly primary: PreviewTransformTarget;
  readonly targets: readonly PreviewTransformTarget[];
  readonly startPoint: PreviewPoint;
  readonly startTransform: TimelineClipTransform;
  readonly startOpacity: number;
  readonly baseRect: PreviewRect;
  readonly center: PreviewPoint;
  readonly startAngle: number;
  readonly handle: TransformHandleKind | null;
  /** 盒宽手势：起拖时的显式盒宽、自动↔显式的锚点补偿与最近一次宽度。 */
  readonly boxStartWidth: number;
  readonly boxCompensationX: number;
  boxWidth: number;
  /** 盒高手势：起拖高度（显式但小于内容时取显示盒高）与最近一次高度。 */
  readonly boxStartHeight: number;
  boxHeight: number;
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
  primary: PreviewTransformTarget;
  targets: readonly PreviewTransformTarget[];
}

/** 起拖阈值：任一轴位移超过 0.5 文档像素才进入拖移（spec §4.1）。 */
export const PREVIEW_DRAG_THRESHOLD_DOCUMENT_PX = 0.5;

export function beginPreviewGesture(input: PreviewGestureInput): PreviewGestureSession {
  const baseRect = input.primary.baseRect;
  const geometry = geometryOfRect(baseRect, input.primary.transform);
  const textBox = input.targets.length === 1 && isPreviewTextTarget(input.primary)
    ? input.primary
    : null;
  const boxAxis = textBox !== null && input.handle !== null
    ? previewBoxHandleAxis(textBox, input.handle)
    : null;
  const boxStartWidth = boxAxis === "width" && textBox
    ? Math.min(
      TIMELINE_TEXT_BOX_WIDTH_MAX,
      Math.max(1, Math.round(textBox.boxWidth ?? textBox.autoBoxWidth)),
    )
    : 0;
  // 显式盒高小于内容有效高度时，布局显示盒已增高到 autoBoxHeight；
  // 从显示盒边起拖，避免首次位移把手柄拉回内容高度。
  const boxStartHeight = boxAxis === "height" && textBox
    ? Math.min(
      TIMELINE_TEXT_BOX_HEIGHT_MAX,
      Math.max(
        1,
        Math.round(Math.max(textBox.boxHeight ?? 0, textBox.autoBoxHeight)),
      ),
    )
    : 0;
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
    boxStartWidth,
    // 自动 → 显式：以切换前的文本块中心为盒中心；显式状态中心已在文档中心。
    boxCompensationX: boxAxis === "width" && textBox && textBox.boxWidth === undefined
      ? baseRect.x + baseRect.width / 2 - input.documentWidth / 2
      : 0,
    boxWidth: boxStartWidth,
    boxStartHeight,
    boxHeight: boxStartHeight,
    mode: boxAxis === "width"
      ? "box-width"
      : boxAxis === "height"
        ? "box-height"
        : input.handle === null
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
    const startGeometry = geometryOfRect(session.primary.baseRect, session.startTransform);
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

  if (session.mode === "box-width") {
    const radians = session.startTransform.rotate * DEG;
    const dx = point.x - session.startPoint.x;
    const dy = point.y - session.startPoint.y;
    const localDelta = (dx * Math.cos(radians) + dy * Math.sin(radians))
      / Math.max(session.startTransform.scaleX, 1e-9);
    const direction = session.handle === "edge-right" ? 1 : -1;
    const width = Math.min(
      TIMELINE_TEXT_BOX_WIDTH_MAX,
      Math.max(1, Math.round(session.boxStartWidth + direction * 2 * localDelta)),
    );
    if (width === session.boxWidth) return false;
    session.boxWidth = width;
    if (width === session.boxStartWidth) {
      // 拖回起始宽度：撤销瞬态盒宽，松手不产生历史。
      session.updates = [];
      session.guides = [];
      return true;
    }
    session.updates = [{
      trackId: session.primary.trackId,
      clipId: session.primary.clipId,
      opacity: session.startOpacity,
      blendMode: session.primary.blendMode,
      transform: clampTimelineClipTransform({
        ...session.startTransform,
        positionX: session.startTransform.positionX + session.boxCompensationX,
      }),
      boxWidth: width,
    }];
    session.guides = [];
    return true;
  }

  if (session.mode === "box-height") {
    const radians = session.startTransform.rotate * DEG;
    const dx = point.x - session.startPoint.x;
    const dy = point.y - session.startPoint.y;
    // 竖排盒高沿文本块本地 y 轴；上边向外拖动同样增大。
    const localDeltaY = (-dx * Math.sin(radians) + dy * Math.cos(radians))
      / Math.max(session.startTransform.scaleY, 1e-9);
    const direction = session.handle === "edge-bottom" ? 1 : -1;
    const height = Math.min(
      TIMELINE_TEXT_BOX_HEIGHT_MAX,
      Math.max(1, Math.round(session.boxStartHeight + direction * 2 * localDeltaY)),
    );
    if (height === session.boxHeight) return false;
    session.boxHeight = height;
    if (height === session.boxStartHeight) {
      // 拖回起始高度：撤销瞬态盒高，松手不产生历史。
      session.updates = [];
      session.guides = [];
      return true;
    }
    session.updates = [{
      trackId: session.primary.trackId,
      clipId: session.primary.clipId,
      opacity: session.startOpacity,
      blendMode: session.primary.blendMode,
      transform: { ...session.startTransform },
      boxHeight: height,
    }];
    session.guides = [];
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
      (factor) => geometryOfRect(
        session.primary.baseRect,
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
    if (a.boxWidth !== undefined && (a.boxWidth ?? null) !== (b.boxWidth ?? null)) {
      return false;
    }
    if (a.boxHeight !== undefined && (a.boxHeight ?? null) !== (b.boxHeight ?? null)) {
      return false;
    }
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
  targets: readonly PreviewTransformTarget[],
): PreviewEditUpdate[] {
  return targets.map((target) => ({
    trackId: target.trackId,
    clipId: target.clipId,
    transform: { ...target.transform },
    opacity: target.opacity,
    blendMode: target.blendMode,
    ...(isPreviewTextTarget(target)
      ? { boxWidth: target.boxWidth ?? null, boxHeight: target.boxHeight ?? null }
      : {}),
  }));
}
