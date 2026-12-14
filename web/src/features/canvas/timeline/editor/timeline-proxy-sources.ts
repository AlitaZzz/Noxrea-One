/**
 * 时间线按源代理状态共享层（timeline-proxy-only-editing.md 规则 1 / 2 / 6）。
 *
 * - 预览、播放、音频、波形、胶片条共享同一条按源状态查询/轮询链；
 * - 每个源只有一个编辑源：代理、用户手动降级后的原源，或未就绪占位；
 * - 代理未就绪/失败时不回退原源，消费方显示占位；
 * - 加入时间线的新视频源由编辑器触发一次状态查询；页面级单飞与 ready
 *   缓存见 `proxy-status-page.ts`；
 * - 短代理 Blob 缓存由本层持有的 `ProxyMediaCache` 提供，所有消费方共享；
 * - 源失败只由实际读取/解码的消费方上报；整包预取失败只回退 Range，不改状态。
 */
"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { logMediaStats, MediaStats } from "../frame-service/media-stats";
import {
  type ProxyEditSource,
  type ProxyMediaCache,
  ProxyMediaCache as ProxyMediaCacheClass,
  type ProxyMediaDescriptor,
  type ProxyMediaStatus,
  type ProxyMediaStatusProvider,
} from "../source/proxy-media-cache";
import {
  forgetPageProxiesByUrl,
  forgetPageProxy,
  type PageProxyOutcome,
  pageReadyProxy,
  pageReadySprite,
  type PageSpriteStatus,
  rememberPageProxy,
  requestPageProxyStatus,
  retryPageProxyStatus,
  type SpriteMediaDescriptor,
} from "../source/proxy-status-page";
import { clearSpriteImages } from "../source/sprite-image-cache";
import type { FilmstripSourceFailureReason } from "./filmstrip-runtime";

const POLL_MIN_MS = 1_000;
const POLL_MAX_MS = 5_000;
const RETRY_AFTER_FALLBACK_MS = 1_500;

export interface ProxySourceSelection {
  /** 当前编辑源；null 表示代理未就绪/失败，消费方显示占位 */
  readonly source: string | null;
  /** 状态已结算（就绪、失败或已手动降级）；false 表示仍在查询/生成 */
  readonly settled: boolean;
}

/** 素材卡/片段上的代理角标；就绪与未查询不显示。 */
export type ProxySourceBadge = "processing" | "failed" | "manual-original";

interface EntryListener {
  readonly onChange: (selection: ProxySourceSelection) => void;
  last: ProxySourceSelection | null;
}

interface ProxyEntry {
  readonly key: string;
  status: ProxyMediaStatus;
  /** 就绪代理；仅 ready 时非空 */
  proxy: ProxyMediaDescriptor | null;
  /** 统一雪碧图就绪描述；ready 时非空，独立于代理状态结算 */
  sprite: SpriteMediaDescriptor | null;
  spriteStatus: PageSpriteStatus;
  /** 本次编辑会话内用户显式降级到原源 */
  manualOriginal: boolean;
  /** 请求用户总数：胶片条可见片段 + 预览请求窗口 + 加入时间线触发 */
  requestUsers: number;
  /** 其中来自预览的请求用户；用于预览统计 */
  previewRequestUsers: number;
  controller: AbortController | null;
  pollTimer: ReturnType<typeof setTimeout> | null;
  pollAttempt: number;
  readonly listeners: Set<EntryListener>;
}

type ProxyOutcome = PageProxyOutcome;

function pollDelay(baseMs: number, attempt: number): number {
  const exponential = baseMs * 1.5 ** Math.min(attempt, 4);
  const jittered = exponential * (0.85 + Math.random() * 0.3);
  return Math.round(Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, jittered)));
}

function retryAfterOf(retryAfterMs: number): number {
  return Number.isFinite(retryAfterMs) && retryAfterMs > 0
    ? Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, retryAfterMs))
    : RETRY_AFTER_FALLBACK_MS;
}

function sameSelection(
  left: ProxySourceSelection | null,
  right: ProxySourceSelection,
): boolean {
  return left !== null
    && left.source === right.source
    && left.settled === right.settled;
}

/**
 * 按编辑器挂载共享的代理状态与编辑源。StrictMode 的双执行不会重复发起查询：
 * 同一源的请求按 entry 单飞。
 */
export class TimelineProxySources implements ProxyMediaStatusProvider {
  private readonly entries = new Map<string, ProxyEntry>();
  private readonly stats = new MediaStats();
  /** 编辑器挂载级共享短代理 Blob 缓存；预览、波形、胶片条共用同一实例。 */
  readonly media: ProxyMediaCache;
  private readonly changeListeners = new Set<() => void>();
  private changeVersion = 0;
  private disposed = false;
  private visibilityAttached = false;

  constructor(options: { media?: ProxyMediaCache } = {}) {
    this.media = options.media ?? new ProxyMediaCacheClass({ stats: this.stats });
  }

  /** 渲染期读取：无 entry 时只查页面缓存，不产生请求 */
  selectionOf(key: string): ProxySourceSelection {
    if (this.disposed) return { source: null, settled: true };
    const entry = this.entries.get(key);
    if (!entry) {
      const cached = pageReadyProxy(key);
      return cached
        ? { source: cached.url, settled: true }
        : { source: null, settled: false };
    }
    return this.computeSelection(entry);
  }

  observe(
    key: string,
    onChange: (selection: ProxySourceSelection) => void,
    cacheOnly = false,
  ): () => void {
    if (this.disposed) return () => undefined;
    if (cacheOnly) {
      // 只读消费（换位浮层、裁剪预览）不创建 entry、不发起查询；
      // 已存在的 entry 仍按编辑源规则读取。
      const listener = (): void => onChange(this.selectionOf(key));
      this.changeListeners.add(listener);
      listener();
      return () => {
        this.changeListeners.delete(listener);
      };
    }
    const entry = this.entryFor(key);
    const listener: EntryListener = { onChange, last: null };
    entry.listeners.add(listener);
    const current = this.computeSelection(entry);
    listener.last = current;
    onChange(current);
    return () => {
      entry.listeners.delete(listener);
    };
  }

  /** 胶片条/波形/预览窗口持有：驱动状态查询与轮询。 */
  retainRequest(key: string): () => void {
    return this.retain(key, false);
  }

  /** 预览请求窗口持有：与其它消费方共享同一查询/轮询链，只增加预览统计口径。 */
  retainPreviewRequest(key: string): () => void {
    return this.retain(key, true);
  }

  /** 播放窗口持有：与胶片条同一请求口径，不冻结源选择。 */
  retainPlaybackRequest(key: string): () => void {
    return this.retain(key, false);
  }

  /**
   * 读取当前按源状态；不等待、不触发请求。
   * 预览、波形与胶片条都只读这一份状态，不各自查询代理接口。
   */
  proxyStatusOf(key: string): {
    readonly status: ProxyMediaStatus;
    readonly proxy: ProxyMediaDescriptor | null;
  } {
    if (this.disposed) return { status: "failed", proxy: null };
    const entry = this.entries.get(key);
    if (!entry) {
      const cached = pageReadyProxy(key);
      return cached
        ? { status: "ready", proxy: cached }
        : { status: "unknown", proxy: null };
    }
    const proxy = this.knownProxyOf(entry);
    return proxy
      ? { status: "ready", proxy }
      : { status: entry.status, proxy: null };
  }

  /** 当前已就绪的统一雪碧图；未就绪/失败返回 null。 */
  spriteOf(key: string): SpriteMediaDescriptor | null {
    if (this.disposed) return null;
    const entry = this.entries.get(key);
    if (!entry) return pageReadySprite(key);
    return entry.sprite ?? pageReadySprite(key);
  }

  /** 雪碧图结算状态：胶片条据此区分「生成中」与「失败/未查询」。 */
  spriteStatusOf(key: string): PageSpriteStatus {
    if (this.disposed) return "unknown";
    const entry = this.entries.get(key);
    if (!entry) return pageReadySprite(key) ? "ready" : "unknown";
    if (entry.sprite) return "ready";
    return entry.spriteStatus;
  }

  /**
   * 素材卡与片段共用的代理角标：只有确认处理中、失败或已手动降级才提示。
   * unknown（无人持有/未查询）与 ready 不显示，避免把过期的初期状态当成
   * 正在生成；两处 UI 必须读取这一份映射，不得各自解释状态。
   */
  proxyBadgeOf(key: string): ProxySourceBadge | null {
    if (this.disposed) return "failed";
    if (this.entries.get(key)?.manualOriginal === true) return "manual-original";
    const { status } = this.proxyStatusOf(key);
    if (status === "pending") return "processing";
    if (status === "failed" || status === "request-failed") return "failed";
    return null;
  }

  /** 当前编辑源：代理 / 手动降级原源 / 占位。 */
  editSourceOf(key: string): ProxyEditSource {
    if (this.disposed) return { kind: "unavailable", status: "failed" };
    const entry = this.entries.get(key);
    if (!entry) {
      const cached = pageReadyProxy(key);
      return cached
        ? { kind: "proxy", proxy: cached }
        : { kind: "unavailable", status: "unknown" };
    }
    if (entry.manualOriginal) return { kind: "original" };
    const proxy = this.knownProxyOf(entry);
    return proxy
      ? { kind: "proxy", proxy }
      : { kind: "unavailable", status: entry.status };
  }

  /**
   * 用户显式降级：该源在本次编辑会话内所有消费方统一使用原源。
   * 入口只应在代理失败/不可用时提供；本方法不自作判断，由 UI 约束。
   */
  degradeToOriginal(key: string): void {
    if (this.disposed) return;
    const entry = this.entryFor(key);
    if (entry.manualOriginal) return;
    entry.manualOriginal = true;
    entry.controller?.abort();
    entry.controller = null;
    this.clearPollTimer(entry);
    // 规则 7.4：手动降级切换释放该源的代理 Blob/句柄；描述保留，
    // 切回代理时按同一描述重新预热，不重复查询状态。
    if (entry.proxy) this.media.drop(entry.proxy);
    this.stats.increment("media.proxy.manualOriginal");
    this.notify(entry);
  }

  /** 用户显式切回代理；代理未就绪时显示占位，不读原源。 */
  restoreProxy(key: string): void {
    if (this.disposed) return;
    const entry = this.entryFor(key);
    if (!entry.manualOriginal) return;
    entry.manualOriginal = false;
    this.prepareBlob(entry);
    this.notify(entry);
    this.requestStatus(entry);
  }

  /** 用户手动重试代理生成：带 `retry:true` 重新登记，不自动重试。 */
  retry(key: string): void {
    if (this.disposed) return;
    const entry = this.entryFor(key);
    entry.controller?.abort();
    entry.controller = null;
    this.clearPollTimer(entry);
    entry.status = "unknown";
    entry.proxy = null;
    entry.sprite = null;
    entry.spriteStatus = "unknown";
    entry.pollAttempt = 0;
    forgetPageProxy(key);
    this.notify(entry);
    void this.fetchStatus(entry, true);
  }

  /** 波形解析完成：记录实际读取的编辑源（仅视频源经过本层；纯音频保持原源）。 */
  noteWaveformProxy(usedProxy: boolean): void {
    this.stats.increment(usedProxy ? "waveform.source.proxy" : "waveform.source.original");
  }

  /** 胶片条内容来源统计（规则 9.1）：雪碧图基线或代理解码回退。 */
  noteFilmstripSource(kind: "sprite" | "decode"): void {
    this.stats.increment(kind === "sprite" ? "filmstrip.source.sprite" : "filmstrip.source.decode");
  }

  /** 雪碧图回退原因：pending / failed / loading / density。 */
  noteSpriteFallback(reason: "pending" | "failed" | "loading" | "density"): void {
    this.stats.increment(`filmstrip.sprite.fallback.${reason}`);
  }

  /**
   * 胶片条源级失败原因（开发期诊断）：同一失败尝试只累计一次，不改变失败判定。
   * 失败发生时立即输出快照，快照只含计数，不含 URL 或媒体内容。
   */
  noteFilmstripFailure(reason: FilmstripSourceFailureReason): void {
    this.stats.increment(`filmstrip.source.failed.${reason}`);
    logMediaStats(this.stats, "timeline.proxy.source-failed");
  }

  /** 雪碧图实际传输字节（Best effort：Resource Timing 不可见时为 0 不记）。 */
  noteSpriteBytes(bytes: number): void {
    if (Number.isFinite(bytes) && bytes > 0) {
      this.stats.increment("filmstrip.sprite.bytes", Math.round(bytes));
    }
  }

  /**
   * 运行时上报源解码失败：标记代理失败并显示占位，不回退原源。
   * 订阅者由状态通知驱动重绘/重订。
   */
  reportSourceFailure(failedSrc: string): void {
    if (this.disposed) return;
    const dropped = new Set<string>();
    const dropProxy = (proxy: ProxyMediaDescriptor): void => {
      if (dropped.has(proxy.url)) return;
      dropped.add(proxy.url);
      this.media.drop(proxy);
    };
    for (const entry of this.entries.values()) {
      // 编辑源可能来自页面缓存而尚未写入 entry.proxy；同样按失败处理。
      const proxy = this.knownProxyOf(entry);
      if (proxy?.url !== failedSrc) continue;
      dropProxy(proxy);
      forgetPageProxy(entry.key);
      entry.status = "failed";
      entry.proxy = null;
      // 在途状态查询不得在失败后以 ready 覆盖失败态；重试由显式入口重开。
      entry.controller?.abort();
      entry.controller = null;
      this.clearPollTimer(entry);
      this.stats.increment("media.proxy.failed");
      this.stats.increment("media.proxy.decodeFailed");
      this.notify(entry);
    }
    // 页面缓存可能来自胶片条而没有本地 entry；同样删除，避免下一次挂载
    // 继续选择已经解码失败的 URL。
    for (const proxy of forgetPageProxiesByUrl(failedSrc)) dropProxy(proxy);
  }

  subscribeChanges(listener: () => void): () => void {
    if (this.disposed) return () => undefined;
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  getChangeVersion(): number {
    return this.changeVersion;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.visibilityAttached && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.visibilityAttached = false;
    for (const entry of this.entries.values()) {
      entry.controller?.abort();
      entry.controller = null;
      this.clearPollTimer(entry);
      entry.listeners.clear();
    }
    this.entries.clear();
    this.changeListeners.clear();
    this.media.dispose();
    // 编辑器关闭释放雪碧图图像、失败记忆与排队（规则 5.5）；页面会话缓存随之下线
    clearSpriteImages();
    logMediaStats(this.stats, "timeline.proxy");
  }

  /**
   * 可见性监听在首次实际使用（创建 entry）时挂载，不在构造函数里做副作用：
   * 构造函数运行于渲染期（`useState` 初始化），StrictMode 双执行会丢弃其中一份
   * 实例且不会调用 `dispose()`，在构造函数挂监听会泄漏。
   */
  private attachVisibility(): void {
    if (this.visibilityAttached) return;
    this.visibilityAttached = true;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  private get pageHidden(): boolean {
    return typeof document !== "undefined" && document.visibilityState === "hidden";
  }

  /**
   * 页面隐藏：暂停状态请求与短代理整包读取。
   * 保留已就绪 Blob、URL 与请求用户；恢复可见后按当前请求用户重新查询/预热。
   */
  private readonly handleVisibilityChange = (): void => {
    if (this.disposed) return;
    if (document.visibilityState === "hidden") {
      for (const entry of this.entries.values()) {
        entry.controller?.abort();
        entry.controller = null;
        this.clearPollTimer(entry);
      }
      this.media.cancelLoads();
      return;
    }
    for (const entry of this.entries.values()) {
      if (entry.requestUsers === 0 || entry.manualOriginal) continue;
      this.prepareBlob(entry);
      this.requestStatus(entry);
    }
  };

  private retain(key: string, preview: boolean): () => void {
    if (this.disposed) return () => undefined;
    const entry = this.entryFor(key);
    entry.requestUsers += 1;
    if (preview) entry.previewRequestUsers += 1;
    if (entry.requestUsers === 1) {
      this.prepareBlob(entry);
      // 手动降级源保持原源；仍允许状态层已有结果，但不主动轮询代理。
      if (!entry.manualOriginal) this.requestStatus(entry);
    }
    return () => {
      if (this.disposed) return;
      entry.requestUsers = Math.max(0, entry.requestUsers - 1);
      if (preview) entry.previewRequestUsers = Math.max(0, entry.previewRequestUsers - 1);
      if (entry.requestUsers === 0) this.pauseRequests(entry);
    };
  }

  private entryFor(key: string): ProxyEntry {
    const existing = this.entries.get(key);
    if (existing) return existing;
    this.attachVisibility();
    const cached = pageReadyProxy(key);
    const cachedSprite = pageReadySprite(key);
    const entry: ProxyEntry = {
      key,
      status: cached ? "ready" : "unknown",
      proxy: cached,
      sprite: cachedSprite,
      spriteStatus: cachedSprite ? "ready" : "unknown",
      manualOriginal: false,
      requestUsers: 0,
      previewRequestUsers: 0,
      controller: null,
      pollTimer: null,
      pollAttempt: 0,
      listeners: new Set(),
    };
    this.entries.set(key, entry);
    if (cached) this.prepareBlob(entry);
    return entry;
  }

  /** 短代理整包读取交给共享缓存；长代理由缓存内部直接跳过。页面隐藏期间不启动。 */
  private prepareBlob(entry: ProxyEntry): void {
    if (this.pageHidden || entry.manualOriginal) return;
    const proxy = entry.status === "ready" && entry.proxy
      ? entry.proxy
      : pageReadyProxy(entry.key);
    if (proxy) {
      this.media.prepare({ id: entry.key, src: entry.key }, proxy);
    }
  }

  /** 状态层已知的代理描述：entry 就绪时用 entry.proxy，未查询时回退页面缓存。 */
  private knownProxyOf(entry: ProxyEntry): ProxyMediaDescriptor | null {
    return entry.status === "ready"
      ? entry.proxy
      : entry.status === "unknown"
        ? pageReadyProxy(entry.key)
        : null;
  }

  private computeSelection(entry: ProxyEntry): ProxySourceSelection {
    if (entry.manualOriginal) return { source: entry.key, settled: true };
    const proxy = this.knownProxyOf(entry);
    if (proxy) return { source: proxy.url, settled: true };
    return {
      source: null,
      settled: entry.status === "ready"
        || entry.status === "failed"
        || entry.status === "request-failed",
    };
  }

  private notify(entry: ProxyEntry): void {
    this.changeVersion += 1;
    for (const listener of [...entry.listeners]) {
      if (!entry.listeners.has(listener)) continue;
      const next = this.computeSelection(entry);
      if (sameSelection(listener.last, next)) continue;
      listener.last = next;
      listener.onChange(next);
    }
    for (const listener of [...this.changeListeners]) {
      listener();
    }
  }

  private requestStatus(entry: ProxyEntry): void {
    if (this.disposed || this.pageHidden) return;
    switch (entry.status) {
      case "ready":
        // 代理已就绪但雪碧图未结算：继续查询同一接口，直到雪碧图 ready/failed
        if (
          entry.spriteStatus !== "ready"
          && entry.spriteStatus !== "failed"
          && !entry.controller
          && !entry.pollTimer
        ) {
          void this.fetchStatus(entry);
        }
        return;
      case "failed":
      case "request-failed":
        return;
      case "pending":
        // 重新进入时立即核对一次；轮询仍在进行则等下一次定时器
        if (!entry.controller && !entry.pollTimer) void this.fetchStatus(entry);
        return;
      case "unknown":
        if (!entry.controller) void this.fetchStatus(entry);
        return;
    }
  }

  private async fetchStatus(entry: ProxyEntry, retry = false): Promise<void> {
    if (this.disposed || entry.controller || this.pageHidden) return;
    if (!retry && entry.requestUsers === 0) return;
    if (!retry) {
      if (entry.status === "ready") {
        // 代理就绪后仍要等到雪碧图结算；两者都终态才停止查询
        if (entry.spriteStatus === "ready" || entry.spriteStatus === "failed") return;
      } else if (entry.status === "failed" || entry.status === "request-failed") {
        return;
      }
    }
    const controller = new AbortController();
    entry.controller = controller;
    this.stats.increment("filmstrip.proxy.request");
    this.stats.increment("media.proxy.request");
    if (entry.previewRequestUsers > 0) this.stats.increment("preview.proxy.request");
    let outcome: ProxyOutcome | null = null;
    try {
      outcome = retry
        ? await retryPageProxyStatus(entry.key, controller.signal)
        : await requestPageProxyStatus(entry.key, controller.signal);
    } catch {
      if (!this.disposed && !controller.signal.aborted) outcome = { kind: "request-failed" };
    } finally {
      if (entry.controller === controller) entry.controller = null;
    }
    // 请求可能已被释放、页面隐藏、手动降级、重试或失败回写作废；即使底层
    // 查询已经结算，也不得让迟到结果覆盖调用方的当前状态或重新启动预热。
    if (!outcome || this.disposed || controller.signal.aborted) return;
    this.applyOutcome(entry, outcome);
  }

  private applyOutcome(entry: ProxyEntry, outcome: ProxyOutcome): void {
    switch (outcome.kind) {
      case "ready": {
        const becameReady = entry.status !== "ready";
        entry.status = "ready";
        entry.proxy = outcome.proxy;
        entry.sprite = outcome.sprite;
        entry.spriteStatus = outcome.spriteStatus;
        if (becameReady) entry.pollAttempt = 0;
        rememberPageProxy(entry.key, outcome.proxy, outcome.sprite);
        this.stats.increment("filmstrip.proxy.ready");
        this.stats.increment("media.proxy.ready");
        if (entry.previewRequestUsers > 0) this.stats.increment("preview.proxy.ready");
        // 短代理一就绪就开始整包读取，供波形/胶片条/预览共享；不阻塞当前操作。
        this.prepareBlob(entry);
        this.notify(entry);
        // 代理已可编辑、雪碧图仍在生成：继续轮询同一接口，就绪后胶片条原位切换
        if (outcome.spriteStatus === "pending") {
          this.schedulePoll(entry, retryAfterOf(outcome.spriteRetryAfterMs));
        }
        return;
      }
      case "failed": {
        entry.status = "failed";
        entry.proxy = null;
        this.stats.increment("filmstrip.proxy.failed");
        this.stats.increment("media.proxy.failed");
        if (entry.previewRequestUsers > 0) this.stats.increment("preview.proxy.failed");
        this.clearPollTimer(entry);
        this.notify(entry);
        return;
      }
      case "pending": {
        entry.status = "pending";
        this.notify(entry);
        this.schedulePoll(entry, retryAfterOf(outcome.retryAfterMs));
        return;
      }
      case "request-failed": {
        entry.status = "request-failed";
        entry.proxy = null;
        this.stats.increment("filmstrip.proxy.requestFailed");
        if (entry.previewRequestUsers > 0) this.stats.increment("preview.proxy.requestFailed");
        this.clearPollTimer(entry);
        this.notify(entry);
        return;
      }
      case "cancelled": {
        // 共享查询被取消（会话切换/并发重试）：不是失败，绝不写失败态。
        // 未结算状态回退 unknown 以清除处理中角标；已就绪代理保持可用，
        // 不自动重试，下次进入或重新持有请求时再查询。
        this.stats.increment("filmstrip.proxy.cancelled");
        this.stats.increment("media.proxy.cancelled");
        if (entry.status === "pending") {
          entry.status = "unknown";
          entry.pollAttempt = 0;
          this.notify(entry);
        }
        return;
      }
    }
  }

  private schedulePoll(entry: ProxyEntry, retryAfterMs: number): void {
    if (this.disposed || entry.requestUsers === 0 || entry.pollTimer !== null || this.pageHidden) {
      return;
    }
    const delay = pollDelay(retryAfterMs, entry.pollAttempt);
    entry.pollAttempt += 1;
    this.stats.increment("filmstrip.proxy.poll");
    entry.pollTimer = setTimeout(() => {
      entry.pollTimer = null;
      if (this.disposed || entry.requestUsers === 0) return;
      void this.fetchStatus(entry);
    }, delay);
  }

  /**
   * 全部请求用户离开：停止网络活动；未结算状态（请求失败、处理中）随之作废，
   * 重置为 unknown 并通知，避免素材卡长期显示已过期的角标；下次进入重新查询。
   */
  private pauseRequests(entry: ProxyEntry): void {
    entry.controller?.abort();
    entry.controller = null;
    this.clearPollTimer(entry);
    let changed = false;
    if (entry.status === "request-failed" || entry.status === "pending") {
      entry.status = "unknown";
      entry.pollAttempt = 0;
      changed = true;
    }
    // 雪碧图未结算时一并作废，下次进入重新查询；已就绪描述保留
    if (entry.spriteStatus === "pending") {
      entry.spriteStatus = "unknown";
      changed = true;
    }
    if (changed) {
      // 状态层变化必须传播到订阅方；pending → unknown 的编辑源选择不变，
      // 订阅源组件的监听器不会被误触发，change 订阅用于角标/入口重绘。
      this.notify(entry);
    }
  }

  private clearPollTimer(entry: ProxyEntry): void {
    if (entry.pollTimer === null) return;
    clearTimeout(entry.pollTimer);
    entry.pollTimer = null;
  }
}

/**
 * 编辑器挂载级实例。与胶片运行时相同，StrictMode 的清理推迟到宏任务，
 * 双执行时撤销；只有真正卸载才中止请求并输出统计。
 */
export function useTimelineProxySourcesInstance(): TimelineProxySources {
  const [sources] = useState(() => new TimelineProxySources());
  const disposeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (disposeTimerRef.current !== null) {
      clearTimeout(disposeTimerRef.current);
      disposeTimerRef.current = null;
    }
    return () => {
      disposeTimerRef.current = setTimeout(() => {
        disposeTimerRef.current = null;
        sources.dispose();
      }, 0);
    };
  }, [sources]);
  return sources;
}

const TimelineProxySourceContext = createContext<TimelineProxySources | null>(null);

export const TimelineProxySourceProvider = TimelineProxySourceContext.Provider;

/** 供胶片条登记请求/订阅、预览读取状态使用；没有 Provider 时返回 null。 */
export function useTimelineProxySources(): TimelineProxySources | null {
  return useContext(TimelineProxySourceContext);
}

const NOOP_SUBSCRIBE = (): (() => void) => () => undefined;
const ZERO_VERSION = (): number => 0;

/** 订阅任意源的状态/手动降级变化；用于状态入口与占位重绘。 */
export function useTimelineProxySourceVersion(): number {
  const sources = useTimelineProxySources();
  const subscribe = useCallback(
    (listener: () => void) => sources?.subscribeChanges(listener) ?? NOOP_SUBSCRIBE(),
    [sources],
  );
  const getSnapshot = useCallback(
    () => sources?.getChangeVersion() ?? 0,
    [sources],
  );
  return useSyncExternalStore(subscribe, getSnapshot, ZERO_VERSION);
}
