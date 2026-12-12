/**
 * 时间线按源代理状态共享层（timeline-preview-proxy.md 规则 2 / 5）。
 *
 * - 胶片条与预览定位共享一次按源状态查询、轮询与页面级 ready 缓存；
 *   胶片条的初始 300ms 等待、可见触发与解码源冻结规则保持不变。
 * - 预览只读取状态并按请求窗口持有查询，不复制轮询；首帧不等待代理。
 * - 状态按编辑器挂载实例持有；已就绪代理按逻辑 URL 在页面会话内复用，
 *   未就绪与失败状态不跨挂载复用。
 */
"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { fetchVideoPreviews } from "@/features/canvas/api/file-api";
import { isVideoPreviewsPayload } from "@/features/canvas/api/video-preview-payload";
import { onSessionChange } from "@/lib/session-lifecycle";

import { logMediaStats, MediaStats } from "../frame-service/media-stats";
import type {
  PreviewProxyDescriptor,
  PreviewProxyStatus,
  PreviewProxyStatusProvider,
  PreviewProxyStatusSnapshot,
} from "../preview/preview-proxy-cache";

/** 初次状态查询的最长等待：超时按原源建立订阅，避免打开面板明显延迟。 */
const INITIAL_SELECTION_WAIT_MS = 300;
const POLL_MIN_MS = 1_000;
const POLL_MAX_MS = 5_000;
const RETRY_AFTER_FALLBACK_MS = 1_500;

/**
 * 页面会话内已就绪代理：原源存储 key → 就绪代理（含逻辑 URL 与元数据）。
 * 只保存已就绪结果；失败与未就绪状态随编辑器挂载释放。
 */
const pageReadyProxies = new Map<string, PreviewProxyDescriptor>();

onSessionChange(() => {
  pageReadyProxies.clear();
});

export interface ProxySourceSelection {
  /** 选定的解码源；`settled` 为 false 时表示尚未结算，组件不得建立订阅 */
  readonly src: string | null;
  readonly settled: boolean;
}

interface EntryListener {
  readonly cacheOnly: boolean;
  readonly onChange: (selection: ProxySourceSelection) => void;
  last: ProxySourceSelection | null;
}

interface ProxyEntry {
  readonly key: string;
  status: PreviewProxyStatus;
  /** 就绪代理；仅 ready 时非空 */
  proxy: PreviewProxyDescriptor | null;
  /** 本次挂载内代理解码失败：不再选择代理 */
  proxyFailed: boolean;
  /** 当前共享解码源；null = 初始状态尚未结算 */
  selectedSrc: string | null;
  settled: boolean;
  /** 请求用户总数：胶片条可见片段 + 预览请求窗口 */
  requestUsers: number;
  /** 其中来自预览的请求用户；用于预览统计与“预览侧停止轮询”语义 */
  previewRequestUsers: number;
  /** 解码订阅数量：大于 0 时禁止切换解码源 */
  sourceUsers: number;
  controller: AbortController | null;
  pollTimer: ReturnType<typeof setTimeout> | null;
  initialTimer: ReturnType<typeof setTimeout> | null;
  pollAttempt: number;
  readonly listeners: Set<EntryListener>;
}

type ProxyOutcome =
  | { kind: "ready"; proxy: PreviewProxyDescriptor }
  | { kind: "failed" }
  | { kind: "pending"; retryAfterMs: number }
  | { kind: "request-failed" };

function pollDelay(baseMs: number, attempt: number): number {
  const exponential = baseMs * 1.5 ** Math.min(attempt, 4);
  const jittered = exponential * (0.85 + Math.random() * 0.3);
  return Math.round(Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, jittered)));
}

function retryAfterOf(proxy: {
  readonly status: "pending" | "running";
  readonly retry_after_ms: number;
}): number {
  const value = proxy.retry_after_ms;
  return Number.isFinite(value) && value > 0
    ? Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, value))
    : RETRY_AFTER_FALLBACK_MS;
}

function sameSelection(
  left: ProxySourceSelection | null,
  right: ProxySourceSelection,
): boolean {
  return left !== null && left.src === right.src && left.settled === right.settled;
}

/**
 * 按编辑器挂载共享的代理状态与源选择。StrictMode 的双执行不会重复发起查询：
 * 同一源的请求按 entry 单飞。
 */
export class TimelineProxySources implements PreviewProxyStatusProvider {
  private readonly entries = new Map<string, ProxyEntry>();
  private readonly stats = new MediaStats();
  private disposed = false;

  /** 渲染期读取：无 entry 时只查页面缓存，不产生请求 */
  selectionOf(key: string, cacheOnly: boolean): ProxySourceSelection {
    if (this.disposed) return { src: key, settled: true };
    const entry = this.entries.get(key);
    if (!entry) {
      const cached = pageReadyProxies.get(key) ?? null;
      if (cacheOnly) return { src: cached?.url ?? key, settled: true };
      return cached
        ? { src: cached.url, settled: true }
        : { src: null, settled: false };
    }
    return this.computeSelection(entry, cacheOnly);
  }

  observe(
    key: string,
    cacheOnly: boolean,
    onChange: (selection: ProxySourceSelection) => void,
  ): () => void {
    if (this.disposed) return () => undefined;
    const entry = this.entryFor(key);
    const listener: EntryListener = { cacheOnly, onChange, last: null };
    entry.listeners.add(listener);
    const current = this.computeSelection(entry, cacheOnly);
    listener.last = current;
    onChange(current);
    return () => {
      entry.listeners.delete(listener);
    };
  }

  /** 胶片条可见普通片段持有：驱动状态查询与轮询，释放后停止本侧网络活动。 */
  retainRequest(key: string): () => void {
    return this.retain(key, false);
  }

  /** 预览请求窗口持有：与胶片条共享同一查询/轮询链，只增加预览统计口径。 */
  retainPreviewRequest(key: string): () => void {
    return this.retain(key, true);
  }

  /** 解码订阅持有：`sourceUsers > 0` 期间冻结当前源，避免订阅中途换代。 */
  retainSource(key: string): () => void {
    if (this.disposed) return () => undefined;
    const entry = this.entryFor(key);
    entry.sourceUsers += 1;
    return () => {
      if (this.disposed) return;
      entry.sourceUsers = Math.max(0, entry.sourceUsers - 1);
    };
  }

  /** 预览定位读取当前按源状态；不等待、不触发请求。 */
  previewStatusOf(key: string): PreviewProxyStatusSnapshot {
    if (this.disposed) return { status: "failed", proxy: null };
    const entry = this.entries.get(key);
    if (!entry) {
      const cached = pageReadyProxies.get(key) ?? null;
      return cached
        ? { status: "ready", proxy: cached }
        : { status: "unknown", proxy: null };
    }
    if (entry.proxyFailed) return { status: "failed", proxy: null };
    return {
      status: entry.status,
      proxy: entry.status === "ready" ? entry.proxy : null,
    };
  }

  /**
   * 运行时上报源解码失败：只处理代理源。切回原源并删除页面缓存，本次挂载内
   * 不再选择代理；订阅者由状态通知驱动重订。
   */
  reportSourceFailure(failedSrc: string): void {
    if (this.disposed) return;
    for (const entry of this.entries.values()) {
      if (entry.proxy?.url !== failedSrc) continue;
      pageReadyProxies.delete(entry.key);
      entry.proxyFailed = true;
      entry.status = "failed";
      entry.proxy = null;
      this.stats.increment("filmstrip.proxy.fallback");
      this.stats.increment("preview.proxy.fallback.decode");
      this.select(entry, entry.key);
      this.notify(entry);
    }
    // 页面缓存可能来自胶片条而没有本地 entry；同样必须删除，避免下一次
    // 挂载继续选择已经解码失败的 URL。
    for (const [key, proxy] of [...pageReadyProxies]) {
      if (proxy.url === failedSrc) pageReadyProxies.delete(key);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.entries.values()) {
      entry.controller?.abort();
      entry.controller = null;
      this.clearTimers(entry);
      entry.listeners.clear();
    }
    this.entries.clear();
    logMediaStats(this.stats, "timeline.proxy");
  }

  private retain(key: string, preview: boolean): () => void {
    if (this.disposed) return () => undefined;
    const entry = this.entryFor(key);
    entry.requestUsers += 1;
    if (preview) entry.previewRequestUsers += 1;
    if (entry.requestUsers === 1) this.requestStatus(entry);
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
    const cached = pageReadyProxies.get(key) ?? null;
    const entry: ProxyEntry = {
      key,
      status: cached ? "ready" : "unknown",
      proxy: cached,
      proxyFailed: false,
      selectedSrc: cached?.url ?? null,
      settled: cached !== null,
      requestUsers: 0,
      previewRequestUsers: 0,
      sourceUsers: 0,
      controller: null,
      pollTimer: null,
      initialTimer: null,
      pollAttempt: 0,
      listeners: new Set(),
    };
    this.entries.set(key, entry);
    return entry;
  }

  private computeSelection(entry: ProxyEntry, cacheOnly: boolean): ProxySourceSelection {
    if (cacheOnly) {
      // 只读消费者复用主片段当前源；没有选择时按页面缓存/原源立即结算，不等待
      if (entry.settled && entry.selectedSrc != null) {
        return { src: entry.selectedSrc, settled: true };
      }
      return { src: pageReadyProxies.get(entry.key)?.url ?? entry.key, settled: true };
    }
    if (!entry.settled || entry.selectedSrc == null) {
      return { src: null, settled: false };
    }
    // 全部订阅已退出：下一次进入按最新状态重选（代理就绪则升级，失败则回退）
    if (entry.sourceUsers === 0) {
      const best = this.bestSrc(entry);
      if (best !== entry.selectedSrc) this.select(entry, best);
    }
    return { src: entry.selectedSrc, settled: true };
  }

  private bestSrc(entry: ProxyEntry): string {
    if (!entry.proxyFailed) {
      const proxy =
        entry.status === "ready" && entry.proxy
          ? entry.proxy.url
          : pageReadyProxies.get(entry.key)?.url ?? null;
      if (proxy) return proxy;
    }
    return entry.key;
  }

  private select(entry: ProxyEntry, src: string): void {
    const changed = entry.selectedSrc !== src || !entry.settled;
    entry.selectedSrc = src;
    entry.settled = true;
    if (!changed) return;
    this.stats.increment(
      src === entry.key
        ? "filmstrip.proxy.selected.source"
        : "filmstrip.proxy.selected.proxy",
    );
  }

  private settleOriginal(entry: ProxyEntry): void {
    if (entry.settled) return;
    this.select(entry, entry.key);
  }

  private selectBest(entry: ProxyEntry): void {
    if (entry.sourceUsers > 0) return;
    this.select(entry, this.bestSrc(entry));
  }

  private notify(entry: ProxyEntry): void {
    for (const listener of [...entry.listeners]) {
      if (!entry.listeners.has(listener)) continue;
      const next = this.computeSelection(entry, listener.cacheOnly);
      if (sameSelection(listener.last, next)) continue;
      listener.last = next;
      listener.onChange(next);
    }
  }

  private requestStatus(entry: ProxyEntry): void {
    if (this.disposed || entry.requestUsers === 0) return;
    switch (entry.status) {
      case "ready":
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

  private async fetchStatus(entry: ProxyEntry): Promise<void> {
    if (this.disposed || entry.controller || entry.requestUsers === 0) return;
    if (entry.status === "ready" || entry.status === "failed" || entry.status === "request-failed") {
      return;
    }
    const controller = new AbortController();
    entry.controller = controller;
    if (!entry.settled && entry.initialTimer === null) {
      entry.initialTimer = setTimeout(() => {
        entry.initialTimer = null;
        if (this.disposed || entry.settled) return;
        this.settleOriginal(entry);
        this.notify(entry);
      }, INITIAL_SELECTION_WAIT_MS);
    }
    this.stats.increment("filmstrip.proxy.request");
    if (entry.previewRequestUsers > 0) this.stats.increment("preview.proxy.request");
    let outcome: ProxyOutcome | null = null;
    try {
      const response = await fetchVideoPreviews(entry.key, false, controller.signal);
      if (!this.disposed && !controller.signal.aborted) {
        outcome = await this.readOutcome(response);
      }
    } catch {
      if (!this.disposed && !controller.signal.aborted) outcome = { kind: "request-failed" };
    } finally {
      if (entry.controller === controller) entry.controller = null;
    }
    if (!outcome || this.disposed) return;
    this.applyOutcome(entry, outcome);
  }

  private async readOutcome(response: Response): Promise<ProxyOutcome> {
    if (!response.ok) return { kind: "request-failed" };
    let payload: unknown = null;
    try {
      const json = (await response.json()) as { data?: unknown };
      payload = json.data ?? null;
    } catch {
      payload = null;
    }
    if (!isVideoPreviewsPayload(payload)) return { kind: "request-failed" };
    const proxy = payload.proxy;
    if (proxy.status === "ready") {
      return {
        kind: "ready",
        proxy: {
          url: proxy.url,
          duration: proxy.duration,
          width: proxy.width,
          height: proxy.height,
          fps: proxy.fps,
        },
      };
    }
    if (proxy.status === "failed") return { kind: "failed" };
    return { kind: "pending", retryAfterMs: retryAfterOf(proxy) };
  }

  private applyOutcome(entry: ProxyEntry, outcome: ProxyOutcome): void {
    switch (outcome.kind) {
      case "ready": {
        entry.status = "ready";
        entry.proxy = outcome.proxy;
        entry.proxyFailed = false;
        pageReadyProxies.set(entry.key, outcome.proxy);
        this.stats.increment("filmstrip.proxy.ready");
        if (entry.previewRequestUsers > 0) this.stats.increment("preview.proxy.ready");
        this.clearInitialTimer(entry);
        if (entry.sourceUsers > 0) {
          // 订阅存续期间不切换：留到全部退出后的下一次进入
          this.stats.increment("filmstrip.proxy.readyDuringActive");
        } else {
          this.selectBest(entry);
        }
        this.notify(entry);
        return;
      }
      case "failed": {
        entry.status = "failed";
        entry.proxy = null;
        this.stats.increment("filmstrip.proxy.failed");
        if (entry.previewRequestUsers > 0) this.stats.increment("preview.proxy.failed");
        this.clearInitialTimer(entry);
        this.settleOriginal(entry);
        this.notify(entry);
        return;
      }
      case "pending": {
        entry.status = "pending";
        this.clearInitialTimer(entry);
        this.settleOriginal(entry);
        this.notify(entry);
        this.schedulePoll(entry, outcome.retryAfterMs);
        return;
      }
      case "request-failed": {
        entry.status = "request-failed";
        entry.proxy = null;
        this.stats.increment("filmstrip.proxy.requestFailed");
        if (entry.previewRequestUsers > 0) {
          this.stats.increment("preview.proxy.requestFailed");
        }
        this.clearInitialTimer(entry);
        this.clearPollTimer(entry);
        this.settleOriginal(entry);
        this.notify(entry);
        return;
      }
    }
  }

  private schedulePoll(entry: ProxyEntry, retryAfterMs: number): void {
    if (this.disposed || entry.requestUsers === 0 || entry.pollTimer !== null) return;
    const delay = pollDelay(retryAfterMs, entry.pollAttempt);
    entry.pollAttempt += 1;
    this.stats.increment("filmstrip.proxy.poll");
    entry.pollTimer = setTimeout(() => {
      entry.pollTimer = null;
      if (this.disposed || entry.requestUsers === 0) return;
      void this.fetchStatus(entry);
    }, delay);
  }

  /** 全部请求用户离开：停止网络活动；请求级失败在此重置，下次进入重试一次。 */
  private pauseRequests(entry: ProxyEntry): void {
    entry.controller?.abort();
    entry.controller = null;
    this.clearTimers(entry);
    if (entry.status === "request-failed") entry.status = "unknown";
  }

  private clearInitialTimer(entry: ProxyEntry): void {
    if (entry.initialTimer === null) return;
    clearTimeout(entry.initialTimer);
    entry.initialTimer = null;
  }

  private clearPollTimer(entry: ProxyEntry): void {
    if (entry.pollTimer === null) return;
    clearTimeout(entry.pollTimer);
    entry.pollTimer = null;
  }

  private clearTimers(entry: ProxyEntry): void {
    this.clearInitialTimer(entry);
    this.clearPollTimer(entry);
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
