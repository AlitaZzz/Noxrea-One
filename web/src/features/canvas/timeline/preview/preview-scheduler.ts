/**
 * PreviewScheduler：视觉请求单飞 + 最新目标合并。
 *
 * 语义对齐 OpenReel LatestPreviewFrames / OpenCut 预览循环：
 * - 同一时刻最多一个解码请求在途，后续目标只保留最新一个；
 * - 拖动期间已在途的旧帧允许上屏（allowStale），精确 settle 永远随后执行；
 * - 播放帧不因每个 rAF 的目标变化而作废，只受显式 seek / 文档变更的 session 影响；
 * - 帧的展示由 scheduler 在请求完成时统一执行，调用方不再直接持有 bitmap。
 */
import type { MediaFrameHandle, MediaSessionPool, MediaSourceHandle } from "../media-session";

export interface PreviewLayerTarget {
  readonly sourceTime: number;
  readonly source: MediaSourceHandle;
}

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
  readonly schedule?: (callback: () => void) => number;
  readonly cancelSchedule?: (handle: number) => void;
}

type JobMode = "scrub" | "playback" | "exact";

interface Job {
  readonly target: PreviewTarget;
  readonly sessionId: number;
  readonly mode: JobMode;
  readonly controller: AbortController;
  resolve: (presented: boolean) => void;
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
    job: { target, sessionId, mode, controller: new AbortController(), resolve },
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
    this.latest = target;
    this.lastScrubKey = null;
    this.abortActive();
    clearPending(this.pending);
    this.pending = null;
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
    clearPending(this.pending);
    this.pending = null;
    const exactSession = this.sessionId + 1;
    this.sessionId = exactSession;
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
    clearPending(this.pending);
    this.pending = null;
    this.abortActive();
  }

  async seek(target: PreviewTarget): Promise<boolean> {
    this.settlingSession = null;
    this.sessionId += 1;
    this.latest = target;
    this.lastScrubKey = null;
    this.clearTimer();
    clearPending(this.pending);
    this.pending = null;
    this.abortActive();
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
    clearPending(this.pending);
    this.pending = null;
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
    clearPending(this.pending);
    this.pending = null;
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
    clearPending(this.pending);
    this.pending = null;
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
    if (!this.active) return;
    this.active.controller.abort();
    this.active = null;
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
          job.resolve(false);
          continue;
        }
        this.active = job;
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
        if (this.active === job) this.active = null;
        const presentable = this.canPresent(job);
        const acquired = frames.filter((frame): frame is MediaFrameHandle => frame !== null);
        const decodedAll = acquired.length === job.target.layers.length;
        if (presentable && (job.target.layers.length === 0 || acquired.length > 0)) {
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

function clearPending(job: Job | null): void {
  job?.resolve(false);
}

function targetKey(target: PreviewTarget): string {
  const layers = target.layers.map((layer) => `${layer.source.id}@${layer.sourceTime.toFixed(4)}`);
  return `${target.frame}|${layers.join(",")}`;
}
