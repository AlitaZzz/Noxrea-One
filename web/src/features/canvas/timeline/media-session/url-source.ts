/**
 * URL 直连源的地址解析与登记（主线程）。
 *
 * 胶片条与导出图片共用：主线程解析绝对 URL 与凭据，Worker 只消费地址并按
 * HTTP Range / fetch 读取字节（Spec timeline-media-engine-architecture 规则 1.2）。
 * signed 地址失效只重新描述一次；stream/外部地址确定性构造，不重复描述。
 * `version` 是本次运行内的解析代次，Worker 会话身份不包含临时签名 URL。
 */
import {
  credentialsForDelivery,
  type FileDelivery,
  resolveMediaUrlWithRetry,
} from "@/lib/file-access";

import type { MediaSessionPool } from "./media-session-pool";
import type { MediaSourceHandle, UrlMediaSource } from "./types";

export interface ResolvedUrlSource {
  readonly handle: MediaSourceHandle;
  readonly url: string;
  readonly delivery: FileDelivery | undefined;
}

export interface UrlSourceRegistryOptions {
  readonly pool: MediaSessionPool;
  readonly idPrefix: string;
  readonly kind: "video" | "image";
  /** 首次解析即强制重新描述（一次性导出任务使用） */
  readonly forceRefresh?: boolean;
}

function absoluteUrlOf(url: string): string {
  if (typeof window === "undefined") return url;
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return url;
  }
}

export class UrlSourceRegistry {
  private readonly resolutions = new Map<string, Promise<ResolvedUrlSource>>();
  private readonly refreshing = new Map<string, Promise<ResolvedUrlSource>>();
  private readonly current = new Map<string, ResolvedUrlSource>();
  private readonly revisions = new Map<string, number>();
  private disposed = false;

  constructor(private readonly options: UrlSourceRegistryOptions) {}

  /**
   * 解析源后在调用方提供的 Worker 会话上执行任务。stream / 外部地址不会过期，
   * 只有 signed 描述值得重新签发一次；任何失败都以 null 结束，
   * 不把错误分成「可重试/不可重试」泄漏给调度器。
   */
  async withResolved<T>(
    src: string,
    signal: AbortSignal | undefined,
    task: (resolved: ResolvedUrlSource) => Promise<T>,
  ): Promise<T | null> {
    if (this.disposed || signal?.aborted) return null;
    let resolved: ResolvedUrlSource;
    try {
      resolved = await this.resolve(src);
    } catch {
      return null;
    }
    if (this.disposed || signal?.aborted) return null;
    try {
      return await task(resolved);
    } catch {
      if (this.disposed || signal?.aborted || resolved.delivery !== "signed") return null;
      let refreshed: ResolvedUrlSource;
      try {
        refreshed = await this.refresh(src);
      } catch {
        return null;
      }
      if (this.disposed || signal?.aborted || refreshed.url === resolved.url) return null;
      try {
        return await task(refreshed);
      } catch {
        return null;
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resolutions.clear();
    this.refreshing.clear();
    this.current.clear();
    this.revisions.clear();
  }

  private resolve(src: string): Promise<ResolvedUrlSource> {
    const cached = this.resolutions.get(src);
    if (cached) return cached;
    const task = this.resolveFresh(src, false);
    this.resolutions.set(src, task);
    task.then(
      () => undefined,
      () => {
        if (this.resolutions.get(src) === task) this.resolutions.delete(src);
      },
    );
    return task;
  }

  private refresh(src: string): Promise<ResolvedUrlSource> {
    const inFlight = this.refreshing.get(src);
    if (inFlight) return inFlight;
    const task = this.resolveFresh(src, true).finally(() => {
      this.refreshing.delete(src);
    });
    this.refreshing.set(src, task);
    return task;
  }

  private async resolveFresh(
    src: string,
    forceRefresh: boolean,
  ): Promise<ResolvedUrlSource> {
    const resolved = await resolveMediaUrlWithRetry(src, {
      forceRefresh: forceRefresh || this.options.forceRefresh === true,
    });
    const url = absoluteUrlOf(resolved.url);
    const previous = this.current.get(src);
    if (previous && previous.url === url && previous.delivery === resolved.delivery) {
      return previous;
    }
    const revision = (this.revisions.get(src) ?? 0) + 1;
    this.revisions.set(src, revision);
    const source: UrlMediaSource = {
      id: `${this.options.idPrefix}${src}`,
      kind: this.options.kind,
      src,
      version: `url-${revision}`,
      url,
      credentials: credentialsForDelivery(resolved.delivery),
    };
    const next: ResolvedUrlSource = {
      handle: this.options.pool.register(source),
      url,
      delivery: resolved.delivery,
    };
    this.current.set(src, next);
    return next;
  }
}
