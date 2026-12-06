/**
 * 新解码 Worker：per-source 持久 sink/iterator，current+next 与有界顺序窗口。
 *
 * - 播放/拖动：消费 SourceStore 给出的 Blob；
 * - 胶片条：消费主线程已解析的绝对 URL，用 UrlSource 按 HTTP Range 流式读取，
 *   Worker 不解析地址、不调用文件访问描述接口，也不把整个文件读入内存；
 *   页面会话缺少显示尺寸时，主线程发 `describe`，由 Worker 打开源并回报尺寸；
 * - 导出图片：消费主线程已解析的绝对 URL，在 Worker 内 fetch 字节并解码，
 *   与预览/胶片条使用独立 MediaSessionPool。
 *
 * 帧选择语义对齐 OpenCut VideoCache：请求时间落在 current 帧的
 * [timestamp, timestamp + duration) 内直接复用；否则在顺序窗口内向前迭代，
 * 窗口外才重建 iterator。所有 iterator 操作按 source 串行。
 */
import {
  ALL_FORMATS,
  BlobSource,
  CanvasSink,
  EncodedPacketSink,
  Input,
  type InputVideoTrack,
  UrlSource,
  type WrappedCanvas,
} from "mediabunny";

import { DEFAULT_MEMORY_BUDGET } from "../frame-service/memory-governor";
import type {
  AnchorSample,
  DescribeRequest,
  FramePath,
  FrameRequest,
  MediaSessionSource,
  MediaWorkerRequest,
  MediaWorkerResponse,
  PrefetchWindow,
  PrefetchWindowRequest,
  SampleAnchorsRequest,
} from "../media-session/types";
import { planAnchorTimes } from "../preview/anchor-plan";
import { planPrefillBlock, planPrefillCatchUp } from "./prefill-plan";
import { RewindFrameRing, type RewindHit, type TimeInterval } from "./rewind-ring";

/**
 * 合成契约：送往主线程的位图统一显式预乘 alpha。
 * WebGL2 对 ImageBitmap 会忽略 UNPACK_PREMULTIPLY_ALPHA_WEBGL，
 * alpha 表示必须在创建位图时确定；不得依赖各浏览器的 `default` 行为。
 */
const PREMULTIPLIED_BITMAP: ImageBitmapOptions = { premultiplyAlpha: "premultiply" };

interface SinkTarget {
  readonly width?: number;
  readonly height?: number;
}

/** 打开/复用源所需的公共字段；帧请求与尺寸描述共用同一会话身份。 */
interface SourceRequest {
  readonly requestId: number;
  readonly sessionId: number;
  readonly mediaId: string;
  readonly source: MediaSessionSource;
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
  readonly previewMaxWidth?: number;
  readonly previewMaxHeight?: number;
}

interface SourceSession {
  /** 源身份（mediaId + 版本），用于在 Worker 共享回退环中隔离帧。 */
  readonly sourceId: string;
  readonly input: Input;
  readonly track: InputVideoTrack;
  /** 播放/拖动按显示尺寸；胶片条按请求的缩略尺寸建立，尺寸变化时重建 */
  sink: CanvasSink;
  sinkTarget: SinkTarget;
  iterator: AsyncGenerator<WrappedCanvas, void, unknown> | null;
  current: WrappedCanvas | null;
  next: WrappedCanvas | null;
  /** current 帧的起始时间；用于判断顺序窗口。 */
  lastTime: number;
  prefetching: boolean;
  prefetchPromise: Promise<void> | null;
  /** 每个 source 的请求串行链，避免并发 iterator.next()。 */
  chain: Promise<unknown>;
  readonly width: number;
  readonly height: number;
  generation: number;
  /** 方向预填代次：输出尺寸变化/源关闭/新会话时递增，旧预填不得写入新环。 */
  prefillGeneration: number;
  lastUsed: number;
  /** 在途请求数：淘汰时不得关闭仍有请求的源，否则会打断正在完成的解码。 */
  busy: number;
}

const scope = self as unknown as {
  postMessage(message: MediaWorkerResponse, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<MediaWorkerRequest>) => void) | null;
};

const FPS_FALLBACK = 30;
const SEQUENTIAL_WINDOW_SECONDS = 2;
/** 回退环帧数安全上限；实际驻留量还受 scrub 字节预算约束。 */
const REWIND_MAX_FRAMES = 120;
const REWIND_MAX_BYTES = DEFAULT_MEMORY_BUDGET.scrubBytes;
/** 反向 exact 未命中时回填的播放头窗口（秒）。 */
const CACHE_FILL_WINDOW_SECONDS = 0.5;
const MAX_SOURCES = 4;
const MAX_IMAGES = 8;
/**
 * 有界回退帧环由整个 Worker 共享，按 sourceId 隔离命中；
 * scrub 字节预算因此是全局上限，而不是每个 source 各占一份。
 */
const rewindRing = new RewindFrameRing({
  maxFrames: REWIND_MAX_FRAMES,
  maxBytes: REWIND_MAX_BYTES,
});
/** 胶片条按 Range 读取，单源缓存必须远小于整文件；播放仍走 Blob。 */
const URL_SOURCE_CACHE_BYTES = 16 * 1024 * 1024;
const URL_SOURCE_PARALLELISM = 2;
const sources = new Map<string, SourceSession>();
const openPromises = new Map<string, Promise<SourceSession>>();
const imageCanvases = new Map<string, OffscreenCanvas>();
const cancelledRequests = new Set<number>();
/** 交互视频解码在途数：后台预填在每帧之间让出，交互完成即唤醒。 */
let interactivePending = 0;
const interactiveIdleWaiters: (() => void)[] = [];
let currentGeneration = 0;
let disposed = false;

function post(message: MediaWorkerResponse, transfer?: Transferable[]): void {
  scope.postMessage(message, transfer ?? []);
}

function sourceKeyOf(request: SourceRequest): string {
  return `${request.mediaId}|${request.source.version}`;
}

function sinkTargetOf(
  request: SourceRequest,
  sourceWidth?: number,
  sourceHeight?: number,
): SinkTarget {
  const previewMaxWidth = request.previewMaxWidth && request.previewMaxWidth > 0
    ? request.previewMaxWidth
    : undefined;
  const previewMaxHeight = request.previewMaxHeight && request.previewMaxHeight > 0
    ? request.previewMaxHeight
    : undefined;
  if (previewMaxWidth || previewMaxHeight) {
    // 预览输出上限：按源比例 contain，且不放大；尺寸未知时保持源尺寸。
    if (!sourceWidth || !sourceHeight) return {};
    const scale = Math.min(
      previewMaxWidth ? previewMaxWidth / sourceWidth : 1,
      previewMaxHeight ? previewMaxHeight / sourceHeight : 1,
      1,
    );
    return {
      width: Math.max(1, Math.round(sourceWidth * scale)),
      height: Math.max(1, Math.round(sourceHeight * scale)),
    };
  }
  const width = request.desiredWidth && request.desiredWidth > 0
    ? Math.round(request.desiredWidth)
    : undefined;
  const height = request.desiredHeight && request.desiredHeight > 0
    ? Math.round(request.desiredHeight)
    : undefined;
  return { width, height };
}

function sameSinkTarget(left: SinkTarget, right: SinkTarget): boolean {
  return left.width === right.width && left.height === right.height;
}

/** 有目标尺寸时在解码阶段直接输出缩略图，避免先解全尺寸再缩放。 */
function createSink(
  track: InputVideoTrack,
  displayWidth: number,
  displayHeight: number,
  target: SinkTarget,
  poolSize = 3,
): CanvasSink {
  if (target.width && target.height) {
    return new CanvasSink(track, {
      width: target.width,
      height: target.height,
      // 与旧路径 createImageBitmap 的 resizeWidth+resizeHeight 一致：块几何由 CSS 决定，
      // 密度下限下允许非等比压缩，不用 letterbox 改变画面内容。
      fit: "fill",
      poolSize,
    });
  }
  if (target.width) {
    return new CanvasSink(track, { width: target.width, fit: "contain", poolSize });
  }
  if (target.height) {
    return new CanvasSink(track, { height: target.height, fit: "contain", poolSize });
  }
  return new CanvasSink(track, {
    width: displayWidth,
    height: displayHeight,
    fit: "contain",
    poolSize,
  });
}

function inputOf(source: MediaSessionSource): Input {
  if ("blob" in source) {
    return new Input({ source: new BlobSource(source.blob), formats: ALL_FORMATS });
  }
  const init: RequestInit = {};
  if (source.credentials) init.credentials = source.credentials;
  return new Input({
    source: new UrlSource(new Request(source.url, init), {
      maxCacheSize: URL_SOURCE_CACHE_BYTES,
      parallelism: URL_SOURCE_PARALLELISM,
      // 默认策略会无限重试。胶片条需要在签名失效或网络错误时尽快失败，
      // 由主线程重新描述后重试一次。
      getRetryDelay: (previousAttempts) => (
        previousAttempts < 3 ? 0.25 * 2 ** previousAttempts : null
      ),
    }),
    formats: ALL_FORMATS,
  });
}

/** 在 iterator 空闲时重建 sink；尺寸未变化直接复用。 */
async function alignSink(session: SourceSession, request: FrameRequest): Promise<void> {
  const target = sinkTargetOf(request, session.width, session.height);
  if (sameSinkTarget(session.sinkTarget, target)) return;
  // 先作废旧尺寸预填，再清环；晚到的预填帧不得写入新几何。
  session.prefillGeneration += 1;
  await settlePrefetch(session);
  await session.iterator?.return(undefined).catch(() => undefined);
  session.iterator = null;
  session.current = null;
  session.next = null;
  session.lastTime = Number.NEGATIVE_INFINITY;
  // 输出尺寸变化后旧帧不能复用，释放该源在共享环中的帧与预算。
  rewindRing.clear(session.sourceId);
  session.sink = createSink(session.track, session.width, session.height, target);
  session.sinkTarget = target;
}

async function openSource(request: SourceRequest): Promise<SourceSession> {
  const key = sourceKeyOf(request);
  const existing = sources.get(key);
  if (existing) {
    existing.lastUsed = Date.now();
    return existing;
  }
  const opening = openPromises.get(key);
  if (opening) return opening;
  const promise = createSource(request, key);
  openPromises.set(key, promise);
  try {
    return await promise;
  } finally {
    openPromises.delete(key);
  }
}

async function createSource(request: SourceRequest, key: string): Promise<SourceSession> {
  if (request.source.kind !== "video") {
    throw new Error(`unsupported source kind: ${request.source.kind}`);
  }
  const input = inputOf(request.source);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("no video track");
    if (!(await track.canDecode())) throw new Error("undecodable video track");
    const displayWidth = await track.getDisplayWidth();
    const displayHeight = await track.getDisplayHeight();
    if (
      !Number.isFinite(displayWidth)
      || !Number.isFinite(displayHeight)
      || displayWidth <= 0
      || displayHeight <= 0
    ) {
      throw new Error("video track has no display size");
    }
    const width = Math.round(displayWidth);
    const height = Math.round(displayHeight);
    const sinkTarget = sinkTargetOf(request, width, height);
    const sink = createSink(track, width, height, sinkTarget);
    const session: SourceSession = {
      sourceId: key,
      input,
      track,
      sink,
      sinkTarget,
      iterator: null,
      current: null,
      next: null,
      lastTime: Number.NEGATIVE_INFINITY,
      prefetching: false,
      prefetchPromise: null,
      chain: Promise.resolve(),
      width,
      height,
      generation: request.sessionId,
      prefillGeneration: 0,
      lastUsed: Date.now(),
      busy: 0,
    };
    sources.set(key, session);
    while (sources.size > MAX_SOURCES) {
      const oldestKey = [...sources.entries()]
        .filter(([candidate, entry]) => candidate !== key && entry.busy === 0)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0]?.[0];
      if (!oldestKey) break;
      closeSource(oldestKey);
    }
    return session;
  } catch (error) {
    input.dispose();
    throw error;
  }
}

function closeSource(key: string): void {
  const session = sources.get(key);
  if (!session) return;
  session.prefillGeneration += 1;
  void session.iterator?.return(undefined).catch(() => undefined);
  rewindRing.clear(session.sourceId);
  session.input.dispose();
  sources.delete(key);
}

function withSourceLock<T>(session: SourceSession, task: () => Promise<T>): Promise<T> {
  const run = session.chain.then(task, task);
  session.chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function frameDuration(frame: WrappedCanvas): number {
  return frame.duration > 0 ? frame.duration : 1 / FPS_FALLBACK;
}

function isFrameValid(frame: WrappedCanvas, time: number): boolean {
  return time >= frame.timestamp - 1e-6 && time < frame.timestamp + frameDuration(frame) - 1e-6;
}

async function settlePrefetch(session: SourceSession): Promise<void> {
  if (!session.prefetchPromise) return;
  await session.prefetchPromise;
}

/**
 * 预取下一帧：只允许一个在途 prefetch，且不触碰已结束的 iterator。
 * 调用方在把 current 画布复制为 ImageBitmap 之后再触发。
 */
function startPrefetch(session: SourceSession): void {
  if (session.prefetching || session.next || !session.iterator) return;
  session.prefetching = true;
  session.prefetchPromise = (async () => {
    try {
      const iterator = session.iterator;
      if (!iterator) return;
      const { value, done } = await iterator.next();
      if (done || !value) {
        session.iterator = null;
        return;
      }
      session.next = value;
    } catch {
      session.iterator = null;
    } finally {
      session.prefetching = false;
      session.prefetchPromise = null;
    }
  })();
}

async function seekToTime(session: SourceSession, time: number): Promise<WrappedCanvas | null> {
  await settlePrefetch(session);
  await session.iterator?.return(undefined).catch(() => undefined);
  session.iterator = null;
  session.next = null;
  session.current = null;
  session.lastTime = Number.NEGATIVE_INFINITY;

  const iterator = session.sink.canvases(Math.max(0, time));
  const { value, done } = await iterator.next();
  if (done || !value) {
    await iterator.return(undefined).catch(() => undefined);
    return null;
  }
  session.iterator = iterator;
  session.current = value;
  session.lastTime = value.timestamp;
  return value;
}

async function iterateToTime(session: SourceSession, target: number): Promise<WrappedCanvas | null> {
  while (true) {
    if (session.prefetching) await settlePrefetch(session);
    if (session.next && session.next.timestamp <= target + 1e-6) {
      session.current = session.next;
      session.next = null;
    } else {
      const iterator = session.iterator;
      if (!iterator) return null;
      const { value, done } = await iterator.next();
      if (done || !value) {
        session.iterator = null;
        return null;
      }
      session.current = value;
    }
    const frame = session.current;
    if (!frame) return null;
    session.lastTime = frame.timestamp;
    if (isFrameValid(frame, target)) return frame;
    if (frame.timestamp > target + 1e-6) return frame;
  }
}

type ResolvedFrame =
  | { readonly kind: "canvas"; readonly frame: WrappedCanvas; readonly path: FramePath }
  | { readonly kind: "ring"; readonly hit: RewindHit; readonly path: "ring" };

/**
 * 取消/代次/卸载的只读判定。回填与预滚在逐帧循环中反复检查，
 * 不能像单帧请求那样消费取消标记。
 */
function requestCancelled(request: {
  readonly requestId: number;
  readonly sessionId: number;
}): boolean {
  return disposed
    || request.sessionId < currentGeneration
    || cancelledRequests.has(request.requestId);
}

interface PrefillYieldState {
  yielded: boolean;
}

/** 唤醒所有等待交互空闲的预填；取消/销毁时也要唤醒，让请求尽快退出。 */
function wakeInteractiveWaiters(): void {
  for (const resolve of interactiveIdleWaiters.splice(0)) resolve();
}

/**
 * 交互请求绝对优先：预填在每帧之间等待，交互完成后再继续同一块。
 * 返回 false 表示请求已被取消，调用方必须立即退出并释放 iterator。
 */
async function yieldToInteractive(
  request: { readonly requestId: number; readonly sessionId: number },
  state: PrefillYieldState,
): Promise<boolean> {
  while (interactivePending > 0) {
    if (requestCancelled(request)) return false;
    state.yielded = true;
    await new Promise<void>((resolve) => interactiveIdleWaiters.push(resolve));
  }
  return !requestCancelled(request);
}

/** 按当前预览输出几何与 ring 预算规划本源的 W_block。 */
function prefillBlockPlan(
  session: SourceSession,
  request: PrefetchWindowRequest,
  requestedSeconds: number,
) {
  const width = session.sinkTarget.width ?? session.width;
  const height = session.sinkTarget.height ?? session.height;
  return planPrefillBlock({
    byteLimit: rewindRing.byteLimit,
    frameLimit: rewindRing.frameLimit,
    bytesPerFrame: Math.max(1, width * height * 4),
    fps: FPS_FALLBACK,
    blockBudgetRatio: request.blockBudgetRatio,
    requestedSeconds,
  });
}

/** 该源目标时间前方连续缓存的秒数；用于 ring.contiguousSpan 观测。 */
function cachedSecondsBefore(sourceId: string, from: number, to: number): number {
  if (!(to > from)) return 0;
  const gaps = rewindRing.missingIntervals(sourceId, from, to);
  if (gaps.length === 0) return to - from;
  return Math.max(0, to - gaps[gaps.length - 1]!.end);
}

/** 帧区间是否与任一缺失区间相交；用于跳过已被前一块回追写入的帧。 */
function overlapsIntervals(intervals: readonly TimeInterval[], start: number, end: number): boolean {
  for (const interval of intervals) {
    if (interval.start < end - 1e-6 && interval.end > start + 1e-6) return true;
  }
  return false;
}

/**
 * 反向 exact 未命中：从目标前 0.5s（或关键帧）解码到目标，并把目标之前的
 * 完整预览帧写入播放头缓存。目标帧本身由响应路径 rememberFrame 写入，
 * 避免重复克隆。返回的 iterator 停在新 current 之后，可继续前向迭代。
 */
async function fillBackward(
  session: SourceSession,
  request: FrameRequest,
): Promise<WrappedCanvas | null> {
  const time = request.sourceTime;
  await settlePrefetch(session);
  await session.iterator?.return(undefined).catch(() => undefined);
  session.iterator = null;
  session.next = null;
  session.current = null;
  session.lastTime = Number.NEGATIVE_INFINITY;

  const start = Math.max(0, time - CACHE_FILL_WINDOW_SECONDS);
  const iterator = session.sink.canvases(start);
  const cached: { time: number; duration: number; bitmap: ImageBitmap }[] = [];
  let target: WrappedCanvas | null = null;
  let adopted = false;
  try {
    while (true) {
      if (requestCancelled(request)) return null;
      const { value, done } = await iterator.next();
      if (done || !value) break;
      if (isFrameValid(value, time) || value.timestamp > time + 1e-6) {
        target = value;
        break;
      }
      // 关键帧可能早于回填窗口；窗口外的帧只解码，不写入缓存。
      if (value.timestamp + frameDuration(value) <= start - 1e-6) continue;
      const bitmap = await createImageBitmap(value.canvas, PREMULTIPLIED_BITMAP);
      if (requestCancelled(request)) {
        bitmap.close();
        return null;
      }
      cached.push({ time: value.timestamp, duration: frameDuration(value), bitmap });
    }
    if (!target || requestCancelled(request)) return null;

    for (const frame of cached) {
      if (!rewindRing.add({
        sourceId: session.sourceId,
        time: frame.time,
        duration: frame.duration,
        bitmap: frame.bitmap,
      }, time)) {
        frame.bitmap.close();
      }
    }
    // 所有权已转移给环（或已关闭），finally 不再重复关闭。
    cached.length = 0;
    session.iterator = iterator;
    session.current = target;
    session.lastTime = target.timestamp;
    adopted = true;
    return target;
  } finally {
    for (const frame of cached) frame.bitmap.close();
    if (!adopted) await iterator.return(undefined).catch(() => undefined);
  }
}

async function resolveFrame(
  session: SourceSession,
  request: FrameRequest,
): Promise<ResolvedFrame | null> {
  const time = request.sourceTime;
  const cache = request.cache ?? "none";
  let path: FramePath = "current";
  if (session.next && session.next.timestamp <= time + 1e-6) {
    session.current = session.next;
    session.next = null;
    if (session.current) session.lastTime = session.current.timestamp;
    path = "next";
  }

  if (session.current && isFrameValid(session.current, time)) {
    return { kind: "canvas", frame: session.current, path };
  }

  if (
    session.iterator
    && session.current
    && time >= session.lastTime - 1e-6
    && time < session.lastTime + SEQUENTIAL_WINDOW_SECONDS
  ) {
    const frame = await iterateToTime(session, time);
    if (frame) return { kind: "canvas", frame, path: "iterate" };
  }

  // 反向/远跳先查播放头缓存：只接受包含目标时间的帧，exact 与 scrub 一致；
  // 更早的帧不作为近似上屏，未命中继续走回填或 re-seek。
  // 派生请求（播放/导出/缩略图）不读缓存，避免拿到不同输出尺寸的帧。
  if (cache === "scrub" || cache === "exact") {
    const hit = rewindRing.find(session.sourceId, time);
    if (hit) return { kind: "ring", hit, path: "ring" };
  }

  // 反向 exact 未命中且已有前向 iterator：回填目标之前的窗口，
  // 连续后退的后续步进即可命中缓存，而不是每次重新 re-seek。
  if (
    cache === "exact"
    && session.iterator
    && time < session.lastTime - 1e-6
  ) {
    const filled = await fillBackward(session, request);
    if (filled) return { kind: "canvas", frame: filled, path: "fill" };
    if (requestCancelled(request)) return null;
  }

  const frame = await seekToTime(session, time);
  return frame ? { kind: "canvas", frame, path: "seek" } : null;
}

function imageKeyOf(request: FrameRequest): string {
  return `${sourceKeyOf(request)}|${request.desiredWidth ?? 0}x${request.desiredHeight ?? 0}`;
}

/** Blob 源直接解码；URL 直连源在 Worker 内取字节，主线程不接触图片内容。 */
async function imageBlobOf(source: MediaSessionSource): Promise<Blob> {
  if ("blob" in source) return source.blob;
  const init: RequestInit = {};
  if (source.credentials) init.credentials = source.credentials;
  const response = await fetch(source.url, init);
  if (!response.ok) throw new Error(`image fetch failed: ${response.status}`);
  return response.blob();
}

async function resolveImage(request: FrameRequest, blob: Blob): Promise<ImageBitmap> {
  const key = imageKeyOf(request);
  let canvas = imageCanvases.get(key);
  if (canvas) {
    imageCanvases.delete(key);
    imageCanvases.set(key, canvas);
  } else {
    const bitmap = await createImageBitmap(blob, {
      ...PREMULTIPLIED_BITMAP,
      imageOrientation: "from-image",
    });
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      throw new Error("unable to create image canvas");
    }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    imageCanvases.set(key, canvas);
    while (imageCanvases.size > MAX_IMAGES) {
      const oldest = imageCanvases.keys().next().value;
      if (!oldest) break;
      imageCanvases.delete(oldest);
    }
  }

  const options: ImageBitmapOptions = {
    ...PREMULTIPLIED_BITMAP,
    imageOrientation: "from-image",
  };
  if (request.desiredWidth) options.resizeWidth = request.desiredWidth;
  if (request.desiredHeight) options.resizeHeight = request.desiredHeight;
  if (request.desiredWidth || request.desiredHeight) options.resizeQuality = "high";
  return createImageBitmap(canvas, options);
}

async function decode(request: FrameRequest): Promise<void> {
  if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) return;
  try {
    await decodeInner(request);
  } catch (error) {
    post({ type: "error", error: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      message: error instanceof Error ? error.message : String(error),
    } });
  }
}

async function decodeInner(request: FrameRequest): Promise<void> {
  if (request.sessionId < currentGeneration || disposed) return;

  if (request.source.kind === "image") {
    const blob = await imageBlobOf(request.source);
    if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
      return;
    }
    const bitmap = await resolveImage(request, blob);
    if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
      bitmap.close();
      return;
    }
    post({ type: "frame", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      mediaId: request.mediaId,
      sourceTime: request.sourceTime,
      quality: request.quality,
      bitmap,
    } }, [bitmap]);
    return;
  }

  const session = await openSource(request);
  session.lastUsed = Date.now();
  session.busy += 1;
  try {
    await withSourceLock(session, async () => {
      // 取消可能发生在排队/打开源期间；进入串行段后再确认一次。
      if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) return;
      await alignSink(session, request);
      const resolved = await resolveFrame(session, request);
      if (!resolved) {
        if (requestCancelled(request)) return;
        throw new Error(`unable to decode frame at ${request.sourceTime}`);
      }
      // 命中后持有引用，克隆结束（或取消/失败）前不允许环关闭原位图。
      const hit = resolved.kind === "ring" ? resolved.hit : null;
      try {
        if (consumeCancelled(request.requestId)) return;
        // 必须在触发下一次 iterator 预取前完成画布复制；CanvasSink 的画布池会复用。
        // 回退环命中时位图由环持有，响应前克隆一份转移给主线程。
        let bitmap: ImageBitmap;
        let sourceTime: number;
        if (resolved.kind === "ring") {
          bitmap = await createImageBitmap(resolved.hit.frame.bitmap, PREMULTIPLIED_BITMAP);
          sourceTime = resolved.hit.frame.time;
        } else {
          bitmap = await createImageBitmap(
            resolved.frame.canvas,
            bitmapOptions(request, resolved.frame),
          );
          sourceTime = resolved.frame.timestamp;
        }
        if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
          bitmap.close();
          return;
        }
        if (resolved.kind === "canvas") {
          await rememberFrame(session, request, resolved.frame, bitmap);
          startPrefetch(session);
        }
        post({ type: "frame", result: {
          requestId: request.requestId,
          sessionId: request.sessionId,
          mediaId: request.mediaId,
          sourceTime,
          quality: request.quality,
          bitmap,
          framePath: resolved.path,
        } }, [bitmap]);
      } finally {
        hit?.release();
      }
    });
  } finally {
    session.busy = Math.max(0, session.busy - 1);
  }
}

/**
 * 把刚解码的完整播放帧复制进播放头缓存。播放/导出/缩略图等派生请求
 * 不参与（显式 cache 意图为 exact/scrub 才写入），环写入失败不影响当前帧响应。
 */
async function rememberFrame(
  session: SourceSession,
  request: FrameRequest,
  frame: WrappedCanvas,
  responseBitmap: ImageBitmap,
): Promise<void> {
  if (request.desiredWidth || request.desiredHeight) return;
  if (request.cache !== "exact" && request.cache !== "scrub") return;
  let ringBitmap: ImageBitmap | null = null;
  try {
    ringBitmap = await createImageBitmap(responseBitmap, PREMULTIPLIED_BITMAP);
    if (!rewindRing.add({
      sourceId: session.sourceId,
      time: frame.timestamp,
      duration: frameDuration(frame),
      bitmap: ringBitmap,
    }, request.sourceTime)) {
      ringBitmap.close();
    }
  } catch {
    ringBitmap?.close();
  }
}

/**
 * 尺寸描述：打开（或复用）源会话后返回显示宽高。胶片条在页面会话探测缓存
 * 缺失时用它补齐元数据，随后同一会话直接用于按 Range 解码缩略帧。
 */
async function describe(request: DescribeRequest): Promise<void> {
  if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
    return;
  }
  try {
    const session = await openSource(request);
    session.lastUsed = Date.now();
    if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
      return;
    }
    post({ type: "described", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      width: session.width,
      height: session.height,
    } });
  } catch (error) {
    post({ type: "error", error: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      message: error instanceof Error ? error.message : String(error),
    } });
  }
}

function sampleCancelled(request: SampleAnchorsRequest): boolean {
  return requestCancelled(request);
}

/**
 * 播放头 anchor 采样：一条前向低清 CanvasSink 通道，按等距时间点取帧。
 * 与播放帧共用源会话与取消/代次语义；位图全部采样完成后一次性转移。
 */
async function sampleAnchors(request: SampleAnchorsRequest): Promise<void> {
  if (sampleCancelled(request)) return;
  if (request.source.kind !== "video") {
    post({ type: "anchors", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      mediaId: request.mediaId,
      anchors: [],
    } });
    return;
  }

  let session: SourceSession | null = null;
  const samples: AnchorSample[] = [];
  let transferred = false;
  try {
    session = await openSource(request);
    session.lastUsed = Date.now();
    session.busy += 1;
    if (sampleCancelled(request)) return;

    const duration = await session.input.computeDuration();
    if (sampleCancelled(request)) return;
    const times = planAnchorTimes(duration, {
      maxAnchors: request.maxAnchors,
      minSpacing: request.minSpacing,
    });
    if (times.length === 0) {
      post({ type: "anchors", result: {
        requestId: request.requestId,
        sessionId: request.sessionId,
        mediaId: request.mediaId,
        anchors: [],
      } });
      return;
    }

    const width = Math.max(2, Math.min(Math.round(request.maxWidth), session.width));
    const height = Math.max(2, Math.round((width * session.height) / session.width));
    const sink = new CanvasSink(session.track, {
      width,
      height,
      fit: "contain",
      poolSize: 2,
    });
    const iterator = sink.canvasesAtTimestamps(times);
    try {
      let index = 0;
      for await (const wrapped of iterator) {
        const planned = times[index++];
        if (sampleCancelled(request)) break;
        if (!wrapped || planned === undefined) continue;
        const bitmap = await createImageBitmap(wrapped.canvas, PREMULTIPLIED_BITMAP);
        if (sampleCancelled(request)) {
          bitmap.close();
          break;
        }
        // 用实际帧时间而不是计划采样时间：anchor 距离与纹理身份都应以真实帧为准。
        samples.push({
          time: Number.isFinite(wrapped.timestamp) ? wrapped.timestamp : planned,
          bitmap,
        });
      }
    } finally {
      await iterator.return?.(undefined).catch(() => undefined);
    }

    if (sampleCancelled(request)) return;
    post({ type: "anchors", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      mediaId: request.mediaId,
      anchors: samples,
    } }, samples.map((sample) => sample.bitmap));
    transferred = true;
  } catch (error) {
    post({ type: "error", error: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      message: error instanceof Error ? error.message : String(error),
    } });
  } finally {
    // 失败/取消时未转移的位图必须在这里关闭；成功时 transfer 已移除所有权。
    if (!transferred) {
      for (const sample of samples) sample.bitmap.close();
    }
    cancelledRequests.delete(request.requestId);
    if (session) session.busy = Math.max(0, session.busy - 1);
  }
}

interface PrefillWindowOutcome {
  readonly cancelled: boolean;
  readonly stale: boolean;
  readonly frames: number;
  readonly skipped: boolean;
  readonly capacityMiss: boolean;
  readonly blockSeconds: number;
  readonly cachedSeconds: number;
}

/** 前向窗口（after > 0）按既有语义顺序解码；方向预填不走这条路径。 */
async function prefetchForwardWindow(
  session: SourceSession,
  request: PrefetchWindowRequest,
  window: PrefetchWindow,
  sink: CanvasSink,
  generation: number,
  state: PrefillYieldState,
): Promise<PrefillWindowOutcome> {
  const start = Math.max(0, window.sourceTime - Math.max(0, window.before));
  const end = window.sourceTime + Math.max(0, window.after ?? 0);
  let frames = 0;
  let cancelled = false;
  let stale = false;
  const iterator = sink.canvases(start);
  try {
    while (true) {
      if (requestCancelled(request)) {
        cancelled = true;
        break;
      }
      if (session.prefillGeneration !== generation) {
        stale = true;
        break;
      }
      if (!(await yieldToInteractive(request, state))) {
        cancelled = true;
        break;
      }
      const { value, done } = await iterator.next();
      if (done || !value) break;
      if (value.timestamp > end + 1e-6) break;
      if (value.timestamp + frameDuration(value) <= start - 1e-6) continue;
      const bitmap = await createImageBitmap(value.canvas, PREMULTIPLIED_BITMAP);
      if (requestCancelled(request)) {
        bitmap.close();
        cancelled = true;
        break;
      }
      if (session.prefillGeneration !== generation) {
        bitmap.close();
        stale = true;
        break;
      }
      if (rewindRing.add({
        sourceId: session.sourceId,
        time: value.timestamp,
        duration: frameDuration(value),
        bitmap,
      }, window.sourceTime)) {
        frames += 1;
      } else {
        bitmap.close();
      }
      if ((window.after ?? 0) <= 0 && isFrameValid(value, window.sourceTime)) break;
    }
  } finally {
    await iterator.return?.(undefined).catch(() => undefined);
  }
  return {
    cancelled,
    stale,
    frames,
    skipped: false,
    capacityMiss: false,
    blockSeconds: 0,
    cachedSeconds: 0,
  };
}

/**
 * 后退方向块：补 [target - W_block, target] 内未被连续缓存覆盖的区间。
 * 缺口按从新到旧处理；最老的缺口之后（最后处理）用块内剩余帧预算捕获
 * 本次 seek 已解码的窗口下沿回追帧，扩大连续覆盖下沿，不改变 W_block。
 */
async function prefetchBackwardWindow(
  session: SourceSession,
  request: PrefetchWindowRequest,
  window: PrefetchWindow,
  sink: CanvasSink,
  generation: number,
  state: PrefillYieldState,
): Promise<PrefillWindowOutcome> {
  const plan = prefillBlockPlan(session, request, Math.max(0, window.before));
  if (plan.capacityMiss) {
    return {
      cancelled: false,
      stale: false,
      frames: 0,
      skipped: false,
      capacityMiss: true,
      blockSeconds: 0,
      cachedSeconds: 0,
    };
  }
  const target = Math.max(0, window.sourceTime);
  const from = Math.max(0, target - plan.blockSeconds);
  const gaps = rewindRing.missingIntervals(session.sourceId, from, target);
  if (gaps.length === 0) {
    return {
      cancelled: false,
      stale: false,
      frames: 0,
      skipped: true,
      capacityMiss: false,
      blockSeconds: plan.blockSeconds,
      cachedSeconds: Math.max(0, target - from),
    };
  }

  let frames = 0;
  let cancelled = false;
  let stale = false;
  /** 块内最近解码帧的时长；用于回追预算与写入下沿估算。 */
  let frameDurationEstimate = 1 / FPS_FALLBACK;
  outer: for (let index = gaps.length - 1; index >= 0; index -= 1) {
    if (requestCancelled(request)) {
      cancelled = true;
      break;
    }
    if (session.prefillGeneration !== generation) {
      stale = true;
      break;
    }
    const gap = gaps[index]!;
    let iteratorStart = gap.start;
    let catchUp: { readonly floorSeconds: number; readonly frameBudget: number; written: number } | null = null;
    // 最老的缺口（最后处理）下方是本次块窗口之外的源时间：反向 seek 必须
    // 先解码缺口前的关键帧，这段回追帧已在本块解码。把块内剩余帧预算用于
    // 这些帧，扩大连续覆盖下沿；起点不早于关键帧，不新增 seek 代价。
    if (index === 0 && from > 1e-6) {
      const gapFrames = Math.max(1, Math.ceil((gap.end - gap.start) / frameDurationEstimate - 1e-6));
      if (plan.frameCapacity > frames + gapFrames) {
        const keyPacket = await new EncodedPacketSink(session.track)
          .getKeyPacket(gap.start)
          .catch(() => null);
        if (requestCancelled(request)) {
          cancelled = true;
          break;
        }
        if (session.prefillGeneration !== generation) {
          stale = true;
          break;
        }
        const catchUpPlan = planPrefillCatchUp({
          windowFrom: from,
          frameCapacity: plan.frameCapacity,
          writtenFrames: frames,
          remainingGapSeconds: Math.max(0, gap.end - gap.start),
          frameDuration: frameDurationEstimate,
          keyframeTime: keyPacket ? Math.max(0, keyPacket.timestamp) : null,
        });
        if (catchUpPlan.frameBudget > 0 && catchUpPlan.startSeconds < gap.start - 1e-6) {
          iteratorStart = catchUpPlan.startSeconds;
          catchUp = {
            floorSeconds: catchUpPlan.floorSeconds,
            frameBudget: catchUpPlan.frameBudget,
            written: 0,
          };
        }
      }
    }
    let catchUpGaps = catchUp
      ? rewindRing.missingIntervals(session.sourceId, catchUp.floorSeconds, from)
      : [];
    // 下沿已被前一块的回追帧覆盖时不再回追，避免重复绘制；仍从缺口起点请求。
    if (catchUp && catchUpGaps.length === 0) {
      catchUp = null;
      catchUpGaps = [];
      iteratorStart = gap.start;
    }
    const iterator = sink.canvases(iteratorStart);
    try {
      while (true) {
        if (requestCancelled(request)) {
          cancelled = true;
          break outer;
        }
        if (session.prefillGeneration !== generation) {
          stale = true;
          break outer;
        }
        if (!(await yieldToInteractive(request, state))) {
          cancelled = true;
          break outer;
        }
        const { value, done } = await iterator.next();
        if (done || !value) break;
        // gap.end 已是下一段缓存帧的起点，起点在 gap.end 的帧无需重复解码。
        if (value.timestamp > gap.end + 1e-6) break;
        const duration = frameDuration(value);
        frameDurationEstimate = duration;
        const frameEnd = value.timestamp + duration;
        if (catchUp && frameEnd <= gap.start + 1e-6) {
          // 回追帧：只写窗口下沿以下、预算下沿以上且确实缺失的帧。
          if (catchUp.written >= catchUp.frameBudget) continue;
          if (!(frameEnd <= from + 1e-6)) continue;
          const writeFloor = Math.max(catchUp.floorSeconds, from - catchUp.frameBudget * duration);
          if (!(frameEnd > writeFloor + 1e-6)) continue;
          if (!overlapsIntervals(catchUpGaps, value.timestamp, frameEnd)) continue;
          const bitmap = await createImageBitmap(value.canvas, PREMULTIPLIED_BITMAP);
          if (requestCancelled(request)) {
            bitmap.close();
            cancelled = true;
            break outer;
          }
          if (session.prefillGeneration !== generation) {
            bitmap.close();
            stale = true;
            break outer;
          }
          if (rewindRing.add({
            sourceId: session.sourceId,
            time: value.timestamp,
            duration,
            bitmap,
          }, target)) {
            frames += 1;
            catchUp.written += 1;
          } else {
            bitmap.close();
          }
          continue;
        }
        if (frameEnd <= gap.start - 1e-6) continue;
        const bitmap = await createImageBitmap(value.canvas, PREMULTIPLIED_BITMAP);
        if (requestCancelled(request)) {
          bitmap.close();
          cancelled = true;
          break outer;
        }
        if (session.prefillGeneration !== generation) {
          bitmap.close();
          stale = true;
          break outer;
        }
        if (rewindRing.add({
          sourceId: session.sourceId,
          time: value.timestamp,
          duration,
          bitmap,
        }, target)) {
          frames += 1;
        } else {
          bitmap.close();
        }
        if (frameEnd >= gap.end - 1e-6) break;
      }
    } finally {
      await iterator.return?.(undefined).catch(() => undefined);
    }
  }

  return {
    cancelled,
    stale,
    frames,
    skipped: false,
    capacityMiss: false,
    blockSeconds: plan.blockSeconds,
    cachedSeconds: cancelled || stale ? 0 : cachedSecondsBefore(session.sourceId, from, target),
  };
}

/**
 * 后台预填：用独立 CanvasSink 在窗口内解码并写入同一播放头缓存。
 * 方向预填只补连续缓存缺口；交互请求在途时逐帧让出。不占用交互
 * sink/iterator 与 source 串行锁；逐帧检查取消/代次。
 */
async function prefetchWindow(request: PrefetchWindowRequest): Promise<void> {
  if (request.source.kind !== "video" || request.windows.length === 0) {
    post({ type: "prefetched", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      mediaId: request.mediaId,
      frames: 0,
      skipped: true,
      ringFrames: rewindRing.size,
      ringBytes: rewindRing.byteLength,
    } });
    return;
  }

  let session: SourceSession | null = null;
  let frames = 0;
  let skipped = true;
  let capacityMiss = false;
  let blockSeconds = 0;
  let cachedSeconds = 0;
  let stale = false;
  const state: PrefillYieldState = { yielded: false };
  try {
    session = await openSource(request);
    session.lastUsed = Date.now();
    session.busy += 1;
    if (requestCancelled(request)) return;

    // 与交互 sink 相同的输出几何，确保缓存帧可直接用于预览；
    // 预填与交互解码使用不同帧，临时 sink 只需一个画布。
    const generation = session.prefillGeneration;
    const sink = createSink(session.track, session.width, session.height, session.sinkTarget, 1);
    for (const window of request.windows) {
      if (requestCancelled(request)) return;
      if (session.prefillGeneration !== generation) {
        stale = true;
        break;
      }
      const outcome = (window.after ?? 0) > 0
        ? await prefetchForwardWindow(session, request, window, sink, generation, state)
        : await prefetchBackwardWindow(session, request, window, sink, generation, state);
      frames += outcome.frames;
      if (!outcome.skipped) skipped = false;
      capacityMiss = capacityMiss || outcome.capacityMiss;
      blockSeconds = Math.max(blockSeconds, outcome.blockSeconds);
      cachedSeconds = Math.max(cachedSeconds, outcome.cachedSeconds);
      if (outcome.cancelled) return;
      if (outcome.stale) {
        stale = true;
        break;
      }
    }

    if (requestCancelled(request)) return;
    post({ type: "prefetched", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      mediaId: request.mediaId,
      frames,
      skipped,
      capacityMiss,
      yielded: state.yielded,
      blockSeconds,
      cachedSeconds,
      ringFrames: rewindRing.size,
      ringBytes: rewindRing.byteLength,
      ...(stale ? { stale: true } : {}),
    } });
  } catch (error) {
    if (!requestCancelled(request)) {
      post({ type: "error", error: {
        requestId: request.requestId,
        sessionId: request.sessionId,
        message: error instanceof Error ? error.message : String(error),
      } });
    }
  } finally {
    cancelledRequests.delete(request.requestId);
    if (session) session.busy = Math.max(0, session.busy - 1);
  }
}

/** 完成取消标记的消费：每个请求最多命中一次，避免集合无限增长。 */
function consumeCancelled(requestId: number): boolean {
  return cancelledRequests.delete(requestId);
}

/**
 * sink 已经按目标尺寸输出时不再二次缩放；仅当 CanvasSink 推导尺寸与请求
 * 存在取整差异时才补一次 resize，保持旧路径的精确输出尺寸。
 */
function bitmapOptions(
  request: FrameRequest,
  frame: WrappedCanvas,
): ImageBitmapOptions {
  const width = request.desiredWidth;
  const height = request.desiredHeight;
  const widthMatches = !width || Math.round(frame.canvas.width) === Math.round(width);
  const heightMatches = !height || Math.round(frame.canvas.height) === Math.round(height);
  if (widthMatches && heightMatches) return PREMULTIPLIED_BITMAP;
  const options: ImageBitmapOptions = { ...PREMULTIPLIED_BITMAP, resizeQuality: "medium" };
  if (width) options.resizeWidth = width;
  if (height) options.resizeHeight = height;
  return options;
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "decode") {
    const interactive = message.request.source.kind === "video"
      && (message.request.cache === "scrub" || message.request.cache === "exact");
    if (interactive) interactivePending += 1;
    void decode(message.request).catch((error: unknown) => {
      post({ type: "error", error: {
        requestId: message.request.requestId,
        sessionId: message.request.sessionId,
        message: error instanceof Error ? error.message : String(error),
      } });
    }).finally(() => {
      if (!interactive) return;
      interactivePending = Math.max(0, interactivePending - 1);
      if (interactivePending === 0) wakeInteractiveWaiters();
    });
    return;
  }
  if (message.type === "describe") {
    void describe(message.request);
    return;
  }
  if (message.type === "sample-anchors") {
    void sampleAnchors(message.request);
    return;
  }
  if (message.type === "prefetch-window") {
    void prefetchWindow(message.request);
    return;
  }
  if (message.type === "cancel-session") {
    // 该 session 及更新的请求仍然有效，只丢弃更旧的请求。
    currentGeneration = Math.max(currentGeneration, message.sessionId);
    for (const session of sources.values()) {
      session.prefillGeneration += 1;
      void session.iterator?.return(undefined).catch(() => undefined);
      session.iterator = null;
      session.current = null;
      session.next = null;
      session.lastTime = Number.NEGATIVE_INFINITY;
    }
    return;
  }
  if (message.type === "cancel-requests") {
    // 已排队的请求在进入串行段前自行退出；正在解码的请求最多完成当前帧。
    for (const requestId of message.requestIds) cancelledRequests.add(requestId);
    // 预填可能正在等待交互空闲；立即唤醒以便检查取消标记。
    wakeInteractiveWaiters();
    return;
  }
  if (message.type === "dispose") {
    disposed = true;
    wakeInteractiveWaiters();
    for (const key of [...sources.keys()]) closeSource(key);
    rewindRing.clear();
    imageCanvases.clear();
    cancelledRequests.clear();
  }
};

post({ type: "ready" });
