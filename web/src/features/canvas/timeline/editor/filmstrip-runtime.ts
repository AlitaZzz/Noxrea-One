/**
 * 时间线胶片运行时（规则 10.15.3.3 / 10.15.5）。
 *
 * - 编辑器挂载级实例：共享 64 MiB blob URL 缓存、全局单执行槽的调度器、
 *   页面会话内的源显示尺寸/首帧元数据与单源预算；
 * - 媒体解码全部由胶片条专用的 MediaSessionPool/Worker 完成；主线程只把 L1
 *   位图转成 JPEG blob URL 交给 DOM `<img>`；源地址由主线程解析，Worker 按
 *   HTTP Range 读取，不预取整文件 Blob；
 * - 每个源一个 `SourceSession`，持有在途请求与取消信号；订阅只登记缓存键
 *   等待引用，同一缓存键只有一个 `TileRequest`，批次广播同一 blob URL；
 * - 零等待者结算延后一个微任务，StrictMode/同提交内退订重订复用原请求；
 * - 取消不写负缓存、不标记源不可用；缓存按引用计数保护相交片段正在显示的
 *   块，LRU 只在无引用条目中驱逐；
 * - 导出冻结只阻断新工作，不清缓存、不取消会话；播放/拖动则额外中止在途批次
 *   （epoch 失效 + AbortSignal），避免后台采样与预览/拖动争用 CPU 与网络；
 *   恢复后按当前计划重新调度，取消不写负缓存；
 * - 源级失败只在当次尝试内生效：共享状态层重新放行该源（手动重试成功）后，
 *   新订阅重新描述/取帧，运行时不在挂载内永久拉黑失败源。
 */
"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";

import type { ProxyMediaCache } from "../source/proxy-media-cache";
import { rememberTimelineVideoDisplaySize, timelineVideoDisplaySize } from "../source-probe";
import {
  FILMSTRIP_MAX_CACHE_BYTES,
  FILMSTRIP_SOURCE_TOTAL_TIMEOUT_MS,
  filmstripCacheKey,
  type FilmstripPlan,
  planFilmstrip,
} from "./filmstrip";
import {
  type FilmstripFrameSource,
  WorkerFilmstripFrameSource,
} from "./filmstrip-frame-source";
import {
  decodeFilmstripTiles,
  type FilmstripDecodeTile,
} from "./filmstrip-worker-decoder";

/** 源级失败原因（开发期诊断）：不改变失败判定、缓存或重试语义。 */
export type FilmstripSourceFailureReason =
  | "describe-failed"
  | "tiles-failed"
  | "budget"
  | "batch-start-error"
  | "step-error";

export interface FilmstripSubscriberSpec {
  src: string;
  clipIn: number;
  clipOut: number;
  clipWidth: number;
  dpr: number;
  /** 可视窗口（片段内 CSS px）；缺省规划整个片段 */
  visibleStart?: number;
  visibleEnd?: number;
  /**
   * 只读缓存（换位浮层）：只绑定已经解码并缓存的块，缺失键保留海报；
   * 不打开源、不登记新请求、不扩展会话生命周期（10.15.3.2.4 / 10.15.9.52）。
   * 源元数据尚未缓存时同样不做任何采样准备，浮层直接回退海报。
   */
  cacheOnly?: boolean;
  onPlan: (plan: FilmstripPlan) => void;
  onTile: (tick: number, url: string) => void;
  /**
   * 源被判为不可用（描述失败、批次失败或单源预算耗尽）时通知同源订阅者；
   * 胶片条据此上报共享状态层并显示占位。同一失败尝试只通知一次；
   * 状态层重新放行后的新订阅会重新尝试。
   */
  onSourceFailed?: (src: string) => void;
}

/** 持有引用的缓存快照：`keys` 必须在快照被替换或组件卸载时交还。 */
export interface FilmstripCachedSnapshot {
  readonly urls: ReadonlyMap<number, string>;
  readonly keys: readonly string[];
}

interface SourceMeta {
  width: number;
  height: number;
  firstPlayableTick: number;
}

interface CacheEntry {
  url: string;
  bytes: number;
  refs: number;
  /** 解码得到的 blob URL 与帧租约由该批次持有 */
  tile: FilmstripDecodeTile;
}

interface TileRequest {
  key: string;
  tick: number;
  decodeWidth: number;
  decodeHeight: number;
  /** 可重建请求：未开始的空请求可被微任务清扫，缓存饱和回退的请求可再次调度 */
  queued: boolean;
  /** 仍在等待该键的订阅者；缓存引用只在结果绑定到 `<img>` 后另行获取 */
  waiters: Set<number>;
}

interface DecodeBatch {
  /** 批次开始时的会话 epoch；会话取消/清缓存后晚到结果按它丢弃 */
  epoch: number;
  requests: TileRequest[];
  controller: AbortController;
  promise: Promise<void>;
}

interface SourceSession {
  src: string;
  meta: SourceMeta | null;
  /** 元数据探测：只读取会话内探测缓存，不打开媒体流 */
  metaProbe: Promise<boolean> | null;
  pending: Map<string, TileRequest>;
  /** 等待源元数据后才能排计划的订阅者 */
  pendingPlans: Set<number>;
  batch: DecodeBatch | null;
  /** 会话取消代数；晚到的解码结果必须与批次代数一致 */
  epoch: number;
  queued: boolean;
  /** 缓存饱和：保留请求但暂停调度，引用释放或新订阅后重试 */
  blocked: boolean;
  sweepScheduled: boolean;
  /** 本次挂载中该源已失败的解码块数；全失败判定用 */
  failedTiles: number;
  /** 本次尝试已标记源失败并通知；新订阅视为新一轮尝试时清除 */
  failureNotified: boolean;
}

interface Subscriber {
  id: number;
  spec: FilmstripSubscriberSpec;
  cancelled: boolean;
  planned: boolean;
  session: SourceSession;
  /** 在途请求键；与缓存引用 `acquired` 分开计数 */
  waiting: Set<string>;
  /** 已交付并绑定到 `<img>` 的条目身份，按条目而非键记录 */
  acquired: Map<string, CacheEntry>;
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface FilmstripRuntimeOptions {
  /** 帧源注入点；缺省创建胶片条专用的 Worker 帧源 */
  frameSource?: FilmstripFrameSource;
  /**
   * 运行时自建 Worker 帧源使用的共享代理 Blob 查询；注入 `frameSource` 时忽略。
   * 经此入口创建的帧源归运行时所有，`dispose()` 会释放其 Worker/会话。
   */
  blobOf?: (src: string) => Blob | null;
  /**
   * 源被判为不可用时的诊断回调：每次失败尝试至多一次，先于订阅者通知。
   * 只用于开发期原因统计，不参与失败判定；调用方应传入稳定引用。
   */
  onSourceUnavailable?: (reason: FilmstripSourceFailureReason) => void;
}

export class FilmstripRuntime {
  private readonly frameSource: FilmstripFrameSource;
  private readonly ownsFrameSource: boolean;
  private readonly onSourceUnavailable: ((reason: FilmstripSourceFailureReason) => void) | null;
  private readonly entries = new Map<string, CacheEntry>();
  private readonly failedKeys = new Set<string>();
  private readonly sourceMeta = new Map<string, SourceMeta>();
  /** 单源 300 秒预算只累计实际解码/编码/打开源的耗时，暂停与导出挂起不计（10.15.3.3.6） */
  private readonly sourceActiveMs = new Map<string, number>();
  /** 该源本次挂载是否产出过可用块；全失败判定用它区分「部分计划失败」 */
  private readonly sourceHasSuccess = new Set<string>();
  private readonly subscribers = new Map<number, Subscriber>();
  private readonly sessions = new Map<string, SourceSession>();
  private readonly queue: SourceSession[] = [];
  private bytes = 0;
  private nextId = 1;
  private running = false;
  private wakeRequested = false;
  private disposed = false;
  private listening = false;
  private playbackActive = false;
  private scrubbingActive = false;
  private suspended = false;
  private frozen = false;

  constructor(options: FilmstripRuntimeOptions = {}) {
    // 编辑器挂载内复用同一帧源：解码会话与 Worker 生命周期和运行时对齐。
    // 注入帧源由调用方共享，运行时不代为释放；自建帧源（含代理 Blob 查询）
    // 归运行时所有，卸载时必须一并释放 Worker 与会话。
    this.ownsFrameSource = options.frameSource === undefined;
    this.onSourceUnavailable = options.onSourceUnavailable ?? null;
    this.frameSource = options.frameSource ?? new WorkerFilmstripFrameSource(
      options.blobOf ? { blobOf: options.blobOf } : undefined,
    );
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get isFrozen(): boolean {
    return this.frozen;
  }

  /** 首次订阅时挂可见性监听：构造无 DOM 副作用，StrictMode 丢弃的实例可被回收 */
  private ensureListening(): void {
    if (this.listening || typeof document === "undefined") return;
    this.listening = true;
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  /**
   * 播放开始/结束门控：播放期间暂停后台采样，并中止在途批次。
   * 已缓存块与订阅原样保留；结束播放后按当前计划重新调度。
   */
  setPlaybackActive(active: boolean): void {
    if (this.playbackActive === active) return;
    this.playbackActive = active;
    this.refreshSuspension();
  }

  /**
   * 播放头拖动门控：拖动期间同样中止后台采样，避免解码与 scrub/exact 争用。
   * 与播放门控独立，任一为真都保持挂起。
   */
  setScrubbingActive(active: boolean): void {
    if (this.scrubbingActive === active) return;
    this.scrubbingActive = active;
    this.refreshSuspension();
  }

  private refreshSuspension(): void {
    const suspended = this.playbackActive || this.scrubbingActive;
    if (suspended === this.suspended) return;
    this.suspended = suspended;
    if (suspended) {
      this.abortBatches();
      return;
    }
    for (const session of this.sessions.values()) {
      if (!session.blocked && this.hasWork(session)) this.enqueue(session);
    }
    this.wake();
  }

  /**
   * 中止在途批次：先抬 epoch，晚到结果按过期丢弃；AbortSignal 让主线程请求
   * 立即失败，Worker 通过 cancel-requests 丢弃尚未开始的排队请求。
   * 不清理 pending / waiters，恢复后可重新组成同一批请求。
   */
  private abortBatches(): void {
    for (const session of this.sessions.values()) {
      if (!session.batch) continue;
      session.epoch += 1;
      this.releaseBatch(session);
    }
  }

  /**
   * 导出冻结：与播放/隐藏共用 `isActive()` 门控，只阻断新工作。
   * 不取消在途请求、不卸载 tile、不 revoke URL、不动订阅与引用；解冻后原样继续。
   */
  setFrozen(frozen: boolean): void {
    if (this.frozen === frozen || this.disposed) return;
    this.frozen = frozen;
    if (!frozen) this.wake();
  }

  subscribe(spec: FilmstripSubscriberSpec): () => void {
    if (this.disposed) return () => undefined;
    this.ensureListening();
    const session = this.sessionFor(spec.src);
    const subscriber: Subscriber = {
      id: this.nextId,
      spec,
      cancelled: false,
      planned: false,
      session,
      waiting: new Set(),
      acquired: new Map(),
    };
    this.nextId += 1;
    this.subscribers.set(subscriber.id, subscriber);
    // 上一次源级失败后共享状态层仍放行了该源（手动重试成功）：新订阅是
    // 新一轮尝试，清掉上一轮失败记忆并重新描述/取帧。
    if (session.failureNotified && !spec.cacheOnly) {
      this.rearmSession(session);
    }
    if (session.meta) {
      this.planSubscriber(subscriber, session);
    } else if (!spec.cacheOnly) {
      // 只读缓存没有元数据就不可能命中：不排待计划、不打开源
      session.pendingPlans.add(subscriber.id);
      this.enqueue(session);
      this.wake();
    }
    return () => this.unsubscribe(subscriber.id);
  }

  /** 按当前元数据生成计划；只查表，不获取引用、不登记请求 */
  cachedPlan(spec: Omit<FilmstripSubscriberSpec, "onPlan" | "onTile">): FilmstripPlan | null {
    const session = this.sessions.get(spec.src);
    const meta = session?.meta;
    if (!meta) return null;
    return planFilmstrip({
      clipIn: spec.clipIn,
      clipOut: spec.clipOut,
      clipWidth: spec.clipWidth,
      displayWidth: meta.width,
      displayHeight: meta.height,
      dpr: spec.dpr,
      firstPlayableTick: meta.firstPlayableTick,
      visibleStart: spec.visibleStart,
      visibleEnd: spec.visibleEnd,
    });
  }

  /**
   * 真正销毁时的缓存清理：取消全部在途会话并释放全部 blob URL。
   * 导出只调用 `setFrozen`，不再经过此处；除 dispose 外没有调用方。
   */
  private clearCache(): void {
    const sessions = [...this.sessions.values()];
    for (const session of sessions) this.abortSession(session);
    this.queue.length = 0;
    for (const session of sessions) session.queued = false;
    for (const subscriber of this.subscribers.values()) {
      subscriber.waiting.clear();
      subscriber.acquired.clear();
    }
    for (const entry of this.entries.values()) entry.tile.close();
    this.entries.clear();
    this.bytes = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.listening && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.listening = false;
    this.clearCache();
    this.sessions.clear();
    this.subscribers.clear();
    this.queue.length = 0;
    this.failedKeys.clear();
    this.sourceMeta.clear();
    this.sourceActiveMs.clear();
    this.sourceHasSuccess.clear();
    this.bytes = 0;
    this.wakeRequested = false;
    if (this.ownsFrameSource) this.frameSource.dispose();
  }

  /** 可见性不缓存：`isActive()` 实时读取，监听只负责恢复可见时唤醒调度 */
  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState !== "hidden") this.wake();
  };

  private isActive(): boolean {
    return (
      !this.disposed &&
      !this.suspended &&
      !this.frozen &&
      (typeof document === "undefined" || document.visibilityState !== "hidden")
    );
  }

  private wake(): void {
    this.wakeRequested = true;
    if (!this.running) void this.pump();
  }

  private enqueue(session: SourceSession): void {
    if (session.queued) return;
    session.queued = true;
    this.queue.push(session);
  }

  /** 缓存引用释放后重试被饱和阻塞的会话；每个引用释放最多重试一次 */
  private wakeBlockedSessions(): void {
    let woke = false;
    for (const session of this.sessions.values()) {
      if (!session.blocked) continue;
      session.blocked = false;
      if (this.hasWork(session)) {
        this.enqueue(session);
        woke = true;
      }
    }
    if (woke) this.wake();
  }

  private async pump(): Promise<void> {
    if (this.running || this.disposed) return;
    this.running = true;
    try {
      do {
        this.wakeRequested = false;
        await this.drain();
      } while (this.wakeRequested && !this.disposed);
    } finally {
      this.running = false;
    }
  }

  /** 全局单执行槽：每次只推进一个会话的一步，块间让出事件循环 */
  private async drain(): Promise<void> {
    while (!this.disposed && this.isActive() && this.queue.length > 0) {
      const session = this.queue.shift();
      if (!session) break;
      session.queued = false;
      if (!this.hasWork(session)) {
        this.closeIdle(session);
        continue;
      }
      if (session.blocked) continue;
      const epoch = session.epoch;
      try {
        await this.stepSession(session);
      } catch {
        // 在途描述可能在被取消换代后才抛错：旧尝试的错误不得中止新尝试。
        if (session.epoch === epoch) this.failSource(session, "step-error");
      }
      if (this.disposed) return;
      if (this.hasWork(session)) {
        if (!session.blocked) this.enqueue(session);
      } else {
        this.closeIdle(session);
      }
      await yieldEventLoop();
    }
  }

  private hasWork(session: SourceSession): boolean {
    if (session.pendingPlans.size > 0) return true;
    for (const request of session.pending.values()) {
      if (request.waiters.size > 0) return true;
    }
    return false;
  }

  private sessionFor(src: string): SourceSession {
    const existing = this.sessions.get(src);
    if (existing) return existing;
    const session: SourceSession = {
      src,
      meta: this.sourceMeta.get(src) ?? null,
      metaProbe: null,
      pending: new Map(),
      pendingPlans: new Set(),
      batch: null,
      epoch: 0,
      queued: false,
      blocked: false,
      sweepScheduled: false,
      failedTiles: 0,
      failureNotified: false,
    };
    this.sessions.set(src, session);
    return session;
  }

  private unsubscribe(id: number): void {
    const subscriber = this.subscribers.get(id);
    if (!subscriber) return;
    subscriber.cancelled = true;
    this.subscribers.delete(id);
    const session = subscriber.session;
    session.pendingPlans.delete(id);
    for (const key of subscriber.waiting) {
      const request = session.pending.get(key);
      if (!request) continue;
      request.waiters.delete(id);
      // 未开始的空请求由微任务清扫；运行中的请求保留到结算，避免错过同 tick 重订
    }
    subscriber.waiting.clear();
    for (const key of subscriber.acquired.keys()) this.release(subscriber, key);
    this.scheduleSweep(session);
    this.wakeBlockedSessions();
  }

  private scheduleSweep(session: SourceSession): void {
    if (session.sweepScheduled) return;
    session.sweepScheduled = true;
    queueMicrotask(() => {
      session.sweepScheduled = false;
      if (this.disposed) return;
      this.sweepSession(session);
    });
  }

  /**
   * 零等待者结算延后一个微任务：同一提交内的退订重订会先加入原请求；
   * 微任务执行时仍无等待者才取消请求，运行中的当前块允许完成但结果丢弃。
   */
  private sweepSession(session: SourceSession): void {
    for (const [key, request] of [...session.pending]) {
      if (!request.queued || request.waiters.size > 0) continue;
      session.pending.delete(key);
    }
    if (this.hasWork(session)) return;
    this.maybeMarkSourceFailed(session);
    this.abortSession(session);
  }

  /** 会话取消：epoch 失效晚到结果，AbortSignal 取消在途 Worker 请求 */
  private abortSession(session: SourceSession): void {
    session.epoch += 1;
    session.metaProbe = null;
    this.releaseBatch(session);
    for (const [key, request] of session.pending) {
      for (const id of request.waiters) {
        const subscriber = this.subscribers.get(id);
        subscriber?.waiting.delete(key);
      }
      request.waiters.clear();
    }
    session.pending.clear();
    session.pendingPlans.clear();
    session.blocked = false;
  }

  private closeIdle(session: SourceSession): void {
    if (this.hasWork(session)) return;
    this.maybeMarkSourceFailed(session);
    this.abortSession(session);
  }

  private failSource(session: SourceSession, reason: FilmstripSourceFailureReason): void {
    this.markSourceUnavailable(session, reason);
    this.abortSession(session);
  }

  /**
   * 标记本次尝试的源失败并通知同源订阅者。同一尝试只通知一次，避免同源
   * 多个失败路径（描述失败、批次失败、预算耗尽）重复触发上层。
   */
  private markSourceUnavailable(
    session: SourceSession,
    reason: FilmstripSourceFailureReason,
  ): void {
    if (session.failureNotified) return;
    session.failureNotified = true;
    try {
      this.onSourceUnavailable?.(reason);
    } catch {
      // 诊断回调失败不影响源失效判定
    }
    for (const subscriber of [...this.subscribers.values()]) {
      if (subscriber.cancelled || this.subscribers.get(subscriber.id) !== subscriber) continue;
      if (subscriber.session !== session) continue;
      try {
        subscriber.spec.onSourceFailed?.(session.src);
      } catch {
        // 订阅方处理失败不影响源失效判定
      }
    }
  }

  /**
   * 新一轮尝试：共享状态层重新放行该源（手动重试成功）后，清掉上一轮
   * 源级失败留下的本地记忆。源是否失败由共享状态层唯一决定，运行时
   * 不在挂载内永久拉黑失败源。
   */
  private rearmSession(session: SourceSession): void {
    session.failureNotified = false;
    session.failedTiles = 0;
    const prefix = `${session.src}|`;
    for (const key of [...this.failedKeys]) {
      if (key.startsWith(prefix)) this.failedKeys.delete(key);
    }
  }

  /**
   * 推进一个会话：读取会话内元数据 / 排计划 / 启动一批 Worker 解码。
   */
  private async stepSession(session: SourceSession): Promise<void> {
    if (this.disposed || !this.isActive()) return;

    if (session.meta) {
      this.planPending(session);
    } else {
      if (session.pendingPlans.size === 0) return;
      const ready = await this.ensureMeta(session);
      if (!ready || !session.meta) return;
      this.planPending(session);
    }

    if (!this.hasWork(session) || session.failureNotified) return;
    if (!this.isActive() || this.disposed) return;
    if (this.sourceBudgetExceeded(session.src)) {
      this.failSource(session, "budget");
      return;
    }

    if (!session.batch) {
      try {
        if (!this.startBatch(session)) return;
      } catch {
        this.failSource(session, "batch-start-error");
        return;
      }
    }
    const batch = session.batch;
    if (!batch) return;
    await batch.promise;
    if (this.disposed || session.epoch !== batch.epoch) return;
    if (session.batch === batch) this.releaseBatch(session);
    if (session.blocked) return;
    if (!this.hasWork(session)) this.closeIdle(session);
  }

  private planPending(session: SourceSession): void {
    for (const id of [...session.pendingPlans]) {
      const subscriber = this.subscribers.get(id);
      if (!subscriber || subscriber.cancelled) {
        session.pendingPlans.delete(id);
        continue;
      }
      this.planSubscriber(subscriber, session);
    }
  }

  /**
   * 排计划：缓存命中立即交付并获取引用；缺失键加入/复用键级请求。
   * 该函数可能被同步调用（元数据已缓存）或在打开源后由调度器调用。
   */
  private planSubscriber(subscriber: Subscriber, session: SourceSession): void {
    session.pendingPlans.delete(subscriber.id);
    if (subscriber.cancelled || this.disposed || subscriber.planned) return;
    const meta = session.meta;
    if (!meta) return;
    const spec = subscriber.spec;
    const plan = planFilmstrip({
      clipIn: spec.clipIn,
      clipOut: spec.clipOut,
      clipWidth: spec.clipWidth,
      displayWidth: meta.width,
      displayHeight: meta.height,
      dpr: spec.dpr,
      firstPlayableTick: meta.firstPlayableTick,
      visibleStart: spec.visibleStart,
      visibleEnd: spec.visibleEnd,
    });
    if (!plan) {
      this.scheduleSweep(session);
      return;
    }

    subscriber.planned = true;
    this.notifyPlan(subscriber, plan);
    // onPlan 同步退订时不得继续为该订阅登记请求/引用
    if (subscriber.cancelled || this.subscribers.get(subscriber.id) !== subscriber) return;

    let requested = false;
    for (const tick of plan.ticks) {
      if (subscriber.cancelled || this.subscribers.get(subscriber.id) !== subscriber) break;
      const key = filmstripCacheKey(session.src, tick, plan.decodeWidth, plan.decodeHeight);
      const entry = this.entries.get(key);
      if (entry) {
        if (this.acquire(subscriber, key)) {
          this.sourceHasSuccess.add(session.src);
          this.notifyTile(subscriber, tick, entry.url);
        }
        continue;
      }
      // 只读缓存只消费命中：缺失键既不新建请求，也不并入他人在途请求，
      // 保证换位浮层不追加任何采样/解码（10.15.9.52）
      if (spec.cacheOnly) continue;
      if (this.failedKeys.has(key)) continue;
      if (session.failureNotified) continue;
      let request = session.pending.get(key);
      if (!request) {
        request = {
          key,
          tick,
          decodeWidth: plan.decodeWidth,
          decodeHeight: plan.decodeHeight,
          queued: true,
          waiters: new Set(),
        };
        session.pending.set(key, request);
      }
      request.waiters.add(subscriber.id);
      subscriber.waiting.add(key);
      requested = true;
    }

    if (requested) {
      // 新订阅/新键可能让饱和会话重新获得可驱逐空间
      session.blocked = false;
      this.enqueue(session);
      this.wake();
    }
    // 无请求时由微任务清扫在全源空闲后统一做失败判定
    this.scheduleSweep(session);
  }

  /**
   * 源级全失败：本次尝试尚无成功块、至少一块解码失败，且已无其他待解码
   * 请求/待计划订阅时标记失败并通知状态层；是否再次尝试由状态层决定。
   */
  private maybeMarkSourceFailed(session: SourceSession): void {
    if (this.sourceHasSuccess.has(session.src)) return;
    if (session.failedTiles === 0) return;
    if (this.hasWork(session)) return;
    this.markSourceUnavailable(session, "tiles-failed");
  }

  /**
   * 元数据优先读导入阶段的会话探测缓存；已保存文档在页面重载后没有缓存，
   * 由胶片专用 Worker 打开源并回报显示尺寸（canvas-timeline-node 10.15.3.1「数据与适用范围」第 2–3 条），主线程不建媒体流。
   * 同一次尝试内只描述一次；描述失败标记本次尝试失败，重新订阅后重新尝试。
   */
  private async ensureMeta(session: SourceSession): Promise<boolean> {
    if (session.meta) return true;
    if (session.failureNotified) return false;
    if (session.metaProbe) return session.metaProbe;
    const epoch = session.epoch;
    session.metaProbe = this.measureSourceWork(session.src, async () => {
      const size = timelineVideoDisplaySize(session.src)
        ?? await this.frameSource.describe({ src: session.src });
      // 描述失败才是源不可用；会话在等待期间被取消/清空只丢弃本次结果，
      // 不写负缓存，重新订阅时仍可复用 Worker 中已打开的源会话。
      // 旧尝试的迟到失败不得中止已开始的新一轮尝试（epoch 已换代）。
      if (!size) {
        if (!this.disposed && session.epoch === epoch) this.failSource(session, "describe-failed");
        return false;
      }
      if (this.disposed || session.epoch !== epoch || !this.hasWork(session)) return false;
      session.meta = {
        width: size.width,
        height: size.height,
        firstPlayableTick: 0,
      };
      this.sourceMeta.set(session.src, session.meta);
      rememberTimelineVideoDisplaySize(session.src, size.width, size.height);
      return true;
    }).finally(() => {
      session.metaProbe = null;
    });
    return session.metaProbe;
  }

  private startBatch(session: SourceSession): boolean {
    const groups = new Map<
      string,
      { decodeWidth: number; decodeHeight: number; requests: TileRequest[] }
    >();
    for (const request of session.pending.values()) {
      if (!request.queued || request.waiters.size === 0) continue;
      const groupKey = `${request.decodeWidth}|${request.decodeHeight}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = {
          decodeWidth: request.decodeWidth,
          decodeHeight: request.decodeHeight,
          requests: [],
        };
        groups.set(groupKey, group);
      }
      group.requests.push(request);
    }
    let chosen: { decodeWidth: number; decodeHeight: number; requests: TileRequest[] } | null = null;
    for (const group of groups.values()) {
      group.requests.sort((a, b) => a.tick - b.tick);
      if (!chosen || group.requests[0].tick < chosen.requests[0].tick) chosen = group;
    }
    if (!chosen) return false;

    const requests = chosen.requests;
    const epoch = session.epoch;
    const controller = new AbortController();
    const plan: FilmstripPlan = {
      tileHeight: 0,
      displayTileWidth: 0,
      decodeWidth: chosen.decodeWidth,
      decodeHeight: chosen.decodeHeight,
      tiles: requests.map((request) => ({
        index: request.tick,
        left: 0,
        width: 0,
        tick: request.tick,
      })),
      ticks: requests.map((request) => request.tick),
    };
    const promise = this.measureSourceWork(session.src, () =>
      decodeFilmstripTiles({
        src: session.src,
        plan,
        frameSource: this.frameSource,
        signal: controller.signal,
      }),
    ).then(
      (result) => {
        this.settleTiles(session, epoch, requests, result.tiles);
      },
      () => {
        if (this.disposed || session.epoch !== epoch) return;
        for (const request of requests) this.failOrDiscard(session, request);
      },
    );
    session.batch = { epoch, requests, controller, promise };
    return true;
  }

  /** 取消批次：中止在途 Worker 请求；晚到的结果按 epoch 丢弃 */
  private releaseBatch(session: SourceSession): void {
    const batch = session.batch;
    if (!batch) return;
    session.batch = null;
    batch.controller.abort();
  }

  private settleTiles(
    session: SourceSession,
    epoch: number,
    requests: TileRequest[],
    tiles: FilmstripDecodeTile[],
  ): void {
    if (this.disposed || session.epoch !== epoch || session.batch?.epoch !== epoch) {
      for (const tile of tiles) tile.close();
      return;
    }
    const byTick = new Map(tiles.map((tile) => [tile.tick, tile]));
    let blocked = false;
    for (const request of requests) {
      if (session.pending.get(request.key) !== request) continue;
      const tile = byTick.get(request.tick);
      if (!tile) {
        this.failOrDiscard(session, request);
        continue;
      }
      const liveWaiters = this.liveWaiters(request);
      if (liveWaiters.length === 0) {
        this.discardRequest(session, request);
        tile.close();
        continue;
      }
      const inserted = this.insert(request.key, tile.url, tile.bytes, tile);
      if (!inserted) {
        // 缓存饱和：保留请求等待引用释放，不写负缓存
        blocked = true;
        session.blocked = true;
        request.queued = true;
        tile.close();
        continue;
      }
      for (const subscriber of liveWaiters) {
        if (subscriber.cancelled || this.subscribers.get(subscriber.id) !== subscriber) continue;
        if (!request.waiters.has(subscriber.id)) continue;
        if (!this.acquire(subscriber, request.key)) continue;
        subscriber.waiting.delete(request.key);
        this.sourceHasSuccess.add(session.src);
        this.notifyTile(subscriber, request.tick, inserted.url);
      }
      this.discardRequest(session, request);
    }
    if (blocked) return;
    this.wakeBlockedSessions();
    if (this.sourceBudgetExceeded(session.src)) this.failSource(session, "budget");
  }

  private liveWaiters(request: TileRequest): Subscriber[] {
    const waiters: Subscriber[] = [];
    for (const id of request.waiters) {
      const subscriber = this.subscribers.get(id);
      if (subscriber && !subscriber.cancelled) waiters.push(subscriber);
    }
    return waiters;
  }

  /**
   * 失败结果只在仍有等待者时写入键级负缓存；等待者已归零表示主动取消，
   * 与成功路径一致丢弃结果，避免取消过的键在重订后被永久跳过。
   */
  private failOrDiscard(session: SourceSession, request: TileRequest): void {
    if (this.liveWaiters(request).length === 0) {
      this.discardRequest(session, request);
      return;
    }
    this.failKey(session, request);
  }

  private failKey(session: SourceSession, request: TileRequest): void {
    session.failedTiles += 1;
    this.failedKeys.add(request.key);
    this.discardRequest(session, request);
  }

  private discardRequest(session: SourceSession, request: TileRequest): void {
    if (session.pending.get(request.key) === request) session.pending.delete(request.key);
    for (const id of request.waiters) {
      const subscriber = this.subscribers.get(id);
      subscriber?.waiting.delete(request.key);
    }
    request.waiters.clear();
  }

  /**
   * 读取缓存快照并持有命中条目的引用：快照中的 URL 在 `releaseCachedTiles`
   * 交还前不会被 LRU 驱逐。调用方每取得一份新快照都必须交还上一份，
   * 否则引用泄漏、条目永不淘汰。
   */
  borrowCachedTiles(plan: FilmstripPlan | null, src: string): FilmstripCachedSnapshot {
    const urls = new Map<number, string>();
    const keys = new Set<string>();
    if (!plan) return { urls, keys: [] };
    for (const tick of plan.ticks) {
      const key = filmstripCacheKey(src, tick, plan.decodeWidth, plan.decodeHeight);
      const entry = this.entries.get(key);
      if (!entry) continue;
      if (!keys.has(key)) {
        keys.add(key);
        entry.refs += 1;
      }
      urls.set(tick, entry.url);
    }
    return { urls, keys: [...keys] };
  }

  /** 交还 `borrowCachedTiles` 持有的引用；条目已被清理时忽略。 */
  releaseCachedTiles(keys: readonly string[]): void {
    if (this.disposed) return;
    for (const key of keys) {
      const entry = this.entries.get(key);
      if (entry) entry.refs = Math.max(0, entry.refs - 1);
    }
  }

  private notifyPlan(subscriber: Subscriber, plan: FilmstripPlan): void {
    if (subscriber.cancelled || this.subscribers.get(subscriber.id) !== subscriber) return;
    try {
      subscriber.spec.onPlan(plan);
    } catch {
      // 订阅方渲染错误不改变解码结果
    }
  }

  private notifyTile(subscriber: Subscriber, tick: number, url: string): void {
    if (subscriber.cancelled || this.subscribers.get(subscriber.id) !== subscriber) return;
    try {
      subscriber.spec.onTile(tick, url);
    } catch {
      // 同上
    }
  }

  private acquire(subscriber: Subscriber, key: string): CacheEntry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    const previous = subscriber.acquired.get(key);
    if (previous !== entry) {
      // 清缓存后同键可能已是新条目：只减仍存活的旧条目，避免误伤新条目
      if (previous && this.entries.get(key) === previous) {
        previous.refs = Math.max(0, previous.refs - 1);
      }
      subscriber.acquired.set(key, entry);
      entry.refs += 1;
    }
    // 命中/新插入都把条目移到 LRU 队尾
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  private release(subscriber: Subscriber, key: string): void {
    const entry = subscriber.acquired.get(key);
    if (!entry) return;
    subscriber.acquired.delete(key);
    if (this.entries.get(key) === entry) {
      entry.refs = Math.max(0, entry.refs - 1);
    }
  }

  /** 返回该键的规范 URL；命中已有条目时 revoke 新 URL，调用方不得使用新 URL */
  private insert(
    key: string,
    url: string,
    bytes: number,
    tile: FilmstripDecodeTile,
  ): { url: string } | null {
    const existing = this.entries.get(key);
    if (existing) {
      tile.close();
      return { url: existing.url };
    }
    while (this.bytes + bytes > FILMSTRIP_MAX_CACHE_BYTES) {
      if (!this.evictOne()) {
        tile.close();
        return null;
      }
    }
    this.entries.set(key, { url, bytes, refs: 0, tile });
    this.bytes += bytes;
    return { url };
  }

  private evictOne(): boolean {
    for (const [key, entry] of this.entries) {
      if (entry.refs > 0) continue;
      entry.tile.close();
      this.entries.delete(key);
      this.bytes -= entry.bytes;
      return true;
    }
    return false;
  }

  private recordSourceWork(src: string, milliseconds: number): void {
    if (this.disposed || !(milliseconds > 0)) return;
    this.sourceActiveMs.set(src, (this.sourceActiveMs.get(src) ?? 0) + milliseconds);
  }

  /** 把打开源、解码与编码的实际耗时计入单源预算；等待播放/可见性恢复的时间不计 */
  private async measureSourceWork<T>(src: string, run: () => Promise<T>): Promise<T> {
    const startedAt = performance.now();
    try {
      return await run();
    } finally {
      this.recordSourceWork(src, performance.now() - startedAt);
    }
  }

  private sourceBudgetExceeded(src: string): boolean {
    return (this.sourceActiveMs.get(src) ?? 0) > FILMSTRIP_SOURCE_TOTAL_TIMEOUT_MS;
  }
}

/**
 * 编辑器挂载级运行时实例。StrictMode 会在挂载后执行一次 effect 清理再重新执行，
 * 立即 `dispose()` 会让同一个 `useState` 实例永久失效；因此把销毁推迟到宏任务，
 * 重执行 effect 时撤销，只有真正卸载（或换实例）才释放任务与 blob URL。
 * `onSourceUnavailable` 在实例创建时固定，调用方必须传入稳定引用。
 */
export function useFilmstripRuntimeInstance(
  proxyMedia?: ProxyMediaCache,
  onSourceUnavailable?: (reason: FilmstripSourceFailureReason) => void,
): FilmstripRuntime {
  const [runtime] = useState(() => (
    proxyMedia
      ? new FilmstripRuntime({
          blobOf: (src) => proxyMedia.blobFor(src),
          onSourceUnavailable,
        })
      : new FilmstripRuntime({ onSourceUnavailable })
  ));
  const disposeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (disposeTimerRef.current !== null) {
      clearTimeout(disposeTimerRef.current);
      disposeTimerRef.current = null;
    }
    return () => {
      disposeTimerRef.current = setTimeout(() => {
        disposeTimerRef.current = null;
        runtime.dispose();
      }, 0);
    };
  }, [runtime]);
  return runtime;
}

const FilmstripRuntimeContext = createContext<FilmstripRuntime | null>(null);

export const FilmstripRuntimeProvider = FilmstripRuntimeContext.Provider;

export function useFilmstripRuntime(): FilmstripRuntime | null {
  return useContext(FilmstripRuntimeContext);
}
