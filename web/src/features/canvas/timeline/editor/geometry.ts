/**
 * 时间线编辑器几何与时间换算（纯函数）。
 *
 * 时间轴手动缩放 20–200 px/s，默认 24 px/s；适配独立放宽到 4–200 px/s（10.12）。
 * 移动/裁剪落点按片段时间域量化：视频/图片/文本为 1/fps，音频为 1/120000 秒的整数 tick
 * （`specs/canvas/timeline/canvas-timeline-audio-time-precision.md`）。8 CSS px 吸附用于覆盖轨/音频/新建轨的移动落点与音频裁剪边
 * （吸附到 0、播放头与其它片段首尾）；移动同时比较片段起点和终点，
 * 命中时返回参考线目标（10.11.3.10）。主轨序列重排与可视裁剪不使用时间吸附。
 * 拖动期间的有效跨度不在这里计算：移动/裁剪落点只做 0 下界，上界由调用方按
 * `specs/canvas/timeline/canvas-timeline-model-revision.md` 1.9 的有效跨度与候选终点扩展。
 * 标尺按缩放切换秒/帧刻度，保证标签间距不小于 60px，且只为不超过有效跨度的位置生成刻度。
 *
 * 内容坐标含左右各 12px gutter：时间 0 在 x=12，时间跨度终点在 x=12+跨度×px/s；
 * gutter 容纳首尾裁剪把手，不参与时间量化（model-revision 第 5 节）。
 */
import {
  anyClipDuration,
  clipDuration,
  frameRateToNumber,
  quantizeFrame,
  type TimelineAnyClip,
  type TimelineClip,
  type TimelineClipRef,
  type TimelineFrameRate,
  timelineLayout,
  type TimelineNodeData,
  timelineSeconds,
  type TimelineSource,
  timelineTicks,
  type TimelineTrackKind,
} from "@/features/canvas/timeline/model";

export const TIMELINE_MIN_PX_PER_SECOND = 20;
export const TIMELINE_MAX_PX_PER_SECOND = 200;
export const TIMELINE_DEFAULT_PX_PER_SECOND = 24;
export const TIMELINE_FIT_MIN_PX_PER_SECOND = 4;
const TIMELINE_FIT_PADDING_PX = 24;
const TIMELINE_FOLLOW_EDGE_PX = 24;
const TIMELINE_SEEK_MARGIN_PX = 24;
export const TIMELINE_TRACK_HEIGHT = 64;
/**
 * 文本轨片段高度对齐 OpenCut（25px）：文本片段是紧凑的单行标签，
 * 不需要视频/音频轨的高度；行盒仍为片段高 + 6px 间距。
 */
export const TIMELINE_TEXT_TRACK_HEIGHT = 25;
/** 音频轨片段高度对齐 OpenCut（50px）；名称条 20px + 波形/音量区 30px。 */
export const TIMELINE_AUDIO_TRACK_HEIGHT = 50;
export const TIMELINE_TRACK_GAP = 6;
/** 视频轨道行盒高：片段 64px + 上下各 3px 留白（行盒相邻无外边距）。 */
export const TIMELINE_TRACK_ROW_HEIGHT = TIMELINE_TRACK_HEIGHT + TIMELINE_TRACK_GAP;
/** 片段在行盒内的纵向内缩：上下各 3px，片段在行内上下居中。 */
export const TIMELINE_TRACK_INSET_Y = TIMELINE_TRACK_GAP / 2;

/** 轨道片段高度：文本 25px、音频 50px（均对齐 OpenCut），视频保持 64px。 */
export function timelineTrackHeight(kind: TimelineTrackKind): number {
  if (kind === "text") return TIMELINE_TEXT_TRACK_HEIGHT;
  if (kind === "audio") return TIMELINE_AUDIO_TRACK_HEIGHT;
  return TIMELINE_TRACK_HEIGHT;
}

/** 轨道行盒高：片段高 + 上下各 3px 留白。 */
export function timelineTrackRowHeight(kind: TimelineTrackKind): number {
  return timelineTrackHeight(kind) + TIMELINE_TRACK_GAP;
}
export const TIMELINE_RULER_HEIGHT = 28;
const TIMELINE_SNAP_THRESHOLD_PX = 8;
/** 左右时间轴 gutter：容纳首尾裁剪把手，不写入文档、不参与时间量化。 */
export const TIMELINE_GUTTER_PX = 12;

/** 编辑器布局：顶栏、分隔条、轨道工具栏、轨道头与面板尺寸（规则 10.3/10.4） */
export const TIMELINE_HEADER_HEIGHT = 48;
/** 分隔条布局轨道厚度；可见线固定 1px，由 `components/ui/resizable` 的 `before` 绘制，命中区不占布局。 */
export const TIMELINE_SPLITTER_SIZE = 6;
export const TIMELINE_TOOLBAR_HEIGHT = 36;
export const TIMELINE_TRACK_HEADER_WIDTH = 100;
/** 两侧面板共用默认/最大宽度；字符串避免 v4 把数字按百分比处理。 */
export const TIMELINE_SIDE_PANEL_DEFAULT_SIZE = "280px";
/** 资产栏最小宽度。 */
export const TIMELINE_ASSET_PANEL_MIN_SIZE = "240px";
/** 检查器最小宽度：字段内重置需要给数值留出空间，不能沿用资产栏的 240px。 */
export const TIMELINE_INSPECTOR_MIN_SIZE = "280px";
export const TIMELINE_SIDE_PANEL_MAX_SIZE = "360px";
export const TIMELINE_SCROLLBAR_FALLBACK_HEIGHT = 6;
const TIMELINE_MIN_HEIGHT = 200;
const TIMELINE_MIN_VIEWPORT_RATIO = 0.4;
const TIMELINE_MAX_VIEWPORT_RATIO = 0.6;

/** 自动高度：分隔条 + 轨道工具栏 + 标尺 + 全部轨道行盒 + 实测横向滚动条 */
export function autoTimelineHeight(
  trackKinds: readonly TimelineTrackKind[],
  scrollbarHeight: number,
): number {
  return (
    TIMELINE_SPLITTER_SIZE +
    TIMELINE_TOOLBAR_HEIGHT +
    TIMELINE_RULER_HEIGHT +
    trackKinds.reduce((sum, kind) => sum + timelineTrackRowHeight(kind), 0) +
    Math.max(0, scrollbarHeight)
  );
}

export interface TimelineHeightBounds {
  min: number;
  max: number;
}

/** 拖拽边界：下限 min(200px, 40vh)，上限 max(下限, 60vh) */
export function timelineHeightBounds(viewportHeight: number): TimelineHeightBounds {
  const min = Math.min(TIMELINE_MIN_HEIGHT, Math.max(0, viewportHeight) * TIMELINE_MIN_VIEWPORT_RATIO);
  const max = Math.max(min, Math.max(0, viewportHeight) * TIMELINE_MAX_VIEWPORT_RATIO);
  return { min, max };
}

export function clampTimelineHeight(height: number, viewportHeight: number): number {
  const { min, max } = timelineHeightBounds(viewportHeight);
  return Math.min(Math.max(height, min), max);
}

/** 派生时间跨度：文档内片段的实际终点；空文档为 0，不使用固定最小秒数（model-revision 1.5）。 */
export function timelineSpanSeconds(data: TimelineNodeData): number {
  return Math.max(0, timelineSeconds(timelineLayout(data).durationTicks));
}

/**
 * 泳道可视跨度：扣除左右 gutter 后，当前泳道宽度在 `pxPerSecond` 下可见的时间。
 * 它是渲染/交互参数，不是文档内容时长；调用方与文档终点、拖动候选终点取较大者。
 */
export function timelineVisibleSpanSeconds(laneWidth: number, pxPerSecond: number): number {
  if (!Number.isFinite(laneWidth) || !Number.isFinite(pxPerSecond)) return 0;
  if (laneWidth <= TIMELINE_GUTTER_PX * 2 || pxPerSecond <= 0) return 0;
  return (laneWidth - TIMELINE_GUTTER_PX * 2) / pxPerSecond;
}

/** 时间钳制在 [0, 派生跨度]，gutter 换算先于钳制（gutter 内不产生负时间/越界落点）。 */
export function clampSeconds(seconds: number, spanSeconds: number): number {
  if (!Number.isFinite(seconds) || !Number.isFinite(spanSeconds)) return 0;
  return Math.min(Math.max(seconds, 0), Math.max(0, spanSeconds));
}

/** 片段渲染宽度（px）：片段根与选中把手共用同一表达式，最小 2px。 */
export function clipWidthPx(
  clip: TimelineClip,
  source: TimelineSource | undefined,
  pxPerSecond: number,
): number {
  if (!source || !Number.isFinite(pxPerSecond)) return 2;
  return Math.max(2, clipDuration(clip, source) * pxPerSecond);
}

/** 任意片段（含文本）的渲染宽度；文本时长直接持久化在片段上。 */
export function timelineClipWidthPx(
  clip: TimelineAnyClip,
  source: TimelineSource | undefined,
  pxPerSecond: number,
): number {
  if (!Number.isFinite(pxPerSecond)) return 2;
  return Math.max(2, anyClipDuration(clip, source) * pxPerSecond);
}

/** 选中把手命中条带宽度（px）：紧贴片段外侧，可见条在条带内居中（10.24.6.2.5）。 */
export const TIMELINE_TRIM_HANDLE_HIT_WIDTH = 8;

/**
 * 选中片段左右把手命中条带的 left：左手柄紧贴片段左缘外侧，右手柄紧贴右缘外侧；
 * 时间 0/末端不钳制到片段内侧，边界把手由左右 gutter 容纳（model-revision 5.4）。
 */
export function trimHandleLefts(
  clipLeft: number,
  clipWidth: number,
): { left: number; right: number } {
  return {
    left: clipLeft - TIMELINE_TRIM_HANDLE_HIT_WIDTH,
    right: clipLeft + clipWidth,
  };
}

/**
 * 指针横坐标 → 内容层时间，只应用 0 下界与时间域量化。
 * 素材箱拖入覆盖轨/音频轨/新建轨的绝对起点目标可越过已提交跨度，
 * 上界由拖动期间有效跨度承担（model-revision 1.9）；主轨插入仍由调用方钳制到已提交跨度。
 * `domain` 跟随目标片段类型：音频为整数 tick，视频/图片/文本为项目帧。
 */
export function unclampedSecondsFromClientX(
  clientX: number,
  contentLeft: number | null,
  pxPerSecond: number,
  fps: TimelineFrameRate,
  domain: TimelineTimeDomain = "frame",
): number | null {
  if (contentLeft === null || pxPerSecond <= 0 || !Number.isFinite(clientX)) return null;
  return quantizeDomainSeconds(
    Math.max(0, (clientX - contentLeft - TIMELINE_GUTTER_PX) / pxPerSecond),
    fps,
    domain,
  );
}

/**
 * 指针横坐标 → 内容层时间：播放头定位与主轨素材箱插入共用。
 * 内容层左边界已包含横向滚动偏移；时间 0 位于左 gutter 之后。
 */
export function secondsFromClientX(
  clientX: number,
  contentLeft: number | null,
  pxPerSecond: number,
  spanSeconds: number,
  fps: TimelineFrameRate,
): number | null {
  const seconds = unclampedSecondsFromClientX(clientX, contentLeft, pxPerSecond, fps);
  return seconds === null ? null : clampSeconds(seconds, spanSeconds);
}

export interface TimelineTrackRowRect {
  trackId: string;
  top: number;
  bottom: number;
}

export type TimelineTrackRowHit =
  | { kind: "lane"; trackId: string; relativeY: number }
  | { kind: "outside" };

/**
 * 纵向轨道行命中：调用方传入各泳道的实测矩形（视觉顺序）。
 * 行盒上下相邻、无间隙，因此 [首行顶, 末行底) 内属于行盒顶不大于指针的最近一行，
 * 其余为 outside；片段外的上下 3px 留白同样归所在行（10.8.4.2 / 10.24.3.1）。
 * 跨轨拖动只按该结果解析目标轨，不新增纵向数值阈值。
 */
export function hitTestTimelineTrackRow(
  clientY: number,
  rows: readonly TimelineTrackRowRect[],
): TimelineTrackRowHit {
  if (!Number.isFinite(clientY) || rows.length === 0) return { kind: "outside" };
  const sorted = [...rows].sort((a, b) => a.top - b.top);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (clientY < first.top || clientY >= last.bottom) return { kind: "outside" };
  let hit = first;
  for (const row of sorted) {
    if (clientY < row.top) break;
    hit = row;
  }
  return { kind: "lane", trackId: hit.trackId, relativeY: clientY - hit.top };
}

/** 新轨定位插入的落点侧：行上半区/向上拖动 = above，行下半区/向下拖动 = below。 */
export type TimelineInsertionSide = "above" | "below";

/** 行内半区分界线的换侧滞回：越过分界线 3px 才切换，避免插入线抖动。 */
export const TIMELINE_INSERTION_SIDE_HYSTERESIS_PX = 3;

export interface TimelineInsertionSideState {
  trackId: string;
  side: TimelineInsertionSide;
}

/**
 * 新轨定位插入的落点侧：
 * - `direction` 模式用于异类可视覆盖轨行，优先按纵向拖动方向；
 *   纵向位移不足 5px 时调用方传 null，回退到行内半区；
 * - `half` 模式用于同类覆盖轨放不下的新轨目标，按行内半区；
 * - 半区模式对同一行的换侧使用 3px 滞回，跨行重新判定。
 */
export function resolveTimelineInsertionSide(input: {
  trackId: string;
  relativeY: number;
  rowHeight: number;
  mode: "direction" | "half";
  direction: TimelineInsertionSide | null;
  previous: TimelineInsertionSideState | null;
}): { side: TimelineInsertionSide; next: TimelineInsertionSideState | null } {
  const half: TimelineInsertionSide =
    input.relativeY < input.rowHeight / 2 ? "above" : "below";
  if (input.mode === "direction" && input.direction) {
    return { side: input.direction, next: null };
  }
  const previous = input.previous?.trackId === input.trackId ? input.previous : null;
  if (!previous) return { side: half, next: { trackId: input.trackId, side: half } };
  const boundary = input.rowHeight / 2;
  if (
    previous.side === "above"
    && input.relativeY > boundary + TIMELINE_INSERTION_SIDE_HYSTERESIS_PX
  ) {
    return { side: "below", next: { trackId: input.trackId, side: "below" } };
  }
  if (
    previous.side === "below"
    && input.relativeY < boundary - TIMELINE_INSERTION_SIDE_HYSTERESIS_PX
  ) {
    return { side: "above", next: { trackId: input.trackId, side: "above" } };
  }
  return { side: previous.side, next: previous };
}

/**
 * 轨道行盒顶：按前序轨道类型累加行盒高。文本轨比视频/音频轨矮，
 * 不能再用行下标 × 固定行盒高。
 */
export function timelineTrackTop(
  trackKinds: readonly TimelineTrackKind[],
  rowIndex: number,
): number {
  const end = Math.min(Math.max(0, rowIndex), trackKinds.length);
  let top = 0;
  for (let index = 0; index < end; index += 1) {
    top += timelineTrackRowHeight(trackKinds[index]);
  }
  return top;
}

/** 片段在行盒内的顶：行盒顶 + 上下均分留白（3px）。 */
export function timelineClipTop(
  trackKinds: readonly TimelineTrackKind[],
  rowIndex: number,
): number {
  return timelineTrackTop(trackKinds, rowIndex) + TIMELINE_TRACK_INSET_Y;
}

export interface TimelineClipRect {
  ref: TimelineClipRef;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * 屏幕空间框选矩形与内容空间片段矩形求交（多选 Spec 3.5）。
 * 使用半开区间：仅在边界接触不算命中，避免相邻片段被框线顺带选中。
 */
export function hitTestTimelineClipRects(
  rect: { left: number; top: number; right: number; bottom: number },
  clips: readonly TimelineClipRect[],
): TimelineClipRef[] {
  if (!(rect.right > rect.left) || !(rect.bottom > rect.top)) return [];
  return clips
    .filter((clip) => (
      clip.left < rect.right
      && clip.right > rect.left
      && clip.top < rect.bottom
      && clip.bottom > rect.top
    ))
    .map((clip) => clip.ref);
}

/**
 * 编辑时间域：视频/图片/文本与播放头使用帧域，音频片段使用 tick 域。
 * 见 `specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 1。
 */
export type TimelineTimeDomain = "frame" | "tick";

/** 按时间域量化单个时间值（允许负值，供终点目标的起点校验使用）。 */
function quantizeDomainSeconds(
  seconds: number,
  fps: TimelineFrameRate,
  domain: TimelineTimeDomain,
): number {
  return domain === "tick"
    ? timelineSeconds(timelineTicks(seconds))
    : quantizeFrame(seconds, fps);
}

export interface SnapPlacement {
  /** 按时间域量化、0 下界后的片段起点（或裁剪边） */
  seconds: number;
  /** 命中的吸附目标，用于绘制参考线；未吸附为 null */
  guideSeconds: number | null;
}

/**
 * 移动落点量化与起点/终点双边吸附（10.11.3.10）。
 *
 * 起点先按时间域量化并应用 0 下界：帧域为 1/fps，音频 tick 域为 1/120000 秒。
 * 吸附开启时同时比较起点与终点到目标集合的屏幕距离，取 8 CSS px 内最近者：
 * - 音频 tick 域：目标保持精确 tick，终点命中使用真实时长 tick，结果不再帧量化；
 * - 帧域：目标先量化到最近帧，终点命中沿用帧域时长口径，结果仍在帧上。
 * 终点命中平移起点（`start = target - duration`），起点命中直接对齐目标；
 * 起点为负的终点目标忽略。上界不在此处钳制：拖动期间的有效跨度至少覆盖
 * 候选终点（model-revision 1.9）。裁剪边吸附传入 `durationSeconds = 0`，
 * 得到同一阈值与参考线语义。
 */
export function snapPlacementSeconds(
  seconds: number,
  durationSeconds: number,
  targets: readonly number[],
  pxPerSecond: number,
  enabled: boolean,
  fps: TimelineFrameRate,
  domain: TimelineTimeDomain,
): SnapPlacement {
  const quantized = quantizeDomainSeconds(
    Math.max(0, Number.isFinite(seconds) ? seconds : 0),
    fps,
    domain,
  );
  const duration = quantizeDomainSeconds(
    Math.max(0, Number.isFinite(durationSeconds) ? durationSeconds : 0),
    fps,
    domain,
  );
  if (!enabled || pxPerSecond <= 0) return { seconds: quantized, guideSeconds: null };
  let best = quantized;
  let guide: number | null = null;
  let bestDistance = TIMELINE_SNAP_THRESHOLD_PX / pxPerSecond;
  for (const target of targets) {
    const aligned = quantizeDomainSeconds(target, fps, domain);
    const startDistance = Math.abs(aligned - quantized);
    if (startDistance <= bestDistance) {
      best = aligned;
      guide = aligned;
      bestDistance = startDistance;
    }
    const endDistance = Math.abs(aligned - (quantized + duration));
    if (endDistance < bestDistance) {
      const endStart = quantizeDomainSeconds(aligned - duration, fps, domain);
      if (endStart >= 0) {
        best = endStart;
        guide = aligned;
        bestDistance = endDistance;
      }
    }
  }
  return { seconds: quantizeDomainSeconds(Math.max(0, best), fps, domain), guideSeconds: guide };
}

/**
 * 吸附目标：0、播放头与所有未排除片段的首尾（可视片段使用布局派生起点）。
 * 片段首尾以精确 tick 秒值加入，不预先帧量化；由 `snapPlacementSeconds` 按
 * 被拖片段的时间域决定是否量化，音频因此可以吸附到非帧边缘。
 *
 * 跨度末端不单独加入：它必等于某个片段末端；若该片段正是被排除的拖动片段，
 * 单独加入会绕过排除规则，使片段吸附到自身末端。播放头保留原值（可超出内容跨度，
 * 由编辑器按有效跨度钳制），不按内容跨度截断。
 *
 * 排除项按 `{ trackId, clipId }` 身份匹配：模型不保证跨轨 clipId 唯一，多选组
 * 必须按成员身份排除，不能把另一条轨上的同名片段当成吸附目标（多选 Spec G2.2）。
 */
function collectSnapTargetsWithExclusions(
  data: TimelineNodeData,
  playhead: number,
  excludeRefs: readonly TimelineClipRef[],
  excludeTrackIds: readonly string[],
): number[] {
  const excluded = new Set(excludeRefs.map((ref) => `${ref.trackId}\u0000${ref.clipId}`));
  const excludedTracks = new Set(excludeTrackIds);
  const layout = timelineLayout(data);
  const fps = data.fps;
  const playheadTarget = quantizeFrame(Math.max(0, Number.isFinite(playhead) ? playhead : 0), fps);
  const targets = new Set<number>([0, playheadTarget]);
  for (const trackLayout of layout.tracks) {
    if (excludedTracks.has(trackLayout.track.id)) continue;
    for (const clipLayout of trackLayout.clips) {
      if (excluded.has(`${clipLayout.track.id}\u0000${clipLayout.clip.id}`)) continue;
      targets.add(timelineSeconds(clipLayout.startTick));
      targets.add(timelineSeconds(clipLayout.endTick));
    }
  }
  return [...targets];
}

/** 通用吸附目标；排除项按 `{ trackId, clipId }` 身份匹配。 */
export function collectSnapTargets(
  data: TimelineNodeData,
  playhead: number,
  ...excludeRefs: readonly TimelineClipRef[]
): number[] {
  return collectSnapTargetsWithExclusions(data, playhead, excludeRefs, []);
}

/**
 * 裁剪吸附目标（10.11.2.3）：
 * - 覆盖视频轨/文本轨排除被裁剪片段自身，保留同轨邻居与其它轨边缘；
 * - 主轨排除整条源主轨——起点由序列派生且裁剪实时涟漪，相邻片段边缘会与
 *   正在移动的边缘重合或随预览移动；0、播放头与其它轨边缘仍参与。
 * 音频裁剪继续使用 `collectSnapTargets` 并只排除自身。
 */
export function collectTrimSnapTargets(
  data: TimelineNodeData,
  playhead: number,
  trackId: string,
  clipId: string,
  excludeWholeTrack: boolean,
): number[] {
  return collectSnapTargetsWithExclusions(
    data,
    playhead,
    excludeWholeTrack ? [] : [{ trackId, clipId }],
    excludeWholeTrack ? [trackId] : [],
  );
}

export interface RulerStep {
  seconds: number;
  frameBased: boolean;
}

/** 标尺档位：帧级档位按当前项目帧率生成，秒级档位固定。 */
function rulerSteps(fps: TimelineFrameRate): number[] {
  const frame = 1 / frameRateToNumber(fps);
  return [frame, 2 * frame, 5 * frame, 10 * frame, 15 * frame, 1, 2, 5, 10, 15, 30, 60];
}

/** 标尺刻度：只生成不超过有效跨度的位置，不用 ceil 在跨度外多画一格（model-revision 1.11）。 */
export function rulerTickSeconds(spanSeconds: number, stepSeconds: number): number[] {
  if (!Number.isFinite(spanSeconds) || !Number.isFinite(stepSeconds) || stepSeconds <= 0) {
    return [0];
  }
  const count = Math.max(0, Math.floor(Math.max(0, spanSeconds) / stepSeconds));
  return Array.from({ length: count + 1 }, (_, index) => index * stepSeconds);
}

/** 标尺步长：取使标签间距 ≥ 60px 的最小档位；小于 1 秒时按帧标注 */
export function chooseRulerStep(pxPerSecond: number, fps: TimelineFrameRate): RulerStep {
  const steps = rulerSteps(fps);
  for (const step of steps) {
    if (step * pxPerSecond >= 60) {
      return { seconds: step, frameBased: step < 1 };
    }
  }
  const last = steps[steps.length - 1];
  return { seconds: last, frameBased: false };
}

function pad(value: number, width = 2): string {
  return String(Math.floor(value)).padStart(width, "0");
}

/**
 * 时间码：整秒显示 mm:ss，帧级显示 mm:ss:ff。
 * `ff = floor(seconds × fps + 1e-9) % fps`；帧字段至少两位，帧率 ≥ 100 时为三位（规则 4.1）。
 */
export function formatTimelineTime(
  seconds: number,
  fps: TimelineFrameRate,
  showFrames = true,
): string {
  const fpsNumber = frameRateToNumber(fps);
  const clamped = Math.max(0, seconds);
  const totalFrames = Math.floor(clamped * fpsNumber + 1e-9);
  const minutes = Math.floor(totalFrames / (fpsNumber * 60));
  const secs = Math.floor(totalFrames / fpsNumber) % 60;
  const frames = totalFrames % fpsNumber;
  return showFrames
    ? `${pad(minutes)}:${pad(secs)}:${pad(frames, fpsNumber >= 100 ? 3 : 2)}`
    : `${pad(minutes)}:${pad(secs)}`;
}

/**
 * 适配窗口：可用宽度 = max(1, W - 24)，按实际时长计算，不设最小跨度，
 * 结果钳制在 4–200 px/s。W 或时长非正时没有可适配视口，返回 null 由调用方保持现状（10.12.4）。
 */
export function fitPixelsPerSecond(viewportWidth: number, duration: number): number | null {
  if (!Number.isFinite(viewportWidth) || !Number.isFinite(duration)) return null;
  if (viewportWidth <= 0 || duration <= 0) return null;
  const usable = Math.max(1, viewportWidth - TIMELINE_FIT_PADDING_PX);
  return Math.min(
    TIMELINE_MAX_PX_PER_SECOND,
    Math.max(TIMELINE_FIT_MIN_PX_PER_SECOND, usable / duration),
  );
}

/** 缩放滑杆：0–100 整数对数刻度映射到 20–200 px/s（10.12.3） */
export function zoomSliderToPixelsPerSecond(tick: number): number {
  if (!Number.isFinite(tick)) return TIMELINE_MIN_PX_PER_SECOND;
  const clamped = Math.min(100, Math.max(0, tick));
  return Math.round(
    TIMELINE_MIN_PX_PER_SECOND
    * 10 ** (clamped / 100),
  );
}

/** 反向映射用于显示当前滑杆位置；适配产生的 4–20 px/s 显示为左端 20 */
export function pixelsPerSecondToZoomSlider(pxPerSecond: number): number {
  if (!Number.isFinite(pxPerSecond) || pxPerSecond < TIMELINE_MIN_PX_PER_SECOND) return 0;
  if (pxPerSecond >= TIMELINE_MAX_PX_PER_SECOND) return 100;
  return Math.round(
    100 * Math.log(pxPerSecond / TIMELINE_MIN_PX_PER_SECOND)
    / Math.log(TIMELINE_MAX_PX_PER_SECOND / TIMELINE_MIN_PX_PER_SECOND),
  );
}

export interface TimelineViewportMetrics {
  playheadSeconds: number;
  pxPerSecond: number;
  scrollLeft: number;
  laneWidth: number;
  /** 可寻址时间跨度（有效跨度，含泳道可视跨度），与标尺/内容宽同源。 */
  spanSeconds: number;
}

function normalizeViewport(input: TimelineViewportMetrics) {
  const laneWidth = Number.isFinite(input.laneWidth) ? Math.max(0, input.laneWidth) : 0;
  const pxPerSecond = Number.isFinite(input.pxPerSecond) ? Math.max(0, input.pxPerSecond) : 0;
  const scrollLeft = Number.isFinite(input.scrollLeft) ? Math.max(0, input.scrollLeft) : 0;
  const spanSeconds = Number.isFinite(input.spanSeconds)
    ? Math.max(0, input.spanSeconds)
    : 0;
  const playheadSeconds = clampSeconds(input.playheadSeconds, spanSeconds);
  return { laneWidth, pxPerSecond, scrollLeft, playheadSeconds, spanSeconds };
}

/** 含左右 gutter 的内容像素宽度（标尺、轨道与滚动上限共用）。 */
export function timelineContentWidth(spanSeconds: number, pxPerSecond: number): number {
  return TIMELINE_GUTTER_PX * 2 + Math.max(0, spanSeconds) * pxPerSecond;
}

function clampScrollLeft(value: number, laneWidth: number, maxContentWidth: number): number {
  return Math.min(Math.max(0, value), Math.max(0, maxContentWidth - laneWidth));
}

/**
 * 手动缩放的滚动锚点：播放头在当前可见区间内时锚定播放头，否则锚定视口中心。
 * 缩放命令必须在提交新 px/s 之前调用，用旧缩放与旧滚动位置计算（10.12.6）。
 */
export function scrollLeftForZoom(
  input: TimelineViewportMetrics & { nextPxPerSecond: number },
): number {
  const { laneWidth, pxPerSecond, scrollLeft, playheadSeconds, spanSeconds } = normalizeViewport(input);
  if (laneWidth <= 0 || pxPerSecond <= 0) return scrollLeft;
  const nextPx = Number.isFinite(input.nextPxPerSecond) && input.nextPxPerSecond > 0
    ? input.nextPxPerSecond
    : pxPerSecond;
  const playheadX = TIMELINE_GUTTER_PX + playheadSeconds * pxPerSecond;
  const playheadVisible = playheadX >= scrollLeft && playheadX <= scrollLeft + laneWidth;
  const anchorTime = playheadVisible
    ? playheadSeconds
    : (scrollLeft + laneWidth / 2 - TIMELINE_GUTTER_PX) / pxPerSecond;
  const anchorOffset = playheadVisible ? playheadX - scrollLeft : laneWidth / 2;
  return clampScrollLeft(
    TIMELINE_GUTTER_PX + anchorTime * nextPx - anchorOffset,
    laneWidth,
    timelineContentWidth(spanSeconds, nextPx),
  );
}

/** 暂停/显式 seek 的确保可见：只在播放头越出 24px 边距时滚动（10.12.8） */
export function scrollLeftToReveal(input: TimelineViewportMetrics): number | null {
  const { laneWidth, pxPerSecond, scrollLeft, playheadSeconds, spanSeconds } = normalizeViewport(input);
  if (laneWidth <= 0 || pxPerSecond <= 0) return null;
  const max = Math.max(0, timelineContentWidth(spanSeconds, pxPerSecond) - laneWidth);
  const x = TIMELINE_GUTTER_PX + playheadSeconds * pxPerSecond;
  let target: number;
  if (x < scrollLeft + TIMELINE_SEEK_MARGIN_PX) {
    target = Math.min(Math.max(0, x - TIMELINE_SEEK_MARGIN_PX), max);
  } else if (x > scrollLeft + laneWidth - TIMELINE_SEEK_MARGIN_PX) {
    target = Math.min(Math.max(0, x - laneWidth + TIMELINE_SEEK_MARGIN_PX), max);
  } else {
    return null;
  }
  return Math.abs(target - scrollLeft) <= 0.5 ? null : target;
}

/**
 * 播放跟随的 24px 页式滚动：播放头越过右边界时前滚一页，落在左边界时回退。
 * 只在越界时返回目标，未越界返回 null，避免每帧写 scrollLeft（10.12.7）。
 */
export function scrollLeftToFollow(input: TimelineViewportMetrics): number | null {
  const { laneWidth, pxPerSecond, scrollLeft, playheadSeconds, spanSeconds } = normalizeViewport(input);
  if (laneWidth <= 0 || pxPerSecond <= 0) return null;
  const max = Math.max(0, timelineContentWidth(spanSeconds, pxPerSecond) - laneWidth);
  const x = TIMELINE_GUTTER_PX + playheadSeconds * pxPerSecond;
  let target: number;
  if (x > scrollLeft + laneWidth - TIMELINE_FOLLOW_EDGE_PX) {
    target = Math.min(Math.max(0, x - TIMELINE_FOLLOW_EDGE_PX), max);
  } else if (x < scrollLeft + TIMELINE_FOLLOW_EDGE_PX) {
    target = Math.min(Math.max(0, x - TIMELINE_FOLLOW_EDGE_PX), max);
  } else {
    return null;
  }
  // maxS / 0 边界的钳制可能使目标等于当前位置：不重复写 scrollLeft
  return Math.abs(target - scrollLeft) <= 0.5 ? null : target;
}
