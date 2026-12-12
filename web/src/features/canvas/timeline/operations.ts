/**
 * 时间线离散编辑操作（纯函数）。
 *
 * 所有操作返回新的 `TimelineNodeData`（sources/tracks/clips 均为新引用），
 * 不改动入参。时间边界统一按整数 tick 比较；无法满足规则时返回错误，
 * 由编辑器提示，不做静默修正（model-revision v4：主轨首尾相接，覆盖轨与音频轨按绝对起点）。
 */
import {
  cloneTimelineAnimations,
  exceedsTimelineKeyframeLimit,
  hasTimelineAnimationAt,
  moveTimelineKeyframesAtTime,
  removeTimelineKeyframeAt,
  removeTimelineKeyframesAtTime,
  scaleTimelineAnimations,
  setTimelineKeyframeAt,
  shiftTimelineAnimationsLeft,
  splitTimelineAnimations,
  trimTimelineAnimationsRight,
} from "./animation";
import {
  DEFAULT_TIMELINE_BLEND_MODE,
  type TimelineBlendMode,
} from "./blend-mode";
import {
  clampClipVolumeDb,
  clampTimelineClipTransform,
  clipDurationTicks,
  clipMaintainPitch,
  clipRate,
  clipSourceSpanTicks,
  createTimelineClipTransform,
  createTimelineId,
  createTimelineTextStyle,
  createTimelineTrack,
  frameRateToNumber,
  hasVisualClip,
  isAudibleSource,
  isAudibleVideoSource,
  isSubmittableTimelineText,
  isTextClip,
  isTimelineClipRate,
  isTimelineFrameRate,
  nearestTimelinePreset,
  normalizedRetime,
  normalizeTimelineRotation,
  normalizeTimelineText,
  normalizeTimelineTextRanges,
  quantizeFrame,
  sourceMap,
  sourceUsableDuration,
  TIMELINE_DEFAULT_CLIP_VOLUME_DB,
  TIMELINE_DEFAULT_IMAGE_DURATION,
  TIMELINE_DEFAULT_TEXT_DURATION,
  TIMELINE_MAX_CLIPS,
  TIMELINE_TEXT_BOX_HEIGHT_MAX,
  TIMELINE_TEXT_BOX_HEIGHT_MIN,
  TIMELINE_TEXT_BOX_WIDTH_MAX,
  TIMELINE_TEXT_BOX_WIDTH_MIN,
  TIMELINE_TICKS_PER_SECOND,
  TIMELINE_TRANSFORM_POSITION_MAX,
  TIMELINE_TRANSFORM_SCALE_MAX,
  TIMELINE_TRANSFORM_SCALE_MIN,
  type TimelineAnimatableChannel,
  type TimelineAnyClip,
  type TimelineAudioClip,
  type TimelineAudioTrack,
  type TimelineClip,
  type TimelineClipAnimations,
  type TimelineClipRef,
  type TimelineClipTransform,
  timelineDisplayTrackOrder,
  type TimelineFrameRate,
  timelineFrameRateEquals,
  timelineLabelFrom,
  type TimelineNodeData,
  type TimelineRetime,
  timelineSeconds,
  type TimelineSource,
  type TimelineTextClip,
  type TimelineTextRangeStyle,
  type TimelineTextStyle,
  type TimelineTextTrack,
  timelineTicks,
  timelineTicksPerFrame,
  type TimelineTrack,
  type TimelineTrackKind,
  timelineTrackNameFrom,
  type TimelineVideoTrack,
  type TimelineVisualClip,
  totalClipCount,
  trackClipLayouts,
} from "./model";
import { type ProbedSource, probedSourceVisualSize } from "./source-probe";

export type TimelineEditError =
  | "source-missing"
  | "track-missing"
  | "track-kind"
  | "clip-limit"
  | "keyframe-limit"
  | "invalid-time"
  | "invalid-fps"
  | "invalid-rate"
  | "too-short"
  | "overlap"
  | "source-audio-missing"
  | "source-audio-detached"
  | "source-audio-enabled"
  | "source-audio-conflict"
  | "text-empty"
  | "text-too-long"
  | "invalid-ranges"
  | "invalid-box-width"
  | "invalid-box-height";

export type TimelineEditResult<T = { data: TimelineNodeData }> =
  | ({ ok: true } & T)
  | { ok: false; reason: TimelineEditError };

/** 主轨插入槽位：第一个布局起点 >= 落点的片段，全部更晚则追加。 */
export function primaryTrackTargetIndex(
  track: TimelineVideoTrack,
  seconds: number,
  sources: ReadonlyMap<string, TimelineSource>,
): number {
  const tick = timelineTicks(seconds);
  if (!Number.isFinite(tick)) return track.clips.length;
  const index = trackClipLayouts(track, sources).findIndex((layout) => layout.startTick >= tick);
  return index < 0 ? track.clips.length : index;
}

/**
 * 跨轨落点：主轨只携带插入下标；覆盖轨携带绝对起点（提交用），
 * 标线所用的插入下标可选；音频携带 tick 精确绝对起点。
 * 主轨和覆盖轨不得用插入下标反推绝对起点。
 */
export type TimelineCrossTrackPlacement =
  | { kind: "video"; targetIndex?: number; start?: number }
  | { kind: "audio"; start: number }
  | { kind: "text"; start: number };

/**
 * 单片段跨轨目标：既有轨或定位插入的新轨（可视轨或音频轨）。
 * 新轨目标由操作层在同一提交内建轨、迁移并在源轨清空时一并删除源轨。
 */
export type TimelineClipMoveTarget =
  | { kind: "existing"; trackId: string; placement: TimelineCrossTrackPlacement }
  | {
      kind: "new";
      trackType: TimelineTrackKind;
      insertIndex: number;
      placement: TimelineCrossTrackPlacement;
    };

/**
 * 移动组落点：锚点已有目标轨时给出轨 id；新建轨时给出轨道区与帧对齐落点。
 * `targetTrackId` 与 `newTrackKind` 互斥且必须恰有一个。
 * `start` 是绝对落点；`primaryTargetIndex` 是落点时间换算出的主轨统一插入槽位，
 * 由 UI 与操作共用，避免主轨槽位在不同链路中被重复解析。
 * `targetTrackId` 与 `primaryTargetIndex` 同时存在时表示主轨目标。
 * 新轨按显示边界解析出的数组下标插入：可视轨按覆盖层显示边界，音频轨按音频区显示边界。
 */
export type TimelineMoveGroupPlacement =
  | {
      targetTrackId: string;
      newTrackKind?: never;
      newTrackInsertIndex?: never;
      start: number;
      primaryTargetIndex?: number;
    }
  | {
      targetTrackId?: never;
      newTrackKind: "audio";
      newTrackInsertIndex: number;
      start: number;
      primaryTargetIndex?: never;
    }
  | {
      targetTrackId?: never;
      newTrackKind: "video" | "text";
      newTrackInsertIndex: number;
      start: number;
      primaryTargetIndex?: never;
    };

/** 移动组提交结果：targetRefs 与输入 refs 同序、同长度，供 UI 一次写回选区。 */
export interface TimelineMoveGroupResult {
  data: TimelineNodeData;
  targetRefs: TimelineClipRef[];
}

function fail(reason: TimelineEditError): { ok: false; reason: TimelineEditError } {
  return { ok: false, reason };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 界面秒值按当前项目帧率量化到最近的 `1/fps`，再换算为整数 tick（规则 3.1）。 */
function quantizedTick(seconds: number, fps: TimelineFrameRate): number {
  return timelineTicks(quantizeFrame(seconds, fps));
}

/** 编辑 delta 先取整帧数再换算 tick，禁止按秒直接四舍五入（规则 3.5）。 */
function quantizedDeltaTicks(deltaSeconds: number, fps: TimelineFrameRate): number {
  return Math.round(deltaSeconds * frameRateToNumber(fps)) * timelineTicksPerFrame(fps);
}

/** 编辑产生的新片段最短为 1 个项目帧；解析器仍只要求 1 tick（规则 3.3）。 */
function minClipTicks(fps: TimelineFrameRate): number {
  return timelineTicksPerFrame(fps);
}

/** 时间线时长 -> 需要的源跨度 tick；只做这一次取整。 */
function sourceSpanForTimelineDuration(durationTicks: number, rate: number): number {
  return Math.round(durationTicks * rate);
}

/**
 * 源可用跨度为 `maxSourceSpanTicks` 时，能映射回去的最大时间线时长。
 * 解析口径为 `duration = round(span / rate)`，因此要求 `round(duration * rate) <= maxSpan`；
 * 这里直接求满足该不等式的最大整数时长，避免第二套取整循环。
 */
function maxTimelineDurationForSourceSpan(maxSourceSpanTicks: number, rate: number): number {
  if (!(rate > 0) || !Number.isFinite(rate)) return 0;
  return Math.max(0, Math.ceil((maxSourceSpanTicks + 0.5) / rate) - 1);
}

/** 裁剪目标时长钳制；上限不足一个项目帧时返回 null，由调用方报 `too-short`。 */
function clampClipDurationTicks(
  durationTicks: number,
  minTicks: number,
  maxTicks: number,
): number | null {
  if (maxTicks < minTicks) return null;
  return Math.min(Math.max(durationTicks, minTicks), maxTicks);
}

function trackById(data: TimelineNodeData, trackId: string): TimelineTrack | undefined {
  return data.tracks.find((track) => track.id === trackId);
}

/** UI 显示顺序：可视覆盖层（视频覆盖轨 + 文本轨）逆序在上方，主轨其次，音频轨随后。 */
function orderedTracks(data: TimelineNodeData): TimelineTrack[] {
  return timelineDisplayTrackOrder(data);
}

function isPrimaryTrack(track: TimelineTrack): boolean {
  return track.kind === "video" && track.role === "primary";
}

/** 主轨起点重排：按新顺序从 0 起重新写入每片段的绝对 start。 */
function reflowPrimaryTrack(track: TimelineVideoTrack, sources: ReadonlyMap<string, TimelineSource>): TimelineVideoTrack {
  let cursor = 0;
  const clips = track.clips.map((clip) => {
    const next = { ...clip, start: timelineSeconds(cursor) };
    const source = sources.get(clip.sourceId);
    if (source) cursor += clipDurationTicks(clip, source);
    return next;
  });
  return { ...track, clips };
}

/** 删除/移出后清理空非主轨（覆盖轨与音频轨）；主轨始终保留。 */
function pruneEmptyTracks(data: TimelineNodeData): TimelineNodeData {
  const tracks = data.tracks.filter((track) => isPrimaryTrack(track) || track.clips.length > 0);
  return tracks.length === data.tracks.length ? data : { ...data, tracks };
}

/**
 * 覆盖轨按落点插入：起点落在既有片段内部时顺延到该片段结束，
 * 起点不早于插入点的后续片段整体右移让位，保留原有空隙，结果保持按起点升序。
 */
function insertOverlayClip(
  track: TimelineVideoTrack,
  clip: TimelineVisualClip,
  durationTicks: number,
  requestedTick: number,
  sources: ReadonlyMap<string, TimelineSource>,
): TimelineVisualClip[] {
  const layouts = trackClipLayouts(track, sources);
  let startTick = Math.max(0, requestedTick);
  for (const layout of layouts) {
    if (layout.startTick < startTick && startTick < layout.endTick) startTick = layout.endTick;
  }
  const clips = track.clips.map((candidate) => {
    const layout = layouts.find((item) => item.clip.id === candidate.id);
    if (!layout || layout.startTick < startTick) return candidate;
    return { ...candidate, start: timelineSeconds(layout.startTick + durationTicks) };
  });
  const insertAt = layouts.findIndex((layout) => layout.startTick >= startTick);
  const inserted = { ...clip, start: timelineSeconds(startTick) };
  if (insertAt < 0) clips.push(inserted);
  else clips.splice(insertAt, 0, inserted);
  return clips;
}

/** 主轨裁剪后重排所有主轨片段，使后续片段自动补空。 */
function reflowVisualClipTracks(
  data: TimelineNodeData,
  sources: ReadonlyMap<string, TimelineSource>,
): TimelineNodeData {
  let changed = false;
  const tracks = data.tracks.map((track) => {
    if (track.kind !== "video" || !isPrimaryTrack(track)) return track as TimelineVideoTrack | TimelineTrack;
    const reflowed = reflowPrimaryTrack(track, sources);
    if (reflowed.clips.some((clip, index) => clip.start !== track.clips[index].start)) changed = true;
    return reflowed;
  });
  return changed ? { ...data, tracks } : data;
}

function sourceById(data: TimelineNodeData, sourceId: string): TimelineSource | undefined {
  return data.sources.find((source) => source.id === sourceId);
}

function trackKindOfSource(source: TimelineSource): TimelineTrackKind {
  return source.kind === "audio" ? "audio" : "video";
}

/** 按谓词删除片段；三类轨道的片段数组类型不同，收窄只在这里做一次 */
function filterTrackClips(
  track: TimelineTrack,
  predicate: (clip: TimelineAnyClip) => boolean,
): TimelineTrack {
  if (track.kind === "text") return { ...track, clips: track.clips.filter(predicate) };
  return track.kind === "video"
    ? { ...track, clips: track.clips.filter(predicate) }
    : { ...track, clips: track.clips.filter(predicate) };
}

function replaceTrack(data: TimelineNodeData, trackId: string, nextTrack: TimelineTrack): TimelineNodeData {
  return {
    ...data,
    tracks: data.tracks.map((track) => (track.id === trackId ? nextTrack : track)),
  };
}

function mapVisualClip(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  updater: (clip: TimelineVisualClip) => TimelineVisualClip,
): TimelineNodeData | null {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "video") return null;
  let found = false;
  const clips = track.clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    found = true;
    return updater(clip);
  });
  return found ? replaceTrack(data, trackId, { ...track, clips }) : null;
}

function mapAudioClip(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  updater: (clip: TimelineAudioClip) => TimelineAudioClip,
): TimelineNodeData | null {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "audio") return null;
  let found = false;
  const clips = track.clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    found = true;
    return updater(clip);
  });
  return found ? replaceTrack(data, trackId, { ...track, clips }) : null;
}

function mapTextClip(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  updater: (clip: TimelineTextClip) => TimelineTextClip,
): TimelineNodeData | null {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "text") return null;
  let found = false;
  const clips = track.clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    found = true;
    return updater(clip);
  });
  return found ? replaceTrack(data, trackId, { ...track, clips }) : null;
}

/** 文本片段同轨重叠检查（duration 直接持久化，不需要源映射）。 */
function textClipsOverlap(
  clips: readonly TimelineTextClip[],
  startTick: number,
  endTick: number,
  excludeClipId?: string,
  placedStarts?: ReadonlyMap<string, number>,
): boolean {
  return clips.some((clip) => {
    if (clip.id === excludeClipId) return false;
    const clipStart = placedStarts?.get(clip.id) ?? timelineTicks(clip.start);
    const clipEnd = clipStart + timelineTicks(clip.duration);
    return startTick < clipEnd && clipStart < endTick;
  });
}

/** 轨道终点：所有片段起点与时长之和的最大值 */
function trackEndTicks(track: TimelineTrack, sources: readonly TimelineSource[]): number {
  return trackClipLayouts(track, sourceMap(sources))
    .reduce((max, layout) => Math.max(max, layout.endTick), 0);
}

/** 同轨片段重叠检查：音频移动与覆盖轨自由移动共用 */
function clipsOverlap(
  clips: readonly TimelineClip[],
  sources: ReadonlyMap<string, TimelineSource>,
  startTick: number,
  endTick: number,
  excludeClipId?: string,
  placedStarts?: ReadonlyMap<string, number>,
): boolean {
  return clips.some((clip) => {
    if (clip.id === excludeClipId) return false;
    const source = sources.get(clip.sourceId);
    if (!source) return false;
    const clipStart = placedStarts?.get(clip.id) ?? timelineTicks(clip.start);
    const clipEnd = clipStart + clipDurationTicks(clip, source);
    return startTick < clipEnd && clipStart < endTick;
  });
}

/** 同轨前一相邻片段结束（end ≤ 当前起点中最大的 end） */
function previousEndTick(
  track: TimelineTrack,
  sources: ReadonlyMap<string, TimelineSource>,
  beforeTick: number,
): number {
  if (track.kind === "text") return 0;
  let end = 0;
  for (const clip of track.clips) {
    const source = sources.get(clip.sourceId);
    if (!source) continue;
    const clipEnd = timelineTicks(clip.start) + clipDurationTicks(clip, source);
    if (clipEnd <= beforeTick) end = Math.max(end, clipEnd);
  }
  return end;
}

/** 空闲区段的右界：下一个片段起点，无后继时为无穷（不设产品时长上限） */
function nextClipStartTick(
  clips: readonly { id: string; start: number }[],
  afterTick: number,
  excludeClipId?: string,
): number {
  let start = Number.POSITIVE_INFINITY;
  for (const clip of clips) {
    if (clip.id === excludeClipId) continue;
    const clipStart = timelineTicks(clip.start);
    if (clipStart >= afterTick) start = Math.min(start, clipStart);
  }
  return start;
}

/** 音频轨后一相邻片段起点，无后继时为无穷 */
function audioNextStartTick(
  track: TimelineAudioTrack,
  _sources: ReadonlyMap<string, TimelineSource>,
  afterTick: number,
): number {
  return nextClipStartTick(track.clips, afterTick);
}

/** 用探测结果创建素材；src 必须是已通过严格存储 key 校验的源 key */
export function createTimelineSource(
  src: string,
  probed: ProbedSource,
  label: string,
  sourceNodeId?: string,
): TimelineSource {
  const base = {
    id: createTimelineId(),
    src,
    label: timelineLabelFrom(label),
    ...(sourceNodeId ? { sourceNodeId } : {}),
  };
  switch (probed.kind) {
    case "video":
      return {
        ...base,
        kind: "video",
        duration: probed.duration,
        hasAudio: probed.hasAudio,
        channels: probed.channels,
        width: probed.displayWidth,
        height: probed.displayHeight,
      };
    case "audio":
      return {
        ...base,
        kind: "audio",
        duration: probed.duration,
        hasAudio: true,
        channels: probed.channels,
      };
    case "image":
      return { ...base, kind: "image", width: probed.width, height: probed.height };
  }
}

export interface TimelineVisualSize {
  width: number;
  height: number;
}

/**
 * 首个视觉片段加入空默认画幅时的一次性比例匹配（10.15.4.2）。
 * 只在该次提交恰好新增一个视觉片段时调用；`before` 必须是提交前的草稿。
 * `addedVisualSizes` 每个新增视觉片段一项，尺寸不可得时为 `null`（不匹配）；
 * 决定是否「单片段」的是新增视觉片段数，不是其中尺寸已知的个数。
 */
export function autoMatchFirstVisualClipPreset(
  before: TimelineNodeData,
  after: TimelineNodeData,
  addedVisualSizes: readonly (TimelineVisualSize | null)[],
): TimelineNodeData {
  if (addedVisualSizes.length !== 1) return after;
  const visualSize = addedVisualSizes[0];
  if (!visualSize) return after;
  if (before.width !== 1920 || before.height !== 1080) return after;
  if (hasVisualClip(before)) return after;
  const preset = nearestTimelinePreset(visualSize.width, visualSize.height);
  return preset ? { ...after, width: preset.width, height: preset.height } : after;
}

/**
 * 同 src 去重加入素材箱：已存在时复用，不新增；新素材返回追加后的文档。
 */
export function ensureTimelineSource(
  data: TimelineNodeData,
  source: TimelineSource,
): TimelineEditResult<{ data: TimelineNodeData; sourceId: string }> {
  const existing = data.sources.find((candidate) => candidate.src === source.src);
  if (existing) return { ok: true, data, sourceId: existing.id };
  return {
    ok: true,
    data: { ...data, sources: [...data.sources, source] },
    sourceId: source.id,
  };
}

function preferredTrackFor(
  data: TimelineNodeData,
  source: TimelineSource,
  preferredTrackId: string | null,
): string | null {
  const kind = source.kind === "audio" ? "audio" : "video";
  const preferred = data.tracks.find((track) => track.id === preferredTrackId && track.kind === kind);
  if (preferred) return preferred.id;
  return data.tracks.find((track) => track.kind === kind)?.id ?? null;
}

/** 把素材放到首选同类轨道；没有同类轨道时先创建一条 */
export function placeSourceClip(
  data: TimelineNodeData,
  sourceId: string,
  playhead: number,
  preferredTrackId: string | null,
  afterClipId?: string,
): TimelineEditResult<{ data: TimelineNodeData; trackId: string; clipId: string }> {
  const source = sourceById(data, sourceId);
  if (!source) return fail("source-missing");
  const kind = trackKindOfSource(source);
  let next = data;
  let trackId = preferredTrackFor(next, source, preferredTrackId);
  if (!trackId) {
    const added = addTimelineTrack(next, kind);
    if (!added.ok) return added;
    next = added.data;
    trackId = [...next.tracks].reverse().find((track) => track.kind === kind)?.id ?? null;
    if (!trackId) return fail("track-missing");
  }
  const placed = addClip(next, sourceId, trackId, playhead, afterClipId);
  if (!placed.ok) return placed;
  return { ok: true, data: placed.data, trackId, clipId: placed.clipId };
}

/** 加入素材箱（同 src 去重）并放置片段；上传与画布候选共用同一条路径 */
export function addTimelineSourceClip(
  data: TimelineNodeData,
  source: TimelineSource,
  playhead: number,
  preferredTrackId: string | null,
  afterClipId?: string,
): TimelineEditResult<{
  data: TimelineNodeData;
  sourceId: string;
  trackId: string;
  clipId: string;
}> {
  const ensured = ensureTimelineSource(data, source);
  if (!ensured.ok) return ensured;
  const placed = placeSourceClip(ensured.data, ensured.sourceId, playhead, preferredTrackId, afterClipId);
  if (!placed.ok) return placed;
  return {
    ok: true,
    data: placed.data,
    sourceId: ensured.sourceId,
    trackId: placed.trackId,
    clipId: placed.clipId,
  };
}

export interface TimelineSourceInsertion {
  src: string;
  probed: ProbedSource;
  label: string;
}

export interface TimelineSourceBatchResult {
  data: TimelineNodeData;
  /** 最后一个成功放置的片段；全部失败时为 null */
  lastSelection: { trackId: string; clipId: string } | null;
  /** 每个新增可视片段一项，尺寸未知记 null（首个视觉片段画幅匹配用） */
  visualSizes: (TimelineVisualSize | null)[];
  /** 中途失败的原因；已放置的片段保留。未失败为 null */
  failure: TimelineEditError | null;
}

/**
 * 一批探测完成的素材按输入顺序连续放置（10.11.2.1）：首段按播放头落点，
 * 后续段紧随同类的上一段。锚点按「可视 / 音频」分开记录：音频片段不接受
 * afterClipId，共用单一锚点会被音频插入覆盖，导致后续可视片段回到播放头落点。
 */
export function addTimelineSourceBatch(
  data: TimelineNodeData,
  entries: readonly TimelineSourceInsertion[],
  playhead: number,
  preferredTrackId: string | null,
): TimelineSourceBatchResult {
  let working = data;
  const visualSizes: (TimelineVisualSize | null)[] = [];
  let lastSelection: TimelineSourceBatchResult["lastSelection"] = null;
  const afterClipByKind = new Map<"visual" | "audio", string>();
  for (const entry of entries) {
    const kind = entry.probed.kind === "audio" ? "audio" : "visual";
    const placed = addTimelineSourceClip(
      working,
      createTimelineSource(entry.src, entry.probed, entry.label),
      playhead,
      preferredTrackId,
      afterClipByKind.get(kind),
    );
    if (!placed.ok) return { data: working, lastSelection, visualSizes, failure: placed.reason };
    working = placed.data;
    if (kind === "visual") visualSizes.push(probedSourceVisualSize(entry.probed));
    afterClipByKind.set(kind, placed.clipId);
    lastSelection = { trackId: placed.trackId, clipId: placed.clipId };
  }
  return { data: working, lastSelection, visualSizes, failure: null };
}

/**
 * 新增轨道：视频覆盖轨插入到最后一条视频轨之后；文本轨插入到可视覆盖层顶部
 * （最后一条可视轨之后，绘制在最上层）；音频轨追加到数组末尾。
 * 主轨只能由 `createEmptyTimelineData` 创建。
 */
export function addTimelineTrack(
  data: TimelineNodeData,
  kind: TimelineTrackKind,
  name?: string,
): TimelineEditResult {
  const track = createTimelineTrack(kind, name);
  if (kind === "audio") {
    return { ok: true, data: { ...data, tracks: [...data.tracks, track] } };
  }
  const primaryIndex = data.tracks.findIndex((candidate) => isPrimaryTrack(candidate));
  if (primaryIndex < 0) return fail("track-missing");
  const insertAfter = data.tracks.reduce(
    (last, candidate, index) => (
      kind === "text"
        ? (candidate.kind === "video" || candidate.kind === "text" ? index : last)
        : (candidate.kind === "video" ? index : last)
    ),
    primaryIndex,
  );
  const tracks = [...data.tracks];
  tracks.splice(insertAfter + 1, 0, track);
  return { ok: true, data: { ...data, tracks } };
}

/**
 * 在指定数组下标新增轨道。
 * - 可视轨（视频/文本）：主轨必须保持为最底层可视轨，插入下标必须位于主轨之后。
 * - 音频轨（10.32）：插入下标必须落在音频区，保持音频轨在数组尾部连续。
 */
export function addTimelineTrackAt(
  data: TimelineNodeData,
  kind: TimelineTrackKind,
  insertIndex: number,
  name?: string,
): TimelineEditResult<{ data: TimelineNodeData; trackId: string }> {
  if (!Number.isInteger(insertIndex) || insertIndex < 0 || insertIndex > data.tracks.length) {
    return fail("invalid-time");
  }
  if (kind === "audio") {
    if (data.tracks.slice(insertIndex).some((track) => track.kind !== "audio")) {
      return fail("invalid-time");
    }
  } else {
    const primaryIndex = data.tracks.findIndex((track) => isPrimaryTrack(track));
    if (primaryIndex < 0) return fail("track-missing");
    if (insertIndex <= primaryIndex) return fail("invalid-time");
  }
  const track = createTimelineTrack(kind, name);
  const tracks = [...data.tracks];
  tracks.splice(insertIndex, 0, track);
  return { ok: true, data: { ...data, tracks }, trackId: track.id };
}

/**
 * 可视覆盖层显示边界转换为 `data.tracks` 数组插入下标。
 * boundary 取 0（可视最上方）到覆盖轨数量（紧贴主轨上方的覆盖层底部）；
 * 仅用于视频覆盖轨与文本轨，音频轨不参与定位插入。
 */
export function timelineVisualInsertIndexAtDisplayBoundary(
  data: TimelineNodeData,
  boundary: number,
): number | null {
  const primaryIndex = data.tracks.findIndex((track) => isPrimaryTrack(track));
  if (primaryIndex < 0 || !Number.isInteger(boundary) || boundary < 0) return null;
  const display = timelineDisplayTrackOrder(data);
  const primaryDisplayIndex = display.findIndex((track) => isPrimaryTrack(track));
  if (primaryDisplayIndex < 0) return null;
  const overlayTracks = display.slice(0, primaryDisplayIndex);
  if (boundary > overlayTracks.length) return null;
  if (boundary === overlayTracks.length) {
    const firstOverlayIndex = data.tracks.findIndex(
      (track) => track.kind !== "audio" && !isPrimaryTrack(track),
    );
    return firstOverlayIndex < 0
      ? primaryIndex + 1
      : Math.max(primaryIndex + 1, firstOverlayIndex);
  }
  const anchorIndex = data.tracks.findIndex(
    (track) => track.id === overlayTracks[boundary]!.id,
  );
  return anchorIndex < 0 ? null : anchorIndex + 1;
}

/**
 * 音频区显示边界转换为 `data.tracks` 数组插入下标（10.32.2）。
 * boundary 取 0（主轨下方，音频区顶部）到音频轨数量（音频区末尾）；
 * boundary 为音频轨数量时插入到最后一条音频轨之后（无音频轨时为数组末尾）。
 * 仅用于音频片段/素材与多选音频成员的新建音频轨。
 */
export function timelineAudioInsertIndexAtDisplayBoundary(
  data: TimelineNodeData,
  boundary: number,
): number | null {
  if (!Number.isInteger(boundary) || boundary < 0) return null;
  const audioTracks = data.tracks.filter((track) => track.kind === "audio");
  if (boundary > audioTracks.length) return null;
  if (boundary === audioTracks.length) {
    const lastAudio = audioTracks[audioTracks.length - 1];
    if (!lastAudio) return data.tracks.length;
    return data.tracks.findIndex((track) => track.id === lastAudio.id) + 1;
  }
  return data.tracks.findIndex((track) => track.id === audioTracks[boundary]!.id);
}

/**
 * 删除文本轨及其片段。文本轨没有音频/主轨语义，删除后可由撤销恢复；
 * 视频/音频轨的删除不在本操作范围（时间线只允许删除文本轨）。
 */
export function removeTextTrack(data: TimelineNodeData, trackId: string): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind !== "text") return fail("track-kind");
  return {
    ok: true,
    data: { ...data, tracks: data.tracks.filter((candidate) => candidate.id !== trackId) },
  };
}

/** 调整可视覆盖层（视频覆盖轨 + 文本轨）相对顺序；主轨固定最底且不参与排序。 */
export function moveOverlayTrack(
  data: TimelineNodeData,
  trackId: string,
  direction: -1 | 1,
): TimelineEditResult {
  const overlayTracks = data.tracks.filter(
    (track) => track.kind !== "audio" && !isPrimaryTrack(track),
  );
  const index = overlayTracks.findIndex((track) => track.id === trackId);
  if (index < 0) return fail("track-missing");
  const target = index + direction;
  if (target < 0 || target >= overlayTracks.length) return fail("track-missing");
  const sourceTrack = overlayTracks[index];
  const targetTrack = overlayTracks[target];
  return {
    ok: true,
    data: {
      ...data,
      tracks: data.tracks.map((track) => {
        if (track.id === sourceTrack.id) return targetTrack;
        if (track.id === targetTrack.id) return sourceTrack;
        return track;
      }),
    },
  };
}

function updateTrack(
  data: TimelineNodeData,
  trackId: string,
  updater: (track: TimelineTrack) => TimelineTrack,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  const next = updater(track);
  const normalized = next.name !== undefined
    ? { ...next, name: timelineTrackNameFrom(next.name) }
    : next;
  return { ok: true, data: replaceTrack(data, trackId, normalized) };
}

export function setTrackVolume(data: TimelineNodeData, trackId: string, volume: number): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind === "text") return fail("track-kind");
  return updateTrack(data, trackId, (current) => (
    current.kind === "text" ? current : { ...current, volume: clamp(volume, 0, 1) }
  ));
}

export function setTrackMuted(data: TimelineNodeData, trackId: string, muted: boolean): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind === "text") return fail("track-kind");
  return updateTrack(data, trackId, (current) => (
    current.kind === "text" ? current : { ...current, muted }
  ));
}

export function setTrackHidden(data: TimelineNodeData, trackId: string, hidden: boolean): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track || (track.kind !== "video" && track.kind !== "text")) return fail("track-missing");
  return updateTrack(data, trackId, (current) => (
    current.kind === "video" || current.kind === "text" ? { ...current, hidden } : current
  ));
}

export function setTrackName(data: TimelineNodeData, trackId: string, name: string): TimelineEditResult {
  return updateTrack(data, trackId, (track) => ({ ...track, name }));
}

export function setClipVolume(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  volume: number,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind === "text") return fail("track-kind");
  const volumeDb = clampClipVolumeDb(volume);
  const next = track.kind === "video"
    ? mapVisualClip(data, trackId, clipId, (clip) => ({
        ...clip,
        // 图片片段无音频，音量恒为 0 dB；片段音量单位为 dB（[-60, 20]）
        volume: sourceById(data, clip.sourceId)?.kind === "image"
          ? TIMELINE_DEFAULT_CLIP_VOLUME_DB
          : volumeDb,
      }))
    : mapAudioClip(data, trackId, clipId, (clip) => ({ ...clip, volume: volumeDb }));
  return next ? { ok: true, data: next } : fail("track-missing");
}

interface TimelineAnimationClipContext {
  track: TimelineTrack;
  clip: TimelineAnyClip;
  /** 片段时长（tick）：文本取持久化 duration，源片段按源与 rate 派生。 */
  durationTick: number;
}

function animationClipContext(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
): TimelineAnimationClipContext | null {
  const track = trackById(data, trackId);
  if (!track) return null;
  const clip = track.clips.find((candidate) => candidate.id === clipId) as
    | TimelineAnyClip
    | undefined;
  if (!clip) return null;
  let durationTick: number;
  if (isTextClip(clip)) {
    durationTick = timelineTicks(clip.duration);
  } else {
    const source = sourceById(data, clip.sourceId);
    if (!source) return null;
    durationTick = clipDurationTicks(clip, source);
  }
  return { track, clip, durationTick };
}

/** 片段类型是否允许该通道（关键帧 Spec 规则 1.3 的写入端口径）。 */
function clipAllowsAnimationChannel(
  data: TimelineNodeData,
  clip: TimelineAnyClip,
  channel: TimelineAnimatableChannel,
): boolean {
  if (isTextClip(clip)) return channel !== "volume";
  if (channel === "volume") {
    if (!("volume" in clip)) return false;
    if (!("transform" in clip)) return true;
    return sourceById(data, clip.sourceId)?.kind !== "image";
  }
  return "transform" in clip;
}

function clampAnimationChannelValue(
  channel: TimelineAnimatableChannel,
  value: number,
): number | null {
  if (!Number.isFinite(value)) return null;
  switch (channel) {
    case "transform.positionX":
    case "transform.positionY":
      return clamp(value, -TIMELINE_TRANSFORM_POSITION_MAX, TIMELINE_TRANSFORM_POSITION_MAX);
    case "transform.scaleX":
    case "transform.scaleY":
      return clamp(value, TIMELINE_TRANSFORM_SCALE_MIN, TIMELINE_TRANSFORM_SCALE_MAX);
    case "transform.rotate":
      return normalizeTimelineRotation(value);
    case "opacity":
      return clamp(value, 0, 1);
    case "volume":
      return clampClipVolumeDb(value);
  }
}

function replaceAnyClip(
  data: TimelineNodeData,
  track: TimelineTrack,
  clipId: string,
  nextClip: TimelineAnyClip,
): TimelineNodeData {
  if (track.kind === "video") {
    return replaceTrack(data, track.id, {
      ...track,
      clips: track.clips.map((clip) => (
        clip.id === clipId ? nextClip as TimelineVisualClip : clip
      )),
    });
  }
  if (track.kind === "audio") {
    return replaceTrack(data, track.id, {
      ...track,
      clips: track.clips.map((clip) => (
        clip.id === clipId ? nextClip as TimelineAudioClip : clip
      )),
    });
  }
  return replaceTrack(data, track.id, {
    ...track,
    clips: track.clips.map((clip) => (
      clip.id === clipId ? nextClip as TimelineTextClip : clip
    )),
  });
}

/** 写入/移除 `animations`；undefined 时删除字段（规则 1.8 归一化）。 */
function withClipAnimations<T extends TimelineAnyClip>(
  clip: T,
  animations: TimelineClipAnimations | undefined,
): T {
  if (animations === clip.animations) return clip;
  if (animations === undefined) {
    const { animations: _animations, ...rest } = clip;
    return rest as T;
  }
  return { ...clip, animations };
}

/** 删除通道全部关键帧时把值回写到静态属性（规则 3.4）。 */
function writeStaticAnimationValue<T extends TimelineAnyClip>(
  clip: T,
  channel: TimelineAnimatableChannel,
  value: number,
): T {
  if (channel === "volume") {
    if (!("volume" in clip)) return clip;
    return { ...clip, volume: clampClipVolumeDb(value) } as T;
  }
  if (channel === "opacity") {
    if (!("opacity" in clip)) return clip;
    return { ...clip, opacity: clamp(value, 0, 1) } as T;
  }
  if (!("transform" in clip)) return clip;
  const property = channel.slice("transform.".length) as keyof TimelineClipTransform;
  return {
    ...clip,
    transform: clampTimelineClipTransform({ ...clip.transform, [property]: value }),
  } as T;
}

/**
 * 在播放头（局部 tick，操作层使用整数 tick）创建或更新关键帧。
 * 这里只负责持久化；auto-key 的触发条件由检查器/编辑器判断（规则 3.3）。
 */
export function setClipKeyframe(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  channel: TimelineAnimatableChannel,
  timeTick: number,
  value: number,
): TimelineEditResult {
  const context = animationClipContext(data, trackId, clipId);
  if (!context) return fail("track-missing");
  if (!clipAllowsAnimationChannel(data, context.clip, channel)) return fail("track-kind");
  if (!Number.isFinite(timeTick)) return fail("invalid-time");
  const clampedValue = clampAnimationChannelValue(channel, value);
  if (clampedValue === null) return fail("invalid-time");
  const time = clamp(Math.round(timeTick), 0, context.durationTick);
  const existing = context.clip.animations?.[channel]?.find(
    (keyframe) => keyframe.time === time,
  );
  if (existing && existing.value === clampedValue) return { ok: true, data };
  if (exceedsTimelineKeyframeLimit(context.clip.animations, channel, time)) {
    return fail("keyframe-limit");
  }
  const animations = setTimelineKeyframeAt(
    context.clip.animations,
    channel,
    time,
    clampedValue,
  );
  return {
    ok: true,
    data: replaceAnyClip(
      data,
      context.track,
      clipId,
      withClipAnimations(context.clip, animations),
    ),
  };
}

/** 删除指定 tick 的通道关键帧；删掉通道最后一个关键帧时回写静态值（规则 3.4）。 */
export function removeClipKeyframe(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  channel: TimelineAnimatableChannel,
  timeTick: number,
): TimelineEditResult {
  const context = animationClipContext(data, trackId, clipId);
  if (!context) return fail("track-missing");
  if (!clipAllowsAnimationChannel(data, context.clip, channel)) return fail("track-kind");
  if (!Number.isFinite(timeTick)) return fail("invalid-time");
  const time = clamp(Math.round(timeTick), 0, context.durationTick);
  const removed = context.clip.animations?.[channel]?.find(
    (keyframe) => keyframe.time === time,
  );
  if (!removed) return { ok: true, data };
  const animations = removeTimelineKeyframeAt(context.clip.animations, channel, time);
  let nextClip = withClipAnimations(context.clip, animations);
  if (!animations?.[channel]) {
    nextClip = writeStaticAnimationValue(nextClip, channel, removed.value);
  }
  return { ok: true, data: replaceAnyClip(data, context.track, clipId, nextClip) };
}

/** 删除指定 tick 上全部通道的关键帧（时间线右键/Delete 使用）。 */
export function removeClipKeyframesAt(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  timeTick: number,
): TimelineEditResult {
  const context = animationClipContext(data, trackId, clipId);
  if (!context) return fail("track-missing");
  if (!Number.isFinite(timeTick)) return fail("invalid-time");
  const time = clamp(Math.round(timeTick), 0, context.durationTick);
  if (!hasTimelineAnimationAt(context.clip.animations, time)) return { ok: true, data };
  const removedValues = new Map<TimelineAnimatableChannel, number>();
  for (const [channel, keyframes] of Object.entries(context.clip.animations ?? {}) as [
    TimelineAnimatableChannel,
    { time: number; value: number }[],
  ][]) {
    const keyframe = keyframes.find((candidate) => candidate.time === time);
    if (keyframe) removedValues.set(channel, keyframe.value);
  }
  const animations = removeTimelineKeyframesAtTime(context.clip.animations, time);
  let nextClip = withClipAnimations(context.clip, animations);
  for (const [channel, value] of removedValues) {
    if (!animations?.[channel]) {
      nextClip = writeStaticAnimationValue(nextClip, channel, value);
    }
  }
  return { ok: true, data: replaceAnyClip(data, context.track, clipId, nextClip) };
}

/** 聚合标记拖动：把指定 tick 上全部通道关键帧移动到目标 tick（规则 4.3）。 */
export function moveClipKeyframes(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  fromTick: number,
  toTick: number,
): TimelineEditResult {
  const context = animationClipContext(data, trackId, clipId);
  if (!context) return fail("track-missing");
  if (!Number.isFinite(fromTick) || !Number.isFinite(toTick)) return fail("invalid-time");
  const from = clamp(Math.round(fromTick), 0, context.durationTick);
  const to = clamp(Math.round(toTick), 0, context.durationTick);
  if (from === to) return { ok: true, data };
  const animations = moveTimelineKeyframesAtTime(context.clip.animations, from, to);
  if (animations === context.clip.animations) return { ok: true, data };
  return {
    ok: true,
    data: replaceAnyClip(
      data,
      context.track,
      clipId,
      withClipAnimations(context.clip, animations),
    ),
  };
}

export function setClipMuted(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  muted: boolean,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind === "text") return fail("track-kind");
  const next = track.kind === "video"
    ? mapVisualClip(data, trackId, clipId, (clip) => ({ ...clip, muted }))
    : mapAudioClip(data, trackId, clipId, (clip) => ({ ...clip, muted }));
  return next ? { ok: true, data: next } : fail("track-missing");
}

/** `retime` 是否已处于规则 1.6/1.7 的规范表示；用于区分「无变化」与「需要规范化」。 */
function retimeIsCanonical(
  current: TimelineRetime | undefined,
  target: TimelineRetime | undefined,
): boolean {
  if (!current || !target) return current === target;
  return current.rate === target.rate && current.maintainPitch === target.maintainPitch;
}

/**
 * 设置片段播放速率与音高策略（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 3）。
 * 只写 `retime`，不改 `in/out`；仅 rate 变化时主轨按派生时长重排、覆盖轨/音频增长撞到
 * 后一片段时拒绝；仅 `maintainPitch` 变化不改时长、不重排、不校验重叠。
 * rate 1 且保持音高时删除 `retime`；表示已规范化且有效值不变时不产生新文档（不进入历史）。
 */
export function setClipRetime(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  rate: number,
  maintainPitch = true,
): TimelineEditResult {
  if (!isTimelineClipRate(rate)) return fail("invalid-rate");
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind === "text") return fail("track-kind");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) return fail("track-missing");
  const byId = sourceMap(data.sources);
  const source = byId.get(clip.sourceId);
  if (!source) return fail("source-missing");
  if (source.kind === "image") return fail("invalid-time");
  if (track.kind === "video" ? source.kind === "audio" : !isAudibleSource(source)) {
    return fail("source-missing");
  }
  const nextDurationTicks = Math.round(clipSourceSpanTicks(clip) / rate);
  if (nextDurationTicks < minClipTicks(data.fps)) return fail("too-short");

  const target = normalizedRetime(rate, maintainPitch);
  const rateChanged = clipRate(clip) !== rate;
  if (!rateChanged && clipMaintainPitch(clip) === maintainPitch
    && retimeIsCanonical(clip.retime, target)) {
    return { ok: true, data };
  }

  const applyRetime = <T extends TimelineClip>(current: T): T => {
    const retimed: T = target === undefined
      ? (() => {
          const { retime: _retime, ...rest } = current;
          return rest as T;
        })()
      : { ...current, retime: target };
    if (!rateChanged || !retimed.animations) return retimed;
    // 变速按旧/新速率缩放关键帧时间（规则 7.3），值不变。
    const animations = scaleTimelineAnimations(
      retimed.animations,
      clipRate(current) / rate,
      nextDurationTicks,
    );
    return withClipAnimations(retimed, animations);
  };

  // 仅音高策略/表示变化：派生时长不变，不触发主轨涟漪与重叠校验。
  if (!rateChanged) {
    const unchanged = track.kind === "video"
      ? mapVisualClip(data, trackId, clipId, applyRetime)
      : mapAudioClip(data, trackId, clipId, applyRetime);
    return unchanged ? { ok: true, data: unchanged } : fail("track-missing");
  }

  const startTick = timelineTicks(clip.start);
  const currentEndTick = startTick + clipDurationTicks(clip, source);

  if (track.kind === "video") {
    const next = mapVisualClip(data, trackId, clipId, applyRetime);
    if (!next) return fail("track-missing");
    if (isPrimaryTrack(track)) {
      return { ok: true, data: reflowVisualClipTracks(next, byId) };
    }
    const nextStart = nextClipStartTick(track.clips, currentEndTick, clipId);
    if (startTick + nextDurationTicks > nextStart) return fail("overlap");
    return { ok: true, data: next };
  }

  const nextStart = audioNextStartTick(track, byId, currentEndTick);
  if (startTick + nextDurationTicks > nextStart) return fail("overlap");
  const next = mapAudioClip(data, trackId, clipId, applyRetime);
  return next ? { ok: true, data: next } : fail("track-missing");
}

export interface TimelineVisualClipUpdate {
  trackId: string;
  clipId: string;
  /** undefined 保留片段当前值，只写本次真正修改的字段。 */
  transform?: TimelineClipTransform;
  opacity?: number;
  blendMode?: TimelineBlendMode;
  /** 文本片段盒宽：number 写显式值，null 恢复自动，undefined 不修改。 */
  boxWidth?: number | null;
  /** 文本片段盒高：number 写显式值，null 恢复自动，undefined 不修改。 */
  boxHeight?: number | null;
}

/**
 * 批量写入可视片段的变换、不透明度与混合模式（预览手势、多选拖移与检查器共用）；
 * 文本片段还可同时写入/移除显式盒宽。任一引用失效即整批失败；写入前统一
 * 钳制/归一化，确保草稿永远满足解析器约束。
 */
export function setVisualClipProperties(
  data: TimelineNodeData,
  updates: readonly TimelineVisualClipUpdate[],
): TimelineEditResult {
  if (updates.length === 0) return { ok: true, data };
  const byTrack = new Map<string, Map<string, TimelineVisualClipUpdate>>();
  for (const update of updates) {
    const track = trackById(data, update.trackId);
    if (!track || (track.kind !== "video" && track.kind !== "text")) return fail("track-missing");
    if (!track.clips.some((clip) => clip.id === update.clipId)) return fail("track-missing");
    if (update.boxWidth !== undefined) {
      if (track.kind !== "text") return fail("track-kind");
      if (
        update.boxWidth !== null &&
        (!Number.isFinite(update.boxWidth) || update.boxWidth <= 0)
      ) {
        return fail("invalid-box-width");
      }
    }
    if (update.boxHeight !== undefined) {
      if (track.kind !== "text") return fail("track-kind");
      if (
        update.boxHeight !== null &&
        (!Number.isFinite(update.boxHeight) || update.boxHeight <= 0)
      ) {
        return fail("invalid-box-height");
      }
    }
    const clips = byTrack.get(update.trackId) ?? new Map<string, TimelineVisualClipUpdate>();
    clips.set(update.clipId, update);
    byTrack.set(update.trackId, clips);
  }
  return {
    ok: true,
    data: {
      ...data,
      tracks: data.tracks.map((track) => {
        if (track.kind !== "video" && track.kind !== "text") return track;
        const clips = byTrack.get(track.id);
        if (!clips) return track;
        const updateVisualClip = (clip: TimelineVisualClip): TimelineVisualClip => {
          const update = clips.get(clip.id);
          if (!update) return clip;
          return {
            ...clip,
            transform: update.transform === undefined
              ? clip.transform
              : clampTimelineClipTransform(update.transform),
            opacity: update.opacity === undefined ? clip.opacity : clamp(update.opacity, 0, 1),
            blendMode: update.blendMode ?? clip.blendMode,
          };
        };
        const updateTextClip = (clip: TimelineTextClip): TimelineTextClip => {
          const update = clips.get(clip.id);
          if (!update) return clip;
          const next: TimelineTextClip = {
            ...clip,
            transform: update.transform === undefined
              ? clip.transform
              : clampTimelineClipTransform(update.transform),
            opacity: update.opacity === undefined ? clip.opacity : clamp(update.opacity, 0, 1),
            blendMode: update.blendMode ?? clip.blendMode,
          };
          if (update.boxWidth === null) {
            delete next.boxWidth;
          } else if (update.boxWidth !== undefined) {
            next.boxWidth = clamp(
              Math.round(update.boxWidth),
              TIMELINE_TEXT_BOX_WIDTH_MIN,
              TIMELINE_TEXT_BOX_WIDTH_MAX,
            );
          }
          if (update.boxHeight === null) {
            delete next.boxHeight;
          } else if (update.boxHeight !== undefined) {
            next.boxHeight = clamp(
              Math.round(update.boxHeight),
              TIMELINE_TEXT_BOX_HEIGHT_MIN,
              TIMELINE_TEXT_BOX_HEIGHT_MAX,
            );
          }
          return next;
        };
        return track.kind === "text"
          ? { ...track, clips: track.clips.map(updateTextClip) }
          : { ...track, clips: track.clips.map(updateVisualClip) };
      }),
    },
  };
}

/** 可视/文本片段的静态属性补丁：只写指定字段，未指定字段保持不变（auto-key 的静态分支）。 */
export interface TimelineVisualPropertyPatch {
  transform?: Partial<TimelineClipTransform>;
  opacity?: number;
}

export function setVisualClipPropertyPatch(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  patch: TimelineVisualPropertyPatch,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track || (track.kind !== "video" && track.kind !== "text")) return fail("track-missing");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) return fail("track-missing");

  const applyPatch = <T extends TimelineVisualClip | TimelineTextClip>(current: T): T => {
    const transform = patch.transform === undefined
      ? current.transform
      : clampTimelineClipTransform({ ...current.transform, ...patch.transform });
    const opacity = patch.opacity === undefined
      ? current.opacity
      : clamp(patch.opacity, 0, 1);
    let changed = opacity !== current.opacity;
    if (patch.transform !== undefined) {
      for (const key of Object.keys(patch.transform) as (keyof TimelineClipTransform)[]) {
        if (transform[key] !== current.transform[key]) changed = true;
      }
    }
    if (!changed) return current;
    return { ...current, transform, opacity };
  };

  if (track.kind === "video") {
    const next = applyPatch(clip as TimelineVisualClip);
    if (next === clip) return { ok: true, data };
    return {
      ok: true,
      data: replaceTrack(data, trackId, {
        ...track,
        clips: track.clips.map((candidate) => (
          candidate.id === clipId ? next : candidate
        )),
      }),
    };
  }
  const next = applyPatch(clip as TimelineTextClip);
  if (next === clip) return { ok: true, data };
  return {
    ok: true,
    data: replaceTrack(data, trackId, {
      ...track,
      clips: track.clips.map((candidate) => (
        candidate.id === clipId ? next : candidate
      )),
    }),
  };
}

/** 预览手势的逐属性补丁：只包含手势实际改变的字段（关键帧 Spec 规则 5.4）。 */
export interface TimelineVisualAutoKeyPatch {
  readonly trackId: string;
  readonly clipId: string;
  readonly transform?: Partial<TimelineClipTransform>;
  readonly opacity?: number;
  /** 混合模式不可动画，始终写静态值。 */
  readonly blendMode?: TimelineBlendMode;
  /** 文本盒宽：number 写显式值，null 恢复自动，undefined 不修改。 */
  readonly boxWidth?: number | null;
  /** 文本盒高：number 写显式值，null 恢复自动，undefined 不修改。 */
  readonly boxHeight?: number | null;
}

/**
 * 播放头处的逐属性提交：已动画通道在该 tick upsert 关键帧，其余字段写静态属性。
 * 手势只在命中片段时发生，`time` 必然位于片段内；tick 仍钳制到片段区间，
 * 不产生区间外的关键帧。
 */
export function setVisualClipPropertiesAt(
  data: TimelineNodeData,
  updates: readonly TimelineVisualAutoKeyPatch[],
  time: number,
): TimelineEditResult {
  if (updates.length === 0) return { ok: true, data };
  if (!Number.isFinite(time)) return fail("invalid-time");
  let next = data;
  for (const update of updates) {
    const track = trackById(next, update.trackId);
    if (!track || (track.kind !== "video" && track.kind !== "text")) return fail("track-missing");
    const clip = track.clips.find((candidate) => candidate.id === update.clipId) as
      | TimelineVisualClip
      | TimelineTextClip
      | undefined;
    if (!clip) return fail("track-missing");
    if (update.boxWidth !== undefined) {
      if (track.kind !== "text") return fail("track-kind");
      if (
        update.boxWidth !== null
        && (!Number.isFinite(update.boxWidth) || update.boxWidth <= 0)
      ) {
        return fail("invalid-box-width");
      }
    }
    if (update.boxHeight !== undefined) {
      if (track.kind !== "text") return fail("track-kind");
      if (
        update.boxHeight !== null
        && (!Number.isFinite(update.boxHeight) || update.boxHeight <= 0)
      ) {
        return fail("invalid-box-height");
      }
    }
    const context = animationClipContext(next, update.trackId, update.clipId);
    if (!context) return fail("track-missing");
    const localTick = clamp(
      timelineTicks(time) - timelineTicks(clip.start),
      0,
      context.durationTick,
    );

    let animations = clip.animations;
    const staticTransform: Partial<TimelineClipTransform> = {};
    let hasStaticTransform = false;
    let staticOpacity: number | undefined;
    if (update.transform !== undefined) {
      for (const key of Object.keys(update.transform) as (keyof TimelineClipTransform)[]) {
        const value = update.transform[key];
        if (value === undefined) continue;
        const channel = `transform.${key}` as TimelineAnimatableChannel;
        if (animations?.[channel]) {
          const clamped = clampAnimationChannelValue(channel, value);
          if (clamped === null) return fail("invalid-time");
          if (exceedsTimelineKeyframeLimit(animations, channel, localTick)) {
            return fail("keyframe-limit");
          }
          animations = setTimelineKeyframeAt(animations, channel, localTick, clamped);
        } else {
          staticTransform[key] = value;
          hasStaticTransform = true;
        }
      }
    }
    if (update.opacity !== undefined) {
      if (animations?.opacity) {
        if (exceedsTimelineKeyframeLimit(animations, "opacity", localTick)) {
          return fail("keyframe-limit");
        }
        animations = setTimelineKeyframeAt(
          animations,
          "opacity",
          localTick,
          clamp(update.opacity, 0, 1),
        );
      } else {
        staticOpacity = update.opacity;
      }
    }

    let nextClip = withClipAnimations(clip, animations);
    if (hasStaticTransform || staticOpacity !== undefined || update.blendMode !== undefined
      || update.boxWidth !== undefined || update.boxHeight !== undefined) {
      const base = {
        ...nextClip,
        transform: hasStaticTransform
          ? clampTimelineClipTransform({ ...nextClip.transform, ...staticTransform })
          : nextClip.transform,
        opacity: staticOpacity === undefined ? nextClip.opacity : clamp(staticOpacity, 0, 1),
        blendMode: update.blendMode ?? nextClip.blendMode,
      };
      if (isTextClip(base)) {
        const textClip: TimelineTextClip = { ...base };
        if (update.boxWidth === null) delete textClip.boxWidth;
        else if (update.boxWidth !== undefined) {
          textClip.boxWidth = clamp(
            Math.round(update.boxWidth),
            TIMELINE_TEXT_BOX_WIDTH_MIN,
            TIMELINE_TEXT_BOX_WIDTH_MAX,
          );
        }
        if (update.boxHeight === null) delete textClip.boxHeight;
        else if (update.boxHeight !== undefined) {
          textClip.boxHeight = clamp(
            Math.round(update.boxHeight),
            TIMELINE_TEXT_BOX_HEIGHT_MIN,
            TIMELINE_TEXT_BOX_HEIGHT_MAX,
          );
        }
        nextClip = textClip;
      } else {
        nextClip = base as TimelineVisualClip;
      }
    }
    if (nextClip === clip) continue;
    next = replaceAnyClip(next, track, update.clipId, nextClip);
  }
  return { ok: true, data: next };
}

interface VideoSourceAudioState {
  clip: TimelineVisualClip;
  sourceId: string;
  startTick: number;
  endTick: number;
  enabled: boolean;
}

/** 可分离/恢复原声的视频轨片段及其布局区间；不可用时返回 null。 */
function videoSourceAudioState(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
): VideoSourceAudioState | null {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "video") return null;
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) return null;
  const source = sourceById(data, clip.sourceId);
  if (!source || !isAudibleVideoSource(source)) return null;
  const layout = trackClipLayouts(track, sourceMap(data.sources)).find(
    (candidate) => candidate.clip.id === clipId,
  );
  if (!layout) return null;
  return {
    clip,
    sourceId: clip.sourceId,
    startTick: layout.startTick,
    endTick: layout.endTick,
    enabled: clip.sourceAudioEnabled !== false,
  };
}

/** 音频轨中与给定视频片段同源且时间重叠的片段；分离与恢复共用同一冲突口径。 */
function hasSourceAudioConflict(
  data: TimelineNodeData,
  sourceId: string,
  startTick: number,
  endTick: number,
): boolean {
  const byId = sourceMap(data.sources);
  for (const track of data.tracks) {
    if (track.kind !== "audio") continue;
    for (const clip of track.clips) {
      if (clip.sourceId !== sourceId) continue;
      const source = byId.get(clip.sourceId);
      if (!source) continue;
      const clipStart = timelineTicks(clip.start);
      const clipEnd = clipStart + clipDurationTicks(clip, source);
      if (startTick < clipEnd && clipStart < endTick) return true;
    }
  }
  return false;
}

export type TimelineSourceAudioCommand =
  | { kind: "detach"; disabledReason: null | "clip-limit" | "source-audio-conflict" }
  | { kind: "restore"; disabledReason: null | "source-audio-conflict" };

/**
 * 原声分离/恢复入口的统一可执行判定（工具栏、右键菜单、检查器共用）。
 * 返回 null 表示该片段不适用（非视频轨片段、视频源无音轨、图片或音频片段）。
 */
export function sourceAudioCommand(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
): TimelineSourceAudioCommand | null {
  const state = videoSourceAudioState(data, trackId, clipId);
  if (!state) return null;
  const conflict = hasSourceAudioConflict(data, state.sourceId, state.startTick, state.endTick);
  if (!state.enabled) {
    return { kind: "restore", disabledReason: conflict ? "source-audio-conflict" : null };
  }
  if (conflict) return { kind: "detach", disabledReason: "source-audio-conflict" };
  if (totalClipCount(data) >= TIMELINE_MAX_CLIPS) {
    return { kind: "detach", disabledReason: "clip-limit" };
  }
  return { kind: "detach", disabledReason: null };
}

/**
 * 分离视频片段原声：在同一 source 上新建独立音频片段，并关闭该视频片段原声。
 * 无音轨、已分离、同源重叠音频或片段数超限时整体失败，不产生部分修改。
 */
export function detachClipAudio(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
): TimelineEditResult {
  const state = videoSourceAudioState(data, trackId, clipId);
  if (!state) return fail("source-audio-missing");
  if (!state.enabled) return fail("source-audio-detached");
  if (totalClipCount(data) >= TIMELINE_MAX_CLIPS) return fail("clip-limit");
  if (hasSourceAudioConflict(data, state.sourceId, state.startTick, state.endTick)) {
    return fail("source-audio-conflict");
  }

  const clip = state.clip;
  const byId = sourceMap(data.sources);
  const retime = clip.retime === undefined
    ? undefined
    : normalizedRetime(clip.retime.rate, clipMaintainPitch(clip));
  // 音量动画随原声分离复制到新音频片段，关键帧 id 全部重新生成（规则 7.4）。
  const volumeAnimations = clip.animations?.volume
    ? cloneTimelineAnimations({ volume: clip.animations.volume })
    : undefined;
  const audioClip: TimelineAudioClip = {
    id: createTimelineId(),
    sourceId: clip.sourceId,
    in: clip.in,
    out: clip.out,
    start: timelineSeconds(state.startTick),
    volume: clip.volume,
    ...(clip.muted !== undefined ? { muted: clip.muted } : {}),
    ...(retime !== undefined ? { retime } : {}),
    ...(volumeAnimations !== undefined ? { animations: volumeAnimations } : {}),
  };
  // 目标轨：数组顺序中第一条在片段区间空闲的音频轨；全部占用时只在末尾追加一条新轨。
  const targetTrack = data.tracks.find(
    (track): track is TimelineAudioTrack =>
      track.kind === "audio"
      && !clipsOverlap(track.clips, byId, state.startTick, state.endTick),
  );
  let next: TimelineNodeData;
  if (targetTrack) {
    next = replaceTrack(data, targetTrack.id, {
      ...targetTrack,
      clips: [...targetTrack.clips, audioClip],
    });
  } else {
    const track: TimelineAudioTrack = { ...createTimelineTrack("audio"), clips: [audioClip] };
    next = { ...data, tracks: [...data.tracks, track] };
  }
  const detached = mapVisualClip(next, trackId, clipId, (current) => ({
    ...current,
    sourceAudioEnabled: false,
  }));
  return detached ? { ok: true, data: detached } : fail("track-missing");
}

/** 恢复视频片段原声：移除 `sourceAudioEnabled`；存在同源重叠音频时拒绝。 */
export function restoreClipSourceAudio(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
): TimelineEditResult {
  const state = videoSourceAudioState(data, trackId, clipId);
  if (!state) return fail("source-audio-missing");
  if (state.enabled) return fail("source-audio-enabled");
  if (hasSourceAudioConflict(data, state.sourceId, state.startTick, state.endTick)) {
    return fail("source-audio-conflict");
  }
  const next = mapVisualClip(data, trackId, clipId, (current) => {
    const restored: TimelineVisualClip = { ...current };
    delete restored.sourceAudioEnabled;
    return restored;
  });
  return next ? { ok: true, data: next } : fail("track-missing");
}

export function setTimelinePreset(data: TimelineNodeData, width: number, height: number): TimelineNodeData {
  return { ...data, width, height };
}

/**
 * 修改项目帧率：只写 `fps`，不改写、不重排、不量化任何片段（规则 2.4）。
 * 相同帧率返回原文档，调用方据此跳过历史步骤（规则 2.3）；
 * 非法帧率按解析同口径拒绝（规则 1.2）。
 */
export function setTimelineFps(data: TimelineNodeData, fps: TimelineFrameRate): TimelineEditResult {
  if (!isTimelineFrameRate(fps)) return fail("invalid-fps");
  if (timelineFrameRateEquals(data.fps, fps)) return { ok: true, data };
  return {
    ok: true,
    data: { ...data, fps: { numerator: fps.numerator, denominator: fps.denominator } },
  };
}

/**
 * 添加片段。
 * - 主轨：按播放头下标插入，后续片段自动从 0 重排补空；
 * - 覆盖轨：起点取量化后的落点按落点插入，后续片段右移让位，保留空隙且不重叠；
 * - 音频轨：播放头优先，重叠时追加到轨道末尾。
 * 图片默认 5 秒；不足 1 个项目帧拒绝；音频 `afterClipId` 不参与。
 */
export function addClip(
  data: TimelineNodeData,
  sourceId: string,
  trackId: string,
  playhead: number,
  afterClipId?: string,
): TimelineEditResult<{ data: TimelineNodeData; clipId: string }> {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind === "text") return fail("track-kind");
  const source = sourceById(data, sourceId);
  if (!source) return fail("source-missing");
  if (totalClipCount(data) >= TIMELINE_MAX_CLIPS) return fail("clip-limit");
  // 落点按目标轨时间域量化：音频为整数 tick，视频为项目帧。
  const requestedTick = track.kind === "audio"
    ? timelineTicks(playhead)
    : quantizedTick(playhead, data.fps);
  if (!Number.isFinite(requestedTick) || requestedTick < 0) return fail("invalid-time");
  const byId = sourceMap(data.sources);
  const desiredTicks = source.kind === "image"
    ? Math.round(TIMELINE_DEFAULT_IMAGE_DURATION * TIMELINE_TICKS_PER_SECOND)
    : timelineTicks(sourceUsableDuration(source));
  if (desiredTicks < minClipTicks(data.fps)) return fail("too-short");
  const out = timelineSeconds(desiredTicks);

  if (track.kind === "video") {
    if (source.kind === "audio") return fail("track-kind");
    const clip: TimelineVisualClip = {
      id: createTimelineId(),
      sourceId,
      start: 0,
      in: 0,
      out,
      volume: TIMELINE_DEFAULT_CLIP_VOLUME_DB,
      transform: createTimelineClipTransform(),
      opacity: 1,
      blendMode: DEFAULT_TIMELINE_BLEND_MODE,
    };
    if (track.role === "primary") {
      const layouts = trackClipLayouts(track, byId);
      let index = layouts.findIndex((layout) => layout.startTick >= requestedTick);
      if (index < 0) index = track.clips.length;
      if (afterClipId) {
        const afterIndex = track.clips.findIndex((candidate) => candidate.id === afterClipId);
        if (afterIndex >= 0) index = afterIndex + 1;
      }
      const clips = [...track.clips];
      clips.splice(index, 0, clip);
      return {
        ok: true,
        data: replaceTrack(data, trackId, reflowPrimaryTrack({ ...track, clips }, byId)),
        clipId: clip.id,
      };
    }
    return {
      ok: true,
      data: replaceTrack(data, trackId, {
        ...track,
        clips: insertOverlayClip(track, clip, desiredTicks, requestedTick, byId),
      }),
      clipId: clip.id,
    };
  }

  if (!isAudibleSource(source)) return fail("track-kind");
  let startTick = requestedTick;
  if (clipsOverlap(track.clips, byId, startTick, startTick + desiredTicks)) {
    startTick = trackEndTicks(track, data.sources);
  }
  if (clipsOverlap(track.clips, byId, startTick, startTick + desiredTicks)) return fail("overlap");

  const clip: TimelineAudioClip = {
    id: createTimelineId(),
    sourceId,
    in: 0,
    out,
    start: timelineSeconds(startTick),
    volume: TIMELINE_DEFAULT_CLIP_VOLUME_DB,
  };
  return {
    ok: true,
    data: replaceTrack(data, trackId, { ...track, clips: [...track.clips, clip] }),
    clipId: clip.id,
  };
}

/**
 * 覆盖轨素材的绝对落点与时长（10.23.3.5）。
 * 与 `addClip` 使用同一帧量化与最短 1 帧口径，并保留具体错误码。
 */
type SourceClipPlacement =
  | { ok: true; startTick: number; durationTicks: number }
  | { ok: false; reason: "invalid-time" | "too-short" };

function sourceClipPlacementTicks(
  data: TimelineNodeData,
  source: TimelineSource,
  startSeconds: number,
): SourceClipPlacement {
  const startTick = quantizedTick(startSeconds, data.fps);
  if (!Number.isFinite(startSeconds) || !Number.isFinite(startTick) || startTick < 0) {
    return { ok: false, reason: "invalid-time" };
  }
  const durationTicks = source.kind === "image"
    ? Math.round(TIMELINE_DEFAULT_IMAGE_DURATION * TIMELINE_TICKS_PER_SECOND)
    : timelineTicks(sourceUsableDuration(source));
  if (durationTicks < minClipTicks(data.fps)) return { ok: false, reason: "too-short" };
  return { ok: true, startTick, durationTicks };
}

/**
 * 覆盖轨素材能否按绝对起点精确放置：只有视频覆盖轨接受可视源，
 * 且落点区间不得与同轨任一既有片段重叠。主轨与音频轨不使用本查询。
 */
export function canPlaceSourceClipAt(
  data: TimelineNodeData,
  sourceId: string,
  trackId: string,
  startSeconds: number,
): boolean {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "video" || track.role !== "overlay") return false;
  const source = sourceById(data, sourceId);
  if (!source || source.kind === "audio") return false;
  const placement = sourceClipPlacementTicks(data, source, startSeconds);
  if (!placement.ok) return false;
  return !clipsOverlap(
    track.clips,
    sourceMap(data.sources),
    placement.startTick,
    placement.startTick + placement.durationTicks,
  );
}

/**
 * 覆盖轨素材精确放置：按落点写入绝对起点，不推挤、不顺延同轨其它片段；
 * 与 `addClip` 的覆盖轨插入顺延语义分开（10.23.3.5）。重叠返回 `overlap`。
 * 主轨仍使用 `addClip` 的序列插入，音频仍使用其重叠追加规则。
 */
export function addClipAt(
  data: TimelineNodeData,
  sourceId: string,
  trackId: string,
  startSeconds: number,
): TimelineEditResult<{ data: TimelineNodeData; clipId: string }> {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind !== "video" || track.role !== "overlay") return fail("track-kind");
  const source = sourceById(data, sourceId);
  if (!source) return fail("source-missing");
  if (source.kind === "audio") return fail("track-kind");
  if (totalClipCount(data) >= TIMELINE_MAX_CLIPS) return fail("clip-limit");
  const placement = sourceClipPlacementTicks(data, source, startSeconds);
  if (!placement.ok) return fail(placement.reason);
  const byId = sourceMap(data.sources);
  if (clipsOverlap(
    track.clips,
    byId,
    placement.startTick,
    placement.startTick + placement.durationTicks,
  )) return fail("overlap");
  const clip: TimelineVisualClip = {
    id: createTimelineId(),
    sourceId,
    start: timelineSeconds(placement.startTick),
    in: 0,
    out: timelineSeconds(placement.durationTicks),
    volume: TIMELINE_DEFAULT_CLIP_VOLUME_DB,
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: DEFAULT_TIMELINE_BLEND_MODE,
  };
  const layouts = trackClipLayouts(track, byId);
  const insertAt = layouts.findIndex((layout) => layout.startTick > placement.startTick);
  const clips = [...track.clips];
  clips.splice(insertAt < 0 ? clips.length : insertAt, 0, clip);
  return { ok: true, data: replaceTrack(data, trackId, { ...track, clips }), clipId: clip.id };
}

/** 新建文本片段：起点/时长按 tick 持久化，内容必须可提交。 */
export function createTimelineTextClip(
  text: string,
  start: number,
  duration: number,
  style: TimelineTextStyle = createTimelineTextStyle(),
): TimelineTextClip | null {
  const normalized = normalizeTimelineText(text);
  if (!isSubmittableTimelineText(normalized)) return null;
  return {
    id: createTimelineId(),
    start,
    duration,
    text: normalized,
    style,
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: DEFAULT_TIMELINE_BLEND_MODE,
  };
}

/** 默认文本片段的时长（tick）：添加与拖放落点判定共用同一条规则。 */
function defaultTextDurationTicks(fps: TimelineFrameRate): number {
  return Math.max(minClipTicks(fps), timelineTicks(TIMELINE_DEFAULT_TEXT_DURATION));
}

/**
 * 添加默认文本：目标文本轨为空闲时插入；未指定轨时新建一条文本轨（覆盖层顶部）。
 * 同轨重叠拒绝，不做顺延或挤占；轨道类型不符返回 `track-kind`。
 */
export function addTextClip(
  data: TimelineNodeData,
  playhead: number,
  trackId: string | null = null,
  text = "Text",
): TimelineEditResult<{ data: TimelineNodeData; trackId: string; clipId: string }> {
  if (totalClipCount(data) >= TIMELINE_MAX_CLIPS) return fail("clip-limit");
  const requestedTick = quantizedTick(playhead, data.fps);
  if (!Number.isFinite(requestedTick) || requestedTick < 0) return fail("invalid-time");
  const durationTicks = defaultTextDurationTicks(data.fps);
  if (!isSubmittableTimelineText(text)) return fail("text-empty");

  let working = data;
  let targetTrackId = trackId;
  if (targetTrackId === null) {
    const existing = data.tracks.find((track) => track.kind === "text");
    if (existing) {
      targetTrackId = existing.id;
    } else {
      const added = addTimelineTrack(working, "text");
      if (!added.ok) return added;
      working = added.data;
      targetTrackId = [...working.tracks].reverse().find((track) => track.kind === "text")?.id ?? null;
      if (!targetTrackId) return fail("track-missing");
    }
  }
  const track = trackById(working, targetTrackId);
  if (!track) return fail("track-missing");
  if (track.kind !== "text") return fail("track-kind");
  if (textClipsOverlap(track.clips, requestedTick, requestedTick + durationTicks)) {
    return fail("overlap");
  }
  const clip = createTimelineTextClip(
    text,
    timelineSeconds(requestedTick),
    timelineSeconds(durationTicks),
    createTimelineTextStyle(working.height),
  );
  if (!clip) return fail("text-empty");
  const clips = [...track.clips, clip].sort(
    (a, b) => timelineTicks(a.start) - timelineTicks(b.start),
  );
  return {
    ok: true,
    data: replaceTrack(working, track.id, { ...track, clips }),
    trackId: track.id,
    clipId: clip.id,
  };
}

/**
 * 默认文本能否放到指定文本轨的落点：HTML5 拖放悬停时用它判断落到既有文本轨
 * 还是改用定位插入的新文本轨，与 `addTextClip` 共用同一时长与重叠规则。
 */
export function canPlaceTextClipAt(
  track: TimelineTextTrack,
  seconds: number,
  fps: TimelineFrameRate,
): boolean {
  const startTick = quantizedTick(seconds, fps);
  if (!Number.isFinite(startTick) || startTick < 0) return false;
  const durationTicks = defaultTextDurationTicks(fps);
  return !textClipsOverlap(track.clips, startTick, startTick + durationTicks);
}

/**
 * 修改文本内容与可选 ranges：规范化后必须可提交；不传 ranges 时按原有区间
 * 做替换重定位（插入扩展、删除裁剪），再交给统一归一化。
 */
export function setTextClipContent(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  content: string,
  ranges?: readonly TimelineTextRangeStyle[],
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "text") return fail("track-missing");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) return fail("track-missing");
  const text = normalizeTimelineText(content);
  if (text.trim().length === 0) return fail("text-empty");
  if (!isSubmittableTimelineText(text)) return fail("text-too-long");
  const nextRanges = normalizeTimelineTextRanges(
    text,
    clip.style,
    ranges ?? rebaseTimelineTextRanges(clip.text, text, clip.ranges),
  );
  const next = mapTextClip(data, trackId, clipId, (current) => {
    const updated: TimelineTextClip = { ...current, text };
    if (nextRanges.length > 0) updated.ranges = nextRanges;
    else delete updated.ranges;
    return updated;
  });
  return next ? { ok: true, data: next } : fail("track-missing");
}

/** 修改块级样式；选区中与块级样式相同的覆盖会被归一化删除。
 *  书写模式切换保持 inline/block 轴角色：显式盒尺寸交换，自动字段保持缺省。 */
export function setTextClipStyle(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  style: TimelineTextStyle,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "text") return fail("track-missing");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) return fail("track-missing");
  const ranges = normalizeTimelineTextRanges(clip.text, style, clip.ranges);
  const writingModeChanged = clip.style.writingMode !== style.writingMode;
  const next = mapTextClip(data, trackId, clipId, (current) => {
    const updated: TimelineTextClip = { ...current, style };
    if (ranges.length > 0) updated.ranges = ranges;
    else delete updated.ranges;
    if (writingModeChanged) {
      const boxWidth = current.boxHeight;
      const boxHeight = current.boxWidth;
      if (boxWidth === undefined) delete updated.boxWidth;
      else updated.boxWidth = boxWidth;
      if (boxHeight === undefined) delete updated.boxHeight;
      else updated.boxHeight = boxHeight;
    }
    return updated;
  });
  return next ? { ok: true, data: next } : fail("track-missing");
}

/**
 * 对 UTF-16 区间 [start, end) 应用样式覆盖；新样式覆盖区间内既有覆盖。
 * 无选区（start === end）由调用方写块级样式，这里拒绝。
 */
export function setTextRangeStyle(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  start: number,
  end: number,
  patch: Partial<TimelineTextStyle>,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "text") return fail("track-missing");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) return fail("track-missing");
  if (!Number.isFinite(start) || !Number.isFinite(end)) return fail("invalid-ranges");
  const rangeStart = Math.max(0, Math.min(clip.text.length, Math.round(start)));
  const rangeEnd = Math.max(0, Math.min(clip.text.length, Math.round(end)));
  if (rangeEnd <= rangeStart) return fail("invalid-ranges");
  const nextRanges = normalizeTimelineTextRanges(
    clip.text,
    clip.style,
    composeTextSelectionRanges(clip, rangeStart, rangeEnd, patch),
  );
  const next = mapTextClip(data, trackId, clipId, (current) => {
    const updated: TimelineTextClip = { ...current };
    if (nextRanges.length > 0) updated.ranges = nextRanges;
    else delete updated.ranges;
    return updated;
  });
  return next ? { ok: true, data: next } : fail("track-missing");
}

/** 区间替换/删除后重定位 ranges：公共前缀外的替换区按边界规则平移或裁剪。 */
function rebaseTimelineTextRanges(
  previousText: string,
  nextText: string,
  ranges: readonly TimelineTextRangeStyle[] | undefined,
): TimelineTextRangeStyle[] {
  if (!ranges || ranges.length === 0) return [];
  let prefix = 0;
  const maxPrefix = Math.min(previousText.length, nextText.length);
  while (prefix < maxPrefix && previousText[prefix] === nextText[prefix]) prefix += 1;
  let suffix = 0;
  const maxSuffix = Math.min(previousText.length - prefix, nextText.length - prefix);
  while (
    suffix < maxSuffix
    && previousText[previousText.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const replacedStart = prefix;
  const replacedEnd = previousText.length - suffix;
  const insertedEnd = nextText.length - suffix;
  const delta = nextText.length - previousText.length;
  // 纯插入：插入点紧贴区间右边界时，插入字符继承左侧（区间内）样式，区间随之扩展。
  const pureInsertion = replacedStart === replacedEnd && insertedEnd > replacedStart;
  return ranges.map((range) => {
    if (range.end <= replacedStart) {
      if (pureInsertion && range.end === replacedStart && range.start < range.end) {
        return { ...range, end: range.end + (insertedEnd - replacedStart) };
      }
      return { ...range };
    }
    if (range.start >= replacedEnd) {
      return { ...range, start: range.start + delta, end: range.end + delta };
    }
    const start = range.start <= replacedStart ? range.start : replacedStart;
    const end = range.end >= replacedEnd ? range.end + delta : insertedEnd;
    return { ...range, start, end };
  });
}

/** 把选区新样式与既有覆盖合成为按边界切分的规范区间。 */
function composeTextSelectionRanges(
  clip: TimelineTextClip,
  selectionStart: number,
  selectionEnd: number,
  patch: Partial<TimelineTextStyle>,
): TimelineTextRangeStyle[] {
  const boundaries = new Set<number>([0, clip.text.length, selectionStart, selectionEnd]);
  for (const range of clip.ranges ?? []) {
    boundaries.add(Math.max(0, Math.min(clip.text.length, range.start)));
    boundaries.add(Math.max(0, Math.min(clip.text.length, range.end)));
  }
  const ordered = [...boundaries].sort((a, b) => a - b);
  const result: TimelineTextRangeStyle[] = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const start = ordered[index - 1];
    const end = ordered[index];
    if (end <= start) continue;
    const existing = (clip.ranges ?? []).find((range) => start >= range.start && start < range.end)?.style ?? {};
    const selected = start >= selectionStart && end <= selectionEnd;
    const effective = { ...clip.style, ...existing, ...(selected ? patch : {}) };
    const diff = textStyleDiff(clip.style, effective);
    if (Object.keys(diff).length === 0) continue;
    result.push({ start, end, style: diff });
  }
  return result;
}

function textStyleDiff(
  base: TimelineTextStyle,
  style: TimelineTextStyle,
): Partial<TimelineTextStyle> {
  const diff: Partial<TimelineTextStyle> = {};
  for (const key of Object.keys(base) as (keyof TimelineTextStyle)[]) {
    if (base[key] !== style[key]) Object.assign(diff, { [key]: style[key] });
  }
  return diff;
}

/**
 * 单片段跨轨移动：既有轨走精确放置校验；新可视轨在同一提交内建轨并迁移，
 * 源轨清空时按空轨规则一并删除（10.24.3.5 / 10.24.4.1）。
 */
export function moveClipToTrack(
  data: TimelineNodeData,
  sourceTrackId: string,
  clipId: string,
  target: TimelineClipMoveTarget,
): TimelineEditResult {
  if (target.kind === "existing") {
    return moveClipToExistingTrack(data, sourceTrackId, clipId, target.trackId, target.placement);
  }
  const sourceTrack = trackById(data, sourceTrackId);
  if (!sourceTrack) return fail("track-missing");
  if (sourceTrack.kind !== target.trackType) return fail("track-kind");
  const added = addTimelineTrackAt(data, target.trackType, target.insertIndex);
  if (!added.ok) return added;
  return moveClipToExistingTrack(
    added.data,
    sourceTrackId,
    clipId,
    added.trackId,
    target.placement,
  );
}

/** 既有目标轨的单片段迁移；调用方负责目标轨存在性与新轨创建。 */
function moveClipToExistingTrack(
  data: TimelineNodeData,
  sourceTrackId: string,
  clipId: string,
  targetTrackId: string,
  placement: TimelineCrossTrackPlacement,
): TimelineEditResult {
  const sourceTrack = trackById(data, sourceTrackId);
  const targetTrack = trackById(data, targetTrackId);
  if (!sourceTrack || !targetTrack) return fail("track-missing");

  if (sourceTrack.kind === "video" && targetTrack.kind === "video") {
    if (placement.kind !== "video") return fail("invalid-time");
    // 主轨目标必须给插入下标；覆盖轨目标只按绝对起点放置，忽略缺省下标。
    // 显式传入的下标仍须合法，避免调用方携带越界值造成无声误用。
    const targetIndex = placement.targetIndex;
    if (targetIndex !== undefined && (!Number.isInteger(targetIndex) || targetIndex < 0)) {
      return fail("invalid-time");
    }
    const visualClip = sourceTrack.clips.find((candidate) => candidate.id === clipId);
    if (!visualClip) return fail("track-missing");
    if (sourceTrack.id === targetTrack.id) return { ok: true, data };
    const source = sourceById(data, visualClip.sourceId);
    if (!source || source.kind === "audio") return fail("source-missing");
    const durationTicks = clipDurationTicks(visualClip, source);
    const byId = sourceMap(data.sources);
    let nextSource = filterTrackClips(sourceTrack, (candidate) => candidate.id !== clipId);
    if (isPrimaryTrack(sourceTrack)) {
      nextSource = reflowPrimaryTrack(nextSource as TimelineVideoTrack, byId);
    }
    let next = replaceTrack(data, sourceTrackId, nextSource);

    if (targetTrack.role === "primary") {
      if (targetIndex === undefined || targetIndex > targetTrack.clips.length) {
        return fail("invalid-time");
      }
      const clips: TimelineVisualClip[] = [...targetTrack.clips];
      clips.splice(targetIndex, 0, { ...visualClip, start: 0 });
      next = replaceTrack(next, targetTrackId, reflowPrimaryTrack({ ...targetTrack, clips }, byId));
    } else {
      // 覆盖轨没有序列语义：按显式绝对起点放置，缺省沿用源片段原起点（规则 4.5）；
      // 显式落点按当前项目帧率量化，缺省沿用片段原 tick，避免无落点的跨轨移动改写起点。
      const requested = placement.start !== undefined
        ? quantizedTick(placement.start, data.fps)
        : timelineTicks(visualClip.start);
      if (!Number.isFinite(requested) || requested < 0) return fail("invalid-time");
      const clips = insertOverlayClip(targetTrack, visualClip, durationTicks, requested, byId);
      next = replaceTrack(next, targetTrackId, { ...targetTrack, clips });
    }
    return { ok: true, data: pruneEmptyTracks(next) };
  }

  if (sourceTrack.kind === "text" && targetTrack.kind === "text") {
    if (placement.kind !== "text") return fail("track-kind");
    const textClip = sourceTrack.clips.find((candidate) => candidate.id === clipId);
    if (!textClip) return fail("track-missing");
    if (sourceTrack.id === targetTrack.id) return { ok: true, data };
    if (!Number.isFinite(placement.start)) return fail("invalid-time");
    const startTick = quantizedTick(placement.start, data.fps);
    if (startTick < 0) return fail("invalid-time");
    const durationTicks = timelineTicks(textClip.duration);
    if (textClipsOverlap(targetTrack.clips, startTick, startTick + durationTicks)) {
      return fail("overlap");
    }
    const nextSource = filterTrackClips(sourceTrack, (candidate) => candidate.id !== clipId);
    const moved: TimelineTextClip = { ...textClip, start: timelineSeconds(startTick) };
    const clips = [...targetTrack.clips, moved].sort(
      (a, b) => timelineTicks(a.start) - timelineTicks(b.start),
    );
    return {
      ok: true,
      data: pruneEmptyTracks(
        replaceTrack(replaceTrack(data, sourceTrackId, nextSource), targetTrackId, {
          ...targetTrack,
          clips,
        }),
      ),
    };
  }

  if (sourceTrack.kind === "audio" && targetTrack.kind === "audio") {
    if (placement.kind !== "audio") return fail("track-kind");
    const audioClip = sourceTrack.clips.find((candidate) => candidate.id === clipId);
    if (!audioClip) return fail("track-missing");
    if (sourceTrack.id === targetTrack.id) return { ok: true, data };
    if (!Number.isFinite(placement.start)) return fail("invalid-time");
    const source = sourceById(data, audioClip.sourceId);
    if (!source || !isAudibleSource(source)) return fail("source-missing");
    const durationTicks = clipDurationTicks(audioClip, source);
    // 音频跨轨落点保持精确 tick，不按项目帧量化。
    const startTick = timelineTicks(placement.start);
    if (startTick < 0) return fail("invalid-time");
    if (clipsOverlap(targetTrack.clips, sourceMap(data.sources), startTick, startTick + durationTicks)) {
      return fail("overlap");
    }
    const nextSource = filterTrackClips(sourceTrack, (candidate) => candidate.id !== clipId);
    const moved: TimelineAudioClip = { ...audioClip, start: timelineSeconds(startTick) };
    const nextTarget: TimelineAudioTrack = { ...targetTrack, clips: [...targetTrack.clips, moved] };
    // 与视频跨轨一致：移出后源音频轨若清空，按空轨规则在同一提交内删除。
    return {
      ok: true,
      data: pruneEmptyTracks(
        replaceTrack(replaceTrack(data, sourceTrackId, nextSource), targetTrackId, nextTarget),
      ),
    };
  }

  return fail("track-kind");
}

/**
 * 整组跨轨/同轨移动（方案 A）：
 * - 先全量校验引用、同类轨、片段类型、组内偏移与落点；
 * - 主轨按统一插入下标连续写入并 reflow；覆盖轨按帧域绝对起点 + 组内偏移精确放置，
 *   音频按 tick 精确绝对起点 + 组内偏移写入，两者任一项重叠整组拒绝且不顺延既有片段；
 * - 一次返回新文档，空源轨只在成功后清理一次。
 */
export function moveClipsToTrack(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
  targetTrackId: string,
  placement: TimelineCrossTrackPlacement,
): TimelineEditResult {
  if (refs.length === 0) return { ok: true, data };
  const seen = new Set<string>();
  const members: Array<{ ref: TimelineClipRef; track: TimelineTrack; clip: TimelineAnyClip }> = [];
  for (const ref of refs) {
    const key = `${ref.trackId}\u0000${ref.clipId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const track = trackById(data, ref.trackId);
    const clip = track?.clips.find((candidate) => candidate.id === ref.clipId);
    if (!track || !clip) return fail("track-missing");
    members.push({ ref, track, clip });
  }
  if (members.length === 0) return { ok: true, data };

  const targetTrack = trackById(data, targetTrackId);
  if (!targetTrack) return fail("track-missing");
  const firstTrack = members[0].track;
  const kind = firstTrack.kind;
  const isVideo = kind === "video";
  const isText = kind === "text";
  const isAudio = kind === "audio";
  if (targetTrack.kind !== kind) return fail("track-kind");
  if (members.some((member) => member.track.kind !== kind)) return fail("track-kind");
  if (placement.kind !== (isVideo ? "video" : isText ? "text" : "audio")) {
    return fail("track-kind");
  }

  const byId = sourceMap(data.sources);
  const anchor = members[0];
  const durationOf = (clip: TimelineAnyClip): number | null => {
    if (!("sourceId" in clip)) return timelineTicks(clip.duration);
    const source = byId.get(clip.sourceId);
    if (!source) return null;
    if (isVideo ? source.kind === "audio" : !isAudibleSource(source)) return null;
    return clipDurationTicks(clip, source);
  };
  for (const member of members) {
    const duration = durationOf(member.clip);
    if (duration === null) return fail("source-missing");
    if (duration < 1) return fail("too-short");
  }
  const overlapOf = (
    clips: readonly TimelineAnyClip[],
    startTick: number,
    endTick: number,
    excludeClipId?: string,
    placedStarts?: ReadonlyMap<string, number>,
  ): boolean => isText
    ? textClipsOverlap(
        clips as readonly TimelineTextClip[],
        startTick,
        endTick,
        excludeClipId,
        placedStarts,
      )
    : clipsOverlap(
        clips as readonly TimelineClip[],
        byId,
        startTick,
        endTick,
        excludeClipId,
        placedStarts,
      );

  // 同轨移动保持既有单轨语义：主轨走索引换位，覆盖轨/音频走帧位移。
  if (members.every((member) => member.ref.trackId === targetTrackId)) {
    if (isVideo && targetTrack.kind === "video" && isPrimaryTrack(targetTrack)) {
      if (placement.kind !== "video") return fail("invalid-time");
      const targetIndex = placement.targetIndex;
      if (targetIndex === undefined || !Number.isInteger(targetIndex)) {
        return fail("invalid-time");
      }
      return moveClipsToIndex(data, members.map((member) => member.ref), targetIndex);
    }
    if (placement.start === undefined) return fail("invalid-time");
    const anchorTicks = timelineTicks(anchor.clip.start);
    const targetTicks = isAudio
      ? timelineTicks(placement.start)
      : quantizedTick(placement.start, data.fps);
    return moveClips(data, members.map((member) => member.ref), targetTicks - anchorTicks);
  }

  const anchorTicks = timelineTicks(anchor.clip.start);
  const offsets = members.map((member) => timelineTicks(member.clip.start) - anchorTicks);
  if (offsets.some((offset) => !Number.isFinite(offset))) return fail("invalid-time");

  // 先校验所有落点与重叠，全部合法后才构造结果文档。
  let targetTicks: number[];
  if (isVideo && targetTrack.kind === "video" && targetTrack.role === "primary") {
    if (placement.kind !== "video") return fail("invalid-time");
    const targetIndex = placement.targetIndex;
    if (targetIndex === undefined
      || !Number.isInteger(targetIndex)
      || targetIndex < 0
      || targetIndex > targetTrack.clips.length) return fail("invalid-time");
    // 主轨按序列插入，不检查绝对起点；reflow 后保持组内相对顺序与首尾相接。
    targetTicks = [];
  } else {
    const requested = placement.start;
    if (requested === undefined || !Number.isFinite(requested)) return fail("invalid-time");
    const requestedTick = isAudio
      ? timelineTicks(requested)
      : quantizedTick(requested, data.fps);
    if (!Number.isFinite(requestedTick) || requestedTick < 0) return fail("invalid-time");
    const finalTicks = offsets.map((offset) => requestedTick + offset);
    if (finalTicks.some((tick) => tick < 0)) return fail("invalid-time");
    targetTicks = finalTicks;
    // 落点型目标（覆盖轨与音频）要求精确放得下：成员与目标轨既有片段或其他成员
    // 重叠即整组拒绝，不得顺延既有片段（10.24.2.2 / 10.24.6.4.1）；主轨目标按
    // 序列插入并 reflow，不在此列。
    const movingIds = new Set(members.map((member) => member.ref.clipId));
    const existing = targetTrack.clips.filter((clip) => !movingIds.has(clip.id));
    const targetStartById = new Map(
      members.map((member, index) => [member.ref.clipId, targetTicks[index]]),
    );
    for (const [index, member] of members.entries()) {
      const durationTicks = durationOf(member.clip)!;
      const otherMoving = members
        .filter((candidate) => candidate.ref.clipId !== member.ref.clipId)
        .map((candidate) => candidate.clip);
      const start = targetTicks[index];
      if (overlapOf(existing, start, start + durationTicks)) return fail("overlap");
      if (overlapOf(
        otherMoving,
        start,
        start + durationTicks,
        undefined,
        targetStartById,
      )) return fail("overlap");
    }
  }

  const grouped = new Map<string, Set<string>>();
  for (const member of members) {
    const ids = grouped.get(member.ref.trackId) ?? new Set<string>();
    ids.add(member.ref.clipId);
    grouped.set(member.ref.trackId, ids);
  }
  let next = data;
  for (const [trackId, ids] of grouped) {
    const track = trackById(next, trackId);
    if (!track) return fail("track-missing");
    const clipped = filterTrackClips(track, (clip) => !ids.has(clip.id));
    const nextTrack = track.kind === "video" && isPrimaryTrack(track)
      ? reflowPrimaryTrack(clipped as TimelineVideoTrack, byId)
      : clipped;
    next = replaceTrack(next, trackId, nextTrack);
  }
  const currentTarget = trackById(next, targetTrackId);
  if (!currentTarget) return fail("track-missing");
  if (isVideo && currentTarget.kind === "video") {
    const visualMembers = members as Array<{
      ref: TimelineClipRef;
      track: TimelineTrack;
      clip: TimelineVisualClip;
    }>;
    if (currentTarget.role === "primary") {
      if (placement.kind !== "video") return fail("track-kind");
      const targetIndex = placement.targetIndex;
      if (targetIndex === undefined || !Number.isInteger(targetIndex)) {
        return fail("track-kind");
      }
      const clips = [...currentTarget.clips];
      clips.splice(targetIndex, 0, ...visualMembers.map((member) => ({
        ...member.clip,
        start: 0,
      })));
      next = replaceTrack(next, targetTrackId, reflowPrimaryTrack(
        { ...currentTarget, clips },
        byId,
      ));
    } else {
      // 覆盖轨按落点精确放置：重叠已在上方拒绝，既有片段保持绝对起点、不被顺延
      //（10.24.2.2 / 10.24.6.4.1），只把移动成员按起点排序写入。
      const inserted = visualMembers.map((member, index) => ({
        ...member.clip,
        start: timelineSeconds(targetTicks[index]),
      }));
      const clips = [...currentTarget.clips, ...inserted].sort(
        (a, b) => timelineTicks(a.start) - timelineTicks(b.start),
      );
      next = replaceTrack(next, targetTrackId, { ...currentTarget, clips });
    }
  } else if (!isVideo && currentTarget.kind === "audio") {
    if (placement.kind !== "audio") return fail("track-kind");
    const moved = members.map((member, index) => ({
      ...(member.clip as TimelineAudioClip),
      start: timelineSeconds(targetTicks[index]),
    }));
    const clips = [...currentTarget.clips, ...moved].sort(
      (a, b) => timelineTicks(a.start) - timelineTicks(b.start),
    );
    next = replaceTrack(next, targetTrackId, { ...currentTarget, clips });
  } else if (isText && currentTarget.kind === "text") {
    if (placement.kind !== "text") return fail("track-kind");
    const moved = members.map((member, index) => ({
      ...(member.clip as TimelineTextClip),
      start: timelineSeconds(targetTicks[index]),
    }));
    const clips = [...currentTarget.clips, ...moved].sort(
      (a, b) => timelineTicks(a.start) - timelineTicks(b.start),
    );
    next = replaceTrack(next, targetTrackId, { ...currentTarget, clips });
  } else {
    return fail("track-kind");
  }
  return { ok: true, data: pruneEmptyTracks(next) };
}

interface MoveGroupMember {
  ref: TimelineClipRef;
  clip: TimelineAnyClip;
  durationTicks: number;
  startTick: number;
  section: TimelineTrackKind;
  displayIndex: number;
  /** 来源层级单元：同一源轨且同一轨道区的成员共享一条目标轨 */
  layerKey: string;
}

/**
 * OpenCut 式移动组跨轨提交（G1–G8）：
 * - refs 与 anchorRef 冻结成员身份、时间偏移；同轨层级序以 refs 顺序为准；
 * - 现有轨模式按锚点相对显示位置在同类轨道区分配互不占用的目标轨；
 * - 新轨热区模式为锚点所在轨道区每个需要新位置的成员创建一条同类新轨，
 *   异区成员仍在既有同类轨区解析；
 * - 主轨按序列插入并 reflow，覆盖轨/音频按绝对落点 + 成员偏移；
 * - 组内与组外重叠独立校验，整组零提交；一次返回新文档与同序 targetRefs。
 *
 * 时间偏移由本操作从 `data` 冻结（而非 UI 传入）：UI 与提交必须共用同一权威
 * 草稿；由操作内部计算可避免 UI 快照与最新草稿不一致导致组内相对偏移漂移。
 */
export function moveMoveGroup(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
  anchorRef: TimelineClipRef,
  placement: TimelineMoveGroupPlacement,
): TimelineEditResult<TimelineMoveGroupResult> {
  if (refs.length === 0) return { ok: true, data, targetRefs: [] };
  if (!Number.isFinite(placement.start)) return fail("invalid-time");
  const targetTrackId = placement.targetTrackId;
  const newTrackKind = placement.newTrackKind;
  const newTrackInsertIndex = placement.newTrackInsertIndex;
  if ((targetTrackId === undefined) === (newTrackKind === undefined)) return fail("track-kind");

  const ordered = orderedTracks(data);
  const displayIndexOf = new Map(ordered.map((track, index) => [track.id, index]));
  const byId = sourceMap(data.sources);
  const seen = new Set<string>();
  const members: MoveGroupMember[] = [];
  for (const ref of refs) {
    const key = `${ref.trackId}\u0000${ref.clipId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const track = trackById(data, ref.trackId);
    const clip = track?.clips.find((candidate) => candidate.id === ref.clipId);
    if (!track || !clip) return fail("track-missing");
    let durationTicks: number;
    if (track.kind === "text") {
      durationTicks = timelineTicks((clip as TimelineTextClip).duration);
    } else {
      const source = byId.get((clip as TimelineClip).sourceId);
      if (!source) return fail("source-missing");
      if (track.kind === "video" ? source.kind === "audio" : !isAudibleSource(source)) {
        return fail("source-missing");
      }
      durationTicks = clipDurationTicks(clip as TimelineClip, source);
    }
    if (durationTicks < 1) return fail("too-short");
    const displayIndex = displayIndexOf.get(track.id);
    if (displayIndex === undefined) return fail("track-missing");
    members.push({
      ref,
      clip,
      durationTicks,
      startTick: track.kind === "video"
        ? trackClipLayouts(track as TimelineVideoTrack, byId).find((layout) => layout.clip.id === clip.id)?.startTick ?? timelineTicks(clip.start)
        : timelineTicks(clip.start),
      section: track.kind,
      displayIndex,
      layerKey: `${track.kind}\u0000${track.id}`,
    });
  }

  const anchorKey = `${anchorRef.trackId}\u0000${anchorRef.clipId}`;
  const anchorIndex = members.findIndex((member) =>
    `${member.ref.trackId}\u0000${member.ref.clipId}` === anchorKey);
  if (anchorIndex < 0) return fail("track-missing");
  const anchor = members[anchorIndex];
  const offsets = members.map((member) => member.startTick - anchor.startTick);
  if (offsets.some((offset) => !Number.isFinite(offset))) return fail("invalid-time");
  // 纯音频组使用 tick 域；含任一视频/文本成员的混合组整组按帧位移。
  const allAudio = members.every((member) => member.section === "audio");
  const anchorTick = allAudio
    ? timelineTicks(placement.start)
    : quantizedTick(placement.start, data.fps);
  if (!Number.isFinite(anchorTick) || anchorTick < 0) return fail("invalid-time");
  if (offsets.some((offset) => anchorTick + offset < 0)) return fail("invalid-time");

  const existingTargetTrack = targetTrackId === undefined ? undefined : trackById(data, targetTrackId);
  if (targetTrackId !== undefined && !existingTargetTrack) return fail("track-missing");
  if (existingTargetTrack && existingTargetTrack.kind !== anchor.section) return fail("track-kind");

  // G2：同一源轨且同一轨道区的成员归入同一个来源层级单元，共享一条目标轨；
  // 不同来源轨按显示序号保持相对层级。offset < 0 在锚点上方，> 0 在锚点下方。
  const layerOffsetOf = (member: MoveGroupMember): number =>
    member.layerKey === anchor.layerKey
      ? 0
      : displayIndexOf.get(member.ref.trackId)! - displayIndexOf.get(anchor.ref.trackId)!;
  const layerGroups = new Map<string, {
    key: string;
    member: MoveGroupMember;
    indices: number[];
    offset: number;
  }>();
  for (const [index, member] of members.entries()) {
    const existing = layerGroups.get(member.layerKey);
    if (existing) {
      existing.indices.push(index);
      continue;
    }
    layerGroups.set(member.layerKey, {
      key: member.layerKey,
      member,
      indices: [index],
      offset: layerOffsetOf(member),
    });
  }
  const orderedLayers = [...layerGroups.values()]
    .sort((a, b) => a.offset - b.offset || a.member.section.localeCompare(b.member.section) || a.indices[0] - b.indices[0]);
  const targetByMember = new Array<string | null>(members.length).fill(null);
  const occupied = new Set<string>();
  let document = data;

  if (targetTrackId !== undefined) {
    const anchorLayer = layerGroups.get(anchor.layerKey)!;
    for (const index of anchorLayer.indices) targetByMember[index] = targetTrackId;
    occupied.add(targetTrackId);
    const anchorTargetIndex = ordered.findIndex((track) => track.id === targetTrackId);
    // G3.2：上方来源层级单元从锚点目标轨向 UI 上方、下方单元向 UI 下方，
    // 逐条找最近的同类型未占用轨；同一单元内的成员共享该轨。
    const above = orderedLayers.filter((layer) =>
      layer.key !== anchor.layerKey && layer.offset < 0).reverse();
    const below = orderedLayers.filter((layer) =>
      layer.key !== anchor.layerKey && layer.offset > 0);
    const assignDirection = (layers: readonly (typeof orderedLayers)[number][], direction: -1 | 1) => {
      for (const layer of layers) {
        let chosen: string | null = null;
        for (let slot = anchorTargetIndex + direction;
          slot >= 0 && slot < ordered.length;
          slot += direction) {
          const track = ordered[slot];
          if (track.kind === layer.member.section && !occupied.has(track.id)) {
            chosen = track.id;
            break;
          }
        }
        if (!chosen) return fail("track-missing");
        occupied.add(chosen);
        for (const index of layer.indices) targetByMember[index] = chosen;
      }
      return null;
    };
    const failure = assignDirection(above, -1) ?? assignDirection(below, 1);
    if (failure) return failure;
  } else {
    // 新建轨：按锚点解析出的显示边界一次性插入一组新轨，保持成员相对显示顺序；
    // 可视轨按覆盖层边界、音频轨按音频区边界插入，异区成员仍落在既有同类轨区。
    const section = newTrackKind!;
    if (section !== anchor.section) return fail("track-kind");
    const handledSections = new Set<TimelineTrackKind>(
      section === "audio" ? ["audio"] : ["video", "text"],
    );
    if (section === "audio") {
      const audioStart = document.tracks.findIndex((track) => track.kind === "audio");
      const sectionStart = audioStart < 0 ? document.tracks.length : audioStart;
      const insertIndex = newTrackInsertIndex;
      if (insertIndex === undefined
        || !Number.isInteger(insertIndex)
        || insertIndex < sectionStart
        || insertIndex > document.tracks.length) {
        return fail("invalid-time");
      }
      const audioLayers = orderedLayers.filter((layer) => layer.member.section === "audio");
      const anchorLayerIndex = audioLayers.findIndex((layer) => layer.key === anchor.layerKey);
      if (anchorLayerIndex < 0) return fail("track-missing");
      // 锚点单元落在解析边界；其上方单元按显示顺序位于更高位置，
      // 上方空间不足时整块贴音频区顶部，保持连续块与组内相对顺序。
      const base = Math.max(sectionStart, insertIndex - anchorLayerIndex);
      const created = audioLayers.map((layer) => ({
        layer,
        track: createTimelineTrack("audio"),
      }));
      const tracks = [...document.tracks];
      tracks.splice(base, 0, ...created.map((entry) => entry.track));
      document = { ...document, tracks };
      for (const entry of created) {
        for (const index of entry.layer.indices) targetByMember[index] = entry.track.id;
      }
    } else {
      const insertIndex = newTrackInsertIndex;
      if (insertIndex === undefined || !Number.isInteger(insertIndex)) {
        return fail("invalid-time");
      }
      const primaryIndex = document.tracks.findIndex((track) => isPrimaryTrack(track));
      if (primaryIndex < 0) return fail("track-missing");
      if (insertIndex <= primaryIndex || insertIndex > document.tracks.length) {
        return fail("invalid-time");
      }
      const visualLayers = orderedLayers.filter((layer) => layer.member.section !== "audio");
      const anchorLayerIndex = visualLayers.findIndex((layer) => layer.key === anchor.layerKey);
      if (anchorLayerIndex < 0) return fail("track-missing");
      // 成员显示序号决定锚点新轨在整组新轨中的位置：上方单元在数组更高层，
      // 下方单元在更低层。空间不足时整体上移到主轨之后，保留组内相对顺序。
      const base = Math.max(
        primaryIndex + 1,
        insertIndex - (visualLayers.length - 1 - anchorLayerIndex),
      );
      if (base > document.tracks.length) return fail("invalid-time");
      const created = [...visualLayers].reverse().map((layer) => ({
        layer,
        track: createTimelineTrack(layer.member.section === "text" ? "text" : "video"),
      }));
      const tracks = [...document.tracks];
      tracks.splice(base, 0, ...created.map((entry) => entry.track));
      document = { ...document, tracks };
      for (const entry of created) {
        for (const index of entry.layer.indices) targetByMember[index] = entry.track.id;
      }
    }
    // 异区成员：从锚点源轨的全局显示位置按 offset 方向找最近的同类型未占用轨。
    // offset 为 0 时允许留在原轨（G3.6 无操作成员），但不占用其他成员的轨。
    const anchorDisplayIndex = displayIndexOf.get(anchor.ref.trackId)!;
    for (const layer of orderedLayers) {
      if (handledSections.has(layer.member.section)) continue;
      const ownSectionTracks = ordered.filter((track) => track.kind === layer.member.section);
      if (ownSectionTracks.length === 0) return fail("track-missing");
      let chosen: string | null = null;
      if (layer.offset === 0 && !occupied.has(layer.member.ref.trackId)) {
        chosen = layer.member.ref.trackId;
      } else {
        const direction = layer.offset < 0 ? -1 : 1;
        for (let slot = anchorDisplayIndex + direction;
          slot >= 0 && slot < ordered.length;
          slot += direction) {
          const track = ordered[slot];
          if (track.kind === layer.member.section && !occupied.has(track.id)) {
            chosen = track.id;
            break;
          }
        }
      }
      if (!chosen) return fail("track-missing");
      occupied.add(chosen);
      for (const index of layer.indices) targetByMember[index] = chosen;
    }
  }

  if (targetByMember.some((id) => id === null)) return fail("track-missing");
  const starts = members.map((_, index) => anchorTick + offsets[index]);
  const primaryInsert = new Map<string, number>();
  for (const [index, member] of members.entries()) {
    const trackId = targetByMember[index]!;
    const track = trackById(document, trackId);
    if (!track || track.kind !== member.section) return fail("track-kind");
    if (member.section === "video" && isPrimaryTrack(track)) {
      const index = placement.primaryTargetIndex ?? primaryTrackTargetIndex(
        track as TimelineVideoTrack,
        placement.start,
        byId,
      );
      if (!Number.isInteger(index) || index < 0 || index > track.clips.length) {
        return fail("invalid-time");
      }
      primaryInsert.set(trackId, index);
    }
  }

  // 独立校验每条目标轨：移除本组全部成员后，检查绝对落点与其他片段及
  // 同目标轨的组内成员冲突。
  const memberIds = new Set(members.map((member) => member.ref.clipId));
  const byTarget = new Map<string, number[]>();
  for (const [index, id] of targetByMember.entries()) {
    const list = byTarget.get(id!) ?? [];
    list.push(index);
    byTarget.set(id!, list);
  }
  for (const [trackId, indices] of byTarget) {
    const track = trackById(document, trackId)!;
    if (track.kind === "video" && isPrimaryTrack(track)) continue;
    for (const index of indices) {
      const member = members[index];
      const start = starts[index];
      const otherMembers = indices.filter((candidate) => candidate !== index).map((candidate) => members[candidate]);
      const placedStarts = new Map(
        indices.map((candidate) => [members[candidate].ref.clipId, starts[candidate]]),
      );
      // 所有源成员在写入前都会从各自来源轨移除，包括迁往其它目标轨的成员；
      // 只排除“目标为本轨”的成员会把即将离开本轨的旧片段仍当作占位，
      // 产生不存在的重叠或漏检本轨新位置的冲突。
      const remaining = track.clips.filter((clip) => !memberIds.has(clip.id));
      const overlap = (clips: readonly TimelineAnyClip[]): boolean => member.section === "text"
        ? textClipsOverlap(clips as readonly TimelineTextClip[], start, start + member.durationTicks)
        : clipsOverlap(
            clips as readonly TimelineClip[],
            byId,
            start,
            start + member.durationTicks,
          );
      if (overlap(remaining)) return fail("overlap");
      const movingOverlap = member.section === "text"
        ? textClipsOverlap(
            otherMembers.map((item) => item.clip) as readonly TimelineTextClip[],
            start,
            start + member.durationTicks,
            undefined,
            placedStarts,
          )
        : clipsOverlap(
            otherMembers.map((item) => item.clip) as readonly TimelineClip[],
            byId,
            start,
            start + member.durationTicks,
            undefined,
            placedStarts,
          );
      if (movingOverlap) return fail("overlap");
    }
  }

  // 一次移除所有来源成员，再按目标轨写入；空源轨在成功后统一清理一次。
  const grouped = new Map<string, Set<string>>();
  for (const member of members) {
    const ids = grouped.get(member.ref.trackId) ?? new Set<string>();
    ids.add(member.ref.clipId);
    grouped.set(member.ref.trackId, ids);
  }
  for (const [trackId, ids] of grouped) {
    const track = trackById(document, trackId);
    if (!track) return fail("track-missing");
    document = replaceTrack(document, trackId, filterTrackClips(track, (clip) => !ids.has(clip.id)));
  }
  const inserted = new Map<string, Array<{ clip: TimelineAnyClip; start: number; durationTicks: number }>>();
  for (const [index, member] of members.entries()) {
    const trackId = targetByMember[index]!;
    const list = inserted.get(trackId) ?? [];
    list.push({ clip: member.clip, start: starts[index], durationTicks: member.durationTicks });
    inserted.set(trackId, list);
  }
  for (const [trackId, list] of inserted) {
    const track = trackById(document, trackId);
    if (!track) return fail("track-missing");
    if (track.kind === "video") {
      const videoTrack = track as TimelineVideoTrack;
      if (isPrimaryTrack(videoTrack)) {
        const clips = [...videoTrack.clips];
        clips.splice(primaryInsert.get(trackId) ?? clips.length, 0,
          ...list.map(({ clip }) => ({ ...(clip as TimelineVisualClip), start: 0 })));
        document = replaceTrack(document, trackId, reflowPrimaryTrack({ ...videoTrack, clips }, byId));
      } else {
        const layouts = trackClipLayouts(videoTrack, byId);
        const candidates = [
          ...layouts.map((layout) => ({
            clip: layout.clip, startTick: layout.startTick, endTick: layout.endTick, priority: 1,
          })),
          ...list.map(({ clip, start, durationTicks }) => ({
            clip: clip as TimelineVisualClip, startTick: start, endTick: start + durationTicks, priority: 0,
          })),
        ].sort((a, b) => a.startTick - b.startTick || a.priority - b.priority || a.endTick - b.endTick);
        let cursor = 0;
        const clips = candidates.map((candidate) => {
          const startTick = Math.max(cursor, candidate.startTick);
          cursor = startTick + candidate.endTick - candidate.startTick;
          return { ...candidate.clip, start: timelineSeconds(startTick) };
        });
        document = replaceTrack(document, trackId, { ...videoTrack, clips });
      }
    } else if (track.kind === "audio") {
      const clips = [
        ...track.clips,
        ...list.map(({ clip, start }) => ({ ...(clip as TimelineAudioClip), start: timelineSeconds(start) })),
      ].sort((a, b) => timelineTicks(a.start) - timelineTicks(b.start));
      document = replaceTrack(document, trackId, { ...track, clips });
    } else {
      const clips = [
        ...track.clips,
        ...list.map(({ clip, start }) => ({
          ...(clip as unknown as TimelineTextClip),
          start: timelineSeconds(start),
        })),
      ].sort((a, b) => timelineTicks(a.start) - timelineTicks(b.start));
      document = replaceTrack(document, trackId, { ...track, clips });
    }
  }
  document = pruneEmptyTracks(reflowVisualClipTracks(document, byId));

  const locations = new Map<string, string>();
  for (const track of document.tracks) {
    for (const clip of track.clips) locations.set(clip.id, track.id);
  }
  const targetRefs = members.map((member) => {
    const trackId = locations.get(member.ref.clipId);
    return trackId ? { trackId, clipId: member.ref.clipId } : member.ref;
  });
  const changed = members.some((member, index) =>
    locations.get(member.ref.clipId) !== member.ref.trackId
    || starts[index] !== member.startTick);
  return { ok: true, data: changed ? document : data, targetRefs };
}

/**
 * 同轨自由移动：音频片段与覆盖轨视频片段都按绝对起点移动，无隐式时长上限；
 * 重叠返回错误供拖动显示无效态。主轨靠序列重排，不走本入口。
 */
export function moveClip(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  nextStart: number,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  if (track.kind === "video" && isPrimaryTrack(track)) return fail("track-kind");
  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) return fail("track-missing");

  if (track.kind === "text") {
    const textClip = clip as TimelineTextClip;
    const durationTicks = timelineTicks(textClip.duration);
    const requested = quantizedTick(nextStart, data.fps);
    if (!Number.isFinite(requested) || requested < 0) return fail("invalid-time");
    if (textClipsOverlap(track.clips, requested, requested + durationTicks, clipId)) {
      return fail("overlap");
    }
    const next = mapTextClip(data, trackId, clipId, (current) => ({
      ...current,
      start: timelineSeconds(requested),
    }));
    if (!next) return fail("track-missing");
    const moved = trackById(next, trackId);
    if (moved?.kind === "text") {
      const sorted = [...moved.clips].sort(
        (a, b) => timelineTicks(a.start) - timelineTicks(b.start),
      );
      const reordered = sorted.some((candidate, index) => candidate !== moved.clips[index]);
      if (reordered) return { ok: true, data: replaceTrack(next, trackId, { ...moved, clips: sorted }) };
    }
    return { ok: true, data: next };
  }

  const sourceClip = clip as TimelineClip;
  const source = sourceById(data, sourceClip.sourceId);
  if (!source) return fail("source-missing");
  if (track.kind === "video" ? source.kind === "audio" : !isAudibleSource(source)) {
    return fail("source-missing");
  }
  const durationTicks = clipDurationTicks(sourceClip, source);
  // 音频同轨落点保持精确 tick；覆盖轨视频仍按项目帧。
  const requested = track.kind === "audio"
    ? timelineTicks(nextStart)
    : quantizedTick(nextStart, data.fps);
  if (!Number.isFinite(requested) || requested < 0) return fail("invalid-time");
  if (clipsOverlap(track.clips, sourceMap(data.sources), requested, requested + durationTicks, clipId)) {
    return fail("overlap");
  }
  const next = track.kind === "audio"
    ? mapAudioClip(data, trackId, clipId, (current) => ({
        ...current,
        start: timelineSeconds(requested),
      }))
    : mapVisualClip(data, trackId, clipId, (current) => ({
        ...current,
        start: timelineSeconds(requested),
      }));
  if (!next) return fail("track-missing");
  if (track.kind === "video") {
    // 覆盖轨以「按起点升序」为解析与导出逐帧游标的前提；同轨移动可能跨过其他片段，
    // 松手后必须重排，禁止留下仅在本会话内可见的乱序文档。
    const moved = trackById(next, trackId);
    if (moved?.kind === "video") {
      const sorted = [...moved.clips].sort(
        (a, b) => timelineTicks(a.start) - timelineTicks(b.start),
      );
      const reordered = sorted.some((candidate, index) => candidate !== moved.clips[index]);
      if (reordered) return { ok: true, data: replaceTrack(next, trackId, { ...moved, clips: sorted }) };
    }
  }
  return { ok: true, data: next };
}

/**
 * 主轨片段换位：splice 后按新顺序从 0 重排补空。覆盖轨使用绝对起点，换位由跨轨移动入口处理。
 */
export function moveClipToIndex(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  targetIndex: number,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track || track.kind !== "video" || !isPrimaryTrack(track)) return fail("track-kind");
  const index = track.clips.findIndex((clip) => clip.id === clipId);
  if (index < 0) return fail("track-missing");
  if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= track.clips.length) {
    return fail("invalid-time");
  }
  if (targetIndex === index) return { ok: true, data };
  const clips = [...track.clips];
  const [clip] = clips.splice(index, 1);
  clips.splice(targetIndex, 0, clip);
  const reflowed = reflowPrimaryTrack({ ...track, clips }, sourceMap(data.sources));
  return { ok: true, data: replaceTrack(data, trackId, reflowed) };
}

/**
 * 裁剪片段：edge 为左/右把手，delta 为指针位移（秒，向右为正）。
 * - 主轨：无空隙序列，左裁剪只在向右拖动时改源内 in/out 并涟漪后续片段，向左拖动无操作；
 *   右裁剪只改源内 out，后续片段自动补空；
 * - 覆盖轨：左裁剪右边缘固定、起点跟随指针（视频同步改 in，图片改 out）；
 *   右裁剪只改源内 out，右界受同轨后一片段起点约束；
 * - 音频轨：左裁剪同步改 start，右裁剪受下一片段起点约束，无产品时长上限。
 */
export function trimClip(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  edge: "left" | "right",
  delta: number,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  const byId = sourceMap(data.sources);
  const minTicks = minClipTicks(data.fps);
  // 音频裁剪 delta 按 tick 精确换算；视频/图片/文本仍先取整帧。
  const deltaTicks = track.kind === "audio"
    ? timelineTicks(delta)
    : quantizedDeltaTicks(delta, data.fps);
  // 指针未移动时不重写源边界：rate ≠ 1 的派生时长与源跨度不是严格互逆，
  // 用「当前时长 × rate」回写可能产生 ±1 tick 的位移（规则 4.2 的容差只允许出现在真实拖动中）。
  if (deltaTicks === 0) return { ok: true, data };

  if (track.kind === "text") {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (!clip) return fail("track-missing");
    const startTick = timelineTicks(clip.start);
    const endTick = startTick + timelineTicks(clip.duration);
    if (edge === "left") {
      const previousEnd = track.clips.reduce((end, candidate) => {
        if (candidate.id === clipId) return end;
        const candidateEnd = timelineTicks(candidate.start) + timelineTicks(candidate.duration);
        return candidateEnd <= startTick ? Math.max(end, candidateEnd) : end;
      }, 0);
      if (endTick - minTicks < previousEnd) return fail("too-short");
      const nextStart = clamp(startTick + deltaTicks, previousEnd, endTick - minTicks);
      if (nextStart === startTick) return { ok: true, data };
      const next = mapTextClip(data, trackId, clipId, (current) => {
        const nextDuration = endTick - nextStart;
        const animations = shiftTimelineAnimationsLeft(
          current.animations,
          endTick - startTick,
          nextDuration,
        );
        return withClipAnimations({
          ...current,
          start: timelineSeconds(nextStart),
          duration: timelineSeconds(nextDuration),
        }, animations);
      });
      return next ? { ok: true, data: next } : fail("track-missing");
    }
    const nextStart = track.clips.reduce((start, candidate) => {
      if (candidate.id === clipId) return start;
      const candidateStart = timelineTicks(candidate.start);
      return candidateStart >= endTick ? Math.min(start, candidateStart) : start;
    }, Number.POSITIVE_INFINITY);
    const nextEnd = Math.min(endTick + deltaTicks, nextStart);
    if (nextEnd === endTick) return { ok: true, data };
    if (nextEnd - startTick < minTicks) return fail("too-short");
    const next = mapTextClip(data, trackId, clipId, (current) => {
      const nextDuration = nextEnd - startTick;
      const animations = trimTimelineAnimationsRight(
        current.animations,
        endTick - startTick,
        nextDuration,
      );
      return withClipAnimations({
        ...current,
        duration: timelineSeconds(nextDuration),
      }, animations);
    });
    return next ? { ok: true, data: next } : fail("track-missing");
  }

  if (track.kind === "video") {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (!clip) return fail("track-missing");
    const source = sourceById(data, clip.sourceId);
    if (!source || source.kind === "audio") return fail("source-missing");
    const layouts = trackClipLayouts(track, byId);
    const layout = layouts.find((candidate) => candidate.clip.id === clipId);
    if (!layout) return fail("source-missing");
    const curTicks = layout.durationTicks;
    const rate = clipRate(clip);
    const inTick = timelineTicks(clip.in);
    const outTick = timelineTicks(clip.out);
    const startTick = timelineTicks(clip.start);
    const primary = isPrimaryTrack(track);
    const endTick = startTick + curTicks;
    const sourceOutTick = source.kind === "image"
      ? Number.MAX_SAFE_INTEGER
      : timelineTicks(sourceUsableDuration(source));
    /** 统一写回被裁剪的可视片段：映射失败返回 track-missing，主轨写回后按顺序重排。 */
    const writeVisualClip = (
      update: (current: TimelineVisualClip) => TimelineVisualClip,
      reflow: boolean,
    ): TimelineEditResult => {
      const next = mapVisualClip(data, trackId, clipId, (current) => {
        const updated = update(current);
        if (!updated.animations) return updated;
        // 左边缘按旧/新时长平移关键帧（含向左扩展），右边缘只裁剪越界关键帧（规则 7.2）。
        const nextDuration = clipDurationTicks(updated, source);
        const animations = edge === "left"
          ? shiftTimelineAnimationsLeft(updated.animations, curTicks, nextDuration)
          : trimTimelineAnimationsRight(updated.animations, curTicks, nextDuration);
        return withClipAnimations(updated, animations);
      });
      if (!next) return fail("track-missing");
      return { ok: true, data: reflow ? reflowVisualClipTracks(next, byId) : next };
    };

    if (edge === "left") {
      if (primary) {
        // 主轨无空隙：左边缘不能脱离序列，只支持向右拖动缩短并涟漪后续片段；
        // 向左拖动保持无操作，禁止把时长加在尾部（10.29.3）。
        if (deltaTicks <= 0) return { ok: true, data };
        if (source.kind === "image") {
          const nextOut = clamp(outTick - deltaTicks, minTicks, outTick);
          if (nextOut === outTick) return { ok: true, data };
          return writeVisualClip((current) => ({ ...current, out: timelineSeconds(nextOut) }), true);
        }
        // 右边缘固定（主轨由序列决定），按新时间线时长反推源 in；只取整一次。
        const nextDurationTicks = clampClipDurationTicks(curTicks - deltaTicks, minTicks, curTicks);
        if (nextDurationTicks === null) return fail("too-short");
        const nextIn = outTick - sourceSpanForTimelineDuration(nextDurationTicks, rate);
        if (nextIn < 0 || nextIn >= outTick) return fail("too-short");
        if (nextIn === inTick) return { ok: true, data };
        return writeVisualClip((current) => ({ ...current, in: timelineSeconds(nextIn) }), true);
      }

      // 覆盖轨左裁剪：右边缘固定，起点跟随指针；图片改 out，视频同步改 in（10.29.3）。
      // 既有片段可能短于当前项目帧（改帧率后），左右边界交叉时拒绝而不是越过前一片段。
      const prevEnd = previousEndTick(track, byId, startTick);
      const lowerStart = Math.max(0, prevEnd);
      if (endTick - minTicks < lowerStart) return fail("too-short");
      if (source.kind === "image") {
        const nextStart = clamp(startTick + deltaTicks, lowerStart, endTick - minTicks);
        if (nextStart === startTick) return { ok: true, data };
        return writeVisualClip((current) => ({
          ...current,
          start: timelineSeconds(nextStart),
          out: timelineSeconds(endTick - nextStart),
        }), false);
      }
      // 下界：不早于轨道 0、前一片段终点，也不超过源内 in 回退到 0 的位置。
      // 右边缘固定，按新时间线时长反推源 in；只取整一次。
      const maxDurationBySource = maxTimelineDurationForSourceSpan(outTick, rate);
      const minStart = Math.max(0, prevEnd, endTick - maxDurationBySource);
      if (endTick - minTicks < minStart) return fail("too-short");
      const nextStart = clamp(
        startTick + deltaTicks,
        minStart,
        endTick - minTicks,
      );
      if (nextStart === startTick) return { ok: true, data };
      const nextDurationTicks = endTick - nextStart;
      const nextIn = outTick - sourceSpanForTimelineDuration(nextDurationTicks, rate);
      if (nextIn < 0 || nextIn >= outTick) return fail("too-short");
      return writeVisualClip((current) => ({
        ...current,
        start: timelineSeconds(nextStart),
        in: timelineSeconds(nextIn),
      }), false);
    }

    // 右界取当前片段终点之后的下一个同轨片段起点（tick 统一按帧比较）。
    const nextClipStart = primary
      ? Number.POSITIVE_INFINITY
      : nextClipStartTick(track.clips, endTick, clipId);
    const budget = primary ? Number.POSITIVE_INFINITY : Math.max(minTicks, nextClipStart - startTick);

    if (source.kind === "image") {
      const nextOut = clamp(
        outTick + deltaTicks,
        minTicks,
        Math.min(Math.max(budget, curTicks), sourceOutTick),
      );
      return writeVisualClip((current) => ({ ...current, out: timelineSeconds(nextOut) }), primary);
    }

    const maxDurationBySource = maxTimelineDurationForSourceSpan(sourceOutTick - inTick, rate);
    const maxDurationTicks = Math.min(maxDurationBySource, budget);
    const nextDurationTicks = clampClipDurationTicks(
      curTicks + deltaTicks,
      minTicks,
      maxDurationTicks,
    );
    if (nextDurationTicks === null) return fail("too-short");
    const nextOut = inTick + sourceSpanForTimelineDuration(nextDurationTicks, rate);
    if (nextOut <= inTick || nextOut > sourceOutTick) return fail("too-short");
    return writeVisualClip((current) => ({ ...current, out: timelineSeconds(nextOut) }), primary);
  }

  const clip = track.clips.find((candidate) => candidate.id === clipId);
  if (!clip) return fail("track-missing");
  const source = sourceById(data, clip.sourceId);
  if (!source || !isAudibleSource(source)) return fail("source-missing");

  const rate = clipRate(clip);
  const inTick = timelineTicks(clip.in);
  const outTick = timelineTicks(clip.out);
  const startTick = timelineTicks(clip.start);
  const endTick = startTick + clipDurationTicks(clip, source);
  const prevEnd = previousEndTick(track, byId, startTick);
  const nextStart = audioNextStartTick(track, byId, endTick);
  const maxSourceOut = timelineTicks(sourceUsableDuration(source));

  if (edge === "left") {
    // 右边缘固定；源 in ≥ 0 给出可增长上限，按新时间线时长反推源 in（只取整一次）。
    const maxDurationBySource = maxTimelineDurationForSourceSpan(outTick, rate);
    const nextDurationTicks = clampClipDurationTicks(
      endTick - (startTick + deltaTicks),
      minTicks,
      maxDurationBySource,
    );
    if (nextDurationTicks === null) return fail("too-short");
    const nextStartValue = endTick - nextDurationTicks;
    if (nextStartValue < 0 || nextStartValue < prevEnd) return fail("overlap");
    const nextIn = outTick - sourceSpanForTimelineDuration(nextDurationTicks, rate);
    if (nextIn < 0 || nextIn >= outTick) return fail("too-short");
    if (nextIn === inTick && nextStartValue === startTick) return { ok: true, data };
    const next = mapAudioClip(data, trackId, clipId, (current) => {
      const animations = shiftTimelineAnimationsLeft(
        current.animations,
        endTick - startTick,
        nextDurationTicks,
      );
      return withClipAnimations({
        ...current,
        in: timelineSeconds(nextIn),
        start: timelineSeconds(nextStartValue),
      }, animations);
    });
    return next ? { ok: true, data: next } : fail("track-missing");
  }

  // 左边缘固定；out 是源内时间，右边界按源时长钳制后再换算回时间线终点与后一片段比较。
  // 只比较 out 会漏掉 start > 0 时把终点推过 nextStart 的情况。
  const maxDurationBySource = maxTimelineDurationForSourceSpan(maxSourceOut - inTick, rate);
  const nextDurationTicks = clampClipDurationTicks(
    endTick - startTick + deltaTicks,
    minTicks,
    maxDurationBySource,
  );
  if (nextDurationTicks === null) return fail("too-short");
  const nextOut = inTick + sourceSpanForTimelineDuration(nextDurationTicks, rate);
  if (nextOut <= inTick || nextOut > maxSourceOut) return fail("too-short");
  if (startTick + nextDurationTicks > nextStart) return fail("overlap");
  const next = mapAudioClip(data, trackId, clipId, (current) => {
    const animations = trimTimelineAnimationsRight(
      current.animations,
      endTick - startTick,
      nextDurationTicks,
    );
    return withClipAnimations({
      ...current,
      out: timelineSeconds(nextOut),
    }, animations);
  });
  return next ? { ok: true, data: next } : fail("track-missing");
}

/** 在播放头处分割片段；任一侧不足 1 个项目帧或片段数已满时拒绝（规则 3.6） */
export function splitClip(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  playhead: number,
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  const index = track.clips.findIndex((clip) => clip.id === clipId);
  if (index < 0) return fail("track-missing");
  if (totalClipCount(data) >= TIMELINE_MAX_CLIPS) return fail("clip-limit");
  const minTicks = minClipTicks(data.fps);
  const splitTick = quantizedTick(playhead, data.fps);

  if (track.kind === "text") {
    const clip = track.clips[index];
    const startTick = timelineTicks(clip.start);
    const endTick = startTick + timelineTicks(clip.duration);
    if (splitTick <= startTick || splitTick >= endTick) return fail("invalid-time");
    const frontTicks = splitTick - startTick;
    const rearTicks = endTick - splitTick;
    if (frontTicks < minTicks || rearTicks < minTicks) return fail("too-short");
    const splitAnimations = splitTimelineAnimations(clip.animations, frontTicks);
    const front: TimelineTextClip = withClipAnimations(
      { ...clip, duration: timelineSeconds(frontTicks) },
      splitAnimations.left,
    );
    const rear: TimelineTextClip = withClipAnimations({
      ...clip,
      id: createTimelineId(),
      start: timelineSeconds(splitTick),
      duration: timelineSeconds(rearTicks),
    }, splitAnimations.right);
    const clips = [...track.clips];
    clips.splice(index, 1, front, rear);
    return { ok: true, data: replaceTrack(data, trackId, { ...track, clips }) };
  }

  if (track.kind === "video") {
    const clip = track.clips[index];
    const source = sourceById(data, clip.sourceId);
    if (!source || source.kind === "audio") return fail("source-missing");
    const layout = trackClipLayouts(track, sourceMap(data.sources)).find(
      (candidate) => candidate.clip.id === clipId,
    );
    if (!layout) return fail("source-missing");
    if (splitTick <= layout.startTick || splitTick >= layout.endTick) return fail("invalid-time");

    if (source.kind === "image") {
      const frontTicks = splitTick - layout.startTick;
      const rearTicks = layout.endTick - splitTick;
      if (frontTicks < minTicks || rearTicks < minTicks) return fail("too-short");
      const splitAnimations = splitTimelineAnimations(clip.animations, frontTicks);
      const front: TimelineVisualClip = withClipAnimations(
        { ...clip, out: timelineSeconds(frontTicks) },
        splitAnimations.left,
      );
      const rear: TimelineVisualClip = withClipAnimations({
        ...clip,
        id: createTimelineId(),
        start: timelineSeconds(splitTick),
        in: 0,
        out: timelineSeconds(rearTicks),
      }, splitAnimations.right);
      const clips = [...track.clips];
      clips.splice(index, 1, front, rear);
      return { ok: true, data: replaceTrack(data, trackId, { ...track, clips }) };
    }

    const rate = clipRate(clip);
    const inTick = timelineTicks(clip.in);
    const outTick = timelineTicks(clip.out);
    // 切点源 tick 只取整一次；两段源跨度守恒，后段起点取前段派生终点而不是播放头。
    const cutTick = inTick + Math.round((splitTick - layout.startTick) * rate);
    const frontTicks = Math.round((cutTick - inTick) / rate);
    const rearTicks = Math.round((outTick - cutTick) / rate);
    if (frontTicks < minTicks || rearTicks < minTicks) return fail("too-short");
    const rearStartTick = layout.startTick + frontTicks;
    const primary = isPrimaryTrack(track);
    if (!primary) {
      const nextStart = nextClipStartTick(track.clips, layout.endTick, clipId);
      if (rearStartTick + rearTicks > nextStart) return fail("overlap");
    }
    const splitAnimations = splitTimelineAnimations(clip.animations, frontTicks);
    const front: TimelineVisualClip = withClipAnimations(
      { ...clip, out: timelineSeconds(cutTick) },
      splitAnimations.left,
    );
    const rear: TimelineVisualClip = withClipAnimations({
      ...clip,
      id: createTimelineId(),
      start: timelineSeconds(rearStartTick),
      in: timelineSeconds(cutTick),
    }, splitAnimations.right);
    const clips = [...track.clips];
    clips.splice(index, 1, front, rear);
    const next = replaceTrack(data, trackId, { ...track, clips });
    return {
      ok: true,
      data: primary ? reflowVisualClipTracks(next, sourceMap(data.sources)) : next,
    };
  }

  const clip = track.clips[index];
  const source = sourceById(data, clip.sourceId);
  if (!source || !isAudibleSource(source)) return fail("source-missing");

  const startTick = timelineTicks(clip.start);
  const endTick = startTick + clipDurationTicks(clip, source);
  if (splitTick <= startTick || splitTick >= endTick) return fail("invalid-time");
  const rate = clipRate(clip);
  const inTick = timelineTicks(clip.in);
  const outTick = timelineTicks(clip.out);
  const cutTick = inTick + Math.round((splitTick - startTick) * rate);
  const frontTicks = Math.round((cutTick - inTick) / rate);
  const rearTicks = Math.round((outTick - cutTick) / rate);
  if (frontTicks < minTicks || rearTicks < minTicks) return fail("too-short");
  const rearStartTick = startTick + frontTicks;
  if (rearStartTick + rearTicks > nextClipStartTick(track.clips, endTick, clipId)) {
    return fail("overlap");
  }
  const splitAnimations = splitTimelineAnimations(clip.animations, frontTicks);
  const front: TimelineAudioClip = withClipAnimations(
    { ...clip, out: timelineSeconds(cutTick) },
    splitAnimations.left,
  );
  const rear: TimelineAudioClip = withClipAnimations({
    ...clip,
    id: createTimelineId(),
    in: timelineSeconds(cutTick),
    start: timelineSeconds(rearStartTick),
  }, splitAnimations.right);
  const clips = [...track.clips];
  clips.splice(index, 1, front, rear);
  return { ok: true, data: replaceTrack(data, trackId, { ...track, clips }) };
}

/**
 * 播放头剪切：保留播放头一侧、删除另一侧；语义等价于把对应裁剪把手移到播放头。
 * `left` 保留 `[playhead, end]`（删除左侧），`right` 保留 `[start, playhead]`（删除右侧）。
 * 复用 `trimClip` 的裁剪数学；剪辑点必须严格在片段内部，端点不能靠 `trimClip` 的钳制变成 1 帧。
 */
function cutClipToPlayhead(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  playhead: number,
  side: "left" | "right",
): TimelineEditResult {
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");

  let startTick: number;
  let endTick: number;
  if (track.kind === "video") {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (!clip) return fail("track-missing");
    const source = sourceById(data, clip.sourceId);
    if (!source || source.kind === "audio") return fail("source-missing");
    const layout = trackClipLayouts(track, sourceMap(data.sources)).find(
      (candidate) => candidate.clip.id === clipId,
    );
    if (!layout) return fail("source-missing");
    startTick = layout.startTick;
    endTick = layout.endTick;
  } else if (track.kind === "text") {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (!clip) return fail("track-missing");
    startTick = timelineTicks(clip.start);
    endTick = startTick + timelineTicks(clip.duration);
  } else {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (!clip) return fail("track-missing");
    const source = sourceById(data, clip.sourceId);
    if (!source || !isAudibleSource(source)) return fail("source-missing");
    startTick = timelineTicks(clip.start);
    endTick = startTick + clipDurationTicks(clip, source);
  }

  const cutTick = quantizedTick(playhead, data.fps);
  if (cutTick <= startTick || cutTick >= endTick) return fail("invalid-time");
  const retainedTicks = side === "left" ? endTick - cutTick : cutTick - startTick;
  if (retainedTicks < minClipTicks(data.fps)) return fail("too-short");

  const delta = timelineSeconds(
    side === "left" ? cutTick - startTick : cutTick - endTick,
  );
  return trimClip(data, trackId, clipId, side, delta);
}

/** 左切：删除播放头左侧，保留 `[playhead, end]`；clip id、选区与片段数不变 */
export function cutClipLeft(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  playhead: number,
): TimelineEditResult {
  return cutClipToPlayhead(data, trackId, clipId, playhead, "left");
}

/** 右切：删除播放头右侧，保留 `[start, playhead]`；clip id、选区与片段数不变 */
export function cutClipRight(
  data: TimelineNodeData,
  trackId: string,
  clipId: string,
  playhead: number,
): TimelineEditResult {
  return cutClipToPlayhead(data, trackId, clipId, playhead, "right");
}

export function deleteClip(data: TimelineNodeData, trackId: string, clipId: string): TimelineEditResult {
  return deleteClips(data, [{ trackId, clipId }]);
}

/**
 * 一次删除多个片段：先校验全部引用，再按轨道统一过滤/reflow/prune。
 * 任一引用无效则整组零提交，禁止在 UI 层循环调用 deleteClip 制造多步历史。
 */
export function deleteClips(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
): TimelineEditResult {
  if (refs.length === 0) return { ok: true, data };
  const grouped = new Map<string, Set<string>>();
  for (const ref of refs) {
    const track = trackById(data, ref.trackId);
    if (!track || !track.clips.some((clip) => clip.id === ref.clipId)) return fail("track-missing");
    const ids = grouped.get(ref.trackId) ?? new Set<string>();
    ids.add(ref.clipId);
    grouped.set(ref.trackId, ids);
  }
  const byId = sourceMap(data.sources);
  let next = data;
  for (const [trackId, ids] of grouped) {
    const track = trackById(next, trackId);
    if (!track) return fail("track-missing");
    const clipped = filterTrackClips(track, (clip) => !ids.has(clip.id));
    const nextTrack = track.kind === "video" && isPrimaryTrack(track)
      ? reflowPrimaryTrack(clipped as TimelineVideoTrack, byId)
      : clipped;
    next = replaceTrack(next, trackId, nextTrack);
  }
  return { ok: true, data: pruneEmptyTracks(next) };
}

/**
 * 主轨多选整体换位：被选片段保持原顺序整体插入到 `insertAt`，
 * 序列从 0 重排补空；一次调用只返回一份文档。
 */
export function moveClipsToIndex(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
  insertAt: number,
): TimelineEditResult {
  if (refs.length === 0) return { ok: true, data };
  if (!Number.isInteger(insertAt) || insertAt < 0) return fail("invalid-time");
  const grouped = new Map<string, Set<string>>();
  for (const ref of refs) {
    const track = trackById(data, ref.trackId);
    if (!track || !track.clips.some((clip) => clip.id === ref.clipId)) return fail("track-missing");
    const ids = grouped.get(ref.trackId) ?? new Set<string>();
    ids.add(ref.clipId);
    grouped.set(ref.trackId, ids);
  }
  if (grouped.size !== 1) return fail("track-kind");
  const [trackId, selectedIds] = [...grouped][0];
  const track = trackById(data, trackId);
  if (!track || track.kind !== "video" || !isPrimaryTrack(track)) return fail("track-kind");
  if (insertAt > track.clips.length - selectedIds.size) return fail("invalid-time");
  const rest = track.clips.filter((clip) => !selectedIds.has(clip.id));
  const ordered = [...rest];
  ordered.splice(insertAt, 0, ...track.clips.filter((clip) => selectedIds.has(clip.id)));
  return {
    ok: true,
    data: replaceTrack(data, trackId, reflowPrimaryTrack(
      { ...track, clips: ordered },
      sourceMap(data.sources),
    )),
  };
}

/**
 * 同轨多选整体平移（多选 Spec 2.4–2.5）：
 * - 主轨按索引整体搬移，序列首尾相接不变量不变；
 * - 覆盖轨/音频轨按帧量化起点整体平移，任一项重叠则整组拒绝；
 * - 跨轨引用、部分失败均整组零提交，一次调用只返回一份文档。
 */
export function moveClips(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
  deltaTicks: number,
): TimelineEditResult {
  if (refs.length === 0) return { ok: true, data };
  if (!Number.isInteger(deltaTicks)) return fail("invalid-time");
  const grouped = new Map<string, Set<string>>();
  for (const ref of refs) {
    const track = trackById(data, ref.trackId);
    if (!track || !track.clips.some((clip) => clip.id === ref.clipId)) return fail("track-missing");
    const ids = grouped.get(ref.trackId) ?? new Set<string>();
    ids.add(ref.clipId);
    grouped.set(ref.trackId, ids);
  }
  // 批量移动只允许同一条轨道；跨轨仍由 moveClipToTrack 的单片段语义负责。
  if (grouped.size !== 1) return fail("track-kind");
  const [trackId, selectedIds] = [...grouped][0];
  const track = trackById(data, trackId);
  if (!track) return fail("track-missing");
  const sources = sourceMap(data.sources);
  if (track.kind === "video" && isPrimaryTrack(track)) return fail("track-kind");

  if (track.kind === "text") {
    const moving = track.clips.filter((clip) => selectedIds.has(clip.id));
    const movingIds = new Set(moving.map((clip) => clip.id));
    const staticClips = track.clips.filter((clip) => !movingIds.has(clip.id));
    const starts = new Map<string, number>();
    for (const clip of moving) {
      const nextStart = timelineTicks(clip.start) + deltaTicks;
      if (nextStart < 0) return fail("invalid-time");
      if (textClipsOverlap(
        staticClips,
        nextStart,
        nextStart + timelineTicks(clip.duration),
      )) return fail("overlap");
      starts.set(clip.id, nextStart);
    }
    const clips = track.clips.map((clip) => {
      const nextStart = starts.get(clip.id);
      return nextStart === undefined ? clip : { ...clip, start: timelineSeconds(nextStart) };
    }).sort((a, b) => timelineTicks(a.start) - timelineTicks(b.start));
    return { ok: true, data: replaceTrack(data, trackId, { ...track, clips }) };
  }

  const moving = track.clips.filter((clip) => selectedIds.has(clip.id));
  const starts = new Map<string, number>();
  for (const clip of moving) {
    const source = sources.get(clip.sourceId);
    if (!source) return fail("source-missing");
    const nextStart = timelineTicks(clip.start) + deltaTicks;
    if (nextStart < 0) return fail("invalid-time");
    const movingIds = new Set(moving.map((candidate) => candidate.id));
    const staticClips = track.clips.filter((candidate) => !movingIds.has(candidate.id));
    if (clipsOverlap(
      staticClips,
      sources,
      nextStart,
      nextStart + clipDurationTicks(clip, source),
    )) return fail("overlap");
    starts.set(clip.id, nextStart);
  }
  const shifted = <T extends TimelineClip>(clip: T): T => {
    const nextStart = starts.get(clip.id);
    return nextStart === undefined ? clip : { ...clip, start: timelineSeconds(nextStart) };
  };
  if (track.kind === "video") {
    const clips = track.clips.map(shifted);
    clips.sort((a, b) => timelineTicks(a.start) - timelineTicks(b.start));
    return { ok: true, data: replaceTrack(data, trackId, { ...track, clips }) };
  }
  return {
    ok: true,
    data: replaceTrack(data, trackId, { ...track, clips: track.clips.map(shifted) }),
  };
}

/** 行内整组移动的提交参数：非主轨成员统一位移，主轨成员按插入下标换位。 */
export interface TimelineRowGroupMove {
  /** 非主轨成员的统一时间位移（tick）。 */
  readonly deltaTicks: number;
  /** 每个包含选中片段的主视频轨都必须给出目标插入下标。 */
  readonly primaryTargets: readonly { trackId: string; targetIndex: number }[];
}

/**
 * 行内整组移动（多选 Spec 2.3 / R7）：选区可以横跨文本、视频、音频轨道。
 * - 非主轨成员按同一帧位移平移，逐轨复用 `moveClips` 的重叠/下界校验；
 * - 主轨成员以调用方按邻段中点解析出的插入下标换位并 reflow，序列不变量不变；
 * - 任一轨校验失败整组零提交，成功时只返回一份最终文档。
 *
 * 跨轨成员的相对时间偏移由统一位移保持一致；主轨成员的最终位置由序列
 * 顺序决定，不能按时间平移。
 */
export function moveRowGroup(
  data: TimelineNodeData,
  refs: readonly TimelineClipRef[],
  move: TimelineRowGroupMove,
): TimelineEditResult {
  if (refs.length === 0) return { ok: true, data };
  if (!Number.isInteger(move.deltaTicks)) return fail("invalid-time");
  const grouped = new Map<string, Set<string>>();
  for (const ref of refs) {
    const track = trackById(data, ref.trackId);
    if (!track || !track.clips.some((clip) => clip.id === ref.clipId)) {
      return fail("track-missing");
    }
    const ids = grouped.get(ref.trackId) ?? new Set<string>();
    ids.add(ref.clipId);
    grouped.set(ref.trackId, ids);
  }
  const targets = new Map<string, number>();
  for (const target of move.primaryTargets) {
    if (targets.has(target.trackId)) return fail("invalid-time");
    targets.set(target.trackId, target.targetIndex);
  }
  for (const trackId of targets.keys()) {
    if (!grouped.has(trackId)) return fail("track-missing");
  }
  let next = data;
  for (const [trackId, ids] of grouped) {
    const track = trackById(next, trackId);
    if (!track) return fail("track-missing");
    const trackRefs = [...ids].map((clipId) => ({ trackId, clipId }));
    const targetIndex = targets.get(trackId);
    if (track.kind === "video" && isPrimaryTrack(track)) {
      // 主轨片段不能按时间平移，必须由调用方给出插入下标。
      if (targetIndex === undefined) return fail("track-kind");
      const result = moveClipsToIndex(next, trackRefs, targetIndex);
      if (!result.ok) return result;
      next = result.data;
      continue;
    }
    if (targetIndex !== undefined) return fail("track-kind");
    const result = moveClips(next, trackRefs, move.deltaTicks);
    if (!result.ok) return result;
    next = result.data;
  }
  return { ok: true, data: next };
}

/** 移出素材箱：同时删除所有引用该素材的片段；主轨自动补空，空覆盖轨自动删除 */
export function removeSource(data: TimelineNodeData, sourceId: string): TimelineNodeData {
  const byId = sourceMap(data.sources);
  const tracks = data.tracks.map((track) => {
    if (track.kind === "text") return track;
    const filtered = filterTrackClips(
      track,
      (clip) => (clip as TimelineClip).sourceId !== sourceId,
    );
    return track.kind === "video" && isPrimaryTrack(track)
      ? reflowPrimaryTrack(filtered as TimelineVideoTrack, byId)
      : filtered;
  });
  return pruneEmptyTracks({
    ...data,
    sources: data.sources.filter((source) => source.id !== sourceId),
    tracks,
  });
}
