/**
 * 新解码 Worker：per-source 持久 sink/iterator，current+next 与有界顺序窗口。
 *
 * - 播放/拖动：本地源消费 SourceStore 物化的 Blob；远端源消费主线程解析的
 *   绝对 URL，用 UrlSource 按 HTTP Range 流式读取（32 MiB / 4），不整包下载；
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
  CanvasSink,
  EncodedPacketSink,
  Input,
  type InputVideoTrack,
  type VideoSample,
  VideoSampleSink,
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
  SparseFrame,
  SparseFramesRequest,
} from "../media-session/types";
import { planAnchorTimesInRange } from "../preview/anchor-plan";
import {
  coarseFrameAllowed,
  INTERACTIVE_FRAME_EPSILON,
  planInteractiveSampleStart,
} from "./interactive-plan";
import { planPrefillBlock, planPrefillCatchUp } from "./prefill-plan";
import { RewindFrameRing, type RewindHit, type TimeInterval } from "./rewind-ring";
import { createMediaInput, mediaWorkerErrorCode, mediaWorkerErrorFields } from "./source-input";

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
  /** 原源省略；代理变体参与会话键，禁止与原源共用 Input/缓存/回退环。 */
  readonly variant?: string;
  readonly desiredWidth?: number;
  readonly desiredHeight?: number;
  readonly previewMaxWidth?: number;
  readonly previewMaxHeight?: number;
}

/** 按需绘制的输出几何；与 createSink 的 fit / 尺寸推导保持一致。 */
interface DrawGeometry {
  readonly width?: number;
  readonly height?: number;
  readonly fit: "fill" | "contain" | "cover";
}

/** 交互采样流绘制出的稳定帧；canvas 由会话画布池持有，下一轮绘制前有效。 */
interface RenderedFrame {
  readonly canvas: OffscreenCanvas;
  readonly timestamp: number;
  readonly duration: number;
}

/** 固定尺寸画布池；粗帧与 exact 各用一套，互不改变对方的画布尺寸。 */
interface CanvasPool {
  pool: OffscreenCanvas[];
  index: number;
  width: number;
  height: number;
}

/**
 * 交互暂停态采样流：与派生 CanvasSink 完全分离，避免播放/胶片条/导出
 * 与交互 iterator 互相干扰。raw sample 只在绘制或作为 pendingSample 时持有。
 */
interface InteractiveChannel {
  readonly sink: VideoSampleSink;
  target: SinkTarget;
  geometry: DrawGeometry;
  iterator: AsyncGenerator<VideoSample, void, unknown> | null;
  current: RenderedFrame | null;
  next: RenderedFrame | null;
  /** seek 停止在目标后一帧（帧空隙/超出末帧）时保留，供下一次顺序读取。 */
  pendingSample: VideoSample | null;
  /** current 帧的起始时间；用于判断顺序窗口。 */
  lastTime: number;
  prefetching: boolean;
  prefetchPromise: Promise<void> | null;
  /** 正在 seek 的 iterator：cancel-requests 必须能在 next() 挂起时 return()。 */
  seekingIterator: AsyncGenerator<VideoSample, void, unknown> | null;
  seekingRequestId: number | null;
  /** 画布池代次；取消/重对齐后旧 prefetch 不得写回新状态。 */
  epoch: number;
  /** exact 帧画布池（预览输出几何）。 */
  canvasPool: CanvasPool;
  /** 粗帧画布池（长边受限几何）。 */
  coarsePool: CanvasPool;
}

interface SourceSession {
  /** 源身份（mediaId + 版本），用于在 Worker 共享回退环中隔离帧。 */
  readonly sourceId: string;
  readonly input: Input;
  readonly track: InputVideoTrack;
  /** 派生路径（播放/胶片条/导出）的 CanvasSink；与交互采样流分离。 */
  sink: CanvasSink;
  sinkTarget: SinkTarget;
  iterator: AsyncGenerator<WrappedCanvas, void, unknown> | null;
  current: WrappedCanvas | null;
  next: WrappedCanvas | null;
  /** current 帧的起始时间；用于判断顺序窗口。 */
  lastTime: number;
  prefetching: boolean;
  prefetchPromise: Promise<void> | null;
  /** 交互 scrub / exact 的采样流与按需绘制状态。 */
  readonly interactive: InteractiveChannel;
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
/** 正向远跳粗帧：源时间步长与墙钟最小间隔（timeline-far-jump-feedback §2.4）。 */
const FRAME_EPSILON = INTERACTIVE_FRAME_EPSILON;
/** 交互画布池：与 CanvasSink poolSize 3 对齐，覆盖 current + next + 在绘帧。 */
const INTERACTIVE_CANVAS_POOL = 3;
/**
 * 粗帧只服务远跳过程中的近似反馈，按长边限制输出尺寸：
 * 全尺寸绘制/位图传输会在远跳时与最终采样流抢占解码时间，拖慢 exact 上屏。
 */
const COARSE_MAX_LONG_EDGE = 480;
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
const sources = new Map<string, SourceSession>();
const openPromises = new Map<string, Promise<SourceSession>>();
const sourceFailures = new Map<string, unknown>();
const MAX_SOURCE_FAILURES = 32;
const imageCanvases = new Map<string, OffscreenCanvas>();
const cancelledRequests = new Set<number>();
/** 在途交互 seek 的 requestId → iterator；cancel-requests 直接 return 挂起者。 */
const activeInteractiveSeeks = new Map<number, AsyncGenerator<VideoSample, void, unknown>>();
/**
 * 在途稀疏批量采样的 requestId → iterator。与交互 seek 一样，
 * cancel-requests 必须能在 `next()` 挂起时 return()，否则会继续占用源锁。
 */
const activeSparseSeeks = new Map<number, {
  readonly sessionId: number;
  readonly iterator: AsyncGenerator<WrappedCanvas | null, void, unknown>;
}>();
/** 交互视频解码在途数：后台预填在每帧之间让出，交互完成即唤醒。 */
let interactivePending = 0;
const interactiveIdleWaiters: (() => void)[] = [];
let currentGeneration = 0;
let disposed = false;

function post(message: MediaWorkerResponse, transfer?: Transferable[]): void {
  scope.postMessage(message, transfer ?? []);
}

function sourceKeyOf(request: SourceRequest): string {
  // 变体是会话身份的一部分：同一 mediaId 的原源与代理不得复用 Input、
  // UrlSource/BlobSource 缓存、顺序窗口或回退环（preview-proxy 规则 4.1）。
  return `${request.mediaId}|${request.source.version}|${request.variant ?? "original"}`;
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

/** 与 createSink 完全一致的输出几何；空 target 时退回显示尺寸 contain。 */
function drawGeometryOf(
  session: Pick<SourceSession, "width" | "height">,
  target: SinkTarget,
): DrawGeometry {
  if (target.width && target.height) {
    return { width: target.width, height: target.height, fit: "fill" };
  }
  if (target.width) return { width: target.width, fit: "contain" };
  if (target.height) return { height: target.height, fit: "contain" };
  return { width: session.width, height: session.height, fit: "contain" };
}

function createInteractiveChannel(
  track: InputVideoTrack,
  target: SinkTarget,
  width: number,
  height: number,
): InteractiveChannel {
  return {
    sink: new VideoSampleSink(track),
    target,
    geometry: drawGeometryOf({ width, height }, target),
    iterator: null,
    current: null,
    next: null,
    pendingSample: null,
    lastTime: Number.NEGATIVE_INFINITY,
    prefetching: false,
    prefetchPromise: null,
    seekingIterator: null,
    seekingRequestId: null,
    epoch: 0,
    canvasPool: emptyCanvasPool(),
    coarsePool: emptyCanvasPool(),
  };
}

function emptyCanvasPool(): CanvasPool {
  return { pool: [], index: 0, width: 0, height: 0 };
}

/** 终止交互采样流并清空所有帧引用；epoch 使在途 prefetch 无法写回。 */
function resetInteractive(channel: InteractiveChannel): void {
  channel.epoch += 1;
  void channel.iterator?.return(undefined).catch(() => undefined);
  channel.iterator = null;
  void channel.seekingIterator?.return(undefined).catch(() => undefined);
  channel.seekingIterator = null;
  channel.seekingRequestId = null;
  channel.current = null;
  channel.next = null;
  channel.pendingSample?.close();
  channel.pendingSample = null;
  channel.lastTime = Number.NEGATIVE_INFINITY;
  channel.canvasPool = emptyCanvasPool();
  channel.coarsePool = emptyCanvasPool();
}

async function settleInteractivePrefetch(channel: InteractiveChannel): Promise<void> {
  if (!channel.prefetchPromise) return;
  await channel.prefetchPromise;
}

/** 在源串行段内把交互 sink 对齐到请求的输出几何。 */
async function alignInteractive(session: SourceSession, request: FrameRequest): Promise<void> {
  const target = sinkTargetOf(request, session.width, session.height);
  if (sameSinkTarget(session.interactive.target, target)) return;
  session.prefillGeneration += 1;
  await settleInteractivePrefetch(session.interactive);
  resetInteractive(session.interactive);
  session.interactive.target = target;
  session.interactive.geometry = drawGeometryOf(session, target);
  // 输出尺寸变化后旧帧不能复用，释放该源在共享环中的帧与预算。
  rewindRing.clear(session.sourceId);
}

function canvasFor(poolState: CanvasPool, width: number, height: number): OffscreenCanvas {
  if (poolState.width !== width || poolState.height !== height) {
    poolState.pool = [];
    poolState.index = 0;
    poolState.width = width;
    poolState.height = height;
  }
  while (poolState.pool.length < INTERACTIVE_CANVAS_POOL) {
    poolState.pool.push(new OffscreenCanvas(width, height));
  }
  const canvas = poolState.pool[poolState.index]!;
  poolState.index = (poolState.index + 1) % poolState.pool.length;
  return canvas;
}

function sampleDuration(sample: VideoSample): number {
  return Number.isFinite(sample.duration) && sample.duration > 0
    ? sample.duration
    : 1 / FPS_FALLBACK;
}

/**
 * 按需绘制：transform 内部复用 CanvasSink 同一套 mipmapping / 旋转 / 翻转 /
 * 裁剪路径；这里只额外复制到会话画布池，得到稳定 canvas 供 current/next 使用。
 * 不调用 mediabunny 私有 _drawWithFitAndMipmapping。
 */
async function drawSample(
  sample: VideoSample,
  geometry: DrawGeometry,
  pool: CanvasPool,
): Promise<RenderedFrame> {
  const transformed = await sample.transform({
    ...(geometry.width ? { width: geometry.width } : {}),
    ...(geometry.height ? { height: geometry.height } : {}),
    fit: geometry.fit,
    // CanvasSink 默认 alpha:false，透明视频合成到黑底；保持一致。
    alpha: "discard",
  });
  try {
    const source = transformed.toCanvasImageSource();
    const width = "displayWidth" in source ? source.displayWidth : source.width;
    const height = "displayHeight" in source ? source.displayHeight : source.height;
    const canvas = canvasFor(pool, width, height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("unable to create interactive canvas context");
    context.imageSmoothingQuality = "high";
    context.fillStyle = "black";
    context.fillRect(0, 0, width, height);
    context.drawImage(source, 0, 0, width, height);
    return {
      canvas,
      timestamp: sample.timestamp,
      duration: sampleDuration(sample),
    };
  } finally {
    transformed.close();
  }
}

async function renderSample(
  channel: InteractiveChannel,
  sample: VideoSample,
): Promise<RenderedFrame> {
  return drawSample(sample, channel.geometry, channel.canvasPool);
}

async function renderSampleBitmap(
  channel: InteractiveChannel,
  sample: VideoSample,
): Promise<{ readonly frame: RenderedFrame; readonly bitmap: ImageBitmap }> {
  const frame = await renderSample(channel, sample);
  const bitmap = await createImageBitmap(frame.canvas, PREMULTIPLIED_BITMAP);
  return { frame, bitmap };
}

/** 粗帧几何：与 exact 同宽高比，长边不超过 COARSE_MAX_LONG_EDGE。 */
function coarseGeometryOf(geometry: DrawGeometry): DrawGeometry {
  const longest = Math.max(geometry.width ?? 0, geometry.height ?? 0);
  if (longest <= COARSE_MAX_LONG_EDGE) return geometry;
  const scale = COARSE_MAX_LONG_EDGE / longest;
  return {
    ...(geometry.width ? { width: Math.max(1, Math.round(geometry.width * scale)) } : {}),
    ...(geometry.height ? { height: Math.max(1, Math.round(geometry.height * scale)) } : {}),
    fit: geometry.fit,
  };
}

async function renderCoarseBitmap(
  channel: InteractiveChannel,
  sample: VideoSample,
): Promise<ImageBitmap> {
  const frame = await drawSample(
    sample,
    coarseGeometryOf(channel.geometry),
    channel.coarsePool,
  );
  return createImageBitmap(frame.canvas, PREMULTIPLIED_BITMAP);
}

/** 在 iterator 空闲时重建 sink；尺寸未变化直接复用。 */
async function alignSink(session: SourceSession, request: SourceRequest): Promise<void> {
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
  // 鉴权失败 / Range 契约失败属于该源代次的确定性失败：重试只会重复整包 200
  // 或 401 风暴；主线程重新描述后 version 变化，会以新 key 重新打开（规则 1.4–1.5）。
  const failure = sourceFailures.get(key);
  if (failure) throw failure;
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
  const input = createMediaInput(request.source);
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
      interactive: createInteractiveChannel(track, sinkTarget, width, height),
      chain: Promise.resolve(),
      width,
      height,
      generation: request.sessionId,
      prefillGeneration: 0,
      lastUsed: Date.now(),
      busy: 0,
    };
    sourceFailures.delete(key);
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
    if (mediaWorkerErrorCode(error)) {
      sourceFailures.set(key, error);
      if (sourceFailures.size > MAX_SOURCE_FAILURES) {
        const oldest = sourceFailures.keys().next().value;
        if (oldest !== undefined) sourceFailures.delete(oldest);
      }
    }
    throw error;
  }
}

function closeSource(key: string): void {
  const session = sources.get(key);
  if (!session) return;
  session.prefillGeneration += 1;
  void session.iterator?.return(undefined).catch(() => undefined);
  resetInteractive(session.interactive);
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

function frameDuration(frame: { readonly duration: number }): number {
  return frame.duration > 0 ? frame.duration : 1 / FPS_FALLBACK;
}

function isFrameValid(
  frame: { readonly timestamp: number; readonly duration: number },
  time: number,
): boolean {
  return time >= frame.timestamp - 1e-6 && time < frame.timestamp + frameDuration(frame) - 1e-6;
}

async function settlePrefetch(session: SourceSession): Promise<void> {
  if (!session.prefetchPromise) return;
  await session.prefetchPromise;
}

/** 关闭顺序 iterator 并清空 current/next；re-seek 与稀疏批量采样共用。 */
async function resetSequential(session: SourceSession): Promise<void> {
  await settlePrefetch(session);
  await session.iterator?.return(undefined).catch(() => undefined);
  session.iterator = null;
  session.next = null;
  session.current = null;
  session.lastTime = Number.NEGATIVE_INFINITY;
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

/**
 * 交互采样流预取下一帧并绘制成稳定 canvas；epoch 在取消/重对齐后阻止
 * 旧 prefetch 写回新状态。与派生路径的 CanvasSink prefetch 完全独立。
 */
function startInteractivePrefetch(session: SourceSession): void {
  const channel = session.interactive;
  if (
    channel.prefetching
    || channel.next
    || (!channel.iterator && !channel.pendingSample)
  ) {
    return;
  }
  const epoch = channel.epoch;
  channel.prefetching = true;
  channel.prefetchPromise = (async () => {
    try {
      let sample: VideoSample | null = null;
      if (channel.pendingSample) {
        sample = channel.pendingSample;
        channel.pendingSample = null;
      } else {
        const iterator = channel.iterator;
        if (!iterator) return;
        const { value, done } = await iterator.next();
        if (channel.epoch !== epoch) {
          value?.close();
          return;
        }
        if (done || !value) {
          channel.iterator = null;
          return;
        }
        sample = value;
      }
      if (channel.epoch !== epoch) {
        sample.close();
        return;
      }
      try {
        const frame = await renderSample(channel, sample);
        if (channel.epoch === epoch) channel.next = frame;
      } finally {
        sample.close();
      }
    } catch {
      if (channel.epoch === epoch) channel.iterator = null;
    } finally {
      channel.prefetching = false;
      channel.prefetchPromise = null;
    }
  })();
}

async function seekToTime(session: SourceSession, time: number): Promise<WrappedCanvas | null> {
  await resetSequential(session);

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
  const target = sinkTargetOf(request, session.width, session.height);
  const width = target.width ?? session.width;
  const height = target.height ?? session.height;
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

type ResolvedInteractiveFrame =
  | {
    readonly kind: "canvas";
    readonly frame: RenderedFrame;
    readonly path: FramePath;
    /** seek 渐进过程中已跳过并需要上报的粗帧失败数。 */
    readonly coarseFailures?: number;
  }
  | {
    readonly kind: "ring";
    readonly hit: RewindHit;
    readonly path: "ring";
  };

interface SeekResult {
  readonly frame: RenderedFrame;
  readonly coarseFailures: number;
}

async function keyPacketTime(
  session: SourceSession,
  time: number,
): Promise<number | null> {
  try {
    const packet = await new EncodedPacketSink(session.track).getKeyPacket(time);
    return packet ? Math.max(0, packet.timestamp) : null;
  } catch {
    return null;
  }
}

function canPostCoarse(
  sample: VideoSample,
  target: number,
  from: number | undefined,
  lastSourceTime: number,
  lastWallTime: number,
): boolean {
  return coarseFrameAllowed(
    { timestamp: sample.timestamp, duration: sampleDuration(sample) },
    target,
    from,
    lastSourceTime,
    lastWallTime,
    performance.now(),
  );
}

type CoarsePost = "posted" | "cancelled" | "failed";

/** 粗帧失败只跳过本次近似，不影响同一采样的最终精确帧。 */
async function postCoarseSample(
  session: SourceSession,
  request: FrameRequest,
  sample: VideoSample,
): Promise<CoarsePost> {
  if (requestCancelled(request)) return "cancelled";
  try {
    const bitmap = await renderCoarseBitmap(session.interactive, sample);
    if (requestCancelled(request)) {
      bitmap.close();
      return "cancelled";
    }
    post({ type: "coarse", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      mediaId: request.mediaId,
      sourceTime: sample.timestamp,
      duration: sampleDuration(sample),
      quality: "coarse",
      bitmap,
    } }, [bitmap]);
    return "posted";
  } catch {
    return "failed";
  }
}

/**
 * 交互远跳：一条 VideoSampleSink.samples 采样流从关键帧/渐进起点解码到目标。
 * 只绘制粗帧节拍上的样本与最终目标样本，其余样本立即关闭；最终 iterator
 * 继续作为会话的前向 iterator，不重新 seek。
 */
async function seekInteractive(
  session: SourceSession,
  request: FrameRequest,
): Promise<SeekResult | null> {
  const channel = session.interactive;
  const time = Math.max(0, request.sourceTime);
  await settleInteractivePrefetch(channel);
  resetInteractive(channel);

  const from = request.coarseFrom;
  const allowCoarse = from === undefined || time > from + FRAME_EPSILON;
  const keyTime = allowCoarse ? await keyPacketTime(session, time) : null;
  if (requestCancelled(request)) return null;
  const start = planInteractiveSampleStart(time, from, keyTime, allowCoarse);
  const iterator = channel.sink.samples(start);
  channel.seekingIterator = iterator;
  channel.seekingRequestId = request.requestId;
  activeInteractiveSeeks.set(request.requestId, iterator);

  let finalSample: VideoSample | null = null;
  let pendingSample: VideoSample | null = null;
  let lastBefore: VideoSample | null = null;
  let adopted = false;
  let coarseFailures = 0;
  let lastCoarseSource = Number.NEGATIVE_INFINITY;
  let lastCoarseWall = Number.NEGATIVE_INFINITY;
  try {
    while (!requestCancelled(request)) {
      const { value, done } = await iterator.next();
      if (requestCancelled(request)) {
        value?.close();
        return null;
      }
      if (done || !value) break;
      const duration = sampleDuration(value);
      const end = value.timestamp + duration;
      if (value.timestamp <= time + FRAME_EPSILON && time < end - FRAME_EPSILON) {
        lastBefore?.close();
        lastBefore = null;
        finalSample = value;
        break;
      }
      if (value.timestamp > time + FRAME_EPSILON) {
        if (lastBefore) {
          finalSample = lastBefore;
          lastBefore = null;
          // 目标落在帧间空隙/超过末帧：保留下一帧供后续顺序读取，不丢帧。
          pendingSample = value;
        } else {
          // 目标早于源首帧：沿用现有 seek 返回首个样本的行为。
          finalSample = value;
        }
        break;
      }
      // 样本整体早于目标：最多保留一帧，下一帧到达时决定是否作为粗帧上报。
      if (lastBefore) {
        if (
          allowCoarse
          && canPostCoarse(lastBefore, time, from, lastCoarseSource, lastCoarseWall)
        ) {
          const posted = await postCoarseSample(session, request, lastBefore);
          if (posted === "posted") {
            lastCoarseSource = lastBefore.timestamp;
            lastCoarseWall = performance.now();
          } else if (posted === "failed") {
            coarseFailures += 1;
          }
        }
        lastBefore.close();
      }
      lastBefore = value;
    }

    if (!finalSample && lastBefore) {
      finalSample = lastBefore;
      lastBefore = null;
    }
    if (!finalSample || requestCancelled(request)) return null;

    const frame = await renderSample(channel, finalSample);
    finalSample.close();
    finalSample = null;
    if (requestCancelled(request)) {
      pendingSample?.close();
      pendingSample = null;
      return null;
    }

    channel.iterator = iterator;
    channel.pendingSample = pendingSample;
    pendingSample = null;
    channel.current = frame;
    channel.lastTime = frame.timestamp;
    adopted = true;
    return { frame, coarseFailures };
  } finally {
    finalSample?.close();
    lastBefore?.close();
    pendingSample?.close();
    activeInteractiveSeeks.delete(request.requestId);
    if (channel.seekingIterator === iterator) {
      channel.seekingIterator = null;
      channel.seekingRequestId = null;
    }
    if (!adopted) await iterator.return(undefined).catch(() => undefined);
  }
}

/** 顺序窗口内逐样本绘制；near/sequential 路径沿用母 Spec 的帧选择语义。 */
async function iterateInteractive(
  session: SourceSession,
  request: FrameRequest,
): Promise<RenderedFrame | null> {
  const channel = session.interactive;
  const target = request.sourceTime;
  while (true) {
    if (requestCancelled(request)) return null;
    if (channel.prefetching) await settleInteractivePrefetch(channel);

    if (channel.next && channel.next.timestamp <= target + FRAME_EPSILON) {
      channel.current = channel.next;
      channel.next = null;
      channel.lastTime = channel.current.timestamp;
    }
    if (channel.current && isFrameValid(channel.current, target)) return channel.current;
    if (channel.next) {
      const frame = channel.next;
      channel.next = null;
      channel.current = frame;
      channel.lastTime = frame.timestamp;
      return frame;
    }

    let sample: VideoSample | null = null;
    if (channel.pendingSample) {
      sample = channel.pendingSample;
      channel.pendingSample = null;
    } else {
      const iterator = channel.iterator;
      if (!iterator) return null;
      const { value, done } = await iterator.next();
      if (requestCancelled(request)) {
        value?.close();
        return null;
      }
      if (done || !value) {
        channel.iterator = null;
        return null;
      }
      sample = value;
    }

    const frame = await renderSample(channel, sample);
    sample.close();
    if (requestCancelled(request)) return null;
    channel.current = frame;
    channel.lastTime = frame.timestamp;
    if (isFrameValid(frame, target)) return frame;
    if (frame.timestamp > target + FRAME_EPSILON) return frame;
  }
}

/**
 * 后退 exact 未命中：从目标前 0.5s 解码到目标，并把目标之前的完整预览帧
 * 写入播放头缓存。目标帧本身由响应路径 rememberFrame 写入，避免重复克隆。
 */
async function fillBackwardInteractive(
  session: SourceSession,
  request: FrameRequest,
): Promise<RenderedFrame | null> {
  const channel = session.interactive;
  const time = request.sourceTime;
  await settleInteractivePrefetch(channel);
  resetInteractive(channel);

  const start = Math.max(0, time - CACHE_FILL_WINDOW_SECONDS);
  const iterator = channel.sink.samples(start);
  channel.seekingIterator = iterator;
  channel.seekingRequestId = request.requestId;
  activeInteractiveSeeks.set(request.requestId, iterator);
  const cached: { time: number; duration: number; bitmap: ImageBitmap }[] = [];
  let targetSample: VideoSample | null = null;
  let adopted = false;
  try {
    while (!requestCancelled(request)) {
      const { value, done } = await iterator.next();
      if (requestCancelled(request)) {
        value?.close();
        return null;
      }
      if (done || !value) break;
      if (isFrameValid(value, time) || value.timestamp > time + FRAME_EPSILON) {
        targetSample = value;
        break;
      }
      // 关键帧可能早于回填窗口；窗口外的帧只解码，不绘制、不写入缓存。
      if (value.timestamp + sampleDuration(value) <= start - FRAME_EPSILON) {
        value.close();
        continue;
      }
      const { frame, bitmap } = await renderSampleBitmap(channel, value);
      value.close();
      if (requestCancelled(request)) {
        bitmap.close();
        return null;
      }
      cached.push({ time: frame.timestamp, duration: frame.duration, bitmap });
    }
    if (!targetSample || requestCancelled(request)) return null;

    const frame = await renderSample(channel, targetSample);
    targetSample.close();
    targetSample = null;
    if (requestCancelled(request)) return null;

    for (const item of cached) {
      if (!rewindRing.add({
        sourceId: session.sourceId,
        time: item.time,
        duration: item.duration,
        bitmap: item.bitmap,
      }, time)) {
        item.bitmap.close();
      }
    }
    cached.length = 0;
    channel.iterator = iterator;
    channel.current = frame;
    channel.lastTime = frame.timestamp;
    adopted = true;
    return frame;
  } finally {
    targetSample?.close();
    for (const item of cached) item.bitmap.close();
    activeInteractiveSeeks.delete(request.requestId);
    if (channel.seekingIterator === iterator) {
      channel.seekingIterator = null;
      channel.seekingRequestId = null;
    }
    if (!adopted) await iterator.return(undefined).catch(() => undefined);
  }
}

async function resolveInteractiveFrame(
  session: SourceSession,
  request: FrameRequest,
): Promise<ResolvedInteractiveFrame | null> {
  const channel = session.interactive;
  const time = request.sourceTime;
  const cache = request.cache ?? "none";
  let path: FramePath = "current";
  if (channel.next && channel.next.timestamp <= time + FRAME_EPSILON) {
    channel.current = channel.next;
    channel.next = null;
    if (channel.current) channel.lastTime = channel.current.timestamp;
    path = "next";
  }
  if (channel.current && isFrameValid(channel.current, time)) {
    return { kind: "canvas", frame: channel.current, path };
  }

  if (
    channel.iterator
    && channel.current
    && time >= channel.lastTime - FRAME_EPSILON
    && time < channel.lastTime + SEQUENTIAL_WINDOW_SECONDS
  ) {
    const frame = await iterateInteractive(session, request);
    if (frame) return { kind: "canvas", frame, path: "iterate" };
    if (requestCancelled(request)) return null;
  }

  if (cache === "scrub" || cache === "exact") {
    const hit = rewindRing.find(session.sourceId, time);
    if (hit) return { kind: "ring", hit, path: "ring" };
  }

  if (
    cache === "exact"
    && channel.iterator
    && time < channel.lastTime - FRAME_EPSILON
  ) {
    const filled = await fillBackwardInteractive(session, request);
    if (filled) return { kind: "canvas", frame: filled, path: "fill" };
    if (requestCancelled(request)) return null;
  }

  const sought = await seekInteractive(session, request);
  return sought
    ? {
      kind: "canvas",
      frame: sought.frame,
      path: "seek",
      coarseFailures: sought.coarseFailures,
    }
    : null;
}

/**
 * 交互暂停态 seek/scrub/exact 的视频路径。与派生 CanvasSink 路径分离，
 * 但共用 source 串行锁、取消标记、playhead ring 与响应协议。
 */
async function decodeInteractiveVideo(request: FrameRequest): Promise<void> {
  const session = await openSource(request);
  session.lastUsed = Date.now();
  session.busy += 1;
  try {
    await withSourceLock(session, async () => {
      if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
        return;
      }
      await alignInteractive(session, request);
      const resolved = await resolveInteractiveFrame(session, request);
      if (!resolved) {
        if (requestCancelled(request)) return;
        throw new Error(`unable to decode frame at ${request.sourceTime}`);
      }
      const hit = resolved.kind === "ring" ? resolved.hit : null;
      try {
        if (consumeCancelled(request.requestId)) return;
        let bitmap: ImageBitmap;
        let sourceTime: number;
        let duration: number;
        let path: FramePath;
        if (resolved.kind === "ring") {
          bitmap = await createImageBitmap(resolved.hit.frame.bitmap, PREMULTIPLIED_BITMAP);
          sourceTime = resolved.hit.frame.time;
          duration = resolved.hit.frame.duration;
          path = "ring";
        } else {
          bitmap = await createImageBitmap(
            resolved.frame.canvas,
            bitmapOptions(request, resolved.frame),
          );
          sourceTime = resolved.frame.timestamp;
          duration = resolved.frame.duration;
          path = resolved.path;
        }
        if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
          bitmap.close();
          return;
        }
        if (resolved.kind === "canvas") {
          await rememberFrame(session, request, resolved.frame, bitmap);
          startInteractivePrefetch(session);
        }
        post({ type: "frame", result: {
          requestId: request.requestId,
          sessionId: request.sessionId,
          mediaId: request.mediaId,
          sourceTime,
          duration,
          quality: request.quality,
          bitmap,
          framePath: path,
          coarseFailures: resolved.kind === "canvas" ? resolved.coarseFailures : undefined,
        } }, [bitmap]);
      } finally {
        hit?.release();
      }
    });
  } finally {
    session.busy = Math.max(0, session.busy - 1);
  }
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
      ...mediaWorkerErrorFields(error),
    } });
  } finally {
    // 交互请求可能在已排队后被取消并重新进入；帧请求生命周期结束后清理标记。
    cancelledRequests.delete(request.requestId);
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
      duration: 0,
      quality: request.quality,
      bitmap,
    } }, [bitmap]);
    return;
  }

  if (request.cache === "scrub" || request.cache === "exact") {
    await decodeInteractiveVideo(request);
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
        let duration: number;
        if (resolved.kind === "ring") {
          bitmap = await createImageBitmap(resolved.hit.frame.bitmap, PREMULTIPLIED_BITMAP);
          sourceTime = resolved.hit.frame.time;
          duration = resolved.hit.frame.duration;
        } else {
          bitmap = await createImageBitmap(
            resolved.frame.canvas,
            bitmapOptions(request, resolved.frame),
          );
          sourceTime = resolved.frame.timestamp;
          duration = frameDuration(resolved.frame);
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
          duration,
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
 * 稀疏批量缩略帧：一次打开源、对齐 sink，用 `canvasesAtTimestamps` 只解码到
 * 目标包。不得走 `resolveFrame` 的顺序 iterator——胶片采样点之间隔着大量帧，
 * 顺序路径会把它们全部解码并绘制。
 */
async function decodeMany(request: SparseFramesRequest): Promise<void> {
  if (consumeCancelled(request.requestId) || request.sessionId < currentGeneration || disposed) {
    return;
  }
  if (request.sourceTimes.length === 0) {
    post({ type: "frames", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      mediaId: request.mediaId,
      frames: [],
    } });
    return;
  }

  let session: SourceSession | null = null;
  const frames: SparseFrame[] = [];
  let transferred = false;
  try {
    const opened = await openSource(request);
    session = opened;
    opened.lastUsed = Date.now();
    opened.busy += 1;
    await withSourceLock(opened, async () => {
      if (requestCancelled(request)) return;
      await alignSink(opened, request);
      await resetSequential(opened);
      if (requestCancelled(request)) return;

      let index = 0;
      // 迭代器抛错只跳过当前时间点，并从下一个时间点重建迭代器继续；
      // 单个时间点失败不得让整批失败（canvas-timeline-node 10.15.3.3.6）。
      while (index < request.sourceTimes.length) {
        if (requestCancelled(request)) return;
        const iterator = opened.sink.canvasesAtTimestamps(request.sourceTimes.slice(index));
        activeSparseSeeks.set(request.requestId, {
          sessionId: request.sessionId,
          iterator,
        });
        try {
          for await (const wrapped of iterator) {
            if (requestCancelled(request)) return;
            const requested = request.sourceTimes[index];
            index += 1;
            if (!wrapped || requested === undefined) continue;
            // CanvasSink 的画布池会复用；必须在下一轮迭代前复制为位图。
            let bitmap: ImageBitmap;
            try {
              bitmap = await createImageBitmap(wrapped.canvas, PREMULTIPLIED_BITMAP);
            } catch {
              // 复制失败同样按单块失败处理，继续后续时间点。
              continue;
            }
            if (requestCancelled(request)) {
              bitmap.close();
              return;
            }
            frames.push({
              sourceTime: requested,
              frameTime: Number.isFinite(wrapped.timestamp) ? wrapped.timestamp : requested,
              duration: frameDuration(wrapped),
              quality: "thumbnail",
              bitmap,
            });
          }
          return;
        } catch {
          if (requestCancelled(request)) return;
          // 失败的时间点即 index 指向的项；跳过它，用剩余时间点重建。
          index += 1;
        } finally {
          activeSparseSeeks.delete(request.requestId);
          await iterator.return?.(undefined).catch(() => undefined);
        }
      }
    });
    if (requestCancelled(request)) return;
    post({ type: "frames", result: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      mediaId: request.mediaId,
      frames,
    } }, frames.map((frame) => frame.bitmap));
    transferred = true;
  } catch (error) {
    post({ type: "error", error: {
      requestId: request.requestId,
      sessionId: request.sessionId,
      ...mediaWorkerErrorFields(error),
    } });
  } finally {
    if (!transferred) {
      for (const frame of frames) frame.bitmap.close();
    }
    cancelledRequests.delete(request.requestId);
    activeSparseSeeks.delete(request.requestId);
    if (session) session.busy = Math.max(0, session.busy - 1);
  }
}

/**
 * 把刚解码的完整播放帧复制进播放头缓存。播放/导出/缩略图等派生请求
 * 不参与（显式 cache 意图为 exact/scrub 才写入），环写入失败不影响当前帧响应。
 */
async function rememberFrame(
  session: SourceSession,
  request: FrameRequest,
  frame: { readonly timestamp: number; readonly duration: number },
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
      ...mediaWorkerErrorFields(error),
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
    // 只采请求窗口；缺省为整个源（既有调用语义）。窗口按源时长钳制，
    // 播放头 anchor 因此不会在打开时触发全时长扫描（验收 1）。
    const windowStart = Math.max(0, Math.min(request.startTime ?? 0, duration));
    const windowEnd = Math.max(windowStart, Math.min(request.endTime ?? duration, duration));
    const times = planAnchorTimesInRange(windowStart, windowEnd, {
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
      ...mediaWorkerErrorFields(error),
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

    // 与交互输出几何一致，确保缓存帧可直接用于预览；预填与交互解码
    // 使用不同帧，临时 sink 只需一个画布。
    const generation = session.prefillGeneration;
    const sink = createSink(
      session.track,
      session.width,
      session.height,
      sinkTargetOf(request, session.width, session.height),
      1,
    );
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
        ...mediaWorkerErrorFields(error),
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
  frame: { readonly canvas: { readonly width: number; readonly height: number } },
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
        ...mediaWorkerErrorFields(error),
      } });
    }).finally(() => {
      if (!interactive) return;
      interactivePending = Math.max(0, interactivePending - 1);
      if (interactivePending === 0) wakeInteractiveWaiters();
    });
    return;
  }
  if (message.type === "decode-many") {
    void decodeMany(message.request).catch((error: unknown) => {
      post({ type: "error", error: {
        requestId: message.request.requestId,
        sessionId: message.request.sessionId,
        ...mediaWorkerErrorFields(error),
      } });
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
    // 挂起的采样流 seek 必须显式 return，否则会继续占用同源串行锁。
    for (const iterator of activeInteractiveSeeks.values()) {
      void iterator.return(undefined).catch(() => undefined);
    }
    activeInteractiveSeeks.clear();
    for (const [requestId, sparse] of activeSparseSeeks) {
      if (sparse.sessionId >= message.sessionId) continue;
      activeSparseSeeks.delete(requestId);
      void sparse.iterator.return(undefined).catch(() => undefined);
    }
    for (const session of sources.values()) {
      session.prefillGeneration += 1;
      void session.iterator?.return(undefined).catch(() => undefined);
      session.iterator = null;
      session.current = null;
      session.next = null;
      session.lastTime = Number.NEGATIVE_INFINITY;
      resetInteractive(session.interactive);
    }
    return;
  }
  if (message.type === "cancel-requests") {
    // 已排队的请求在进入串行段前自行退出；正在 seek 的采样 iterator
    // 立即 return，使挂起的 next() 结束并释放同源锁。
    for (const requestId of message.requestIds) {
      cancelledRequests.add(requestId);
      const iterator = activeInteractiveSeeks.get(requestId);
      if (iterator) {
        activeInteractiveSeeks.delete(requestId);
        void iterator.return(undefined).catch(() => undefined);
      }
      const sparse = activeSparseSeeks.get(requestId);
      if (sparse) {
        activeSparseSeeks.delete(requestId);
        void sparse.iterator.return(undefined).catch(() => undefined);
      }
    }
    // 预填可能正在等待交互空闲；立即唤醒以便检查取消标记。
    wakeInteractiveWaiters();
    return;
  }
  if (message.type === "dispose") {
    disposed = true;
    wakeInteractiveWaiters();
    for (const iterator of activeInteractiveSeeks.values()) {
      void iterator.return(undefined).catch(() => undefined);
    }
    activeInteractiveSeeks.clear();
    for (const sparse of activeSparseSeeks.values()) {
      void sparse.iterator.return(undefined).catch(() => undefined);
    }
    activeSparseSeeks.clear();
    for (const key of [...sources.keys()]) closeSource(key);
    rewindRing.clear();
    imageCanvases.clear();
    cancelledRequests.clear();
  }
};

post({ type: "ready" });
