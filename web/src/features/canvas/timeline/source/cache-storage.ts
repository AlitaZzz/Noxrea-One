/**
 * SourceStore 的 Cache Storage 适配器：跨会话保留受管素材字节。
 *
 * 缓存条目 URL 自带 lastUsed/size 元数据，LRU 与字节上限通过列举
 * Cache.keys() 维护，不依赖单独的 manifest（避免多标签页写回覆盖）。
 * 缓存不存在或不可写时由 SourceStore 降级为内存 Blob。
 */
import { throwIfAborted } from "@/lib/file-access/abort";

import type { SourceCacheAdapter } from "./source-store";

const CACHE_PREFIX = "https://leosa.invalid/timeline-source/";
const DEFAULT_CACHE_NAME = "leosa-timeline-source-v1";

export interface CacheStorageSourceCacheOptions {
  readonly cacheName?: string;
  readonly maxEntries?: number;
  readonly maxBytes?: number;
  /** 测试注入；默认读取 globalThis.caches */
  readonly cacheStorage?: CacheStorage;
  readonly now?: () => number;
}

interface CacheEntryMeta {
  readonly url: string;
  readonly key: string;
  readonly lastUsed: number;
  readonly size: number;
}

export class CacheStorageSourceCache implements SourceCacheAdapter {
  private readonly cacheName: string;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly cacheStorage: CacheStorage | undefined;
  private readonly now: () => number;
  private cachePromise: Promise<Cache | null> | null = null;

  constructor(options: CacheStorageSourceCacheOptions = {}) {
    this.cacheName = options.cacheName ?? DEFAULT_CACHE_NAME;
    this.maxEntries = Math.max(1, options.maxEntries ?? 12);
    this.maxBytes = Math.max(1, options.maxBytes ?? 512 * 1024 * 1024);
    this.cacheStorage = options.cacheStorage
      ?? (typeof globalThis.caches === "undefined" ? undefined : globalThis.caches);
    this.now = options.now ?? Date.now;
  }

  async get(key: string, signal?: AbortSignal): Promise<Blob | null> {
    throwIfAborted(signal);
    const cache = await this.open();
    if (!cache) return null;
    const entries = (await this.list(cache)).filter((entry) => entry.key === key);
    if (entries.length === 0) return null;
    const entry = entries.sort((a, b) => b.lastUsed - a.lastUsed)[0]!;
    const response = await cache.match(entry.url);
    if (!response) return null;
    const blob = await response.blob();
    throwIfAborted(signal);
    // LRU 元数据刷新失败（如配额不足）不得让已读出的缓存字节作废。
    await this.touch(cache, key, blob, entry.url).catch(() => undefined);
    return blob;
  }

  async put(key: string, blob: Blob): Promise<void> {
    const cache = await this.open();
    if (!cache) return;
    await this.deleteKey(cache, key);
    const url = entryUrl(key, this.now(), blob.size);
    await cache.put(url, new Response(blob));
    await this.evict(cache);
  }

  async delete(key: string): Promise<void> {
    const cache = await this.open();
    if (!cache) return;
    await this.deleteKey(cache, key);
  }

  private open(): Promise<Cache | null> {
    if (!this.cacheStorage) return Promise.resolve(null);
    if (!this.cachePromise) {
      // 打开失败保持失败态，调用方按缓存写入失败降级为内存 Blob。
      this.cachePromise = this.cacheStorage.open(this.cacheName).catch(() => null);
    }
    return this.cachePromise;
  }

  private async list(cache: Cache): Promise<CacheEntryMeta[]> {
    const requests = await cache.keys();
    const entries: CacheEntryMeta[] = [];
    for (const request of requests) {
      const parsed = parseEntryUrl(request.url);
      if (parsed) entries.push(parsed);
    }
    return entries;
  }

  private async touch(
    cache: Cache,
    key: string,
    blob: Blob,
    previousUrl: string,
  ): Promise<void> {
    const url = entryUrl(key, this.now(), blob.size);
    if (url === previousUrl) return;
    await cache.put(url, new Response(blob));
    await cache.delete(previousUrl);
    await this.evict(cache);
  }

  private async deleteKey(cache: Cache, key: string): Promise<void> {
    const entries = (await this.list(cache)).filter((entry) => entry.key === key);
    await Promise.all(entries.map((entry) => cache.delete(entry.url)));
  }

  private async evict(cache: Cache): Promise<void> {
    const entries = await this.list(cache);
    entries.sort((a, b) => a.lastUsed - b.lastUsed);
    let count = entries.length;
    let bytes = entries.reduce((total, entry) => total + entry.size, 0);
    for (const entry of entries) {
      if (count <= this.maxEntries && bytes <= this.maxBytes) break;
      await cache.delete(entry.url);
      count -= 1;
      bytes -= entry.size;
    }
  }
}

function entryUrl(key: string, lastUsed: number, size: number): string {
  return `${CACHE_PREFIX}${lastUsed.toString(36)}.${size.toString(36)}/${encodeURIComponent(key)}`;
}

function parseEntryUrl(url: string): CacheEntryMeta | null {
  if (!url.startsWith(CACHE_PREFIX)) return null;
  const rest = url.slice(CACHE_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const meta = rest.slice(0, slash).split(".");
  if (meta.length !== 2) return null;
  const lastUsed = Number.parseInt(meta[0]!, 36);
  const size = Number.parseInt(meta[1]!, 36);
  if (!Number.isFinite(lastUsed) || !Number.isFinite(size)) return null;
  let key: string;
  try {
    key = decodeURIComponent(rest.slice(slash + 1));
  } catch {
    // 畸形百分号编码的缓存条目视为无效条目，不阻断其余条目的列举与淘汰
    return null;
  }
  return { url, key, lastUsed, size };
}
