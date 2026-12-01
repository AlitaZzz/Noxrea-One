/**
 * 素材放置管线的共用收口（规则 10.15.4.2 / 10.23.5.3）。
 *
 * 素材箱「+」、画布候选与轨道拖放都走「放置 → 首个视觉片段画幅匹配 → 一次提交 → 选区」；
 * 放置必须作为提交内的原子操作执行：updater 以提交时的最新草稿为基准，
 * 连续/并发放置后者在前者结果上重放，不能用渲染前快照覆盖其它在途提交。
 */
import type { TimelineClipRef, TimelineNodeData, TimelineSource } from "@/features/canvas/timeline/model";
import {
  addClip,
  addTimelineSourceClip,
  addTimelineTrack,
  autoMatchFirstVisualClipPreset,
  moveClipToTrack,
  placeSourceClip,
  type TimelineEditResult,
  type TimelineVisualSize,
} from "@/features/canvas/timeline/operations";
import { timelineVideoDisplaySize } from "@/features/canvas/timeline/source-probe";

/** 轨道拖放的落点：目标轨道与时间（秒）；无目标轨道时表示新建同类轨道。 */
export interface SourceDropPlacement {
  seconds: number;
  trackId: string | null;
}

export type SourceSelection = TimelineClipRef;

/** 放置请求：轨道拖放显式给出落点，其余入口按播放头与首选轨道放置。 */
export type SourcePlacementRequest =
  | ({ kind: "drop" } & SourceDropPlacement)
  | { kind: "playhead"; playhead: number; preferredTrackId: string | null };

/**
 * 原子提交入口：updater 在提交时读取最新草稿，返回结果与下一份文档。
 * 与 `TimelineDraftController.commitWithResult` 结构一致。
 */
export type TimelineDraftCommit = <T>(
  updater: (current: TimelineNodeData) => { data: TimelineNodeData; result: T },
) => T;

/** 把入口参数归一为放置请求：显式落点优先，否则按播放头与首选轨道放置。 */
export function sourcePlacementRequest(
  drop: SourceDropPlacement | undefined,
  playhead: number,
  preferredTrackId: string | null,
): SourcePlacementRequest {
  return drop
    ? { kind: "drop", ...drop }
    : { kind: "playhead", playhead, preferredTrackId };
}

interface PlacedSourceData extends SourceSelection {
  data: TimelineNodeData;
}

/** 素材箱条目参与画幅匹配的显示尺寸；音频与未知尺寸返回 null。 */
function sourceVisualSize(source: TimelineSource): TimelineVisualSize | null {
  switch (source.kind) {
    case "image":
      return { width: source.width, height: source.height };
    case "video":
      return timelineVideoDisplaySize(source.src);
    default:
      return null;
  }
}

/** 拖放落点放置：新建轨请求先原子建轨，再在同一提交内放置，与「+」路径返回同一形状。 */
function placeSourceAtDrop(
  data: TimelineNodeData,
  sourceId: string,
  placement: SourceDropPlacement,
): TimelineEditResult<PlacedSourceData> {
  let next = data;
  let trackId = placement.trackId;
  if (trackId === null) {
    const source = next.sources.find((candidate) => candidate.id === sourceId);
    if (!source) return { ok: false, reason: "source-missing" };
    const created = addTimelineTrack(next, source.kind === "audio" ? "audio" : "video");
    if (!created.ok) return created;
    next = created.data;
    trackId = next.tracks.findLast((track) => track.kind === (source.kind === "audio" ? "audio" : "video"))?.id ?? null;
    if (!trackId) return { ok: false, reason: "track-missing" };
  }
  const placed = addClip(next, sourceId, trackId, placement.seconds);
  return placed.ok ? { ...placed, trackId } : placed;
}

/** 已有片段拖入新建轨热区：同一提交内建轨并迁移片段，返回新轨道 ID 与选区。 */
export function commitClipToNewTrack(
  commit: TimelineDraftCommit,
  sourceTrackId: string,
  clipId: string,
  kind: "video" | "audio",
  seconds: number,
): TimelineEditResult<{ selection: SourceSelection }> {
  return commit<TimelineEditResult<{ selection: SourceSelection }>>((current) => {
    const created = addTimelineTrack(current, kind);
    if (!created.ok) return { data: current, result: created };
    const targetId = created.data.tracks.findLast((track) => track.kind === kind)?.id;
    if (!targetId) return { data: current, result: { ok: false, reason: "track-missing" } };
    const placement = kind === "video"
      ? { kind: "video" as const, targetIndex: 0, start: seconds }
      : { kind: "audio" as const, start: seconds };
    const moved = moveClipToTrack(created.data, sourceTrackId, clipId, targetId, placement);
    if (!moved.ok) return { data: current, result: moved };
    return {
      data: moved.data,
      result: { ok: true, selection: { trackId: targetId, clipId } },
    };
  });
}

/** 画幅匹配与选区派生：`placed` 必须是在 `before` 上放置成功的结果。 */
function finalizeSourcePlacement(
  before: TimelineNodeData,
  placed: PlacedSourceData,
  sourceId: string,
): { data: TimelineNodeData; selection: SourceSelection } {
  const source = placed.data.sources.find((candidate) => candidate.id === sourceId);
  const data = autoMatchFirstVisualClipPreset(
    before,
    placed.data,
    [source ? sourceVisualSize(source) : null],
  );
  return { data, selection: { trackId: placed.trackId, clipId: placed.clipId } };
}

/**
 * 素材箱「+」与轨道拖放的统一放置事务：失败返回既有错误码且零提交，
 * 成功时画幅匹配与放置合并为一次提交；结果在提交内计算，顺序由草稿保证。
 */
export function commitSourcePlacement(
  commit: TimelineDraftCommit,
  sourceId: string,
  request: SourcePlacementRequest,
): TimelineEditResult<{ selection: SourceSelection }> {
  return commit<TimelineEditResult<{ selection: SourceSelection }>>((current) => {
    const placed = request.kind === "drop"
      ? placeSourceAtDrop(current, sourceId, request)
      : placeSourceClip(current, sourceId, request.playhead, request.preferredTrackId);
    if (!placed.ok) return { data: current, result: placed };
    const finalized = finalizeSourcePlacement(current, placed, sourceId);
    return {
      data: finalized.data,
      result: { ok: true, selection: finalized.selection },
    };
  });
}

/** 画布候选与上传路径：在提交内加入素材箱并放置，返回与「+」一致的选区。 */
export function commitNewSourcePlacement(
  commit: TimelineDraftCommit,
  source: TimelineSource,
  playhead: number,
  preferredTrackId: string | null,
): TimelineEditResult<{ selection: SourceSelection }> {
  return commit<TimelineEditResult<{ selection: SourceSelection }>>((current) => {
    const placed = addTimelineSourceClip(current, source, playhead, preferredTrackId);
    if (!placed.ok) return { data: current, result: placed };
    const finalized = finalizeSourcePlacement(current, placed, placed.sourceId);
    return {
      data: finalized.data,
      result: { ok: true, selection: finalized.selection },
    };
  });
}
