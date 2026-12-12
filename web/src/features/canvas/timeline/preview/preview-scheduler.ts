/**
 * PreviewScheduler：视觉请求单飞 + 最新目标合并。
 *
 * 语义对齐 OpenReel LatestPreviewFrames / OpenCut 预览循环：
 * - 同一时刻最多一个解码请求在途，后续目标只保留最新一个；
 * - 拖动期间已在途的旧帧允许上屏（allowStale），精确 settle 永远随后执行；
 * - 播放帧不因每个 rAF 的目标变化而作废，只受显式 seek / 文档变更的 session 影响；
 * - 帧的展示由 scheduler 在请求完成时统一执行，调用方不再直接持有 bitmap。
 */
import type { TimelineBlendMode } from "../blend-mode";
import type { MediaStats } from "../frame-service/media-stats";
import {
  type MediaFrameHandle,
  type MediaSessionPool,
  type MediaSourceHandle,
  mediaSourceKeyOf,
} from "../media-session";
import type { TimelineClipTransform } from "../model";
import type { TimelineTextRaster } from "../text/text-rasterizer";

export interface PreviewLayerTarget {
  readonly sourceTime: number;
  readonly source: MediaSourceHandle;
  readonly clipId: string;
  readonly trackId: string;
  /** 文档绘制顺序；预览把文本层与视频层合并时按此排序。 */
  readonly trackIndex?: number;
  /** 源显示尺寸（预览几何、命中与导出的唯一尺寸来源） */
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly transform: TimelineClipTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
  /** 按基础矩形 × max(1, scaleX, scaleY) 计算的解码采样尺寸（backing 像素）。 */
  readonly sampleWidth?: number;
  readonly sampleHeight?: number;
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
/** 文本层：位图已按文档分辨率栅格化；scheduler 不参与其解码与生命周期。 */
export interface PreviewTextLayerTarget {
  readonly clipId: string;
  readonly trackId: string;
  readonly trackIndex: number;
  readonly raster: TimelineTextRaster;
  readonly transform: TimelineClipTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
}

export interface PreviewTarget {
  readonly time: number;
  /** 项目帧序号：拖动去重的依据（对齐 OpenCut 预览循环的 frame 去重）。 */
  readonly frame: number;
  readonly layers: readonly PreviewLayerTarget[];
  /** 与 video 层一起按 trackIndex 合并绘制；不参与解码调度。 */
  readonly textLayers?: readonly PreviewTextLayerTarget[];
  readonly quality: "anchor" | "scrub" | "exact" | "coarse";
  /** 预览输出 backing 尺寸上限；解码按源比例缩放到不超过该尺寸。 */
  readonly previewMaxWidth?: number;
  readonly previewMaxHeight?: number;
}

export interface PreviewSchedulerOptions {
  readonly pool: MediaSessionPool;
  /**
   * 上屏回调。返回 false 表示消费方拒绝该帧（隐藏、纹理预算不足、合成器
   * 上下文丢失等），调度器按未上屏处理；抛出的异常由调度器隔离并计入
   * `preview.present.error`，不得中断后续请求。返回 void 视为已接受。
   */
  readonly present: (
    frames: readonly (MediaFrameHandle | null)[],
    target: PreviewTarget,
    /** true 表示帧由 scheduler 保留到下一次上屏，回调返回后位图仍有效。 */
    retained: boolean,
  ) => boolean | void;
  /** 精确请求 20ms 内未到时查找同源 anchor；scrub/播放不使用，且缺少任一层 anchor 或 anchor 不改善当前画面时不做近似。 */
  readonly resolveAnchor?: PreviewAnchorResolver;
  readonly anchorDelayMs?: number;
  /**
   * scrub 方向变化通知（≥2 个项目帧才算换向）。只读回调，不改变单飞、
   * allowStale 与反转中止语义；引擎据此启停方向预填。
   */
  readonly onScrubDirectionChange?: (direction: -1 | 1, target: PreviewTarget) => void;
  /**
   * 单层解码失败通知（错误已被调度器吞掉，该层按缺失处理）。
   * 引擎据此识别代理变体失败并回退原源；不影响其它层与后续目标。
   */
  readonly onLayerError?: (layer: PreviewLayerTarget, error: unknown) => void;
  readonly stats?: MediaStats;
  readonly schedule?: (callback: () => void) => number;
  readonly cancelSchedule?: (handle: number) => void;
  readonly now?: () => number;
  /**
   * 保留最近一次暂停态精确/拖动帧到下一位图上屏，供预览瞬态变换重绘。
   * 播放帧与 anchor 近似帧不保留（anchor 位图归 AnchorStore 所有）。
   */
  readonly retainPresented?: boolean;
  /**
   * 保留帧被关闭时同步通知消费方，使其立即丢弃对帧位图的引用。
   * 保留帧可能在无新 present 的情况下失效（播放开始、文档替换、anchor
   * 补位提前返回、coarse 上屏），消费方不能只依赖下一次 present 更新引用。
   */
  readonly onRetainedReleased?: () => void;
}

export const DEFAULT_ANCHOR_DELAY_MS = 20;

/** 连续步进序列：目标相差不超过 2 个项目帧、间隔不超过 200ms。 */
const STEP_SEQUENCE_FRAME_WINDOW = 2;
const STEP_SEQUENCE_GAP_MS = 200;

/** 方向判定：距当前方向极值点累计 2 个项目帧才成立或换向，过滤指针抖动。 */
const SCRUB_REVERSAL_MIN_FRAMES = 2;

/** anchor 源时间比较容差：差值小于该值视为与当前画面同样接近。 */
const ANCHOR_IMPROVEMENT_EPSILON = 1e-6;

/** 主线程远距离阈值：固定 2 秒（规则 5.3），与项目帧率无关。 */
const FAR_TARGET_SECONDS = 2;
const COARSE_EPSILON = 1e-6;
/** 源帧时长未知时的保守估算；不是项目帧率口径（规则 5.4）。 */
const FALLBACK_FRAME_SECONDS = 1 / 30;

interface PresentedLayer {
  readonly sourceId: string;
  readonly clipId: string;
  readonly sourceTime: number;
  readonly duration?: number;
}

interface PresentedState {
  readonly frame: number;
  /** 已上屏目标的文档时间（秒）；远跳阈值按时间比较，不依赖项目帧率。 */
  readonly time: number;
  readonly layers: readonly PresentedLayer[];
}

type JobMode = "scrub" | "playback" | "exact";

interface Job {
  readonly target: PreviewTarget;
  readonly sessionId: number;
  readonly mode: JobMode;
  readonly step: boolean;
  readonly controller: AbortController;
  resolve: (presented: boolean) => void;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * 单飞 job 内的粗帧临时通道：finals 按层保存已到达的精确帧，
 * candidates 保存每层最新的未上屏粗帧。blocked 表示已有正在 seek 的层
 * 精确完成，必须停止粗帧、等待全部精确帧。
 */
interface CoarseState {
  readonly job: Job;
  readonly finals: (MediaFrameHandle | null)[];
  readonly candidates: (MediaFrameHandle | null)[];
  blocked: boolean;
}

function jobOf(
  target: PreviewTarget,
  sessionId: number,
  mode: JobMode,
  step = false,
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
      step,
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
    retained: boolean,
  ) => boolean | void;
  private readonly schedule: (callback: () => void) => number;
  private readonly cancelSchedule: (handle: number) => void;
  private readonly resolveAnchor: PreviewAnchorResolver | undefined;
  private readonly onScrubDirectionChange:
    | ((direction: -1 | 1, target: PreviewTarget) => void)
    | undefined;
  private readonly onLayerError:
    | ((layer: PreviewLayerTarget, error: unknown) => void)
    | undefined;
  private readonly anchorDelayMs: number;
  private readonly now: () => number;
  private readonly stats: MediaStats | undefined;
  private readonly retainPresented: boolean;
  private readonly onRetainedReleased: (() => void) | undefined;
  /** 已上屏且仍有效的帧；仅 retainPresented 时保留，下一次上屏/播放/失效时关闭。 */
  private retained: {
    readonly frames: readonly (MediaFrameHandle | null)[];
    readonly target: PreviewTarget;
  } | null = null;
  private sessionId = 0;
  private scrubbing = false;
  private playing = false;
  private settlingSession: number | null = null;
  private latest: PreviewTarget | null = null;
  private pending: Job | null = null;
  private active: Job | null = null;
  private coarse: CoarseState | null = null;
  private running = false;
  private lastScrubKey: string | null = null;
  /** 方向判定锚点：当前方向的极值帧（方向未成立时为拖动起始帧）。 */
  private scrubDirectionAnchor: number | null = null;
  private lastScrubDirection = 0;
  private lastStepAt: number | null = null;
  private lastStepFrame = 0;
  private lastStepComposition: string | null = null;
  private presented: PresentedState | null = null;
  private timer: number | null = null;

  constructor(options: PreviewSchedulerOptions) {
    this.pool = options.pool;
    this.present = options.present;
    this.schedule = options.schedule ?? ((callback) => requestAnimationFrame(callback));
    this.cancelSchedule = options.cancelSchedule ?? ((handle) => cancelAnimationFrame(handle));
    this.resolveAnchor = options.resolveAnchor;
    this.onScrubDirectionChange = options.onScrubDirectionChange;
    this.onLayerError = options.onLayerError;
    this.anchorDelayMs = Math.max(0, options.anchorDelayMs ?? DEFAULT_ANCHOR_DELAY_MS);
    this.now = options.now ?? Date.now;
    this.stats = options.stats;
    this.retainPresented = options.retainPresented ?? false;
    this.onRetainedReleased = options.onRetainedReleased;
  }

  get currentSessionId(): number {
    return this.sessionId;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    if (playing) {
      this.resetStepSequence();
      this.releaseRetained();
    }
    if (!playing) this.latest = null;
  }

  /**
   * 进入拖动会话。会话状态必须同步建立，不能等异步目标构建完成：
   * 指针按下后的首个 move 可能先于 beginScrub 的目标到达，若此时仍非拖动
   * 状态，updateScrub 会被整段丢弃。无目标时由首个 updateScrub 起跑。
   */
  beginScrub(target?: PreviewTarget): void {
    this.scrubbing = true;
    this.playing = false;
    this.settlingSession = null;
    this.resetStepSequence();
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.latest = target ?? null;
    this.lastScrubKey = null;
    this.scrubDirectionAnchor = target?.frame ?? null;
    this.lastScrubDirection = 0;
    this.abortActive();
    this.clearPending();
    this.ensureScrubTimer();
  }

  /**
   * 同方向拖动保留 allowStale；方向反转说明旧方向的目标已不是有效近似，
   * 立即作废在飞旧 job 并以最新目标重新入队。
   * 调度器空闲时直接起跑最新目标，不等下一次 rAF——空等一帧会把
   * 拖动首个新方向帧的延迟推到 50ms 以上；忙时仍由节拍器合并到最新目标。
   */
  updateScrub(target: PreviewTarget): void {
    if (!this.scrubbing) return;
    const reversed = this.trackScrubDirection(target);
    this.latest = target;
    let preempted = reversed && this.abortForScrubReversal();
    if (!preempted && this.active?.mode === "scrub") {
      if (layerComposition(this.active.target) !== layerComposition(target)) {
        this.preemptActive("preview.preempt.composition");
        preempted = true;
      } else if (
        Math.abs(target.time - this.active.target.time) > FAR_TARGET_SECONDS
      ) {
        this.preemptActive("preview.preempt.farTarget");
        preempted = true;
      }
    }
    if (preempted || (!this.running && !this.active && !this.pending)) {
      this.enqueueScrub();
    }
    this.ensureScrubTimer();
  }

  async endScrub(target: PreviewTarget): Promise<boolean> {
    this.scrubbing = false;
    this.clearTimer();
    this.latest = target;
    this.resetScrubReversal();
    this.resetStepSequence();
    this.lastScrubKey = null;
    const exactTarget: PreviewTarget = { ...target, quality: "exact" };
    const active = this.active;
    const sameTarget = active !== null && targetKey(active.target) === targetKey(exactTarget);
    if (active && sameTarget) {
      // 同目标复用：不 abort 在途 job；settlingSession 只放行这一个同目标 job。
      this.stats?.increment("preview.preempt.sameTargetReuse");
      this.settlingSession = active.sessionId;
    } else {
      if (active) this.stats?.increment("preview.preempt.endScrub");
      this.settlingSession = null;
      this.abortActive();
    }
    this.clearPending();
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.stats?.increment("preview.request.exact");
    const { job, done } = jobOf(exactTarget, this.sessionId, "exact");
    this.pending = job;
    void this.drain();
    return done;
  }

  cancelScrub(): void {
    this.scrubbing = false;
    this.settlingSession = null;
    this.latest = null;
    this.resetScrubReversal();
    this.resetStepSequence();
    this.lastScrubKey = null;
    this.clearTimer();
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.clearPending();
    this.abortActive();
  }

  async seek(target: PreviewTarget): Promise<boolean> {
    this.settlingSession = null;
    this.resetScrubReversal();
    this.resetStepSequence();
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
   * 键盘逐帧步进：单次点按仍是 exact；连续点按在 2 个项目帧 / 200ms 内
   * 合并为同一序列，不中止在途 exact，只保留最新目标。在途帧完成时即使
   * 最新目标已前进也上屏，按住方向键期间画面才能持续移动；下一次 drain
   * 再解码最新目标。step 请求不启用 anchor 近似。
   */
  async stepSeek(target: PreviewTarget): Promise<boolean> {
    const exactTarget: PreviewTarget = { ...target, quality: "exact" };
    if (this.playing || this.scrubbing) return this.seek(exactTarget);
    const now = this.now();
    const composition = layerComposition(target);
    const continues = this.lastStepAt !== null
      && this.lastStepComposition === composition
      && Math.abs(target.frame - this.lastStepFrame) <= STEP_SEQUENCE_FRAME_WINDOW
      && now - this.lastStepAt <= STEP_SEQUENCE_GAP_MS;
    this.lastStepAt = now;
    this.lastStepFrame = target.frame;
    this.lastStepComposition = composition;
    this.latest = exactTarget;
    this.lastScrubKey = null;
    this.clearTimer();
    this.stats?.increment("preview.request.step");
    if (continues) {
      this.stats?.increment("preview.stepContinue");
      // 不 abortActive：在途 exact 完成即上屏，保持按住方向键时的连续反馈。
      this.clearPending();
      const { job, done } = jobOf(exactTarget, this.sessionId, "exact", true);
      this.pending = job;
      void this.drain();
      return done;
    }

    this.settlingSession = null;
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.clearPending();
    this.abortActive();
    const { job, done } = jobOf(exactTarget, this.sessionId, "exact", true);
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
    this.resetStepSequence();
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
    this.releaseRetained();
    this.scrubbing = false;
    this.playing = false;
    this.settlingSession = null;
    this.latest = null;
    this.resetScrubReversal();
    this.resetStepSequence();
    this.lastScrubKey = null;
    this.presented = null;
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
    this.dropCoarse("preview.coarse.dropped");
    job.controller.abort();
    this.stats?.increment("preview.abort");
    job.resolve(false);
  }

  /** 抢占在途 job：作废 session、abort acquire、清空 pending 与粗帧候选。 */
  private preemptActive(stat: string): void {
    if (!this.active) return;
    this.settlingSession = null;
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.stats?.increment(stat);
    this.abortActive();
    this.clearPending();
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

  private releaseRetained(): void {
    const retained = this.retained;
    if (!retained) return;
    this.retained = null;
    for (const frame of retained.frames) frame?.close();
    // 关闭后同步通知，避免消费方在下一次 present 前继续借用已失效位图。
    this.onRetainedReleased?.();
  }

  /**
   * 精确请求发出 20ms 后仍无结果时，用同源 anchor 先上屏。
   * 拖动（scrub）不做 anchor 近似：anchor 是采样帧，可能早于目标并先上屏，
   * 随后再被精确帧向前覆盖，正是后退拖动中可见的“回退”；拖动期间保持当前
   * 画面，等 scrub 帧到达。拖动结束后由 exact settle 的 fallback 负责，
   * 且必须通过 `anchorImproves` 质量门控。每一层都必须有 anchor，避免多轨
   * 近似让上层缺失；精确帧到达后按正常路径覆盖。
   */
  private armAnchorFallback(job: Job): void {
    if (
      !this.resolveAnchor
      || job.mode !== "exact"
      || job.step
      || job.target.layers.length === 0
    ) {
      return;
    }
    // 正向远跳渐进期间粗帧是唯一近似来源；anchor 先上屏再被粗帧替换
    // 会造成可见的方向回退。无渐进流时仍按母 Spec 使用 anchor。
    if (this.shouldSuppressAnchor(job)) {
      this.stats?.increment("preview.anchorSuppressed");
      return;
    }
    job.fallbackTimer = setTimeout(() => {
      job.fallbackTimer = null;
      this.presentAnchor(job);
    }, this.anchorDelayMs);
  }

  private shouldSuppressAnchor(job: Job): boolean {
    const presented = this.presented;
    if (!presented || job.target.layers.length === 0) return false;
    if (job.target.time - presented.time <= FAR_TARGET_SECONDS) return false;
    let sawVideo = false;
    for (const layer of job.target.layers) {
      if (layer.source.kind !== "video") continue;
      const from = this.presentedSourceTime(layer);
      if (!from) continue;
      sawVideo = true;
      if (layer.sourceTime <= from.time + COARSE_EPSILON) return false;
    }
    return sawVideo;
  }

  /** 该层最近一次实际上屏的源时间；同源多层时优先按 clipId 对齐。 */
  private presentedSourceTime(
    layer: PreviewLayerTarget,
  ): { readonly time: number; readonly duration?: number } | null {
    const presented = this.presented;
    if (!presented) return null;
    let fallback: { time: number; duration?: number } | null = null;
    const sourceKey = mediaSourceKeyOf(layer.source);
    for (const entry of presented.layers) {
      if (entry.sourceId !== sourceKey) continue;
      if (entry.clipId === layer.clipId) {
        return { time: entry.sourceTime, duration: entry.duration };
      }
      if (!fallback) fallback = { time: entry.sourceTime, duration: entry.duration };
    }
    return fallback;
  }

  private presentAnchor(job: Job): void {
    if (this.active !== job || !this.canPresent(job) || !this.resolveAnchor) return;
    if (!this.latest) return;
    // anchor 帧替换当前画面：旧保留帧不再与画面一致。
    this.releaseRetained();
    // 只有 exact job 会 arm fallback；目标必须仍是最新目标，旧目标近似不得上屏。
    if (targetKey(job.target) !== targetKey(this.latest)) return;
    const anchors: PreviewAnchor[] = [];
    for (const layer of job.target.layers) {
      const anchor = this.resolveAnchor(layer);
      if (!anchor) return;
      anchors.push(anchor);
    }
    if (job.mode === "exact" && !this.anchorImproves(job.target, anchors)) {
      this.stats?.increment("preview.anchorSkipped");
      return;
    }
    const frames: MediaFrameHandle[] = anchors.map((anchor, index) => {
      const layer = job.target.layers[index]!;
      return {
        mediaId: layer.source.id,
        sourceTime: anchor.time,
        quality: "anchor",
        bitmap: anchor.bitmap,
        width: anchor.bitmap.width,
        height: anchor.bitmap.height,
        // anchor 位图归 AnchorStore 所有，借用到合成结束即止。
        close: () => undefined,
      };
    });
    if (!this.presentSafely(frames, { ...job.target, quality: "anchor" }, false)) {
      this.stats?.increment("preview.present.rejected");
      return;
    }
    this.stats?.increment("preview.anchorPresent");
    this.recordPresented(job.target, frames);
  }

  /**
   * 上屏是调度器唯一的同步故障边界：合成器可能因 WebGL 上下文丢失、
   * 纹理分配失败或消费方状态异常抛错。任何失败都只能让当前帧按未上屏
   * 处理，不能跳过后续 job 的 resolve / 位图关闭。
   */
  private presentSafely(
    frames: readonly (MediaFrameHandle | null)[],
    target: PreviewTarget,
    retained: boolean,
  ): boolean {
    try {
      return this.present(frames, target, retained) !== false;
    } catch {
      this.stats?.increment("preview.present.error");
      return false;
    }
  }

  /**
   * 精确定位的 anchor 必须改善当前画面：
   * - 目标与当前已上屏画面同帧或相邻帧时，当前帧已是更好的近似；
   * - 目标更远时，每一图层的 anchor 都必须比该层当前帧严格更接近目标。
   * 没有当前画面、或某层从未上屏时，anchor 视为改善。
   */
  private anchorImproves(
    target: PreviewTarget,
    anchors: readonly PreviewAnchor[],
  ): boolean {
    const presented = this.presented;
    if (!presented) return true;
    if (presented.layers.length > 0 && Math.abs(target.frame - presented.frame) <= 1) {
      return false;
    }
    for (let index = 0; index < target.layers.length; index += 1) {
      const layer = target.layers[index]!;
      const anchor = anchors[index]!;
      const currentSourceTime = closestPresentedSourceTime(presented.layers, layer);
      if (currentSourceTime === null) continue;
      const currentDistance = Math.abs(currentSourceTime - layer.sourceTime);
      const anchorDistance = Math.abs(anchor.time - layer.sourceTime);
      if (anchorDistance + ANCHOR_IMPROVEMENT_EPSILON >= currentDistance) return false;
    }
    return true;
  }

  /** 记录最近一次真正上屏的逐层实际源时间；null 帧不构成当前画面。 */
  private recordPresented(
    target: PreviewTarget,
    frames: readonly (MediaFrameHandle | null)[],
  ): void {
    const layers: PresentedLayer[] = [];
    for (let index = 0; index < target.layers.length; index += 1) {
      const frame = frames[index];
      if (!frame) continue;
      layers.push({
        sourceId: mediaSourceKeyOf(target.layers[index]!.source),
        clipId: target.layers[index]!.clipId,
        sourceTime: frame.sourceTime,
        duration: frame.duration,
      });
    }
    this.presented = { frame: target.frame, time: target.time, layers };
  }

  /**
   * 粗帧侧通道：只接受仍为 latest 的当前 job；逐帧做单调门控，
   * 每层只保留最新候选，全部层都有候选时原子呈现一次。
   */
  private handleCoarse(
    state: CoarseState,
    index: number,
    frame: MediaFrameHandle,
  ): void {
    this.stats?.increment("preview.coarse.request");
    if (
      this.coarse !== state
      || this.active !== state.job
      || state.blocked
      || !this.coarseAllowed(state.job)
    ) {
      this.stats?.increment("preview.coarse.dropped");
      frame.close();
      return;
    }
    const layer = state.job.target.layers[index];
    if (!layer || layer.source.kind !== "video") {
      frame.close();
      return;
    }
    const duration = frame.duration ?? FALLBACK_FRAME_SECONDS;
    const targetTime = layer.sourceTime;
    if (
      frame.sourceTime > targetTime + COARSE_EPSILON
      || frame.sourceTime + duration > targetTime + COARSE_EPSILON
    ) {
      this.stats?.increment("preview.coarse.skipped");
      frame.close();
      return;
    }
    const from = this.presentedSourceTime(layer);
    if (from) {
      // 与当前画面相差不超过一帧时不呈现粗帧。
      if (
        targetTime - from.time
        <= (from.duration ?? FALLBACK_FRAME_SECONDS) + COARSE_EPSILON
      ) {
        this.stats?.increment("preview.coarse.skipped");
        frame.close();
        return;
      }
      if (frame.sourceTime <= from.time + COARSE_EPSILON) {
        this.stats?.increment("preview.coarse.skipped");
        frame.close();
        return;
      }
    }
    const previous = state.candidates[index];
    state.candidates[index] = frame;
    if (previous) {
      this.stats?.increment("preview.coarse.dropped");
      previous.close();
    }
    this.tryPresentCoarse(state);
  }

  private coarseAllowed(job: Job): boolean {
    if (!this.latest || targetKey(job.target) !== targetKey(this.latest)) return false;
    if (job.mode === "playback") return false;
    if (job.mode === "scrub") {
      return this.scrubbing || job.sessionId === this.settlingSession;
    }
    return job.sessionId === this.sessionId;
  }

  private noteFinal(
    state: CoarseState,
    index: number,
    frame: MediaFrameHandle,
  ): void {
    if (this.coarse !== state) return;
    state.finals[index] = frame;
    // 正在 seek 的层一旦拿到最终精确帧，停止粗帧并与其它 seek 层等待完整合成。
    if (frame.path === "seek" || frame.path === "fill") {
      state.blocked = true;
      this.dropCoarseCandidates(state, "preview.coarse.dropped");
      return;
    }
    if (state.finals.every((final) => final !== null)) return;
    this.tryPresentCoarse(state);
  }

  private tryPresentCoarse(state: CoarseState): void {
    if (
      this.coarse !== state
      || this.active !== state.job
      || state.blocked
      || !this.coarseAllowed(state.job)
    ) {
      return;
    }
    const frames: (MediaFrameHandle | null)[] = [];
    let hasCoarse = false;
    for (let index = 0; index < state.job.target.layers.length; index += 1) {
      const final = state.finals[index];
      if (final) {
        frames.push(final);
        continue;
      }
      const candidate = state.candidates[index];
      if (!candidate) return;
      frames.push(candidate);
      hasCoarse = true;
    }
    if (!hasCoarse) return;
    this.releaseRetained();
    const target: PreviewTarget = { ...state.job.target, quality: "coarse" };
    if (!this.presentSafely(frames, target, false)) {
      this.stats?.increment("preview.present.rejected");
      // 粗帧未被接受：候选项全部关闭，精确帧仍由 job 的最终合成负责。
      this.dropCoarseCandidates(state, "preview.coarse.dropped");
      return;
    }
    this.recordPresented(target, frames);
    this.stats?.increment("preview.coarse.present");
    for (let index = 0; index < state.candidates.length; index += 1) {
      const candidate = state.candidates[index];
      if (!candidate) continue;
      state.candidates[index] = null;
      candidate.close();
    }
  }

  private dropCoarseCandidates(state: CoarseState, stat: string): void {
    for (let index = 0; index < state.candidates.length; index += 1) {
      const candidate = state.candidates[index];
      if (!candidate) continue;
      state.candidates[index] = null;
      this.stats?.increment(stat);
      candidate.close();
    }
  }

  private clearCoarseState(state: CoarseState): void {
    this.dropCoarseCandidates(state, "preview.coarse.dropped");
    if (this.coarse === state) this.coarse = null;
  }

  /** 作废当前粗帧通道（抢占/取消）；candidates 必须全部关闭。 */
  private dropCoarse(stat: string): void {
    const state = this.coarse;
    if (!state) return;
    this.dropCoarseCandidates(state, stat);
    this.coarse = null;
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

  private resetStepSequence(): void {
    this.lastStepAt = null;
    this.lastStepComposition = null;
  }

  private resetScrubReversal(): void {
    this.scrubDirectionAnchor = null;
    this.lastScrubDirection = 0;
  }

  /**
   * 返回 true 表示本次目标与当前方向构成反转。
   *
   * 方向按“距当前方向极值点的累计位移”判定：指针每次只移动 1 个项目帧时，
   * 相邻目标差值永远达不到阈值，方向将一直无法成立；以极值点为锚累计，
   * 单调移动 2 帧即确定方向，反向移动 2 帧才换向，往复抖动仍被过滤。
   * 锚点只随当前方向的极值推进，反转判定距离不会随拖动时长增长。
   */
  private trackScrubDirection(target: PreviewTarget): boolean {
    const frame = target.frame;
    const anchor = this.scrubDirectionAnchor;
    if (anchor === null) {
      this.scrubDirectionAnchor = frame;
      return false;
    }
    const direction = this.lastScrubDirection;
    if (direction === 0) {
      const span = frame - anchor;
      if (Math.abs(span) < SCRUB_REVERSAL_MIN_FRAMES) return false;
      const next: -1 | 1 = span > 0 ? 1 : -1;
      this.scrubDirectionAnchor = frame;
      this.lastScrubDirection = next;
      this.onScrubDirectionChange?.(next, target);
      return false;
    }
    const against = (anchor - frame) * direction;
    if (against < SCRUB_REVERSAL_MIN_FRAMES) {
      // 同方向推进时锚点跟随极值；反向未达阈值时锚点保持不动。
      if ((frame - anchor) * direction > 0) this.scrubDirectionAnchor = frame;
      return false;
    }
    const next: -1 | 1 = direction === 1 ? -1 : 1;
    this.scrubDirectionAnchor = frame;
    this.lastScrubDirection = next;
    this.onScrubDirectionChange?.(next, target);
    return true;
  }

  /**
   * 反转时递增 session，旧 job 即使已拿到部分图层也不会被 present；
   * 同方向的迟到帧仍按 allowStale 上屏。
   */
  private abortForScrubReversal(): boolean {
    const job = this.active;
    if (!job || job.mode !== "scrub") return false;
    this.sessionId += 1;
    this.stats?.increment("preview.sessionChange");
    this.stats?.increment("preview.scrubReversal");
    this.abortActive();
    this.clearPending();
    return true;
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
        const finals: (MediaFrameHandle | null)[] = new Array(job.target.layers.length).fill(null);
        const coarseState: CoarseState = {
          job,
          finals,
          candidates: new Array(job.target.layers.length).fill(null),
          blocked: false,
        };
        this.coarse = coarseState;
        const samples = sourceSamples(job.target);
        try {
          frames = await Promise.all(job.target.layers.map(async (layer, index) => {
            const sample = samples.get(mediaSourceKeyOf(layer.source));
            const isImage = layer.source.kind === "image";
            const from = this.presentedSourceTime(layer);
            // coarse 只用于粗帧合成的 present target，不会成为 job 的解码质量。
            const quality = job.target.quality === "coarse" ? "scrub" : job.target.quality;
            const frame = await this.pool.acquire(layer.source, {
              sourceTime: layer.sourceTime,
              quality,
              sessionId: job.sessionId,
              cache: job.mode === "playback" ? "none" : job.mode === "scrub" ? "scrub" : "exact",
              signal: job.controller.signal,
              // 同一源的多层共用一个 Worker sink：取各层采样上限，避免逐层改尺寸。
              previewMaxWidth: sample?.width ?? job.target.previewMaxWidth,
              previewMaxHeight: sample?.height ?? job.target.previewMaxHeight,
              // 图片按采样尺寸解码（Worker 的图片路径不消费 previewMax）；不放大超过源。
              desiredWidth: isImage ? sample?.width : undefined,
              desiredHeight: isImage ? sample?.height : undefined,
              coarseFrom: from?.time,
              onCoarse: job.mode === "scrub" || job.mode === "exact"
                ? (coarse) => this.handleCoarse(coarseState, index, coarse)
                : undefined,
            }).catch((error: unknown) => {
              // 抢占/取消导致的中止不是解码失败，不能触发代理回退。
              if (!job.controller.signal.aborted) this.onLayerError?.(layer, error);
              return null;
            });
            if (frame) this.noteFinal(coarseState, index, frame);
            return frame;
          }));
        } catch {
          frames = [];
        }
        this.clearFallback(job);
        if (this.active === job) this.active = null;
        this.clearCoarseState(coarseState);
        const canPresent = this.canPresent(job);
        const acquired = frames.filter((frame): frame is MediaFrameHandle => frame !== null);
        const decodedAll = acquired.length === job.target.layers.length;
        const presentable = canPresent
          && (job.target.layers.length === 0 || acquired.length > 0);
        let retained = false;
        let accepted = false;
        if (presentable) {
          // 暂停态的精确/拖动帧保留到下一位图，供预览瞬态变换重绘；播放帧
          // 与 anchor 近似帧不保留（后者位图归 AnchorStore 所有）。
          const canRetain = this.retainPresented
            && job.mode !== "playback"
            && job.target.quality !== "anchor";
          if (canRetain) this.releaseRetained();
          accepted = this.presentSafely(frames, job.target, canRetain);
          if (accepted) {
            this.stats?.increment(`preview.present.${job.mode}`);
            if (
              job.mode === "scrub"
              && this.latest
              && targetKey(job.target) !== targetKey(this.latest)
            ) {
              this.stats?.increment("preview.stalePresent");
            }
            if (canRetain) {
              this.retained = { frames, target: job.target };
              retained = true;
            }
            this.recordPresented(job.target, frames);
          } else {
            this.stats?.increment("preview.present.rejected");
          }
        } else if (acquired.length > 0) {
          this.stats?.increment("preview.stale.dropped", acquired.length);
        }
        if (!retained) {
          for (const frame of acquired) frame.close();
        }
        // 同目标复用的放行只覆盖这一个在途 job；完成后立即收回。
        if (job.mode === "scrub" && this.settlingSession === job.sessionId) {
          this.settlingSession = null;
        }
        job.resolve(presentable && decodedAll && accepted);
      }
    } finally {
      this.running = false;
      if (this.pending) void this.drain();
    }
  }
}

function transformKey(transform: TimelineClipTransform, opacity: number, blendMode: string): string {
  return `${transform.positionX.toFixed(2)},${transform.positionY.toFixed(2)}`
    + `,${transform.scaleX.toFixed(4)},${transform.scaleY.toFixed(4)}`
    + `,${transform.rotate.toFixed(2)},${opacity.toFixed(3)},${blendMode}`;
}

/**
 * 目标键描述“会改变画面”的全部视觉输入：源时间 / 采样尺寸 / 变换 / 不透明度 /
 * 混合模式 / 文本位图。纯图片或纯文本轨道上时间不变但属性动画仍在变化，
 * 若键只包含源时间，拖动去重会误判为同一帧而停止重绘（M1）。
 */
function targetKey(target: PreviewTarget): string {
  const layers = target.layers.map((layer) => (
    `${mediaSourceKeyOf(layer.source)}@${layer.sourceTime.toFixed(4)}#${layer.sampleWidth ?? 0}x${layer.sampleHeight ?? 0}`
    + `!${transformKey(layer.transform, layer.opacity, layer.blendMode)}`
  ));
  const textLayers = (target.textLayers ?? []).map((layer) => (
    `${layer.clipId}@${layer.raster.key.length}:${layer.raster.key.slice(0, 24)}`
    + `!${transformKey(layer.transform, layer.opacity, layer.blendMode)}`
  ));
  const size = `${target.previewMaxWidth ?? 0}x${target.previewMaxHeight ?? 0}`;
  return `${target.frame}|${size}|${layers.join(",")}|${textLayers.join(",")}`;
}

/** 同一源在多层使用时的采样上限（宽高独立取最大，宽高比由源决定，不会失真）。 */
function sourceSamples(target: PreviewTarget): Map<string, { width: number; height: number }> {
  const samples = new Map<string, { width: number; height: number }>();
  for (const layer of target.layers) {
    if (!layer.sampleWidth || !layer.sampleHeight) continue;
    const sourceKey = mediaSourceKeyOf(layer.source);
    const current = samples.get(sourceKey);
    if (!current) {
      samples.set(sourceKey, { width: layer.sampleWidth, height: layer.sampleHeight });
      continue;
    }
    current.width = Math.max(current.width, layer.sampleWidth);
    current.height = Math.max(current.height, layer.sampleHeight);
  }
  return samples;
}

/** 图层组成（不含时间）：连续步进只比较同一组可见源。 */
function layerComposition(target: PreviewTarget): string {
  return target.layers.map((layer) => mediaSourceKeyOf(layer.source)).join(",");
}

function closestPresentedSourceTime(
  layers: readonly PresentedLayer[],
  targetLayer: PreviewLayerTarget,
): number | null {
  let closest: number | null = null;
  let closestDistance = Number.POSITIVE_INFINITY;
  const sourceKey = mediaSourceKeyOf(targetLayer.source);
  for (const layer of layers) {
    if (layer.sourceId !== sourceKey) continue;
    const distance = Math.abs(layer.sourceTime - targetLayer.sourceTime);
    if (distance < closestDistance) {
      closest = layer.sourceTime;
      closestDistance = distance;
    }
  }
  return closest;
}
