/**
 * MediaSessionPool：每素材一个稳定的解码会话，Worker 负责复用 sink/iterator。
 * 播放/拖动使用 SourceStore 的 Blob；胶片条使用已解析的 URL 直连源，
 * Worker 通过 HTTP Range 流式读取。地址解析始终发生在主线程。
 */
import type { MediaStats } from "../frame-service/media-stats";
import type { FrameQuality } from "../frame-service/types";
import type {
  AcquireFrameOptions,
  AcquireFramesOptions,
  AnchorSample,
  FrameCacheIntent,
  MediaFrameHandle,
  MediaSessionSource,
  MediaSourceHandle,
  MediaSourceVariant,
  MediaWorkerRequest,
  MediaWorkerResponse,
  PrefetchIntent,
  PrefetchWindow,
  PrefetchWindowResult,
  SampleAnchorsRequest,
  SparseFrame,
} from "./types";
import { mediaSourceKeyOf } from "./types";

interface PendingBase {
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  sessionId: number;
}

interface FramePending extends PendingBase {
  kind: "frame";
  resolve: (handle: MediaFrameHandle | null) => void;
  readonly onCoarse?: (frame: MediaFrameHandle) => void;
  /** 401/403/404：强制重描述一次后重发同一帧请求（规则 1.5） */
  readonly retryOnAuth?: () => Promise<MediaFrameHandle | null>;
}

interface DescribePending extends PendingBase {
  kind: "describe";
  resolve: (size: { readonly width: number; readonly height: number } | null) => void;
}

interface FramesPending extends PendingBase {
  kind: "frames";
  resolve: (frames: readonly SparseFrame[]) => void;
}

interface AnchorsPending extends PendingBase {
  kind: "anchors";
  resolve: (anchors: readonly AnchorSample[]) => void;
}

interface PrefetchPending extends PendingBase {
  kind: "prefetch";
  resolve: (result: PrefetchWindowResult) => void;
  readonly statsPrefix: string;
}

type Pending = FramePending | DescribePending | FramesPending | AnchorsPending | PrefetchPending;

export interface MediaSessionPoolOptions {
  readonly timeoutMs?: number;
  readonly createWorker?: () => Worker | null;
  readonly stats?: MediaStats;
}

export class MediaSessionPool {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, Pending>();
  private readonly bySource = new Map<string, Set<number>>();
  private readonly sources = new Set<string>();
  /** 每个 handle 的当前源：鉴权刷新后替换，后续请求使用新描述。 */
  private readonly currentSources = new Map<string, MediaSessionSource>();
  private readonly refreshers = new Map<string, () => Promise<MediaSessionSource | null>>();
  /** 同一 handle 的并发鉴权失败共用一次重描述。 */
  private readonly refreshing = new Map<string, Promise<MediaSessionSource | null>>();
  private readonly timeoutMs: number;
  private readonly createWorker: () => Worker | null;
  private readonly stats: MediaStats | undefined;
  private requestId = 0;
  private disposed = false;

  constructor(options: MediaSessionPoolOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 6000;
    this.stats = options.stats;
    this.createWorker = options.createWorker ?? (() => (
      typeof Worker === "undefined"
        ? null
        : new Worker(new URL("../media-worker/session-worker.ts", import.meta.url), { type: "module" })
    ));
  }

  register(
    source: MediaSessionSource,
    options: {
      refresh?: () => Promise<MediaSessionSource | null>;
      /** 源变体；同一 mediaId 的代理与原源使用不同句柄身份。 */
      variant?: MediaSourceVariant;
    } = {},
  ): MediaSourceHandle {
    const handle: MediaSourceHandle = {
      id: source.id,
      kind: source.kind === "audio" ? "video" : source.kind,
      source,
      ...(options.variant ? { variant: options.variant } : {}),
    };
    const key = mediaSourceKeyOf(handle);
    this.sources.add(key);
    this.currentSources.set(key, source);
    if (options.refresh) this.refreshers.set(key, options.refresh);
    return handle;
  }

  acquire(
    handle: MediaSourceHandle,
    options: {
      sourceTime: number;
      quality: FrameQuality;
      sessionId: number;
      cache?: FrameCacheIntent;
      signal?: AbortSignal;
      desiredWidth?: number;
      desiredHeight?: number;
      previewMaxWidth?: number;
      previewMaxHeight?: number;
      coarseFrom?: number;
      onCoarse?: (frame: MediaFrameHandle) => void;
    },
  ): Promise<MediaFrameHandle | null> {
    return this.requestFrame(handle, options, true);
  }

  /**
   * 稀疏批量取帧：一次请求多个源时间点，Worker 用
   * `CanvasSink.canvasesAtTimestamps` 只解码到目标包。胶片条专用；
   * 与播放/拖动的单帧 acquire 分开，避免复用顺序 iterator。
   */
  acquireMany(
    handle: MediaSourceHandle,
    options: AcquireFramesOptions,
  ): Promise<readonly SparseFrame[]> {
    if (this.disposed) return Promise.reject(new Error("MediaSessionPool disposed"));
    if (options.sourceTimes.length === 0) return Promise.resolve([]);
    this.stats?.increment("frame.batch.request");
    const id = ++this.requestId;
    const worker = this.ensureWorker();
    if (!worker) return Promise.resolve([]);

    const message: MediaWorkerRequest = {
      type: "decode-many",
      request: {
        requestId: id,
        sessionId: options.sessionId,
        mediaId: handle.id,
        source: this.sourceOf(handle),
        ...(handle.variant ? { variant: handle.variant } : {}),
        sourceTimes: options.sourceTimes,
        quality: options.quality,
        desiredWidth: options.desiredWidth,
        desiredHeight: options.desiredHeight,
        previewMaxWidth: options.previewMaxWidth,
        previewMaxHeight: options.previewMaxHeight,
      },
    };
    return new Promise<readonly SparseFrame[]>((resolve, reject) => {
      const timeout = setTimeout(() => {
        const pending = this.pending.has(id);
        this.stats?.increment("frame.batch.timeout");
        this.fail(id, new Error("frame batch timeout"));
        // 超时后 Worker 可能仍在解码；通知它丢弃该请求并释放源锁。
        if (pending) this.cancelWorkerRequest(id);
      }, options.timeoutMs ?? this.timeoutMs);
      this.pending.set(id, {
        kind: "frames",
        resolve,
        reject,
        timeout,
        sessionId: options.sessionId,
      });
      const key = mediaSourceKeyOf(handle);
      const ids = this.bySource.get(key) ?? new Set<number>();
      ids.add(id);
      this.bySource.set(key, ids);
      options.signal?.addEventListener("abort", () => {
        const pending = this.pending.has(id);
        this.stats?.increment("frame.batch.cancel");
        this.fail(id, new Error("frame batch aborted"));
        if (pending) this.cancelWorkerRequest(id);
      }, { once: true });
      worker.postMessage(message);
    });
  }

  private requestFrame(
    handle: MediaSourceHandle,
    options: AcquireFrameOptions,
    allowAuthRetry: boolean,
  ): Promise<MediaFrameHandle | null> {
    if (this.disposed) return Promise.reject(new Error("MediaSessionPool disposed"));
    this.stats?.increment("frame.request");
    this.stats?.increment(`frame.request.${options.quality}`);
    const id = ++this.requestId;
    const worker = this.ensureWorker();
    if (!worker) return Promise.resolve(null);

    const message: MediaWorkerRequest = {
      type: "decode",
      request: {
        requestId: id,
        sessionId: options.sessionId,
        mediaId: handle.id,
        source: this.sourceOf(handle),
        ...(handle.variant ? { variant: handle.variant } : {}),
        sourceTime: options.sourceTime,
        quality: options.quality,
        cache: options.cache,
        desiredWidth: options.desiredWidth,
        desiredHeight: options.desiredHeight,
        previewMaxWidth: options.previewMaxWidth,
        previewMaxHeight: options.previewMaxHeight,
        coarseFrom: options.coarseFrom,
      },
    };
    return new Promise<MediaFrameHandle | null>((resolve, reject) => {
      const timeout = setTimeout(() => {
        const pending = this.pending.has(id);
        this.stats?.increment("frame.timeout");
        this.fail(id, new Error("frame request timeout"));
        // 超时后 Worker 可能仍在排队/解码；通知它丢弃该请求，避免拖住后续批次。
        if (pending) this.cancelWorkerRequest(id);
      }, this.timeoutMs);
      const key = mediaSourceKeyOf(handle);
      this.pending.set(id, {
        kind: "frame",
        resolve,
        reject,
        timeout,
        sessionId: options.sessionId,
        onCoarse: options.onCoarse,
        retryOnAuth: allowAuthRetry && this.refreshers.has(key)
          ? () => this.refreshAndRequestFrame(handle, options)
          : undefined,
      });
      const ids = this.bySource.get(key) ?? new Set<number>();
      ids.add(id);
      this.bySource.set(key, ids);
      options.signal?.addEventListener("abort", () => {
        const pending = this.pending.has(id);
        this.stats?.increment("frame.cancel");
        this.fail(id, new Error("frame request aborted"));
        if (pending) this.cancelWorkerRequest(id);
      }, { once: true });
      worker.postMessage(message);
    });
  }

  /**
   * 401 / 403 / 404 后由 SourceStore 强制重新描述一次，更新该 handle 的当前源
   * 并重发一次帧请求；签名代次变化会让 Worker 建立新的 Range 会话（规则 1.5）。
   */
  private async refreshAndRequestFrame(
    handle: MediaSourceHandle,
    options: AcquireFrameOptions,
  ): Promise<MediaFrameHandle | null> {
    const key = mediaSourceKeyOf(handle);
    const refresh = this.refreshers.get(key);
    if (!refresh) throw new Error("source refresh unavailable");
    this.stats?.increment("source.authRefresh");
    let source: MediaSessionSource | null;
    try {
      let task = this.refreshing.get(key);
      if (!task) {
        task = refresh().finally(() => {
          if (this.refreshing.get(key) === task) this.refreshing.delete(key);
        });
        this.refreshing.set(key, task);
      }
      source = await task;
    } catch (error) {
      this.stats?.increment("source.authRefreshFail");
      throw error;
    }
    if (!source) {
      this.stats?.increment("source.authRefreshFail");
      throw new Error("source unavailable after refresh");
    }
    if (this.disposed) throw new Error("MediaSessionPool disposed");
    if (options.signal?.aborted) throw new Error("frame request aborted");
    this.currentSources.set(key, source);
    return this.requestFrame(handle, options, false);
  }

  private sourceOf(handle: MediaSourceHandle): MediaSessionSource {
    return this.currentSources.get(mediaSourceKeyOf(handle)) ?? handle.source;
  }

  /**
   * 打开源并读取视频显示尺寸。与帧请求共用 Worker 会话与超时协议；
   * 主线程只持有描述结果，不接触媒体流。
   */
  describe(
    handle: MediaSourceHandle,
    options: { sessionId: number; signal?: AbortSignal },
  ): Promise<{ readonly width: number; readonly height: number } | null> {
    if (this.disposed) return Promise.reject(new Error("MediaSessionPool disposed"));
    const id = ++this.requestId;
    const worker = this.ensureWorker();
    if (!worker) return Promise.resolve(null);

    const message: MediaWorkerRequest = {
      type: "describe",
      request: {
        requestId: id,
        sessionId: options.sessionId,
        mediaId: handle.id,
        source: this.sourceOf(handle),
        ...(handle.variant ? { variant: handle.variant } : {}),
      },
    };
    return new Promise<{ readonly width: number; readonly height: number } | null>(
      (resolve, reject) => {
        const timeout = setTimeout(() => {
          const pending = this.pending.has(id);
          this.fail(id, new Error("source describe timeout"));
          if (pending) this.cancelWorkerRequest(id);
        }, this.timeoutMs);
        this.pending.set(id, {
          kind: "describe",
          resolve,
          reject,
          timeout,
          sessionId: options.sessionId,
        });
        const key = mediaSourceKeyOf(handle);
        const ids = this.bySource.get(key) ?? new Set<number>();
        ids.add(id);
        this.bySource.set(key, ids);
        options.signal?.addEventListener("abort", () => {
          const pending = this.pending.has(id);
          this.fail(id, new Error("source describe aborted"));
          if (pending) this.cancelWorkerRequest(id);
        }, { once: true });
        worker.postMessage(message);
      },
    );
  }

  /**
   * 后台采样稀疏低清 anchor：单个解码通道产出最多 `maxAnchors` 帧。
   * 采样通常远长于单帧请求，使用独立的 5 分钟超时；取消通过 AbortSignal
   * 通知 Worker 在下一帧前停止并关闭已采样位图。
   */
  sampleAnchors(
    handle: MediaSourceHandle,
    options: {
      sessionId: number;
      maxAnchors: number;
      maxWidth: number;
      minSpacing?: number;
      /** 采样窗口（源时间，秒）；缺省为整个源 */
      startTime?: number;
      endTime?: number;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<readonly AnchorSample[]> {
    if (this.disposed) return Promise.reject(new Error("MediaSessionPool disposed"));
    this.stats?.increment("anchor.request");
    const id = ++this.requestId;
    const worker = this.ensureWorker();
    if (!worker) return Promise.resolve([]);

    const message: MediaWorkerRequest = {
      type: "sample-anchors",
      request: {
        requestId: id,
        sessionId: options.sessionId,
        mediaId: handle.id,
        source: this.sourceOf(handle),
        ...(handle.variant ? { variant: handle.variant } : {}),
        maxAnchors: options.maxAnchors,
        maxWidth: options.maxWidth,
        minSpacing: options.minSpacing ?? 0.5,
        ...(options.startTime !== undefined ? { startTime: options.startTime } : {}),
        ...(options.endTime !== undefined ? { endTime: options.endTime } : {}),
      } satisfies SampleAnchorsRequest,
    };
    return new Promise<readonly AnchorSample[]>((resolve, reject) => {
      const timeout = setTimeout(() => {
        const pending = this.pending.has(id);
        this.fail(id, new Error("anchor sampling timeout"));
        if (pending) this.cancelWorkerRequest(id);
      }, options.timeoutMs ?? 300_000);
      this.pending.set(id, {
        kind: "anchors",
        resolve,
        reject,
        timeout,
        sessionId: options.sessionId,
      });
      const key = mediaSourceKeyOf(handle);
      const ids = this.bySource.get(key) ?? new Set<number>();
      ids.add(id);
      this.bySource.set(key, ids);
      options.signal?.addEventListener("abort", () => {
        const pending = this.pending.has(id);
        this.fail(id, new Error("anchor sampling aborted"));
        if (pending) this.cancelWorkerRequest(id);
      }, { once: true });
      worker.postMessage(message);
    });
  }

  /**
   * 后台预填：把播放头前窗口的完整预览帧写入 Worker 播放头缓存。
   * 只写缓存、不返回位图；取消通过 AbortSignal 通知 Worker 逐帧停止。
   * settle 预滚与方向预填共用此入口，由 `intent` 区分统计键。
   */
  prefetchWindow(
    handle: MediaSourceHandle,
    options: {
      sessionId: number;
      windows: readonly PrefetchWindow[];
      intent?: PrefetchIntent;
      blockBudgetRatio?: number;
      previewMaxWidth?: number;
      previewMaxHeight?: number;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<PrefetchWindowResult> {
    if (this.disposed) return Promise.reject(new Error("MediaSessionPool disposed"));
    const emptyResult = (): PrefetchWindowResult => ({
      requestId: 0,
      sessionId: options.sessionId,
      mediaId: handle.id,
      frames: 0,
      skipped: true,
    });
    if (options.windows.length === 0) return Promise.resolve(emptyResult());
    const prefix = options.intent === "direction" ? "prefill." : "preview.preRoll.";
    this.stats?.increment(`${prefix}request`);
    const id = ++this.requestId;
    const worker = this.ensureWorker();
    if (!worker) return Promise.resolve(emptyResult());

    const message: MediaWorkerRequest = {
      type: "prefetch-window",
      request: {
        requestId: id,
        sessionId: options.sessionId,
        mediaId: handle.id,
        source: this.sourceOf(handle),
        ...(handle.variant ? { variant: handle.variant } : {}),
        windows: options.windows,
        intent: options.intent,
        blockBudgetRatio: options.blockBudgetRatio,
        previewMaxWidth: options.previewMaxWidth,
        previewMaxHeight: options.previewMaxHeight,
      },
    };
    return new Promise<PrefetchWindowResult>((resolve, reject) => {
      const timeout = setTimeout(() => {
        const pending = this.pending.has(id);
        this.stats?.increment(`${prefix}timeout`);
        this.fail(id, new Error("prefetch window timeout"));
        if (pending) this.cancelWorkerRequest(id);
      }, options.timeoutMs ?? 30_000);
      this.pending.set(id, {
        kind: "prefetch",
        resolve,
        reject,
        timeout,
        sessionId: options.sessionId,
        statsPrefix: prefix,
      });
      const key = mediaSourceKeyOf(handle);
      const ids = this.bySource.get(key) ?? new Set<number>();
      ids.add(id);
      this.bySource.set(key, ids);
      options.signal?.addEventListener("abort", () => {
        const pending = this.pending.has(id);
        this.stats?.increment(`${prefix}cancel`);
        this.fail(id, new Error("prefetch window aborted"));
        if (pending) this.cancelWorkerRequest(id);
      }, { once: true });
      worker.postMessage(message);
    });
  }

  /**
   * 作废早于 sessionId 的请求；属于 sessionId 本身的请求仍然有效。
   * Worker 侧的 currentGeneration 与这里保持同一语义。
   */
  cancelSession(sessionId: number): void {
    this.worker?.postMessage({ type: "cancel-session", sessionId } satisfies MediaWorkerRequest);
    for (const [id, pending] of this.pending) {
      if (pending.sessionId < sessionId) this.fail(id, new Error("session cancelled"));
    }
  }

  /**
   * 释放源句柄。传句柄时只释放该变体；传 mediaId 字符串时释放其全部变体。
   * Worker 侧源会话由 LRU 关闭，这里只撤销主线程登记与在途请求归属。
   */
  releaseSource(source: MediaSourceHandle | string): void {
    const keys = typeof source === "string"
      ? [...this.bySource.keys()].filter(
          (key) => key === source || key.startsWith(`${source}\u0000`),
        )
      : [mediaSourceKeyOf(source)];
    for (const key of keys) {
      const ids = this.bySource.get(key);
      if (!ids) continue;
      const pendingIds = [...ids].filter((id) => this.pending.has(id));
      for (const id of [...ids]) this.fail(id, new Error("source released"));
      if (pendingIds.length > 0) this.cancelWorkerRequests(pendingIds);
      this.bySource.delete(key);
      this.sources.delete(key);
      this.currentSources.delete(key);
      this.refreshers.delete(key);
      this.refreshing.delete(key);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of [...this.pending.keys()]) this.fail(id, new Error("pool disposed"));
    this.worker?.postMessage({ type: "dispose" } satisfies MediaWorkerRequest);
    this.worker?.terminate();
    this.worker = null;
    this.bySource.clear();
    this.sources.clear();
    this.currentSources.clear();
    this.refreshers.clear();
    this.refreshing.clear();
  }

  private ensureWorker(): Worker | null {
    if (this.worker || this.disposed) return this.worker;
    const worker = this.createWorker();
    if (!worker) return null;
    worker.onmessage = (event: MessageEvent<MediaWorkerResponse>) => this.onMessage(event.data);
    worker.onerror = () => this.rebuild();
    this.worker = worker;
    return worker;
  }

  private rebuild(): void {
    this.stats?.increment("worker.rebuild");
    const previous = this.worker;
    this.worker = null;
    previous?.terminate();
    for (const id of [...this.pending.keys()]) this.fail(id, new Error("worker crashed"));
    if (!this.disposed) this.ensureWorker();
  }

  private onMessage(message: MediaWorkerResponse): void {
    if (message.type === "ready") return;
    if (message.type === "coarse") {
      this.onCoarseMessage(message);
      return;
    }
    const id = message.type === "error" ? message.error.requestId : message.result.requestId;
    const pending = this.pending.get(id);
    if (!pending) {
      closeMessageBitmaps(message);
      return;
    }
    const sessionId = message.type === "error" ? message.error.sessionId : message.result.sessionId;
    if (sessionId !== pending.sessionId) {
      closeMessageBitmaps(message);
      this.stats?.increment(pendingStatsPrefix(pending) + "stale");
      this.fail(id, new Error("stale session frame"));
      return;
    }
    const expected = pending.kind;
    if (
      message.type !== "error"
      && (
        (expected === "frame" && message.type !== "frame")
        || (expected === "frames" && message.type !== "frames")
        || (expected === "describe" && message.type !== "described")
        || (expected === "anchors" && message.type !== "anchors")
        || (expected === "prefetch" && message.type !== "prefetched")
      )
    ) {
      closeMessageBitmaps(message);
      this.fail(id, new Error("unexpected worker response"));
      return;
    }
    clearTimeout(pending.timeout);
    this.pending.delete(id);
    this.detach(id);
    if (message.type === "error") {
      this.stats?.increment(pendingStatsPrefix(pending) + "error");
      if (message.error.code === "range_unsupported") {
        this.stats?.increment("source.rangeRejected");
      }
      if (
        pending.kind === "frame"
        && pending.retryOnAuth
        && message.error.code === "source_auth"
      ) {
        void pending.retryOnAuth().then(pending.resolve, pending.reject);
        return;
      }
      pending.reject(new Error(message.error.message));
      return;
    }
    if (pending.kind === "describe") {
      if (message.type !== "described") return;
      pending.resolve({ width: message.result.width, height: message.result.height });
      return;
    }
    if (pending.kind === "anchors") {
      if (message.type !== "anchors") return;
      pending.resolve(message.result.anchors);
      return;
    }
    if (pending.kind === "frames") {
      if (message.type !== "frames") return;
      this.stats?.increment("frame.batch.frames", message.result.frames.length);
      pending.resolve(message.result.frames);
      return;
    }
    if (pending.kind === "prefetch") {
      if (message.type !== "prefetched") return;
      const result = message.result;
      const prefix = pending.statsPrefix;
      this.stats?.increment(`${prefix}frames`, result.frames);
      if (result.skipped) this.stats?.increment(`${prefix}skipCovered`);
      if (result.capacityMiss) this.stats?.increment(`${prefix}capacityMiss`);
      if (result.yielded) this.stats?.increment(`${prefix}yield`);
      if (result.stale) this.stats?.increment(`${prefix}cancel`);
      if (result.ringFrames !== undefined) this.stats?.gauge("ring.frames", result.ringFrames);
      if (result.ringBytes !== undefined) this.stats?.gauge("ring.bytes", result.ringBytes);
      if (result.cachedSeconds !== undefined) {
        this.stats?.gauge("ring.contiguousSpan", result.cachedSeconds);
      }
      pending.resolve(result);
      return;
    }
    if (message.type !== "frame") return;
    if (message.result.framePath) this.stats?.increment(`frame.path.${message.result.framePath}`);
    if (message.result.coarseFailures) {
      this.stats?.increment("preview.coarse.fail", message.result.coarseFailures);
    }
    let released = false;
    const bitmap = message.result.bitmap;
    const frame: MediaFrameHandle = {
      mediaId: message.result.mediaId,
      sourceTime: message.result.sourceTime,
      quality: message.result.quality,
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      duration: message.result.duration,
      path: message.result.framePath,
      close: () => {
        if (released) return;
        released = true;
        bitmap.close();
      },
    };
    pending.resolve(frame);
  }

  /**
   * 粗帧是最终响应之前同一请求的临时交付；不删除 pending、不重置超时。
   * 请求已取消/完成或 session 已变化时，位图必须在这里关闭。
   */
  private onCoarseMessage(
    message: Extract<MediaWorkerResponse, { type: "coarse" }>,
  ): void {
    const pending = this.pending.get(message.result.requestId);
    if (!pending || pending.kind !== "frame" || !pending.onCoarse) {
      message.result.bitmap.close();
      return;
    }
    if (message.result.sessionId !== pending.sessionId) {
      message.result.bitmap.close();
      return;
    }
    let released = false;
    const bitmap = message.result.bitmap;
    const frame: MediaFrameHandle = {
      mediaId: message.result.mediaId,
      sourceTime: message.result.sourceTime,
      quality: "coarse",
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      duration: message.result.duration,
      close: () => {
        if (released) return;
        released = true;
        bitmap.close();
      },
    };
    try {
      pending.onCoarse(frame);
    } catch {
      frame.close();
    }
  }

  private fail(id: number, error: Error): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pending.delete(id);
    this.detach(id);
    pending.reject(error);
  }

  private cancelWorkerRequest(id: number): void {
    this.cancelWorkerRequests([id]);
  }

  private cancelWorkerRequests(requestIds: number[]): void {
    if (requestIds.length === 0) return;
    this.worker?.postMessage({
      type: "cancel-requests",
      requestIds,
    } satisfies MediaWorkerRequest);
  }

  private detach(id: number): void {
    for (const ids of this.bySource.values()) ids.delete(id);
  }
}

function statsPrefix(kind: Pending["kind"]): string {
  if (kind === "anchors") return "anchor.";
  if (kind === "frames") return "frame.batch.";
  if (kind === "prefetch") return "preview.preRoll.";
  return "frame.";
}

function pendingStatsPrefix(pending: Pending): string {
  return pending.kind === "prefetch" ? pending.statsPrefix : statsPrefix(pending.kind);
}

/** 无主或迟到响应必须在主线程关闭位图，避免 Worker 转移后泄漏。 */
function closeMessageBitmaps(message: MediaWorkerResponse): void {
  if (message.type === "frame") message.result.bitmap.close();
  if (message.type === "coarse") message.result.bitmap.close();
  if (message.type === "frames") {
    for (const frame of message.result.frames) frame.bitmap.close();
  }
  if (message.type === "anchors") {
    for (const anchor of message.result.anchors) anchor.bitmap.close();
  }
}
