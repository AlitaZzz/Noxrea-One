/**
 * 时间线素材探测：按存储 key 读取权威元数据并验证可解码性。
 *
 * 视频/音频走 Mediabunny `Input`（Range / 签名由统一的访问解析层处理）；
 * 图片先用 `loadMediaDimensions` 取原图尺寸，再用带凭据的 `fetch` +
 * `createImageBitmap` 解码一次（只取首帧，动态图不会继续播放）。
 *
 * 成功的探测结果按「源类型 + key」在会话内缓存：同一素材重复添加不重复探测。
 * 失败不写缓存，允许网络/签名恢复后重试；失败信息用于可本地化的拒绝提示，
 * 不做静默兜底。
 */
"use client";

import {
  ALL_FORMATS,
  Input,
  UrlSource,
} from "mediabunny";

import {
  abortReason,
  credentialsForDelivery,
  type FileDelivery,
  resolveMediaUrlWithRetry,
} from "@/lib/file-access";
import { loadMediaDimensions } from "@/lib/utils/image-utils";

import {
  TIMELINE_MAX_IMAGE_EDGE,
  TIMELINE_MAX_IMAGE_PIXELS,
  type TimelineAudioSource,
  type TimelineImageSource,
  type TimelineVideoSource,
} from "./model";

export type TimelineSourceProbeErrorCode =
  | "descriptor"
  | "unreadable"
  | "no-track"
  | "undecodable"
  | "duration"
  | "channels"
  | "video-size"
  | "image-size"
  | "image-decode";

export class TimelineSourceProbeError extends Error {
  readonly code: TimelineSourceProbeErrorCode;

  constructor(code: TimelineSourceProbeErrorCode, message?: string) {
    super(message ?? code);
    this.name = "TimelineSourceProbeError";
    this.code = code;
  }
}

export type ProbedVideoSource = Pick<
  TimelineVideoSource,
  "kind" | "duration" | "hasAudio" | "channels"
> & {
  /** 持久化显示尺寸的来源；createTimelineSource 写入 TimelineVideoSource.width/height */
  displayWidth: number;
  displayHeight: number;
};

export type ProbedSource =
  | ProbedVideoSource
  | Pick<TimelineAudioSource, "kind" | "duration" | "hasAudio" | "channels">
  | Pick<TimelineImageSource, "kind" | "width" | "height">;

export interface TimelineVideoDisplaySize {
  width: number;
  height: number;
}

/** 页面会话内的视频显示尺寸缓存（跨编辑器挂载；不持久化） */
const videoDisplaySizeCache = new Map<string, TimelineVideoDisplaySize>();

export function timelineVideoDisplaySize(src: string): TimelineVideoDisplaySize | null {
  return videoDisplaySizeCache.get(src) ?? null;
}

export function rememberTimelineVideoDisplaySize(src: string, width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  videoDisplaySizeCache.set(src, { width: Math.round(width), height: Math.round(height) });
}

/** 源的可视显示宽高：图片取持久化尺寸，视频取探测并持久化的 display 尺寸 */
export function probedSourceVisualSize(probed: ProbedSource): TimelineVideoDisplaySize | null {
  if (probed.kind === "image") return { width: probed.width, height: probed.height };
  if (probed.kind !== "video") return null;
  if (
    !Number.isFinite(probed.displayWidth) ||
    !Number.isFinite(probed.displayHeight) ||
    probed.displayWidth <= 0 ||
    probed.displayHeight <= 0
  ) {
    return null;
  }
  return { width: probed.displayWidth, height: probed.displayHeight };
}

export function timelineMediaSourceOf(url: string, delivery: FileDelivery | undefined): UrlSource {
  const credentials = credentialsForDelivery(delivery);
  return credentials ? new UrlSource(new Request(url, { credentials })) : new UrlSource(url);
}

async function probeVideo(src: string): Promise<ProbedSource> {
  const { url, delivery } = await resolveMediaUrlWithRetry(src);
  const input = new Input({ source: timelineMediaSourceOf(url, delivery), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new TimelineSourceProbeError("unreadable");
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new TimelineSourceProbeError("no-track");
    if (!(await videoTrack.canDecode())) throw new TimelineSourceProbeError("undecodable");
    const duration = await videoTrack.computeDuration();
    if (!Number.isFinite(duration) || duration <= 0) throw new TimelineSourceProbeError("duration");
    // 显示尺寸是持久化几何的必需字段：探测失败即拒绝加入，不用会话缓存或帧尺寸兜底
    let display: TimelineVideoDisplaySize;
    try {
      const displayWidth = await videoTrack.getDisplayWidth();
      const displayHeight = await videoTrack.getDisplayHeight();
      if (
        !Number.isFinite(displayWidth) ||
        !Number.isFinite(displayHeight) ||
        displayWidth <= 0 ||
        displayHeight <= 0
      ) {
        throw new TimelineSourceProbeError("video-size");
      }
      display = { width: Math.round(displayWidth), height: Math.round(displayHeight) };
      if (display.width <= 0 || display.height <= 0) {
        throw new TimelineSourceProbeError("video-size");
      }
      rememberTimelineVideoDisplaySize(src, display.width, display.height);
    } catch (error) {
      if (error instanceof TimelineSourceProbeError) throw error;
      throw new TimelineSourceProbeError("video-size");
    }
    const displayFields = { displayWidth: display.width, displayHeight: display.height };
    const audioTrack = await input.getPrimaryAudioTrack();
    if (!audioTrack) {
      return { kind: "video", duration, hasAudio: false, channels: 0, ...displayFields };
    }
    if (!(await audioTrack.canDecode())) throw new TimelineSourceProbeError("undecodable");
    const channels = audioTrack.numberOfChannels;
    if (channels > 2) throw new TimelineSourceProbeError("channels");
    return {
      kind: "video",
      duration,
      hasAudio: channels > 0,
      channels: channels === 2 ? 2 : channels === 1 ? 1 : 0,
      ...displayFields,
    };
  } finally {
    input.dispose();
  }
}

async function probeAudio(src: string): Promise<ProbedSource> {
  const { url, delivery } = await resolveMediaUrlWithRetry(src);
  const input = new Input({ source: timelineMediaSourceOf(url, delivery), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new TimelineSourceProbeError("unreadable");
    const audioTrack = await input.getPrimaryAudioTrack();
    if (!audioTrack) throw new TimelineSourceProbeError("no-track");
    if (!(await audioTrack.canDecode())) throw new TimelineSourceProbeError("undecodable");
    const duration = await audioTrack.computeDuration();
    if (!Number.isFinite(duration) || duration <= 0) throw new TimelineSourceProbeError("duration");
    const channels = audioTrack.numberOfChannels;
    if (channels !== 1 && channels !== 2) throw new TimelineSourceProbeError("channels");
    return { kind: "audio", duration, hasAudio: true, channels };
  } finally {
    input.dispose();
  }
}

async function probeImage(src: string): Promise<ProbedSource> {
  const { url, delivery } = await resolveMediaUrlWithRetry(src);
  const { w, h } = await loadMediaDimensions(url, false);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    throw new TimelineSourceProbeError("image-size");
  }
  if (Math.max(w, h) > TIMELINE_MAX_IMAGE_EDGE || w * h > TIMELINE_MAX_IMAGE_PIXELS) {
    throw new TimelineSourceProbeError("image-size");
  }
  const response = await fetch(url, {
    credentials: credentialsForDelivery(delivery),
  });
  if (!response.ok) throw new TimelineSourceProbeError("image-decode");
  const blob = await response.blob();
  // 小尺寸解码只验证可解码性与首帧；尺寸仍以原图探测值为准
  const scale = Math.min(1, 64 / Math.max(w, h));
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob, {
      imageOrientation: "from-image",
      resizeWidth: Math.max(1, Math.round(w * scale)),
      resizeHeight: Math.max(1, Math.round(h * scale)),
      resizeQuality: "low",
    });
  } catch {
    throw new TimelineSourceProbeError("image-decode");
  } finally {
    bitmap?.close();
  }
  return { kind: "image", width: w, height: h };
}

const probeCache = new Map<string, Promise<ProbedSource>>();

/**
 * 调用方取消只影响本次等待，不取消共享的探测请求：
 * 同一源可能同时被多个调用方添加，首个调用方取消不得让其余调用方失败；
 * 探测完成后（成功或确定性失败）结果仍进入会话缓存，避免重复打源。
 */
function waitForProbe(request: Promise<ProbedSource>, signal?: AbortSignal): Promise<ProbedSource> {
  if (!signal) return request;
  if (signal.aborted) {
    return Promise.reject(abortReason(signal));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(abortReason(signal));
    };
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    request.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      },
    );
  });
}

/** 按 key（源类型 + key）缓存探测结果；同一 key 的并发调用共享一次探测 */
export function probeTimelineSource(
  src: string,
  kind: "video" | "audio" | "image",
  signal?: AbortSignal,
): Promise<ProbedSource> {
  const cacheKey = `${kind}:${src}`;
  let request = probeCache.get(cacheKey);
  if (!request) {
    // 共享请求不绑定任何调用方的 signal；取消仅终止该调用方的等待
    request = kind === "video"
      ? probeVideo(src)
      : kind === "audio"
        ? probeAudio(src)
        : probeImage(src);
    probeCache.set(cacheKey, request);
    request.catch(() => {
      if (probeCache.get(cacheKey) === request) probeCache.delete(cacheKey);
    });
  }
  return waitForProbe(request, signal);
}
