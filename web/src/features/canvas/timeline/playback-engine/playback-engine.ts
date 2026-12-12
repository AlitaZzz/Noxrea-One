/**
 * PlaybackEngine：编排 SourceStore、MasterClock、MediaSessionPool、PreviewScheduler 与 AudioScheduler。
 * UI 只调用 transport/seek 方法，不接触解码器或音频元素。
 *
 * 视觉链路对齐参考实现：
 * - 播放时钟按 rAF 推进，但解码是单飞泵：同一时刻只有一个帧请求，落后时只保留最新目标；
 * - 拖动复用 scheduler 的 allowStale + 精确 settle，不在每次 pointermove 上重建会话；
 * - 帧选择与复用由 Worker 按 current 帧有效区间完成，引擎不再为每个 rAF 创建新 session。
 */
import { type AudioScheduler, type ScheduledAudioClip, TimelineAudioScheduler } from "../audio";
import { type AudioClockProvider, type MasterClock,TimelineMasterClock } from "../clock";
import {
  logMediaStats,
  MediaStats,
  type MediaStatsSnapshot,
} from "../frame-service/media-stats";
import { sourceTextureBudgetBytes } from "../frame-service/memory-governor";
import type { MediaSourceHandle, PrefetchWindow } from "../media-session";
import { MediaSessionPool } from "../media-session";
import { AnchorStore } from "../preview/anchor-store";
import { capVisualSamplingSize, containRect, visualSamplingSize } from "../preview/frame";
import {
  type PreviewLayerTarget,
  PreviewScheduler,
  type PreviewTarget,
  type PreviewTextLayerTarget,
} from "../preview/preview-scheduler";
import { sourceKeyOf,SourceStore } from "../source";
import { rasterizeTimelineText } from "../text/text-rasterizer";
import { audioEventId, audioGainKeyOf, audioTimelineKeyOf } from "./document";
import type {
  AudioFrameRef,
  PlaybackEngineDocument,
  PlaybackEngineSink,
  VisualFrameRef,
} from "./types";

export interface PlaybackEngineOptions {
  readonly sourceStore: SourceStore;
  readonly pool: MediaSessionPool;
  readonly getAudioContext: () => AudioContext | null;
  readonly sink: PlaybackEngineSink;
  readonly schedule?: (callback: () => void) => number;
  readonly cancelSchedule?: (handle: number) => void;
  readonly now?: () => number;
  readonly clock?: MasterClock;
  /** 开发期观测账本；不传时引擎自建。 */
  readonly stats?: MediaStats;
  /** 测试注入：音频调度器；默认按 getAudioContext 自建。 */
  readonly audioScheduler?: AudioScheduler;
  /** 测试注入：anchor 使用独立会话池与缓存。 */
  readonly anchorPool?: MediaSessionPool;
  readonly anchorStore?: AnchorStore;
  /** 关闭后台 anchor 采样（测试或受限环境）。 */
  readonly anchorSampling?: boolean;
  /** 预览画布 backing 尺寸；帧按该上限等比解码，避免全分辨率解码后缩小。 */
  readonly getPreviewSize?: () => { readonly width: number; readonly height: number } | null;
  /** WebGL2 设备纹理能力；Canvas2D / Null 返回 null，不应用纹理预算。 */
  readonly getTextureCapabilities?: () => { readonly maxTextureSize: number } | null;
  /**
   * 编辑器瞬态合成覆盖（检查器实时预览）可能临时引入非 normal 混合图层；
   * 采样须按混合场景收缩后的容量计算，直到覆盖提交或清除。
   */
  readonly getTransientBlendLayer?: () => boolean;
  /**
   * 保留最近一次暂停态帧到下一位图上屏，供预览瞬态变换重绘。
   * sink.present 收到的帧在下次 present 前保持有效；播放/anchor 帧除外。
   */
  readonly retainPresentedFrames?: boolean;
}

const FALLBACK_FPS = 30;
const ANCHOR_SAMPLE_DELAY_MS = 800;
const ANCHOR_RETRY_DELAY_MS = 600;
/**
 * 需求驱动的 anchor 采样窗口：只覆盖播放头附近一个连续区间。
 * 旧实现按源全时长等距采样 150 帧，50min 源在打开阶段就读取约 116MB；
 * 而 anchor 只在目标 ±2s 内有意义，窗口外采样既浪费 I/O 也用不到。
 */
const ANCHOR_WINDOW_SECONDS = 15;
const ANCHOR_WINDOW_MIN_SPACING = 1;
const ANCHOR_WINDOW_MAX_FRAMES =
  (ANCHOR_WINDOW_SECONDS * 2) / ANCHOR_WINDOW_MIN_SPACING + 1;
const ANCHOR_MAX_WIDTH = 192;
const ANCHOR_MAX_ATTEMPTS = 2;
const PIN_WINDOW_SECONDS = 10;
const PIN_REFRESH_SECONDS = 1;
/** 暂停/定位/步进稳定后预滚播放头前窗口；连续输入会不断推迟。 */
const PRE_ROLL_DELAY_MS = 150;
/** 预填窗口上限；Worker 按 ring 预算计算实际 W_block（0.25–1.0s）。 */
const PREFILL_MAX_WINDOW_SECONDS = 1;
const PREFILL_BUDGET_RATIO = 0.75;
const PREFILL_CONCURRENCY = 2;
/** 方向缓存低水位：低于 max(0.15s, 0.3 × W_block) 时排下一块。 */
const PREFILL_LOW_WATER_RATIO = 0.3;
const MIN_PREFILL_LOW_WATER_SECONDS = 0.15;

export class PlaybackEngine {
  private readonly sourceStore: SourceStore;
  private readonly pool: MediaSessionPool;
  private readonly sink: PlaybackEngineSink;
  private readonly clock: MasterClock;
  private readonly scheduler: PreviewScheduler;
  private readonly audio: AudioScheduler;
  private readonly ownsAudio: boolean;
  private readonly schedule: (callback: () => void) => number;
  private readonly cancelSchedule: (handle: number) => void;
  private readonly stats: MediaStats;
  private readonly anchorPool: MediaSessionPool;
  private readonly ownsAnchorPool: boolean;
  private readonly anchorStore: AnchorStore;
  private readonly ownsAnchorStore: boolean;
  private readonly anchorSamplingEnabled: boolean;
  private readonly getPreviewSize: (() => { readonly width: number; readonly height: number } | null) | undefined;
  private readonly getTextureCapabilities:
    (() => { readonly maxTextureSize: number } | null) | undefined;
  private readonly getTransientBlendLayer: (() => boolean) | undefined;
  /** 已注册的视频源句柄：anchor 需求到来时按 mediaId 取回 */
  private readonly anchorHandles = new Map<string, MediaSourceHandle>();
  /** 每个源最近一次待采样需求（源时间）；同一源只保留最新位置 */
  private readonly anchorDemands = new Map<string, number>();
  private readonly anchorAttempts = new Map<string, number>();
  /** 连续失败后本会话禁用该源的 anchor 采样 */
  private readonly anchorDisabled = new Set<string>();
  private anchorSamplingNow: { handle: MediaSourceHandle; time: number } | null = null;
  private anchorAbort: AbortController | null = null;
  private anchorTimer: ReturnType<typeof setTimeout> | null = null;
  private preRollTimer: ReturnType<typeof setTimeout> | null = null;
  private preRollAbort: AbortController | null = null;
  private prefillTimer: ReturnType<typeof setTimeout> | null = null;
  private prefillAbort: AbortController | null = null;
  private prefillRunning = false;
  private prefillDirection: -1 | 0 = 0;
  private prefillTarget: number | null = null;
  private prefillEpoch = 0;
  /** 每个源最近一次完成块的连续覆盖锚点与秒数；用于低水位续块。 */
  private readonly prefillCoverage = new Map<string, {
    readonly anchor: number;
    readonly cachedSeconds: number;
    readonly blockSeconds: number;
    /** 请求窗口已全部覆盖（含源起点裁短），源起点附近不再重复请求。 */
    readonly complete: boolean;
  }[]>();
  /** 容量不足或失败过的源：本次方向会话内不再重试，避免重试风暴。 */
  private readonly prefillBlocked = new Set<string>();
  private scrubbing = false;
  private audioPreloadRequested = false;
  private audioPreloadRunning = false;
  private pinnedAt = Number.NEGATIVE_INFINITY;
  private document: PlaybackEngineDocument | null = null;
  private sources = new Map<string, MediaSourceHandle>();
  private latest = 0;
  private sessionId = 0;
  private documentGeneration = 0;
  private appliedAudioTimelineKey: string | null = null;
  private appliedAudioGainKey: string | null = null;
  private audioRefreshSeq = 0;
  private scrubToken = 0;
  private raf: number | null = null;
  private playing = false;
  /** 用户播放意图（含尚未完成音频 resume 的启动）；pause/stop/seek 会撤销。 */
  private playRequested = false;
  /** 每次 transport 变更递增；异步 play 启动完成后据此判断是否已被取代。 */
  private playToken = 0;
  private visualBusy = false;
  private visualTarget: number | null = null;
  private lastRequestedFrame = -1;
  private disposed = false;

  constructor(options: PlaybackEngineOptions) {
    this.sourceStore = options.sourceStore;
    this.pool = options.pool;
    this.sink = options.sink;
    this.stats = options.stats ?? new MediaStats();
    this.anchorPool = options.anchorPool ?? new MediaSessionPool({ stats: this.stats });
    this.ownsAnchorPool = options.anchorPool === undefined;
    this.anchorStore = options.anchorStore ?? new AnchorStore();
    this.ownsAnchorStore = options.anchorStore === undefined;
    this.anchorSamplingEnabled = options.anchorSampling ?? true;
    this.getPreviewSize = options.getPreviewSize;
    this.getTextureCapabilities = options.getTextureCapabilities;
    this.getTransientBlendLayer = options.getTransientBlendLayer;
    this.clock = options.clock ?? new TimelineMasterClock({
      getAudioClock: () => options.getAudioContext() as AudioClockProvider | null,
      now: options.now,
    });
    this.schedule = options.schedule ?? ((callback) => requestAnimationFrame(callback));
    this.cancelSchedule = options.cancelSchedule ?? ((handle) => cancelAnimationFrame(handle));
    this.scheduler = new PreviewScheduler({
      pool: options.pool,
      present: (frames, target, retained) => this.sink.present(
        frames.map((frame) => (
          frame ? { bitmap: frame.bitmap, sourceTime: frame.sourceTime } : null
        )),
        target,
        retained,
      ),
      resolveAnchor: (layer) => {
        const anchor = this.anchorStore.nearest(layer.source.id, layer.sourceTime);
        // anchor 只在精确帧迟到时使用；缺少附近 anchor 时按需求补采当前窗口，
        // 不再在打开时扫描整个源（验收 1）。
        if (!anchor && layer.source.kind === "video") {
          this.requestAnchorSampling(layer.source, layer.sourceTime);
        }
        return anchor ? { time: anchor.time, bitmap: anchor.bitmap } : null;
      },
      onScrubDirectionChange: (direction, target) => {
        this.handleScrubDirection(direction, target);
      },
      stats: this.stats,
      schedule: this.schedule,
      cancelSchedule: this.cancelSchedule,
      retainPresented: options.retainPresentedFrames,
      onRetainedReleased: () => {
        this.sink.onRetainedReleased?.();
      },
    });
    this.audio = options.audioScheduler ?? new TimelineAudioScheduler({
      getContext: options.getAudioContext,
      // 音频源在排程窗口内按需获取；SourceStore 只解析描述，不预取音频字节
      sourceProvider: options.sourceStore,
      stats: this.stats,
    });
    this.ownsAudio = options.audioScheduler === undefined;
  }

  setDocument(document: PlaybackEngineDocument): void {
    if (this.disposed) return;
    const previous = this.document;
    this.document = document;
    // 只有 transform/opacity/blendMode 变化：更新文档快照并重绘当前帧，不清理源、
    // 不 seek 传输、不重启音频（spec `canvas-timeline-preview-editing` §8.3）。
    if (
      previous
      && previous.structureKey !== undefined
      && previous.structureKey === document.structureKey
    ) {
      this.updateVisualDocument();
      // 音量自动化不参与结构指纹：快速路径单独检测并只刷新音频投影，
      // 不重建源、不 seek、不重启其他音频（关键帧 Spec 规则 5.2）。
      if (this.appliedAudioGainKey !== audioGainKeyOf(document.audioClips())) {
        void this.refreshAudio(document, this.documentGeneration);
      }
      return;
    }
    void this.refreshDocument(document);
  }

  private updateVisualDocument(): void {
    this.stats.increment("engine.visualUpdate");
    this.cancelPreRoll();
    this.resetVisualPump();
    if (this.playing) {
      this.requestPlaybackFrame(this.clock.now());
      return;
    }
    void this.renderExact(this.latest);
    this.schedulePreRoll();
  }

  private async refreshDocument(document: PlaybackEngineDocument): Promise<void> {
    const generation = ++this.documentGeneration;
    this.stats.increment("engine.document");
    this.cancelPreRoll();
    // 音频与视觉互不依赖：音频刷新先启动，视觉源准备并行进行。
    // 仅增益/静音变化时只更新在途 GainNode，不等待视觉重建，也不重启排程。
    const audioTask = this.refreshAudio(document, generation);
    this.sources.clear();
    this.anchorHandles.clear();
    this.anchorDemands.clear();
    this.cancelAnchorSampling();
    // 文档替换属于数据钳制：按新文档时长收回播放头，与编辑器的数据钳制一致；
    // UI 驱动的 seek/scrub 不走这里，可寻址上界由编辑器按有效跨度负责（model-revision 1.12）。
    this.latest = Math.min(this.latest, document.duration);
    this.resetVisualPump();
    const session = this.scheduler.invalidate();
    this.pool.cancelSession(session);
    const prepared = await this.prepareSources(document);
    await audioTask;
    if (this.document !== document || generation !== this.documentGeneration) return;
    this.sources = prepared;
    this.scheduler.setPlaying(this.playing);
    if (this.playing) {
      this.requestPlaybackFrame(this.latest);
    } else {
      const target = await this.toTargetsAt(this.latest, "exact");
      if (target && generation === this.documentGeneration) await this.scheduler.seek(target);
    }
    if (generation !== this.documentGeneration) return;
    this.updatePinnedSources();
    this.scheduleAnchorSampling();
    this.schedulePreRoll();
  }

  /**
   * 音频投影变化独立于视觉刷新：
   * - 时间/源指纹不变且只有 gain/muted 变化：调度器更新在途节点，不重启；
   * - 时间/源指纹变化：重建片段排程并在播放中从当前时钟重新起排；
   * - 两者都不变（可见性、名称、transform/opacity 等）：音频完全不动。
   */
  private async refreshAudio(
    document: PlaybackEngineDocument,
    generation: number,
  ): Promise<void> {
    const refs = document.audioClips();
    const timelineKey = audioTimelineKeyOf(refs);
    const gainKey = audioGainKeyOf(refs);
    const timelineChanged = this.appliedAudioTimelineKey !== timelineKey;
    if (!timelineChanged && this.appliedAudioGainKey === gainKey) return;
    // 快速路径不递增文档代次：用独立序号保证并发刷新中只有最新一次落盘，
    // 避免较早的异步解析在较晚的刷新之后覆盖音频投影。
    const refreshSeq = ++this.audioRefreshSeq;
    // 只传源引用：音频字节在排程窗口内由 SourceProvider 获取（规则 3.1）
    const clips = this.resolveAudioClips(refs);
    if (
      this.disposed
      || this.document !== document
      || generation !== this.documentGeneration
      || refreshSeq !== this.audioRefreshSeq
    ) {
      return;
    }
    await this.audio.prepare(clips);
    if (
      this.disposed
      || this.document !== document
      || generation !== this.documentGeneration
      || refreshSeq !== this.audioRefreshSeq
    ) {
      return;
    }
    this.appliedAudioTimelineKey = timelineKey;
    this.appliedAudioGainKey = gainKey;
    if (this.playing && (timelineChanged || !this.audio.isPlaying())) {
      this.sessionId += 1;
      void this.audio.start(this.clock.now(), this.sessionId);
    }
  }

  private async prepareSources(document: PlaybackEngineDocument): Promise<Map<string, MediaSourceHandle>> {
    const prepared = new Map<string, MediaSourceHandle>();
    for (const ref of document.visualAt(this.latest)) {
      if (prepared.has(ref.sourceId)) continue;
      try {
        const source = await this.ensureSource(ref, prepared);
        if (source) prepared.set(ref.sourceId, source);
      } catch {
        // 单个源不可用时跳过该层；其它可见层仍按原计划准备。
      }
    }
    return prepared;
  }

  getDuration(): number {
    return this.document?.duration ?? 0;
  }

  getTime(): number {
    return this.playing ? this.clock.now() : this.latest;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  async play(): Promise<void> {
    if (this.disposed || this.playing || this.playRequested || !this.document) return;
    if (this.latest >= this.getDuration() - this.frameDuration() / 2) this.latest = 0;
    this.playRequested = true;
    this.stats.increment("engine.play");
    this.cancelPreRoll();
    this.cancelAnchorSampling();
    const token = ++this.playToken;
    const session = ++this.sessionId;
    const started = await this.clock.start(this.latest, session);
    // clock.start 等待音频 resume 期间用户可能 pause/stop/seek；旧启动不得
    // 越过这些指令把引擎重新置为播放态。
    if (
      !started
      || this.disposed
      || !this.document
      || token !== this.playToken
      || session !== this.sessionId
    ) {
      if (token === this.playToken) this.playRequested = false;
      return;
    }
    this.playing = true;
    this.resetVisualPump();
    this.scheduler.setPlaying(true);
    // 音频排程只登记源引用，不预取音频字节，不阻塞画面起播；准备完成后按当前
    // 时钟起排，起排锚点与 MasterClock 使用同一时间映射，不会产生音画偏移。
    const document = this.document;
    const audioRefs = document.audioClips();
    const timelineKey = audioTimelineKeyOf(audioRefs);
    const gainKey = audioGainKeyOf(audioRefs);
    void this.audio.prepare(this.resolveAudioClips(audioRefs)).then(() => {
      if (this.disposed || !this.playing || this.document !== document) return;
      // 准备期间可能已 seek：按当前时钟与最新 session 起排，而不是用过期的起播时间。
      this.appliedAudioTimelineKey = timelineKey;
      this.appliedAudioGainKey = gainKey;
      void this.audio.start(this.clock.now(), this.sessionId);
    });
    this.tick();
  }

  pause(): void {
    this.cancelPendingPlay();
    if (!this.playing) return;
    this.stats.increment("engine.pause");
    this.cancelPreRoll();
    const time = this.haltPlayback();
    this.sink.setPlayhead(time);
    this.updatePinnedSources();
    this.scheduleAnchorSampling();
    logMediaStats(this.getMediaStats(), "pause");
    void this.renderExact(time);
    this.schedulePreRoll();
  }

  stop(): void {
    this.cancelPendingPlay();
    this.stats.increment("engine.stop");
    this.cancelPreRoll();
    this.scrubbing = false;
    this.stopPlayback();
    this.updatePinnedSources();
    this.scheduleAnchorSampling();
    logMediaStats(this.getMediaStats(), "stop");
    this.sink.onSessionChange?.("end");
  }

  async seek(time: number): Promise<void> {
    if (this.disposed) return;
    this.stats.increment("engine.seek");
    this.cancelPreRoll();
    // seek 取代尚未提交的 play；若用户此前已请求播放，则在定位完成后按新
    // 位置重新启动，而不是让旧启动在稍后把播放头拉回旧时间。
    const resumePlayback = this.playRequested || this.playing;
    this.cancelPendingPlay();
    const resumeToken = this.playToken;
    const target = this.sanitizeTime(time);
    this.latest = target;
    this.sessionId += 1;
    const session = this.sessionId;
    this.audio.seek(target, session);
    this.sink.setPlayhead(target);
    this.resetVisualPump();
    this.scrubToken += 1;
    if (this.playing) {
      const started = await this.clock.start(target, session);
      if (this.disposed || !started || session !== this.sessionId) return;
      this.scheduler.setPlaying(true);
      void this.audio.start(target, session);
    }
    await this.renderExact(target);
    this.lastRequestedFrame = this.frameIndexOf(target);
    this.updatePinnedSources();
    this.scheduleAnchorSampling();
    this.schedulePreRoll();
    if (
      resumePlayback
      && !this.playing
      && this.playToken === resumeToken
      && !this.disposed
    ) {
      void this.play();
    }
  }

  /**
   * 键盘逐帧步进：暂停态走 scheduler 的连续 step 序列；播放态先按现有
   * seek 语义暂停，再执行精确步进。单次点按仍是 exact，不降级为 scrub。
   */
  async step(time: number): Promise<void> {
    if (this.disposed) return;
    this.stats.increment("engine.step");
    const previous = this.latest;
    // 只清 settle 预滚；连续步进的方向预填由下一个目标继续驱动。
    this.clearPreRoll();
    if (this.playing) {
      this.haltPlayback();
      this.sink.setPlayhead(this.latest);
    }
    const target = this.sanitizeTime(time);
    const token = ++this.scrubToken;
    this.latest = target;
    this.updateStepDirection(previous, target);
    this.sessionId += 1;
    this.audio.seek(target, this.sessionId);
    this.sink.setPlayhead(target);
    this.resetVisualPump();
    const preview = await this.toTargetsAt(target, "exact");
    if (!preview || this.disposed || token !== this.scrubToken) return;
    await this.scheduler.stepSeek(preview);
    if (this.disposed || token !== this.scrubToken) return;
    // 目标构建完成后源句柄才齐全；目标未变也允许补一次规划。
    this.updateDirectionPrefill(target);
    this.lastRequestedFrame = this.frameIndexOf(target);
    this.updatePinnedSources();
    this.scheduleAnchorSampling();
    this.schedulePreRoll();
  }

  async beginScrub(time: number): Promise<void> {
    if (this.disposed) return;
    this.scrubbing = true;
    this.cancelPreRoll();
    this.cancelAnchorSampling();
    this.haltPlayback();
    const target = this.sanitizeTime(time);
    const token = ++this.scrubToken;
    this.latest = target;
    this.sessionId += 1;
    this.audio.pause();
    this.updatePinnedSources();
    this.sink.onSessionChange?.("begin");
    this.sink.setPlayhead(target);
    // 会话同步进入：首个 move 可能早于 toTargetsAt 完成，先建立拖动状态，
    // 目标构建完成且期间没有更新的指针位置时再补首个目标。
    this.scheduler.beginScrub();
    const preview = await this.toTargetsAt(target, "scrub");
    if (!preview || token !== this.scrubToken || this.disposed) return;
    this.scheduler.updateScrub(preview);
  }

  async updateScrub(time: number): Promise<void> {
    if (this.disposed) return;
    const target = this.sanitizeTime(time);
    const token = ++this.scrubToken;
    this.latest = target;
    // 目标先于图层构建更新在途预填，避免块继续停在旧目标后方。
    this.updateDirectionPrefill(target);
    this.sink.setPlayhead(target);
    const preview = await this.toTargetsAt(target, "scrub");
    if (!preview || token !== this.scrubToken || this.disposed) return;
    this.scheduler.updateScrub(preview);
    this.updateDirectionPrefill(target);
  }

  async endScrub(time: number): Promise<void> {
    if (this.disposed) return;
    // 松手立即停止方向预填，交给 exact settle 与 settle 预滚。
    this.cancelPreRoll();
    const target = this.sanitizeTime(time);
    const token = ++this.scrubToken;
    this.latest = target;
    const preview = await this.toTargetsAt(target, "exact");
    if (preview && token === this.scrubToken) await this.scheduler.endScrub(preview);
    this.scrubbing = false;
    this.updatePinnedSources();
    this.scheduleAnchorSampling();
    this.schedulePreRoll();
    void this.runAudioPreload();
    this.sink.onSessionChange?.("commit");
  }

  cancelScrub(): void {
    this.cancelPreRoll();
    this.scrubToken += 1;
    this.scrubbing = false;
    this.scheduler.cancelScrub();
    this.updatePinnedSources();
    this.scheduleAnchorSampling();
    this.schedulePreRoll();
    void this.runAudioPreload();
    this.sink.onSessionChange?.("cancel");
    this.sink.setPlayhead(this.latest);
  }

  setMasterGain(value: number): void {
    this.audio.setMasterGain(value);
  }

  /**
   * 音量线拖动预览：按事件 id（轨道 + 片段）更新排程增益，
   * 不重建文档、源或音频排程；`gain` 为换算后的绝对线性增益（最大 10）。
   */
  previewClipGain(trackId: string, clipId: string, gain: number): void {
    this.audio.previewGain(audioEventId(trackId, clipId), gain);
  }

  clearClipGainPreview(trackId: string, clipId: string): void {
    this.audio.clearGainPreview(audioEventId(trackId, clipId));
  }

  /**
   * 空闲预加载音频 DSP（Worklet/WASM）。拖动期间推迟：拖动路径本身不触发
   * 解码、DSP 或模块加载，预加载在松手后再执行。
   */
  requestAudioPreload(): void {
    if (this.disposed) return;
    this.audioPreloadRequested = true;
    void this.runAudioPreload();
  }

  private async runAudioPreload(): Promise<void> {
    if (
      !this.audioPreloadRequested
      || this.audioPreloadRunning
      || this.scrubbing
      || this.disposed
    ) {
      return;
    }
    if (!this.audio.preload) {
      this.audioPreloadRequested = false;
      return;
    }
    this.audioPreloadRunning = true;
    try {
      await this.audio.preload();
    } catch {
      this.stats.increment("engine.audioPreloadFailed");
    } finally {
      this.audioPreloadRunning = false;
      this.audioPreloadRequested = false;
    }
  }

  /** 画布 backing 重建后重绘当前帧；不改变 transport 状态。 */
  redraw(): void {
    if (this.disposed) return;
    // 画布 backing 可能已变化；旧几何的预填不得继续写入。
    this.cancelPreRoll();
    const time = this.getTime();
    this.resetVisualPump();
    if (this.playing) {
      this.requestPlaybackFrame(time);
    } else {
      void this.renderExact(time);
      this.schedulePreRoll();
    }
  }

  /** 开发期统计快照；包含 anchor 驻留量的实际记账结果。 */
  getMediaStats(): MediaStatsSnapshot {
    return {
      ...this.stats.snapshot(),
      "memory.anchorBytes": this.anchorStore.byteLength,
      "memory.anchorFrames": this.anchorStore.size,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stats.increment("engine.dispose");
    // 先取快照再释放 anchor，dispose 日志才包含实际驻留量。
    const snapshot = this.getMediaStats();
    this.cancelPreRoll();
    this.cancelAnchorSampling();
    this.stopPlayback();
    this.scheduler.dispose();
    if (this.ownsAudio) this.audio.dispose();
    this.pool.dispose();
    if (this.ownsAnchorPool) this.anchorPool.dispose();
    if (this.ownsAnchorStore) this.anchorStore.dispose();
    this.sourceStore.dispose();
    logMediaStats(snapshot, "dispose");
  }

  /** 撤销尚未提交的 play（音频 resume 等待中）；不改变已提交的播放状态。 */
  private cancelPendingPlay(): void {
    this.playToken += 1;
    this.playRequested = false;
    this.clock.cancelStart();
  }

  private stopPlayback(): void {
    this.cancelPendingPlay();
    this.playing = false;
    this.visualTarget = null;
    this.clearRaf();
    this.scheduler.setPlaying(false);
    this.audio.stop();
    this.clock.stop();
  }

  private haltPlayback(): number {
    this.cancelPendingPlay();
    const time = this.playing ? this.clock.pause() : this.latest;
    this.playing = false;
    this.latest = time;
    this.visualTarget = null;
    this.clearRaf();
    this.scheduler.setPlaying(false);
    this.audio.pause();
    return time;
  }

  private clearRaf(): void {
    if (this.raf === null) return;
    this.cancelSchedule(this.raf);
    this.raf = null;
  }

  private resetVisualPump(): void {
    this.visualTarget = null;
    this.lastRequestedFrame = -1;
  }

  /**
   * UI 驱动的定位入口只清洗非法值，不按文档合成时长二次钳制：
   * 可寻址上界由 `TimelineEditor` 按有效跨度负责（model-revision 1.12）。
   */
  private sanitizeTime(time: number): number {
    if (!Number.isFinite(time)) return 0;
    return Math.max(0, time);
  }

  private fps(): number {
    return this.document?.fps ?? FALLBACK_FPS;
  }

  private frameDuration(): number {
    return 1 / this.fps();
  }

  private frameIndexOf(time: number): number {
    return Math.floor(time * this.fps() + 1e-9);
  }

  private tick(): void {
    if (!this.playing || this.disposed) return;
    const duration = this.getDuration();
    const time = this.clock.now();
    if (time >= duration) {
      this.playing = false;
      this.playRequested = false;
      this.visualTarget = null;
      this.clearRaf();
      this.scheduler.setPlaying(false);
      this.audio.pause();
      this.latest = duration;
      this.sink.setPlayhead(duration);
      this.sink.onSessionChange?.("end");
      return;
    }
    this.latest = time;
    this.sink.setPlayhead(time);
    this.requestPlaybackFrame(time);
    if (time - this.pinnedAt >= PIN_REFRESH_SECONDS) this.updatePinnedSources();
    this.raf = this.schedule(() => this.tick());
  }

  private requestPlaybackFrame(time: number): void {
    this.visualTarget = time;
    if (this.visualBusy) return;
    void this.drainPlaybackFrames();
  }

  private async drainPlaybackFrames(): Promise<void> {
    if (this.visualBusy) return;
    this.visualBusy = true;
    try {
      while (this.playing && this.visualTarget !== null) {
        const time = this.visualTarget;
        this.visualTarget = null;
        const frame = this.frameIndexOf(time);
        if (frame === this.lastRequestedFrame) continue;
        this.lastRequestedFrame = frame;
        await this.renderPlaybackFrame(time);
      }
    } finally {
      this.visualBusy = false;
      if (this.playing && this.visualTarget !== null) void this.drainPlaybackFrames();
    }
  }

  private async renderPlaybackFrame(time: number): Promise<boolean> {
    if (!this.playing) return false;
    const preview = await this.toTargetsAt(time, "exact");
    if (!preview || !this.playing) return false;
    return this.scheduler.playbackFrame(preview);
  }

  private async renderExact(time: number): Promise<void> {
    const preview = await this.toTargetsAt(time, "exact");
    if (!preview) return;
    await this.scheduler.seek(preview);
  }

  /**
   * 同一时间点的全部可见视频轨，按底 → 顶绘制顺序交给 scheduler。
   * 没有可见片段时返回空图层请求，由 present 清成黑底，避免残留上一帧。
   */
  private async toTargetsAt(
    time: number,
    quality: "scrub" | "exact",
  ): Promise<PreviewTarget | null> {
    const refs = this.document?.visualAt(time) ?? [];
    const textRefs = this.document?.textAt?.(time) ?? [];
    const preview = this.previewLimits();
    // 采样先于渲染：混合容量按本目标全部视觉/文本图层与瞬态覆盖计算。
    const hasBlendLayer = (this.getTransientBlendLayer?.() ?? false)
      || refs.some((ref) => ref.blendMode !== "normal")
      || textRefs.some((ref) => ref.blendMode !== "normal");
    const layers: PreviewLayerTarget[] = [];
    for (const ref of refs) {
      let source: MediaSourceHandle | null = null;
      try {
        source = await this.ensureSource(ref);
      } catch {
        // 单个素材取用失败不阻断其它图层；失败层直接缺失。
        source = null;
      }
      if (!source) continue;
      const sample = this.sampleSizeOf(ref, preview, hasBlendLayer);
      layers.push({
        source,
        sourceTime: ref.kind === "image" ? 0 : ref.sourceTime,
        clipId: ref.clipId,
        trackId: ref.trackId,
        trackIndex: ref.trackIndex,
        displayWidth: ref.displayWidth,
        displayHeight: ref.displayHeight,
        transform: ref.transform,
        opacity: ref.opacity,
        blendMode: ref.blendMode,
        sampleWidth: sample?.width,
        sampleHeight: sample?.height,
      });
    }
    const maxBitmapEdge = this.getTextureCapabilities?.()?.maxTextureSize;
    const textLayers = (await Promise.all(textRefs.map(async (ref): Promise<PreviewTextLayerTarget | null> => {
      const raster = await rasterizeTimelineText({
        text: ref.text,
        style: ref.style,
        ...(ref.ranges ? { ranges: ref.ranges } : {}),
        ...(ref.boxWidth !== undefined ? { boxWidth: ref.boxWidth } : {}),
        ...(ref.boxHeight !== undefined ? { boxHeight: ref.boxHeight } : {}),
        documentWidth: ref.documentWidth,
        documentHeight: ref.documentHeight,
        ...(maxBitmapEdge ? { maxBitmapEdge } : {}),
      });
      if (!raster) return null;
      return {
        clipId: ref.clipId,
        trackId: ref.trackId,
        trackIndex: ref.trackIndex,
        raster,
        transform: ref.transform,
        opacity: ref.opacity,
        blendMode: ref.blendMode,
      };
    }))).filter((layer): layer is PreviewTextLayerTarget => layer !== null);
    return {
      time,
      // 图片/文本内容与时间无关，拖动期间同一素材只解码一次。
      frame: refs.every((ref) => ref.kind === "image") ? 0 : this.frameIndexOf(time),
      layers,
      textLayers,
      quality,
      previewMaxWidth: preview.width,
      previewMaxHeight: preview.height,
    };
  }

  private previewLimits(): { readonly width?: number; readonly height?: number } {
    const preview = this.getPreviewSize?.();
    return {
      width: preview && preview.width > 0 ? Math.round(preview.width) : undefined,
      height: preview && preview.height > 0 ? Math.round(preview.height) : undefined,
    };
  }

  /**
   * 单层解码采样：源显示尺寸 contain 到预览 backing 得到基础矩形，
   * 再乘 max(1, scaleX, scaleY)，不超过源分辨率（spec §2.10）。
   */
  private sampleSizeOf(
    ref: VisualFrameRef,
    preview: { readonly width?: number; readonly height?: number },
    hasBlendLayer: boolean,
  ): { width: number; height: number } | null {
    const document = this.document;
    if (!document?.width || !document.height || !preview.width || !preview.height) return null;
    const base = containRect(preview.width, preview.height, ref.displayWidth, ref.displayHeight);
    if (base.width <= 0 || base.height <= 0) return null;
    const sample = visualSamplingSize(
      base,
      ref.displayWidth,
      ref.displayHeight,
      ref.transform.scaleX,
      ref.transform.scaleY,
    );
    const capabilities = this.getTextureCapabilities?.();
    if (!capabilities) return sample;
    return capVisualSamplingSize(sample, {
      maxBytes: sourceTextureBudgetBytes({
        backingWidth: preview.width,
        backingHeight: preview.height,
        hasBlendLayer,
      }),
      maxEdge: capabilities.maxTextureSize,
    });
  }

  private async ensureSource(
    ref: VisualFrameRef,
    sources: Map<string, MediaSourceHandle> = this.sources,
  ): Promise<MediaSourceHandle | null> {
    const existing = sources.get(ref.sourceId);
    if (existing) return existing;
    const key = sourceKeyOf(ref.kind, ref.src);
    const resolved = await this.sourceStore.acquire(key);
    // 远端源鉴权失效时由 Worker 错误码触发一次强制重描述（规则 1.5）；
    // 本地 Blob 不存在签名轮换，不注册刷新。
    const handle = this.pool.register(
      resolved,
      resolved.type === "url"
        ? { refresh: () => this.sourceStore.acquire(key, { forceRefresh: true }) }
        : {},
    );
    sources.set(ref.sourceId, handle);
    if (handle.kind === "video") this.anchorHandles.set(handle.id, handle);
    return handle;
  }

  /** 近播放头素材 pin 住，避免长项目里被其它源挤出内存缓存。 */
  private updatePinnedSources(): void {
    const document = this.document;
    if (!document?.sourceRefsNear) return;
    const time = this.getTime();
    this.pinnedAt = time;
    const refs = document.sourceRefsNear(time, PIN_WINDOW_SECONDS);
    this.sourceStore.setPinned(refs.map((ref) => sourceKeyOf(ref.kind, ref.src)));
    this.stats.increment("source.pinUpdate");
  }

  /**
   * anchor 需求：精确帧迟到且附近没有可用 anchor 时登记。
   * 同一源只保留最新位置；在途窗口覆盖该位置时不重复登记。
   */
  private requestAnchorSampling(handle: MediaSourceHandle, sourceTime: number): void {
    if (
      !this.anchorSamplingEnabled
      || this.disposed
      || this.anchorDisabled.has(handle.id)
      || !(Number.isFinite(sourceTime) && sourceTime >= 0)
    ) {
      return;
    }
    const sampling = this.anchorSamplingNow;
    if (
      sampling?.handle.id === handle.id
      && Math.abs(sampling.time - sourceTime) <= ANCHOR_WINDOW_SECONDS
    ) {
      return;
    }
    this.anchorDemands.set(handle.id, sourceTime);
    this.scheduleAnchorSampling();
  }

  /**
   * 空闲时采样一个待处理 anchor 窗口。播放/拖动期间不采样也不轮询计时器；
   * 暂停、停止、定位、步进、文档替换与拖动结束都会重新调度保留的需求。
   */
  private scheduleAnchorSampling(delayMs = ANCHOR_SAMPLE_DELAY_MS): void {
    if (
      !this.anchorSamplingEnabled
      || this.disposed
      || this.anchorTimer !== null
      || this.anchorSamplingNow
      || this.playing
      || this.scrubbing
    ) {
      return;
    }
    if (this.nextAnchorDemand() === null) return;
    this.anchorTimer = setTimeout(() => {
      this.anchorTimer = null;
      if (this.disposed || this.playing || this.scrubbing) return;
      const demand = this.nextAnchorDemand();
      if (demand) void this.runAnchorSampling(demand.handle, demand.time);
    }, Math.max(0, delayMs));
  }

  private nextAnchorDemand(): { handle: MediaSourceHandle; time: number } | null {
    for (const [id, time] of this.anchorDemands) {
      const handle = this.anchorHandles.get(id);
      if (!handle) {
        this.anchorDemands.delete(id);
        continue;
      }
      return { handle, time };
    }
    return null;
  }

  /**
   * 只采样当前播放头附近一个连续窗口（±15s、1s 间距）。窗口内可顺序解码，
   * 读取量随窗口长度而不是源时长增长；窗口外的 anchor 本来也超出 2s 质量门限。
   */
  private async runAnchorSampling(handle: MediaSourceHandle, time: number): Promise<void> {
    this.anchorSamplingNow = { handle, time };
    const controller = new AbortController();
    this.anchorAbort = controller;
    this.stats.increment("anchor.start");
    let outcome: "success" | "empty" | "error" | "cancelled" = "error";
    try {
      const anchors = await this.anchorPool.sampleAnchors(handle, {
        sessionId: 1,
        startTime: Math.max(0, time - ANCHOR_WINDOW_SECONDS),
        endTime: time + ANCHOR_WINDOW_SECONDS,
        maxAnchors: ANCHOR_WINDOW_MAX_FRAMES,
        maxWidth: ANCHOR_MAX_WIDTH,
        minSpacing: ANCHOR_WINDOW_MIN_SPACING,
        signal: controller.signal,
      });
      if (this.disposed) {
        for (const anchor of anchors) anchor.bitmap.close();
        outcome = "cancelled";
        return;
      }
      if (anchors.length > 0) {
        this.anchorStore.add(handle.id, anchors);
        this.stats.increment("anchor.frames", anchors.length);
        outcome = "success";
      } else {
        outcome = "empty";
      }
    } catch {
      outcome = controller.signal.aborted ? "cancelled" : "error";
    } finally {
      if (outcome === "success") {
        this.anchorAttempts.delete(handle.id);
        if (this.anchorDemands.get(handle.id) === time) this.anchorDemands.delete(handle.id);
      } else if (outcome === "error" || outcome === "empty") {
        const attempts = (this.anchorAttempts.get(handle.id) ?? 0) + 1;
        this.anchorAttempts.set(handle.id, attempts);
        this.stats.increment("anchor.failed");
        if (attempts >= ANCHOR_MAX_ATTEMPTS) {
          // 同一源连续失败后本会话禁用采样，避免无限重试。
          this.anchorDisabled.add(handle.id);
          this.stats.increment("anchor.disabled");
          if (this.anchorDemands.get(handle.id) === time) this.anchorDemands.delete(handle.id);
        }
      }
      // 取消（播放/拖动抢占）保留需求，空闲后按同一位置重试
      if (this.anchorAbort === controller) this.anchorAbort = null;
      this.anchorSamplingNow = null;
      if (!this.disposed && !this.playing && !this.scrubbing) {
        this.scheduleAnchorSampling(ANCHOR_RETRY_DELAY_MS);
      }
    }
  }

  private cancelAnchorSampling(): void {
    if (this.anchorTimer !== null) {
      clearTimeout(this.anchorTimer);
      this.anchorTimer = null;
    }
    this.anchorAbort?.abort();
    this.anchorAbort = null;
  }

  /**
   * 暂停/定位/步进稳定后预滚可见视频层的播放头前窗口。
   * 连续输入会重置延迟；播放、拖动、定位、步进或文档变化立即取消。
   * 连续 ← 停止输入后由这里的定时器把方向预填交接给 settle 预滚。
   */
  private schedulePreRoll(delay = PRE_ROLL_DELAY_MS): void {
    this.clearPreRoll();
    if (this.disposed || this.playing || this.scrubbing || !this.document) return;
    this.preRollTimer = setTimeout(() => {
      this.preRollTimer = null;
      this.cancelDirectionPrefill();
      void this.runPreRoll();
    }, Math.max(0, delay));
  }

  /** 页面隐藏/关闭、文档替换、定位、播放：settle 预滚与方向预填一起停。 */
  cancelPreRoll(): void {
    this.clearPreRoll();
    this.cancelDirectionPrefill();
  }

  private clearPreRoll(): void {
    if (this.preRollTimer !== null) {
      clearTimeout(this.preRollTimer);
      this.preRollTimer = null;
    }
    this.preRollAbort?.abort();
    this.preRollAbort = null;
  }

  private handleScrubDirection(direction: -1 | 1, target: PreviewTarget): void {
    if (direction < 0) this.startDirectionPrefill(target.time);
    else this.cancelDirectionPrefill();
  }

  /** 连续 ← 的方向由相邻 step 目标决定；只有目标更早才启动方向预填。 */
  private updateStepDirection(previous: number, target: number): void {
    const delta = target - previous;
    const frame = this.frameDuration();
    if (delta < -frame / 2) this.startDirectionPrefill(target);
    else if (delta > frame / 2) this.cancelDirectionPrefill();
  }

  private startDirectionPrefill(time: number): void {
    if (this.disposed) return;
    if (this.prefillDirection === -1) {
      this.updateDirectionPrefill(time);
      return;
    }
    this.prefillDirection = -1;
    this.prefillEpoch += 1;
    this.prefillCoverage.clear();
    this.prefillBlocked.clear();
    this.prefillTarget = time;
    this.scheduleDirectionPrefill();
  }

  private updateDirectionPrefill(time: number): void {
    if (this.disposed || this.prefillDirection !== -1) return;
    // 在途块继续完成：它覆盖的正是指针接下来要用的更早帧；
    // 完成后再按连续覆盖与低水位决定是否排下一块，避免快速后退时反复取消。
    this.prefillTarget = time;
    this.scheduleDirectionPrefill();
  }

  private scheduleDirectionPrefill(): void {
    if (
      this.disposed
      || this.prefillTimer !== null
      || this.prefillRunning
      || this.prefillDirection !== -1
      || this.prefillTarget === null
    ) {
      return;
    }
    if (!this.directionPrefillNeeded(this.prefillTarget)) return;
    this.prefillTimer = setTimeout(() => {
      this.prefillTimer = null;
      void this.runDirectionPrefill();
    }, 0);
  }

  /**
   * 当前目标更早方向的连续覆盖是否低于低水位。覆盖按块完成时的
   * 源时间锚点与 cachedSeconds 记录；源跳变/未覆盖也视为需要预填。
   */
  private directionPrefillNeeded(time: number): boolean {
    const tasks = this.collectPrefetchTasks(time, PREFILL_MAX_WINDOW_SECONDS);
    for (const task of tasks) {
      if (this.prefillBlocked.has(task.handle.id)) continue;
      const records = this.prefillCoverage.get(task.handle.id);
      if (!records || records.length === 0) return true;
      for (let index = 0; index < task.windows.length; index += 1) {
        const window = task.windows[index]!;
        const record = records[Math.min(index, records.length - 1)];
        if (!record) return true;
        const lowWater = Math.max(
          MIN_PREFILL_LOW_WATER_SECONDS,
          PREFILL_LOW_WATER_RATIO * record.blockSeconds,
        );
        const coveredFrom = record.anchor - record.cachedSeconds;
        const remaining = window.sourceTime - coveredFrom;
        // 源起点把窗口裁短后整个可用前缀都已覆盖：更早没有可回填的帧。
        if (
          record.complete
          && record.anchor <= record.blockSeconds + 1e-6
          && window.sourceTime >= -1e-6
          && window.sourceTime <= record.anchor + 1e-6
        ) {
          continue;
        }
        if (window.sourceTime > record.anchor + 1e-6 || remaining < lowWater) return true;
      }
    }
    return false;
  }

  private cancelDirectionPrefill(): void {
    this.prefillEpoch += 1;
    this.prefillDirection = 0;
    this.prefillTarget = null;
    this.prefillCoverage.clear();
    this.prefillBlocked.clear();
    if (this.prefillTimer !== null) {
      clearTimeout(this.prefillTimer);
      this.prefillTimer = null;
    }
    this.prefillAbort?.abort();
    this.prefillAbort = null;
  }

  private async runDirectionPrefill(): Promise<void> {
    if (this.disposed || this.playing || this.prefillDirection !== -1) return;
    const target = this.prefillTarget;
    if (target === null) return;
    const tasks = this.collectPrefetchTasks(target, PREFILL_MAX_WINDOW_SECONDS)
      .filter((task) => !this.prefillBlocked.has(task.handle.id));
    if (tasks.length === 0) return;
    this.prefillRunning = true;
    const epoch = this.prefillEpoch;
    const controller = new AbortController();
    this.prefillAbort = controller;
    const sessionId = this.scheduler.currentSessionId;
    const preview = this.previewLimits();
    // 多源均分块预算；并发仍受全局 2 个预填任务上限约束。
    const budgetRatio = PREFILL_BUDGET_RATIO / Math.max(1, tasks.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (!controller.signal.aborted) {
        const task = tasks[next];
        next += 1;
        if (!task) return;
        try {
          const result = await this.pool.prefetchWindow(task.handle, {
            sessionId,
            windows: task.windows,
            signal: controller.signal,
            intent: "direction",
            blockBudgetRatio: budgetRatio,
            previewMaxWidth: task.sample?.width ?? preview.width,
            previewMaxHeight: task.sample?.height ?? preview.height,
          });
          if (this.prefillEpoch !== epoch || this.prefillDirection !== -1) return;
          if (result.capacityMiss || result.stale) {
            this.prefillBlocked.add(task.handle.id);
            this.prefillCoverage.delete(task.handle.id);
            continue;
          }
          const cachedSeconds = result.cachedSeconds ?? 0;
          const blockSeconds = result.blockSeconds ?? 0;
          this.prefillCoverage.set(task.handle.id, task.windows.map((window) => ({
            anchor: window.sourceTime,
            cachedSeconds,
            blockSeconds,
            complete: result.skipped === true || (
              blockSeconds > 0
              && cachedSeconds + 1e-6 >= Math.min(
                blockSeconds,
                Math.max(0, window.sourceTime),
              )
            ),
          })));
        } catch {
          if (!controller.signal.aborted) {
            this.stats.increment("prefill.failed");
            if (this.prefillEpoch === epoch) this.prefillBlocked.add(task.handle.id);
          }
        }
      }
    };
    try {
      await Promise.all(
        Array.from({ length: Math.min(PREFILL_CONCURRENCY, tasks.length) }, () => worker()),
      );
    } finally {
      this.prefillRunning = false;
      if (this.prefillAbort === controller) this.prefillAbort = null;
      // 只有目标在块执行期间继续后退才立即续块；目标未移动时等下一次输入，
      // 避免容量受限时在低水位上无进展地连续重排。
      if (
        !this.disposed
        && this.prefillDirection === -1
        && this.prefillTarget !== null
        && this.prefillTarget !== target
      ) {
        this.scheduleDirectionPrefill();
      }
    }
  }

  /** 同一源在多个图层出现时合并成一个请求，按源时间窗口去重。 */
  private collectPrefetchTasks(
    time: number,
    before: number,
  ): {
    handle: MediaSourceHandle;
    windows: PrefetchWindow[];
    sample?: { width: number; height: number };
  }[] {
    const document = this.document;
    if (!document) return [];
    const preview = this.previewLimits();
    const refs = document.visualAt(time);
    const textRefs = document.textAt?.(time) ?? [];
    // 预滚样本同样按本时刻全部图层的混合状态与瞬态覆盖计算容量。
    const hasBlendLayer = (this.getTransientBlendLayer?.() ?? false)
      || refs.some((ref) => ref.blendMode !== "normal")
      || textRefs.some((ref) => ref.blendMode !== "normal");
    const handles = new Map<string, MediaSourceHandle>();
    const windows = new Map<string, Map<string, PrefetchWindow>>();
    const samples = new Map<string, { width: number; height: number }>();
    for (const ref of refs) {
      if (ref.kind !== "video") continue;
      const handle = this.sources.get(ref.sourceId);
      if (!handle || handle.kind !== "video") continue;
      handles.set(handle.id, handle);
      const byTime = windows.get(handle.id) ?? new Map<string, PrefetchWindow>();
      byTime.set(ref.sourceTime.toFixed(4), {
        sourceTime: ref.sourceTime,
        before,
      });
      windows.set(handle.id, byTime);
      const sample = this.sampleSizeOf(ref, preview, hasBlendLayer);
      if (sample) {
        const current = samples.get(handle.id);
        samples.set(handle.id, current
          ? {
              width: Math.max(current.width, sample.width),
              height: Math.max(current.height, sample.height),
            }
          : sample);
      }
    }
    return [...handles.values()].map((handle) => ({
      handle,
      windows: [...(windows.get(handle.id)?.values() ?? [])],
      sample: samples.get(handle.id),
    }));
  }

  private async runPreRoll(): Promise<void> {
    if (this.disposed || this.playing || this.scrubbing) return;
    const tasks = this.collectPrefetchTasks(this.latest, PREFILL_MAX_WINDOW_SECONDS);
    if (tasks.length === 0) return;
    const controller = new AbortController();
    this.preRollAbort = controller;
    const sessionId = this.scheduler.currentSessionId;
    const preview = this.previewLimits();
    const budgetRatio = PREFILL_BUDGET_RATIO / Math.max(1, tasks.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (!controller.signal.aborted) {
        const task = tasks[next];
        next += 1;
        if (!task) return;
        try {
          await this.pool.prefetchWindow(task.handle, {
            sessionId,
            windows: task.windows,
            signal: controller.signal,
            intent: "preroll",
            blockBudgetRatio: budgetRatio,
            previewMaxWidth: task.sample?.width ?? preview.width,
            previewMaxHeight: task.sample?.height ?? preview.height,
          });
        } catch {
          if (!controller.signal.aborted) this.stats.increment("preview.preRoll.failed");
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(PREFILL_CONCURRENCY, tasks.length) }, () => worker()),
    );
    if (this.preRollAbort === controller) this.preRollAbort = null;
  }

  /**
   * 音频事件引用 → 排程片段：只带源引用，不解析地址、不读取字节（规则 3.1–3.2）。
   * 源在片段进入 lookahead 窗口后由 `AudioScheduler` 通过 `SourceProvider` 获取。
   */
  private resolveAudioClips(
    refs: readonly AudioFrameRef[],
  ): ScheduledAudioClip[] {
    return refs.map((clip) => ({
      id: clip.id,
      sourceId: clip.sourceId,
      source: { kind: clip.kind, src: clip.src },
      timelineStart: clip.timelineStart,
      timelineEnd: clip.timelineEnd,
      sourceStart: clip.sourceStart,
      rate: clip.rate,
      preservePitch: clip.preservePitch,
      gain: clip.gain,
      trackGain: clip.trackGain,
      muted: clip.muted,
      ...(clip.volumeKeyframes ? { volumeKeyframes: clip.volumeKeyframes } : {}),
    }));
  }
}
