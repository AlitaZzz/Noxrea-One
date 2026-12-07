/**
 * 预览可编辑目标：当前时刻正在显示 / 可见视频轨上的可视片段。
 * 目标只携带预览命中、几何与提交所需的字段，不复制整份文稿。
 */
import {
  clipContainsTime,
  isTrackHidden,
  type TimelineClipRef,
  timelineLayout,
  type TimelineNodeData,
  type TimelineVisualClipLayout,
} from "@/features/canvas/timeline/model";

export interface PreviewVisualTarget {
  readonly trackId: string;
  readonly clipId: string;
  readonly trackIndex: number;
  readonly clipIndex: number;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly transform: TimelineVisualClipLayout["clip"]["transform"];
  readonly opacity: number;
  readonly blendMode: TimelineVisualClipLayout["clip"]["blendMode"];
}

function targetOf(layout: TimelineVisualClipLayout): PreviewVisualTarget {
  return {
    trackId: layout.track.id,
    clipId: layout.clip.id,
    trackIndex: layout.trackIndex,
    clipIndex: layout.clipIndex,
    displayWidth: layout.source.width,
    displayHeight: layout.source.height,
    transform: layout.clip.transform,
    opacity: layout.clip.opacity,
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
      targets.push(targetOf(clipLayout));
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
): PreviewVisualTarget[] {
  if (selection.length === 0) return [];
  const wanted = new Set(selection.map((ref) => `${ref.trackId}\u0000${ref.clipId}`));
  const layout = timelineLayout(data);
  const targets: PreviewVisualTarget[] = [];
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind !== "video" || isTrackHidden(trackLayout.track)) continue;
    for (const clipLayout of trackLayout.clips) {
      if (!wanted.has(`${clipLayout.track.id}\u0000${clipLayout.clip.id}`)) continue;
      targets.push(targetOf(clipLayout));
    }
  }
  return targets;
}

export function findVisualTarget(
  data: TimelineNodeData,
  ref: TimelineClipRef,
): PreviewVisualTarget | null {
  const layout = timelineLayout(data);
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind !== "video" || isTrackHidden(trackLayout.track)) continue;
    if (trackLayout.track.id !== ref.trackId) continue;
    const clipLayout = trackLayout.clips.find((candidate) => candidate.clip.id === ref.clipId);
    if (clipLayout) return targetOf(clipLayout);
  }
  return null;
}
