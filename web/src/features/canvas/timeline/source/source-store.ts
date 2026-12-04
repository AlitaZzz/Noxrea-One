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
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Promise<ResolvedTimelineSource>>();
  private sequence = 0;

  constructor(options: SourceStoreOptions = {}) {
    this.cache = options.cache;
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.maxCachedBlobs = Math.max(1, options.maxCachedBlobs ?? 12);
  }

  async acquire(
    key: TimelineMediaKey,
    options: SourceAcquireOptions = {},
  ): Promise<ResolvedTimelineSource> {
    const id = keyString(key);
    const existing = this.entries.get(id);
    if (existing) {
      existing.lastUsed = this.sequence++;
      if (!options.forceRefresh) return this.snapshot(existing);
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
    const entry = this.entries.get(keyString(key));
    if (entry) entry.pinned = pinned;
  }

  release(key: TimelineMediaKey): void {
    const id = keyString(key);
    const entry = this.entries.get(id);
    if (!entry || entry.pinned) return;
    this.entries.delete(id);
    void this.cache?.delete(id).catch(() => undefined);
  }

  dispose(): void {
    this.entries.clear();
    this.inFlight.clear();
  }

  private async load(
    key: TimelineMediaKey,
    id: string,
    options: SourceAcquireOptions,
  ): Promise<ResolvedTimelineSource> {
    try {
      const cached = await this.cache?.get(id, options.signal).catch(() => null);
      if (cached) {
        const entry: Entry = {
          id: `${key.kind}:${++this.sequence}`,
          key: id,
          blob: cached,
          version: key.version ?? "cached",
          lastUsed: this.sequence,
          pinned: false,
        };
        this.entries.set(id, entry);
        this.evict();
        return this.snapshot(entry);
      }

      const existing = this.entries.get(id);
      if (existing && !options.forceRefresh) return this.snapshot(existing);

      const resolved = await resolveMediaUrlWithRetry(key.src, {
        signal: options.signal,
        forceRefresh: options.forceRefresh,
      });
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
        pinned: false,
      };
      this.entries.set(id, entry);
      void this.cache?.put(id, blob).catch(() => undefined);
      this.evict();
      return this.snapshot(entry);
    } catch (error) {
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
    if (this.entries.size <= this.maxCachedBlobs) return;
    const candidates = [...this.entries.values()]
      .filter((entry) => !entry.pinned)
      .sort((a, b) => a.lastUsed - b.lastUsed);
    for (const entry of candidates.slice(0, this.entries.size - this.maxCachedBlobs)) {
      this.entries.delete(entry.key);
      void this.cache?.delete(entry.key).catch(() => undefined);
    }
  }
}

export function sourceKeyOf(
  kind: TimelineMediaKey["kind"],
  src: string,
  version?: string,
): TimelineMediaKey {
  return { kind, src, version };
}
