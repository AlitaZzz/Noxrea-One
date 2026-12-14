/**
 * 编辑器级共享代理媒体缓存（timeline-preview-proxy.md 规则 3 / 5；
 * timeline-proxy-first-media.md 规则 7）。
 *
 * - 短代理（时长 ≤ 120s 且整包 ≤ 32 MiB）在后台完整 GET 一次，成功后在编辑器内
 *   以 Blob 解码；预览、波形、胶片条共享同一份 Blob，不复制字节。
 * - 长代理与超限代理不做整包读取，只提供解析后的 UrlSource 描述。
 * - 缓存按逻辑代理 URL（含配方摘要）计，按字节 LRU、最多 4 个源；Blob 只存在
 *   于编辑器内存，不写 IndexedDB / Cache Storage。
 * - 本模块不决定编辑源；代理/手动降级由状态层给出，失败不回退原源。
 * - 整包读取只是短代理优化：解析、网络或非 2xx 失败只放弃 Blob 路径并回退
 *   Range，不把源判为失败；源失败由实际读取/解码的消费方上报状态层。
 */
import {
  credentialsForDelivery,
  isAbortError,
  resolveMediaUrlWithRetry,
} from "@/lib/file-access";

import type { MediaStats } from "../frame-service/media-stats";
import type { ResolvedBlobSource, ResolvedUrlSource } from "./types";

export const PROXY_MEDIA_FULL_MAX_SECONDS = 120;
export const PROXY_MEDIA_BLOB_MAX_BYTES = 32 * 1024 * 1024;
const PROXY_MEDIA_BLOB_CACHE_BYTES = 96 * 1024 * 1024;
const PROXY_MEDIA_BLOB_MAX_ENTRIES = 4;
const PROXY_MEDIA_PARALLEL_LOADS = 2;

/** 代理状态查询结果；ready 时才携带可用的代理描述。 */
export type ProxyMediaStatus = "unknown" | "pending" | "ready" | "failed" | "request-failed";

export interface ProxyMediaDescriptor {
  readonly url: string;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number | null;
}

/**
 * 编辑期单一编辑源：
 * - `proxy`：代理就绪且可用，正常编辑路径只读它；
 * - `original`：用户显式手动降级后的原源；
 * - `unavailable`：代理未就绪/失败，消费方显示占位，不读原源。
 */
export type ProxyEditSource =
  | { readonly kind: "proxy"; readonly proxy: ProxyMediaDescriptor }
  | { readonly kind: "original" }
  | { readonly kind: "unavailable"; readonly status: ProxyMediaStatus };

/**
 * 共享代理状态的最小端口：由编辑器挂载级 TimelineProxySources 实现。
 * 预览只读取状态并持有请求窗口；不复制状态查询或轮询。
 */
export interface ProxyMediaStatusProvider {
  /** 当前编辑源：代理 / 手动降级原源 / 占位。 */
  editSourceOf(sourceKey: string): ProxyEditSource;
  /** 暂停态预览作为请求用户持有该源；释放后若没有其它用户则停止轮询。 */
  retainPreviewRequest(sourceKey: string): () => void;
  /** 播放窗口作为请求用户持有该源；与预览窗口分开计数。 */
  retainPlaybackRequest(sourceKey: string): () => void;
  /** 状态/手动降级变化；引擎据此替换占位或刷新音频。 */
  subscribeChanges?(listener: () => void): () => void;
  /** 代理读取/解码失败：标记失败并显示占位，不回退原源。 */
  reportSourceFailure(proxyUrl: string): void;
}

export interface ProxyMediaSourceRef {
  readonly id: string;
  readonly src: string;
}

export interface ProxyMediaCacheOptions {
  readonly stats?: MediaStats;
  readonly fetcher?: typeof fetch;
  readonly maxFullSeconds?: number;
  readonly maxBlobBytes?: number;
  readonly cacheBytes?: number;
  readonly maxEntries?: number;
  readonly maxParallelLoads?: number;
}

type CacheState = "idle" | "loading" | "ready" | "range";

interface CacheEntry {
  readonly proxyKey: string;
  readonly proxy: ProxyMediaDescriptor;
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
  readonly proxy: ProxyMediaDescriptor;
}

const BLOB_TYPE_FALLBACK = "video/mp4";

/**
 * 代理逻辑键：去掉临时签名 query/hash，保留 origin + pathname。
 * 路径中的配方摘要因此成为缓存与会话变体的稳定身份。
 */
export function proxyMediaKeyOf(url: string): string {
  try {
    const base = typeof window === "undefined" ? "http://localhost" : window.location.href;
    const parsed = new URL(url, base);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/, 1)[0] ?? url;
  }
}

export function proxyMediaVariantOf(url: string): `proxy:${string}` {
  return `proxy:${proxyMediaKeyOf(url)}`;
}

function isShortProxy(
  proxy: ProxyMediaDescriptor,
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

/** 代理 401/403/404：由源解析层强制重描述一次（规则 3.4）。 */
function needsAuthRefresh(status: number): boolean {
  return status === 401 || status === 403 || status === 404;
}

function blobOfBytes(chunks: readonly Uint8Array[], type: string): Blob {
  // Uint8Array 的底层 ArrayBuffer 可能带 SharedArrayBuffer 类型；Blob 只接收
  // 普通 ArrayBuffer 视图，逐块复制成本仅在短代理整包读取成功时发生一次。
  return new Blob(chunks.map((chunk) => new Uint8Array(chunk)), { type });
}

/**
 * 等待共享解析，同时尊重调用方取消：中止只结束本次等待，不取消共享描述。
 * 单飞任务的生命周期属于缓存与会话，不属于某一个消费者；否则一个消费者
 * （如整包预取的 `cancelLoads`）的取消会把同一代理的解析从其它消费者手里抽走。
 */
function waitWithSignal<T>(task: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return task;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onAbort = (): void => resolve(null);
    signal.addEventListener("abort", onAbort, { once: true });
    void task.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve(null);
      },
    );
  });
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

export class ProxyMediaCache {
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

  constructor(options: ProxyMediaCacheOptions = {}) {
    this.stats = options.stats;
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.maxFullSeconds = options.maxFullSeconds ?? PROXY_MEDIA_FULL_MAX_SECONDS;
    this.maxBlobBytes = options.maxBlobBytes ?? PROXY_MEDIA_BLOB_MAX_BYTES;
    this.cacheBytes = options.cacheBytes ?? PROXY_MEDIA_BLOB_CACHE_BYTES;
    this.maxEntries = Math.max(1, options.maxEntries ?? PROXY_MEDIA_BLOB_MAX_ENTRIES);
    this.maxParallelLoads = Math.max(
      1,
      options.maxParallelLoads ?? PROXY_MEDIA_PARALLEL_LOADS,
    );
  }

  /** 逻辑代理 URL 对应的已就绪 Blob；不存在时为 null（不触发读取）。 */
  blobFor(url: string): Blob | null {
    return this.entries.get(proxyMediaKeyOf(url))?.blob ?? null;
  }

  /** 短代理整包是否已就绪；用于同一代理变体内 Range 句柄升级为 Blob 句柄（规则 3.2）。 */
  hasBlob(proxy: ProxyMediaDescriptor): boolean {
    return this.entries.get(proxyMediaKeyOf(proxy.url))?.blob != null;
  }

  /**
   * 解析代理源。短代理 Blob 已就绪时直接返回 Blob；否则返回代理 Range 描述，
   * 并在后台启动（或复用）整包读取。整包读取失败只回退 Range；返回 null 表示
   * 源地址解析失败、已释放或调用方取消，由消费方按自身信号区分取消与失败。
   */
  async sourceFor(
    source: ProxyMediaSourceRef,
    proxy: ProxyMediaDescriptor,
    signal?: AbortSignal,
  ): Promise<ResolvedBlobSource | ResolvedUrlSource | null> {
    if (this.disposed || signal?.aborted) return null;
    const short = isShortProxy(proxy, this.maxFullSeconds);
    // 长代理不建立 Blob 条目，避免没有字节的条目占用 LRU 名额。
    const entry = short
      ? this.entries.get(proxyMediaKeyOf(proxy.url)) ?? this.entryFor(source, proxy)
      : this.entries.get(proxyMediaKeyOf(proxy.url)) ?? null;
    if (entry) {
      this.touch(entry);
      if (entry.blob) {
        this.stats?.increment("media.proxy.blob.hit");
        return {
          type: "blob",
          id: source.id,
          kind: "video",
          src: source.src,
          version: proxyMediaVariantOf(proxy.url),
          blob: entry.blob,
        };
      }
      if (short && entry.state !== "range") this.warm(source, proxy);
    }
    const resolved = await waitWithSignal(this.resolveUrl(proxy, false), signal);
    if (signal?.aborted || !resolved || this.disposed) return null;
    return this.urlSourceOf(source, proxy, resolved);
  }

  /**
   * 请求窗口内的短代理预热：只启动整包读取，不建立解码会话。
   * 长代理不预热（规则 5.1）；整包读取失败或超限的条目本次挂载不再重试。
   */
  prepare(source: ProxyMediaSourceRef, proxy: ProxyMediaDescriptor): void {
    if (this.disposed) return;
    if (!isShortProxy(proxy, this.maxFullSeconds)) return;
    const entry = this.entryFor(source, proxy);
    this.touch(entry);
    if (entry.state !== "range") this.warm(source, proxy);
  }

  /** 401/403/404 后由消费方强制重描述一次，返回新的签名代次描述。 */
  async refresh(
    source: ProxyMediaSourceRef,
    proxy: ProxyMediaDescriptor,
  ): Promise<ResolvedUrlSource | null> {
    const entry = this.entries.get(proxyMediaKeyOf(proxy.url));
    if (entry) this.touch(entry);
    const resolved = await this.resolveUrl(proxy, true);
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
      this.queued.delete(proxyMediaKeyOf(task.proxy.url));
    }
  }

  /** pin 当前会话使用的代理，避免 LRU 淘汰在途画面所需 Blob。 */
  pin(proxy: ProxyMediaDescriptor): void {
    this.pinned.add(proxyMediaKeyOf(proxy.url));
  }

  unpin(proxy: ProxyMediaDescriptor): void {
    this.pinned.delete(proxyMediaKeyOf(proxy.url));
  }

  /** 代理解码失败：释放该 URL 的 Blob，后续由状态层标记失败并显示占位。 */
  drop(proxy: ProxyMediaDescriptor): void {
    const entry = this.entries.get(proxyMediaKeyOf(proxy.url));
    if (!entry) return;
    this.remove(entry);
    this.stats?.increment("media.proxy.blob.evict");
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
    this.stats?.gauge("media.proxy.blob.bytes", 0);
  }

  private entryFor(
    source: ProxyMediaSourceRef,
    proxy: ProxyMediaDescriptor,
  ): CacheEntry {
    const proxyKey = proxyMediaKeyOf(proxy.url);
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

  /**
   * 页面隐藏期间不启动短代理整包读取（timeline-preview-proxy.md 规则 3.4 / 5.3）。
   * 状态层的请求暂停由 `TimelineProxySources` 负责；这里兜住波形解析等直接调用
   * `prepare`/`sourceFor` 的路径，恢复可见后由状态层再次 prepare。
   */
  private get pageHidden(): boolean {
    return typeof document !== "undefined" && document.visibilityState === "hidden";
  }

  private warm(source: ProxyMediaSourceRef, proxy: ProxyMediaDescriptor): void {
    if (this.disposed || this.pageHidden) return;
    const proxyKey = proxyMediaKeyOf(proxy.url);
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
      const proxyKey = proxyMediaKeyOf(task.proxy.url);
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
      const resolved = await this.resolveUrl(entry.proxy, false);
      if (controller.signal.aborted || this.disposed) return;
      if (!resolved) {
        this.abandonFullLoad(entry);
        return;
      }
      this.stats?.increment("media.proxy.blob.load");
      let response = await this.fetcher(resolved.url, {
        credentials: credentialsForDelivery(resolved.delivery),
        signal: controller.signal,
      });
      // 代理 401/403/404：先由源解析层强制重描述一次，再用新一代签名重读；
      // 仍失败只放弃整包预取并回退 Range（规则 3.4）。
      if (needsAuthRefresh(response.status) && !controller.signal.aborted) {
        this.stats?.increment("source.authRefresh");
        // 第一次响应不再使用：先释放连接，再发起新一代签名请求
        await response.body?.cancel().catch(() => undefined);
        const refreshed = await this.resolveUrl(entry.proxy, true);
        if (controller.signal.aborted || this.disposed) return;
        if (!refreshed) {
          this.stats?.increment("source.authRefreshFail");
          this.abandonFullLoad(entry);
          return;
        }
        response = await this.fetcher(refreshed.url, {
          credentials: credentialsForDelivery(refreshed.delivery),
          signal: controller.signal,
        });
      }
      if (!response.ok) {
        if (needsAuthRefresh(response.status)) this.stats?.increment("source.authRefreshFail");
        throw new Error(`proxy fetch failed: ${response.status}`);
      }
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
      this.stats?.increment("media.proxy.blob.bytes", blob.size);
      this.stats?.gauge("media.proxy.blob.bytes", this.totalBytes);
      this.evict();
    } catch (error) {
      if (controller.signal.aborted || this.disposed || isAbortError(error)) {
        if (entry.state === "loading") entry.state = "idle";
        return;
      }
      this.abandonFullLoad(entry);
    } finally {
      if (entry.controller === controller) entry.controller = null;
      if (entry.state === "loading") entry.state = "idle";
    }
  }

  /**
   * 整包预取失败：放弃 Blob 路径并回退 Range，本次挂载不再重试整包读取。
   * 预取只是优化，源是否失败由实际读取/解码的消费方上报，缓存层不终态判死。
   */
  private abandonFullLoad(entry: CacheEntry): void {
    entry.state = "range";
    this.stats?.increment("media.proxy.blob.loadFailed");
  }

  private markRange(entry: CacheEntry): void {
    entry.state = "range";
    this.stats?.increment("media.proxy.blob.overLimit");
  }

  private urlSourceOf(
    source: ProxyMediaSourceRef,
    proxy: ProxyMediaDescriptor,
    resolved: UrlResolution,
  ): ResolvedUrlSource {
    return {
      type: "url",
      id: source.id,
      kind: "video",
      src: source.src,
      version: `${proxyMediaVariantOf(proxy.url)}@url-${resolved.revision}`,
      url: resolved.url,
      delivery: resolved.delivery,
      credentials: credentialsForDelivery(resolved.delivery),
      profile: "playback",
    };
  }

  private resolveUrl(
    proxy: ProxyMediaDescriptor,
    forceRefresh: boolean,
  ): Promise<UrlResolution | null> {
    const key = proxyMediaKeyOf(proxy.url);
    if (!forceRefresh) {
      const cached = this.urls.get(key);
      if (cached) return cached;
    }
    const revision = (this.urlRevisions.get(key) ?? 0) + 1;
    this.urlRevisions.set(key, revision);
    const describe = (force: boolean): Promise<UrlResolution> => (
      resolveMediaUrlWithRetry(proxy.url, force ? { forceRefresh: true } : {}).then(
        (resolved): UrlResolution => ({
          url: resolved.url,
          delivery: resolved.delivery,
          revision,
        }),
      )
    );
    // 先挂 catch 再入缓存：并发调用共享同一个不抛错的 Promise；
    // 解析失败删除缓存，下一次进入重新描述一次（规则 2.6）。
    const task: Promise<UrlResolution | null> = describe(forceRefresh).catch((error) => {
      // 共享解析不携带任何消费者的取消信号，因此 AbortError 只会来自会话切换。
      // 取消不是源失败（file-access/abort.ts）：在新作用域重新描述一次，避免
      // 消费方把仍然可用的代理判为解码失败并锁存。
      if (this.disposed || !isAbortError(error)) {
        if (this.urls.get(key) === task) this.urls.delete(key);
        return null;
      }
      this.stats?.increment("source.sessionRetry");
      return describe(true).catch(() => {
        if (this.urls.get(key) === task) this.urls.delete(key);
        return null;
      });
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
      this.stats?.gauge("media.proxy.blob.bytes", this.totalBytes);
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
      this.stats?.increment("media.proxy.blob.evict");
    }
  }
}
