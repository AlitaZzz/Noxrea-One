/**
 * 时间线客户端导出：逐源复核 → 画面分层渲染 → 分块混音 → mp4 封装 → 派生上传。
 *
 * 渲染口径（`specs/canvas/timeline/canvas-timeline-node.md` 6.1–6.8）：
 * - 视频片段按活动窗口建立 `CanvasSink` 顺序迭代器（不逐帧重建），图片按原图
 *   解码到当前 `contain` 尺寸；轨道自底向上绘制，透明层叠加，最终黑底；
 * - 音频按 5 秒采样块用 `OfflineAudioContext` 混音，每个块（含全静音块）都
 *   渲染为恰好该块长度的 buffer；纯图片时间线生成等长静音 AAC 轨；
 * - 输出固定 H.264 + AAC、fastStart，视频帧率取文档帧率，体积预估只作提示、不阻断；
 *   取消/失败显式释放迭代器、Input、Output 与图片缓存。
 */
import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  CanvasSink,
  type CanvasSource,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  Mp4OutputFormat,
  Output,
  Quality,
  type WrappedAudioBuffer,
  type WrappedCanvas,
} from "mediabunny";

import { uploadMany } from "@/entities/asset";
import {
  evaluateTimelineChannel,
  resolveTimelineClipOpacity,
  resolveTimelineClipTransform,
  TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ,
} from "@/features/canvas/timeline/animation";
import { type ResampledAudioChunk, StreamingAudioResampler } from "@/features/canvas/timeline/audio/audio-resampler";
import {
  createTimelineLimiterBuffer,
  TimelineMasterLimiter,
} from "@/features/canvas/timeline/audio/mastering";
import {
  createPitchStretchEngine,
  type PitchStretchedChunk,
  type PitchStretchEngine,
  type PitchStretchStream,
} from "@/features/canvas/timeline/audio/pitch-stretch-engine";
import { clipDbToGain } from "@/features/canvas/timeline/audio/volume";
import {
  setCanvasCompositeOperation,
  type TimelineBlendMode,
} from "@/features/canvas/timeline/blend-mode";
import {
  DEFAULT_IMAGE_CACHE_BYTES,
  ExportImageCache,
  ExportImageCacheBudgetError,
  exportImageKey,
} from "@/features/canvas/timeline/export/image-cache";
import {
  clipEnd,
  clipPreservePitch,
  clipRate,
  isTrackHidden,
  sourceTimeAt,
  type TimelineImageSource,
  timelineLayout,
  type TimelineNodeData,
  timelineSeconds,
  type TimelineSource,
  type TimelineTextClipLayout,
  type TimelineTextTrackLayout,
  timelineTicks,
  type TimelineVideoSource,
  type TimelineVideoTrackLayout,
  type TimelineVisualClipLayout,
} from "@/features/canvas/timeline/model";
import { containRect, visualSamplingSize } from "@/features/canvas/timeline/preview/frame";
import { timelineMediaSourceOf } from "@/features/canvas/timeline/source-probe";
import { ensureTimelineTextFonts, timelineTextFontRequestsOf } from "@/features/canvas/timeline/text/font-loader";
import { cachedTimelineTextLayout } from "@/features/canvas/timeline/text/text-layout";
import { renderTimelineTextLayout } from "@/features/canvas/timeline/text/text-renderer";
import { raceAbort, resolveMediaUrlWithRetry, throwIfAborted } from "@/lib/file-access";
import { loadMediaDimensions } from "@/lib/utils/image-utils";

import { createTimelineVideoSource, timelineVideoCapabilityOptions } from "./encoding";
import {
  buildTimelineExportPlan,
  EMPTY_TIMELINE_EXPORT_SUPPORT,
  planTimelineAudioChunks,
  TIMELINE_EXPORT_AUDIO_BITRATE,
  TIMELINE_EXPORT_AUDIO_CHANNELS,
  TIMELINE_EXPORT_AUDIO_SAMPLE_RATE,
  TIMELINE_EXPORT_PRESET_QUALITIES,
  TIMELINE_EXPORT_RESOLUTIONS,
  timelineAudioSegment,
  timelineExportBitrate,
  type TimelineExportClip,
  timelineExportDimensions,
  type TimelineExportPlan,
  timelineExportPresetBitrate,
  type TimelineExportPresetQuality,
  type TimelineExportProbeResult,
  type TimelineExportSettings,
  timelineExportSettingsFailure,
  type TimelineExportSupport,
} from "./plan";

export type TimelineExportErrorCode =
  | "invalid"
  | "empty"
  | "no-visual"
  | "custom-bitrate"
  | "source-decode"
  | "source-truncated"
  | "unsupported"
  | "limits"
  | "authorization"
  | "upload"
  | "aborted"
  | "render";

export class TimelineExportError extends Error {
  readonly code: TimelineExportErrorCode;
  /** 可本地化的补充数据（源标签等） */
  readonly detail?: string;

  constructor(code: TimelineExportErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "TimelineExportError";
    this.code = code;
    this.detail = detail;
  }
}

export interface TimelineExportOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

export interface TimelineExportResult {
  key: string;
  size: number;
}

/**
 * 音频分块解码预卷（秒）。
 *
 * `AudioBufferSink` 从请求区间内的首个关键包开始解码，该包没有前序帧的
 * MDCT overlap 状态，首包会从零 ramp。导出按 5s 分块重新请求解码区间，
 * 若直接从分块起点解码，这段 ramp 就会落在每个块首（约一帧时长，实测
 * 20ms 级幅度下沉）。向前多解一段预卷、仍由重采样器的绝对时间网格吸收，
 * 块首便由已有解码上下文的包产出，预卷本身不会进入输出。
 *
 * 取值需覆盖常见音频编码的单帧时长（AAC 21–32ms、MP3 26ms、Opus 60ms），
 * 并留出关键包对齐余量；预卷只在每块每个有声片段上增加少量解码量。
 */
export const TIMELINE_EXPORT_AUDIO_PREROLL_SECONDS = 0.25;

interface OpenSource {
  input: Input;
  videoTrack: InputVideoTrack | null;
  audioTrack: InputAudioTrack | null;
}

interface VisualState {
  trackId: string;
  clipId: string;
  source: TimelineImageSource | TimelineVideoSource;
  kind: "video" | "image";
  iterator: AsyncGenerator<WrappedCanvas, void, unknown> | null;
  current: WrappedCanvas | null;
  bitmap: ImageBitmap | null;
  /** 图片状态的缓存键；视频状态为 null。导出按活动窗口钉住/释放位图（6.4） */
  imageKey: string | null;
}

let aacRegistration: Promise<void> | null = null;

/** 并发调用共享同一次动态导入与注册（注册全局生效且无注销 API） */
function ensureAacEncoder(): Promise<void> {
  if (!aacRegistration) {
    aacRegistration = import("@mediabunny/aac-encoder")
      .then(({ registerAacEncoder }) => {
        registerAacEncoder();
      })
      .catch((error: unknown) => {
        // 导入失败允许下次重试
        aacRegistration = null;
        throw error;
      });
  }
  return aacRegistration;
}

async function canEncodeTimelineAudio(): Promise<boolean> {
  return canEncodeAudio("aac", {
    sampleRate: TIMELINE_EXPORT_AUDIO_SAMPLE_RATE,
    numberOfChannels: TIMELINE_EXPORT_AUDIO_CHANNELS,
  });
}

async function canEncodeTimelineVideo(
  width: number,
  height: number,
  frameRate: number,
  videoBitrate: number,
): Promise<boolean> {
  return canEncodeVideo(
    "avc",
    timelineVideoCapabilityOptions(width, height, frameRate, videoBitrate),
  );
}

/** AAC 注册并探测指定尺寸/帧率/码率的视频与音频编码器；确认探测与导出预检共用同一序列 */
async function probeTimelineExportEncoders(
  width: number,
  height: number,
  frameRate: number,
  videoBitrate: number,
  signal?: AbortSignal,
): Promise<boolean> {
  await ensureAacEncoder();
  // AAC 准备期间取消：不得再启动能力探测
  throwIfAborted(signal);
  const [videoOk, audioOk] = await Promise.all([
    canEncodeTimelineVideo(width, height, frameRate, videoBitrate),
    canEncodeTimelineAudio(),
  ]);
  return videoOk && audioOk;
}

/**
 * 编辑器打开时的导出能力探测（规则 5.11 / 10.17.4 / 10.34.4）：H.264 与 AAC 的
 * 可用性取决于实际导出尺寸、帧率、码率与 48 kHz/双声道参数，不能只检查编解码器名称。
 * 按分辨率 × 预设画质枚举（缩放尺寸 + 档位码率），返回每种分辨率下可编码的预设画质；
 * 编码器能力随尺寸与码率分档，不能以合成尺寸或默认质量代表全部档位。
 * 会触发 AAC 扩展注册（Mediabunny 注册全局生效且无注销 API）。
 */
export async function checkTimelineExportSupport(
  width: number,
  height: number,
  frameRate: number,
): Promise<TimelineExportSupport> {
  await ensureAacEncoder();
  const [audioOk, videoTiers] = await Promise.all([
    canEncodeTimelineAudio(),
    Promise.all(
      TIMELINE_EXPORT_RESOLUTIONS.map(async (resolution) => {
        const dims = timelineExportDimensions(width, height, resolution);
        const qualities = await Promise.all(
          TIMELINE_EXPORT_PRESET_QUALITIES.map(async (quality) => {
            const ok = await canEncodeTimelineVideo(
              dims.width,
              dims.height,
              frameRate,
              timelineExportPresetBitrate(resolution, quality),
            );
            return ok ? quality : null;
          }),
        );
        return [
          resolution,
          qualities.filter(
            (quality): quality is TimelineExportPresetQuality => quality !== null,
          ),
        ] as const;
      }),
    ),
  ]);
  if (!audioOk) return EMPTY_TIMELINE_EXPORT_SUPPORT;
  const support: TimelineExportSupport = { "1080p": [], "720p": [] };
  for (const [resolution, qualities] of videoTiers) support[resolution] = qualities;
  return support;
}

/**
 * 确认导出设置时的精确能力探测（10.34.4）：尺寸与有效码率同 `prepareTimelineExport`。
 * 返回 UI 三态；异常由调用方转为 probe-failed，不在这里并入 unsupported。
 */
export async function checkTimelineExportSettingsSupport(
  width: number,
  height: number,
  frameRate: number,
  settings: TimelineExportSettings,
): Promise<TimelineExportProbeResult> {
  if (timelineExportSettingsFailure(settings)) return "unsupported";
  const dims = timelineExportDimensions(width, height, settings.resolution);
  const supported = await probeTimelineExportEncoders(
    dims.width,
    dims.height,
    frameRate,
    timelineExportBitrate(settings),
  );
  return supported ? "supported" : "unsupported";
}

/**
 * 导出前能力预检（编辑器确认导出设置后调用）；体积只提示，不参与闸门。
 * 底层编码能力检测不可取消（动态导入与 isConfigSupported 无中止接口）：
 * AAC 准备期间取消不再启动后续探测；已启动的探测由 `raceAbort` 立即结束等待，
 * 晚到结果与异常均被丢弃。
 */
export async function prepareTimelineExport(
  data: TimelineNodeData,
  settings: TimelineExportSettings,
  signal?: AbortSignal,
): Promise<TimelineExportPlan> {
  throwIfAborted(signal);
  const built = buildTimelineExportPlan(data, settings);
  if (!built.ok) throw new TimelineExportError(built.reason);
  const plan = built.plan;
  await raceAbort((async () => {
    const supported = await probeTimelineExportEncoders(
      plan.width,
      plan.height,
      plan.frameRate,
      plan.videoBitrate,
      signal,
    );
    if (!supported) throw new TimelineExportError("unsupported");
  })(), signal);
  return plan;
}

async function openSource(
  source: TimelineSource,
  plan: TimelineExportPlan,
  signal?: AbortSignal,
): Promise<OpenSource> {
  let resolvedSource: Awaited<ReturnType<typeof resolveMediaUrlWithRetry>>;
  try {
    resolvedSource = await resolveMediaUrlWithRetry(source.src, { signal });
  } catch {
    // 源地址解析失败（签名刷新/网络/过载重试后仍失败）按源不可用分类，
    // 不得以原始异常落到通用「渲染失败」（错误必须可区分、可本地化）。
    throw new TimelineExportError("source-decode", source.label);
  }
  const { url, delivery } = resolvedSource;
  throwIfAborted(signal);
  const input = new Input({ source: timelineMediaSourceOf(url, delivery), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new TimelineExportError("source-decode", source.label);
    throwIfAborted(signal);
    if (source.kind === "audio") {
      const audioTrack = await input.getPrimaryAudioTrack();
      if (!audioTrack || !(await audioTrack.canDecode())) {
        throw new TimelineExportError("source-decode", source.label);
      }
      if (audioTrack.numberOfChannels !== source.channels) {
        throw new TimelineExportError("source-decode", source.label);
      }
      const duration = await audioTrack.computeDuration();
      assertClipsFitSource(plan, source, duration);
      return { input, videoTrack: null, audioTrack };
    }
    if (source.kind === "video") {
      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack || !(await videoTrack.canDecode())) {
        throw new TimelineExportError("source-decode", source.label);
      }
      const audioTrack = await input.getPrimaryAudioTrack();
      const actualChannels = audioTrack?.numberOfChannels ?? 0;
      if (actualChannels !== source.channels) {
        throw new TimelineExportError("source-decode", source.label);
      }
      if (audioTrack && !(await audioTrack.canDecode())) {
        throw new TimelineExportError("source-decode", source.label);
      }
      const duration = await videoTrack.computeDuration();
      assertClipsFitSource(plan, source, duration);
      return { input, videoTrack, audioTrack };
    }
    throw new TimelineExportError("source-decode", source.label);
  } catch (error) {
    input.dispose();
    throw error;
  }
}

/** 源截断判定容差（秒）：与预检时长核对同一口径 */
const SOURCE_TRUNCATION_EPSILON_S = 1e-3;

/** 容器标称时长可能大于可解码时长；片段 out 越过实际时长按源截断阻断 */
function assertClipsFitSource(
  plan: TimelineExportPlan,
  source: TimelineSource,
  actualDuration: number,
): void {
  if (!Number.isFinite(actualDuration) || actualDuration <= 0) {
    throw new TimelineExportError("source-decode", source.label);
  }
  for (const track of plan.data.tracks) {
    if (track.kind === "text") continue;
    for (const clip of track.clips) {
      if (clip.sourceId !== source.id) continue;
      if (clip.out > actualDuration + SOURCE_TRUNCATION_EPSILON_S) {
        throw new TimelineExportError("source-decode", source.label);
      }
    }
  }
}

/** 预检解码的最长边：只需证明可解码，不在这里按原图尺寸分配位图（6.1） */
const IMAGE_PRECHECK_MAX_EDGE = 256;

/**
 * 图片逐源复核：先核对原图实际宽高（3.5），再解码一次让 CORS/解码错误在
 * 渲染前暴露。尺寸探测复用添加素材时的权威路径；解码按小尺寸派生（6.1），
 * 复用图片缓存以获得 signed 地址刷新与 429/503 过载重试（10.15.4.1.8），
 * 不预加载原图；实际绘制时再按 `contain` 尺寸解码。
 */
async function verifyImageSource(
  source: TimelineImageSource,
  imageCache: ExportImageCache,
  signal?: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  let resolvedImage: Awaited<ReturnType<typeof resolveMediaUrlWithRetry>>;
  try {
    resolvedImage = await resolveMediaUrlWithRetry(source.src, { signal });
  } catch {
    throw new TimelineExportError("source-decode", source.label);
  }
  const { url } = resolvedImage;
  throwIfAborted(signal);
  const { w, h } = await loadMediaDimensions(url, false, 10_000, signal);
  throwIfAborted(signal);
  if (w !== source.width || h !== source.height) {
    throw new TimelineExportError("source-decode", source.label);
  }
  const scale = Math.min(1, IMAGE_PRECHECK_MAX_EDGE / Math.max(source.width, source.height));
  const bitmap = await imageCache.load(
    source.src,
    Math.max(1, Math.round(source.width * scale)),
    Math.max(1, Math.round(source.height * scale)),
    signal,
  );
  throwIfAborted(signal);
  if (!bitmap) throw new TimelineExportError("source-decode", source.label);
}

/** 逐源预检：图片解码 + 尺寸复核；视频/音频打开并核对轨道、声道与实际时长 */
async function verifyAllSources(
  plan: TimelineExportPlan,
  inputs: Map<string, OpenSource>,
  imageCache: ExportImageCache,
  signal?: AbortSignal,
): Promise<void> {
  for (const source of plan.sources) {
    throwIfAborted(signal);
    if (source.kind === "image") {
      await verifyImageSource(source, imageCache, signal);
      continue;
    }
    inputs.set(source.id, await openSource(source, plan, signal));
  }
}

function imageTargetSize(
  source: TimelineImageSource,
  canvasWidth: number,
  canvasHeight: number,
  transform: TimelineVisualClipLayout["clip"]["transform"],
): { width: number; height: number } {
  const rect = containRect(canvasWidth, canvasHeight, source.width, source.height);
  return visualSamplingSize(
    rect,
    source.width,
    source.height,
    transform.scaleX,
    transform.scaleY,
  );
}

/**
 * 图片离屏目标尺寸的缩放下界：缩放通道有关键帧时取关键帧绝对值最大值，
 * 避免动画放大时按静态尺寸被裁剪；无关键帧时与现有路径一致（规则 6.2）。
 */
function animatedScaleBound(
  clip: TimelineVisualClipLayout["clip"],
  channel: "transform.scaleX" | "transform.scaleY",
  staticValue: number,
): number {
  const keyframes = clip.animations?.[channel];
  if (!keyframes || keyframes.length === 0) return staticValue;
  let bound = 0;
  for (const keyframe of keyframes) bound = Math.max(bound, Math.abs(keyframe.value));
  return bound > 0 ? bound : staticValue;
}

/**
 * 导出绘制：与预览同一几何——基础矩形 contain 到输出画布，按元素中心
 * 应用缩放/旋转/平移、不透明度与混合模式。位置按输出宽度/doc 宽度换算。
 */
function drawVisualLayer(
  ctx: CanvasRenderingContext2D,
  plan: TimelineExportPlan,
  source: { readonly width: number; readonly height: number },
  transform: TimelineVisualClipLayout["clip"]["transform"],
  opacity: number,
  blendMode: TimelineBlendMode,
  image: CanvasImageSource,
): void {
  const sourceWidth = source.width;
  const sourceHeight = source.height;
  const base = containRect(plan.width, plan.height, sourceWidth, sourceHeight);
  const spaceScale = plan.data.width > 0 ? plan.width / plan.data.width : 1;
  ctx.save();
  try {
    try {
      setCanvasCompositeOperation(ctx, blendMode);
    } catch {
      throw new TimelineExportError("unsupported", blendMode);
    }
    ctx.globalAlpha = opacity;
    ctx.translate(
      base.x + base.width / 2 + transform.positionX * spaceScale,
      base.y + base.height / 2 + transform.positionY * spaceScale,
    );
    ctx.rotate((transform.rotate * Math.PI) / 180);
    ctx.scale(transform.scaleX, transform.scaleY);
    ctx.drawImage(image, -base.width / 2, -base.height / 2, base.width, base.height);
  } finally {
    ctx.restore();
  }
}

/** 文本层：按文档坐标排版后直接绘制到输出画布，与预览共用排版/绘制实现。 */
function drawTextLayer(
  ctx: CanvasRenderingContext2D,
  plan: TimelineExportPlan,
  clipLayout: TimelineTextClipLayout,
  localTick: number,
): void {
  const clip = clipLayout.clip;
  const transform = resolveTimelineClipTransform(clip, localTick);
  const opacity = resolveTimelineClipOpacity(clip, localTick);
  const layout = cachedTimelineTextLayout({
    text: clip.text,
    style: clip.style,
    ...(clip.ranges ? { ranges: clip.ranges } : {}),
    ...(clip.boxWidth !== undefined ? { boxWidth: clip.boxWidth } : {}),
    ...(clip.boxHeight !== undefined ? { boxHeight: clip.boxHeight } : {}),
    documentWidth: plan.data.width,
    documentHeight: plan.data.height,
  });
  const spaceScale = plan.data.width > 0 ? plan.width / plan.data.width : 1;
  const bitmap = layout.bitmap;
  ctx.save();
  try {
    try {
      setCanvasCompositeOperation(ctx, clip.blendMode);
    } catch {
      throw new TimelineExportError("unsupported", clip.blendMode);
    }
    ctx.globalAlpha = opacity;
    ctx.translate(
      (bitmap.x + bitmap.width / 2) * spaceScale
        + transform.positionX * spaceScale,
      (bitmap.y + bitmap.height / 2) * spaceScale
        + transform.positionY * spaceScale,
    );
    ctx.rotate((transform.rotate * Math.PI) / 180);
    ctx.scale(transform.scaleX, transform.scaleY);
    // 回到文档坐标绘制，整体再按输出/文档比例缩放。
    ctx.scale(spaceScale, spaceScale);
    ctx.translate(-(bitmap.x + bitmap.width / 2), -(bitmap.y + bitmap.height / 2));
    // 变换抵消后回到文档坐标：位图左上角在文档中的位置即绘制原点。
    renderTimelineTextLayout(ctx, layout, {
      originX: layout.originX + bitmap.x,
      originY: layout.originY + bitmap.y,
    });
  } finally {
    ctx.restore();
  }
}

async function renderVideo(
  plan: TimelineExportPlan,
  canvas: HTMLCanvasElement,
  inputs: Map<string, OpenSource>,
  imageCache: ExportImageCache,
  videoSource: CanvasSource,
  opts: TimelineExportOptions,
): Promise<void> {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new TimelineExportError("render");

  const layout = timelineLayout(plan.data);
  const visualTracks = layout.tracks.filter(
    (trackLayout): trackLayout is TimelineVideoTrackLayout | TimelineTextTrackLayout =>
      trackLayout.kind !== "audio" && !isTrackHidden(trackLayout.track),
  );
  const textRequests = visualTracks.flatMap((trackLayout) => (
    trackLayout.kind === "text"
      ? trackLayout.clips.flatMap((clipLayout) => timelineTextFontRequestsOf({
          text: clipLayout.clip.text,
          style: clipLayout.clip.style,
          ...(clipLayout.clip.ranges ? { ranges: clipLayout.clip.ranges } : {}),
        }))
      : []
  ));
  if (textRequests.length > 0) {
    await ensureTimelineTextFonts(textRequests);
    throwIfAborted(opts.signal);
  }
  const cursors = new Map<string, number>();
  const states = new Map<string, VisualState>();

  const closeState = async (state: VisualState) => {
    await state.iterator?.return(undefined);
    state.iterator = null;
    state.current = null;
    // 活动图片状态结束：交还引用，位图可在后续准入时按 LRU 回收。
    if (state.imageKey) imageCache.release(state.imageKey);
  };

  try {
    for (let frame = 0; frame < plan.frameCount; frame += 1) {
      throwIfAborted(opts.signal);
      const time = frame / plan.frameRate;
      // 片段区间以 1/120000 秒 tick 表达；逐帧推进游标前把帧号换成同一个时间基。
      const frameTick = timelineTicks(time);
      ctx.save();
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, plan.width, plan.height);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, plan.width, plan.height);

      // 片段时间区间预先算好，逐帧只推进每轨游标
      for (const trackLayout of visualTracks) {
        const track = trackLayout.track;
        if (trackLayout.kind === "text") {
          const clips = trackLayout.clips;
          let index = cursors.get(track.id) ?? 0;
          while (index < clips.length && frameTick >= clips[index].endTick) index += 1;
          cursors.set(track.id, index);
          const clipLayout = index < clips.length && frameTick >= clips[index].startTick
            ? clips[index]
            : null;
          if (clipLayout) drawTextLayer(ctx, plan, clipLayout, frameTick - clipLayout.startTick);
          continue;
        }
        const clips = trackLayout.clips;
        let index = cursors.get(track.id) ?? 0;
        while (index < clips.length && frameTick >= clips[index].endTick) index += 1;
        cursors.set(track.id, index);
        const clipLayout = index < clips.length && frameTick >= clips[index].startTick
          ? clips[index]
          : null;
        if (!clipLayout) {
          const stale = states.get(track.id);
          if (stale) {
            await closeState(stale);
            states.delete(track.id);
          }
          continue;
        }

        let state = states.get(track.id);
        if (!state || state.clipId !== clipLayout.clip.id) {
          if (state) await closeState(state);
          state = await createVisualState(
            trackLayout,
            clipLayout,
            inputs,
            imageCache,
            plan.width,
            plan.height,
            opts.signal,
          );
          states.set(track.id, state);
        }

        // 逐帧按片段局部 tick 求值变换与不透明度（规则 6.1）；无关键帧通道取静态值。
        const localTick = frameTick - clipLayout.startTick;
        const frameTransform = resolveTimelineClipTransform(clipLayout.clip, localTick);
        const frameOpacity = resolveTimelineClipOpacity(clipLayout.clip, localTick);
        if (state.kind === "image") {
          if (state.bitmap) {
            drawVisualLayer(
              ctx,
              plan,
              state.source,
              frameTransform,
              frameOpacity,
              clipLayout.clip.blendMode,
              state.bitmap,
            );
          }
          continue;
        }

        const sourceTime = sourceTimeAt(clipLayout, time);
        while (
          state.current
          && sourceTime >= state.current.timestamp + state.current.duration
        ) {
          const next = await state.iterator!.next();
          if (next.done) {
            // 迭代在片段区间结束前耗尽：容器标称时长大于实际可解码时长，
            // 按源截断阻断，不得静默渲染黑帧（10.13.1）。
            if (time < timelineSeconds(clipLayout.endTick)) {
              throw new TimelineExportError("source-truncated", state.source.label);
            }
            state.current = null;
            break;
          }
          state.current = next.value;
        }
        if (state.current) {
          drawVisualLayer(
            ctx,
            plan,
            state.source,
            frameTransform,
            frameOpacity,
            clipLayout.clip.blendMode,
            state.current.canvas,
          );
        }
      }
      ctx.restore();

      // 活动图片由各自状态的 `hold` 引用保护；离开活动窗口的位图立即关闭（6.4）
      imageCache.pruneUnpinned();

      await videoSource.add(frame / plan.frameRate, 1 / plan.frameRate);
      opts.onProgress?.(((frame + 1) / plan.frameCount) * 80);
    }
    videoSource.close();
  } finally {
    for (const state of states.values()) await closeState(state);
    // 渲染结束/取消后不再有活动图片，立即关闭全部位图（6.4）
    imageCache.pruneUnpinned();
  }
}

async function createVisualState(
  trackLayout: TimelineVideoTrackLayout,
  clipLayout: TimelineVisualClipLayout,
  inputs: Map<string, OpenSource>,
  imageCache: ExportImageCache,
  canvasWidth: number,
  canvasHeight: number,
  signal: AbortSignal | undefined,
): Promise<VisualState> {
  const clip = clipLayout.clip;
  const source = clipLayout.source;
  if (source.kind === "image") {
    const target = imageTargetSize(source, canvasWidth, canvasHeight, {
      ...clip.transform,
      scaleX: animatedScaleBound(clip, "transform.scaleX", clip.transform.scaleX),
      scaleY: animatedScaleBound(clip, "transform.scaleY", clip.transform.scaleY),
    });
    const imageKey = exportImageKey(source.src, target.width, target.height);
    let bitmap: ImageBitmap | null = null;
    try {
      // 活动图片在解码前持有引用：任意数量的同时活动图片都不会被准入驱逐。
      bitmap = await imageCache.load(source.src, target.width, target.height, signal, {
        hold: true,
      });
      throwIfAborted(signal);
    } catch (error) {
      if (bitmap) imageCache.release(imageKey);
      if (error instanceof ExportImageCacheBudgetError) {
        throw new TimelineExportError("limits");
      }
      throw error;
    }
    if (!bitmap) throw new TimelineExportError("source-decode", source.label);
    return {
      trackId: trackLayout.track.id,
      clipId: clip.id,
      source,
      kind: "image",
      iterator: null,
      current: null,
      bitmap,
      imageKey,
    };
  }

  const opened = inputs.get(source.id);
  if (!opened?.videoTrack) throw new TimelineExportError("source-decode", source.label);
  throwIfAborted(signal);
  // sink 输出基础矩形等宽高比画面，不带 letterbox；变换在绘制阶段应用。
  const base = containRect(canvasWidth, canvasHeight, source.width, source.height);
  const sample = visualSamplingSize(
    base,
    source.width,
    source.height,
    clip.transform.scaleX,
    clip.transform.scaleY,
  );
  const sink = new CanvasSink(opened.videoTrack, {
    width: sample.width,
    height: sample.height,
    fit: "contain",
    alpha: true,
  });
  const iterator = sink.canvases(clip.in, clip.out);
  const first = await iterator.next();
  if (first.done) throw new TimelineExportError("source-decode", source.label);
  return {
    trackId: trackLayout.track.id,
    clipId: clip.id,
    source,
    kind: "video",
    iterator,
    current: first.value,
    bitmap: null,
    imageKey: null,
  };
}

async function renderAudio(
  plan: TimelineExportPlan,
  inputs: Map<string, OpenSource>,
  audioSource: AudioBufferSource,
  pitchEngine: PitchStretchEngine | null,
  opts: TimelineExportOptions,
): Promise<void> {
  const sinks = new Map<string, AudioBufferSink>();
  const sinkOf = (clip: TimelineExportClip): AudioBufferSink | null => {
    const opened = inputs.get(clip.source.id);
    if (!opened?.audioTrack) return null;
    let sink = sinks.get(clip.source.id);
    if (!sink) {
      sink = new AudioBufferSink(opened.audioTrack);
      sinks.set(clip.source.id, sink);
    }
    return sink;
  };

  const chunks = planTimelineAudioChunks(plan.duration);
  const pitchStates = new Map<string, ExportPitchState>();
  // 主输出限幅必须跨 5s 分块保持包络状态；每块单独建压缩器会在块边界泵动。
  const limiter = new TimelineMasterLimiter(
    TIMELINE_EXPORT_AUDIO_SAMPLE_RATE,
    TIMELINE_EXPORT_AUDIO_CHANNELS,
  );
  try {
    for (let index = 0; index < chunks.length; index += 1) {
      throwIfAborted(opts.signal);
      const chunk = chunks[index];
      const rendered = await renderAudioChunk(
        plan,
        chunk.start,
        chunk.end,
        chunk.samples,
        sinkOf,
        pitchStates,
        pitchEngine,
        opts.signal,
      );
      const channels = Array.from(
        { length: rendered.numberOfChannels },
        (_, channel) => rendered.getChannelData(channel),
      );
      const limited = limiter.process(channels, rendered.length);
      if (limited.frames > 0) {
        await audioSource.add(
          createTimelineLimiterBuffer(limited, TIMELINE_EXPORT_AUDIO_SAMPLE_RATE),
        );
      }
      opts.onProgress?.(80 + ((index + 1) / chunks.length) * 10);
    }
    const tail = limiter.flush();
    if (tail.frames > 0) {
      await audioSource.add(
        createTimelineLimiterBuffer(tail, TIMELINE_EXPORT_AUDIO_SAMPLE_RATE),
      );
    }
    for (const state of pitchStates.values()) disposePitchState(state);
    pitchStates.clear();
    audioSource.close();
  } catch (error) {
    for (const state of pitchStates.values()) disposePitchState(state);
    pitchStates.clear();
    audioSource.close();
    throw error;
  }
}

/**
 * 导出片段增益：无关键帧为常量、单关键帧为求值常量；多关键帧按
 * `TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ` 在窗口内采样并 ramp（规则 6.3/6.5）。
 * 采样网格锚定绝对时间线，相邻分块在边界取同一求值，输出连续。
 */
function scheduleExportGainWindow(
  param: AudioParam,
  clip: TimelineExportClip["clip"],
  trackGain: number,
  clipStart: number,
  windowStart: number,
  windowEnd: number,
  chunkStart: number,
): void {
  const keyframes = clip.animations?.volume;
  if (!keyframes || keyframes.length === 0) {
    param.value = trackGain * clipDbToGain(clip.volume);
    return;
  }
  const gainAt = (timelineTime: number): number => {
    const db = evaluateTimelineChannel(keyframes, timelineTicks(timelineTime - clipStart));
    return trackGain * clipDbToGain(db ?? clip.volume);
  };
  if (keyframes.length === 1) {
    param.value = gainAt(clipStart);
    return;
  }
  const start = Math.max(windowStart, chunkStart);
  param.setValueAtTime(gainAt(start), start - chunkStart);
  const hz = TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ;
  for (let index = Math.floor(start * hz) + 1; index / hz < windowEnd; index += 1) {
    const timelineTime = index / hz;
    if (timelineTime <= start + 1e-6) continue;
    param.linearRampToValueAtTime(gainAt(timelineTime), timelineTime - chunkStart);
  }
  param.linearRampToValueAtTime(gainAt(windowEnd), windowEnd - chunkStart);
}

async function renderAudioChunk(
  plan: TimelineExportPlan,
  chunkStart: number,
  chunkEnd: number,
  samples: number,
  sinkOf: (clip: TimelineExportClip) => AudioBufferSink | null,
  pitchStates: Map<string, ExportPitchState>,
  pitchEngine: PitchStretchEngine | null,
  signal: AbortSignal | undefined,
): Promise<AudioBuffer> {
  const audible = plan.audioClips.filter((entry) => {
    // 片段音量是 dB，负值是正常衰减不是静音；静音只看轨道/片段 muted。
    if (entry.track.muted || entry.clip.muted === true) return false;
    const start = timelineSeconds(entry.layout.startTick);
    const end = start + timelineSeconds(entry.layout.durationTicks);
    return start < chunkEnd && end > chunkStart;
  });

  if (audible.length === 0) {
    return new AudioBuffer({
      length: samples,
      sampleRate: TIMELINE_EXPORT_AUDIO_SAMPLE_RATE,
      numberOfChannels: TIMELINE_EXPORT_AUDIO_CHANNELS,
    });
  }

  const offline = new OfflineAudioContext(
    TIMELINE_EXPORT_AUDIO_CHANNELS,
    samples,
    TIMELINE_EXPORT_AUDIO_SAMPLE_RATE,
  );

  for (const entry of audible) {
    throwIfAborted(signal);
    const { clip, source, track } = entry;
    // 视频源片段的音频也按派生起点绝对定位（可视轨没有存储 start）
    const clipStart = timelineSeconds(entry.layout.startTick);
    const clipEndTime = clipEnd(entry.layout);
    const windowStart = Math.max(chunkStart, clipStart);
    const windowEnd = Math.min(chunkEnd, clipEndTime);
    if (windowEnd <= windowStart) continue;
    if (clipPreservePitch(clip)) {
      // 伸缩处理（Worker/WASM/流）异常按源解码阻断并提示源标签（变速 Spec 6.10、7.17）。
      if (!pitchEngine) throw new TimelineExportError("source-decode", source.label);
      try {
        await renderPitchClipWindow(
          entry,
          pitchStates,
          sinkOf,
          pitchEngine,
          offline,
          chunkStart,
          windowStart,
          windowEnd,
          signal,
        );
      } catch (error) {
        if (error instanceof TimelineExportError) throw error;
        throw new TimelineExportError("source-decode", source.label);
      }
      continue;
    }
    const sink = sinkOf(entry);
    if (!sink) throw new TimelineExportError("source-decode", source.label);
    const rate = clipRate(clip);
    const sourceStart = clip.in + (windowStart - clipStart) * rate;
    const sourceEnd = clip.in + (windowEnd - clipStart) * rate;
    // 从分块起点之前多解一段预卷，避免解码器首包 ramp 落在块首；重采样器
    // origin 仍是分块起点的绝对时间，预卷只提供上下文、不会进入输出。
    const decodeStart = Math.max(0, sourceStart - TIMELINE_EXPORT_AUDIO_PREROLL_SECONDS);

    const gain = offline.createGain();
    // `audible` 已排除静音轨道；片段 dB 换算为线性增益，允许 +20 dB（最大 10 倍）与削波。
    // 音量自动化按块内窗口排程，无关键帧保持常量增益（规则 6.3）。
    scheduleExportGainWindow(
      gain.gain,
      clip,
      track.volume,
      clipStart,
      windowStart,
      windowEnd,
      chunkStart,
    );
    gain.connect(offline.destination);

    try {
      // 插值网格锚定在导出分块起点：相邻 5s 块的输出采样落在同一条时间线网格上，
      // 拼接处不会因重采样相位偏移产生台阶。源采样率与导出采样率不同时，必须
      // 先连续重采样再排程，否则每个解码块的节点级重采样会在边界产生爆音。
      const resampler = new StreamingAudioResampler(offline, {
        origin: clip.in + (chunkStart - clipStart) * rate,
      });
      const scheduleChunks = (chunks: readonly ResampledAudioChunk[]): void => {
        for (const chunk of chunks) {
          const timelineStart = clipStart + (chunk.timestamp - clip.in) / rate;
          // 解码块可能跨出片段/分块边界，按公共窗口裁剪后再起播；
          // 裁剪结果以时间线秒计，起播偏移与时长再换算回源缓冲秒。
          const segment = timelineAudioSegment(
            timelineStart,
            chunk.duration / rate,
            windowStart,
            windowEnd,
            chunkStart,
          );
          if (!segment) continue;
          const node = offline.createBufferSource();
          node.buffer = chunk.buffer;
          node.playbackRate.value = rate;
          node.connect(gain);
          node.start(segment.when, segment.offset * rate, segment.duration * rate);
        }
      };
      let coveredEnd = sourceStart;
      for await (const wrapped of sink.buffers(decodeStart, sourceEnd)) {
        throwIfAborted(signal);
        coveredEnd = Math.max(coveredEnd, wrapped.timestamp + wrapped.buffer.duration);
        scheduleChunks(resampler.push(wrapped.buffer, wrapped.timestamp));
      }
      scheduleChunks(resampler.flush());
      // 解码未覆盖到片段出点：源实际可解码时长短于声明范围，按源截断阻断，
      // 不得静默产出缺尾静音（10.13.1）。
      if (coveredEnd < sourceEnd - SOURCE_TRUNCATION_EPSILON_S) {
        throw new TimelineExportError("source-truncated", source.label);
      }
    } catch (error) {
      if (error instanceof TimelineExportError) throw error;
      throw new TimelineExportError("source-decode", source.label);
    }
  }

  return offline.startRendering();
}

/**
 * 保持音高导出的跨分块状态：单一片段在全部 5s 分块间复用同一解码迭代器、
 * 重采样器、伸缩器与待排输出队列，块边界不冷启动、不重复解码。
 * 缓冲用 `AudioBuffer` 构造（与当前分块 `OfflineAudioContext` 解耦），节点仍建在分块 context 上。
 */
interface ExportPitchState {
  readonly entry: TimelineExportClip;
  readonly iterator: AsyncGenerator<WrappedAudioBuffer, void, unknown>;
  readonly resampler: StreamingAudioResampler;
  readonly stretcher: PitchStretchStream;
  readonly pending: PitchStretchedChunk[];
  readonly sampleRate: number;
  readonly channels: number;
  readonly clipStart: number;
  readonly clipEnd: number;
  readonly rate: number;
  readonly sourceEnd: number;
  coveredEnd: number;
  done: boolean;
  resamplerFlushed: boolean;
  stretcherFinished: boolean;
  coverageChecked: boolean;
}

const PITCH_COVERAGE_EPSILON_S = 1e-3;

function pitchStateKey(entry: TimelineExportClip): string {
  return `${entry.track.id}\u0000${entry.clip.id}`;
}

async function createPitchState(
  entry: TimelineExportClip,
  sinkOf: (clip: TimelineExportClip) => AudioBufferSink | null,
  engine: PitchStretchEngine,
): Promise<ExportPitchState> {
  const sink = sinkOf(entry);
  if (!sink) throw new TimelineExportError("source-decode", entry.source.label);
  const sampleRate = TIMELINE_EXPORT_AUDIO_SAMPLE_RATE;
  const clipStart = timelineSeconds(entry.layout.startTick);
  const clipEndTime = clipEnd(entry.layout);
  const rate = clipRate(entry.clip);
  const channels = entry.source.kind === "image" ? 0 : entry.source.channels;
  if (channels < 1 || channels > 2) {
    throw new TimelineExportError("unsupported", entry.source.label);
  }
  const sourceEnd = entry.clip.in + (clipEndTime - clipStart) * rate;
  // 预卷只为给解码器上下文；重采样 origin 仍是片段入点，预卷不会进入输出。
  const decodeStart = Math.max(0, entry.clip.in - TIMELINE_EXPORT_AUDIO_PREROLL_SECONDS);
  const factory = {
    sampleRate,
    createBuffer: (numberOfChannels: number, length: number, bufferRate: number) =>
      new AudioBuffer({ length, numberOfChannels, sampleRate: bufferRate }),
  };
  return {
    entry,
    iterator: sink.buffers(decodeStart, sourceEnd),
    resampler: new StreamingAudioResampler(factory, { origin: entry.clip.in }),
    stretcher: await engine.createStream(rate, channels),
    pending: [],
    sampleRate,
    channels,
    clipStart,
    clipEnd: clipEndTime,
    rate,
    sourceEnd,
    coveredEnd: 0,
    done: false,
    resamplerFlushed: false,
    stretcherFinished: false,
    coverageChecked: false,
  };
}

function pitchOutputEnd(state: ExportPitchState): number {
  return state.clipStart + state.stretcher.producedFrames / state.sampleRate;
}

function appendStretched(state: ExportPitchState, chunks: readonly PitchStretchedChunk[]): void {
  for (const chunk of chunks) state.pending.push(chunk);
}

async function feedPitchBuffer(
  state: ExportPitchState,
  wrapped: WrappedAudioBuffer,
  signal: AbortSignal | undefined,
): Promise<void> {
  state.coveredEnd = Math.max(state.coveredEnd, wrapped.timestamp + wrapped.buffer.duration);
  for (const chunk of state.resampler.push(wrapped.buffer, wrapped.timestamp)) {
    throwIfAborted(signal);
    appendStretched(state, await state.stretcher.push(chunk.buffer));
  }
}

/** 推进到目标时间线时刻；源耗尽后冲到伸缩器尾部，使输出覆盖派生终点。 */
async function ensurePitchOutput(
  state: ExportPitchState,
  target: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  while (!state.done && pitchOutputEnd(state) < target - PITCH_COVERAGE_EPSILON_S) {
    throwIfAborted(signal);
    const next = await state.iterator.next();
    if (next.done) {
      state.done = true;
      break;
    }
    await feedPitchBuffer(state, next.value, signal);
  }
  if (!state.done) return;
  if (!state.resamplerFlushed) {
    state.resamplerFlushed = true;
    for (const chunk of state.resampler.flush()) {
      throwIfAborted(signal);
      appendStretched(state, await state.stretcher.push(chunk.buffer));
    }
  }
  if (!state.stretcherFinished) {
    appendStretched(state, await state.stretcher.finish());
    state.stretcherFinished = true;
  }
  if (!state.coverageChecked) {
    state.coverageChecked = true;
    if (state.coveredEnd < state.sourceEnd - SOURCE_TRUNCATION_EPSILON_S) {
      throw new TimelineExportError("source-truncated", state.entry.source.label);
    }
  }
}

async function renderPitchClipWindow(
  entry: TimelineExportClip,
  states: Map<string, ExportPitchState>,
  sinkOf: (clip: TimelineExportClip) => AudioBufferSink | null,
  engine: PitchStretchEngine,
  offline: OfflineAudioContext,
  chunkStart: number,
  windowStart: number,
  windowEnd: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  const key = pitchStateKey(entry);
  let state = states.get(key);
  if (!state) {
    state = await createPitchState(entry, sinkOf, engine);
    states.set(key, state);
  }
  await ensurePitchOutput(state, windowEnd, signal);

  const gain = offline.createGain();
  // 保持音高路径同样应用音量自动化：每个窗口的声部节点按 60Hz 采样（规则 6.3）。
  scheduleExportGainWindow(
    gain.gain,
    entry.clip,
    entry.track.volume,
    timelineSeconds(entry.layout.startTick),
    windowStart,
    windowEnd,
    chunkStart,
  );
  gain.connect(offline.destination);
  schedulePitchWindow(state, offline, gain, chunkStart, windowStart, windowEnd);

  if (state.clipEnd <= windowEnd + PITCH_COVERAGE_EPSILON_S) {
    await finalizePitchState(state, signal);
    disposePitchState(state);
    states.delete(key);
  }
}

/**
 * 片段在本次分块结束：把解码迭代器走完以核对源覆盖（不喂入，多出的输出已不需要），
 * 并确认伸缩输出覆盖片段派生终点。
 */
async function finalizePitchState(
  state: ExportPitchState,
  signal: AbortSignal | undefined,
): Promise<void> {
  while (!state.done) {
    throwIfAborted(signal);
    const next = await state.iterator.next();
    if (next.done) {
      state.done = true;
      break;
    }
    state.coveredEnd = Math.max(
      state.coveredEnd,
      next.value.timestamp + next.value.buffer.duration,
    );
  }
  if (state.coveredEnd < state.sourceEnd - SOURCE_TRUNCATION_EPSILON_S) {
    throw new TimelineExportError("source-truncated", state.entry.source.label);
  }
  if (pitchOutputEnd(state) < state.clipEnd - PITCH_COVERAGE_EPSILON_S) {
    throw new TimelineExportError("source-decode", state.entry.source.label);
  }
}

function schedulePitchWindow(
  state: ExportPitchState,
  offline: OfflineAudioContext,
  gain: GainNode,
  chunkStart: number,
  windowStart: number,
  windowEnd: number,
): void {
  const pending = state.pending;
  let index = 0;
  for (; index < pending.length; index += 1) {
    const chunk = pending[index]!;
    const chunkTimelineStart = state.clipStart + chunk.frameOffset / state.sampleRate;
    const chunkTimelineEnd = chunkTimelineStart + chunk.buffer.length / state.sampleRate;
    if (chunkTimelineEnd <= windowStart + PITCH_COVERAGE_EPSILON_S) continue;
    const start = Math.max(windowStart, chunkTimelineStart);
    const end = Math.min(windowEnd, chunkTimelineEnd);
    if (end > start + PITCH_COVERAGE_EPSILON_S) {
      const node = offline.createBufferSource();
      node.buffer = chunk.buffer;
      node.playbackRate.value = 1;
      node.connect(gain);
      node.start(start - chunkStart, start - chunkTimelineStart, end - start);
    }
    if (chunkTimelineEnd > windowEnd + PITCH_COVERAGE_EPSILON_S) break;
  }
  pending.splice(0, index);
}

function disposePitchState(state: ExportPitchState): void {
  void state.iterator.return(undefined).catch(() => undefined);
  state.pending.length = 0;
  state.stretcher.dispose();
}

async function uploadExport(
  file: File,
  opts: TimelineExportOptions & {
    derivedPurpose: { projectId: string; timelineNodeId: string; intentId: string };
    onUploadError?: (message: string) => void;
  },
): Promise<TimelineExportResult> {
  const { outcomes } = await uploadMany([{ blob: file, filename: "timeline.mp4" }], {
    source: "derived",
    derivedPurpose: opts.derivedPurpose,
    signal: opts.signal,
    onProgress: (_index, progress) => {
      if (progress.phase === "uploading") {
        opts.onProgress?.(90 + progress.pct * 0.1);
      }
    },
  });
  const outcome = outcomes[0];
  if (outcome?.result) {
    return { key: outcome.result.key, size: file.size };
  }
  const reason = outcome?.error?.message;
  // 保留服务端授权/配额等具体原因，供 UI 优先展示，不回退成笼统「导出失败」
  if (reason) opts.onUploadError?.(reason);
  throw new TimelineExportError("upload", reason);
}

/** 渲染并上传时间线导出产物；调用方先用 `prepareTimelineExport` 完成能力预检。 */
export async function renderTimelineExport(
  plan: TimelineExportPlan,
  opts: TimelineExportOptions & {
    derivedPurpose: { projectId: string; timelineNodeId: string; intentId: string };
    onUploadError?: (message: string) => void;
  },
): Promise<TimelineExportResult> {
  const inputs = new Map<string, OpenSource>();
  const imageCache = new ExportImageCache({
    maxBytes: DEFAULT_IMAGE_CACHE_BYTES,
  });
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null;
  let pitchEngine: PitchStretchEngine | null = null;
  let finalized = false;

  try {
    await verifyAllSources(plan, inputs, imageCache, opts.signal);

    if (plan.audioClips.some((entry) => clipPreservePitch(entry.clip))) {
      if (typeof Worker === "undefined") {
        throw new TimelineExportError("unsupported", "pitch-stretch");
      }
      // Worker 在视频渲染期间加载 WASM；首块音频前再等待就绪。
      pitchEngine = createPitchStretchEngine(TIMELINE_EXPORT_AUDIO_SAMPLE_RATE);
    }

    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    const videoSource = createTimelineVideoSource(canvas, plan.videoBitrate);
    const audioSource = new AudioBufferSource({
      codec: "aac",
      quality: new Quality({
        bitrate: TIMELINE_EXPORT_AUDIO_BITRATE,
        bitrateMode: "constant",
      }),
      transform: {
        numberOfChannels: TIMELINE_EXPORT_AUDIO_CHANNELS,
        sampleRate: TIMELINE_EXPORT_AUDIO_SAMPLE_RATE,
      },
    });

    const target = new BufferTarget();
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: "in-memory" }),
      target,
    });
    output.addVideoTrack(videoSource, { frameRate: plan.frameRate });
    output.addAudioTrack(audioSource);
    await output.start();

    await renderVideo(plan, canvas, inputs, imageCache, videoSource, opts);
    await renderAudio(plan, inputs, audioSource, pitchEngine, opts);
    await output.finalize();
    finalized = true;
    if (!target.buffer) throw new TimelineExportError("render");
    const file = new File([target.buffer], "timeline.mp4", { type: "video/mp4" });
    opts.onProgress?.(90);
    return await uploadExport(file, opts);
  } catch (error) {
    if (opts.signal?.aborted) throw new TimelineExportError("aborted");
    throw error;
  } finally {
    pitchEngine?.dispose();
    imageCache.dispose();
    for (const opened of inputs.values()) opened.input.dispose();
    inputs.clear();
    // 取消只在这里执行一次：catch 里重复 cancel 会让编码器收到两次清理
    if (output && !finalized) await output.cancel().catch(() => undefined);
  }
}
