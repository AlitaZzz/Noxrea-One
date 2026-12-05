/**
 * PreviewScheduler：视觉请求单飞 + 最新目标合并。
 *
 * 语义对齐 OpenReel LatestPreviewFrames / OpenCut 预览循环：
 * - 同一时刻最多一个解码请求在途，后续目标只保留最新一个；
 * - 拖动期间已在途的旧帧允许上屏（allowStale），精确 settle 永远随后执行；
 * - 播放帧不因每个 rAF 的目标变化而作废，只受显式 seek / 文档变更的 session 影响；
 * - 帧的展示由 scheduler 在请求完成时统一执行，调用方不再直接持有 bitmap。
 */
import type { MediaStats } from "../frame-service/media-stats";
import type { MediaFrameHandle, MediaSessionPool, MediaSourceHandle } from "../media-session";

export interface PreviewLayerTarget {
  readonly sourceTime: number;
  readonly source: MediaSourceHandle;
}

/** anchor 位图归 AnchorStore 所有；scheduler 只在 present 期间借用。 */
export interface PreviewAnchor {
  readonly time: number;
  readonly bitmap: ImageBitmap;
}

export type PreviewAnchorResolver = (layer: PreviewLayerTarget) => PreviewAnchor | null;

/**
 * 一次视觉请求：同一时间点上的所有视频轨图层，按绘制顺序（底 → 顶）排列。
 * 空 layers 表示该时间点没有可见画面，present 以黑底清屏。
 */
export interface PreviewTarget {
  readonly time: number;
  /** 项目帧序号：拖动去重的依据（对齐 OpenCut 预览循环的 frame 去重）。 */
  readonly frame: number;
  readonly layers: readonly PreviewLayerTarget[];
  readonly quality: "anchor" | "scrub" | "exact";
}

export interface PreviewSchedulerOptions {
  readonly pool: MediaSessionPool;
  readonly present: (
    frames: readonly (MediaFrameHandle | null)[],
    target: PreviewTarget,
  ) => void;
  /** 精确帧 20ms 内未到时查找同源 anchor；缺少任一层 anchor 时不做近似。 */
  readonly resolveAnchor?: PreviewAnchorResolver;
  readonly anchorDelayMs?: number;
  readonly stats?: MediaStats;
  readonly schedule?: (callback: () => void) => number;
  readonly cancelSchedule?: (handle: number) => void;
}

export const DEFAULT_ANCHOR_DELAY_MS = 20;

type JobMode = "scrub" | "playback" | "exact";

interface Job {
  readonly target: PreviewTarget;
  readonly sessionId: number;
  readonly mode: JobMode;
  readonly controller: AbortController;
  resolve: (presented: boolean) => void;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
}

function jobOf(
  target: PreviewTarget,
  sessionId: number,
  mode: JobMode,
): { job: Job; done: Promise<boolean> } {
  let resolve!: (presented: boolean) => void;
  const done = new Promise<boolean>((settle) => {
    resolve = settle;
  });
  return {
    job: {
      target,
      sessionId,
      mode,
      controller: new AbortController(),
      resolve,
      fallbackTimer: null,
    },
    done,
  };
}

export class PreviewScheduler {
  private readonly pool: MediaSessionPool;
  private readonly present: (
    frames: readonly (MediaFrameHandle | null)[],
    target: PreviewTarget,
  ) => void;
  private readonly schedule: (callback: () => void) => number;
  private readonly cancelSchedule: (handle: number) => void;
  private readonly resolveAnchor: PreviewAnchorResolver | undefined;
  private readonly anchorDelayMs: number;
  private readonly stats: MediaStats | undefined;
  private sessionId = 0;
  private scrubbing = false;
  private playing = false;
  private settlingSession: number | null = null;
  private latest: PreviewTarget | null = null;
  private pending: Job | null = null;
  private active: Job | null = null;
  private running = false;
  private lastScrubKey: string | null = null;
  private timer: number | null = null;

  constructor(options: PreviewSchedulerOptions) {
    this.pool = options.pool;
    this.present = options.present;
    this.schedule = options.schedule ?? ((callback) => requestAnimationFrame(callback));
    this.cancelSchedule = options.cancelSchedule ?? ((handle) => cancelAnimationFrame(handle));
    this.resolveAnchor = options.resolveAnchor;
    this.anchorDelayMs = Math.max(0, options.anchorDelayMs ?? DEFAULT_ANCHOR_DELAY_MS);
    this.stats = options.stats;
  }

  get currentSessionId(): number {
    return this.sessionId;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    if (!playing) this.latest = null;
  }

  beginScrub(target: PreviewTarget): void {
    this.scrubbing = true;
    this.playing = false;
    this.settlingSession = null;
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.latest = target;
    this.lastScrubKey = null;
    this.abortActive();
    this.clearPending();
    this.ensureScrubTimer();
  }

  updateScrub(target: PreviewTarget): void {
    if (!this.scrubbing) return;
    this.latest = target;
    this.ensureScrubTimer();
  }

  async endScrub(target: PreviewTarget): Promise<boolean> {
    this.scrubbing = false;
    this.clearTimer();
    this.latest = target;
    this.lastScrubKey = null;
    this.settlingSession = this.sessionId;
    this.clearPending();
    const exactSession = this.sessionId + 1;
    this.sessionId = exactSession;
    this.stats?.increment("preview.sessionChange");
    this.stats?.increment("preview.request.exact");
    const { job, done } = jobOf({ ...target, quality: "exact" }, exactSession, "exact");
    this.pending = job;
    void this.drain();
    return done;
  }

  cancelScrub(): void {
    this.scrubbing = false;
    this.settlingSession = null;
    this.latest = null;
    this.lastScrubKey = null;
    this.clearTimer();
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.clearPending();
    this.abortActive();
  }

  async seek(target: PreviewTarget): Promise<boolean> {
    this.settlingSession = null;
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.latest = target;
    this.lastScrubKey = null;
    this.clearTimer();
    this.clearPending();
    this.abortActive();
    this.stats?.increment("preview.request.exact");
    const { job, done } = jobOf({ ...target, quality: "exact" }, this.sessionId, "exact");
    this.pending = job;
    void this.drain();
    return done;
  }

  /**
   * 播放帧：不递增 session，不取消在途请求；调用方（播放泵）保证单飞。
   * 目标时间变化不会使已完成的帧作废，播放允许迟到帧上屏。
   */
  async playbackFrame(target: PreviewTarget): Promise<boolean> {
    this.scrubbing = false;
    this.clearTimer();
    const sessionId = this.sessionId;
    this.latest = target;
    this.clearPending();
    this.stats?.increment("preview.request.playback");
    const { job, done } = jobOf({ ...target, quality: "exact" }, sessionId, "playback");
    this.pending = job;
    void this.drain();
    return done;
  }

  /** 文档替换 / 卸载：作废所有在途目标并返回新的 session。 */
  invalidate(): number {
    this.scrubbing = false;
    this.playing = false;
    this.settlingSession = null;
    this.latest = null;
    this.lastScrubKey = null;
    this.clearTimer();
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.clearPending();
    this.abortActive();
    return this.sessionId;
  }

  dispose(): void {
    this.invalidate();
  }

  /**
   * 拖动期间保持一个持续运行的节拍器，而不是每次 pointermove 重置定时器：
   * 连续输入下重置会把节流永久推迟，导致拖动期间一帧都不出。
   * 与 OpenCut 预览循环一致，每个 rAF 只处理最新的帧序号，同一帧不重复解码。
   */
  private ensureScrubTimer(): void {
    if (this.timer !== null) return;
    this.timer = this.schedule(() => {
      this.timer = null;
      if (!this.scrubbing || !this.latest) return;
      this.enqueueScrub();
      this.ensureScrubTimer();
    });
  }

  private enqueueScrub(): void {
    const target = this.latest;
    if (!target) return;
    const key = targetKey(target);
    if (key === this.lastScrubKey) return;
    this.lastScrubKey = key;
    this.clearPending();
    this.stats?.increment("preview.request.scrub");
    const { job } = jobOf({ ...target, quality: "scrub" }, this.sessionId, "scrub");
    this.pending = job;
    void this.drain();
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.cancelSchedule(this.timer);
    this.timer = null;
  }

  private abortActive(): void {
    const job = this.active;
    if (!job) return;
    this.active = null;
    this.clearFallback(job);
    job.controller.abort();
    this.stats?.increment("preview.abort");
    job.resolve(false);
  }

  private clearPending(): void {
    const job = this.pending;
    this.pending = null;
    if (!job) return;
    this.clearFallback(job);
    job.resolve(false);
  }

  private clearFallback(job: Job): void {
    if (job.fallbackTimer === null) return;
    clearTimeout(job.fallbackTimer);
    job.fallbackTimer = null;
  }

  /**
   * 精确/拖动请求发出 20ms 后仍无结果时，用同源 anchor 先上屏。
   * 拖动允许在飞 job 的旧目标 anchor 上屏：单飞解码下它的目标必然落后于
   * 最新目标，若只接受最新目标，连续拖动会一直等到解码完成（与 allowStale
   * 的 scrub 语义冲突）。拖动结束后改由 exact settle 的 fallback 负责，避免
   * 旧 scrub anchor 抢先覆盖最终画面。每一层都必须有 anchor，避免多轨近似
   * 让上层缺失；精确帧到达后按正常路径覆盖。
   */
  private armAnchorFallback(job: Job): void {
    if (!this.resolveAnchor || job.mode === "playback" || job.target.layers.length === 0) return;
    job.fallbackTimer = setTimeout(() => {
      job.fallbackTimer = null;
      this.presentAnchor(job);
    }, this.anchorDelayMs);
  }

  private presentAnchor(job: Job): void {
    if (this.active !== job || !this.canPresent(job) || !this.resolveAnchor) return;
    if (!this.latest) return;
    if (job.mode === "scrub") {
      // endScrub 后 canPresent 仍允许 stale scrub 帧上屏，但 anchor fallback
      // 交给 exact settle，避免旧目标近似先于最终目标出现。
      if (!this.scrubbing) return;
    } else if (targetKey(job.target) !== targetKey(this.latest)) {
      return;
    }
    const frames: MediaFrameHandle[] = [];
    for (const layer of job.target.layers) {
      const anchor = this.resolveAnchor(layer);
      if (!anchor) return;
      frames.push({
        mediaId: layer.source.id,
        sourceTime: anchor.time,
        quality: "anchor",
        bitmap: anchor.bitmap,
        width: anchor.bitmap.width,
        height: anchor.bitmap.height,
        // anchor 位图归 AnchorStore 所有，借用到合成结束即止。
        close: () => undefined,
      });
    }
    this.stats?.increment("preview.anchorPresent");
    this.present(frames, { ...job.target, quality: "anchor" });
  }

  private canPresent(job: Job): boolean {
    if (job.mode === "playback") {
      return this.playing && job.sessionId === this.sessionId;
    }
    if (job.mode === "scrub") {
      if (job.sessionId === this.sessionId) return this.scrubbing || job.sessionId === this.settlingSession;
      return job.sessionId === this.settlingSession;
    }
    return job.sessionId === this.sessionId;
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.pending) {
        const job = this.pending;
        this.pending = null;
        if (job.sessionId < this.sessionId && !this.canPresent(job)) {
          this.clearFallback(job);
          job.resolve(false);
          continue;
        }
        this.active = job;
        this.armAnchorFallback(job);
        let frames: (MediaFrameHandle | null)[] = [];
        try {
          frames = await Promise.all(job.target.layers.map((layer) => (
            this.pool.acquire(layer.source, {
              sourceTime: layer.sourceTime,
              quality: job.target.quality,
              sessionId: job.sessionId,
              signal: job.controller.signal,
            }).catch(() => null)
          )));
        } catch {
          frames = [];
        }
        this.clearFallback(job);
        if (this.active === job) this.active = null;
        const presentable = this.canPresent(job);
        const acquired = frames.filter((frame): frame is MediaFrameHandle => frame !== null);
        const decodedAll = acquired.length === job.target.layers.length;
        if (presentable && (job.target.layers.length === 0 || acquired.length > 0)) {
          this.stats?.increment(`preview.present.${job.mode}`);
          if (
            job.mode === "scrub"
            && this.latest
            && targetKey(job.target) !== targetKey(this.latest)
          ) {
            this.stats?.increment("preview.stalePresent");
          }
          this.present(frames, job.target);
        }
        for (const frame of acquired) frame.close();
        job.resolve(presentable && decodedAll);
      }
    } finally {
      this.running = false;
      if (this.pending) void this.drain();
    }
  }
}

function targetKey(target: PreviewTarget): string {
  const layers = target.layers.map((layer) => `${layer.source.id}@${layer.sourceTime.toFixed(4)}`);
  return `${target.frame}|${layers.join(",")}`;
}
