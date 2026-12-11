/**
 * 预览变换目标的统一视图：视频/图片与文本按轨道下标交错排序。
 *
 * 绘制顺序与命中顺序都必须使用同一份合并结果，避免出现「看得见却点不到」
 * 或文本/视频各造一套手势。目标只携带命中与几何所需字段。
 */
import {
  type TimelineClipRef,
  type TimelineNodeData,
} from "@/features/canvas/timeline/model";

import { geometryOfRect, pointInQuad, type PreviewPoint } from "./geometry";
import type { PreviewTransformTarget } from "./targets";
import { displayedVisualTargets, selectedVisualTargets } from "./targets";
import { displayedTextTargets, selectedTextTargets } from "./text-targets";

function byTrackIndex(left: PreviewTransformTarget, right: PreviewTransformTarget): number {
  return left.trackIndex - right.trackIndex;
}

/** 当前时刻正在显示的视频与文本目标，按绘制顺序（底 → 顶）。 */
export function displayedTransformTargets(
  data: TimelineNodeData,
  time: number,
): PreviewTransformTarget[] {
  return [...displayedVisualTargets(data, time), ...displayedTextTargets(data, time)]
    .sort(byTrackIndex);
}

/** 选区中位于可见可视轨上的目标，按文档轨道顺序；不要求覆盖当前播放头。 */
export function selectedTransformTargets(
  data: TimelineNodeData,
  selection: readonly TimelineClipRef[],
  time: number,
): PreviewTransformTarget[] {
  return [
    ...selectedVisualTargets(data, selection, time),
    ...selectedTextTargets(data, selection, time),
  ].sort(byTrackIndex);
}

/** 点命中的最上层目标；目标数组必须按绘制顺序排列。 */
export function topmostTransformTargetAt(
  targets: readonly PreviewTransformTarget[],
  point: PreviewPoint,
): PreviewTransformTarget | null {
  for (let index = targets.length - 1; index >= 0; index -= 1) {
    const target = targets[index]!;
    if (pointInQuad(point, geometryOfRect(target.baseRect, target.transform).quad)) {
      return target;
    }
  }
  return null;
}
