/**
 * 时间线胶片运行时（规则 10.15.3.3 / 10.15.5）。
 *
 * - 编辑器挂载级实例：共享 64 MiB blob URL 缓存、全局并发 1 的调度器、
 *   页面会话内的源显示尺寸/首帧元数据与单源预算；
 * - 每个源一个 `SourceSession`，持有该源的 `Input`、轨道与在途请求；
 *   订阅只登记缓存键等待引用，不再独占解码任务或 `Input`；
 * - 同一缓存键只有一个 `TileRequest`，批次按键广播结果；片段离开时只释放
 *   自己的等待引用，最后一个等待者离开后才 dispose 会话 `Input`；
 * - 零等待者结算延后一个微任务，StrictMode/同提交内退订重订复用原请求；
 * - `Input.dispose()` 是唯一取消原语：取消不写负缓存、不标记源不可用；
 * - 缓存按引用计数保护相交片段正在显示的块，LRU 只在无引用条目中驱逐；
 * - 导出冻结与播放/隐藏共用同一个门控：只阻断新工作，不清缓存、不取消会话，
 *   已有订阅、在途请求与 blob URL 原样保留，解冻后继续（10.15.5.4）。
 */
"use client";

import {
  ALL_FORMATS,
  CanvasSink,
  Input,
  type InputVideoTrack,
  type WrappedCanvas,
} from "mediabunny";
import { createContext, useContext, useEffect, useRef, useState } from "react";

import { TIMELINE_FPS } from "@/features/canvas/timeline/model";
import { resolveMediaUrlWithRetry } from "@/lib/file-access";

import {
  rememberTimelineVideoDisplaySize,
  timelineMediaSourceOf,
} from "../source-probe";
import {
  FILMSTRIP_JPEG_QUALITY,
  FILMSTRIP_MAX_CACHE_BYTES,
  FILMSTRIP_SOURCE_OPEN_TIMEOUT_MS,
  FILMSTRIP_SOURCE_TOTAL_TIMEOUT_MS,
  FILMSTRIP_TILE_TIMEOUT_MS,
  filmstripCacheKey,
  type FilmstripPlan,
  planFilmstrip,
} from "./filmstrip";

export interface FilmstripSubscriberSpec {
  src: string;
  clipIn: number;
  clipOut: number;
  clipWidth: number;
  dpr: number;
  /**
   * 只读缓存（换位浮层）：只绑定已经解码并缓存的块，缺失键保留海报；
   * 不打开源、不登记新请求、不扩展会话生命周期（10.15.3.2.4 / 10.15.9.52）。
   * 源元数据尚未缓存时同样不做任何采样准备，浮层直接回退海报。
   */
  cacheOnly?: boolean;
  onPlan: (plan: FilmstripPlan) => void;
  onTile: (tick: number, url: string) => void;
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
  decodeWidth: number;
  decodeHeight: number;
  /** 批次开始时的请求快照；已被移除的请求在推进时触发重建 */
  requests: TileRequest[];
  iterator: AsyncGenerator<WrappedCanvas | null, void, unknown>;
  index: number;
}

interface SourceSession {
  src: string;
  meta: SourceMeta | null;
  input: Input | null;
  track: InputVideoTrack | null;
  open: Promise<boolean> | null;
  openAbort: AbortController | null;
  pending: Map<string, TileRequest>;
  /** 等待源元数据后才能排计划的订阅者 */
  pendingPlans: Set<number>;
  batch: DecodeBatch | null;
  /** 会话取消代数；晚到的打开/解码/编码结果必须与批次代数一致 */
  epoch: number;
  queued: boolean;
  /** 缓存饱和：保留请求但暂停调度，引用释放或新订阅后重试 */
  blocked: boolean;
  sweepScheduled: boolean;
  /** 本次挂载中该源已失败的解码块数；全失败判定用 */
  failedTiles: number;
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

class FilmstripTimeoutError extends Error {
  constructor() {
    super("filmstrip timeout");
    this.name = "FilmstripTimeoutError";
  }
}

class FilmstripOpenCancelled extends Error {
  constructor() {
    super("filmstrip source open cancelled");
    this.name = "FilmstripOpenCancelled";
  }
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new FilmstripTimeoutError()), Math.max(1, milliseconds));
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function copyCanvas(
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== "undefined" && source instanceof OffscreenCanvas) {
    const owned = new OffscreenCanvas(width, height);
    const context = owned.getContext("2d");
    if (!context) throw new Error("filmstrip offscreen context unavailable");
    context.drawImage(source, 0, 0, width, height);
    return owned;
  }
  const owned = document.createElement("canvas");
  owned.width = width;
  owned.height = height;
  const context = owned.getContext("2d");
  if (!context) throw new Error("filmstrip canvas context unavailable");
  context.drawImage(source, 0, 0, width, height);
  return owned;
}

function isOffscreenCanvas(
  canvas: HTMLCanvasElement | OffscreenCanvas,
): canvas is OffscreenCanvas {
  return typeof OffscreenCanvas !== "undefined" && canvas instanceof OffscreenCanvas;
}

function encodeJpeg(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Blob | null> {
  if (isOffscreenCanvas(canvas)) {
    return canvas.convertToBlob({ type: "image/jpeg", quality: FILMSTRIP_JPEG_QUALITY });
  }
  return new Promise((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", FILMSTRIP_JPEG_QUALITY);
  });
}

export class FilmstripRuntime {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly failedKeys = new Set<string>();
  private readonly unavailableSources = new Set<string>();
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
  private frozen = false;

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

  /** 播放中暂停新块解码；已有块保留（10.15.3.3.3） */
  setPlaybackActive(active: boolean): void {
    if (this.playbackActive === active) return;
    this.playbackActive = active;
    if (!active) this.wake();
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
    if (session.meta) {
      this.planSubscriber(subscriber, session);
    } else if (!spec.cacheOnly && !this.unavailableSources.has(spec.src)) {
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
    for (const entry of this.entries.values()) URL.revokeObjectURL(entry.url);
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
    for (const session of this.sessions.values()) this.abortSession(session);
    this.sessions.clear();
    this.subscribers.clear();
    this.queue.length = 0;
    this.clearCache();
    this.failedKeys.clear();
    this.unavailableSources.clear();
    this.sourceMeta.clear();
    this.sourceActiveMs.clear();
    this.sourceHasSuccess.clear();
    this.bytes = 0;
    this.wakeRequested = false;
  }

  /** 可见性不缓存：`isActive()` 实时读取，监听只负责恢复可见时唤醒调度 */
  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState !== "hidden") this.wake();
  };

  private isActive(): boolean {
    return (
      !this.disposed &&
      !this.playbackActive &&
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
      try {
        await this.stepSession(session);
      } catch {
        this.failSource(session);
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
      input: null,
      track: null,
      open: null,
      openAbort: null,
      pending: new Map(),
      pendingPlans: new Set(),
      batch: null,
      epoch: 0,
      queued: false,
      blocked: false,
      sweepScheduled: false,
      failedTiles: 0,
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

  /** 会话取消：epoch 失效晚到结果，dispose 中止在途读取，再非阻塞结束迭代器 */
  private abortSession(session: SourceSession): void {
    session.epoch += 1;
    session.openAbort?.abort();
    session.openAbort = null;
    if (session.input) {
      session.input.dispose();
      session.input = null;
    }
    session.track = null;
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

  private failSource(session: SourceSession): void {
    this.unavailableSources.add(session.src);
    this.abortSession(session);
  }

  /**
   * 推进一个会话：打开源/计划或解码一块。返回后由 drain 决定是否继续入队。
   */
  private async stepSession(session: SourceSession): Promise<void> {
    if (this.disposed || !this.isActive()) return;

    if (session.meta) {
      this.planPending(session);
    } else {
      if (session.pendingPlans.size === 0) return;
      const opened = await this.openSession(session);
      if (!opened || !session.meta) return;
      this.planPending(session);
    }

    if (!this.hasWork(session) || this.unavailableSources.has(session.src)) return;
    if (!this.isActive()) return;
    if (this.sourceBudgetExceeded(session.src)) {
      this.failSource(session);
      return;
    }
    if (!session.input || !session.track) {
      const opened = await this.openSession(session);
      if (!opened || !session.track) return;
    }
    if (!this.isActive() || this.disposed) return;
    if (this.sourceBudgetExceeded(session.src)) {
      this.failSource(session);
      return;
    }

    if (!session.batch) {
      try {
        if (!this.startBatch(session)) return;
      } catch {
        this.failSource(session);
        return;
      }
    }
    const batch = session.batch;
    if (!batch || !session.track) return;
    const request = batch.requests[batch.index];
    if (!request) {
      this.releaseBatch(session);
      return;
    }
    // 批次快照中的请求已被取消/移除：重建迭代器，避免解码无人等待的 tick
    if (session.pending.get(request.key) !== request || request.waiters.size === 0) {
      this.releaseBatch(session);
      return;
    }

    await this.decodeTile(session, batch, request);
    if (this.disposed || session.epoch !== batch.epoch) return;
    if (session.batch === batch) {
      batch.index += 1;
      if (batch.index >= batch.requests.length) this.releaseBatch(session);
    }
    if (session.blocked) return;
    if (!this.hasWork(session)) {
      this.closeIdle(session);
      return;
    }
    if (this.sourceBudgetExceeded(session.src)) this.failSource(session);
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
      if (this.unavailableSources.has(session.src)) continue;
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
   * 源级全失败：本次挂载尚无成功块、至少一块解码失败，且已无其他待解码
   * 请求/待计划订阅时标记源不可用，避免同源新几何反复重开流。
   */
  private maybeMarkSourceFailed(session: SourceSession): void {
    if (this.sourceHasSuccess.has(session.src)) return;
    if (session.failedTiles === 0) return;
    if (this.hasWork(session)) return;
    this.unavailableSources.add(session.src);
  }

  private async openSession(session: SourceSession): Promise<boolean> {
    if (session.meta && session.input && session.track) return true;
    if (session.open) return session.open;
    if (session.input && !session.track) {
      session.input.dispose();
      session.input = null;
    }
    session.open = this.performOpen(session).finally(() => {
      session.open = null;
    });
    return session.open;
  }

  /**
   * 打开源：首次读取显示尺寸/首帧并写入会话元数据；之后重开只恢复
   * `Input` 与轨道，不重复读取显示尺寸。每个 await 后检查会话 epoch 与等待者。
   */
  private async performOpen(session: SourceSession): Promise<boolean> {
    const src = session.src;
    if (this.unavailableSources.has(src)) return false;
    if (!this.isActive()) return false;
    const epoch = session.epoch;
    const abort = new AbortController();
    session.openAbort = abort;
    try {
      const track = await this.measureSourceWork(src, async () => {
        const deadline = performance.now() + FILMSTRIP_SOURCE_OPEN_TIMEOUT_MS;
        const remaining = () => Math.max(1, deadline - performance.now());
        const resolved = await withTimeout(
          resolveMediaUrlWithRetry(src, { signal: abort.signal }),
          remaining(),
        );
        this.throwIfOpenStale(session, epoch);
        const opened = new Input({
          source: timelineMediaSourceOf(resolved.url, resolved.delivery),
          formats: ALL_FORMATS,
        });
        session.input = opened;
        if (!(await withTimeout(opened.canRead(), remaining()))) {
          throw new Error("filmstrip source unreadable");
        }
        this.throwIfOpenStale(session, epoch);
        const videoTrack = await withTimeout(opened.getPrimaryVideoTrack(), remaining());
        if (!videoTrack) throw new Error("filmstrip source has no video track");
        this.throwIfOpenStale(session, epoch);
        if (!(await withTimeout(videoTrack.canDecode(), remaining()))) {
          throw new Error("filmstrip source not decodable");
        }
        this.throwIfOpenStale(session, epoch);
        if (!session.meta) {
          const displayWidth = await withTimeout(videoTrack.getDisplayWidth(), remaining());
          const displayHeight = await withTimeout(videoTrack.getDisplayHeight(), remaining());
          if (
            !Number.isFinite(displayWidth) ||
            !Number.isFinite(displayHeight) ||
            displayWidth <= 0 ||
            displayHeight <= 0
          ) {
            throw new Error("filmstrip source has no display size");
          }
          const firstTimestamp = await withTimeout(videoTrack.getFirstTimestamp(), remaining());
          this.throwIfOpenStale(session, epoch);
          const meta: SourceMeta = {
            width: Math.round(displayWidth),
            height: Math.round(displayHeight),
            firstPlayableTick: Number.isFinite(firstTimestamp)
              ? Math.ceil(firstTimestamp * TIMELINE_FPS)
              : 0,
          };
          this.sourceMeta.set(src, meta);
          session.meta = meta;
          rememberTimelineVideoDisplaySize(src, meta.width, meta.height);
        }
        return videoTrack;
      });
      this.throwIfOpenStale(session, epoch);
      session.track = track;
      session.openAbort = null;
      return true;
    } catch (error) {
      const cancelled = error instanceof FilmstripOpenCancelled || this.isOpenStale(session, epoch);
      abort.abort();
      if (session.input) {
        session.input.dispose();
        session.input = null;
      }
      if (cancelled) return false;
      this.failSource(session);
      return false;
    } finally {
      if (session.openAbort === abort) session.openAbort = null;
    }
  }

  private isOpenStale(session: SourceSession, epoch: number): boolean {
    return (
      this.disposed ||
      session.epoch !== epoch ||
      !this.hasWork(session)
    );
  }

  private throwIfOpenStale(session: SourceSession, epoch: number): void {
    if (this.isOpenStale(session, epoch)) throw new FilmstripOpenCancelled();
  }

  private startBatch(session: SourceSession): boolean {
    const track = session.track;
    if (!track) return false;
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
    const iterator = this.createIterator(
      track,
      chosen.decodeWidth,
      chosen.decodeHeight,
      chosen.requests.map((request) => request.tick),
    );
    session.batch = {
      epoch: session.epoch,
      decodeWidth: chosen.decodeWidth,
      decodeHeight: chosen.decodeHeight,
      requests: chosen.requests,
      iterator,
      index: 0,
    };
    return true;
  }

  private createIterator(
    track: InputVideoTrack,
    decodeWidth: number,
    decodeHeight: number,
    ticks: readonly number[],
  ): AsyncGenerator<WrappedCanvas | null, void, unknown> {
    const sink = new CanvasSink(track, {
      width: decodeWidth,
      height: decodeHeight,
      fit: "cover",
      poolSize: 0,
    });
    return sink.canvasesAtTimestamps(ticks.map((tick) => tick / TIMELINE_FPS));
  }

  /** 不等待关闭：Input.dispose() 已中止在途读取，晚到的迭代器结束不影响结果 */
  private releaseBatch(session: SourceSession): void {
    const batch = session.batch;
    if (!batch) return;
    session.batch = null;
    try {
      void batch.iterator.return(undefined).catch(() => undefined);
    } catch {
      // 取消路径的迭代器关闭失败不影响会话清理
    }
  }

  private async decodeTile(
    session: SourceSession,
    batch: DecodeBatch,
    request: TileRequest,
  ): Promise<void> {
    const src = session.src;
    request.queued = false;
    const tileStartedAt = performance.now();

    let wrapped: WrappedCanvas | null;
    try {
      const next = await this.measureSourceWork(src, () =>
        withTimeout(batch.iterator.next(), FILMSTRIP_TILE_TIMEOUT_MS),
      );
      if (this.isBatchStale(session, batch)) return;
      if (next.done) {
        // 迭代器提前结束：当前键无法产出，剩余请求由下一批次重建迭代器
        this.failOrDiscard(session, request);
        this.releaseBatch(session);
        return;
      }
      wrapped = next.value;
    } catch (error) {
      if (this.isBatchStale(session, batch)) return;
      if (error instanceof FilmstripTimeoutError) {
        this.failSource(session);
        return;
      }
      this.failOrDiscard(session, request);
      // 解码错误会终止当前生成器：为剩余请求重建迭代器
      this.releaseBatch(session);
      return;
    }

    if (this.isBatchStale(session, batch)) return;
    if (session.pending.get(request.key) !== request) return;
    if (!wrapped) {
      this.failOrDiscard(session, request);
      return;
    }

    let owned: HTMLCanvasElement | OffscreenCanvas;
    try {
      owned = copyCanvas(wrapped.canvas, batch.decodeWidth, batch.decodeHeight);
    } catch {
      if (this.isBatchStale(session, batch)) return;
      this.failOrDiscard(session, request);
      return;
    }

    let blob: Blob | null;
    try {
      blob = await this.measureSourceWork(src, () =>
        withTimeout(
          encodeJpeg(owned),
          FILMSTRIP_TILE_TIMEOUT_MS - (performance.now() - tileStartedAt),
        ),
      );
    } catch (error) {
      if (this.isBatchStale(session, batch)) return;
      if (error instanceof FilmstripTimeoutError) {
        this.failSource(session);
        return;
      }
      this.failOrDiscard(session, request);
      return;
    }

    if (this.isBatchStale(session, batch)) return;
    if (session.pending.get(request.key) !== request) return;
    if (!blob) {
      this.failOrDiscard(session, request);
      return;
    }

    const liveWaiters = this.liveWaiters(request);
    if (liveWaiters.length === 0) {
      this.discardRequest(session, request);
      return;
    }

    const url = URL.createObjectURL(blob);
    if (this.isBatchStale(session, batch) || session.pending.get(request.key) !== request) {
      URL.revokeObjectURL(url);
      return;
    }
    const inserted = this.insert(request.key, url, blob.size);
    if (!inserted) {
      // 缓存饱和：保留请求等待引用释放，不写负缓存；停止本批次避免空转
      session.blocked = true;
      request.queued = true;
      this.releaseBatch(session);
      return;
    }

    for (const subscriber of liveWaiters) {
      if (subscriber.cancelled || this.subscribers.get(subscriber.id) !== subscriber) continue;
      if (!request.waiters.has(subscriber.id)) continue;
      if (!this.acquire(subscriber, request.key)) continue;
      subscriber.waiting.delete(request.key);
      this.sourceHasSuccess.add(src);
      this.notifyTile(subscriber, request.tick, inserted.url);
    }
    this.discardRequest(session, request);
    // 新条目可能通过驱逐腾出空间，唤醒因缓存饱和暂停的其他会话
    this.wakeBlockedSessions();
    if (this.sourceBudgetExceeded(src)) this.failSource(session);
  }

  private isBatchStale(session: SourceSession, batch: DecodeBatch): boolean {
    return this.disposed || session.epoch !== batch.epoch || session.batch !== batch;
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

  /** 只返回快照 URL 及其键；调用方负责引用交接，命中检查与缓存查表同源 */
  cachedTiles(plan: FilmstripPlan | null, src: string): ReadonlyMap<number, string> {
    const tiles = new Map<number, string>();
    if (!plan) return tiles;
    for (const tick of plan.ticks) {
      const key = filmstripCacheKey(src, tick, plan.decodeWidth, plan.decodeHeight);
      const url = this.entries.get(key)?.url;
      if (url) tiles.set(tick, url);
    }
    return tiles;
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
  private insert(key: string, url: string, bytes: number): { url: string } | null {
    const existing = this.entries.get(key);
    if (existing) {
      URL.revokeObjectURL(url);
      return { url: existing.url };
    }
    while (this.bytes + bytes > FILMSTRIP_MAX_CACHE_BYTES) {
      if (!this.evictOne()) {
        URL.revokeObjectURL(url);
        return null;
      }
    }
    this.entries.set(key, { url, bytes, refs: 0 });
    this.bytes += bytes;
    return { url };
  }

  private evictOne(): boolean {
    for (const [key, entry] of this.entries) {
      if (entry.refs > 0) continue;
      URL.revokeObjectURL(entry.url);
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
 */
export function useFilmstripRuntimeInstance(): FilmstripRuntime {
  const [runtime] = useState(() => new FilmstripRuntime());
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
