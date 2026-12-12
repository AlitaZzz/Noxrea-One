/**
 * 导出图片缓存：导出预检与逐帧绘制共用的图片位图 LRU。
 *
 * 位图由导出专用 Worker 解码（export/image-source.ts）；主线程只持有位图租约
 * 与预算账本，不复用预览或胶片条的 Worker/缓存。
 *
 * 准入以字节预算为准而不是固定条目数：轨道数量没有上限，同时活动的图片
 * （多层画中画/水印）必须都能驻留。活动图片通过 `load(..., { hold: true })`
 * 在解码前持有引用，持有期间不会被驱逐或关闭；其余条目按 LRU 回收。
 * 若活动图片本身超出预算，抛出 `ExportImageCacheBudgetError`，由调用方按
 * 导出上限失败，不得牺牲仍在使用的位图。
 * 缓存不设终态失败集合：导出的一次失败即为本次请求失败，下一次请求允许重试；
 * 签名地址刷新由帧源层处理一次。
 */
import {
  type ExportImageFrame,
  type ExportImageSource,
  WorkerExportImageSource,
} from "./image-source";

/** 导出图片缓存预算：位图常驻内存上限（含解码中预留） */
export const DEFAULT_IMAGE_CACHE_BYTES = 256 * 1024 * 1024;

/** 活动图片超出内存预算：不是源数据错误，调用方按导出的资源上限报告。 */
export class ExportImageCacheBudgetError extends Error {
  constructor() {
    super("export image cache budget exceeded");
    this.name = "ExportImageCacheBudgetError";
  }
}

export interface ExportImageCacheOptions {
  readonly maxBytes: number;
  /** 测试注入；默认按需创建导出专用 Worker 帧源。 */
  readonly source?: ExportImageSource;
}

interface Entry {
  key: string;
  bitmap: ImageBitmap | null;
  bytes: number;
  /** 解码中的预算预留；成功后转为实际 `bytes` */
  reservedBytes: number;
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

function bitmapBytes(width: number, height: number): number {
  return Math.max(1, Math.round(width)) * Math.max(1, Math.round(height)) * 4;
}

export class ExportImageCache {
  private readonly entries = new Map<string, Entry>();
  /** 活动图片引用计数：>0 的条目不得驱逐 */
  private readonly holds = new Map<string, number>();
  private source: ExportImageSource | null;
  private readonly ownsSource: boolean;
  /** 已加载位图的字节数 */
  private bytes = 0;
  /** 解码中条目的预算预留字节数 */
  private reserved = 0;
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
    const reservation = bitmapBytes(width, height);
    if (reservation > this.options.maxBytes) throw new ExportImageCacheBudgetError();
    this.ensureRoom(reservation);
    const entry: Entry = {
      key,
      bitmap: null,
      bytes: 0,
      reservedBytes: reservation,
      frame: null,
      promise: null,
      controller: new AbortController(),
    };
    this.entries.set(key, entry);
    this.reserved += reservation;
    entry.promise = this.loadEntry(entry, src, width, height);
    return null;
  }

  /**
   * 解码并等待位图。`hold` 为 true 时在解码前持有引用，调用方在不再绘制时
   * 必须调用 `release(key)`；同一图片可被多个活动状态重复持有。
   */
  async load(
    src: string,
    width: number,
    height: number,
    signal?: AbortSignal,
    options: { readonly hold?: boolean } = {},
  ): Promise<ImageBitmap | null> {
    if (signal?.aborted) return null;
    const key = exportImageKey(src, width, height);
    if (options.hold) this.hold(key);
    try {
      const ready = this.get(src, width, height);
      if (ready) return ready;
      const entry = this.entries.get(key);
      if (!entry?.promise) {
        if (options.hold) this.release(key);
        return null;
      }
      const onAbort = () => {
        if (this.entries.get(key) === entry) this.remove(key, entry);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const bitmap = await entry.promise;
        if (!bitmap && options.hold) this.release(key);
        return bitmap;
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    } catch (error) {
      if (options.hold) this.release(key);
      throw error;
    }
  }

  /** 增加活动引用；与 `release` 成对调用。 */
  hold(key: string): void {
    this.holds.set(key, (this.holds.get(key) ?? 0) + 1);
  }

  /** 释放活动引用；每个 `hold` 必须恰好释放一次。 */
  release(key: string): void {
    const count = this.holds.get(key);
    if (count === undefined || count <= 1) this.holds.delete(key);
    else this.holds.set(key, count - 1);
  }

  pruneUnpinned(): void {
    if (this.disposed) return;
    for (const [key, entry] of [...this.entries]) {
      if (!this.holds.has(key)) this.remove(key, entry);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const [key, entry] of [...this.entries]) this.remove(key, entry);
    this.holds.clear();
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
          // 实际解码结果超出总预算：与预留阶段一致按资源上限报告，不能以
          // “源解码失败”掩盖预算问题。
          frame.close();
          this.remove(entry.key, entry);
          throw new ExportImageCacheBudgetError();
        }
        return this.retainFrame(entry, frame, bytes);
      } catch (error) {
        if (!this.isStale(entry)) this.remove(entry.key, entry);
        // 预算错误已经由 ensureRoom 抛出；解码失败按源不可用处理。
        if (error instanceof ExportImageCacheBudgetError) throw error;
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
    // 预留转实际：先释放本次预留，再按实际大小重新校验总预算。
    // 排除自身：实际尺寸大于预留时，ensureRoom 不得把仍在完成中的条目驱逐掉。
    this.reserved -= entry.reservedBytes;
    entry.reservedBytes = 0;
    try {
      this.ensureRoom(bytes, entry);
    } catch (error) {
      frame.close();
      this.remove(entry.key, entry);
      throw error;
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
    if (entry.reservedBytes > 0) {
      this.reserved -= entry.reservedBytes;
      entry.reservedBytes = 0;
    }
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

  /** 为新的预留腾出空间；活动图片不可驱逐，空间不足按预算上限失败。 */
  private ensureRoom(need: number, exclude?: Entry): void {
    while (this.bytes + this.reserved + need > this.options.maxBytes) {
      if (!this.evictOne(exclude)) throw new ExportImageCacheBudgetError();
    }
  }

  private evictOne(exclude?: Entry): boolean {
    for (const [key, entry] of this.entries) {
      if (entry === exclude || this.holds.has(key)) continue;
      this.remove(key, entry);
      return true;
    }
    return false;
  }
}
