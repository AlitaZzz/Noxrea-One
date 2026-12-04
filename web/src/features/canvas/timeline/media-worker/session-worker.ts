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
  Input,
  type InputVideoTrack,
  UrlSource,
  type WrappedCanvas,
} from "mediabunny";

import type {
  DescribeRequest,
  FrameRequest,
  MediaSessionSource,
  MediaWorkerRequest,
  MediaWorkerResponse,
} from "../media-session/types";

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
}

interface SourceSession {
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
const MAX_SOURCES = 4;
const MAX_IMAGES = 8;
/** 胶片条按 Range 读取，单源缓存必须远小于整文件；播放仍走 Blob。 */
const URL_SOURCE_CACHE_BYTES = 16 * 1024 * 1024;
const URL_SOURCE_PARALLELISM = 2;
const sources = new Map<string, SourceSession>();
const openPromises = new Map<string, Promise<SourceSession>>();
const imageCanvases = new Map<string, OffscreenCanvas>();
const cancelledRequests = new Set<number>();
let currentGeneration = 0;
let disposed = false;

function post(message: MediaWorkerResponse, transfer?: Transferable[]): void {
  scope.postMessage(message, transfer ?? []);
}

function sourceKeyOf(request: SourceRequest): string {
  return `${request.mediaId}|${request.source.version}`;
}

function sinkTargetOf(request: SourceRequest): SinkTarget {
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
): CanvasSink {
  if (target.width && target.height) {
    return new CanvasSink(track, {
      width: target.width,
      height: target.height,
      // 与旧路径 createImageBitmap 的 resizeWidth+resizeHeight 一致：块几何由 CSS 决定，
      // 密度下限下允许非等比压缩，不用 letterbox 改变画面内容。
      fit: "fill",
      poolSize: 3,
    });
  }
  if (target.width) {
    return new CanvasSink(track, { width: target.width, fit: "contain", poolSize: 3 });
  }
  if (target.height) {
    return new CanvasSink(track, { height: target.height, fit: "contain", poolSize: 3 });
  }
  return new CanvasSink(track, {
    width: displayWidth,
    height: displayHeight,
    fit: "contain",
    poolSize: 3,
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
  const target = sinkTargetOf(request);
  if (sameSinkTarget(session.sinkTarget, target)) return;
  await settlePrefetch(session);
  await session.iterator?.return(undefined).catch(() => undefined);
  session.iterator = null;
  session.current = null;
  session.next = null;
  session.lastTime = Number.NEGATIVE_INFINITY;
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
    const sinkTarget = sinkTargetOf(request);
    const sink = createSink(track, width, height, sinkTarget);
    const session: SourceSession = {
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
  void session.iterator?.return(undefined).catch(() => undefined);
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

async function resolveFrame(session: SourceSession, time: number): Promise<WrappedCanvas | null> {
  if (session.next && session.next.timestamp <= time + 1e-6) {
    session.current = session.next;
    session.next = null;
    if (session.current) session.lastTime = session.current.timestamp;
  }

  if (session.current && isFrameValid(session.current, time)) {
    return session.current;
  }

  if (
    session.iterator
    && session.current
    && time >= session.lastTime - 1e-6
    && time < session.lastTime + SEQUENTIAL_WINDOW_SECONDS
  ) {
    const frame = await iterateToTime(session, time);
    if (frame) return frame;
  }

  return seekToTime(session, time);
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
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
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

  const options: ImageBitmapOptions = { imageOrientation: "from-image" };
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
      const frame = await resolveFrame(session, request.sourceTime);
      if (!frame) throw new Error(`unable to decode frame at ${request.sourceTime}`);
      if (consumeCancelled(request.requestId)) return;
      // 必须在触发下一次 iterator 预取前完成画布复制；CanvasSink 的画布池会复用。
      const bitmap = await createImageBitmap(frame.canvas, bitmapOptions(request, frame));
      if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
        bitmap.close();
        return;
      }
      startPrefetch(session);
      post({ type: "frame", result: {
        requestId: request.requestId,
        sessionId: request.sessionId,
        mediaId: request.mediaId,
        sourceTime: request.sourceTime,
        quality: request.quality,
        bitmap,
      } }, [bitmap]);
    });
  } finally {
    session.busy = Math.max(0, session.busy - 1);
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
): ImageBitmapOptions | undefined {
  const width = request.desiredWidth;
  const height = request.desiredHeight;
  const widthMatches = !width || Math.round(frame.canvas.width) === Math.round(width);
  const heightMatches = !height || Math.round(frame.canvas.height) === Math.round(height);
  if (widthMatches && heightMatches) return undefined;
  const options: ImageBitmapOptions = { resizeQuality: "medium" };
  if (width) options.resizeWidth = width;
  if (height) options.resizeHeight = height;
  return options;
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "decode") {
    void decode(message.request).catch((error: unknown) => {
      post({ type: "error", error: {
        requestId: message.request.requestId,
        sessionId: message.request.sessionId,
        message: error instanceof Error ? error.message : String(error),
      } });
    });
    return;
  }
  if (message.type === "describe") {
    void describe(message.request);
    return;
  }
  if (message.type === "cancel-session") {
    // 该 session 及更新的请求仍然有效，只丢弃更旧的请求。
    currentGeneration = Math.max(currentGeneration, message.sessionId);
    for (const session of sources.values()) {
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
    return;
  }
  if (message.type === "dispose") {
    disposed = true;
    for (const key of [...sources.keys()]) closeSource(key);
    imageCanvases.clear();
    cancelledRequests.clear();
  }
};

post({ type: "ready" });
