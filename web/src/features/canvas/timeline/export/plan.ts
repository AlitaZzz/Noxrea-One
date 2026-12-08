/**
 * 时间线导出计划与体积估算（纯函数）。
 *
 * 导出渲染、上传与界面预检共用同一份计划：视/音频片段按轨道与源类型分组，
 * 输出视频帧率等于文档帧率，编码为 H.264 目标码率与 AAC 128 kbps/48 kHz/双声道。
 * 导出分辨率是导出时的档位（10.17）：1080p 按合成尺寸，720p 等比 2/3；
 * 体积估算按「目标码率 × 合成时长 + 容器/编码开销」给出，仅作提示，不阻断导出。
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
const EXPORT_1080P_BITRATE = 3_500_000;
const EXPORT_720P_BITRATE = 2_500_000;

/** 导出分辨率档位（10.17）：只影响输出尺寸与码率，不改变合成画幅 */
export type TimelineExportResolution = "1080p" | "720p";

/** 可选档位（按默认优先顺序）；能力探测按此顺序逐档尝试 */
export const TIMELINE_EXPORT_RESOLUTIONS: readonly TimelineExportResolution[] = ["1080p", "720p"];

export type TimelineExportPlanFailure =
  | "invalid"
  | "empty"
  | "no-visual";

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

/** 目标码率按导出分辨率档位映射（10.17）：1080p 3.5 Mbps、720p 2.5 Mbps */
export function timelineExportBitrate(resolution: TimelineExportResolution): number {
  return resolution === "720p" ? EXPORT_720P_BITRATE : EXPORT_1080P_BITRATE;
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
  resolution: TimelineExportResolution,
): number {
  const videoBits = timelineExportBitrate(resolution) * duration;
  const audioBits = TIMELINE_EXPORT_AUDIO_BITRATE * duration;
  return Math.ceil((videoBits + audioBits) / 8) + EXPORT_SIZE_OVERHEAD_BYTES;
}

export function buildTimelineExportPlan(
  data: TimelineNodeData,
  resolution: TimelineExportResolution = "1080p",
): TimelineExportPlanResult {
  const parsed = parseTimelineData(data);
  if (!parsed.ok) return { ok: false, reason: "invalid" };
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

  const output = timelineExportDimensions(clean.width, clean.height, resolution);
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
      resolution,
      videoBitrate: timelineExportBitrate(resolution),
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
