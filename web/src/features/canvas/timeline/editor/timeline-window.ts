/**
 * 时间线可视窗口计算：标尺 tick 与常驻片段按当前滚动位置裁剪，避免长项目
 * 生成整段时间刻度和全量片段 DOM（Spec: timeline-media-engine-architecture 6.1/6.2）。
 */
import { TIMELINE_FPS } from "@/features/canvas/timeline/model";

import { TIMELINE_GUTTER_PX, TIMELINE_MIN_VISIBLE_SPAN_SECONDS } from "./geometry";

export interface TimelineRenderWindow {
  /** 内容层像素坐标，已含左右 gutter */
  readonly startPx: number;
  readonly endPx: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

/**
 * 以泳道实际可视宽度为准计算渲染窗口；未知宽度（如 jsdom）返回覆盖整段跨度的
 * 窗口，不改变现有渲染结果。拖动中的片段额外保留由调用方决定。
 */
export function timelineRenderWindowOf(input: {
  scrollLeft: number;
  laneWidth: number;
  pxPerSecond: number;
  spanSeconds: number;
  overscanPx?: number;
}): TimelineRenderWindow {
  const { scrollLeft, laneWidth, pxPerSecond, spanSeconds } = input;
  const safeSpan = Math.max(TIMELINE_MIN_VISIBLE_SPAN_SECONDS, Number.isFinite(spanSeconds) ? spanSeconds : 0);
  const safeScale = Number.isFinite(pxPerSecond) && pxPerSecond > 0 ? pxPerSecond : 0;
  if (!(laneWidth > 0) || !(safeScale > 0)) {
    return {
      startPx: 0,
      endPx: TIMELINE_GUTTER_PX * 2 + safeSpan * safeScale,
      startSeconds: 0,
      endSeconds: safeSpan,
    };
  }
  const overscan = Math.max(0, Number.isFinite(input.overscanPx) ? input.overscanPx as number : laneWidth / 2);
  const contentWidth = TIMELINE_GUTTER_PX * 2 + safeSpan * safeScale;
  const startPx = Math.max(0, Math.min(scrollLeft, contentWidth) - overscan);
  const endPx = Math.min(contentWidth, Math.max(0, scrollLeft) + laneWidth + overscan);
  return {
    startPx,
    endPx,
    startSeconds: Math.max(0, (startPx - TIMELINE_GUTTER_PX) / safeScale),
    endSeconds: Math.max(0, (endPx - TIMELINE_GUTTER_PX) / safeScale),
  };
}

/** 标尺只生成窗口内的 tick；索引仍按源时间栅格，窗口变化不重建整段刻度。 */
export function visibleRulerTicks(
  spanSeconds: number,
  stepSeconds: number,
  window: TimelineRenderWindow,
): number[] {
  if (!(stepSeconds > 0) || !(spanSeconds > 0)) return [0];
  const first = Math.max(0, Math.ceil((window.startSeconds - 1e-9) / stepSeconds));
  const last = Math.min(
    Math.floor((spanSeconds + 1e-9) / stepSeconds),
    Math.floor((window.endSeconds + 1e-9) / stepSeconds),
  );
  const ticks: number[] = [];
  for (let index = first; index <= last; index += 1) ticks.push(index * stepSeconds);
  return ticks.length > 0 ? ticks : [0];
}

/** 常驻片段只需挂载与渲染窗口相交的块；拖动中的片段由调用方强制保留。 */
export function clipInRenderWindow(input: {
  startTick: number;
  endTick: number;
  pxPerSecond: number;
  window: TimelineRenderWindow;
}): boolean {
  const { startTick, endTick, pxPerSecond, window } = input;
  if (!(pxPerSecond > 0) || !(endTick > startTick)) return true;
  const safeWindow = window.endPx > window.startPx
    ? window
    : { startPx: 0, endPx: Number.POSITIVE_INFINITY };
  const left = TIMELINE_GUTTER_PX + (startTick / TIMELINE_FPS) * pxPerSecond;
  const right = TIMELINE_GUTTER_PX + (endTick / TIMELINE_FPS) * pxPerSecond;
  return right >= safeWindow.startPx && left <= safeWindow.endPx;
}
