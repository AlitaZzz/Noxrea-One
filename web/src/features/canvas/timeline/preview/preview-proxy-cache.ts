/**
 * 预览定位的代理源缓存（timeline-preview-proxy.md 规则 3 / 5）。
 *
 * - 短代理（时长 ≤ 120s）在后台完整 GET 一次，成功后在编辑器内以 Blob 解码；
 *   读取前/读取中始终可以先返回代理 Range 描述，不阻塞当前定位会话。
 * - 长代理与超限代理不做整包读取，只提供解析后的 UrlSource 描述。
 * - 缓存按逻辑代理 URL（含配方摘要）计，按字节 LRU、最多 4 个源；Blob 只存在
 *   于编辑器内存，不写 IndexedDB / Cache Storage。
 * - 本模块不决定当前会话用哪个变体；变体选择与失败回退由 PlaybackEngine 负责。
 */
import {
  credentialsForDelivery,
  isAbortError,
  resolveMediaUrlWithRetry,
} from "@/lib/file-access";

import type { MediaStats } from "../frame-service/media-stats";
import type { ResolvedBlobSource, ResolvedUrlSource } from "../source/types";

export const PREVIEW_PROXY_FULL_MAX_SECONDS = 120;
export const PREVIEW_PROXY_BLOB_MAX_BYTES = 24 * 1024 * 1024;
export const PREVIEW_PROXY_BLOB_CACHE_BYTES = 64 * 1024 * 1024;
export const PREVIEW_PROXY_BLOB_MAX_ENTRIES = 4;
export const PREVIEW_PROXY_PARALLEL_LOADS = 2;

/** 代理状态查询结果；ready 时才携带可用的代理描述。 */
export type PreviewProxyStatus = "unknown" | "pending" | "ready" | "failed" | "request-failed";

export interface PreviewProxyDescriptor {
  readonly url: string;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number | null;
}

export interface PreviewProxyStatusSnapshot {
  readonly status: PreviewProxyStatus;
  readonly proxy: PreviewProxyDescriptor | null;
}

/**
 * 共享代理状态的最小端口：由编辑器挂载级 TimelineProxySources 实现。
 * 预览只读取状态并持有请求窗口；不复制状态查询或轮询。
 */
export interface PreviewProxyStatusProvider {
  previewStatusOf(sourceKey: string): PreviewProxyStatusSnapshot;
  /** 预览作为请求用户持有该源；释放后若胶片条也无用户则停止轮询。 */
  retainPreviewRequest(sourceKey: string): () => void;
  /** 代理解码/读取失败：删除页面级 ready 缓存并在本次挂载内回退原源。 */
  reportSourceFailure(proxyUrl: string): void;
}

export interface PreviewProxySourceRef {
  readonly id: string;
  readonly src: string;
}

export interface PreviewProxyCacheOptions {
  readonly stats?: MediaStats;
  readonly fetcher?: typeof fetch;
  readonly maxFullSeconds?: number;
  readonly maxBlobBytes?: number;
  readonly cacheBytes?: number;
  readonly maxEntries?: number;
  readonly maxParallelLoads?: number;
}

type CacheState = "idle" | "loading" | "ready" | "range" | "failed";

interface CacheEntry {
  readonly proxyKey: string;
  readonly proxy: PreviewProxyDescriptor;
  readonly sourceKey: string;
  state: CacheState;
  blob: Blob | null;
  bytes: number;
  lastUsed: number;
  controller: AbortController | null;
}

interface UrlResolution {
  readonly url: string;
  readonly delivery: "stream" | "signed" | undefined;
  readonly revision: number;
}

interface LoadTask {
  readonly sourceKey: string;
  readonly proxy: PreviewProxyDescriptor;
}

const BLOB_TYPE_FALLBACK = "video/mp4";

/**
 * 代理逻辑键：去掉临时签名 query/hash，保留 origin + pathname。
 * 路径中的配方摘要因此成为缓存与会话变体的稳定身份。
 */
export function previewProxyKeyOf(url: string): string {
  try {
    const base = typeof window === "undefined" ? "http://localhost" : window.location.href;
    const parsed = new URL(url, base);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/, 1)[0] ?? url;
  }
}

export function previewProxyVariantOf(url: string): `proxy:${string}` {
  return `proxy:${previewProxyKeyOf(url)}`;
}

function isShortProxy(
  proxy: PreviewProxyDescriptor,
  maxFullSeconds: number,
): boolean {
  return Number.isFinite(proxy.duration)
    && proxy.duration >= 0
    && proxy.duration <= maxFullSeconds;
}

function contentLengthOf(response: Response): number | null {
  const value = response.headers.get("content-length");
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function blobOfBytes(chunks: readonly Uint8Array[], type: string): Blob {
  // Uint8Array 的底层 ArrayBuffer 可能带 SharedArrayBuffer 类型；Blob 只接收
  // 普通 ArrayBuffer 视图，逐块复制成本仅在短代理整包读取成功时发生一次。
  return new Blob(chunks.map((chunk) => new Uint8Array(chunk)), { type });
}

/** 读取响应体并守住字节上限；超限返回 null（调用方转长代理 Range）。 */
async function readCappedBlob(
  response: Response,
  cap: number,
  signal: AbortSignal,
): Promise<Blob | null> {
  const body = response.body;
  if (!body) {
    const blob = await response.blob();
    return blob.size <= cap ? blob : null;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      if (signal.aborted) throw new DOMException("aborted", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      bytes += value.byteLength;
      if (bytes > cap) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return blobOfBytes(chunks, response.headers.get("content-type") ?? BLOB_TYPE_FALLBACK);
}

export class PreviewProxyCache {
  private readonly stats: MediaStats | undefined;
  private readonly fetcher: typeof fetch;
  private readonly maxFullSeconds: number;
  private readonly maxBlobBytes: number;
  private readonly cacheBytes: number;
  private readonly maxEntries: number;
  private readonly maxParallelLoads: number;
  private readonly entries = new Map<string, CacheEntry>();
  private readonly urls = new Map<string, Promise<UrlResolution | null>>();
  private readonly urlRevisions = new Map<string, number>();
  private readonly pinned = new Set<string>();
  private readonly queue: LoadTask[] = [];
  private readonly queued = new Set<string>();
  private activeLoads = 0;
  private totalBytes = 0;
  private sequence = 0;
  private disposed = false;

  constructor(options: PreviewProxyCacheOptions = {}) {
    this.stats = options.stats;
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.maxFullSeconds = options.maxFullSeconds ?? PREVIEW_PROXY_FULL_MAX_SECONDS;
    this.maxBlobBytes = options.maxBlobBytes ?? PREVIEW_PROXY_BLOB_MAX_BYTES;
    this.cacheBytes = options.cacheBytes ?? PREVIEW_PROXY_BLOB_CACHE_BYTES;
    this.maxEntries = Math.max(1, options.maxEntries ?? PREVIEW_PROXY_BLOB_MAX_ENTRIES);
    this.maxParallelLoads = Math.max(
      1,
      options.maxParallelLoads ?? PREVIEW_PROXY_PARALLEL_LOADS,
    );
  }

  /** 代理是否仍可用于选择；短代理整包读取失败后本次挂载不再选择该代理。 */
  canUse(proxy: PreviewProxyDescriptor): boolean {
    return this.entries.get(previewProxyKeyOf(proxy.url))?.state !== "failed";
  }

  /** 短代理整包是否已就绪；用于同一代理变体内 Range 句柄升级为 Blob 句柄（规则 3.2）。 */
  hasBlob(proxy: PreviewProxyDescriptor): boolean {
    return this.entries.get(previewProxyKeyOf(proxy.url))?.blob != null;
  }

  /**
   * 解析代理源。短代理 Blob 已就绪时直接返回 Blob；否则返回代理 Range 描述，
   * 并在后台启动（或复用）整包读取。失败返回 null，由引擎回退原源。
   */
  async sourceFor(
    source: PreviewProxySourceRef,
    proxy: PreviewProxyDescriptor,
    signal?: AbortSignal,
  ): Promise<ResolvedBlobSource | ResolvedUrlSource | null> {
    if (this.disposed || signal?.aborted) return null;
    const short = isShortProxy(proxy, this.maxFullSeconds);
    // 长代理不建立 Blob 条目，避免没有字节的条目占用 LRU 名额。
    const entry = short
      ? this.entries.get(previewProxyKeyOf(proxy.url)) ?? this.entryFor(source, proxy)
      : this.entries.get(previewProxyKeyOf(proxy.url)) ?? null;
    if (entry) {
      this.touch(entry);
      if (entry.state === "failed") return null;
      if (entry.blob) {
        this.stats?.increment("preview.proxy.cacheHit");
        return {
          type: "blob",
          id: source.id,
          kind: "video",
          src: source.src,
          version: previewProxyVariantOf(proxy.url),
          blob: entry.blob,
        };
      }
      if (short && entry.state !== "range") this.warm(source, proxy);
    }
    const resolved = await this.resolveUrl(proxy, false, signal);
    if (!resolved || this.disposed) return null;
    return this.urlSourceOf(source, proxy, resolved);
  }

  /**
   * 请求窗口内的短代理预热：只启动整包读取，不建立解码会话。
   * 长代理不预热（规则 5.1）；失败或超限的条目不再重试。
   */
  prepare(source: PreviewProxySourceRef, proxy: PreviewProxyDescriptor): void {
    if (this.disposed) return;
    if (!isShortProxy(proxy, this.maxFullSeconds)) return;
    const entry = this.entryFor(source, proxy);
    this.touch(entry);
    if (entry.state !== "failed" && entry.state !== "range") {
      this.warm(source, proxy);
    }
  }

  /** 401/403/404 后由 MediaSessionPool 强制重描述一次，返回新的签名代次描述。 */
  async refresh(
    source: PreviewProxySourceRef,
    proxy: PreviewProxyDescriptor,
  ): Promise<ResolvedUrlSource | null> {
    const entry = this.entries.get(previewProxyKeyOf(proxy.url));
    if (entry) this.touch(entry);
    const resolved = await this.resolveUrl(proxy, true, undefined);
    if (!resolved || this.disposed) return null;
    return this.urlSourceOf(source, proxy, resolved);
  }

  /** 播放开始、页面隐藏、源集合变化或编辑器关闭：中止整包读取。 */
  cancelLoads(): void {
    this.queue.splice(0);
    this.queued.clear();
    for (const entry of this.entries.values()) {
      if (entry.state !== "loading") continue;
      entry.controller?.abort();
      entry.controller = null;
      entry.state = "idle";
    }
  }

  /** 源集合变化：释放已离开文档的短代理 Blob 与在途读取。 */
  retainSources(sourceKeys: ReadonlySet<string>): void {
    for (const entry of [...this.entries.values()]) {
      if (sourceKeys.has(entry.sourceKey)) continue;
      this.remove(entry);
    }
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      const task = this.queue[index]!;
      if (sourceKeys.has(task.sourceKey)) continue;
      this.queue.splice(index, 1);
      this.queued.delete(previewProxyKeyOf(task.proxy.url));
    }
  }

  /** pin 当前会话使用的代理，避免 LRU 淘汰在途画面所需 Blob。 */
  pin(proxy: PreviewProxyDescriptor): void {
    this.pinned.add(previewProxyKeyOf(proxy.url));
  }

  unpin(proxy: PreviewProxyDescriptor): void {
    this.pinned.delete(previewProxyKeyOf(proxy.url));
  }

  /** 代理解码失败：释放该 URL 的 Blob，后续选择由状态层回退原源。 */
  drop(proxy: PreviewProxyDescriptor): void {
    const entry = this.entries.get(previewProxyKeyOf(proxy.url));
    if (entry) this.remove(entry);
    this.stats?.increment("preview.proxy.blob.evict");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelLoads();
    for (const entry of [...this.entries.values()]) this.remove(entry);
    this.entries.clear();
    this.urls.clear();
    this.urlRevisions.clear();
    this.pinned.clear();
    this.totalBytes = 0;
    this.stats?.gauge("preview.proxy.blob.bytes", 0);
  }

  private entryFor(
    source: PreviewProxySourceRef,
    proxy: PreviewProxyDescriptor,
  ): CacheEntry {
    const proxyKey = previewProxyKeyOf(proxy.url);
    const existing = this.entries.get(proxyKey);
    if (existing) {
      // 同一代理 URL 被不同片段引用时，保持逻辑源键与会话变体稳定。
      return existing;
    }
    const entry: CacheEntry = {
      proxyKey,
      proxy,
      sourceKey: source.src,
      state: "idle",
      blob: null,
      bytes: 0,
      lastUsed: this.sequence++,
      controller: null,
    };
    this.entries.set(proxyKey, entry);
    this.evict();
    return entry;
  }

  private touch(entry: CacheEntry): void {
    entry.lastUsed = this.sequence++;
  }

  private warm(source: PreviewProxySourceRef, proxy: PreviewProxyDescriptor): void {
    if (this.disposed) return;
    const proxyKey = previewProxyKeyOf(proxy.url);
    const entry = this.entries.get(proxyKey);
    if (!entry || entry.state !== "idle") return;
    if (this.queued.has(proxyKey)) return;
    this.queued.add(proxyKey);
    this.queue.push({ sourceKey: source.src, proxy });
    this.pump();
  }

  private pump(): void {
    while (
      !this.disposed
      && this.activeLoads < this.maxParallelLoads
      && this.queue.length > 0
    ) {
      const task = this.queue.shift()!;
      const proxyKey = previewProxyKeyOf(task.proxy.url);
      this.queued.delete(proxyKey);
      const entry = this.entries.get(proxyKey);
      if (!entry || entry.state !== "idle") continue;
      this.activeLoads += 1;
      void this.load(entry).finally(() => {
        this.activeLoads = Math.max(0, this.activeLoads - 1);
        this.pump();
      });
    }
  }

  private async load(entry: CacheEntry): Promise<void> {
    const controller = new AbortController();
    entry.controller = controller;
    entry.state = "loading";
    try {
      const resolved = await this.resolveUrl(entry.proxy, false, controller.signal);
      if (controller.signal.aborted || this.disposed) return;
      if (!resolved) {
        entry.state = "failed";
        this.stats?.increment("preview.proxy.blob.loadFailed");
        return;
      }
      this.stats?.increment("preview.proxy.blob.load");
      const response = await this.fetcher(resolved.url, {
        credentials: credentialsForDelivery(resolved.delivery),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`proxy fetch failed: ${response.status}`);
      const length = contentLengthOf(response);
      if (length !== null && length > this.maxBlobBytes) {
        await response.body?.cancel().catch(() => undefined);
        this.markRange(entry);
        return;
      }
      const blob = await readCappedBlob(response, this.maxBlobBytes, controller.signal);
      if (!blob) {
        this.markRange(entry);
        return;
      }
      if (controller.signal.aborted || this.disposed) return;
      entry.blob = blob;
      entry.bytes = blob.size;
      entry.state = "ready";
      this.totalBytes += blob.size;
      this.stats?.increment("preview.proxy.blob.bytes", blob.size);
      this.stats?.gauge("preview.proxy.blob.bytes", this.totalBytes);
      this.evict();
    } catch (error) {
      if (controller.signal.aborted || this.disposed || isAbortError(error)) {
        if (entry.state === "loading") entry.state = "idle";
        return;
      }
      entry.state = "failed";
      this.stats?.increment("preview.proxy.blob.loadFailed");
    } finally {
      if (entry.controller === controller) entry.controller = null;
      if (entry.state === "loading") entry.state = "idle";
    }
  }

  private markRange(entry: CacheEntry): void {
    entry.state = "range";
    this.stats?.increment("preview.proxy.blob.overLimit");
  }

  private urlSourceOf(
    source: PreviewProxySourceRef,
    proxy: PreviewProxyDescriptor,
    resolved: UrlResolution,
  ): ResolvedUrlSource {
    return {
      type: "url",
      id: source.id,
      kind: "video",
      src: source.src,
      version: `${previewProxyVariantOf(proxy.url)}@url-${resolved.revision}`,
      url: resolved.url,
      delivery: resolved.delivery,
      credentials: credentialsForDelivery(resolved.delivery),
      profile: "playback",
    };
  }

  private resolveUrl(
    proxy: PreviewProxyDescriptor,
    forceRefresh: boolean,
    signal: AbortSignal | undefined,
  ): Promise<UrlResolution | null> {
    const key = previewProxyKeyOf(proxy.url);
    if (!forceRefresh) {
      const cached = this.urls.get(key);
      if (cached) return cached;
    }
    const revision = (this.urlRevisions.get(key) ?? 0) + 1;
    this.urlRevisions.set(key, revision);
    // 先挂 catch 再入缓存：并发调用共享同一个不抛错的 Promise；
    // 解析失败删除缓存，下一次进入重新描述一次（规则 2.6）。
    const task: Promise<UrlResolution | null> = resolveMediaUrlWithRetry(proxy.url, {
      ...(signal ? { signal } : {}),
      ...(forceRefresh ? { forceRefresh: true } : {}),
    }).then((resolved): UrlResolution => ({
      url: resolved.url,
      delivery: resolved.delivery,
      revision,
    })).catch(() => {
      if (this.urls.get(key) === task) this.urls.delete(key);
      return null;
    });
    this.urls.set(key, task);
    return task;
  }

  /** 释放该代理 Blob；若缓存仍被 pin 则只撤销读取状态，不破坏当前画面。 */
  private remove(entry: CacheEntry): void {
    entry.controller?.abort();
    entry.controller = null;
    if (entry.bytes > 0) {
      this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
      this.stats?.gauge("preview.proxy.blob.bytes", this.totalBytes);
    }
    entry.blob = null;
    entry.bytes = 0;
    entry.state = "idle";
    this.entries.delete(entry.proxyKey);
    this.pinned.delete(entry.proxyKey);
  }

  private evict(): void {
    const overflow = (): boolean => (
      this.totalBytes > this.cacheBytes || this.entries.size > this.maxEntries
    );
    if (!overflow()) return;
    const candidates = [...this.entries.values()]
      .filter((entry) => !this.pinned.has(entry.proxyKey))
      .sort((a, b) => a.lastUsed - b.lastUsed);
    for (const entry of candidates) {
      if (!overflow()) return;
      this.remove(entry);
      this.stats?.increment("preview.proxy.blob.evict");
    }
  }
}
