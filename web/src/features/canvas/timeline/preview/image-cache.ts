/**
 * 时间线图片解码缓存。
 *
 * 预览与导出共用同一实现、各自持有实例（规则 6.11：导出使用独立缓存，
 * 避免两份位图并存）：
 * - 预览按 `?w=` 显示档位取图（复用既有 sharp 缩放缓存），位图只到显示尺寸；
 * - 导出直接按原图 key 取图并解码到输出尺寸，不经过 q75 WebP 中间派生。
 *
 * 两个入口都走 `resolveMediaUrlWithRetry` + 分发凭据 `fetch` +
 * `createImageBitmap`（首帧冻结、EXIF 定向、保留 alpha）。缓存按
 * 「源 key + 目标尺寸 + 档位」建键，LRU 条数与估算字节双上限；被驱逐/释放
 * 后晚到的解码结果立即 `close()`，不挂入缓存。
 *
 * 失败分类（10.15.4.1.8）：
 * - 终态（解码/CORS/其他非 2xx/刷新后仍 403、404）记入 `failed`，同一实例内
 *   不再自动重试，避免暂停态每帧重新发起请求；
 * - signed 分发的 403/404 先按存储规则 3.6 强制重描述一次并重取一次；
 * - 429/503 是过载而非源缺失：按 Retry-After / 指数退避有界重试，耗尽后进入
 *   冷却期，不进入 `failed`，由预览按可重试提示处理。
 */
"use client";

import {
  credentialsForDelivery,
  type ResolvedMediaUrl,
  resolveMediaUrlWithRetry,
} from "@/lib/file-access";
import { withManagedFileWidth } from "@/lib/file-url";
import { parseRetryAfterMs } from "@/lib/utils/retry-after";

/** 预览与导出共用的图片解码预算（Spec 第 9 节「图片解码缓存」） */
export const TIMELINE_IMAGE_CACHE_MAX_ENTRIES = 4;
export const TIMELINE_IMAGE_CACHE_MAX_BYTES = 256 * 1024 * 1024;

export interface TimelineImageCacheOptions {
  /** 同时驻留的最大位图张数（预览/导出均为 4） */
  maxEntries: number;
  /** 位图总字节上限（width × height × 4 估算） */
  maxBytes: number;
  /**
   * 一次加载周期结算（就绪/终态/过载耗尽）后通知。预览引擎据此调度一次暂停态
   * 重绘；等待过载重试期间不触发，避免按 rAF 轮询空转。
   */
  onSettled?: () => void;
  /**
   * 过载重试等待开始：精确提交路径据此给出可重试提示（10.15.4.1.8）。
   * 等待期间不调度重绘，也不按 rAF 轮询。
   */
  onRetryWait?: () => void;
  /**
   * 过载冷却结束：下一次取图请求将重新开始一个周期。缓存以单次定时器唤醒
   * 预览重试，不依赖调用方轮询（10.15.4.1.8）。
   */
  onCooldownEnded?: () => void;
}

interface CacheEntry {
  key: string;
  src: string;
  width: number;
  height: number;
  thumbnail: boolean;
  bitmap: ImageBitmap | null;
  bytes: number;
  controller: AbortController | null;
  promise: Promise<void> | null;
  /** 429/503 重试中：暂停绘制跳过该层而不是阻塞其它轨道（10.15.4.1.8） */
  retrying: boolean;
  /** 过载重试的等待定时器；驱逐/清空/销毁时必须取消 */
  retryTimer: ReturnType<typeof setTimeout> | null;
}

/** 同一加载周期内 429/503 的最大自动重试次数（首次请求之后） */
const BUSY_MAX_RETRIES = 2;
const BUSY_BASE_DELAY_MS = 500;
/** 单次自动等待上限；超过该值的 Retry-After 直接进入冷却，避免长时间挂起条目 */
const BUSY_MAX_AUTO_WAIT_MS = 10_000;
/** 自动重试耗尽后的冷却：下一次取图请求在冷却结束后重新开始一个周期 */
const BUSY_COOLDOWN_MS = 30_000;
/**
 * 浏览器 `setTimeout` 单次上限（2^31 − 1 ms，约 24.8 天）。超长冷却必须分段
 * 等待；超过上限的延迟会被浏览器当作 0 立即触发，导致冷却提前结束并连续重试。
 */
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

class ImageLoadFailure extends Error {
  constructor(
    readonly kind: "terminal" | "busy",
    readonly cooldownMs = 0,
  ) {
    super(kind);
    this.name = "ImageLoadFailure";
  }
}

function estimatedBytes(bitmap: ImageBitmap): number {
  return bitmap.width * bitmap.height * 4;
}

/** 预览取图宽度：`?w=` 逻辑地址由渲染期派生，不写入节点数据 */
function loadUrlOf(src: string, width: number, thumbnail: boolean): string {
  return thumbnail ? (withManagedFileWidth(src, Math.max(1, Math.round(width))) ?? src) : src;
}

export class TimelineImageCache {
  private readonly entries = new Map<string, CacheEntry>();
  /** 终态失败键：同一缓存实例内不再自动重试，避免暂停态每帧重新发起请求 */
  private readonly failed = new Set<string>();
  /** 过载自动重试耗尽后的冷却截止时间；不计入终态失败 */
  private readonly busyUntil = new Map<string, number>();
  /** 冷却到期唤醒定时器；驱逐/清空/销毁时必须取消 */
  private readonly cooldownTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pinned = new Set<string>();
  private bytes = 0;
  private disposed = false;

  constructor(private readonly options: TimelineImageCacheOptions) {}

  /** 已就绪的位图；命中时刷新 LRU 位置。未就绪返回 null 并启动/复用在途加载 */
  get(src: string, width: number, height: number, thumbnail: boolean): ImageBitmap | null {
    if (this.disposed) return null;
    const key = timelineImageKey(src, width, height, thumbnail);
    if (this.failed.has(key)) return null;
    const cooldown = this.busyUntil.get(key);
    if (cooldown !== undefined) {
      if (Date.now() < cooldown) return null;
      this.clearCooldown(key);
    }
    const existing = this.entries.get(key);
    if (existing) {
      this.touch(key, existing);
      if (existing.bitmap) return existing.bitmap;
      return null;
    }

    if (!this.evictForNewEntry()) return null;
    const entry: CacheEntry = {
      key,
      src,
      width,
      height,
      thumbnail,
      bitmap: null,
      bytes: 0,
      controller: new AbortController(),
      promise: null,
      retrying: false,
      retryTimer: null,
    };
    this.entries.set(key, entry);
    entry.promise = this.loadEntry(entry);
    return null;
  }

  /**
   * 等待指定图片就绪（导出预检/逐帧绘制使用）；失败、过载耗尽或已被驱逐返回
   * null。外部 signal 中止时释放该条目，取消导出不再等待其重试。
   */
  async load(
    src: string,
    width: number,
    height: number,
    thumbnail: boolean,
    signal?: AbortSignal,
  ): Promise<ImageBitmap | null> {
    const ready = this.get(src, width, height, thumbnail);
    if (ready) return ready;
    const key = timelineImageKey(src, width, height, thumbnail);
    const entry = this.entries.get(key);
    if (!entry?.promise) return null;
    if (signal?.aborted) {
      this.remove(key, entry);
      return null;
    }
    const onAbort = () => {
      // 只释放本次等待的条目；同键若已被重建，不得误删新条目
      if (this.entries.get(key) === entry) this.remove(key, entry);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      await entry.promise;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
    return entry.bitmap;
  }

  /**
   * 是否有尚未完成的图片加载（暂停态据此维持短绘制循环）。过载重试的等待由
   * `onSettled` 唤醒，不在这里计为 pending，避免按 rAF 轮询空转。
   */
  hasPending(): boolean {
    for (const entry of this.entries.values()) {
      if (!entry.bitmap && entry.controller && !entry.retrying) return true;
    }
    return false;
  }

  /** 该键是否为终态失败（同一实例内不再自动重试） */
  hasFailed(key: string): boolean {
    return this.failed.has(key);
  }

  /**
   * 该键的过载状态：`retrying` 为同一加载周期内的等待/重取，`cooldown` 为自动
   * 重试耗尽后的冷却。两者都不按源缺失处理（5.10）。
   */
  busyStateOf(key: string): "retrying" | "cooldown" | null {
    if (this.entries.get(key)?.retrying) return "retrying";
    const until = this.busyUntil.get(key);
    if (until === undefined) return null;
    return Date.now() < until ? "cooldown" : null;
  }

  /** 预览引擎/导出渲染每次同步活动窗口后设置：驱逐时优先释放非 pinned 条目 */
  setPinned(keys: Iterable<string>): void {
    this.pinned.clear();
    for (const key of keys) this.pinned.add(key);
  }

  /**
   * 释放已离开活动窗口的条目（10.15.4.1.6）：预览窗口同步后立即关闭位图，
   * 不等待下一次 LRU 驱逐。导出渲染每帧以活动图片键调用 `setPinned` 后调用本方法，
   * 离开活动窗口或渲染结束时立即关闭位图（6.4）。
   */
  pruneUnpinned(): void {
    if (this.disposed) return;
    for (const [key, entry] of [...this.entries]) {
      if (this.pinned.has(key)) continue;
      this.remove(key, entry);
    }
    for (const key of [...this.busyUntil.keys()]) {
      if (!this.pinned.has(key)) this.clearCooldown(key);
    }
  }

  /**
   * 非终止性清空（10.15.4.1.6）：中止在途请求、关闭位图并清空条目/失败/钉住，
   * 但保持实例可用；画幅切换后同一实例继续按新档位加载。
   */
  clear(): void {
    if (this.disposed) return;
    this.resetEntries();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resetEntries();
  }

  private resetEntries(): void {
    for (const entry of this.entries.values()) {
      if (entry.retryTimer) {
        clearTimeout(entry.retryTimer);
        entry.retryTimer = null;
      }
      entry.controller?.abort();
      entry.controller = null;
      entry.bitmap?.close();
      entry.bitmap = null;
    }
    this.entries.clear();
    this.failed.clear();
    for (const timer of this.cooldownTimers.values()) clearTimeout(timer);
    this.cooldownTimers.clear();
    this.busyUntil.clear();
    this.pinned.clear();
    this.bytes = 0;
  }

  /** 结束某键的过载冷却并取消其唤醒定时器 */
  private clearCooldown(key: string): void {
    const timer = this.cooldownTimers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.cooldownTimers.delete(key);
    }
    this.busyUntil.delete(key);
  }

  private enterCooldown(key: string, cooldownMs: number): void {
    this.clearCooldown(key);
    const until = Date.now() + cooldownMs;
    this.busyUntil.set(key, until);
    this.armCooldown(key, until);
  }

  /**
   * 以冷却截止时间为准武装唤醒定时器：单段不超过浏览器上限，未到期时按
   * 剩余时间重新武装。`busyUntil` 是冷却状态的唯一依据，定时器只负责唤醒。
   */
  private armCooldown(key: string, until: number): void {
    const remaining = Math.max(0, until - Date.now());
    const timer = setTimeout(() => {
      this.cooldownTimers.delete(key);
      if (this.disposed || !this.busyUntil.has(key)) return;
      if (Date.now() < until) {
        this.armCooldown(key, until);
        return;
      }
      this.busyUntil.delete(key);
      this.options.onCooldownEnded?.();
    }, Math.min(remaining, MAX_TIMER_DELAY_MS));
    this.cooldownTimers.set(key, timer);
  }

  private touch(key: string, entry: CacheEntry): void {
    // Map 插入顺序即 LRU：删除后重插，把命中项移到队尾
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  /** 为新条目腾出位置；预算已满且全部 pinned 时拒绝新条目（不超上限） */
  private evictForNewEntry(): boolean {
    while (this.entries.size >= this.options.maxEntries) {
      if (!this.evictOne()) return false;
    }
    return true;
  }

  /** 驱逐一个非 pinned 的最旧条目；全是 pinned 时返回 false */
  private evictOne(): boolean {
    for (const [key, entry] of this.entries) {
      if (this.pinned.has(key)) continue;
      this.remove(key, entry);
      return true;
    }
    return false;
  }

  private remove(key: string, entry: CacheEntry): void {
    if (entry.retryTimer) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = null;
    }
    entry.controller?.abort();
    entry.controller = null;
    if (entry.bitmap) {
      this.bytes -= entry.bytes;
      entry.bitmap.close();
      entry.bitmap = null;
      entry.bytes = 0;
    }
    this.entries.delete(key);
  }

  private async loadEntry(entry: CacheEntry): Promise<void> {
    const controller = entry.controller;
    if (!controller) return;
    let bitmap: ImageBitmap | null = null;
    let refreshed = false;
    let refreshNext = false;
    let busyRetries = 0;
    try {
      for (;;) {
        const logical = loadUrlOf(entry.src, entry.width, entry.thumbnail);
        const resolved: ResolvedMediaUrl = await resolveMediaUrlWithRetry(logical, {
          signal: controller.signal,
          forceRefresh: refreshNext,
        });
        refreshNext = false;
        if (this.isStale(entry)) return;
        const response = await fetch(resolved.url, {
          credentials: credentialsForDelivery(resolved.delivery),
          signal: controller.signal,
        });
        if (response.ok) {
          const blob = await response.blob();
          if (this.isStale(entry)) return;
          bitmap = await createImageBitmap(blob, {
            imageOrientation: "from-image",
            resizeWidth: Math.max(1, Math.round(entry.width)),
            resizeHeight: Math.max(1, Math.round(entry.height)),
            resizeQuality: entry.thumbnail ? "low" : "high",
          });
          if (this.isStale(entry)) {
            bitmap.close();
            return;
          }
          entry.bitmap = bitmap;
          entry.bytes = estimatedBytes(bitmap);
          entry.controller = null;
          entry.retrying = false;
          bitmap = null; // 所有权移交缓存
          this.bytes += entry.bytes;
          this.trimBytes();
          this.options.onSettled?.();
          return;
        }

        const retryAfterMs = parseRetryAfterMs(response.headers.get("Retry-After"));
        void response.body?.cancel().catch(() => {});
        // signed 地址过期/失效：按存储规则 3.6 强制重描述一次并重取一次
        if (
          (response.status === 403 || response.status === 404) &&
          resolved.delivery === "signed" &&
          !refreshed
        ) {
          refreshed = true;
          refreshNext = true;
          continue;
        }
        if (response.status === 429 || response.status === 503) {
          busyRetries += 1;
          const delayMs =
            retryAfterMs ??
            Math.min(BUSY_MAX_AUTO_WAIT_MS, BUSY_BASE_DELAY_MS * 2 ** (busyRetries - 1));
          if (busyRetries > BUSY_MAX_RETRIES || delayMs > BUSY_MAX_AUTO_WAIT_MS) {
            throw new ImageLoadFailure("busy", Math.max(BUSY_COOLDOWN_MS, delayMs));
          }
          entry.retrying = true;
          // 等待不触发重绘轮询；只通知精确提交路径上报可重试状态（10.15.4.1.8）
          this.options.onRetryWait?.();
          await this.waitBeforeRetry(entry, delayMs);
          if (this.isStale(entry)) return;
          continue;
        }
        throw new ImageLoadFailure("terminal");
      }
    } catch (error) {
      // 被驱逐/取消的条目已不在表中，不标记失败
      if (this.isStale(entry)) return;
      const failure =
        error instanceof ImageLoadFailure ? error : new ImageLoadFailure("terminal");
      entry.controller = null;
      entry.retrying = false;
      this.entries.delete(entry.key);
      if (failure.kind === "busy") {
        this.enterCooldown(entry.key, failure.cooldownMs);
      } else {
        this.failed.add(entry.key);
      }
      this.options.onSettled?.();
    } finally {
      bitmap?.close();
    }
  }

  /** 等待过载重试；条目被驱逐/清空时通过 abort 立即结束，不留下孤儿定时器 */
  private waitBeforeRetry(entry: CacheEntry, delayMs: number): Promise<void> {
    const signal = entry.controller?.signal;
    if (!signal || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const onAbort = () => {
        if (entry.retryTimer) clearTimeout(entry.retryTimer);
        entry.retryTimer = null;
        resolve();
      };
      const timer = setTimeout(() => {
        entry.retryTimer = null;
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, delayMs);
      entry.retryTimer = timer;
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private isStale(entry: CacheEntry): boolean {
    return this.disposed || this.entries.get(entry.key) !== entry;
  }

  private trimBytes(): void {
    while (this.bytes > this.options.maxBytes) {
      if (!this.evictOne()) break;
    }
  }
}

export function timelineImageKey(
  src: string,
  width: number,
  height: number,
  thumbnail: boolean,
): string {
  return `${src}|${Math.round(width)}x${Math.round(height)}|${thumbnail ? "t" : "o"}`;
}
