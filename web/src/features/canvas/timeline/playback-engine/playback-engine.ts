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
import type {
  MediaSessionSource,
  MediaSourceHandle,
  MediaSourceVariant,
} from "../media-session";
import { MediaSessionPool } from "../media-session";
import { capVisualSamplingSize, containRect, visualSamplingSize } from "../preview/frame";
import {
  type PreviewLayerTarget,
  PreviewScheduler,
  type PreviewTarget,
  type PreviewTextLayerTarget,
} from "../preview/preview-scheduler";
import {
  type ResolvedTimelineSource,
  sourceKeyOf,
  SourceStore,
  type TimelineMediaKind,
} from "../source";
import {
  type ProxyEditSource,
  type ProxyMediaCache,
  type ProxyMediaDescriptor,
  type ProxyMediaStatusProvider,
  proxyMediaVariantOf,
} from "../source/proxy-media-cache";
import { rasterizeTimelineText } from "../text/text-rasterizer";
import { audioEventId, audioGainKeyOf, audioTimelineKeyOf } from "./document";
import { PlaybackSourceProvider } from "./playback-source-provider";
import type {
  AudioFrameRef,
  EditSourceState,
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
   * sink.present 收到的帧在下次 present 前保持有效；播放帧除外。
   */
  readonly retainPresentedFrames?: boolean;
  /** 与胶片条共享的按源代理状态；缺省时预览定位始终使用原源。 */
  readonly proxySources?: ProxyMediaStatusProvider;
  /** 编辑器级代理源缓存；缺省时即使有状态也不使用代理。 */
  readonly proxyCache?: ProxyMediaCache;
}

const FALLBACK_FPS = 30;
const PIN_WINDOW_SECONDS = 10;
const PIN_REFRESH_SECONDS = 1;
/** 预览代理请求窗口：当前播放头 + 前后 2s 内可见视频源，最多 4 个。 */
const PROXY_WINDOW_SECONDS = 2;
const PROXY_MAX_SOURCES = 4;
/** 播放代理请求窗口：向前预取 10s，最多 8 个源，尽量在跨源前完成生成/查询。 */
const PLAYBACK_PROXY_WINDOW_SECONDS = 10;
const PLAYBACK_PROXY_MAX_SOURCES = 8;

/** 代理请求窗口内的源引用（原源或代理变体都按时间线 sourceId 归类）。 */
interface ProxyWindowRef {
  readonly sourceId: string;
  readonly kind: TimelineMediaKind;
  readonly src: string;
}

interface ProxyRetainer {
  readonly preview: boolean;
  readonly release: () => void;
}

/** 引擎视觉源映射键：时间线源 + 变体；与 Worker 会话键使用同一变体语义。 */
function visualSourceKeyOf(
  sourceId: string,
  proxy: ProxyMediaDescriptor | null,
): string {
  return proxy ? `${sourceId}\u0000${proxyMediaVariantOf(proxy.url)}` : sourceId;
}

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
  private readonly getPreviewSize: (() => { readonly width: number; readonly height: number } | null) | undefined;
  private readonly getTextureCapabilities:
    (() => { readonly maxTextureSize: number } | null) | undefined;
  private readonly getTransientBlendLayer: (() => boolean) | undefined;
  private scrubbing = false;
  private audioPreloadRequested = false;
  private audioPreloadRunning = false;
  private pinnedAt = Number.NEGATIVE_INFINITY;
  private document: PlaybackEngineDocument | null = null;
  /** 视觉源句柄：key = timeline sourceId + 变体；原源与代理可同时存在。 */
  private sources = new Map<string, MediaSourceHandle>();
  private readonly proxySources: ProxyMediaStatusProvider | undefined;
  private readonly proxyCache: ProxyMediaCache | undefined;
  /** 音频排程的播放会话源提供者：与视觉共用同一份编辑源解析。 */
  private readonly playbackSourceProvider: PlaybackSourceProvider;
  /** 播放失败暂停已排队，避免同一次目标的多个失败回调重复暂停。 */
  private playbackFailurePauseQueued = false;
  /** 预览/播放请求窗口持有的状态查询释放函数，按原源 src 去重。 */
  private readonly proxyRetainers = new Map<string, ProxyRetainer>();
  /** 已注册代理句柄的变体 → 就绪描述；用于解码失败时清理该变体。 */
  private readonly proxyByVariant = new Map<string, ProxyMediaDescriptor>();
  /** 文档源 src → sourceId 与种类；编辑源校验代理时长覆盖与按种类分流时使用。 */
  private readonly sourceBySrc = new Map<string, {
    readonly sourceId: string;
    readonly kind: TimelineMediaKind;
  }>();
  /** 每个源当前注册的编辑源变体；手动降级/切回时释放旧变体会话。 */
  private readonly appliedEditSources = new Map<string, string>();
  /** 代理状态/手动降级变化订阅（编辑器挂载级状态层）。 */
  private readonly proxyChangeUnsubscribe: (() => void) | undefined;
  private proxyChangeQueued = false;
  /** 代理失败占位重绘已排队，避免同一次目标的多个失败层重复 seek。 */
  private proxyFallbackRenderQueued = false;
  /** 上次上报给编辑器的当前源状态签名；只有变化才回调。 */
  private lastEditSourceStateKey = "";
  private previewPresented = false;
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
    this.getPreviewSize = options.getPreviewSize;
    this.getTextureCapabilities = options.getTextureCapabilities;
    this.getTransientBlendLayer = options.getTransientBlendLayer;
    this.proxySources = options.proxySources;
    this.proxyCache = options.proxyCache;
    this.clock = options.clock ?? new TimelineMasterClock({
      getAudioClock: () => options.getAudioContext() as AudioClockProvider | null,
      now: options.now,
    });
    this.schedule = options.schedule ?? ((callback) => requestAnimationFrame(callback));
    this.cancelSchedule = options.cancelSchedule ?? ((handle) => cancelAnimationFrame(handle));
    this.scheduler = new PreviewScheduler({
      pool: options.pool,
      present: (frames, target, retained) => {
        const accepted = this.sink.present(
          frames.map((frame) => (
            frame ? { bitmap: frame.bitmap, sourceTime: frame.sourceTime } : null
          )),
          target,
          retained,
        );
        if (accepted !== false) {
          this.previewPresented = true;
          this.syncProxyWindow();
        }
        return accepted;
      },
      onLayerError: (layer) => this.handleProxyLayerError(layer),
      stats: this.stats,
      schedule: this.schedule,
      cancelSchedule: this.cancelSchedule,
      retainPresented: options.retainPresentedFrames,
      onRetainedReleased: () => {
        this.sink.onRetainedReleased?.();
      },
    });
    this.playbackSourceProvider = new PlaybackSourceProvider({
      sourceStore: options.sourceStore,
      ...(options.proxyCache ? { proxyCache: options.proxyCache } : {}),
      stats: this.stats,
      sourceOf: (key) => this.editSourceOf(key.kind, key.src),
      onProxyFailure: (src, proxy) => this.failProxy(src, proxy),
      onUnavailable: (src) => this.handlePlaybackUnavailable(src),
    });
    this.audio = options.audioScheduler ?? new TimelineAudioScheduler({
      getContext: options.getAudioContext,
      // 音频源在排程窗口内按需获取；视频源与视觉共用同一份编辑源解析，
      // 不预取音频字节。
      sourceProvider: this.playbackSourceProvider,
      stats: this.stats,
      onSourceOpenFailure: (clip, reason) => this.handleAudioSourceOpenFailure(clip, reason),
    });
    this.ownsAudio = options.audioScheduler === undefined;
    this.proxyChangeUnsubscribe = options.proxySources?.subscribeChanges?.(
      () => this.queueProxySourcesChange(),
    );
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
    this.resetVisualPump();
    if (this.playing) {
      this.requestPlaybackFrame(this.clock.now());
      return;
    }
    void this.renderExact(this.latest);
  }

  private async refreshDocument(document: PlaybackEngineDocument): Promise<void> {
    const generation = ++this.documentGeneration;
    this.stats.increment("engine.document");
    // 文档/源版本变化：释放旧请求窗口与短代理读取，只保留仍属于本文档的
    // 代理 Blob 条目；编辑源由共享状态层按源给出，不需要固定变体计划。
    this.releaseProxyWindow();
    this.proxyCache?.cancelLoads();
    this.sourceBySrc.clear();
    for (const ref of document.sourceRefsNear?.(0, document.duration) ?? []) {
      this.sourceBySrc.set(ref.src, { sourceId: ref.sourceId, kind: ref.kind });
    }
    for (const span of document.visualSpans?.() ?? []) {
      if (!this.sourceBySrc.has(span.src)) {
        this.sourceBySrc.set(span.src, { sourceId: span.sourceId, kind: span.kind });
      }
    }
    // 音频与视觉互不依赖：音频刷新与视觉源准备并行进行。
    const audioTask = this.refreshAudio(document, generation);
    const retainedProxyKeys = this.documentVideoSourceKeys(document);
    if (retainedProxyKeys) this.proxyCache?.retainSources(retainedProxyKeys);
    this.proxyByVariant.clear();
    this.appliedEditSources.clear();
    for (const handle of this.sources.values()) this.pool.releaseSource(handle);
    this.sources.clear();
    // 文档替换属于数据钳制：按新文档时长收回播放头，与编辑器的数据钳制一致；
    // UI 驱动的 seek/scrub 不走这里，可寻址上界由编辑器按有效跨度负责（model-revision 1.12）。
    this.latest = Math.min(this.latest, document.duration);
    // 首帧门槛随文档替换重置：新文档的首帧上屏后才允许预热短代理（Spec 5.2）。
    this.previewPresented = false;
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
    // 打开/换文档即并行发起窗口内代理状态查询；未就绪源显示占位，不等待。
    this.syncProxyWindow();
    this.syncEditSourceState();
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
    // 只传源引用：音频字节在排程窗口内由 SourceProvider 获取（规则 3.1）。
    // 播放变体参与排程键：同一 sourceId 的代理/原源必须重建 sink。
    const clips = this.resolveAudioClips(refs);
    const timelineKey = this.audioScheduleKeyOf(refs, clips);
    const gainKey = audioGainKeyOf(refs);
    const timelineChanged = this.appliedAudioTimelineKey !== timelineKey;
    if (!timelineChanged && this.appliedAudioGainKey === gainKey) return;
    // 快速路径不递增文档代次：用独立序号保证并发刷新中只有最新一次落盘，
    // 避免较早的异步解析在较晚的刷新之后覆盖音频投影。
    const refreshSeq = ++this.audioRefreshSeq;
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
      const edit = this.editSourceOf(ref.kind, ref.src, ref.sourceId);
      const key = visualSourceKeyOf(
        ref.sourceId,
        edit.kind === "proxy" ? edit.proxy : null,
      );
      if (prepared.has(key)) continue;
      try {
        const source = await this.ensureSource(ref, prepared);
        if (source) prepared.set(key, source);
      } catch {
        // 单个源不可用时跳过该层；其它可见层仍按原编辑源准备。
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
    // 起播门控：当前播放头所在视觉/音频视频源必须已有编辑源（代理或手动降级），
    // 未就绪时不读原源、不启动时钟，由编辑器提示等待。
    if (!this.canConsumeAt(this.latest)) {
      this.stats.increment("playback.blocked.notReady");
      this.sink.onPlaybackBlocked?.("source-not-ready");
      this.syncEditSourceState();
      return;
    }
    this.playRequested = true;
    this.stats.increment("engine.play");
    // 播放窗口向前预取；不等待任何代理结果（规则 4.3）。
    this.syncProxyWindow();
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
    this.syncProxyWindow();
    this.syncEditSourceState();
    // 音频排程只登记源引用，不预取音频字节，不阻塞画面起播；准备完成后按当前
    // 时钟起排，起排锚点与 MasterClock 使用同一时间映射，不会产生音画偏移。
    const document = this.document;
    const audioRefs = document.audioClips();
    const audioClips = this.resolveAudioClips(audioRefs);
    const timelineKey = this.audioScheduleKeyOf(audioRefs, audioClips);
    const gainKey = audioGainKeyOf(audioRefs);
    void this.audio.prepare(audioClips).then(() => {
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
    const time = this.haltPlayback();
    this.sink.setPlayhead(time);
    this.sink.onSessionChange?.("end");
    this.syncProxyWindow();
    this.syncEditSourceState();
    this.updatePinnedSources();
    logMediaStats(this.getMediaStats(), "pause");
    void this.renderExact(time);
  }

  stop(): void {
    this.cancelPendingPlay();
    this.stats.increment("engine.stop");
    this.scrubbing = false;
    this.stopPlayback();
    this.updatePinnedSources();
    logMediaStats(this.getMediaStats(), "stop");
    this.sink.onSessionChange?.("end");
  }

  async seek(time: number): Promise<void> {
    if (this.disposed) return;
    this.stats.increment("engine.seek");
    // seek 取代尚未提交的 play；若用户此前已请求播放，则在定位完成后按新
    // 位置重新启动，而不是让旧启动在稍后把播放头拉回旧时间。
    const resumePlayback = this.playRequested || this.playing;
    this.cancelPendingPlay();
    const resumeToken = this.playToken;
    const target = this.sanitizeTime(time);
    this.latest = target;
    this.sessionId += 1;
    const session = this.sessionId;
    this.sink.setPlayhead(target);
    this.resetVisualPump();
    this.scrubToken += 1;
    this.syncProxyWindow();
    if (this.playing && !this.canConsumeAt(target)) {
      // 播放中跳到未就绪源：在目标位置暂停，不读原源，也不自动恢复播放。
      this.stats.increment("playback.blocked.notReady");
      this.pauseAt(target, "source-not-ready");
      this.lastRequestedFrame = this.frameIndexOf(target);
      return;
    }
    if (this.playing) {
      const audioRefs = this.document?.audioClips() ?? [];
      const clips = this.resolveAudioClips(audioRefs);
      await this.audio.prepare(clips);
      // prepare 等待期间用户可能 pause 或再次 seek：不得把播放重新启动。
      if (this.disposed || !this.playing || session !== this.sessionId) return;
      this.appliedAudioTimelineKey = this.audioScheduleKeyOf(audioRefs, clips);
      this.appliedAudioGainKey = audioGainKeyOf(audioRefs);
      this.audio.seek(target, session);
      const started = await this.clock.start(target, session);
      if (this.disposed || !started || session !== this.sessionId) return;
      this.scheduler.setPlaying(true);
      this.syncProxyWindow();
      void this.audio.start(target, session);
    } else {
      this.audio.seek(target, session);
      this.syncProxyWindow();
    }
    await this.renderExact(target);
    this.lastRequestedFrame = this.frameIndexOf(target);
    this.updatePinnedSources();
    this.syncEditSourceState();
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
    if (this.playing) {
      this.haltPlayback();
      this.sink.setPlayhead(this.latest);
    }
    const target = this.sanitizeTime(time);
    const token = ++this.scrubToken;
    this.latest = target;
    this.sessionId += 1;
    this.audio.seek(target, this.sessionId);
    this.sink.setPlayhead(target);
    this.resetVisualPump();
    this.syncProxyWindow();
    const preview = await this.toTargetsAt(target, "exact");
    if (!preview || this.disposed || token !== this.scrubToken) return;
    await this.scheduler.stepSeek(preview);
    if (this.disposed || token !== this.scrubToken) return;
    this.lastRequestedFrame = this.frameIndexOf(target);
    this.updatePinnedSources();
    this.syncEditSourceState();
  }

  async beginScrub(time: number): Promise<void> {
    if (this.disposed) return;
    this.scrubbing = true;
    this.haltPlayback();
    const target = this.sanitizeTime(time);
    const token = ++this.scrubToken;
    this.latest = target;
    this.sessionId += 1;
    this.audio.pause();
    this.updatePinnedSources();
    this.sink.onSessionChange?.("begin");
    this.sink.setPlayhead(target);
    // 拖动窗口跟随播放头；编辑源是共享状态同步读取，不等待代理查询，
    // 未就绪源显示占位。
    this.syncProxyWindow();
    this.syncEditSourceState();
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
    this.sink.setPlayhead(target);
    // 请求窗口随播放头移动；变体计划保持 beginScrub 的选择不变。
    this.syncProxyWindow();
    const preview = await this.toTargetsAt(target, "scrub");
    if (!preview || token !== this.scrubToken || this.disposed) return;
    this.scheduler.updateScrub(preview);
  }

  async endScrub(time: number): Promise<void> {
    if (this.disposed) return;
    const target = this.sanitizeTime(time);
    const token = ++this.scrubToken;
    this.latest = target;
    this.syncProxyWindow();
    const preview = await this.toTargetsAt(target, "exact");
    if (preview && token === this.scrubToken) await this.scheduler.endScrub(preview);
    this.scrubbing = false;
    this.updatePinnedSources();
    this.syncEditSourceState();
    void this.runAudioPreload();
    this.sink.onSessionChange?.("commit");
  }

  cancelScrub(): void {
    this.scrubToken += 1;
    this.scrubbing = false;
    this.scheduler.cancelScrub();
    this.syncProxyWindow();
    this.updatePinnedSources();
    this.syncEditSourceState();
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
    const time = this.getTime();
    this.resetVisualPump();
    if (this.playing) {
      this.requestPlaybackFrame(time);
    } else {
      void this.renderExact(time);
    }
  }

  /** 开发期统计快照。 */
  getMediaStats(): MediaStatsSnapshot {
    return this.stats.snapshot();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stats.increment("engine.dispose");
    const snapshot = this.getMediaStats();
    this.stopPlayback();
    this.releaseProxyWindow();
    this.proxyChangeUnsubscribe?.();
    this.proxyCache?.cancelLoads();
    this.scheduler.dispose();
    if (this.ownsAudio) this.audio.dispose();
    this.pool.dispose();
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
      this.syncEditSourceState();
      return;
    }
    // 跨入未就绪源：在片段边界暂停，不跳过、不读原源。
    const blockedAt = this.blockedBoundaryBetween(this.latest, time);
    if (blockedAt !== null) {
      this.stats.increment("playback.blocked.notReady");
      this.pauseAt(blockedAt, "source-not-ready");
      return;
    }
    this.latest = time;
    this.sink.setPlayhead(time);
    this.requestPlaybackFrame(time);
    if (time - this.pinnedAt >= PIN_REFRESH_SECONDS) {
      this.updatePinnedSources();
      this.syncProxyWindow();
    }
    this.syncEditSourceState();
    this.raf = this.schedule(() => this.tick());
  }

  /** 在指定时间暂停播放（不是用户主动 pause）：用于边界门控与失败暂停。 */
  private pauseAt(
    time: number,
    reason: "source-not-ready" | "source-unavailable" | "audio-unavailable",
  ): void {
    if (this.disposed) return;
    this.cancelPendingPlay();
    this.playing = false;
    this.latest = this.sanitizeTime(time);
    this.visualTarget = null;
    this.clearRaf();
    this.scheduler.setPlaying(false);
    this.audio.pause();
    this.clock.stop();
    this.sink.setPlayhead(this.latest);
    this.sink.onSessionChange?.("end");
    this.sink.onPlaybackBlocked?.(reason);
    this.syncProxyWindow();
    this.syncEditSourceState();
    this.updatePinnedSources();
    void this.renderExact(this.latest);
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
    const edit = this.editSourceOf(ref.kind, ref.src, ref.sourceId);
    if (edit.kind === "unavailable") {
      this.appliedEditSources.set(ref.src, "unavailable");
      this.stats.increment("preview.source.notReady");
      return null;
    }
    this.appliedEditSources.set(ref.src, this.editSourceKeyOf(edit));
    const proxy = edit.kind === "proxy" ? edit.proxy : null;
    const key = visualSourceKeyOf(ref.sourceId, proxy);
    const existing = sources.get(key);
    if (existing) {
      // 短代理可能在首次定位后才完成整包读取：同一代理变体在新目标构建时
      // 升级为 Blob 源（规则 3.2）。旧 URL 句柄留给已发出的请求自然完成，
      // Worker 会话按 LRU 关闭；不中止，避免被误判为代理解码失败。
      if (
        proxy
        && "type" in existing.source
        && existing.source.type === "url"
        && this.proxyCache?.hasBlob(proxy)
      ) {
        sources.delete(key);
        this.stats.increment("preview.proxy.blob.upgrade");
      } else {
        return existing;
      }
    }
    if (edit.kind === "original") {
      const storeKey = sourceKeyOf(ref.kind, ref.src);
      const resolved = await this.sourceStore.acquire(storeKey);
      if (this.disposed) return null;
      this.stats.increment("preview.source.original");
      return this.registerVisualSource(ref, resolved, sources, key);
    }
    const cache = this.proxyCache;
    if (!cache) return null;
    let source: ResolvedTimelineSource | null = null;
    try {
      source = await cache.sourceFor({ id: ref.sourceId, src: ref.src }, edit.proxy);
    } catch {
      source = null;
    }
    if (this.disposed) return null;
    if (!source) {
      this.stats.increment("preview.source.notReady");
      this.failProxy(ref.src, edit.proxy);
      return null;
    }
    const variant = proxyMediaVariantOf(edit.proxy.url);
    const handle = this.registerVisualSource(
      ref,
      source,
      sources,
      key,
      variant,
      // 代理 401/403/404 由缓存强制重描述一次；仍失败则走代理失败路径。
      source.type === "url"
        ? () => cache.refresh({ id: ref.sourceId, src: ref.src }, edit.proxy)
        : undefined,
    );
    this.proxyByVariant.set(variant, edit.proxy);
    cache.pin(edit.proxy);
    this.stats.increment("preview.source.proxy");
    return handle;
  }

  /** 视觉源句柄：远端源鉴权失效时由 Worker 错误码触发一次强制重描述（规则 1.5）。 */
  private registerVisualSource(
    ref: VisualFrameRef,
    resolved: ResolvedTimelineSource,
    sources: Map<string, MediaSourceHandle>,
    key: string,
    variant?: MediaSourceVariant,
    refresh?: () => Promise<MediaSessionSource | null>,
  ): MediaSourceHandle {
    const storeKey = sourceKeyOf(ref.kind, ref.src);
    const refreshSource = refresh ?? (resolved.type === "url"
      ? () => this.sourceStore.acquire(storeKey, { forceRefresh: true })
      : null);
    const handle = this.pool.register(resolved, {
      ...(refreshSource ? { refresh: refreshSource } : {}),
      ...(variant ? { variant } : {}),
    });
    sources.set(key, handle);
    return handle;
  }

  /** 代理读取/解码失败：标记状态失败并显示占位，不回退原源。 */
  private failProxy(src: string, proxy: ProxyMediaDescriptor): void {
    this.proxyCache?.unpin(proxy);
    this.proxyCache?.drop(proxy);
    this.proxySources?.reportSourceFailure(proxy.url);
    this.releaseProxyVariant(proxyMediaVariantOf(proxy.url));
    this.stats.increment("media.proxy.failed");
    if (this.playing) this.queuePlaybackFailurePause();
    else this.queueProxyFailureRender();
  }

  /** 播放中编辑源不可用：暂停并提示，不读原源。 */
  private handlePlaybackUnavailable(
    src: string,
    reason: "source-not-ready" | "source-unavailable" | "audio-unavailable" = "source-not-ready",
  ): void {
    this.stats.increment("media.proxy.notReady");
    if (this.playing) {
      this.sink.onPlaybackBlocked?.(reason);
      this.queuePlaybackFailurePause();
    } else {
      this.queueProxyFailureRender();
    }
    this.syncEditSourceState();
  }

  /**
   * 音频打开失败：
   * - 无音轨不是错误（视频可以静音播放）；
   * - 代理读取/解码失败 → 标记代理失败并暂停；
   * - 原源/占位不可用 → 暂停并提示。
   */
  private handleAudioSourceOpenFailure(
    clip: ScheduledAudioClip,
    reason: "open" | "no-audio-track",
  ): void {
    if (reason === "no-audio-track") return;
    const edit = this.editSourceOf(clip.source.kind, clip.source.src, clip.sourceId);
    if (edit.kind === "proxy") {
      this.failProxy(clip.source.src, edit.proxy);
      return;
    }
    if (edit.kind === "unavailable") {
      this.handlePlaybackUnavailable(clip.source.src, "audio-unavailable");
      return;
    }
    if (this.playing) {
      this.sink.onPlaybackBlocked?.("audio-unavailable");
      this.queuePlaybackFailurePause();
    }
  }

  /** 释放某个代理变体的全部视觉句柄；解码失败后避免继续使用旧会话。 */
  private releaseProxyVariant(variant: string): void {
    for (const [key, handle] of [...this.sources]) {
      if (handle.variant !== variant) continue;
      this.sources.delete(key);
      this.pool.releaseSource(handle);
    }
    this.proxyByVariant.delete(variant);
  }

  /** 代理状态聚合：当前播放头的视频源是否已就绪/失败/手动降级。 */
  private syncEditSourceState(): void {
    const document = this.document;
    if (!document) return;
    const refs = document.visualAt(this.latest).filter((ref) => ref.kind === "video");
    let state: EditSourceState | null = null;
    for (const ref of refs) {
      const edit = this.editSourceOf(ref.kind, ref.src, ref.sourceId);
      if (edit.kind === "unavailable") {
        const failed = edit.status === "failed" || edit.status === "request-failed";
        state = failed
          ? { kind: "failed", sourceId: ref.sourceId }
          : { kind: "processing", sourceId: ref.sourceId };
        break;
      }
      if (edit.kind === "original") {
        state = { kind: "manual-original", sourceId: ref.sourceId };
      } else if (state === null) {
        state = { kind: "ready" };
      }
    }
    const key = state ? `${state.kind}:${"sourceId" in state ? state.sourceId : ""}` : "";
    if (key === this.lastEditSourceStateKey) return;
    this.lastEditSourceStateKey = key;
    this.sink.onEditSourceState?.(state);
  }

  /** 当前时间点视觉与活动音频视频源是否都有可消费的编辑源。 */
  private canConsumeAt(time: number): boolean {
    const document = this.document;
    if (!document) return true;
    for (const ref of document.visualAt(time)) {
      if (ref.kind === "video" && !this.isSourceConsumable(ref.kind, ref.src, ref.sourceId)) return false;
    }
    for (const clip of document.audioClips()) {
      if (clip.kind !== "video") continue;
      if (clip.timelineStart > time || time >= clip.timelineEnd) continue;
      if (!this.isSourceConsumable(clip.kind, clip.src, clip.sourceId)) return false;
    }
    return true;
  }

  private isSourceConsumable(kind: TimelineMediaKind, src: string, sourceId: string): boolean {
    return this.editSourceOf(kind, src, sourceId).kind !== "unavailable";
  }

  /**
   * 播放区间内最早进入未就绪源的边界；当前源已经不可用时返回起点。
   * 只看视频轨片段与视频音频片段的新起点，避免重复检查已跨越的边界。
   */
  private blockedBoundaryBetween(from: number, to: number): number | null {
    const document = this.document;
    if (!document) return null;
    if (!this.canConsumeAt(from)) return Math.min(from, to);
    let boundary = Number.POSITIVE_INFINITY;
    for (const span of document.visualSpans?.() ?? []) {
      if (span.kind !== "video") continue;
      if (span.start <= from || span.start > to) continue;
      if (!this.isSourceConsumable(span.kind, span.src, span.sourceId)) {
        boundary = Math.min(boundary, span.start);
      }
    }
    for (const clip of document.audioClips()) {
      if (clip.kind !== "video") continue;
      if (clip.timelineStart <= from || clip.timelineStart > to) continue;
      if (!this.isSourceConsumable(clip.kind, clip.src, clip.sourceId)) {
        boundary = Math.min(boundary, clip.timelineStart);
      }
    }
    return Number.isFinite(boundary) ? boundary : null;
  }

  /** 编辑源身份：代理变体或 original/unavailable；用于切换时释放旧会话。 */
  private editSourceKeyOf(edit: ProxyEditSource): string {
    return edit.kind === "proxy" ? proxyMediaVariantOf(edit.proxy.url) : edit.kind;
  }

  /** 手动降级/切回代理后释放该源的旧编辑源句柄，避免代理与原源会话并存。 */
  private reconcileEditSources(): void {
    for (const [src, { sourceId, kind }] of this.sourceBySrc) {
      const edit = this.editSourceOf(kind, src, sourceId);
      const key = this.editSourceKeyOf(edit);
      const previous = this.appliedEditSources.get(src);
      if (previous === key) continue;
      if (previous !== undefined) this.releaseSourceHandles(sourceId);
      this.appliedEditSources.set(src, key);
    }
  }

  private releaseSourceHandles(sourceId: string): void {
    const prefix = `${sourceId}\u0000`;
    const variants = new Set<string>();
    for (const [key, handle] of [...this.sources]) {
      if (key !== sourceId && !key.startsWith(prefix)) continue;
      this.sources.delete(key);
      if (handle.variant) variants.add(handle.variant);
      this.pool.releaseSource(handle);
    }
    for (const variant of variants) {
      const proxy = this.proxyByVariant.get(variant);
      if (proxy) this.proxyCache?.unpin(proxy);
      this.proxyByVariant.delete(variant);
    }
  }

  /**
   * 编辑源解析：只有视频源走代理 / 手动降级原源 / 占位；图片与纯音频按 Spec
   * 规则 1.4 / 8.2 保持原源路径，不查询代理状态，也不受代理未就绪影响。
   * 代理元数据不覆盖视频源时长时视为不可用。
   */
  private editSourceOf(
    kind: TimelineMediaKind,
    src: string,
    sourceId = this.sourceBySrc.get(src)?.sourceId,
  ): ProxyEditSource {
    if (kind !== "video") return { kind: "original" };
    const provider = this.proxySources;
    if (!provider) return { kind: "original" };
    const edit = provider.editSourceOf(src);
    if (edit.kind !== "proxy") return edit;
    if (!this.proxyCache || !this.proxyEditingUsable(edit.proxy, sourceId)) {
      return { kind: "unavailable", status: "failed" };
    }
    return edit;
  }

  /** 代理可用于编辑：缓存存在、元数据有效，且时长覆盖源（短代理 Blob 可稍后就绪）。 */
  private proxyEditingUsable(
    proxy: ProxyMediaDescriptor,
    sourceId: string | undefined,
  ): boolean {
    const cache = this.proxyCache;
    if (
      !cache
      || !(proxy.duration > 0)
      || !(proxy.width > 0)
      || !(proxy.height > 0)
    ) {
      return false;
    }
    const sourceDuration = sourceId !== undefined
      ? this.document?.sourceDurationOf?.(sourceId) ?? null
      : null;
    if (sourceDuration === null || !(sourceDuration > 0)) return true;
    const tolerance = Math.max(1 / this.fps(), 0.05);
    return Math.abs(proxy.duration - sourceDuration) <= tolerance + 1e-6;
  }

  /** 暂停不能在调度器回调/源打开 Promise 内同步重入，合并到一次微任务。 */
  private queuePlaybackFailurePause(): void {
    if (!this.playing || this.playbackFailurePauseQueued) return;
    this.playbackFailurePauseQueued = true;
    // seek 是新的播放会话：旧会话的迟到失败不得暂停新会话。
    const session = this.sessionId;
    queueMicrotask(() => {
      this.playbackFailurePauseQueued = false;
      if (!this.playing || this.disposed || session !== this.sessionId) return;
      this.pause();
    });
  }

  /** 代理变体解码失败（调度器单层错误）：标记失败、释放句柄并显示占位。 */
  private handleProxyLayerError(layer: PreviewLayerTarget): void {
    const variant = layer.source.variant;
    if (!variant) return;
    const proxy = this.proxyByVariant.get(variant);
    if (!proxy) return;
    this.failProxy(layer.source.source.src, proxy);
  }

  /**
   * 代理失败后按当前播放头重绘（未就绪源显示占位）。调度器已经把失败层按
   * 缺失处理，单层目标不会 present；不主动重绘会让暂停定位停在缺失/旧帧。
   * 用微任务合并同一目标的多个失败层，避免重复 seek。
   */
  private queueProxyFailureRender(): void {
    if (this.disposed || this.playing || this.proxyFallbackRenderQueued) return;
    this.proxyFallbackRenderQueued = true;
    queueMicrotask(() => {
      this.proxyFallbackRenderQueued = false;
      if (this.disposed || this.playing || !this.document) return;
      void this.renderExact(this.latest);
    });
  }

  /**
   * 代理请求窗口：暂停时取当前播放头前后 2s、最多 4 个视频源；播放时向前
   * 预取 10s、最多 8 个源。离开窗口的源停止轮询。
   */
  private proxyWindowRefs(
    time: number,
    windowSeconds: number,
    maxSources: number,
  ): ProxyWindowRef[] {
    const document = this.document;
    if (!document) return [];
    const picked = new Map<string, ProxyWindowRef>();
    const add = (ref: ProxyWindowRef): void => {
      if (ref.kind !== "video" || picked.has(ref.sourceId)) return;
      if (picked.size >= maxSources) return;
      picked.set(ref.sourceId, ref);
    };
    for (const ref of document.visualAt(time)) add(ref);
    for (const ref of document.sourceRefsNear?.(time, windowSeconds) ?? []) add(ref);
    return [...picked.values()];
  }

  /** 窗口变化后同步请求持有；暂停且首帧上屏后才预热短代理。 */
  private syncProxyWindow(): void {
    if (this.disposed || !this.proxySources) return;
    const preview = !this.playing;
    const refs = this.proxyWindowRefs(
      this.latest,
      preview ? PROXY_WINDOW_SECONDS : PLAYBACK_PROXY_WINDOW_SECONDS,
      preview ? PROXY_MAX_SOURCES : PLAYBACK_PROXY_MAX_SOURCES,
    );
    this.syncProxyRetainers(refs, preview);
    if (preview && this.previewPresented) this.warmReadyProxies(refs);
  }

  private syncProxyRetainers(
    refs: readonly ProxyWindowRef[],
    preview: boolean,
  ): void {
    const sources = this.proxySources;
    if (!sources) return;
    const wanted = new Set(refs.map((ref) => ref.src));
    for (const [src, holder] of [...this.proxyRetainers]) {
      if (wanted.has(src) && holder.preview === preview) continue;
      holder.release();
      this.proxyRetainers.delete(src);
    }
    for (const ref of refs) {
      if (this.proxyRetainers.has(ref.src)) continue;
      this.proxyRetainers.set(ref.src, {
        preview,
        release: preview
          ? sources.retainPreviewRequest(ref.src)
          : sources.retainPlaybackRequest(ref.src),
      });
    }
  }

  private warmReadyProxies(refs: readonly ProxyWindowRef[]): void {
    const sources = this.proxySources;
    const cache = this.proxyCache;
    if (!sources || !cache || this.disposed || this.playing) return;
    for (const ref of refs) {
      // 手动降级/失败的源不得因窗口预热重新读取代理。
      const edit = this.editSourceOf(ref.kind, ref.src, ref.sourceId);
      if (edit.kind !== "proxy") continue;
      cache.prepare({ id: ref.sourceId, src: ref.src }, edit.proxy);
    }
  }

  private releaseProxyWindow(): void {
    for (const holder of this.proxyRetainers.values()) holder.release();
    this.proxyRetainers.clear();
  }

  /** 状态/手动降级变化合并到一次微任务，避免同源多事件重复重绘。 */
  private queueProxySourcesChange(): void {
    if (this.disposed || this.proxyChangeQueued) return;
    this.proxyChangeQueued = true;
    queueMicrotask(() => {
      this.proxyChangeQueued = false;
      this.handleProxySourcesChange();
    });
  }

  /**
   * 编辑源状态变化：
   * - 播放中源变得不可用 → 立即暂停，不读原源；
   * - 播放中源内容变化（手动降级/切回代理）→ 重绘当前帧并刷新音频变体；
   * - 暂停态 → 重绘占位/代理，并刷新音频排程。
   */
  private handleProxySourcesChange(): void {
    if (this.disposed || !this.document) return;
    this.reconcileEditSources();
    this.syncEditSourceState();
    this.syncProxyWindow();
    if (this.playing) {
      if (!this.canConsumeAt(this.latest)) {
        this.pauseAt(this.latest, "source-not-ready");
        return;
      }
      // 编辑源切换（手动降级/恢复/占位替换）必须重绘当前帧：
      // 同一帧索引的播放请求会被泵跳过，因此先清空目标与帧索引。
      this.resetVisualPump();
      this.requestPlaybackFrame(this.latest);
      void this.refreshAudio(this.document, this.documentGeneration);
      return;
    }
    void this.refreshAudio(this.document, this.documentGeneration);
    void this.renderExact(this.latest);
  }

  /** 文档内全部视频源 key；`sourceRefsNear` 缺失时返回 null（跳过清理）。 */
  private documentVideoSourceKeys(
    document: PlaybackEngineDocument,
  ): Set<string> | null {
    if (!document.sourceRefsNear) return null;
    const keys = new Set<string>();
    for (const ref of document.sourceRefsNear(0, document.duration)) {
      if (ref.kind === "video") keys.add(ref.src);
    }
    return keys;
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
   * 音频事件引用 → 排程片段：只带源引用，不解析地址、不读取字节（规则 3.1–3.2）。
   * 源在片段进入 lookahead 窗口后由 `AudioScheduler` 通过 `SourceProvider` 获取；
   * 未就绪源不进入排程，由播放门控在边界暂停。
   */
  private resolveAudioClips(
    refs: readonly AudioFrameRef[],
  ): ScheduledAudioClip[] {
    const clips: ScheduledAudioClip[] = [];
    for (const clip of refs) {
      const edit = this.editSourceOf(clip.kind, clip.src, clip.sourceId);
      if (edit.kind === "unavailable") continue;
      clips.push({
        id: clip.id,
        sourceId: clip.sourceId,
        source: { kind: clip.kind, src: clip.src },
        ...(edit.kind === "proxy"
          ? { variant: proxyMediaVariantOf(edit.proxy.url) }
          : {}),
        timelineStart: clip.timelineStart,
        timelineEnd: clip.timelineEnd,
        sourceStart: clip.sourceStart,
        rate: clip.rate,
        preservePitch: clip.preservePitch,
        gain: clip.gain,
        trackGain: clip.trackGain,
        muted: clip.muted,
        ...(clip.volumeKeyframes ? { volumeKeyframes: clip.volumeKeyframes } : {}),
      });
    }
    return clips;
  }

  /** 音频排程键：时间/源身份 + 片段编辑变体；变体变化必须重建 sink 与排程。 */
  private audioScheduleKeyOf(
    refs: readonly AudioFrameRef[],
    clips: readonly ScheduledAudioClip[],
  ): string {
    return `${audioTimelineKeyOf(refs)}\u0001${clips
      .map((clip) => `${clip.id}:${clip.variant ?? ""}`)
      .join("\u0002")}`;
  }
}
