/**
 * 时间线节点数据模型：源/轨道/片段的判别联合、运行时校验与共享时间换算。
 *
 * 设计口径见 `specs/canvas/timeline/canvas-timeline-frame-rate.md`、`specs/canvas/timeline/canvas-timeline-preview-editing.md`、
 * `specs/canvas/timeline/canvas-timeline-clip-speed.md`（v8）、`specs/canvas/timeline/canvas-timeline-keyframes.md`（v14）、
 * `specs/canvas/timeline/canvas-timeline-text-track.md` 与 `specs/canvas/timeline/canvas-timeline-blend-mode.md`：
 * - 文档版本为 v14；时间基固定为 120000 ticks/秒，`start/in/out/duration` 必须是整数 tick；
 * - 项目帧率 `fps` 只决定界面/编辑量化、时间码、预览取帧与导出帧率，不是文档时间网格；
 * - 视频轨有且仅有一条主轨（固定底部、片段首尾相接）和若干覆盖轨；
 *   每类视频片段都持久化绝对起点 `start`，音频片段保留自由 `start`；
 * - 非图片片段可携带 `retime.rate`（[0.01, 5]，缺省 1）；`in/out` 是源内权威边界，
 *   时间线时长由 `round((out-in)/rate)` 派生，变速不改写 `in/out`；
 * - 片段可携带可选 `animations`：按通道的关键帧数组，时间是相对片段起点的整数 tick；
 *   通道值与静态字段同域，求值唯一实现见 `animation.ts`（关键帧 Spec）；
 * - `parseTimelineData` 先做完整 shape 校验，再校验不变量，非法数据整包拒绝；
 *   v13 及更早文档在解析入口迁移为 v14，v5 及更早拒绝；
 * - 图片片段以 `in = 0`、`out = 片段时长` 表示，禁止 `retime` 与音量动画；
 * - 文本轨（`kind: "text"`）是没有素材源的绝对时间覆盖轨：文本片段直接持久化
 *   `start/duration/text/style/ranges/transform/opacity/blendMode/animations`，不参与音频、变速与涟漪；
 * - `timelineLayout` / `trackClipLayouts` 只从持久化的 start、源内边界与 rate 派生布局，
 *   不产生第二时间源；合成时长为所有片段终点的最大值；
 * - 片段 `volume` 以 dB 存储（[-60, 20]，默认 0），轨道 `volume` 仍为 0–1 线性；
 * - 可视片段持久化 `transform`、`opacity` 与 `blendMode`，视频源持久化显示宽高。
 */
import { isStorageKey } from "@noxrea/shared/url";

import { type FontFamily, type FontWeight, isFontFamily } from "@/lib/fonts";
import { getUtf8ByteLength, truncateUtf8 } from "@/lib/utils/utf8";

import { isTimelineBlendMode, type TimelineBlendMode } from "./blend-mode";

export const TIMELINE_SCHEMA_VERSION = 14 as const;
/** 只用于读取旧文档；v13…v6 迁移后所有调用方只处理 v14。 */
const TIMELINE_SCHEMA_VERSION_V13 = 13 as const;
const TIMELINE_SCHEMA_VERSION_V12 = 12 as const;
const TIMELINE_SCHEMA_VERSION_V11 = 11 as const;
const TIMELINE_SCHEMA_VERSION_V10 = 10 as const;
const TIMELINE_SCHEMA_VERSION_V9 = 9 as const;
const TIMELINE_SCHEMA_VERSION_V8 = 8 as const;
const TIMELINE_SCHEMA_VERSION_V7 = 7 as const;
const TIMELINE_SCHEMA_VERSION_V6 = 6 as const;
export const TIMELINE_CLIP_VOLUME_DB_MIN = -60 as const;
export const TIMELINE_CLIP_VOLUME_DB_MAX = 20 as const;
export const TIMELINE_DEFAULT_CLIP_VOLUME_DB = 0 as const;
export const TIMELINE_CLIP_RATE_MIN = 0.01 as const;
export const TIMELINE_CLIP_RATE_MAX = 5 as const;
export const TIMELINE_TRANSFORM_POSITION_MAX = 100_000 as const;
export const TIMELINE_TRANSFORM_SCALE_MIN = 0.01 as const;
export const TIMELINE_TRANSFORM_SCALE_MAX = 5 as const;
/** 固定时间基：所有持久化片段边界必须是 1/120000 秒的整数倍。 */
export const TIMELINE_TICKS_PER_SECOND = 120_000 as const;
export const TIMELINE_TICK_SECONDS = 1 / TIMELINE_TICKS_PER_SECOND;
export const TIMELINE_MAX_CLIPS = 400;
const TIMELINE_MAX_LABEL_BYTES = 240;
const TIMELINE_MAX_LABEL_CHARS = 80;
const TIMELINE_MAX_TRACK_NAME_BYTES = 120;
const TIMELINE_MAX_TRACK_NAME_CHARS = 40;
const TIMELINE_MAX_ID_LENGTH = 64;
export const TIMELINE_MAX_IMAGE_EDGE = 8192;
export const TIMELINE_MAX_IMAGE_PIXELS = 40_000_000;
export const TIMELINE_DEFAULT_IMAGE_DURATION = 5;
export const TIMELINE_DEFAULT_TEXT_DURATION = 5;

/** 文本片段上限：10,000 码点或 64 KiB UTF-8，先到者为准。 */
export const TIMELINE_TEXT_MAX_CODE_POINTS = 10_000;
export const TIMELINE_TEXT_MAX_BYTES = 64 * 1024;
/** 时间线默认字体：固定为非中文无衬线 `inter`（时间线文本 Spec 第 4 节第 8 条）。 */
export const DEFAULT_TIMELINE_TEXT_FONT_FAMILY: FontFamily = "inter";
/** 文本盒宽技术保护上限（文档像素）：与文档尺寸无关，只用于阻止病态数值。 */
export const TIMELINE_TEXT_BOX_WIDTH_MAX = 100_000 as const;
export const TIMELINE_TEXT_BOX_WIDTH_MIN = 1;
/** 文本盒高技术保护上限（文档像素）：与文档尺寸无关，只用于阻止病态数值。 */
export const TIMELINE_TEXT_BOX_HEIGHT_MAX = 100_000 as const;
export const TIMELINE_TEXT_BOX_HEIGHT_MIN = 1;
export const TIMELINE_TEXT_FONT_SIZE_MIN = 8;
export const TIMELINE_TEXT_FONT_SIZE_MAX = 1024;
export const TIMELINE_TEXT_LINE_HEIGHT_MIN = 0.5;
export const TIMELINE_TEXT_LINE_HEIGHT_MAX = 5;
export const TIMELINE_TEXT_LETTER_SPACING_MIN = -100;
export const TIMELINE_TEXT_LETTER_SPACING_MAX = 100;
export const TIMELINE_TEXT_BACKGROUND_PADDING_MAX = 500;
export const TIMELINE_TEXT_BACKGROUND_RADIUS_MAX = 500;
export const TIMELINE_TEXT_BACKGROUND_OFFSET_MAX = 10_000;
export const TIMELINE_TEXT_STROKE_WIDTH_MAX = 64;
export const TIMELINE_TEXT_SHADOW_BLUR_MAX = 500;
export const TIMELINE_TEXT_SHADOW_OFFSET_MAX = 10_000;

/** 时间边界比较容差（秒）：浮点换算 tick 时的安全余量 */
const TICK_EPSILON = 1e-9;

/**
 * 项目帧率。首版只接受 24/25/30/60/120（分母 1）；数据形态为规范化有理数，
 * 为后续 1001 系帧率保留扩展空间（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.2）。
 */
export type TimelineFrameRate = {
  numerator: number;
  denominator: number;
};

export interface TimelineFrameRatePreset extends TimelineFrameRate {
  readonly labelKey: string;
}

export const TIMELINE_FRAME_RATE_PRESETS: readonly TimelineFrameRatePreset[] = [
  { numerator: 24, denominator: 1, labelKey: "timeline.frameRate.fps24" },
  { numerator: 25, denominator: 1, labelKey: "timeline.frameRate.fps25" },
  { numerator: 30, denominator: 1, labelKey: "timeline.frameRate.fps30" },
  { numerator: 60, denominator: 1, labelKey: "timeline.frameRate.fps60" },
  { numerator: 120, denominator: 1, labelKey: "timeline.frameRate.fps120" },
] as const;

export const TIMELINE_DEFAULT_FRAME_RATE: Readonly<TimelineFrameRate> = {
  numerator: 30,
  denominator: 1,
} as const;

function greatestCommonDivisor(a: number, b: number): number {
  let left = a;
  let right = b;
  while (right !== 0) {
    const remainder = left % right;
    left = right;
    right = remainder;
  }
  return left;
}

export function frameRateToNumber(fps: TimelineFrameRate): number {
  return fps.numerator / fps.denominator;
}

/** 一个项目帧对应的整数 tick 数；首版预设分别为 5000/4800/4000/2000/1000。 */
export function timelineTicksPerFrame(fps: TimelineFrameRate): number {
  return (TIMELINE_TICKS_PER_SECOND * fps.denominator) / fps.numerator;
}

export function timelineFrameRateEquals(a: TimelineFrameRate, b: TimelineFrameRate): boolean {
  return a.numerator === b.numerator && a.denominator === b.denominator;
}

/** 校验 v7 的 `fps`：正整数、已规范化（gcd 为 1）且属于首版支持集合。 */
export function isTimelineFrameRate(value: unknown): value is TimelineFrameRate {
  if (!isRecord(value)) return false;
  const { numerator, denominator } = value;
  if (
    typeof numerator !== "number" ||
    typeof denominator !== "number" ||
    !Number.isInteger(numerator) ||
    !Number.isInteger(denominator) ||
    numerator <= 0 ||
    denominator <= 0
  ) {
    return false;
  }
  if (greatestCommonDivisor(numerator, denominator) !== 1) return false;
  return TIMELINE_FRAME_RATE_PRESETS.some(
    (preset) => preset.numerator === numerator && preset.denominator === denominator,
  );
}

export function createDefaultTimelineFrameRate(): TimelineFrameRate {
  return {
    numerator: TIMELINE_DEFAULT_FRAME_RATE.numerator,
    denominator: TIMELINE_DEFAULT_FRAME_RATE.denominator,
  };
}

export interface TimelinePreset {
  readonly id: string;
  readonly labelKey: string;
  readonly width: number;
  readonly height: number;
}

/**
 * 固定合成比例预设（规则 2.7 / 10.15.4.2 / 10.17）；声明顺序参与自动匹配并列裁决。
 * 尺寸固定为 1080 档，只决定画幅与合成；导出分辨率由导出档位另行缩放（10.17）。
 */
export const TIMELINE_PRESETS: readonly TimelinePreset[] = [
  { id: "16:9", labelKey: "timeline.preset.ratio16x9", width: 1920, height: 1080 },
  { id: "9:16", labelKey: "timeline.preset.ratio9x16", width: 1080, height: 1920 },
  { id: "1:1", labelKey: "timeline.preset.ratio1x1", width: 1080, height: 1080 },
  { id: "4:3", labelKey: "timeline.preset.ratio4x3", width: 1440, height: 1080 },
  { id: "3:4", labelKey: "timeline.preset.ratio3x4", width: 1080, height: 1440 },
  { id: "3:2", labelKey: "timeline.preset.ratio3x2", width: 1620, height: 1080 },
  { id: "2:3", labelKey: "timeline.preset.ratio2x3", width: 1080, height: 1620 },
  { id: "2.39:1", labelKey: "timeline.preset.ratio239", width: 1920, height: 804 },
] as const;

export type TimelineTrackKind = "video" | "audio" | "text";

export type TimelineSourceBase = {
  id: string;
  /** 严格存储 key（不含外部 URL、`?w=`、`/api/files/` 派生地址） */
  src: string;
  label: string;
  /** 仅用于溯源；源节点后续换源/删除不影响素材 */
  sourceNodeId?: string;
};

export type TimelineVideoSource = TimelineSourceBase & {
  kind: "video";
  duration: number;
  hasAudio: boolean;
  channels: 0 | 1 | 2;
  /** 显示宽高（已应用旋转元数据与像素宽高比，取整为正整数） */
  width: number;
  height: number;
};

export type TimelineAudioSource = TimelineSourceBase & {
  kind: "audio";
  duration: number;
  hasAudio: true;
  channels: 1 | 2;
};

export type TimelineImageSource = TimelineSourceBase & {
  kind: "image";
  width: number;
  height: number;
};

export type TimelineSource = TimelineVideoSource | TimelineAudioSource | TimelineImageSource;

/** 可提供音频的源：音频源，或有音轨（1/2 声道）的视频源 */
export type TimelineAudibleVideoSource = TimelineVideoSource & { hasAudio: true; channels: 1 | 2 };
export type TimelineAudibleSource = TimelineAudioSource | TimelineAudibleVideoSource;

/**
 * 片段变速：`rate` 只决定时间线时长与源时间映射，不改写源内 `in/out`。
 * 缺失等价于 rate 1、保持音高；图片片段禁止携带。
 * `maintainPitch` 缺省 true（保持音高），只有 false 需要持久化。
 */
export type TimelineRetime = { rate: number; maintainPitch?: boolean };

export type TimelineClipBase = {
  id: string;
  sourceId: string;
  /** 源内起点（秒）；图片片段恒为 0 */
  in: number;
  /** 源内终点（秒）；图片片段为片段时长 */
  out: number;
  /** 片段音量（dB，[-60, 20]，默认 0）；轨道 volume 仍为 0–1 线性 */
  volume: number;
  muted?: boolean;
  /** 播放速率 [0.01, 5]；缺省等价 1，rate 1 不持久化 */
  retime?: TimelineRetime;
};

/** 片段有效速率；缺省 `retime` 等价 1 */
export function clipRate(clip: Pick<TimelineClipBase, "retime">): number {
  return clip.retime?.rate ?? 1;
}

/** 片段有效音高策略；缺省 / true 表示变速时保持音高 */
export function clipMaintainPitch(clip: Pick<TimelineClipBase, "retime">): boolean {
  return clip.retime?.maintainPitch !== false;
}

/** 是否实际触发保持音高 DSP：保持音高且速率不为 1 */
export function clipPreservePitch(clip: Pick<TimelineClipBase, "retime">): boolean {
  return clipMaintainPitch(clip) && clipRate(clip) !== 1;
}

/**
 * 归一化 `retime` 表示（规则 1.6）：rate 1 且保持音高时缺省；
 * 保持音高不写 `maintainPitch`，改变音高只在 `maintainPitch: false` 时持久化。
 */
export function normalizedRetime(
  rate: number,
  maintainPitch: boolean,
): TimelineRetime | undefined {
  if (rate === 1 && maintainPitch) return undefined;
  return maintainPitch ? { rate } : { rate, maintainPitch: false };
}

export function isTimelineClipRate(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= TIMELINE_CLIP_RATE_MIN &&
    value <= TIMELINE_CLIP_RATE_MAX
  );
}

/** 关键帧上限（关键帧 Spec 规则 1.5）：解析与写入两端共同强制。 */
export const TIMELINE_MAX_KEYFRAMES_PER_CHANNEL = 256;
export const TIMELINE_MAX_KEYFRAMES_PER_CLIP = 1024;

/** 可动画通道；值与对应静态字段同域（位置像素、缩放倍数、旋转角度、0–1、dB）。 */
export const TIMELINE_ANIMATABLE_CHANNELS = [
  "transform.positionX",
  "transform.positionY",
  "transform.scaleX",
  "transform.scaleY",
  "transform.rotate",
  "opacity",
  "volume",
] as const;
export type TimelineAnimatableChannel = (typeof TIMELINE_ANIMATABLE_CHANNELS)[number];

/** 片段局部时间轴上的标量关键帧；相邻关键帧之间固定线性插值。 */
export type TimelineKeyframe = {
  id: string;
  /** 相对片段起点的整数 tick，范围 `[0, 片段时长 tick]`。 */
  time: number;
  value: number;
};

export type TimelineClipAnimations = Partial<
  Record<TimelineAnimatableChannel, TimelineKeyframe[]>
>;

/** 片段视觉变换：位置为合成画布像素，缩放为 contain 基础矩形上的乘数，旋转为角度制。 */
export interface TimelineClipTransform {
  positionX: number;
  positionY: number;
  scaleX: number;
  scaleY: number;
  rotate: number;
}

export const DEFAULT_TIMELINE_CLIP_TRANSFORM: Readonly<TimelineClipTransform> = {
  positionX: 0,
  positionY: 0,
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
};

export function createTimelineClipTransform(): TimelineClipTransform {
  return { ...DEFAULT_TIMELINE_CLIP_TRANSFORM };
}

/** 视频片段：持久化绝对起点，主轨连续、覆盖轨允许空隙 */
export type TimelineVisualClip = TimelineClipBase & {
  start: number;
  /** 原声是否参与混音；缺省等价 true，仅 false 时持久化（仅视频源有音轨的片段有效） */
  sourceAudioEnabled?: boolean;
  transform: TimelineClipTransform;
  opacity: number;
  /** 片段级混合模式；见 `blend-mode.ts` 与混合模式 Spec */
  blendMode: TimelineBlendMode;
  /** 关键帧动画；缺省表示全部通道使用静态属性。 */
  animations?: TimelineClipAnimations;
};
/** 音频片段：保留自由时间线起点 `start` */
export type TimelineAudioClip = TimelineClipBase & {
  start: number;
  /** 关键帧动画；音频片段只有 `volume` 通道。 */
  animations?: TimelineClipAnimations;
};
/** 有素材源的片段（视频/图片/音频）；文本片段不在这条时间映射里。 */
export type TimelineClip = TimelineVisualClip | TimelineAudioClip;

export type TimelineTextWritingMode = "horizontal" | "vertical";
export type TimelineTextAlign = "left" | "center" | "right";
export type TimelineTextVerticalAlign = "top" | "middle" | "bottom";
export type TimelineTextDecoration = "none" | "underline" | "line-through";

/** 文本块级样式；文档像素基于时间线文档 height。 */
export type TimelineTextStyle = {
  fontFamily: FontFamily;
  fontSize: number;
  fontWeight: FontWeight;
  fontStyle: "normal" | "italic";
  color: string;
  /** 书写方向：横向按行排版，纵向按列从右向左排版。 */
  writingMode: TimelineTextWritingMode;
  /** 横向书写时为行内对齐；纵向书写时固定居中（写入端归一）。 */
  textAlign: TimelineTextAlign;
  /** 纵向书写时为文本块在盒内的上中下位置；横向书写时固定居中（写入端归一）。 */
  verticalAlign: TimelineTextVerticalAlign;
  lineHeight: number;
  letterSpacing: number;
  textDecoration: TimelineTextDecoration;
  backgroundColor: string;
  backgroundPaddingX: number;
  backgroundPaddingY: number;
  backgroundRadius: number;
  backgroundOffsetX: number;
  backgroundOffsetY: number;
  strokeColor: string;
  strokeWidth: number;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
};

/** 选区级样式覆盖：只允许样式字段，偏移为 UTF-16 码元。 */
export type TimelineTextRangeStyle = {
  start: number;
  end: number;
  style: Partial<TimelineTextStyle>;
};

/** 文本片段：没有素材源、变速与音量；时长直接持久化。 */
export type TimelineTextClip = {
  id: string;
  start: number;
  duration: number;
  text: string;
  style: TimelineTextStyle;
  ranges?: TimelineTextRangeStyle[];
  /** 显式文本盒宽度（文档像素）；缺省 = 自动（文档宽 90% + 贴合内容）。 */
  boxWidth?: number;
  /** 显式文本盒高度（文档像素）；缺省 = 自动（贴合内容，垂直居中）。 */
  boxHeight?: number;
  transform: TimelineClipTransform;
  opacity: number;
  blendMode: TimelineBlendMode;
  /** 关键帧动画；文本片段支持 transform 各通道与 opacity，不支持 volume。 */
  animations?: TimelineClipAnimations;
};

/** 时间线片段的全集（选区、剪贴板与通用 UI 使用）。 */
export type TimelineAnyClip = TimelineClip | TimelineTextClip;

/** 片段身份使用轨道 id + 片段 id 的复合引用；解析器另要求 source/clip/track 的 id 在文档内唯一。 */
export interface TimelineClipRef {
  trackId: string;
  clipId: string;
}

export type TimelineTrackBase = {
  id: string;
  name?: string;
  volume: number;
  muted: boolean;
};

export type TimelineVideoTrack = TimelineTrackBase & {
  kind: "video";
  role: "primary" | "overlay";
  hidden: boolean;
  clips: TimelineVisualClip[];
};

export type TimelineAudioTrack = TimelineTrackBase & {
  kind: "audio";
  clips: TimelineAudioClip[];
};

/** 文本轨没有音量/静音/role；只有 hidden 与绝对时间片段。 */
export type TimelineTextTrack = {
  id: string;
  name?: string;
  kind: "text";
  hidden: boolean;
  clips: TimelineTextClip[];
};

export type TimelineTrack = TimelineVideoTrack | TimelineAudioTrack | TimelineTextTrack;

export type TimelineNodeData = {
  schemaVersion: typeof TIMELINE_SCHEMA_VERSION;
  label: string;
  width: number;
  height: number;
  fps: TimelineFrameRate;
  sources: TimelineSource[];
  tracks: TimelineTrack[];
};

export type TimelineParseFailure =
  | "shape"
  | "version"
  | "fps"
  | "preset"
  | "label"
  | "sources"
  | "tracks"
  | "limits";

export type TimelineParseResult =
  | { ok: true; data: TimelineNodeData }
  | { ok: false; reason: TimelineParseFailure };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isUnitInterval(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isClipVolumeDb(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= TIMELINE_CLIP_VOLUME_DB_MIN &&
    value <= TIMELINE_CLIP_VOLUME_DB_MAX
  );
}

function isPositionComponent(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= -TIMELINE_TRANSFORM_POSITION_MAX &&
    value <= TIMELINE_TRANSFORM_POSITION_MAX
  );
}

function isScaleComponent(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= TIMELINE_TRANSFORM_SCALE_MIN &&
    value <= TIMELINE_TRANSFORM_SCALE_MAX
  );
}

/** 解析规范旋转区间 (-180, 180]；-180 与 180 同一朝向，规范值取 180。 */
function isRotation(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > -180 && value <= 180;
}

/** 编辑提交时的旋转归一化：结果落在 (-180, 180]，-180 归到 180。 */
export function normalizeTimelineRotation(rotate: number): number {
  if (!Number.isFinite(rotate)) return 0;
  const normalized = ((rotate % 360) + 360) % 360;
  return normalized > 180 ? normalized - 360 : normalized;
}

/** 把编辑输入钳制到合法变换范围；旋转按提交口径归一化。 */
export function clampTimelineClipTransform(transform: TimelineClipTransform): TimelineClipTransform {
  const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, Number.isFinite(value) ? value : 0));
  return {
    positionX: clamp(transform.positionX, -TIMELINE_TRANSFORM_POSITION_MAX, TIMELINE_TRANSFORM_POSITION_MAX),
    positionY: clamp(transform.positionY, -TIMELINE_TRANSFORM_POSITION_MAX, TIMELINE_TRANSFORM_POSITION_MAX),
    scaleX: clamp(transform.scaleX, TIMELINE_TRANSFORM_SCALE_MIN, TIMELINE_TRANSFORM_SCALE_MAX),
    scaleY: clamp(transform.scaleY, TIMELINE_TRANSFORM_SCALE_MIN, TIMELINE_TRANSFORM_SCALE_MAX),
    rotate: normalizeTimelineRotation(transform.rotate),
  };
}

const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** 文档颜色：`#rgb` 归一化为 `#rrggbb`；`#rrggbbaa` 小写保留。 */
export function normalizeTimelineTextColor(value: unknown, allowTransparent = false): string | null {
  if (typeof value !== "string") return null;
  if (allowTransparent && value === "transparent") return value;
  if (!HEX_COLOR_PATTERN.test(value)) return null;
  const lower = value.toLowerCase();
  if (lower.length === 4) {
    return `#${lower[1]}${lower[1]}${lower[2]}${lower[2]}${lower[3]}${lower[3]}`;
  }
  return lower;
}

export function createTimelineTextStyle(documentHeight = 1080): TimelineTextStyle {
  const fontSize = Math.min(
    TIMELINE_TEXT_FONT_SIZE_MAX,
    Math.max(TIMELINE_TEXT_FONT_SIZE_MIN, Math.round(documentHeight * 0.08)),
  );
  return {
    fontFamily: DEFAULT_TIMELINE_TEXT_FONT_FAMILY,
    fontSize,
    fontWeight: 400,
    fontStyle: "normal",
    color: "#ffffff",
    writingMode: "horizontal",
    textAlign: "center",
    verticalAlign: "middle",
    lineHeight: 1.2,
    letterSpacing: 0,
    textDecoration: "none",
    backgroundColor: "transparent",
    backgroundPaddingX: 0,
    backgroundPaddingY: 0,
    backgroundRadius: 0,
    backgroundOffsetX: 0,
    backgroundOffsetY: 0,
    strokeColor: "#000000",
    strokeWidth: 0,
    shadowColor: "#000000",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
  };
}

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** 把编辑输入钳制到合法文本样式范围；字体 token 非法时回退默认字体。 */
export function clampTimelineTextStyle(style: TimelineTextStyle): TimelineTextStyle {
  const defaults = createTimelineTextStyle();
  const fontWeight = Math.min(900, Math.max(100, Math.round(style.fontWeight / 100) * 100)) as FontWeight;
  const writingMode: TimelineTextWritingMode = style.writingMode === "vertical" ? "vertical" : "horizontal";
  const textAlign: TimelineTextAlign =
    writingMode === "vertical"
      ? "center"
      : style.textAlign === "left" || style.textAlign === "right"
        ? style.textAlign
        : "center";
  const verticalAlign: TimelineTextVerticalAlign =
    writingMode === "horizontal"
      ? "middle"
      : style.verticalAlign === "top" || style.verticalAlign === "bottom"
        ? style.verticalAlign
        : "middle";
  return {
    fontFamily: isFontFamily(style.fontFamily) ? style.fontFamily : defaults.fontFamily,
    fontSize: clampNumber(style.fontSize, TIMELINE_TEXT_FONT_SIZE_MIN, TIMELINE_TEXT_FONT_SIZE_MAX, defaults.fontSize),
    fontWeight,
    fontStyle: style.fontStyle === "italic" ? "italic" : "normal",
    color: normalizeTimelineTextColor(style.color) ?? defaults.color,
    writingMode,
    textAlign,
    verticalAlign,
    lineHeight: clampNumber(style.lineHeight, TIMELINE_TEXT_LINE_HEIGHT_MIN, TIMELINE_TEXT_LINE_HEIGHT_MAX, defaults.lineHeight),
    letterSpacing: clampNumber(
      style.letterSpacing,
      TIMELINE_TEXT_LETTER_SPACING_MIN,
      TIMELINE_TEXT_LETTER_SPACING_MAX,
      0,
    ),
    textDecoration: style.textDecoration === "underline" || style.textDecoration === "line-through"
      ? style.textDecoration
      : "none",
    backgroundColor: normalizeTimelineTextColor(style.backgroundColor, true) ?? "transparent",
    backgroundPaddingX: clampNumber(
      style.backgroundPaddingX,
      0,
      TIMELINE_TEXT_BACKGROUND_PADDING_MAX,
      0,
    ),
    backgroundPaddingY: clampNumber(
      style.backgroundPaddingY,
      0,
      TIMELINE_TEXT_BACKGROUND_PADDING_MAX,
      0,
    ),
    backgroundRadius: clampNumber(
      style.backgroundRadius,
      0,
      TIMELINE_TEXT_BACKGROUND_RADIUS_MAX,
      0,
    ),
    backgroundOffsetX: clampNumber(
      style.backgroundOffsetX,
      -TIMELINE_TEXT_BACKGROUND_OFFSET_MAX,
      TIMELINE_TEXT_BACKGROUND_OFFSET_MAX,
      0,
    ),
    backgroundOffsetY: clampNumber(
      style.backgroundOffsetY,
      -TIMELINE_TEXT_BACKGROUND_OFFSET_MAX,
      TIMELINE_TEXT_BACKGROUND_OFFSET_MAX,
      0,
    ),
    strokeColor: normalizeTimelineTextColor(style.strokeColor) ?? defaults.strokeColor,
    strokeWidth: clampNumber(style.strokeWidth, 0, TIMELINE_TEXT_STROKE_WIDTH_MAX, 0),
    shadowColor: normalizeTimelineTextColor(style.shadowColor) ?? defaults.shadowColor,
    shadowBlur: clampNumber(style.shadowBlur, 0, TIMELINE_TEXT_SHADOW_BLUR_MAX, 0),
    shadowOffsetX: clampNumber(
      style.shadowOffsetX,
      -TIMELINE_TEXT_SHADOW_OFFSET_MAX,
      TIMELINE_TEXT_SHADOW_OFFSET_MAX,
      0,
    ),
    shadowOffsetY: clampNumber(
      style.shadowOffsetY,
      -TIMELINE_TEXT_SHADOW_OFFSET_MAX,
      TIMELINE_TEXT_SHADOW_OFFSET_MAX,
      0,
    ),
  };
}

/** 存储文本规范化：CRLF/CR -> LF、NBSP -> 空格、去掉尾部换行。幂等。 */
export function normalizeTimelineText(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/ /g, " ").replace(/\n+$/u, "");
}

export function timelineTextWithinLimit(value: string): boolean {
  return (
    Array.from(value).length <= TIMELINE_TEXT_MAX_CODE_POINTS &&
    getUtf8ByteLength(value) <= TIMELINE_TEXT_MAX_BYTES
  );
}

/** 提交口径：规范化后非空白、不超限。 */
export function isSubmittableTimelineText(value: string): boolean {
  const normalized = normalizeTimelineText(value);
  return normalized.trim().length > 0 && timelineTextWithinLimit(normalized);
}

function isSurrogateBoundary(value: string, index: number): boolean {
  if (index <= 0 || index >= value.length) return true;
  const before = value.charCodeAt(index - 1);
  const after = value.charCodeAt(index);
  return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff);
}

/** 把区间边界向内收到码点边界（start 后移、end 前移），避免切进代理对。 */
function snapRangeToCodePoints(text: string, start: number, end: number): { start: number; end: number } {
  let nextStart = start;
  let nextEnd = end;
  while (nextStart < nextEnd && !isSurrogateBoundary(text, nextStart)) nextStart += 1;
  while (nextEnd > nextStart && !isSurrogateBoundary(text, nextEnd)) nextEnd -= 1;
  return { start: nextStart, end: nextEnd };
}

function textStylePatchEqual(a: Partial<TimelineTextStyle>, b: Partial<TimelineTextStyle>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof TimelineTextStyle)[]);
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/** 删除与块级样式相同的字段；返回 null 表示该覆盖已无意义。 */
function trimRangeStyle(
  style: TimelineTextStyle,
  patch: Partial<TimelineTextStyle>,
): Partial<TimelineTextStyle> | null {
  const result: Partial<TimelineTextStyle> = {};
  for (const key of Object.keys(patch) as (keyof TimelineTextStyle)[]) {
    const value = patch[key];
    if (value === undefined) continue;
    if (style[key] !== value) {
      Object.assign(result, { [key]: value });
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

/**
 * 归一化选区样式：裁剪到文本范围、码点边界内收、排序、合并重叠/相邻同值区间，
 * 删除空区间与与块级样式相同的字段。幂等。
 */
export function normalizeTimelineTextRanges(
  text: string,
  style: TimelineTextStyle,
  ranges: readonly TimelineTextRangeStyle[] | undefined,
): TimelineTextRangeStyle[] {
  if (!ranges || ranges.length === 0) return [];
  const prepared = ranges
    .map((range) => {
      const snapped = snapRangeToCodePoints(
        text,
        Math.max(0, Math.min(text.length, Math.round(range.start))),
        Math.max(0, Math.min(text.length, Math.round(range.end))),
      );
      const patch = trimRangeStyle(style, range.style);
      if (!patch || snapped.end <= snapped.start) return null;
      return { start: snapped.start, end: snapped.end, style: patch };
    })
    .filter((range): range is TimelineTextRangeStyle => range !== null)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: TimelineTextRangeStyle[] = [];
  for (const range of prepared) {
    const previous = merged[merged.length - 1];
    if (previous && range.start <= previous.end && textStylePatchEqual(previous.style, range.style)) {
      previous.end = Math.max(previous.end, range.end);
      continue;
    }
    if (previous && range.start < previous.end) {
      // 不同样式重叠：后写入的区间保留重叠部分，前一个区间在此处截断。
      previous.end = range.start;
      if (previous.end <= previous.start) merged.pop();
    }
    merged.push({ ...range, style: { ...range.style } });
  }
  return merged.filter((range) => range.end > range.start);
}

/** 区间样式在指定码元位置的有效 patch（仅该位置所在的单个区间）。 */
export function timelineTextRangeAt(
  ranges: readonly TimelineTextRangeStyle[] | undefined,
  offset: number,
): TimelineTextRangeStyle | null {
  if (!ranges) return null;
  for (const range of ranges) {
    if (offset >= range.start && offset < range.end) return range;
  }
  return null;
}

function parseTransform(value: unknown): TimelineClipTransform | null {
  if (!isRecord(value)) return null;
  const { positionX, positionY, scaleX, scaleY, rotate } = value;
  if (
    !isPositionComponent(positionX) ||
    !isPositionComponent(positionY) ||
    !isScaleComponent(scaleX) ||
    !isScaleComponent(scaleY) ||
    !isRotation(rotate)
  ) {
    return null;
  }
  return { positionX, positionY, scaleX, scaleY, rotate };
}

/** 把任意 dB 值钳制到片段音量范围（操作层写入前的唯一口径） */
export function clampClipVolumeDb(volume: number): number {
  return Math.min(TIMELINE_CLIP_VOLUME_DB_MAX, Math.max(TIMELINE_CLIP_VOLUME_DB_MIN, volume));
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= TIMELINE_MAX_ID_LENGTH;
}

function isByteLimitedText(value: unknown, maxBytes: number): value is string {
  return typeof value === "string" && getUtf8ByteLength(value) <= maxBytes;
}

/** 持久化时间值是否对齐到 1/120000 秒；按秒比较，避免长时间线的浮点换算误判。 */
export function isAlignedToTick(value: number): boolean {
  return Math.abs(value - timelineTicks(value) / TIMELINE_TICKS_PER_SECOND) <= TICK_EPSILON;
}

/** 秒 -> 整数 tick（四舍五入）。解析器另要求输入已对齐，见 `isAlignedToTick`。 */
export function timelineTicks(seconds: number): number {
  return Math.round(seconds * TIMELINE_TICKS_PER_SECOND);
}

/** 整数 tick -> 秒 */
export function timelineSeconds(tick: number): number {
  return tick / TIMELINE_TICKS_PER_SECOND;
}

/**
 * 按当前项目帧率量化到最近的 `1/fps`，再换算为 tick 秒值。
 * 先得到整数帧号再乘 `ticksPerFrame`，避免逐次相加的累计漂移。
 */
export function quantizeFrame(seconds: number, fps: TimelineFrameRate): number {
  const frame = Math.round(seconds * frameRateToNumber(fps));
  return timelineSeconds(frame * timelineTicksPerFrame(fps));
}

/** 向下取整到 1/120000 秒，带 1e-9 秒容差；用于源可用时长上限，禁止越过源时长。 */
export function floorToTick(seconds: number): number {
  return timelineSeconds(Math.floor(seconds * TIMELINE_TICKS_PER_SECOND + TICK_EPSILON * TIMELINE_TICKS_PER_SECOND));
}

/** 源可用时长上限（tick 对齐后的秒数） */
export function sourceUsableDuration(source: TimelineVideoSource | TimelineAudioSource): number {
  return floorToTick(source.duration);
}

/**
 * 与源显示宽高比最接近的预设（10.15.4.2）：
 * 比例距离 `|ln(源宽高比 / 预设宽高比)|` 最小；并列按像素面积大者优先，
 * 再按 `TIMELINE_PRESETS` 声明顺序（前者已稳定，故只在严格更大面积时替换）。
 */
export function nearestTimelinePreset(width: number, height: number): TimelinePreset | null {
  if (!isFinitePositive(width) || !isFinitePositive(height)) return null;
  const sourceAspect = width / height;
  let best: TimelinePreset | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const preset of TIMELINE_PRESETS) {
    const distance = Math.abs(Math.log(sourceAspect / (preset.width / preset.height)));
    if (best === null || distance < bestDistance) {
      best = preset;
      bestDistance = distance;
      continue;
    }
    if (Math.abs(distance - bestDistance) <= 1e-12) {
      if (preset.width * preset.height > best.width * best.height) best = preset;
    }
  }
  return best;
}

function isTimelinePresetSize(width: unknown, height: unknown): boolean {
  return (
    typeof width === "number" &&
    typeof height === "number" &&
    TIMELINE_PRESETS.some((preset) => preset.width === width && preset.height === height)
  );
}

function parseSource(value: unknown, ctx: { ids: Set<string>; srcs: Set<string> }): TimelineSource | null {
  if (!isRecord(value)) return null;
  const id = value.id;
  if (!isId(id) || ctx.ids.has(id)) return null;
  const src = value.src;
  if (typeof src !== "string" || !isStorageKey(src) || ctx.srcs.has(src)) return null;
  if (!isByteLimitedText(value.label, TIMELINE_MAX_LABEL_BYTES)) return null;
  const sourceNodeId = value.sourceNodeId;
  if (
    sourceNodeId !== undefined &&
    (typeof sourceNodeId !== "string" || sourceNodeId.length > TIMELINE_MAX_ID_LENGTH)
  ) {
    return null;
  }
  const base: TimelineSourceBase = {
    id,
    src,
    label: value.label,
    ...(sourceNodeId !== undefined ? { sourceNodeId } : {}),
  };

  switch (value.kind) {
    case "video": {
      const duration = value.duration;
      const channels = value.channels;
      const hasAudio = value.hasAudio;
      const width = value.width;
      const height = value.height;
      if (!isFinitePositive(duration)) return null;
      if (channels !== 0 && channels !== 1 && channels !== 2) return null;
      if (typeof hasAudio !== "boolean" || hasAudio !== (channels > 0)) return null;
      if (typeof width !== "number" || !Number.isInteger(width) || width <= 0) return null;
      if (typeof height !== "number" || !Number.isInteger(height) || height <= 0) return null;
      return { ...base, kind: "video", duration, hasAudio, channels, width, height };
    }
    case "audio": {
      const duration = value.duration;
      const channels = value.channels;
      if (!isFinitePositive(duration)) return null;
      if (channels !== 1 && channels !== 2) return null;
      if (value.hasAudio !== true) return null;
      return { ...base, kind: "audio", duration, hasAudio: true, channels };
    }
    case "image": {
      const width = value.width;
      const height = value.height;
      if (typeof width !== "number" || !Number.isInteger(width) || width <= 0) return null;
      if (typeof height !== "number" || !Number.isInteger(height) || height <= 0) return null;
      if (Math.max(width, height) > TIMELINE_MAX_IMAGE_EDGE) return null;
      if (width * height > TIMELINE_MAX_IMAGE_PIXELS) return null;
      return { ...base, kind: "image", width, height };
    }
    default:
      return null;
  }
}

/** 源内跨度（tick）；图片片段为 0 */
export function clipSourceSpanTicks(clip: TimelineClip): number {
  return timelineTicks(clip.out) - timelineTicks(clip.in);
}

/**
 * 时间线时长（tick）：由源内跨度与 rate 派生，只取整一次。
 * 图片片段不受变速影响，时长为 `out`。
 */
export function clipDurationTicks(clip: TimelineClip, source: TimelineSource): number {
  if (source.kind === "image") return timelineTicks(clip.out);
  return Math.round(clipSourceSpanTicks(clip) / clipRate(clip));
}

export function clipDuration(clip: TimelineClip, source: TimelineSource): number {
  return timelineSeconds(clipDurationTicks(clip, source));
}

/** 文本片段与源片段的判别：文本没有 sourceId。 */
export function isTextClip(clip: TimelineAnyClip): clip is TimelineTextClip {
  return !("sourceId" in clip);
}

/** 任意片段时长（秒）：文本取持久化 duration，源片段按源与 retime 派生。 */
export function anyClipDuration(clip: TimelineAnyClip, source?: TimelineSource): number {
  return isTextClip(clip)
    ? clip.duration
    : source
      ? clipDuration(clip, source)
      : 0;
}

export function anyClipDurationTicks(clip: TimelineAnyClip, source?: TimelineSource): number {
  return isTextClip(clip)
    ? timelineTicks(clip.duration)
    : source
      ? clipDurationTicks(clip, source)
      : 0;
}

export function isVisualTrack(track: TimelineTrack): track is TimelineVideoTrack {
  return track.kind === "video";
}

export function isAudioTrack(track: TimelineTrack): track is TimelineAudioTrack {
  return track.kind === "audio";
}

export function isTextTrack(track: TimelineTrack): track is TimelineTextTrack {
  return track.kind === "text";
}

/**
 * UI 显示顺序：可视覆盖层（视频覆盖轨 + 文本轨）按插入顺序逆序在上方，
 * 主轨固定其下，音频轨随后。`data.tracks` 中可视轨越靠后，绘制层级越高；
 * 显示顺序与数组顺序的换算统一使用本函数，不在各调用方重复实现。
 */
export function timelineDisplayTrackOrder(data: TimelineNodeData): TimelineTrack[] {
  const visual = data.tracks.filter((track) => track.kind !== "audio");
  const primary = visual.find(
    (track) => track.kind === "video" && track.role === "primary",
  );
  const overlays = visual.filter((track) => track !== primary).reverse();
  return [
    ...overlays,
    ...(primary ? [primary] : []),
    ...data.tracks.filter((track) => track.kind === "audio"),
  ];
}

/** 可视轨（视频/文本）的 hidden；音频轨没有 hidden 字段，恒为可见。 */
export function isTrackHidden(track: TimelineTrack): boolean {
  return (track.kind === "video" || track.kind === "text") && track.hidden;
}

/** 视频源是否携带可混音音轨；预览音频投影、导出与音频轨放置共用 */
export function isAudibleVideoSource(source: TimelineSource): source is TimelineAudibleVideoSource {
  return source.kind === "video" && source.hasAudio && source.channels > 0;
}

/** 源是否可提供音频（音频源或带音轨视频源）；音频轨片段与音频投影的判定共用 */
export function isAudibleSource(source: TimelineSource): source is TimelineAudibleSource {
  return source.kind === "audio" || isAudibleVideoSource(source);
}

/** 文档内全部片段数：片段上限判定的唯一口径 */
export function totalClipCount(data: TimelineNodeData): number {
  return data.tracks.reduce((total, track) => total + track.clips.length, 0);
}

export function sourceMap(sources: readonly TimelineSource[]): Map<string, TimelineSource> {
  return new Map(sources.map((source) => [source.id, source]));
}

/** 文档内跨轨道按 id 查找片段：文本片段与源片段共用片段 id 空间。 */
export function clipById(data: TimelineNodeData, clipId: string): TimelineAnyClip | undefined {
  for (const track of data.tracks) {
    const clip: TimelineAnyClip | undefined = track.clips.find(
      (candidate) => candidate.id === clipId,
    );
    if (clip) return clip;
  }
  return undefined;
}

/** 片段在时间线上的派生布局（片段 + 素材 + 轨道 + 起点/终点/时长 tick） */
export interface TimelineClipLayout {
  clip: TimelineClip;
  source: TimelineSource;
  /** 源片段布局只属于可视/音频轨；文本片段使用 `TimelineTextClipLayout`。 */
  track: TimelineVideoTrack | TimelineAudioTrack;
  trackIndex: number;
  clipIndex: number;
  startTick: number;
  endTick: number;
  durationTicks: number;
}

export interface TimelineVisualClipLayout extends TimelineClipLayout {
  clip: TimelineVisualClip;
  source: TimelineVideoSource | TimelineImageSource;
  track: TimelineVideoTrack;
}

export interface TimelineAudioClipLayout extends TimelineClipLayout {
  clip: TimelineAudioClip;
  source: TimelineAudibleSource;
  track: TimelineAudioTrack;
}

/** 文本片段布局：没有素材源；时长直接来自持久化的 `duration`。 */
export interface TimelineTextClipLayout {
  clip: TimelineTextClip;
  track: TimelineTextTrack;
  trackIndex: number;
  clipIndex: number;
  startTick: number;
  endTick: number;
  durationTicks: number;
}

export type TimelineTrackLayout =
  | {
      kind: "video";
      track: TimelineVideoTrack;
      trackIndex: number;
      clips: TimelineVisualClipLayout[];
      durationTicks: number;
    }
  | {
      kind: "audio";
      track: TimelineAudioTrack;
      trackIndex: number;
      clips: TimelineAudioClipLayout[];
      durationTicks: number;
    }
  | {
      kind: "text";
      track: TimelineTextTrack;
      trackIndex: number;
      clips: TimelineTextClipLayout[];
      durationTicks: number;
    };

export type TimelineVideoTrackLayout = Extract<TimelineTrackLayout, { kind: "video" }>;
export type TimelineTextTrackLayout = Extract<TimelineTrackLayout, { kind: "text" }>;

export interface TimelineLayout {
  data: TimelineNodeData;
  tracks: TimelineTrackLayout[];
  /** 合成时长：所有片段（视频/音频/文本）终点的最大值 */
  durationTicks: number;
}

export function trackClipLayouts(
  track: TimelineVideoTrack,
  sources: ReadonlyMap<string, TimelineSource>,
  trackIndex?: number,
): TimelineVisualClipLayout[];
export function trackClipLayouts(
  track: TimelineAudioTrack,
  sources: ReadonlyMap<string, TimelineSource>,
  trackIndex?: number,
): TimelineAudioClipLayout[];
export function trackClipLayouts(
  track: TimelineTextTrack,
  sources: ReadonlyMap<string, TimelineSource>,
  trackIndex?: number,
): TimelineTextClipLayout[];
export function trackClipLayouts(
  track: TimelineTrack,
  sources: ReadonlyMap<string, TimelineSource>,
  trackIndex?: number,
): (TimelineClipLayout | TimelineTextClipLayout)[];
export function trackClipLayouts(
  track: TimelineTrack,
  sources: ReadonlyMap<string, TimelineSource>,
  trackIndex = 0,
): (TimelineClipLayout | TimelineTextClipLayout)[] {
  if (track.kind === "text") {
    return track.clips.map((clip, clipIndex) => {
      const startTick = timelineTicks(clip.start);
      const durationTicks = timelineTicks(clip.duration);
      return {
        clip,
        track,
        trackIndex,
        clipIndex,
        startTick,
        endTick: startTick + durationTicks,
        durationTicks,
      };
    });
  }
  const layouts: TimelineClipLayout[] = [];
  track.clips.forEach((clip, clipIndex) => {
    const source = sources.get(clip.sourceId);
    if (!source) return;
    if (track.kind === "video" ? source.kind === "audio" : !isAudibleSource(source)) return;
    const durationTicks = clipDurationTicks(clip, source);
    const startTick = timelineTicks(clip.start);
    layouts.push({
      clip,
      source,
      track,
      trackIndex,
      clipIndex,
      startTick,
      endTick: startTick + durationTicks,
      durationTicks,
    });
  });
  return layouts;
}

const layoutCache = new WeakMap<TimelineNodeData, TimelineLayout>();

/**
 * 文档级布局：视频/音频片段都从持久化 start 派生起点；合成时长取所有片段终点最大值。
 * 以文档引用为键缓存；文档未变化时重复调用不重建布局。
 */
export function timelineLayout(data: TimelineNodeData): TimelineLayout {
  const cached = layoutCache.get(data);
  if (cached) return cached;
  const sourceById = sourceMap(data.sources);
  let durationTicks = 0;
  const tracks: TimelineTrackLayout[] = data.tracks.map((track, trackIndex) => {
    const clips = trackClipLayouts(track, sourceById, trackIndex);
    for (const layout of clips) durationTicks = Math.max(durationTicks, layout.endTick);
    if (track.kind === "video") {
      return {
        kind: "video",
        track,
        trackIndex,
        clips: clips as TimelineVisualClipLayout[],
        durationTicks: clips.reduce((max, layout) => Math.max(max, layout.endTick), 0),
      };
    }
    if (track.kind === "text") {
      return {
        kind: "text",
        track,
        trackIndex,
        clips: clips as TimelineTextClipLayout[],
        durationTicks: clips.reduce((max, layout) => Math.max(max, layout.endTick), 0),
      };
    }
    return {
      kind: "audio",
      track,
      trackIndex,
      clips: clips as TimelineAudioClipLayout[],
      durationTicks: clips.reduce((max, layout) => Math.max(max, layout.endTick), 0),
    };
  });
  const layout: TimelineLayout = { data, tracks, durationTicks };
  layoutCache.set(data, layout);
  return layout;
}

export function clipEnd(layout: TimelineClipLayout): number {
  return timelineSeconds(layout.endTick);
}

/** 时间线时刻对应的源内时间；图片片段恒为 0（调用方负责钳制到片段范围） */
export function sourceTimeAt(layout: TimelineClipLayout, timelineTime: number): number {
  if (layout.source.kind === "image") return 0;
  return (
    layout.clip.in + (timelineTime - timelineSeconds(layout.startTick)) * clipRate(layout.clip)
  );
}

/** 源内时间 -> 时间线时刻（`sourceTimeAt` 的逆映射）；调用方负责把源时间钳制到 `[in, out]` */
export function timelineTimeAtSource(layout: TimelineClipLayout, sourceTime: number): number {
  return timelineSeconds(layout.startTick) + (sourceTime - layout.clip.in) / clipRate(layout.clip);
}

/** 播放头是否落在片段区间内（按帧量化比较，右端开区间） */
export function clipContainsTime(
  layout: Pick<TimelineClipLayout, "startTick" | "endTick">,
  timelineTime: number,
): boolean {
  if (timelineTime < 0) return false;
  const tick = timelineTicks(timelineTime);
  return tick >= layout.startTick && tick < layout.endTick;
}

interface TimelineParseTimeRules {
  /** 合法时间值 -> 120000 时间基上的整数 tick；未对齐返回 null */
  tickOf(seconds: number): number | null;
  /** 片段最短时长（tick） */
  minDurationTicks: number;
  /** 源可用时长上限（tick） */
  sourceOutTick(duration: number): number;
  /** 该版本文档是否允许片段 `retime`；v7/v6 的未知字段按既有口径丢弃 */
  allowRetime: boolean;
  /** 该版本文档是否允许文本轨；v8 及更早不识别 `kind: "text"` */
  allowText: boolean;
  /** 该版本文档是否允许文本片段 `boxWidth`；v9 及更早不识别该字段 */
  allowTextBoxWidth: boolean;
  /** 该版本文档是否允许文本片段 `boxHeight`；v10 及更早不识别该字段 */
  allowTextBoxHeight: boolean;
  /** 该版本文档是否允许片段 `animations`；v12 及更早按未知字段丢弃 */
  allowAnimations: boolean;
  /** 文本样式契约版本：v11 及更早无 `writingMode`，允许 `justify` 并归一为居中 */
  textStyleVersion: 11 | 12;
}

const V6_TICKS_PER_FRAME = TIMELINE_TICKS_PER_SECOND / 30;

const TIMELINE_V7_TIME_RULES: TimelineParseTimeRules = {
  tickOf: (seconds) => (isAlignedToTick(seconds) ? timelineTicks(seconds) : null),
  minDurationTicks: 1,
  sourceOutTick: (duration) =>
    Math.floor(duration * TIMELINE_TICKS_PER_SECOND + TICK_EPSILON * TIMELINE_TICKS_PER_SECOND),
  allowRetime: false,
  allowText: false,
  allowTextBoxWidth: false,
  allowTextBoxHeight: false,
  allowAnimations: false,
  textStyleVersion: 11,
};

const TIMELINE_V8_TIME_RULES: TimelineParseTimeRules = {
  ...TIMELINE_V7_TIME_RULES,
  allowRetime: true,
};

const TIMELINE_V9_TIME_RULES: TimelineParseTimeRules = {
  ...TIMELINE_V8_TIME_RULES,
  allowText: true,
};

const TIMELINE_V10_TIME_RULES: TimelineParseTimeRules = {
  ...TIMELINE_V9_TIME_RULES,
  allowTextBoxWidth: true,
  allowTextBoxHeight: false,
};

const TIMELINE_V11_TIME_RULES: TimelineParseTimeRules = {
  ...TIMELINE_V10_TIME_RULES,
  allowTextBoxHeight: true,
};

const TIMELINE_V12_TIME_RULES: TimelineParseTimeRules = {
  ...TIMELINE_V11_TIME_RULES,
  textStyleVersion: 12,
};

/** v13 引入 `animations`；v14 仅移除关键帧 easing，解析规则不变，当前版本继续使用。 */
const TIMELINE_V13_TIME_RULES: TimelineParseTimeRules = {
  ...TIMELINE_V12_TIME_RULES,
  allowAnimations: true,
};

const TIMELINE_V6_TIME_RULES: TimelineParseTimeRules = {
  tickOf: (seconds) => {
    const frames = seconds * 30;
    if (Math.abs(frames - Math.round(frames)) > TICK_EPSILON) return null;
    return Math.round(frames) * V6_TICKS_PER_FRAME;
  },
  minDurationTicks: V6_TICKS_PER_FRAME,
  sourceOutTick: (duration) => Math.floor(duration * 30 + TICK_EPSILON) * V6_TICKS_PER_FRAME,
  allowRetime: false,
  allowText: false,
  allowTextBoxWidth: false,
  allowTextBoxHeight: false,
  allowAnimations: false,
  textStyleVersion: 11,
};

/** 解析 v8 `retime`：存在则必须是对象，rate 合法且 maintainPitch 若存在必须是布尔；
 * 返回 null 表示非法，undefined 表示缺省（含 rate 1 + 保持音高的规范化结果）。 */
function parseRetime(value: unknown): TimelineRetime | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const rate = value.rate;
  if (!isTimelineClipRate(rate)) return null;
  const maintainPitch = value.maintainPitch;
  if (maintainPitch !== undefined && typeof maintainPitch !== "boolean") return null;
  return normalizedRetime(rate, maintainPitch !== false);
}

const TRANSFORM_ANIMATION_CHANNELS = [
  "transform.positionX",
  "transform.positionY",
  "transform.scaleX",
  "transform.scaleY",
  "transform.rotate",
] as const satisfies readonly TimelineAnimatableChannel[];
/** 图片片段没有音频：禁止 volume 通道（静态 volume 恒 0）。 */
const VISUAL_MEDIA_ANIMATION_CHANNELS = [
  ...TRANSFORM_ANIMATION_CHANNELS,
  "opacity",
] as const satisfies readonly TimelineAnimatableChannel[];
const VIDEO_ANIMATION_CHANNELS = TIMELINE_ANIMATABLE_CHANNELS;
const AUDIO_ANIMATION_CHANNELS = ["volume"] as const satisfies readonly TimelineAnimatableChannel[];
const TEXT_ANIMATION_CHANNELS = VISUAL_MEDIA_ANIMATION_CHANNELS;

const KEYFRAME_KEYS = ["id", "time", "value"] as const;

function isKeyframeValue(
  channel: TimelineAnimatableChannel,
  value: unknown,
): value is number {
  switch (channel) {
    case "transform.positionX":
    case "transform.positionY":
      return isPositionComponent(value);
    case "transform.scaleX":
    case "transform.scaleY":
      return isScaleComponent(value);
    case "transform.rotate":
      return isRotation(value);
    case "opacity":
      return isUnitInterval(value);
    case "volume":
      return isClipVolumeDb(value);
  }
}

/**
 * 解析片段 `animations`（关键帧 Spec 规则 1）：缺省返回 undefined；通道白名单、
 * 升序/范围/上限/id 唯一任一非法即整包拒绝；关键帧只允许 id/time/value。
 */
function parseAnimations(
  value: unknown,
  allowed: readonly TimelineAnimatableChannel[],
  durationTicks: number,
  ctx: { ids: Set<string> },
): { ok: true; value: TimelineClipAnimations | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (!isRecord(value)) return { ok: false };
  const allowedSet = new Set<string>(allowed);
  const animations: TimelineClipAnimations = {};
  let total = 0;
  for (const [channel, rawKeyframes] of Object.entries(value)) {
    if (!allowedSet.has(channel)) return { ok: false };
    if (
      !Array.isArray(rawKeyframes) ||
      rawKeyframes.length === 0 ||
      rawKeyframes.length > TIMELINE_MAX_KEYFRAMES_PER_CHANNEL
    ) {
      return { ok: false };
    }
    total += rawKeyframes.length;
    if (total > TIMELINE_MAX_KEYFRAMES_PER_CLIP) return { ok: false };
    const typedChannel = channel as TimelineAnimatableChannel;
    const keyframes: TimelineKeyframe[] = [];
    let previousTime = -1;
    for (const rawKeyframe of rawKeyframes) {
      if (!isRecord(rawKeyframe) || !hasOnlyKeys(rawKeyframe, KEYFRAME_KEYS)) return { ok: false };
      const id = rawKeyframe.id;
      if (!isId(id) || ctx.ids.has(id)) return { ok: false };
      const time = rawKeyframe.time;
      if (
        typeof time !== "number" ||
        !Number.isInteger(time) ||
        time < 0 ||
        time > durationTicks ||
        time <= previousTime
      ) {
        return { ok: false };
      }
      if (!isKeyframeValue(typedChannel, rawKeyframe.value)) return { ok: false };
      ctx.ids.add(id);
      keyframes.push({ id, time, value: rawKeyframe.value });
      previousTime = time;
    }
    animations[typedChannel] = keyframes;
  }
  return {
    ok: true,
    value: Object.keys(animations).length > 0 ? animations : undefined,
  };
}

function parseVisualClip(
  value: unknown,
  ctx: { ids: Set<string>; sourceById: Map<string, TimelineSource> },
  rules: TimelineParseTimeRules,
): TimelineVisualClip | null {
  if (!isRecord(value)) return null;
  const id = value.id;
  if (!isId(id) || ctx.ids.has(id)) return null;
  const sourceId = value.sourceId;
  if (typeof sourceId !== "string") return null;
  const source = ctx.sourceById.get(sourceId);
  if (!source || source.kind === "audio") return null;

  const inValue = value.in;
  const outValue = value.out;
  const startValue = value.start;
  if (
    typeof inValue !== "number" ||
    typeof outValue !== "number" ||
    typeof startValue !== "number" ||
    !Number.isFinite(inValue) ||
    !Number.isFinite(outValue) ||
    !Number.isFinite(startValue)
  ) {
    return null;
  }
  const inTick = rules.tickOf(inValue);
  const outTick = rules.tickOf(outValue);
  const startTick = rules.tickOf(startValue);
  if (inTick === null || outTick === null || startTick === null) return null;
  if (startTick < 0) return null;

  if (source.kind === "image") {
    if (rules.allowRetime && value.retime !== undefined) return null;
    if (inTick !== 0) return null;
    if (outTick < rules.minDurationTicks) return null;
    if (value.volume !== TIMELINE_DEFAULT_CLIP_VOLUME_DB) return null;
    if (value.muted !== undefined && value.muted !== false) return null;
    if (value.sourceAudioEnabled !== undefined) return null;
    const transform = parseTransform(value.transform);
    const opacity = value.opacity;
    const blendMode = value.blendMode;
    if (!transform || !isUnitInterval(opacity) || !isTimelineBlendMode(blendMode)) return null;
    // 片段 ID 必须在解析关键帧前占用：关键帧解析会把自身 ID 加入同一集合，
    // 若片段 ID 到关键帧解析后才加入，关键帧就能复用自己片段的 ID（规则 1）。
    ctx.ids.add(id);
    const animations = rules.allowAnimations
      ? parseAnimations(value.animations, VISUAL_MEDIA_ANIMATION_CHANNELS, outTick, ctx)
      : ({ ok: true, value: undefined } as const);
    if (!animations.ok) return null;
    return {
      id,
      sourceId,
      start: startValue,
      in: inValue,
      out: outValue,
      volume: TIMELINE_DEFAULT_CLIP_VOLUME_DB,
      ...(value.muted === false ? { muted: false } : {}),
      transform,
      opacity,
      blendMode,
      ...(animations.value !== undefined ? { animations: animations.value } : {}),
    };
  }

  if (inTick < 0 || outTick - inTick < rules.minDurationTicks) return null;
  if (outTick > rules.sourceOutTick(source.duration)) return null;
  const retime = rules.allowRetime ? parseRetime(value.retime) : undefined;
  if (retime === null) return null;
  const sourceSpanTicks = outTick - inTick;
  const durationTicks = Math.round(sourceSpanTicks / (retime?.rate ?? 1));
  if (durationTicks < 1) return null;
  const volume = value.volume;
  if (!isClipVolumeDb(volume)) return null;
  const muted = value.muted;
  if (muted !== undefined && typeof muted !== "boolean") return null;
  const sourceAudioEnabled = value.sourceAudioEnabled;
  if (sourceAudioEnabled !== undefined) {
    if (typeof sourceAudioEnabled !== "boolean") return null;
    // 字段只对「视频源 + 有音轨」有意义；显式 true 与缺省等价，归一化为缺省
    if (!isAudibleVideoSource(source)) return null;
  }
  const transform = parseTransform(value.transform);
  const opacity = value.opacity;
  const blendMode = value.blendMode;
  if (!transform || !isUnitInterval(opacity) || !isTimelineBlendMode(blendMode)) return null;
  // 同图片分支：片段 ID 先于关键帧占用，禁止关键帧复用片段 ID。
  ctx.ids.add(id);
  const animations = rules.allowAnimations
    ? parseAnimations(value.animations, VIDEO_ANIMATION_CHANNELS, durationTicks, ctx)
    : ({ ok: true, value: undefined } as const);
  if (!animations.ok) return null;
  return {
    id,
    sourceId,
    start: startValue,
    in: inValue,
    out: outValue,
    volume,
    ...(muted !== undefined ? { muted } : {}),
    ...(retime !== undefined ? { retime } : {}),
    ...(sourceAudioEnabled === false ? { sourceAudioEnabled: false } : {}),
    transform,
    opacity,
    blendMode,
    ...(animations.value !== undefined ? { animations: animations.value } : {}),
  };
}

function parseAudioClip(
  value: unknown,
  ctx: { ids: Set<string>; sourceById: Map<string, TimelineSource> },
  rules: TimelineParseTimeRules,
): TimelineAudioClip | null {
  if (!isRecord(value)) return null;
  const id = value.id;
  if (!isId(id) || ctx.ids.has(id)) return null;
  const sourceId = value.sourceId;
  if (typeof sourceId !== "string") return null;
  const source = ctx.sourceById.get(sourceId);
  if (!source || !isAudibleSource(source)) return null;

  const inValue = value.in;
  const outValue = value.out;
  const startValue = value.start;
  if (
    typeof inValue !== "number" ||
    typeof outValue !== "number" ||
    typeof startValue !== "number" ||
    !Number.isFinite(inValue) ||
    !Number.isFinite(outValue) ||
    !Number.isFinite(startValue)
  ) {
    return null;
  }
  const inTick = rules.tickOf(inValue);
  const outTick = rules.tickOf(outValue);
  const startTick = rules.tickOf(startValue);
  if (inTick === null || outTick === null || startTick === null) return null;
  if (startTick < 0) return null;

  if (inTick < 0 || outTick - inTick < rules.minDurationTicks) return null;
  if (outTick > rules.sourceOutTick(source.duration)) return null;
  const retime = rules.allowRetime ? parseRetime(value.retime) : undefined;
  if (retime === null) return null;
  const sourceSpanTicks = outTick - inTick;
  const durationTicks = Math.round(sourceSpanTicks / (retime?.rate ?? 1));
  if (durationTicks < 1) return null;

  const volume = value.volume;
  if (!isClipVolumeDb(volume)) return null;
  if (value.sourceAudioEnabled !== undefined) return null;
  // 音频片段没有视觉属性：显式携带 transform/opacity/blendMode 视为非法文档
  if (
    value.transform !== undefined ||
    value.opacity !== undefined ||
    value.blendMode !== undefined
  ) {
    return null;
  }
  const muted = value.muted;
  if (muted !== undefined && typeof muted !== "boolean") return null;
  // 片段 ID 先于关键帧占用，禁止关键帧复用片段 ID（规则 1）。
  ctx.ids.add(id);
  const animations = rules.allowAnimations
    ? parseAnimations(value.animations, AUDIO_ANIMATION_CHANNELS, durationTicks, ctx)
    : ({ ok: true, value: undefined } as const);
  if (!animations.ok) return null;
  return {
    id,
    sourceId,
    in: inValue,
    out: outValue,
    start: startValue,
    volume,
    ...(muted !== undefined ? { muted } : {}),
    ...(retime !== undefined ? { retime } : {}),
    ...(animations.value !== undefined ? { animations: animations.value } : {}),
  };
}

/**
 * 主轨片段必须从 0 开始、首尾相接；覆盖轨按绝对 start 允许空隙，
 * 但必须按起点升序存储且互不重叠（落点插入与后续右移都以此为前提）。
 */
function visualClipsMatchRole(
  clips: readonly TimelineVisualClip[],
  role: "primary" | "overlay" | undefined,
  sourceById: Map<string, TimelineSource>,
): boolean {
  let previousEnd = 0;
  for (const clip of clips) {
    const start = timelineTicks(clip.start);
    if (role === "primary" ? start !== previousEnd : start < previousEnd) return false;
    const source = sourceById.get(clip.sourceId);
    if (!source) return false;
    previousEnd = start + clipDurationTicks(clip, source);
  }
  return true;
}

function audioClipsDoNotOverlap(
  clips: TimelineAudioClip[],
  sourceById: Map<string, TimelineSource>,
): boolean {
  const intervals = clips
    .map((clip) => {
      const source = sourceById.get(clip.sourceId);
      if (!source) return null;
      return { start: timelineTicks(clip.start), end: timelineTicks(clip.start) + clipDurationTicks(clip, source) };
    })
    .filter((interval): interval is { start: number; end: number } => interval !== null)
    .sort((a, b) => a.start - b.start);
  for (let i = 1; i < intervals.length; i += 1) {
    if (intervals[i].start < intervals[i - 1].end) return false;
  }
  return true;
}

/** v12 之前的样式键：无 `writingMode`。 */
const TEXT_STYLE_KEYS_V11 = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "color",
  "textAlign",
  "verticalAlign",
  "lineHeight",
  "letterSpacing",
  "textDecoration",
  "backgroundColor",
  "backgroundPaddingX",
  "backgroundPaddingY",
  "backgroundRadius",
  "backgroundOffsetX",
  "backgroundOffsetY",
  "strokeColor",
  "strokeWidth",
  "shadowColor",
  "shadowBlur",
  "shadowOffsetX",
  "shadowOffsetY",
] as const satisfies readonly (keyof TimelineTextStyle)[];

const TEXT_STYLE_KEYS = [
  ...TEXT_STYLE_KEYS_V11,
  "writingMode",
] as const satisfies readonly (keyof TimelineTextStyle)[];

/** 选区覆盖不允许书写方向：`writingMode` 是块级字段。 */
const TEXT_RANGE_STYLE_KEYS = TEXT_STYLE_KEYS_V11;

const TEXT_CLIP_KEYS = new Set([
  "id",
  "start",
  "duration",
  "text",
  "style",
  "ranges",
  "boxWidth",
  "boxHeight",
  "transform",
  "opacity",
  "blendMode",
  "animations",
]);

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(value).every((key) => set.has(key));
}

function isFontWeight(value: unknown): value is FontWeight {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 100 &&
    value <= 900 &&
    value % 100 === 0
  );
}

/** 文本样式字段的唯一校验入口；返回 null 表示非法，undefined 继续用哨兵包装。 */
function parseTextStyleField(
  key: keyof TimelineTextStyle,
  value: unknown,
  textStyleVersion: 11 | 12,
): { ok: true; value: unknown } | { ok: false } {
  switch (key) {
    case "fontFamily":
      return isFontFamily(value) ? { ok: true, value } : { ok: false };
    case "fontSize":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= TIMELINE_TEXT_FONT_SIZE_MIN &&
        value <= TIMELINE_TEXT_FONT_SIZE_MAX
        ? { ok: true, value }
        : { ok: false };
    case "fontWeight":
      return isFontWeight(value) ? { ok: true, value } : { ok: false };
    case "fontStyle":
      return value === "normal" || value === "italic" ? { ok: true, value } : { ok: false };
    case "color":
    case "strokeColor":
    case "shadowColor": {
      const color = normalizeTimelineTextColor(value);
      return color ? { ok: true, value: color } : { ok: false };
    }
    case "backgroundColor": {
      const color = normalizeTimelineTextColor(value, true);
      return color ? { ok: true, value: color } : { ok: false };
    }
    case "textAlign":
      if (value === "left" || value === "center" || value === "right") return { ok: true, value };
      // v11 及更早支持两端对齐；v12 起并入居中。
      return textStyleVersion === 11 && value === "justify"
        ? { ok: true, value: "center" }
        : { ok: false };
    case "verticalAlign":
      return value === "top" || value === "middle" || value === "bottom"
        ? { ok: true, value }
        : { ok: false };
    case "writingMode":
      return value === "horizontal" || value === "vertical" ? { ok: true, value } : { ok: false };
    case "lineHeight":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= TIMELINE_TEXT_LINE_HEIGHT_MIN &&
        value <= TIMELINE_TEXT_LINE_HEIGHT_MAX
        ? { ok: true, value }
        : { ok: false };
    case "letterSpacing":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= TIMELINE_TEXT_LETTER_SPACING_MIN &&
        value <= TIMELINE_TEXT_LETTER_SPACING_MAX
        ? { ok: true, value }
        : { ok: false };
    case "textDecoration":
      return value === "none" || value === "underline" || value === "line-through"
        ? { ok: true, value }
        : { ok: false };
    case "backgroundPaddingX":
    case "backgroundPaddingY":
    case "backgroundRadius":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= TIMELINE_TEXT_BACKGROUND_PADDING_MAX
        ? { ok: true, value }
        : { ok: false };
    case "backgroundOffsetX":
    case "backgroundOffsetY":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= -TIMELINE_TEXT_BACKGROUND_OFFSET_MAX &&
        value <= TIMELINE_TEXT_BACKGROUND_OFFSET_MAX
        ? { ok: true, value }
        : { ok: false };
    case "strokeWidth":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= TIMELINE_TEXT_STROKE_WIDTH_MAX
        ? { ok: true, value }
        : { ok: false };
    case "shadowBlur":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= TIMELINE_TEXT_SHADOW_BLUR_MAX
        ? { ok: true, value }
        : { ok: false };
    case "shadowOffsetX":
    case "shadowOffsetY":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= -TIMELINE_TEXT_SHADOW_OFFSET_MAX &&
        value <= TIMELINE_TEXT_SHADOW_OFFSET_MAX
        ? { ok: true, value }
        : { ok: false };
  }
}

function parseTextStyle(value: unknown, rules: TimelineParseTimeRules): TimelineTextStyle | null {
  if (!isRecord(value)) return null;
  const keys = rules.textStyleVersion === 12 ? TEXT_STYLE_KEYS : TEXT_STYLE_KEYS_V11;
  if (!hasOnlyKeys(value, keys)) return null;
  const style = {} as TimelineTextStyle;
  for (const key of keys) {
    if (value[key] === undefined) return null;
    const parsed = parseTextStyleField(key, value[key], rules.textStyleVersion);
    if (!parsed.ok) return null;
    Object.assign(style, { [key]: parsed.value });
  }
  if (rules.textStyleVersion === 11) {
    // v11 无书写方向字段：按横向迁移，纵向对齐固定居中（两端对齐已在上面的字段校验中归一）。
    style.writingMode = "horizontal";
    style.verticalAlign = "middle";
  }
  return style;
}

function parseTextRangeStyle(
  value: unknown,
  rules: TimelineParseTimeRules,
): Partial<TimelineTextStyle> | null {
  if (!isRecord(value) || !hasOnlyKeys(value, TEXT_RANGE_STYLE_KEYS)) return null;
  const keys = Object.keys(value) as (keyof TimelineTextStyle)[];
  if (keys.length === 0) return null;
  const style: Partial<TimelineTextStyle> = {};
  for (const key of keys) {
    const parsed = parseTextStyleField(key, value[key], rules.textStyleVersion);
    if (!parsed.ok) return null;
    Object.assign(style, { [key]: parsed.value });
  }
  return style;
}

function parseTextRanges(
  value: unknown,
  text: string,
  rules: TimelineParseTimeRules,
): TimelineTextRangeStyle[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return null;
  const ranges: TimelineTextRangeStyle[] = [];
  let previousEnd = 0;
  for (const rawRange of value) {
    if (!isRecord(rawRange) || !hasOnlyKeys(rawRange, ["start", "end", "style"])) return null;
    const start = rawRange.start;
    const end = rawRange.end;
    if (
      typeof start !== "number" ||
      typeof end !== "number" ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end <= start ||
      end > text.length
    ) {
      return null;
    }
    if (start < previousEnd) return null;
    if (!isSurrogateBoundary(text, start) || !isSurrogateBoundary(text, end)) return null;
    const style = parseTextRangeStyle(rawRange.style, rules);
    if (!style) return null;
    ranges.push({ start, end, style });
    previousEnd = end;
  }
  return ranges;
}

/** 片段级盒尺寸字段：缺省允许；出现时要求版本识别，且为正有限数、不超过技术上限。 */
function parseTextBoxDimension(
  value: unknown,
  allowed: boolean,
  max: number,
): { ok: true; value: number | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (!allowed) return { ok: false };
  if (
    typeof value !== "number"
    || !Number.isFinite(value)
    || value <= 0
    || value > max
  ) return { ok: false };
  return { ok: true, value };
}

function parseTextClip(
  value: unknown,
  ctx: { ids: Set<string> },
  minDurationTicks: number,
  rules: TimelineParseTimeRules,
): TimelineTextClip | null {
  if (!isRecord(value) || !hasOnlyKeys(value, [...TEXT_CLIP_KEYS])) return null;
  const boxWidth = parseTextBoxDimension(
    value.boxWidth,
    rules.allowTextBoxWidth,
    TIMELINE_TEXT_BOX_WIDTH_MAX,
  );
  const boxHeight = parseTextBoxDimension(
    value.boxHeight,
    rules.allowTextBoxHeight,
    TIMELINE_TEXT_BOX_HEIGHT_MAX,
  );
  if (!boxWidth.ok || !boxHeight.ok) return null;
  const id = value.id;
  if (!isId(id) || ctx.ids.has(id)) return null;

  const start = value.start;
  const duration = value.duration;
  if (
    typeof start !== "number" ||
    typeof duration !== "number" ||
    !Number.isFinite(start) ||
    !Number.isFinite(duration) ||
    !isAlignedToTick(start) ||
    !isAlignedToTick(duration)
  ) {
    return null;
  }
  const startTick = timelineTicks(start);
  const durationTick = timelineTicks(duration);
  if (startTick < 0 || durationTick < minDurationTicks) return null;

  const text = value.text;
  if (typeof text !== "string" || normalizeTimelineText(text) !== text) return null;
  if (text.trim().length === 0 || !timelineTextWithinLimit(text)) return null;

  const style = parseTextStyle(value.style, rules);
  if (!style) return null;
  const ranges = parseTextRanges(value.ranges, text, rules);
  if (ranges === null) return null;
  const transform = parseTransform(value.transform);
  const opacity = value.opacity;
  const blendMode = value.blendMode;
  if (!transform || !isUnitInterval(opacity) || !isTimelineBlendMode(blendMode)) return null;
  // 片段 ID 先于关键帧占用，禁止关键帧复用片段 ID（规则 1）。
  ctx.ids.add(id);
  const animations = rules.allowAnimations
    ? parseAnimations(value.animations, TEXT_ANIMATION_CHANNELS, durationTick, ctx)
    : ({ ok: true, value: undefined } as const);
  if (!animations.ok) return null;

  return {
    id,
    start,
    duration,
    text,
    style,
    ...(ranges && ranges.length > 0 ? { ranges } : {}),
    ...(boxWidth.value !== undefined ? { boxWidth: boxWidth.value } : {}),
    ...(boxHeight.value !== undefined ? { boxHeight: boxHeight.value } : {}),
    transform,
    opacity,
    blendMode,
    ...(animations.value !== undefined ? { animations: animations.value } : {}),
  };
}

function textClipsDoNotOverlap(clips: readonly TimelineTextClip[]): boolean {
  let previousEnd = -1;
  for (const clip of clips) {
    const start = timelineTicks(clip.start);
    if (start < previousEnd) return false;
    previousEnd = start + timelineTicks(clip.duration);
  }
  return true;
}

function parseTextTrack(
  value: Record<string, unknown>,
  id: string,
  name: string | undefined,
  ctx: { ids: Set<string> },
  minDurationTicks: number,
  rules: TimelineParseTimeRules,
): TimelineTextTrack | null {
  if (!hasOnlyKeys(value, ["id", "name", "kind", "hidden", "clips"])) return null;
  if (typeof value.hidden !== "boolean") return null;
  if (!Array.isArray(value.clips)) return null;
  const clips: TimelineTextClip[] = [];
  for (const rawClip of value.clips) {
    const clip = parseTextClip(rawClip, ctx, minDurationTicks, rules);
    if (!clip) return null;
    clips.push(clip);
  }
  if (!textClipsDoNotOverlap(clips)) return null;
  return {
    id,
    ...(name !== undefined ? { name } : {}),
    kind: "text",
    hidden: value.hidden,
    clips,
  };
}

function parseTrack(
  value: unknown,
  ctx: { ids: Set<string>; sourceById: Map<string, TimelineSource> },
  rules: TimelineParseTimeRules,
  minTextDurationTicks: number,
): TimelineTrack | null {
  if (!isRecord(value)) return null;
  const id = value.id;
  if (!isId(id) || ctx.ids.has(id)) return null;
  if (value.kind !== "video" && value.kind !== "audio" && value.kind !== "text") return null;
  if (value.kind === "text" && !rules.allowText) return null;
  const name = value.name;
  if (name !== undefined && !isByteLimitedText(name, TIMELINE_MAX_TRACK_NAME_BYTES)) return null;
  // 轨道 ID 必须在解析片段前占用：片段解析会把自身 ID 加入同一集合，
  // 若轨道 ID 到片段解析后才加入，片段就能复用自己轨道的 ID（规则 2.2）。
  ctx.ids.add(id);
  if (value.kind === "text") {
    return parseTextTrack(value, id, name, ctx, minTextDurationTicks, rules);
  }

  const role: "primary" | "overlay" | undefined =
    value.kind === "video" && (value.role === "primary" || value.role === "overlay")
      ? value.role
      : undefined;
  if (value.kind === "video" && !role) return null;
  const hidden = value.hidden;
  if (value.kind === "video") {
    if (typeof hidden !== "boolean") return null;
  } else if (hidden !== undefined) {
    return null;
  }
  if (!isUnitInterval(value.volume)) return null;
  if (typeof value.muted !== "boolean") return null;
  if (!Array.isArray(value.clips)) return null;
  const common = {
    id,
    ...(name !== undefined ? { name } : {}),
    volume: value.volume,
    muted: value.muted,
  };

  if (value.kind === "video") {
    const clips: TimelineVisualClip[] = [];
    for (const rawClip of value.clips) {
      const clip = parseVisualClip(rawClip, ctx, rules);
      if (!clip) return null;
      clips.push(clip);
    }
    const videoRole = role as "primary" | "overlay";
    if (!visualClipsMatchRole(clips, videoRole, ctx.sourceById)) return null;
    return { ...common, kind: "video", role: videoRole, hidden: hidden as boolean, clips };
  }

  const clips: TimelineAudioClip[] = [];
  for (const rawClip of value.clips) {
    const clip = parseAudioClip(rawClip, ctx, rules);
    if (!clip) return null;
    clips.push(clip);
  }
  if (!audioClipsDoNotOverlap(clips, ctx.sourceById)) return null;
  return { ...common, kind: "audio", clips };
}

function parseTimelineDocument(
  input: Record<string, unknown>,
  rules: TimelineParseTimeRules,
  fps: TimelineFrameRate,
): TimelineParseResult {
  if (!isTimelinePresetSize(input.width, input.height)) return { ok: false, reason: "preset" };
  if (!isByteLimitedText(input.label, TIMELINE_MAX_LABEL_BYTES)) return { ok: false, reason: "label" };
  if (!Array.isArray(input.sources)) {
    return { ok: false, reason: "sources" };
  }

  const ctx = { ids: new Set<string>(), srcs: new Set<string>(), sourceById: new Map<string, TimelineSource>() };
  const sources: TimelineSource[] = [];
  for (const rawSource of input.sources) {
    const source = parseSource(rawSource, ctx);
    if (!source) return { ok: false, reason: "sources" };
    sources.push(source);
    ctx.ids.add(source.id);
    ctx.srcs.add(source.src);
    ctx.sourceById.set(source.id, source);
  }

  if (!Array.isArray(input.tracks) || input.tracks.length < 1) return { ok: false, reason: "tracks" };
  const tracks: TimelineTrack[] = [];
  let primaryCount = 0;
  let clipCount = 0;
  // 解析只要求非零 tick：降低帧率后，原本 1 帧的文本片段可能短于新帧长，
  // 文档仍必须可读。新建/裁剪路径由 operations 的 minClipTicks 保证 ≥1 帧。
  const minTextDurationTicks = 1;
  for (const rawTrack of input.tracks) {
    const track = parseTrack(rawTrack, ctx, rules, minTextDurationTicks);
    if (!track) return { ok: false, reason: "tracks" };
    if (track.kind === "video" && track.role === "primary") primaryCount += 1;
    clipCount += track.clips.length;
    tracks.push(track);
  }
  if (primaryCount !== 1) return { ok: false, reason: "tracks" };
  const primaryIndex = tracks.findIndex((track) => track.kind === "video" && track.role === "primary");
  // 主轨必须是可视堆栈最底层：文本轨与视频覆盖轨都排在主轨之后。
  const visualTracks = tracks.filter((track) => track.kind !== "audio");
  if (visualTracks[0]?.id !== tracks[primaryIndex].id) {
    return { ok: false, reason: "tracks" };
  }
  if (clipCount > TIMELINE_MAX_CLIPS) return { ok: false, reason: "limits" };

  const data: TimelineNodeData = {
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    label: input.label,
    width: input.width as number,
    height: input.height as number,
    fps: { numerator: fps.numerator, denominator: fps.denominator },
    sources,
    tracks,
  };
  return { ok: true, data };
}

/**
 * 解析并校验时间线节点数据（加载 / 剪贴板 / 编辑器打开 / 保存 / 导出前共用）。
 * 返回的是重建后的干净对象：未知字段被丢弃，所有数组/对象均为新引用。
 * v14 是唯一写出版本；v13…v6 文档迁移为 v14，v5 及更早整包拒绝。
 */
export function parseTimelineData(value: unknown): TimelineParseResult {
  if (!isRecord(value)) return { ok: false, reason: "shape" };
  if (value.schemaVersion === TIMELINE_SCHEMA_VERSION_V6) return migrateTimelineDataV6(value);
  if (value.schemaVersion === TIMELINE_SCHEMA_VERSION_V7) return migrateTimelineDataV7(value);
  if (value.schemaVersion === TIMELINE_SCHEMA_VERSION_V8) return migrateTimelineDataV8(value);
  if (value.schemaVersion === TIMELINE_SCHEMA_VERSION_V9) return migrateTimelineDataV9(value);
  if (value.schemaVersion === TIMELINE_SCHEMA_VERSION_V10) return migrateTimelineDataV10(value);
  if (value.schemaVersion === TIMELINE_SCHEMA_VERSION_V11) return migrateTimelineDataV11(value);
  if (value.schemaVersion === TIMELINE_SCHEMA_VERSION_V12) return migrateTimelineDataV12(value);
  if (value.schemaVersion === TIMELINE_SCHEMA_VERSION_V13) return migrateTimelineDataV13(value);
  if (value.schemaVersion !== TIMELINE_SCHEMA_VERSION) return { ok: false, reason: "version" };
  const fps = value.fps;
  if (!isTimelineFrameRate(fps)) return { ok: false, reason: "fps" };
  return parseTimelineDocument(value, TIMELINE_V13_TIME_RULES, fps);
}

/** 移除 v13 关键帧上的历史 `easing` 字段；其余结构不动，交给 v14 完整校验。 */
function stripLegacyKeyframeEasing(tracks: unknown): unknown {
  if (!Array.isArray(tracks)) return tracks;
  return tracks.map((track) => {
    if (!isRecord(track) || !Array.isArray(track.clips)) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => {
        if (!isRecord(clip) || !isRecord(clip.animations)) return clip;
        const animations: Record<string, unknown> = {};
        for (const [channel, keyframes] of Object.entries(clip.animations)) {
          animations[channel] = Array.isArray(keyframes)
            ? keyframes.map((keyframe) => {
                if (!isRecord(keyframe) || !("easing" in keyframe)) return keyframe;
                const next: Record<string, unknown> = { ...keyframe };
                delete next.easing;
                return next;
              })
            : keyframes;
        }
        return { ...clip, animations };
      }),
    };
  });
}

/**
 * v13 -> v14：v13 允许关键帧段级 easing；v14 起固定线性。迁移先移除关键帧上的
 * `easing` 字段（关键帧本身保留），再升版本重走完整校验。
 */
function migrateTimelineDataV13(value: Record<string, unknown>): TimelineParseResult {
  const fps = value.fps;
  if (!isTimelineFrameRate(fps)) return { ok: false, reason: "fps" };
  return parseTimelineData({
    ...value,
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    tracks: stripLegacyKeyframeEasing(value.tracks),
  });
}

/** v12 -> v13 -> v14：先按 v12 规则校验（`animations` 按未知字段丢弃），再升版本重走完整 v14 校验。 */
function migrateTimelineDataV12(value: Record<string, unknown>): TimelineParseResult {
  const fps = value.fps;
  if (!isTimelineFrameRate(fps)) return { ok: false, reason: "fps" };
  const v12Result = parseTimelineDocument(value, TIMELINE_V12_TIME_RULES, fps);
  if (!v12Result.ok) return v12Result;
  return parseTimelineData({ ...v12Result.data, schemaVersion: TIMELINE_SCHEMA_VERSION });
}

/** v11 -> v12 -> v13 -> v14：先按 v11 规则校验（无 writingMode、允许 justify），再升版本重走完整校验。 */
function migrateTimelineDataV11(value: Record<string, unknown>): TimelineParseResult {
  const fps = value.fps;
  if (!isTimelineFrameRate(fps)) return { ok: false, reason: "fps" };
  const v11Result = parseTimelineDocument(value, TIMELINE_V11_TIME_RULES, fps);
  if (!v11Result.ok) return v11Result;
  return parseTimelineData({ ...v11Result.data, schemaVersion: TIMELINE_SCHEMA_VERSION });
}

/** v10 -> v11 -> v12 -> v13 -> v14：先按 v10 规则校验（不识别 boxHeight），再升版本重走完整校验。 */
function migrateTimelineDataV10(value: Record<string, unknown>): TimelineParseResult {
  const fps = value.fps;
  if (!isTimelineFrameRate(fps)) return { ok: false, reason: "fps" };
  const v10Result = parseTimelineDocument(value, TIMELINE_V10_TIME_RULES, fps);
  if (!v10Result.ok) return v10Result;
  return parseTimelineData({ ...v10Result.data, schemaVersion: TIMELINE_SCHEMA_VERSION });
}

/** v9 -> v10 -> v11 -> v12 -> v13 -> v14：先按 v9 规则校验（不识别 boxWidth），再升版本重走完整校验。 */
function migrateTimelineDataV9(value: Record<string, unknown>): TimelineParseResult {
  const fps = value.fps;
  if (!isTimelineFrameRate(fps)) return { ok: false, reason: "fps" };
  const v9Result = parseTimelineDocument(value, TIMELINE_V9_TIME_RULES, fps);
  if (!v9Result.ok) return v9Result;
  return parseTimelineData({ ...v9Result.data, schemaVersion: TIMELINE_SCHEMA_VERSION });
}

/** v8 -> v9 -> v10 -> v11 -> v12 -> v13 -> v14：先按 v8 规则校验（不识别文本轨），再升版本重走完整校验。 */
function migrateTimelineDataV8(value: Record<string, unknown>): TimelineParseResult {
  const fps = value.fps;
  if (!isTimelineFrameRate(fps)) return { ok: false, reason: "fps" };
  const v8Result = parseTimelineDocument(value, TIMELINE_V8_TIME_RULES, fps);
  if (!v8Result.ok) return v8Result;
  return parseTimelineData({ ...v8Result.data, schemaVersion: TIMELINE_SCHEMA_VERSION });
}

/**
 * v7 -> v8 -> … -> v14：先按 v7 规则校验（丢弃 v7 未定义的 `retime` 未知字段），
 * 再把版本升到当前版本并重走完整校验。迁移不改写任何时间数值。
 */
function migrateTimelineDataV7(value: Record<string, unknown>): TimelineParseResult {
  const fps = value.fps;
  if (!isTimelineFrameRate(fps)) return { ok: false, reason: "fps" };
  const v7Result = parseTimelineDocument(value, TIMELINE_V7_TIME_RULES, fps);
  if (!v7Result.ok) return v7Result;
  return parseTimelineData({ ...v7Result.data, schemaVersion: TIMELINE_SCHEMA_VERSION });
}

/**
 * v6 -> v7 -> … -> v14：先按 v6 的 30fps 帧网格校验（含源时长上界），再把版本与 `fps`
 * 改为当前形态并重走完整解析。迁移不改写任何时间数值。
 */
function migrateTimelineDataV6(value: Record<string, unknown>): TimelineParseResult {
  if (value.fps !== 30) return { ok: false, reason: "fps" };
  const v6Result = parseTimelineDocument(value, TIMELINE_V6_TIME_RULES, TIMELINE_DEFAULT_FRAME_RATE);
  if (!v6Result.ok) return v6Result;
  return parseTimelineData({
    ...v6Result.data,
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    fps: {
      numerator: TIMELINE_DEFAULT_FRAME_RATE.numerator,
      denominator: TIMELINE_DEFAULT_FRAME_RATE.denominator,
    },
  });
}

/** 新建时间线 id（source / track / clip 共用，文档内唯一由 parseTimelineData 保证） */
export function createTimelineId(): string {
  return crypto.randomUUID();
}

export function createTimelineTrack(kind: "video", name?: string, role?: "primary" | "overlay"): TimelineVideoTrack;
export function createTimelineTrack(kind: "audio", name?: string): TimelineAudioTrack;
export function createTimelineTrack(kind: "text", name?: string): TimelineTextTrack;
export function createTimelineTrack(
  kind: TimelineTrackKind,
  name?: string,
  role?: "primary" | "overlay",
): TimelineTrack;
export function createTimelineTrack(
  kind: TimelineTrackKind,
  name?: string,
  role: "primary" | "overlay" = "overlay",
): TimelineTrack {
  const base = {
    id: createTimelineId(),
    ...(name ? { name } : {}),
    volume: 1,
    muted: false,
  };
  if (kind === "text") {
    return { id: base.id, ...(name ? { name } : {}), kind: "text", hidden: false, clips: [] };
  }
  return kind === "video"
    ? { ...base, kind: "video", role, hidden: false, clips: [] }
    : { ...base, kind: "audio", clips: [] };
}

/** 新建空时间线：默认 1920×1080 / 30 fps + 1 主视频轨 + 1 音频轨 */
export function createEmptyTimelineData(label = ""): TimelineNodeData {
  return {
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    label,
    width: 1920,
    height: 1080,
    fps: createDefaultTimelineFrameRate(),
    sources: [],
    tracks: [createTimelineTrack("video", undefined, "primary"), createTimelineTrack("audio")],
  };
}

/** 深拷贝草稿；时间线文档只含 JSON 值，structuredClone 保留字段类型且不共享引用 */
export function cloneTimelineData(data: TimelineNodeData): TimelineNodeData {
  return structuredClone(data);
}

function canonicalClip<T extends TimelineClip>(clip: T): T {
  const normalized = clip.muted === false ? { ...clip, muted: undefined } : clip;
  const retime = normalized.retime;
  if (!retime) return normalized;
  const canonical = normalizedRetime(retime.rate, retime.maintainPitch !== false);
  if (!canonical) {
    const { retime: _retime, ...rest } = normalized;
    return rest as T;
  }
  return { ...normalized, retime: canonical };
}

/** 视频/音频轨道的片段数组类型不同，收窄只在这里做一次；文本片段没有可省字段。 */
function canonicalTrack(track: TimelineTrack): TimelineTrack {
  if (track.kind === "text") return track;
  return track.kind === "video"
    ? { ...track, clips: track.clips.map(canonicalClip) }
    : { ...track, clips: track.clips.map(canonicalClip) };
}

/**
 * 比较前归一化可选字段：片段的 `muted: false` 与缺省表示同一个业务状态。
 * 不归一化时，`setClipMuted` 写入 false 后再取值会被 `JSON.stringify` 判成修改，
 * 撤销回到初始数据也仍然脏。
 */
function canonicalTimelineData(data: TimelineNodeData): TimelineNodeData {
  return {
    ...data,
    tracks: data.tracks.map(canonicalTrack),
  };
}

/** 深比较（用于「取消/关闭」的未保存变更判定） */
export function timelineDataEquals(a: TimelineNodeData, b: TimelineNodeData): boolean {
  return JSON.stringify(canonicalTimelineData(a)) === JSON.stringify(canonicalTimelineData(b));
}

/**
 * 卡片封面与 Explorer 缩略信息：取绘制顺序最上层非空视频轨中时间起点最早的片段。
 * 主轨固定在数组末尾且绘制在最下层，因此从后向前找第一条非空视频轨。
 */
/** 文档内是否存在文本片段（含隐藏轨）；纯文本时间线导出闸门使用。 */
export function hasTextClip(data: TimelineNodeData): boolean {
  return data.tracks.some((track) => track.kind === "text" && track.clips.length > 0);
}

export function firstVisualClip(data: TimelineNodeData): TimelineVisualClipLayout | null {
  const layout = timelineLayout(data);
  for (let index = layout.tracks.length - 1; index >= 0; index -= 1) {
    const track = layout.tracks[index];
    if (track.kind !== "video" || track.clips.length === 0) continue;
    return track.clips.reduce((earliest, candidate) =>
      candidate.startTick < earliest.startTick ? candidate : earliest,
    );
  }
  return null;
}

export function hasVisualClip(data: TimelineNodeData): boolean {
  return firstVisualClip(data) !== null;
}

export function compositeDurationTicks(data: TimelineNodeData): number {
  return timelineLayout(data).durationTicks;
}

export function compositeDuration(data: TimelineNodeData): number {
  return timelineSeconds(compositeDurationTicks(data));
}

/** 时间线卡片/Explorer 行共用的只读摘要（只接受已解析文档） */
export interface TimelineCardSummary {
  cover: TimelineVisualClipLayout | null;
  duration: number;
  clipCount: number;
}

/**
 * 卡片封面、时长与片段数的唯一派生入口。
 * 两个展示组件共用本函数，避免各自复制「首视觉片段 + 合成时长 + 片段数」口径。
 */
export function timelineCardSummary(data: TimelineNodeData): TimelineCardSummary {
  return {
    cover: firstVisualClip(data),
    duration: compositeDuration(data),
    clipCount: totalClipCount(data),
  };
}

/** 轨道/片段标签：最多保留 80 字符并按 UTF-8 字节截断，保证可被 parseTimelineData 接受 */
export function timelineLabelFrom(value: string): string {
  return truncateUtf8(Array.from(value).slice(0, TIMELINE_MAX_LABEL_CHARS).join(""), TIMELINE_MAX_LABEL_BYTES);
}

/** 轨道名：最多保留 40 字符并按 UTF-8 字节截断 */
export function timelineTrackNameFrom(value: string): string {
  return truncateUtf8(
    Array.from(value).slice(0, TIMELINE_MAX_TRACK_NAME_CHARS).join(""),
    TIMELINE_MAX_TRACK_NAME_BYTES,
  );
}
