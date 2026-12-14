/**
 * 时间线导出计划与体积估算（纯函数）。
 *
 * 导出渲染、上传与界面预检共用同一份计划：视/音频片段按轨道与源类型分组，
 * 输出视频帧率等于文档帧率，编码为 H.264 有效码率与 AAC 128 kbps/48 kHz/双声道。
 * 导出设置（10.17 / 10.34）包含分辨率与画质：1080p 按合成尺寸，720p 等比 2/3；
 * 画质可选高画质/标准/小体积或自定义码率；有效码率是计划、探测、编码与估算的唯一来源。
 * 体积估算按「有效码率 × 合成时长 + 容器/编码开销」给出，仅作提示，不阻断导出。
 */
import {
  frameRateToNumber,
  hasTextClip,
  hasVisualClip,
  isAudibleVideoSource,
  isTrackHidden,
  parseTimelineData,
  type TimelineAudioTrack,
  type TimelineClip,
  type TimelineClipLayout,
  type TimelineFrameRate,
  timelineLayout,
  type TimelineNodeData,
  timelineSeconds,
  type TimelineSource,
  type TimelineTextClip,
  type TimelineTextClipLayout,
  type TimelineTextTrack,
  type TimelineVideoTrack,
} from "@/features/canvas/timeline/model";

export const TIMELINE_EXPORT_AUDIO_BITRATE = 128_000;
export const TIMELINE_EXPORT_AUDIO_SAMPLE_RATE = 48_000;
export const TIMELINE_EXPORT_AUDIO_CHANNELS = 2;
const TIMELINE_EXPORT_CHUNK_SECONDS = 5;
/** 容器、AAC priming、码率浮动余量 */
const EXPORT_SIZE_OVERHEAD_BYTES = 2 * 1024 * 1024;

/** 导出分辨率档位（10.17）：只影响输出尺寸与码率，不改变合成画幅 */
export type TimelineExportResolution = "1080p" | "720p";
/** 预设画质档位（10.34） */
export type TimelineExportPresetQuality = "high" | "standard" | "small";
/** 画质设置：三个预设档位或自定义码率 */
export type TimelineExportQuality = TimelineExportPresetQuality | "custom";

/** 导出设置（10.34）：会话选项，不写入文档、历史或存储 */
export interface TimelineExportSettings {
  resolution: TimelineExportResolution;
  quality: TimelineExportQuality;
  /** 自定义视频码率（bps）；仅 quality === "custom" 时使用 */
  customBitrate?: number;
}

/** 编辑器打开时的预设支持矩阵：分辨率 → 可编码的预设画质 */
export type TimelineExportSupport = Record<
  TimelineExportResolution,
  readonly TimelineExportPresetQuality[]
>;

/** 确认导出时的精确能力探测结果；探测失败不并入不支持（10.25） */
export type TimelineExportProbeResult = "supported" | "unsupported" | "probe-failed";

/** 可选分辨率（按默认优先顺序）；能力探测按此顺序逐档枚举 */
export const TIMELINE_EXPORT_RESOLUTIONS: readonly TimelineExportResolution[] = ["1080p", "720p"];
/** 预设画质（按默认优先顺序；standard 为默认档） */
export const TIMELINE_EXPORT_PRESET_QUALITIES: readonly TimelineExportPresetQuality[] = [
  "high",
  "standard",
  "small",
];
export const DEFAULT_TIMELINE_EXPORT_SETTINGS: TimelineExportSettings = {
  resolution: "1080p",
  quality: "standard",
};
export const EMPTY_TIMELINE_EXPORT_SUPPORT: TimelineExportSupport = {
  "1080p": [],
  "720p": [],
};

/** 支持矩阵中至少有一个可编码预设画质的分辨率（10.34.2.4 闸门，按默认优先顺序） */
export function timelineExportAvailableResolutions(
  support: TimelineExportSupport,
): TimelineExportResolution[] {
  return TIMELINE_EXPORT_RESOLUTIONS.filter((resolution) => support[resolution].length > 0);
}
/** 自定义码率步进（bps，0.1 Mbps）：校验与 UI 滑块/输入共用 */
export const TIMELINE_EXPORT_CUSTOM_BITRATE_STEP = 100_000;

/** 档位码率（bps）；standard 沿用 10.17 的 3.5 / 2.5 Mbps */
const TIMELINE_EXPORT_PRESET_BITRATES: Record<
  TimelineExportResolution,
  Record<TimelineExportPresetQuality, number>
> = {
  "1080p": { high: 8_000_000, standard: 3_500_000, small: 2_000_000 },
  "720p": { high: 5_000_000, standard: 2_500_000, small: 1_500_000 },
};

/** 自定义码率范围（bps）；只作产品防呆，最终可用性由确认时探测决定 */
const TIMELINE_EXPORT_CUSTOM_BITRATE_RANGES: Record<
  TimelineExportResolution,
  { min: number; max: number }
> = {
  "1080p": { min: 1_000_000, max: 15_000_000 },
  "720p": { min: 500_000, max: 10_000_000 },
};

export type TimelineExportPlanFailure =
  | "invalid"
  | "empty"
  | "no-visual"
  | "custom-bitrate";

export interface TimelineExportClip {
  track: TimelineVideoTrack | TimelineAudioTrack;
  clip: TimelineClip;
  source: TimelineSource;
  /** 片段布局：可视片段起点由序列派生，音频片段为存储 start */
  layout: TimelineClipLayout;
}

/** 文本片段没有素材源，导出绘制直接使用文档坐标排版。 */
export interface TimelineExportTextClip {
  track: TimelineTextTrack;
  clip: TimelineTextClip;
  layout: TimelineTextClipLayout;
}

export interface TimelineExportPlan {
  data: TimelineNodeData;
  duration: number;
  /** 文档帧率（规范形式），预览与导出共用同一来源（规则 7.7） */
  fps: TimelineFrameRate;
  /** 文档帧率数值形式，供编码与能力探测 */
  frameRate: number;
  frameCount: number;
  width: number;
  height: number;
  resolution: TimelineExportResolution;
  videoBitrate: number;
  visualClips: TimelineExportClip[];
  textClips: TimelineExportTextClip[];
  audioClips: TimelineExportClip[];
  /** 导出前需要复核的源（素材箱全部条目，含未被片段使用的） */
  sources: TimelineSource[];
}

export type TimelineExportPlanResult =
  | { ok: true; plan: TimelineExportPlan }
  | { ok: false; reason: TimelineExportPlanFailure };

/** 预设画质的档位码率（10.34） */
export function timelineExportPresetBitrate(
  resolution: TimelineExportResolution,
  quality: TimelineExportPresetQuality,
): number {
  return TIMELINE_EXPORT_PRESET_BITRATES[resolution][quality];
}

/** 自定义码率的产品防呆范围（bps） */
export function timelineExportCustomBitrateRange(
  resolution: TimelineExportResolution,
): { min: number; max: number } {
  const range = TIMELINE_EXPORT_CUSTOM_BITRATE_RANGES[resolution];
  return { min: range.min, max: range.max };
}

/** 自定义码率是否落在范围内且符合 0.1 Mbps 步进 */
export function timelineExportCustomBitrateValid(
  resolution: TimelineExportResolution,
  bitrate: number,
): boolean {
  if (!Number.isInteger(bitrate)) return false;
  const range = TIMELINE_EXPORT_CUSTOM_BITRATE_RANGES[resolution];
  return bitrate >= range.min
    && bitrate <= range.max
    && bitrate % TIMELINE_EXPORT_CUSTOM_BITRATE_STEP === 0;
}

/** 导出设置的有效码率（bps）；无效自定义码率抛 RangeError，调用方须先校验 */
export function timelineExportBitrate(settings: TimelineExportSettings): number {
  if (settings.quality !== "custom") {
    return timelineExportPresetBitrate(settings.resolution, settings.quality);
  }
  if (
    settings.customBitrate === undefined
    || !timelineExportCustomBitrateValid(settings.resolution, settings.customBitrate)
  ) {
    throw new RangeError("invalid custom export bitrate");
  }
  return settings.customBitrate;
}

/** 设置校验：仅自定义码率可能产生失败原因 */
export function timelineExportSettingsFailure(
  settings: TimelineExportSettings,
): "custom-bitrate" | null {
  if (settings.quality !== "custom") return null;
  return settings.customBitrate !== undefined
    && timelineExportCustomBitrateValid(settings.resolution, settings.customBitrate)
    ? null
    : "custom-bitrate";
}

/**
 * 输出尺寸（10.17）：1080p 原样；720p 等比 2/3，宽高取偶数。
 * 合成预设尺寸均可被 3 整除，缩放后天然为偶数；取偶仍显式保证 4:2:0 编码要求。
 */
export function timelineExportDimensions(
  width: number,
  height: number,
  resolution: TimelineExportResolution,
): { width: number; height: number } {
  if (resolution === "1080p") return { width, height };
  const scale = (value: number) => Math.round((value * 2) / 3 / 2) * 2;
  return { width: scale(width), height: scale(height) };
}

/** 导出帧数：`ceil(时长 × fps - 1e-9)`，末尾不足一帧按一帧处理（规则 7.1）。 */
export function timelineExportFrameCount(
  duration: number,
  fps: TimelineFrameRate,
): number {
  return Math.max(1, Math.ceil(duration * frameRateToNumber(fps) - 1e-9));
}

/** 预估输出字节数（不含实际编码波动） */
export function estimateTimelineExportBytes(
  duration: number,
  settings: TimelineExportSettings,
): number {
  const videoBits = timelineExportBitrate(settings) * duration;
  const audioBits = TIMELINE_EXPORT_AUDIO_BITRATE * duration;
  return Math.ceil((videoBits + audioBits) / 8) + EXPORT_SIZE_OVERHEAD_BYTES;
}

export function buildTimelineExportPlan(
  data: TimelineNodeData,
  settings: TimelineExportSettings = DEFAULT_TIMELINE_EXPORT_SETTINGS,
): TimelineExportPlanResult {
  const parsed = parseTimelineData(data);
  if (!parsed.ok) return { ok: false, reason: "invalid" };
  const settingsFailure = timelineExportSettingsFailure(settings);
  if (settingsFailure) return { ok: false, reason: settingsFailure };
  const clean = parsed.data;
  const layout = timelineLayout(clean);
  const durationTicks = layout.durationTicks;
  if (durationTicks <= 0) return { ok: false, reason: "empty" };

  const visualClips: TimelineExportClip[] = [];
  const textClips: TimelineExportTextClip[] = [];
  const audioClips: TimelineExportClip[] = [];
  const exportClipOf = (
    track: TimelineVideoTrack | TimelineAudioTrack,
    layout: TimelineClipLayout,
  ): TimelineExportClip => ({
    track,
    clip: layout.clip,
    source: layout.source,
    layout,
  });
  for (const trackLayout of layout.tracks) {
    if (trackLayout.kind === "text") {
      if (isTrackHidden(trackLayout.track)) continue;
      for (const clipLayout of trackLayout.clips) {
        textClips.push({
          track: trackLayout.track,
          clip: clipLayout.clip,
          layout: clipLayout,
        });
      }
      continue;
    }
    if (trackLayout.kind === "video") {
      for (const clipLayout of trackLayout.clips) {
        const entry = exportClipOf(trackLayout.track, clipLayout);
        if (!isTrackHidden(trackLayout.track)) visualClips.push(entry);
        // 视频轨原声：有音轨且未分离时才加入音频列表；音频轨片段只在下方分支加入一次。
        if (!isAudibleVideoSource(clipLayout.source)) continue;
        if (clipLayout.clip.sourceAudioEnabled === false) continue;
        audioClips.push(entry);
      }
      continue;
    }
    for (const clipLayout of trackLayout.clips) {
      audioClips.push(exportClipOf(trackLayout.track, clipLayout));
    }
  }

  // 纯文本时间线同样可以导出：视频/文本内容的存在口径与隐藏轨一致。
  if (!hasVisualClip(clean) && !hasTextClip(clean)) {
    return { ok: false, reason: "no-visual" };
  }

  const output = timelineExportDimensions(clean.width, clean.height, settings.resolution);
  const duration = timelineSeconds(durationTicks);
  return {
    ok: true,
    plan: {
      data: clean,
      duration,
      fps: clean.fps,
      frameRate: frameRateToNumber(clean.fps),
      frameCount: timelineExportFrameCount(duration, clean.fps),
      width: output.width,
      height: output.height,
      resolution: settings.resolution,
      videoBitrate: timelineExportBitrate(settings),
      visualClips,
      textClips,
      audioClips,
      sources: clean.sources,
    },
  };
}

export interface TimelineAudioChunk {
  start: number;
  end: number;
  samples: number;
}

export interface TimelineAudioSegment {
  /** 相对分块起点的起播时间（秒） */
  when: number;
  /** 解码块内的起播偏移（秒） */
  offset: number;
  /** 实际播放时长（秒） */
  duration: number;
}

/**
 * 把解码块裁剪到片段与分块的公共窗口（规则 6.4）。
 *
 * `AudioBufferSink` 按时间戳产出整块解码结果，块会跨出片段起点/终点；
 * 不裁剪就会把片段外的音频播进相邻空隙或下一片段。`windowStart` 必须
 * 已经是 `max(分块起点, 片段起点)`，`windowEnd` 同理取较小值。
 */
export function timelineAudioSegment(
  timelineStart: number,
  bufferDuration: number,
  windowStart: number,
  windowEnd: number,
  chunkStart: number,
): TimelineAudioSegment | null {
  const start = Math.max(timelineStart, windowStart);
  const end = Math.min(timelineStart + bufferDuration, windowEnd);
  if (end <= start) return null;
  return {
    when: start - chunkStart,
    offset: start - timelineStart,
    duration: end - start,
  };
}

/**
 * 音频分块：按 48 kHz 采样精确切分，块长 ≤ 5 秒，最后一块取剩余采样数；
 * 各块采样数之和恰等于总采样数（规则 6.4，不允许补零到 5 秒）。
 */
export function planTimelineAudioChunks(duration: number): TimelineAudioChunk[] {
  const totalSamples = Math.max(1, Math.round(duration * TIMELINE_EXPORT_AUDIO_SAMPLE_RATE));
  const chunkSamples = TIMELINE_EXPORT_CHUNK_SECONDS * TIMELINE_EXPORT_AUDIO_SAMPLE_RATE;
  const chunks: TimelineAudioChunk[] = [];
  let renderedSamples = 0;
  while (renderedSamples < totalSamples) {
    const samples = Math.min(chunkSamples, totalSamples - renderedSamples);
    const start = renderedSamples / TIMELINE_EXPORT_AUDIO_SAMPLE_RATE;
    const end = (renderedSamples + samples) / TIMELINE_EXPORT_AUDIO_SAMPLE_RATE;
    chunks.push({ start, end, samples });
    renderedSamples += samples;
  }
  return chunks;
}
