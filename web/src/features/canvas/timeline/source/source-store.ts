/**
 * SourceStore：把受管远程源收敛成稳定 Blob。
 *
 * - 内存只保存 Blob 与 pin 状态；跨会话副本由调用方提供的 cache adapter 负责。
 * - 地址解析、凭据与 fetch 只在 acquire 中发生；下游不再接触远程 URL。
 */
import {
  credentialsForDelivery,
  isAbortError,
  resolveMediaUrlWithRetry,
} from "@/lib/file-access";

import type { MediaStats } from "../frame-service/media-stats";
import {
  type ResolvedTimelineSource,
  type SourceAcquireOptions,
  SourceError,
  type TimelineMediaKey,
} from "./types";

export interface SourceCacheAdapter {
  get(key: string, signal?: AbortSignal): Promise<Blob | null>;
  put(key: string, blob: Blob): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface SourceStoreOptions {
  readonly cache?: SourceCacheAdapter;
  readonly maxCachedBlobs?: number;
  readonly fetcher?: typeof fetch;
  readonly stats?: MediaStats;
}

interface Entry {
  readonly id: string;
  readonly key: string;
  readonly blob: Blob;
  readonly version: string;
  delivery?: string;
  resolvedUrl?: string;
  pinned: boolean;
  lastUsed: number;
}

function keyString(key: TimelineMediaKey): string {
  return `${key.kind}|${key.src}|${key.version ?? "current"}`;
}

export class SourceStore {
  private readonly cache: SourceCacheAdapter | undefined;
  private readonly fetcher: typeof fetch;
  private readonly maxCachedBlobs: number;
  private readonly stats: MediaStats | undefined;
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Promise<ResolvedTimelineSource>>();
  /** 加载前即可登记的 pin；条目建立时生效。 */
  private readonly pins = new Set<string>();
  private sequence = 0;

  constructor(options: SourceStoreOptions = {}) {
    this.cache = options.cache;
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.maxCachedBlobs = Math.max(1, options.maxCachedBlobs ?? 12);
    this.stats = options.stats;
  }

  async acquire(
    key: TimelineMediaKey,
    options: SourceAcquireOptions = {},
  ): Promise<ResolvedTimelineSource> {
    const id = keyString(key);
    const existing = this.entries.get(id);
    if (existing) {
      existing.lastUsed = this.sequence++;
      if (!options.forceRefresh) {
        this.stats?.increment("source.memoryHit");
        return this.snapshot(existing);
      }
    }

    const pending = this.inFlight.get(id);
    if (pending && !options.forceRefresh) return pending;

    const task = this.load(key, id, options).finally(() => {
      if (this.inFlight.get(id) === task) this.inFlight.delete(id);
    });
    this.inFlight.set(id, task);
    return task;
  }

  pin(key: TimelineMediaKey, pinned = true): void {
    const id = keyString(key);
    if (pinned) this.pins.add(id);
    else this.pins.delete(id);
    const entry = this.entries.get(id);
    if (entry) entry.pinned = pinned;
  }

  /**
   * 整体替换 pin 集合：近播放头素材 pin 住，离开窗口后恢复 LRU。
   * 未加载的源也会记录，避免刚加载就被其它源挤出。
   */
  setPinned(keys: Iterable<TimelineMediaKey>): void {
    const next = new Set([...keys].map(keyString));
    for (const id of [...this.pins]) {
      if (next.has(id)) continue;
      this.pins.delete(id);
      const entry = this.entries.get(id);
      if (entry) entry.pinned = false;
    }
    for (const id of next) {
      this.pins.add(id);
      const entry = this.entries.get(id);
      if (entry) entry.pinned = true;
    }
    this.evict();
  }

  release(key: TimelineMediaKey): void {
    const id = keyString(key);
    const entry = this.entries.get(id);
    if (!entry || entry.pinned || this.pins.has(id)) return;
    this.entries.delete(id);
    void this.cache?.delete(id).catch(() => undefined);
  }

  dispose(): void {
    this.entries.clear();
    this.inFlight.clear();
    this.pins.clear();
  }

  private async load(
    key: TimelineMediaKey,
    id: string,
    options: SourceAcquireOptions,
  ): Promise<ResolvedTimelineSource> {
    try {
      const cached = await this.cache?.get(id, options.signal).catch(() => null);
      if (cached) {
        this.stats?.increment("source.cacheHit");
        const entry: Entry = {
          id: `${key.kind}:${++this.sequence}`,
          key: id,
          blob: cached,
          version: key.version ?? "cached",
          lastUsed: this.sequence,
          pinned: this.pins.has(id),
        };
        this.entries.set(id, entry);
        this.evict();
        return this.snapshot(entry);
      }

      if (this.cache) this.stats?.increment("source.cacheMiss");
      const existing = this.entries.get(id);
      if (existing && !options.forceRefresh) return this.snapshot(existing);

      this.stats?.increment("source.resolve");
      const resolved = await resolveMediaUrlWithRetry(key.src, {
        signal: options.signal,
        forceRefresh: options.forceRefresh,
      });
      this.stats?.increment("source.fetch");
      const response = await this.fetcher(resolved.url, {
        credentials: credentialsForDelivery(resolved.delivery),
        signal: options.signal,
      });
      if (!response.ok) {
        throw new SourceError("network", `source fetch failed: ${response.status}`);
      }
      const blob = await response.blob();
      const entry: Entry = {
        id: `${key.kind}:${++this.sequence}`,
        key: id,
        blob,
        version: key.version ?? resolved.url,
        delivery: resolved.delivery,
        resolvedUrl: resolved.url,
        lastUsed: this.sequence,
        pinned: this.pins.has(id),
      };
      this.entries.set(id, entry);
      void this.cache?.put(id, blob).catch(() => undefined);
      this.evict();
      return this.snapshot(entry);
    } catch (error) {
      this.stats?.increment("source.fail");
      if (isAbortError(error)) throw new SourceError("aborted", "source acquire aborted", { cause: error });
      if (error instanceof SourceError) throw error;
      throw new SourceError("descriptor", "source acquire failed", { cause: error });
    }
  }

  private snapshot(entry: Entry): ResolvedTimelineSource {
    return {
      id: entry.id,
      kind: entry.key.split("|")[0] as ResolvedTimelineSource["kind"],
      src: entry.key.split("|").slice(1, -1).join("|"),
      version: entry.version,
      blob: entry.blob,
      delivery: entry.delivery as ResolvedTimelineSource["delivery"],
      resolvedUrl: entry.resolvedUrl,
    };
  }

  private evict(): void {
    let overflow = this.entries.size - this.maxCachedBlobs;
    if (overflow <= 0) return;
    const byAge = [...this.entries.values()].sort((a, b) => a.lastUsed - b.lastUsed);
    // 先淘汰未 pin 的旧条目；近播放头窗口的源优先保留。
    for (const entry of byAge) {
      if (overflow <= 0) break;
      if (entry.pinned || this.pins.has(entry.key)) continue;
      this.removeEntry(entry);
      overflow -= 1;
    }
    // 极端情况（播放头窗口内源数超过上限）仍必须遵守缓存上限，退化为 pin 条目 LRU。
    for (const entry of byAge) {
      if (overflow <= 0) break;
      if (!this.entries.has(entry.key)) continue;
      this.removeEntry(entry);
      overflow -= 1;
    }
  }

  private removeEntry(entry: Entry): void {
    this.entries.delete(entry.key);
    this.stats?.increment("source.evict");
    void this.cache?.delete(entry.key).catch(() => undefined);
  }
}

export function sourceKeyOf(
  kind: TimelineMediaKey["kind"],
  src: string,
  version?: string,
): TimelineMediaKey {
  return { kind, src, version };
}
