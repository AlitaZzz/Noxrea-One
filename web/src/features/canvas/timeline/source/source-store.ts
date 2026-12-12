/**
 * SourceStore：把逻辑时间线源解析为本地 Blob 或远端源描述。
 *
 * - 远端源只解析地址 / 分发形态 / 版本，不在主线程物化整包字节（规则 1.1）；
 *   消费方用 `UrlSource` 按 HTTP Range 读取。
 * - 本地 `blob:` / `data:` 仍物化为 Blob，跨会话副本由调用方提供的 cache adapter 负责。
 * - 地址解析、凭据与签名刷新只在 acquire / describe 中发生；下游不接触远程 URL 描述接口。
 * - 单飞、pin / LRU 与取消对 Blob 条目和源描述条目同时生效。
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
  type TimelineMediaKind,
  type TimelinePlayableSource,
  type TimelineSourceDescriptor,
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

interface BlobEntry {
  readonly type: "blob";
  readonly id: string;
  readonly key: string;
  readonly blob: Blob;
  readonly version: string;
  pinned: boolean;
  lastUsed: number;
}

interface UrlEntry {
  readonly type: "url";
  readonly key: string;
  readonly descriptor: TimelineSourceDescriptor;
  /** 本次运行内的描述代次；同一逻辑源每次重新解析递增 */
  readonly revision: number;
  pinned: boolean;
  lastUsed: number;
}

type Entry = BlobEntry | UrlEntry;

/** 远端源描述条目很小；上限比 Blob 缓存宽松 */
const DESCRIPTOR_LIMIT = 64;

function keyString(key: TimelineMediaKey): string {
  return `${key.kind}|${key.src}|${key.version ?? "current"}`;
}

function kindOfKey(key: string): TimelineMediaKind {
  return key.split("|")[0] as TimelineMediaKind;
}

function srcOfKey(key: string): string {
  return key.split("|").slice(1, -1).join("|");
}

function isRemoteUrl(url: string): boolean {
  return /^https?:/i.test(url);
}

export class SourceStore {
  private readonly cache: SourceCacheAdapter | undefined;
  private readonly fetcher: typeof fetch;
  private readonly maxCachedBlobs: number;
  private readonly stats: MediaStats | undefined;
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Promise<ResolvedTimelineSource>>();
  private readonly descriptorInFlight = new Map<string, Promise<UrlEntry | null>>();
  /** 加载前即可登记的 pin；条目建立时生效。 */
  private readonly pins = new Set<string>();
  private sequence = 0;
  private revisionSequence = 0;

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
    if (existing && !options.forceRefresh) {
      existing.lastUsed = this.sequence++;
      this.stats?.increment(existing.type === "url" ? "source.describeHit" : "source.memoryHit");
      return this.snapshot(existing);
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
    this.removeEntry(entry);
  }

  /**
   * 解析远端源描述（不读取字节）。本地 `blob:` / `data:` 返回 null，调用方继续
   * 使用 Blob 路径；`forceRefresh` 跳过缓存重新描述（401 / 403 / 404 后重试一次）。
   */
  async describe(
    key: TimelineMediaKey,
    options: SourceAcquireOptions = {},
  ): Promise<TimelineSourceDescriptor | null> {
    const entry = await this.describeEntry(key, keyString(key), options);
    return entry?.descriptor ?? null;
  }

  /**
   * 播放 / 音频源端口实现：远端只返回地址与凭据，由消费方 Range 读取；
   * 本地 `blob:` / `data:` 仍走 acquire 物化 Blob（规则 1.1）。
   */
  async open(
    key: TimelineMediaKey,
    options: SourceAcquireOptions = {},
  ): Promise<TimelinePlayableSource> {
    const source = await this.acquire(key, options);
    if (source.type === "blob") return { type: "blob", blob: source.blob };
    return { type: "url", url: source.url, credentials: source.credentials };
  }

  dispose(): void {
    this.entries.clear();
    this.inFlight.clear();
    this.descriptorInFlight.clear();
    this.pins.clear();
  }

  /**
   * 解析远端描述并缓存；本地地址返回 null，不建立条目。
   * 远端源不再进入 Cache Storage：旧版本遗留的整包缓存同时删除。
   */
  private async describeEntry(
    key: TimelineMediaKey,
    id: string,
    options: SourceAcquireOptions,
  ): Promise<UrlEntry | null> {
    const existing = this.entries.get(id);
    if (existing?.type === "url" && !options.forceRefresh) {
      existing.lastUsed = this.sequence++;
      this.stats?.increment("source.describeHit");
      return existing;
    }

    const pending = this.descriptorInFlight.get(id);
    if (pending && !options.forceRefresh) return pending;

    const task = this.resolveDescriptor(key, id, options).finally(() => {
      if (this.descriptorInFlight.get(id) === task) this.descriptorInFlight.delete(id);
    });
    this.descriptorInFlight.set(id, task);
    return task;
  }

  private async resolveDescriptor(
    key: TimelineMediaKey,
    id: string,
    options: SourceAcquireOptions,
  ): Promise<UrlEntry | null> {
    this.stats?.increment("source.describe");
    try {
      const resolved = await resolveMediaUrlWithRetry(key.src, {
        signal: options.signal,
        forceRefresh: options.forceRefresh,
      });
      // 只有可 Range 的远端地址走描述；本地 blob:/data: 由调用方使用 Blob 路径
      if (!isRemoteUrl(resolved.url)) return null;
      const entry: UrlEntry = {
        type: "url",
        key: id,
        descriptor: {
          kind: key.kind,
          src: key.src,
          // 版本只取显式值：签名轮换不改变逻辑源身份（规则 1.2）
          version: key.version ?? "current",
          url: resolved.url,
          delivery: resolved.delivery,
        },
        revision: ++this.revisionSequence,
        pinned: this.pins.has(id),
        lastUsed: this.sequence++,
      };
      this.entries.set(id, entry);
      // 远端源不得再物化整包；清掉旧版本可能留下的 Cache Storage 条目
      void this.cache?.delete(id).catch(() => undefined);
      this.evict();
      return entry;
    } catch (error) {
      this.stats?.increment("source.describeFail");
      if (isAbortError(error)) throw new SourceError("aborted", "source describe aborted", { cause: error });
      if (error instanceof SourceError) throw error;
      throw new SourceError("descriptor", "source describe failed", { cause: error });
    }
  }

  private async load(
    key: TimelineMediaKey,
    id: string,
    options: SourceAcquireOptions,
  ): Promise<ResolvedTimelineSource> {
    try {
      // 先解析远端描述：可 Range 的源到此结束，不读取任何媒体字节
      const descriptor = await this.describeEntry(key, id, options);
      if (descriptor) return this.snapshot(descriptor);

      const cached = await this.cache?.get(id, options.signal).catch(() => null);
      if (cached) {
        this.stats?.increment("source.cacheHit");
        const entry: BlobEntry = {
          type: "blob",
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
      if (existing?.type === "blob" && !options.forceRefresh) return this.snapshot(existing);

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
      const entry: BlobEntry = {
        type: "blob",
        id: `${key.kind}:${++this.sequence}`,
        key: id,
        blob,
        version: key.version ?? resolved.url,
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
    if (entry.type === "blob") {
      return {
        type: "blob",
        id: entry.id,
        kind: kindOfKey(entry.key),
        src: srcOfKey(entry.key),
        version: entry.version,
        blob: entry.blob,
      };
    }
    return {
      type: "url",
      // 逻辑键在签名刷新前后稳定，Worker 会话由 version 区分代次
      id: `remote:${entry.key}`,
      kind: entry.descriptor.kind,
      src: entry.descriptor.src,
      version: `${entry.descriptor.version}@${entry.revision}`,
      url: entry.descriptor.url,
      delivery: entry.descriptor.delivery,
      credentials: credentialsForDelivery(entry.descriptor.delivery),
      profile: "playback",
    };
  }

  /** Blob 与源描述分别按各自上限淘汰；先淘汰未 pin，极端情况再按 LRU。 */
  private evict(): void {
    this.evictType("blob", this.maxCachedBlobs);
    this.evictType("url", DESCRIPTOR_LIMIT);
  }

  private evictType(type: Entry["type"], limit: number): void {
    const byAge = [...this.entries.values()]
      .filter((entry) => entry.type === type)
      .sort((a, b) => a.lastUsed - b.lastUsed);
    let overflow = byAge.length - limit;
    for (const entry of byAge) {
      if (overflow <= 0) break;
      if (entry.pinned || this.pins.has(entry.key)) continue;
      this.removeEntry(entry);
      overflow -= 1;
    }
    // 极端情况（pin 数超过上限）仍必须守住上限。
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
    if (entry.type === "blob") void this.cache?.delete(entry.key).catch(() => undefined);
  }
}

export function sourceKeyOf(
  kind: TimelineMediaKind,
  src: string,
  version?: string,
): TimelineMediaKey {
  return { kind, src, version };
}
