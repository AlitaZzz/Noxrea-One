/**
 * 预览中的文本片段目标：命中、选择轮廓与就地编辑共用同一份文档坐标排版结果。
 *
 * 文本与视频层按轨道下标交错绘制；调用方把两类目标按 `trackIndex` 比较取最上层。
 */
import {
  clipContainsTime,
  isTrackHidden,
  type TimelineClipRef,
  timelineLayout,
  type TimelineNodeData,
  type TimelineTextClipLayout,
  type TimelineTextRangeStyle,
  type TimelineTextStyle,
} from "@/features/canvas/timeline/model";
import {
  cachedTimelineTextLayout,
  timelineTextHorizontalInset,
} from "@/features/canvas/timeline/text/text-layout";

import { type PreviewQuad,transformedQuad } from "./geometry";
import type { PreviewTransformTarget } from "./targets";

export interface PreviewTextTarget extends PreviewTransformTarget {
  readonly layout: ReturnType<typeof cachedTimelineTextLayout>;
  /** 位图矩形经变换后的文档坐标四边形 */
  readonly quad: PreviewQuad;
  /** 当前显式盒宽；undefined = 自动。 */
  readonly boxWidth?: number;
  /** 自动 → 显式时使用的初始盒宽：最长行 + 两侧背景/描边安全量。 */
  readonly autoBoxWidth: number;
  /** 盒宽拖动时按新宽度同步重排/栅格化所需的原始输入。 */
  readonly text: string;
  readonly style: TimelineTextStyle;
  readonly ranges?: readonly TimelineTextRangeStyle[];
}

/** 文本目标与视频目标共用变换手势；类型守卫用于命中后区分双击编辑目标。 */
export function isPreviewTextTarget(
  target: PreviewTransformTarget,
): target is PreviewTextTarget {
  return "layout" in target;
}

function targetOf(data: TimelineNodeData, layout: TimelineTextClipLayout): PreviewTextTarget {
  const { clip } = layout;
  const textLayout = cachedTimelineTextLayout({
    text: clip.text,
    style: clip.style,
    ...(clip.ranges ? { ranges: clip.ranges } : {}),
    ...(clip.boxWidth !== undefined ? { boxWidth: clip.boxWidth } : {}),
    documentWidth: data.width,
    documentHeight: data.height,
  });
  return {
    trackId: layout.track.id,
    clipId: clip.id,
    trackIndex: layout.trackIndex,
    clipIndex: layout.clipIndex,
    baseRect: textLayout.bitmap,
    transform: clip.transform,
    opacity: clip.opacity,
    blendMode: clip.blendMode,
    layout: textLayout,
    quad: transformedQuad(textLayout.bitmap, clip.transform),
    ...(clip.boxWidth !== undefined ? { boxWidth: clip.boxWidth } : {}),
    autoBoxWidth:
      textLayout.contentWidth + timelineTextHorizontalInset(clip.style) * 2,
    text: clip.text,
    style: clip.style,
    ...(clip.ranges ? { ranges: clip.ranges } : {}),
  };
}

/** 当前时刻可见文本轨上正在显示的片段，按绘制顺序（底 → 顶）。 */
export function displayedTextTargets(
  data: TimelineNodeData,
  time: number,
): PreviewTextTarget[] {
  const layout = timelineLayout(data);
  const targets: PreviewTextTarget[] = [];
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind !== "text" || isTrackHidden(trackLayout.track)) continue;
    for (const clipLayout of trackLayout.clips) {
      if (!clipContainsTime(clipLayout, time)) continue;
      targets.push(targetOf(data, clipLayout));
    }
  }
  return targets;
}

/** 选区中位于可见文本轨上的片段，按文档轨道顺序；不要求覆盖播放头。 */
export function selectedTextTargets(
  data: TimelineNodeData,
  selection: readonly TimelineClipRef[],
): PreviewTextTarget[] {
  if (selection.length === 0) return [];
  const wanted = new Set(selection.map((ref) => `${ref.trackId}\u0000${ref.clipId}`));
  const layout = timelineLayout(data);
  const targets: PreviewTextTarget[] = [];
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind !== "text" || isTrackHidden(trackLayout.track)) continue;
    for (const clipLayout of trackLayout.clips) {
      if (!wanted.has(`${trackLayout.track.id}\u0000${clipLayout.clip.id}`)) continue;
      targets.push(targetOf(data, clipLayout));
    }
  }
  return targets;
}

export function findTextTarget(
  data: TimelineNodeData,
  ref: TimelineClipRef,
): PreviewTextTarget | null {
  const layout = timelineLayout(data);
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind !== "text" || isTrackHidden(trackLayout.track)) continue;
    if (trackLayout.track.id !== ref.trackId) continue;
    const clipLayout = trackLayout.clips.find((candidate) => candidate.clip.id === ref.clipId);
    if (clipLayout) return targetOf(data, clipLayout);
  }
  return null;
}
