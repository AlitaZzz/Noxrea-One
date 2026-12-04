/**
 * 胶片条帧源：主线程解析访问地址与凭据，独立 Worker 用 UrlSource 按 HTTP Range
 * 流式读取缩略图帧（Spec timeline-media-engine-architecture 规则 3.7 / 3.8）。
 *
 * - 不复用 SourceStore 的整文件 Blob，长视频不会因胶片条被读入内存；
 * - 显示尺寸优先读页面会话探测缓存；缺失时由 Worker 打开源并回报尺寸，
 *   主线程不创建媒体流（canvas-timeline-node 10.15.3.1「数据与适用范围」第 2–3 条）；
 * - 与播放共享 session-worker 实现与帧契约，但使用独立 MediaSessionPool/Worker，
 *   播放/拖动不会与胶片条争用同一个解码会话；
 * - 签名地址失效时只对 signed 形态重新描述一次；stream 地址确定性构造，不重复描述；
 * - `version` 是本次运行内的解析代次，Worker 会话身份不包含临时签名 URL。
 */
import { type MediaFrameHandle, MediaSessionPool } from "../media-session";
import {
  type ResolvedUrlSource,
  UrlSourceRegistry,
} from "../media-session/url-source";

export interface FilmstripDescribeRequest {
  readonly src: string;
  readonly signal?: AbortSignal;
}

export interface FilmstripSourceDescription {
  readonly width: number;
  readonly height: number;
}

export interface FilmstripFrameRequest {
  readonly src: string;
  readonly sourceTime: number;
  readonly width: number;
  readonly height: number;
  readonly signal?: AbortSignal;
}

export interface FilmstripFrame {
  readonly bitmap: ImageBitmap;
  close(): void;
}

export interface FilmstripFrameSource {
  /**
   * 读取视频显示尺寸：页面会话探测缓存缺失时由 Worker 打开源完成，
   * 主线程不直接创建媒体流。
   */
  describe(request: FilmstripDescribeRequest): Promise<FilmstripSourceDescription | null>;
  request(request: FilmstripFrameRequest): Promise<FilmstripFrame | null>;
  dispose(): void;
}

export interface WorkerFilmstripFrameSourceOptions {
  /** 单个帧请求的等待上限；包含首次打开远程源的时间。 */
  readonly timeoutMs?: number;
  readonly createWorker?: () => Worker | null;
}

const REQUEST_TIMEOUT_MS = 15_000;
const SOURCE_ID_PREFIX = "filmstrip:";

export class WorkerFilmstripFrameSource implements FilmstripFrameSource {
  private readonly pool: MediaSessionPool;
  private readonly sources: UrlSourceRegistry;
  private disposed = false;

  constructor(options: WorkerFilmstripFrameSourceOptions = {}) {
    this.pool = new MediaSessionPool({
      timeoutMs: options.timeoutMs ?? REQUEST_TIMEOUT_MS,
      createWorker: options.createWorker,
    });
    this.sources = new UrlSourceRegistry({
      pool: this.pool,
      idPrefix: SOURCE_ID_PREFIX,
      kind: "video",
    });
  }

  describe(request: FilmstripDescribeRequest): Promise<FilmstripSourceDescription | null> {
    return this.sources.withResolved(request.src, request.signal, async (resolved) => {
      const size = await this.pool.describe(resolved.handle, {
        sessionId: 1,
        signal: request.signal,
      });
      return size ? { width: size.width, height: size.height } : null;
    });
  }

  request(request: FilmstripFrameRequest): Promise<FilmstripFrame | null> {
    return this.sources.withResolved(
      request.src,
      request.signal,
      (resolved) => this.acquire(resolved, request),
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sources.dispose();
    this.pool.dispose();
  }

  private acquire(
    resolved: ResolvedUrlSource,
    request: FilmstripFrameRequest,
  ): Promise<FilmstripFrame | null> {
    return this.pool.acquire(resolved.handle, {
      sourceTime: request.sourceTime,
      quality: "thumbnail",
      // 胶片条不使用 MediaSessionPool 的 session 取消；中止由 AbortSignal 与
      // Worker 的 cancel-requests 完成，所有批次共享同一固定 session。
      sessionId: 1,
      signal: request.signal,
      desiredWidth: request.width,
      desiredHeight: request.height,
    }).then((handle: MediaFrameHandle | null) => (
      handle
        ? { bitmap: handle.bitmap, close: () => handle.close() }
        : null
    ));
  }
}
