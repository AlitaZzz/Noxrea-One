/**
 * 导出图片缓存：导出预检与逐帧绘制共用的图片位图 LRU。
 *
 * 位图由导出专用 Worker 解码（export/image-source.ts）；主线程只持有位图租约
 * 与预算账本，不复用预览或胶片条的 Worker/缓存。
 * 缓存不设终态失败集合：导出的一次失败即为本次请求失败，下一次请求允许重试；
 * 签名地址刷新由帧源层处理一次。
 */
import {
  type ExportImageFrame,
  type ExportImageSource,
  WorkerExportImageSource,
} from "./image-source";

/** 导出图片缓存预算：与旧预览缓存的 4 张 / 256 MiB 口径一致 */
export const DEFAULT_IMAGE_CACHE_ENTRIES = 4;
export const DEFAULT_IMAGE_CACHE_BYTES = 256 * 1024 * 1024;

export interface ExportImageCacheOptions {
  readonly maxEntries: number;
  readonly maxBytes: number;
  /** 测试注入；默认按需创建导出专用 Worker 帧源。 */
  readonly source?: ExportImageSource;
}

interface Entry {
  key: string;
  bitmap: ImageBitmap | null;
  bytes: number;
  frame: ExportImageFrame | null;
  promise: Promise<ImageBitmap | null> | null;
  controller: AbortController | null;
}

export function exportImageKey(
  src: string,
  width: number,
  height: number,
): string {
  return `${src}|${Math.round(width)}x${Math.round(height)}`;
}

export class ExportImageCache {
  private readonly entries = new Map<string, Entry>();
  private readonly pinned = new Set<string>();
  private source: ExportImageSource | null;
  private readonly ownsSource: boolean;
  private bytes = 0;
  private disposed = false;

  constructor(private readonly options: ExportImageCacheOptions) {
    // 延迟到首次请求创建，避免未含图片的导出任务启动空 Worker。
    this.source = options.source ?? null;
    this.ownsSource = options.source === undefined;
  }

  /** 命中即返回同一位图；未命中时启动解码，调用方用 `load()` 等待结果。 */
  get(src: string, width: number, height: number): ImageBitmap | null {
    if (this.disposed) return null;
    const key = exportImageKey(src, width, height);
    const existing = this.entries.get(key);
    if (existing) {
      this.touch(key, existing);
      return existing.bitmap;
    }
    if (!this.evictForNewEntry()) return null;
    const entry: Entry = {
      key,
      bitmap: null,
      bytes: 0,
      frame: null,
      promise: null,
      controller: new AbortController(),
    };
    this.entries.set(key, entry);
    entry.promise = this.loadEntry(entry, src, width, height);
    return null;
  }

  async load(
    src: string,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<ImageBitmap | null> {
    if (signal?.aborted) return null;
    const ready = this.get(src, width, height);
    if (ready) return ready;
    const key = exportImageKey(src, width, height);
    const entry = this.entries.get(key);
    if (!entry?.promise) return null;
    const onAbort = () => {
      if (this.entries.get(key) === entry) this.remove(key, entry);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      return await entry.promise;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }

  setPinned(keys: Iterable<string>): void {
    this.pinned.clear();
    for (const key of keys) this.pinned.add(key);
  }

  pruneUnpinned(): void {
    if (this.disposed) return;
    for (const [key, entry] of [...this.entries]) {
      if (!this.pinned.has(key)) this.remove(key, entry);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const [key, entry] of [...this.entries]) this.remove(key, entry);
    if (this.ownsSource) this.source?.dispose();
    this.source = null;
  }

  private get frameSource(): ExportImageSource {
    if (!this.source) this.source = new WorkerExportImageSource();
    return this.source;
  }

  private loadEntry(
    entry: Entry,
    src: string,
    width: number,
    height: number,
  ): Promise<ImageBitmap | null> {
    entry.promise = (async () => {
      try {
        const frame = await this.frameSource.load({
          src,
          width: Math.max(1, Math.round(width)),
          height: Math.max(1, Math.round(height)),
          signal: entry.controller?.signal,
        });
        if (this.isStale(entry)) {
          frame?.close();
          return null;
        }
        if (!frame) {
          this.remove(entry.key, entry);
          return null;
        }
        const bytes = frame.bitmap.width * frame.bitmap.height * 4;
        if (bytes > this.options.maxBytes) {
          frame.close();
          this.remove(entry.key, entry);
          return null;
        }
        return this.retainFrame(entry, frame, bytes);
      } catch {
        if (!this.isStale(entry)) this.remove(entry.key, entry);
        return null;
      }
    })();
    return entry.promise;
  }

  private retainFrame(
    entry: Entry,
    frame: ExportImageFrame,
    bytes: number,
  ): ImageBitmap | null {
    if (this.isStale(entry)) {
      frame.close();
      return null;
    }
    entry.frame = frame;
    entry.bitmap = frame.bitmap;
    entry.bytes = bytes;
    this.bytes += bytes;
    return frame.bitmap;
  }

  private isStale(entry: Entry): boolean {
    return this.disposed || !entry.controller;
  }

  private remove(key: string, entry: Entry): void {
    this.removeEntry(entry);
    this.entries.delete(key);
  }

  private removeEntry(entry: Entry): void {
    entry.controller?.abort();
    entry.controller = null;
    if (entry.bitmap) {
      this.bytes -= entry.bytes;
      entry.bytes = 0;
      entry.bitmap = null;
    }
    entry.frame?.close();
    entry.frame = null;
    entry.promise = null;
  }

  private touch(key: string, entry: Entry): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private evictForNewEntry(): boolean {
    while (this.entries.size >= this.options.maxEntries) {
      if (!this.evictOne()) return false;
    }
    return true;
  }

  private evictOne(): boolean {
    for (const [key, entry] of this.entries) {
      if (this.pinned.has(key)) continue;
      this.remove(key, entry);
      return true;
    }
    return false;
  }
}
