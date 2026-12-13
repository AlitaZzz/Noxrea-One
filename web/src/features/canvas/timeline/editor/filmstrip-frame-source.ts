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
import { MediaSessionPool, type MediaSourceHandle } from "../media-session";
import {
  type ResolvedUrlSource,
  UrlSourceRegistry,
} from "../media-session/url-source";
import {
  FILMSTRIP_SOURCE_OPEN_TIMEOUT_MS,
  FILMSTRIP_SOURCE_TOTAL_TIMEOUT_MS,
  FILMSTRIP_TILE_TIMEOUT_MS,
} from "./filmstrip";

export interface FilmstripDescribeRequest {
  readonly src: string;
  readonly signal?: AbortSignal;
}

export interface FilmstripSourceDescription {
  readonly width: number;
  readonly height: number;
}

export interface FilmstripFramesRequest {
  readonly src: string;
  /** 升序、不重复的源时间（秒）；结果按同一顺序返回 */
  readonly sourceTimes: readonly number[];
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
  /**
   * 一次取多个稀疏缩略帧；返回数组与 `sourceTimes` 一一对应，
   * 缺失时间为 null。Worker 内使用 canvasesAtTimestamps，不走顺序 iterator。
   */
  requestMany(
    request: FilmstripFramesRequest,
  ): Promise<readonly (FilmstripFrame | null)[]>;
  dispose(): void;
}

export interface WorkerFilmstripFrameSourceOptions {
  /** 描述源尺寸的等待上限。批量取帧按块数与源总量预算计算，见 `batchTimeoutMs`。 */
  readonly timeoutMs?: number;
  readonly createWorker?: () => Worker | null;
  /**
   * 共享短代理 Blob 查询：返回非空时该源用 `BlobSource` 解码，不再发起代理
   * Range 请求（timeline-proxy-first-media.md 规则 6.2）。
   */
  readonly blobOf?: (src: string) => Blob | null;
}

const DESCRIBE_TIMEOUT_MS = 15_000;
const SOURCE_ID_PREFIX = "filmstrip:";
const BLOB_SOURCE_ID_PREFIX = "filmstrip:blob:";

/** 批量请求包含首次打开源与逐块解码，按块数放大单块预算并受单源总预算约束。 */
function batchTimeoutMs(frameCount: number): number {
  return Math.min(
    FILMSTRIP_SOURCE_OPEN_TIMEOUT_MS + FILMSTRIP_TILE_TIMEOUT_MS * frameCount,
    FILMSTRIP_SOURCE_TOTAL_TIMEOUT_MS,
  );
}

export class WorkerFilmstripFrameSource implements FilmstripFrameSource {
  private readonly pool: MediaSessionPool;
  private readonly sources: UrlSourceRegistry;
  private readonly blobOf: ((src: string) => Blob | null) | undefined;
  /** 每个逻辑源的当前 Blob 句柄；Blob 对象变化时递增版本号强制新 Worker 会话。 */
  private readonly blobs = new Map<string, { blob: Blob; handle: MediaSourceHandle }>();
  private blobRevision = 0;
  private disposed = false;

  constructor(options: WorkerFilmstripFrameSourceOptions = {}) {
    this.pool = new MediaSessionPool({
      timeoutMs: options.timeoutMs ?? DESCRIBE_TIMEOUT_MS,
      createWorker: options.createWorker,
    });
    this.sources = new UrlSourceRegistry({
      pool: this.pool,
      idPrefix: SOURCE_ID_PREFIX,
      kind: "video",
    });
    this.blobOf = options.blobOf;
  }

  describe(request: FilmstripDescribeRequest): Promise<FilmstripSourceDescription | null> {
    const blob = this.blobOf?.(request.src) ?? null;
    if (blob) {
      const handle = this.blobHandleOf(request.src, blob);
      return this.pool.describe(handle, {
        sessionId: 1,
        signal: request.signal,
      }).then((size) => (size ? { width: size.width, height: size.height } : null));
    }
    return this.sources.withResolved(request.src, request.signal, async (resolved) => {
      const size = await this.pool.describe(resolved.handle, {
        sessionId: 1,
        signal: request.signal,
      });
      return size ? { width: size.width, height: size.height } : null;
    });
  }

  async requestMany(
    request: FilmstripFramesRequest,
  ): Promise<readonly (FilmstripFrame | null)[]> {
    if (request.sourceTimes.length === 0) return [];
    const blob = this.blobOf?.(request.src) ?? null;
    if (blob) {
      return this.acquireMany({ handle: this.blobHandleOf(request.src, blob) }, request);
    }
    const empty = request.sourceTimes.map(() => null);
    const frames = await this.sources.withResolved(
      request.src,
      request.signal,
      (resolved) => this.acquireMany(resolved, request),
    );
    return frames ?? empty;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.blobs.clear();
    this.sources.dispose();
    this.pool.dispose();
  }

  private blobHandleOf(src: string, blob: Blob): MediaSourceHandle {
    const existing = this.blobs.get(src);
    if (existing && existing.blob === blob) return existing.handle;
    const handle = this.pool.register({
      type: "blob",
      id: `${BLOB_SOURCE_ID_PREFIX}${src}`,
      kind: "video",
      src,
      version: `blob-${++this.blobRevision}`,
      blob,
    });
    this.blobs.set(src, { blob, handle });
    return handle;
  }

  private async acquireMany(
    resolved: Pick<ResolvedUrlSource, "handle">,
    request: FilmstripFramesRequest,
  ): Promise<readonly (FilmstripFrame | null)[]> {
    const handles = await this.pool.acquireMany(resolved.handle, {
      sourceTimes: request.sourceTimes,
      quality: "thumbnail",
      // 胶片条不使用 MediaSessionPool 的 session 取消；中止由 AbortSignal 与
      // Worker 的 cancel-requests 完成，所有批次共享同一固定 session。
      sessionId: 1,
      signal: request.signal,
      desiredWidth: request.width,
      desiredHeight: request.height,
      timeoutMs: batchTimeoutMs(request.sourceTimes.length),
    });
    const byTime = new Map(handles.map((frame) => [frame.sourceTime, frame]));
    return request.sourceTimes.map((time) => {
      const frame = byTime.get(time);
      return frame ? { bitmap: frame.bitmap, close: () => frame.bitmap.close() } : null;
    });
  }
}
