/**
 * 视频预览产物状态（代理 + 雪碧图）统一加载。
 *
 * 服务端只返回登记表状态，生成由媒体队列异步执行；本 Hook 首次请求立即发出，
 * 任一产物处于 pending / running 时按 `retry_after_ms` 轮询（默认 1500ms，
 * 指数增长 + 抖动，上限 5s），两件均 ready / failed、卸载或换源时停止。
 * 不设硬超时：任务在服务端继续，面板重开后继续读状态；卸载只停止轮询，不取消任务。
 *
 * 旧 useVideoProxy / useFrameSprite 已删除（specs/media/media-rendition-pipeline.md
 * 规则 5.1）。代理可播放判定仍在 useProxyPlayback；本 Hook 只负责产物可下载。
 */
"use client";

import { storageKeyOf } from "@noxrea/shared/url";
import { useCallback, useEffect, useState } from "react";

import {
  fetchVideoPreviews,
  type MediaRequestError,
  networkError,
  readMediaError,
  type VideoPreviewFailed,
  type VideoPreviewProxy,
  type VideoPreviewsPayload,
  type VideoPreviewSprite,
} from "@/features/canvas/api/file-api";
import { FRAME_TRACK_WIDTH } from "@/features/canvas/shared/track-metrics";
import { resolveMediaUrlString } from "@/lib/file-access";

/** 服务端判定可重试性的预览失败（网络 / 限流等请求级失败默认可重试） */
export interface PreviewError extends MediaRequestError {
  retryable: boolean;
}

export type VideoPreviewStatus = "pending" | "running" | "ready" | "failed";

export interface VideoProxyPreviewState {
  /** pending = 排队；running = 生成中；ready = 已定论（非 key 源无地址）；failed = 失败 */
  status: VideoPreviewStatus;
  /** 代理访问 URL（已解析为最终地址）；非 key 源或未就绪为 null */
  url: string | null;
  /** 代理副本时长（秒）：源容器标称时长不可信时用于补齐轨道时长 */
  duration: number | null;
  error: PreviewError | null;
}

export type FrameStripStatus = "loading" | "ready" | "error";

export interface SpritePreviewState {
  url: string | null;
  spriteWidth: number;
  cellWidth: number;
  cellHeight: number;
  count: number;
  frameWidth: number;
  duration: number;
  fps: number | null;
  durationSource: "sprite" | "fallback" | null;
  truncated: boolean;
  declaredDuration: number | null;
  status: FrameStripStatus;
  error: PreviewError | null;
}

export interface VideoPreviewsState {
  proxy: VideoProxyPreviewState;
  sprite: SpritePreviewState;
  /** 手动重试失败件；服务端按用户 + 源 10 秒去重。kind 仅用于调用方表达意图 */
  retry: (kind?: "proxy" | "sprite") => void;
  retryProxy: () => void;
  retrySprite: () => void;
  /** 浏览器解码代理失败时由 useProxyPlayback 上报；只有 retry 才重新请求 */
  markFailed: (kind: "proxy" | "sprite") => void;
}

interface PreviewEntry {
  src: string;
  generation: number;
  proxy: VideoProxyPreviewState;
  sprite: SpritePreviewState;
}

interface LocalFailure {
  src: string;
  generation: number;
  proxy?: PreviewError;
  sprite?: PreviewError;
}

interface FallbackDuration {
  src: string;
  generation: number;
  duration: number;
}

const INITIAL_PROXY: VideoProxyPreviewState = {
  status: "pending",
  url: null,
  duration: null,
  error: null,
};

/** 非 key 源（外部 URL / 本地预览）：没有预览产物，也不是请求失败 */
const NO_PROXY: VideoProxyPreviewState = {
  status: "ready",
  url: null,
  duration: null,
  error: null,
};

const INITIAL_SPRITE: SpritePreviewState = {
  url: null,
  spriteWidth: 0,
  cellWidth: 0,
  cellHeight: 0,
  count: 0,
  frameWidth: 0,
  duration: 0,
  fps: null,
  durationSource: null,
  truncated: false,
  declaredDuration: null,
  status: "loading",
  error: null,
};

const RETRY_AFTER_FALLBACK_MS = 1_500;
const POLL_MIN_MS = 1_000;
const POLL_MAX_MS = 5_000;
/** 元数据读取超时（ms）：损坏视频可能永久挂起 */
const META_TIMEOUT = 10_000;

function previewErrorOf(item: VideoPreviewFailed): PreviewError {
  return {
    code: item.error,
    retryable: item.retryable,
    retryAfterSeconds: null,
    receivedAt: Date.now(),
  };
}

function requestErrorOf(error: MediaRequestError): PreviewError {
  return { ...error, retryable: true };
}

function contractError(): PreviewError {
  return {
    code: "video_previews.metadata_invalid",
    retryable: false,
    retryAfterSeconds: null,
    receivedAt: Date.now(),
  };
}

function isPending(item: VideoPreviewProxy | VideoPreviewSprite): item is {
  status: "pending" | "running";
  retry_after_ms: number;
} {
  return item.status === "pending" || item.status === "running";
}

/** 轮询下限取待定件中最早的建议间隔；都未给时用默认值 */
function nextBaseDelay(payload: VideoPreviewsPayload): number | null {
  const delays: number[] = [];
  for (const item of [payload.proxy, payload.sprite]) {
    if (!isPending(item)) continue;
    const value = item.retry_after_ms;
    delays.push(
      Number.isFinite(value) && value > 0 ? Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, value)) : RETRY_AFTER_FALLBACK_MS,
    );
  }
  return delays.length > 0 ? Math.min(...delays) : null;
}

/** 指数退避 + ±15% 抖动；服务端建议值是起点，不以其为固定节奏 */
function pollDelay(baseMs: number, attempt: number): number {
  const exponential = baseMs * 1.5 ** Math.min(attempt, 4);
  const jittered = exponential * (0.85 + Math.random() * 0.3);
  return Math.round(Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, jittered)));
}

function isStatus(value: unknown): value is VideoPreviewStatus {
  return value === "pending" || value === "running" || value === "ready" || value === "failed";
}

function isProxyPayload(value: unknown): value is VideoPreviewProxy {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  if (!isStatus(item.status)) return false;
  if (item.status === "ready") {
    return (
      typeof item.url === "string" &&
      typeof item.duration === "number" &&
      typeof item.width === "number" &&
      typeof item.height === "number" &&
      (item.fps === null || typeof item.fps === "number")
    );
  }
  if (item.status === "failed") {
    return typeof item.error === "string" && typeof item.retryable === "boolean";
  }
  return typeof item.retry_after_ms === "number";
}

function isSpritePayload(value: unknown): value is VideoPreviewSprite {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  if (!isStatus(item.status)) return false;
  if (item.status === "ready") {
    return (
      typeof item.url === "string" &&
      typeof item.count === "number" &&
      typeof item.cell_width === "number" &&
      typeof item.duration === "number" &&
      (item.fps === null || typeof item.fps === "number") &&
      typeof item.truncated === "boolean" &&
      typeof item.declared_duration === "number"
    );
  }
  if (item.status === "failed") {
    return typeof item.error === "string" && typeof item.retryable === "boolean";
  }
  return typeof item.retry_after_ms === "number";
}

/** 预加载雪碧图并读出真实像素尺寸；加载失败返回 null */
function loadSpriteSize(url: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () =>
      resolve(
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? { width: img.naturalWidth, height: img.naturalHeight }
          : null,
      );
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** 雪碧图不可用时只读原视频元数据拿时长；不逐帧解码，也不产生 canvas 跨域问题 */
function probeDuration(src: string): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;";
    document.body.appendChild(video);

    let settled = false;
    const done = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // 必须清空 src 再 load()：否则解码器仍持有文件句柄，Windows 上会锁住视频文件
      video.removeAttribute("src");
      video.load();
      video.remove();
      resolve(value);
    };
    // 声明在 done 之后、只在它内部使用：真正调用时早已初始化，不存在 TDZ 问题
    const timer = setTimeout(() => done(null), META_TIMEOUT);
    video.addEventListener("loadedmetadata", () => {
      const d = video.duration;
      // 部分 webm 的 duration 为 Infinity/NaN，无法做时间映射
      done(Number.isFinite(d) && d > 0 ? d : null);
    });
    video.addEventListener("error", () => done(null));
    video.src = src;
  });
}

async function proxyStateOf(item: VideoPreviewProxy): Promise<VideoProxyPreviewState> {
  if (item.status === "ready") {
    // 逻辑托管 URL 必须经访问解析层换成最终地址（S3 为签名直连）
    const url = await resolveMediaUrlString(item.url).catch(() => null);
    if (!url) {
      return { status: "failed", url: null, duration: null, error: requestErrorOf(networkError()) };
    }
    return { status: "ready", url, duration: item.duration, error: null };
  }
  if (item.status === "failed") {
    return { status: "failed", url: null, duration: null, error: previewErrorOf(item) };
  }
  return { status: item.status, url: null, duration: null, error: null };
}

async function spriteStateOf(item: VideoPreviewSprite): Promise<SpritePreviewState> {
  if (item.status !== "ready") {
    if (item.status === "failed") {
      return { ...INITIAL_SPRITE, status: "error", error: previewErrorOf(item) };
    }
    return INITIAL_SPRITE;
  }
  const spriteUrl = await resolveMediaUrlString(item.url).catch(() => null);
  const size = spriteUrl ? await loadSpriteSize(spriteUrl) : null;
  if (!spriteUrl || !size) {
    return { ...INITIAL_SPRITE, status: "error", error: requestErrorOf(networkError()) };
  }
  // 格数以图片实际宽度为准，避免前后端各算一遍而不同步
  const count = Math.max(1, Math.round(size.width / item.cell_width));
  return {
    url: spriteUrl,
    spriteWidth: size.width,
    cellWidth: item.cell_width,
    cellHeight: size.height,
    count,
    frameWidth: FRAME_TRACK_WIDTH / count,
    duration: item.duration,
    fps: item.fps,
    durationSource: "sprite",
    truncated: item.truncated,
    declaredDuration: item.declared_duration,
    status: "ready",
    error: null,
  };
}

/**
 * 按引用值加载代理与雪碧图状态。换源或重试时旧结果立即失效（派生为初始态），
 * 避免旧源产物被新源沿用。
 */
export function useVideoPreviews(videoRef: string): VideoPreviewsState {
  const [entry, setEntry] = useState<PreviewEntry>({
    src: "",
    generation: 0,
    proxy: INITIAL_PROXY,
    sprite: INITIAL_SPRITE,
  });
  const [generation, setGeneration] = useState(0);
  const [retryRequest, setRetryRequest] = useState<{ src: string; generation: number } | null>(null);
  const [localFailure, setLocalFailure] = useState<LocalFailure | null>(null);
  const [fallbackDuration, setFallbackDuration] = useState<FallbackDuration | null>(null);
  const videoKey = storageKeyOf(videoRef);

  const retry = useCallback(() => {
    const next = generation + 1;
    setRetryRequest({ src: videoRef, generation: next });
    setGeneration(next);
  }, [generation, videoRef]);

  const markFailed = useCallback(
    (kind: "proxy" | "sprite") => {
      const error: PreviewError = {
        code: "video_previews.render_failed",
        retryable: true,
        retryAfterSeconds: null,
        receivedAt: Date.now(),
      };
      setLocalFailure((current) => {
        const sameTarget = current?.src === videoRef && current.generation === generation;
        const base = sameTarget ? current : { src: videoRef, generation };
        return kind === "proxy" ? { ...base, proxy: error } : { ...base, sprite: error };
      });
    },
    [generation, videoRef],
  );

  useEffect(() => {
    if (!videoKey) return;
    const controller = new AbortController();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pollAttempt = 0;
    const isRetryRequest = retryRequest?.src === videoRef && retryRequest.generation === generation;

    const apply = (proxy: VideoProxyPreviewState, sprite: SpritePreviewState) => {
      if (cancelled) return;
      setEntry({ src: videoRef, generation, proxy, sprite });
    };

    const failBoth = (error: PreviewError) => {
      apply(
        { status: "failed", url: null, duration: null, error },
        { ...INITIAL_SPRITE, status: "error", error },
      );
    };

    const run = async (retryFailed: boolean) => {
      let res: Response;
      try {
        res = await fetchVideoPreviews(videoKey, retryFailed, controller.signal);
      } catch {
        if (cancelled || controller.signal.aborted) return;
        failBoth(requestErrorOf(networkError()));
        return;
      }
      if (cancelled || controller.signal.aborted) return;

      if (!res.ok) {
        failBoth(requestErrorOf(await readMediaError(res)));
        return;
      }

      let payload: VideoPreviewsPayload | null = null;
      try {
        const json = (await res.json()) as { data?: unknown };
        payload = (json.data ?? null) as VideoPreviewsPayload | null;
      } catch {
        payload = null;
      }
      if (cancelled) return;
      if (!payload || !isProxyPayload(payload.proxy) || !isSpritePayload(payload.sprite)) {
        failBoth(contractError());
        return;
      }

      const [proxy, sprite] = await Promise.all([
        proxyStateOf(payload.proxy),
        spriteStateOf(payload.sprite),
      ]);
      if (cancelled) return;
      apply(proxy, sprite);

      const baseDelay = nextBaseDelay(payload);
      if (baseDelay === null) return;
      timer = setTimeout(() => {
        void run(false);
      }, pollDelay(baseDelay, pollAttempt++));
    };

    void run(isRetryRequest);
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [videoRef, videoKey, generation, retryRequest]);

  const rawProxy = entry.src === videoRef && entry.generation === generation ? entry.proxy : INITIAL_PROXY;
  const rawSprite = entry.src === videoRef && entry.generation === generation ? entry.sprite : INITIAL_SPRITE;
  const currentFailure =
    localFailure?.src === videoRef && localFailure.generation === generation ? localFailure : null;

  // 浏览器解码失败：保持失败态直到用户 retry（轮询可能仍在进行，但不能把失败翻回 ready）
  const proxy: VideoProxyPreviewState = currentFailure?.proxy
    ? { status: "failed", url: null, duration: null, error: currentFailure.proxy }
    : !videoKey
      ? NO_PROXY
      : rawProxy;

  let sprite: SpritePreviewState = currentFailure?.sprite
    ? { ...INITIAL_SPRITE, status: "error", error: currentFailure.sprite }
    : !videoKey
      ? { ...INITIAL_SPRITE, status: "error", error: null }
      : rawSprite;

  // 雪碧图失败时用原视频元数据补时长：面板仍可定位与截取，只是没有缩略图。
  // durationSource=fallback 让 resolveTrackDuration 改用代理真实时长。
  if (sprite.status === "error") {
    const fallback =
      fallbackDuration?.src === videoRef && fallbackDuration.generation === generation
        ? fallbackDuration.duration
        : null;
    if (fallback !== null) {
      sprite = {
        ...INITIAL_SPRITE,
        duration: fallback,
        durationSource: "fallback",
        status: "ready",
        error: sprite.error,
      };
    }
  }

  // 雪碧图进入失败态后探测原视频时长；成功一次即缓存到本代结果
  const spriteBroken = sprite.status === "error";
  useEffect(() => {
    if (!spriteBroken) return;
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      const url = await resolveMediaUrlString(videoRef).catch(() => null);
      const duration = url ? await probeDuration(url) : null;
      if (cancelled || duration === null) return;
      setFallbackDuration({ src: videoRef, generation, duration });
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [videoRef, generation, spriteBroken]);

  const retryProxy = useCallback(() => retry(), [retry]);
  const retrySprite = useCallback(() => retry(), [retry]);

  return { proxy, sprite, retry, retryProxy, retrySprite, markFailed };
}
