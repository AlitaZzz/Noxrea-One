/**
 * 预览可编辑目标：当前时刻正在显示 / 可见视频轨上的可视片段。
 * 目标只携带预览命中、几何与提交所需的字段，不复制整份文稿。
 */
import {
  resolveTimelineClipOpacity,
  resolveTimelineClipTransform,
} from "@/features/canvas/timeline/animation";
import type { TimelineBlendMode } from "@/features/canvas/timeline/blend-mode";
import {
  clipContainsTime,
  isTrackHidden,
  type TimelineClipRef,
  type TimelineClipTransform,
  timelineLayout,
  type TimelineNodeData,
  timelineTicks,
  type TimelineVisualClipLayout,
} from "@/features/canvas/timeline/model";

import { baseRectOf, type PreviewRect } from "./geometry";

/**
 * 预览手势与覆盖层的通用目标：视频/图片来自 contain 基础矩形，
 * 文本来自文档坐标的排版位图矩形；变换均围绕基础矩形中心。
 */
export interface PreviewTransformTarget {
  readonly trackId: string;
  readonly clipId: string;
  readonly trackIndex: number;
  readonly clipIndex: number;
  /** 未变换的文档坐标基础矩形 */
  readonly baseRect: PreviewRect;
  readonly transform: TimelineClipTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
}

export interface PreviewVisualTarget extends PreviewTransformTarget {
  readonly displayWidth: number;
  readonly displayHeight: number;
}

function targetOf(
  data: TimelineNodeData,
  layout: TimelineVisualClipLayout,
  time: number,
): PreviewVisualTarget {
  const displayWidth = layout.source.width;
  const displayHeight = layout.source.height;
  const localTick = timelineTicks(time) - layout.startTick;
  return {
    trackId: layout.track.id,
    clipId: layout.clip.id,
    trackIndex: layout.trackIndex,
    clipIndex: layout.clipIndex,
    baseRect: baseRectOf(data.width, data.height, displayWidth, displayHeight),
    displayWidth,
    displayHeight,
    transform: resolveTimelineClipTransform(layout.clip, localTick),
    opacity: resolveTimelineClipOpacity(layout.clip, localTick),
    blendMode: layout.clip.blendMode,
  };
}

/** 当前时刻可见视频轨上正在显示的片段，按绘制顺序（底 → 顶）。 */
export function displayedVisualTargets(
  data: TimelineNodeData,
  time: number,
): PreviewVisualTarget[] {
  const layout = timelineLayout(data);
  const targets: PreviewVisualTarget[] = [];
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind !== "video" || isTrackHidden(trackLayout.track)) continue;
    for (const clipLayout of trackLayout.clips) {
      if (!clipContainsTime(clipLayout, time)) continue;
      targets.push(targetOf(data, clipLayout, time));
    }
  }
  return targets;
}

/**
 * 选区中位于可见视频轨上的可视片段，按文档轨道顺序。
 * 用于选择轮廓；不要求片段覆盖当前播放头。
 */
export function selectedVisualTargets(
  data: TimelineNodeData,
  selection: readonly TimelineClipRef[],
  time: number,
): PreviewVisualTarget[] {
  if (selection.length === 0) return [];
  const wanted = new Set(selection.map((ref) => `${ref.trackId}\u0000${ref.clipId}`));
  const layout = timelineLayout(data);
  const targets: PreviewVisualTarget[] = [];
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind !== "video" || isTrackHidden(trackLayout.track)) continue;
    for (const clipLayout of trackLayout.clips) {
      if (!wanted.has(`${clipLayout.track.id}\u0000${clipLayout.clip.id}`)) continue;
      targets.push(targetOf(data, clipLayout, time));
    }
  }
  return targets;
}

export function findVisualTarget(
  data: TimelineNodeData,
  ref: TimelineClipRef,
  time: number,
): PreviewVisualTarget | null {
  const layout = timelineLayout(data);
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind !== "video" || isTrackHidden(trackLayout.track)) continue;
    if (trackLayout.track.id !== ref.trackId) continue;
    const clipLayout = trackLayout.clips.find((candidate) => candidate.clip.id === ref.clipId);
    if (clipLayout) return targetOf(data, clipLayout, time);
  }
  return null;
}
