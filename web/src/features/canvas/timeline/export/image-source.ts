/**
 * 导出图片帧源：主线程解析绝对 URL 与凭据，导出专用 Worker 取字节并解码。
 * 与预览/胶片条使用独立 MediaSessionPool（Spec timeline-media-engine-architecture
 * 规则 1.2 / 3.11），导出结束由调用方 dispose。
 */
import { MediaSessionPool } from "../media-session";
import { UrlSourceRegistry } from "../media-session/url-source";

export interface ExportImageRequest {
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly signal?: AbortSignal;
}

export interface ExportImageFrame {
  readonly bitmap: ImageBitmap;
  close(): void;
}

export interface ExportImageSource {
  load(request: ExportImageRequest): Promise<ExportImageFrame | null>;
  dispose(): void;
}

const SOURCE_ID_PREFIX = "export-image:";

export class WorkerExportImageSource implements ExportImageSource {
  private readonly pool: MediaSessionPool;
  private readonly sources: UrlSourceRegistry;

  constructor() {
    this.pool = new MediaSessionPool();
    this.sources = new UrlSourceRegistry({
      pool: this.pool,
      idPrefix: SOURCE_ID_PREFIX,
      kind: "image",
      // 导出可能在导入很久之后开始，首次解析直接重签发，避免使用过期地址。
      forceRefresh: true,
    });
  }

  load(request: ExportImageRequest): Promise<ExportImageFrame | null> {
    return this.sources.withResolved(request.src, request.signal, async (resolved) => {
      const handle = await this.pool.acquire(resolved.handle, {
        sourceTime: 0,
        quality: "exact",
        sessionId: 1,
        signal: request.signal,
        desiredWidth: request.width,
        desiredHeight: request.height,
      });
      return handle
        ? { bitmap: handle.bitmap, close: () => handle.close() }
        : null;
    });
  }

  dispose(): void {
    this.sources.dispose();
    this.pool.dispose();
  }
}
