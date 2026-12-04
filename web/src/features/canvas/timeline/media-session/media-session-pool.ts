/**
 * MediaSessionPool：每素材一个稳定的解码会话，Worker 负责复用 sink/iterator。
 * 播放/拖动使用 SourceStore 的 Blob；胶片条使用已解析的 URL 直连源，
 * Worker 通过 HTTP Range 流式读取。地址解析始终发生在主线程。
 */
import type { FrameQuality } from "../frame-service/types";
import type {
  MediaFrameHandle,
  MediaSessionSource,
  MediaSourceHandle,
  MediaWorkerRequest,
  MediaWorkerResponse,
} from "./types";

interface PendingBase {
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  sessionId: number;
}

interface FramePending extends PendingBase {
  kind: "frame";
  resolve: (handle: MediaFrameHandle | null) => void;
}

interface DescribePending extends PendingBase {
  kind: "describe";
  resolve: (size: { readonly width: number; readonly height: number } | null) => void;
}

type Pending = FramePending | DescribePending;

export interface MediaSessionPoolOptions {
  readonly timeoutMs?: number;
  readonly createWorker?: () => Worker | null;
}

export class MediaSessionPool {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, Pending>();
  private readonly bySource = new Map<string, Set<number>>();
  private readonly sources = new Set<string>();
  private readonly timeoutMs: number;
  private readonly createWorker: () => Worker | null;
  private requestId = 0;
  private disposed = false;

  constructor(options: MediaSessionPoolOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 6000;
    this.createWorker = options.createWorker ?? (() => (
      typeof Worker === "undefined"
        ? null
        : new Worker(new URL("../media-worker/session-worker.ts", import.meta.url), { type: "module" })
    ));
  }

  register(source: MediaSessionSource): MediaSourceHandle {
    this.sources.add(source.id);
    return { id: source.id, kind: source.kind === "audio" ? "video" : source.kind, source };
  }

  acquire(
    handle: MediaSourceHandle,
    options: {
      sourceTime: number;
      quality: FrameQuality;
      sessionId: number;
      signal?: AbortSignal;
      desiredWidth?: number;
      desiredHeight?: number;
    },
  ): Promise<MediaFrameHandle | null> {
    if (this.disposed) return Promise.reject(new Error("MediaSessionPool disposed"));
    const id = ++this.requestId;
    const worker = this.ensureWorker();
    if (!worker) return Promise.resolve(null);

    const message: MediaWorkerRequest = {
      type: "decode",
      request: {
        requestId: id,
        sessionId: options.sessionId,
        mediaId: handle.id,
        source: handle.source,
        sourceTime: options.sourceTime,
        quality: options.quality,
        desiredWidth: options.desiredWidth,
        desiredHeight: options.desiredHeight,
      },
    };
    return new Promise<MediaFrameHandle | null>((resolve, reject) => {
      const timeout = setTimeout(() => {
        const pending = this.pending.has(id);
        this.fail(id, new Error("frame request timeout"));
        // 超时后 Worker 可能仍在排队/解码；通知它丢弃该请求，避免拖住后续批次。
        if (pending) this.cancelWorkerRequest(id);
      }, this.timeoutMs);
      this.pending.set(id, {
        kind: "frame",
        resolve,
        reject,
        timeout,
        sessionId: options.sessionId,
      });
      const ids = this.bySource.get(handle.id) ?? new Set<number>();
      ids.add(id);
      this.bySource.set(handle.id, ids);
      options.signal?.addEventListener("abort", () => {
        const pending = this.pending.has(id);
        this.fail(id, new Error("frame request aborted"));
        if (pending) this.cancelWorkerRequest(id);
      }, { once: true });
      worker.postMessage(message);
    });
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
        source: handle.source,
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
        const ids = this.bySource.get(handle.id) ?? new Set<number>();
        ids.add(id);
        this.bySource.set(handle.id, ids);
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
   * 作废早于 sessionId 的请求；属于 sessionId 本身的请求仍然有效。
   * Worker 侧的 currentGeneration 与这里保持同一语义。
   */
  cancelSession(sessionId: number): void {
    this.worker?.postMessage({ type: "cancel-session", sessionId } satisfies MediaWorkerRequest);
    for (const [id, pending] of this.pending) {
      if (pending.sessionId < sessionId) this.fail(id, new Error("session cancelled"));
    }
  }

  releaseSource(sourceId: string): void {
    const ids = this.bySource.get(sourceId);
    if (!ids) return;
    const pendingIds = [...ids].filter((id) => this.pending.has(id));
    for (const id of [...ids]) this.fail(id, new Error("source released"));
    if (pendingIds.length > 0) this.cancelWorkerRequests(pendingIds);
    this.bySource.delete(sourceId);
    this.sources.delete(sourceId);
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
    const previous = this.worker;
    this.worker = null;
    previous?.terminate();
    for (const id of [...this.pending.keys()]) this.fail(id, new Error("worker crashed"));
    if (!this.disposed) this.ensureWorker();
  }

  private onMessage(message: MediaWorkerResponse): void {
    if (message.type === "ready") return;
    const id = message.type === "error" ? message.error.requestId : message.result.requestId;
    const pending = this.pending.get(id);
    if (!pending) {
      if (message.type === "frame") message.result.bitmap.close();
      return;
    }
    const sessionId = message.type === "error" ? message.error.sessionId : message.result.sessionId;
    if (sessionId !== pending.sessionId) {
      if (message.type === "frame") message.result.bitmap.close();
      this.fail(id, new Error("stale session frame"));
      return;
    }
    if (
      (pending.kind === "frame" && message.type === "described")
      || (pending.kind === "describe" && message.type === "frame")
    ) {
      if (message.type === "frame") message.result.bitmap.close();
      this.fail(id, new Error("unexpected worker response"));
      return;
    }
    clearTimeout(pending.timeout);
    this.pending.delete(id);
    this.detach(id);
    if (message.type === "error") {
      pending.reject(new Error(message.error.message));
      return;
    }
    if (pending.kind === "describe") {
      if (message.type !== "described") return;
      pending.resolve({ width: message.result.width, height: message.result.height });
      return;
    }
    if (message.type !== "frame") return;
    let released = false;
    const bitmap = message.result.bitmap;
    const frame: MediaFrameHandle = {
      mediaId: message.result.mediaId,
      sourceTime: message.result.sourceTime,
      quality: message.result.quality,
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => {
        if (released) return;
        released = true;
        bitmap.close();
      },
    };
    pending.resolve(frame);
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
