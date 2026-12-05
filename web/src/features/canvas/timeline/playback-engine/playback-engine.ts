/**
 * PlaybackEngine：编排 SourceStore、MasterClock、MediaSessionPool、PreviewScheduler 与 AudioScheduler。
 * UI 只调用 transport/seek 方法，不接触解码器或音频元素。
 *
 * 视觉链路对齐参考实现：
 * - 播放时钟按 rAF 推进，但解码是单飞泵：同一时刻只有一个帧请求，落后时只保留最新目标；
 * - 拖动复用 scheduler 的 allowStale + 精确 settle，不在每次 pointermove 上重建会话；
 * - 帧选择与复用由 Worker 按 current 帧有效区间完成，引擎不再为每个 rAF 创建新 session。
 */
import { type ScheduledAudioClip,TimelineAudioScheduler } from "../audio";
import { type AudioClockProvider, type MasterClock,TimelineMasterClock } from "../clock";
import type { MediaSourceHandle } from "../media-session";
import { MediaSessionPool } from "../media-session";
import {
  type PreviewLayerTarget,
  PreviewScheduler,
  type PreviewTarget,
} from "../preview/preview-scheduler";
import type { ResolvedTimelineSource } from "../source";
import { sourceKeyOf,SourceStore } from "../source";
import { audioEventId } from "./document";
import type {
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
}

const FALLBACK_FPS = 30;

export class PlaybackEngine {
  private readonly sourceStore: SourceStore;
  private readonly pool: MediaSessionPool;
  private readonly sink: PlaybackEngineSink;
  private readonly clock: MasterClock;
  private readonly scheduler: PreviewScheduler;
  private readonly audio: TimelineAudioScheduler;
  private readonly schedule: (callback: () => void) => number;
  private readonly cancelSchedule: (handle: number) => void;
  private document: PlaybackEngineDocument | null = null;
  private sources = new Map<string, MediaSourceHandle>();
  private latest = 0;
  private sessionId = 0;
  private documentGeneration = 0;
  private scrubToken = 0;
  private raf: number | null = null;
  private playing = false;
  private visualBusy = false;
  private visualTarget: number | null = null;
  private lastRequestedFrame = -1;
  private disposed = false;

  constructor(options: PlaybackEngineOptions) {
    this.sourceStore = options.sourceStore;
    this.pool = options.pool;
    this.sink = options.sink;
    this.clock = options.clock ?? new TimelineMasterClock({
      getAudioClock: () => options.getAudioContext() as AudioClockProvider | null,
      now: options.now,
    });
    this.schedule = options.schedule ?? ((callback) => requestAnimationFrame(callback));
    this.cancelSchedule = options.cancelSchedule ?? ((handle) => cancelAnimationFrame(handle));
    this.scheduler = new PreviewScheduler({
      pool: options.pool,
      present: (frames, target) => {
        this.sink.present(frames.map((frame) => frame?.bitmap ?? null), target);
      },
      schedule: this.schedule,
      cancelSchedule: this.cancelSchedule,
    });
    this.audio = new TimelineAudioScheduler({ getContext: options.getAudioContext });
  }

  setDocument(document: PlaybackEngineDocument): void {
    if (this.disposed) return;
    this.document = document;
    void this.refreshDocument();
  }

  private async refreshDocument(): Promise<void> {
    const document = this.document;
    if (!document) return;
    const generation = ++this.documentGeneration;
    this.sources.clear();
    this.latest = Math.min(this.latest, document.duration);
    this.resetVisualPump();
    const session = this.scheduler.invalidate();
    this.pool.cancelSession(session);
    const prepared = await this.prepareSources(document);
    if (this.document !== document || generation !== this.documentGeneration) return;
    this.sources = prepared;
    this.scheduler.setPlaying(this.playing);
    if (this.playing) {
      this.requestPlaybackFrame(this.latest);
    } else {
      const target = await this.toTargetsAt(this.latest, "exact");
      if (target && generation === this.documentGeneration) await this.scheduler.seek(target);
    }
    await this.prepareAudio(document);
    if (this.playing && generation === this.documentGeneration) {
      // 片段集合已变化：作废旧音频排程并从当前时钟位置重新起排。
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
    if (this.disposed || this.playing || !this.document) return;
    if (this.latest >= this.getDuration() - this.frameDuration() / 2) this.latest = 0;
    const session = ++this.sessionId;
    await this.clock.start(this.latest, session);
    if (this.disposed || !this.document) return;
    this.playing = true;
    this.resetVisualPump();
    this.scheduler.setPlaying(true);
    // 音频准备（远程素材取 Blob）不阻塞画面起播：准备完成后按当前时钟起排，
    // 起排锚点与 MasterClock 使用同一时间映射，不会产生音画偏移。
    const document = this.document;
    void this.prepareAudio(document).then(() => {
      // 准备期间可能已 seek：按当前时钟与最新 session 起排，而不是用过期的起播时间。
      if (this.disposed || !this.playing || this.document !== document) return;
      void this.audio.start(this.clock.now(), this.sessionId);
    });
    this.tick();
  }

  pause(): void {
    if (!this.playing) return;
    const time = this.haltPlayback();
    this.sink.setPlayhead(time);
    void this.renderExact(time);
  }

  stop(): void {
    this.stopPlayback();
    this.sink.onSessionChange?.("end");
  }

  async seek(time: number): Promise<void> {
    if (this.disposed) return;
    const target = this.clamp(time);
    this.latest = target;
    this.sessionId += 1;
    this.audio.seek(target, this.sessionId);
    this.sink.setPlayhead(target);
    this.resetVisualPump();
    this.scrubToken += 1;
    if (this.playing) {
      await this.clock.start(target, this.sessionId);
      if (this.disposed) return;
      this.scheduler.setPlaying(true);
      void this.audio.start(target, this.sessionId);
    }
    await this.renderExact(target);
    this.lastRequestedFrame = this.frameIndexOf(target);
  }

  async beginScrub(time: number): Promise<void> {
    if (this.disposed) return;
    this.haltPlayback();
    const target = this.clamp(time);
    const token = ++this.scrubToken;
    this.latest = target;
    this.sessionId += 1;
    this.audio.pause();
    this.sink.onSessionChange?.("begin");
    this.sink.setPlayhead(target);
    const preview = await this.toTargetsAt(target, "scrub");
    if (!preview || token !== this.scrubToken || this.disposed) return;
    this.scheduler.beginScrub(preview);
  }

  async updateScrub(time: number): Promise<void> {
    if (this.disposed) return;
    const target = this.clamp(time);
    const token = ++this.scrubToken;
    this.latest = target;
    this.sink.setPlayhead(target);
    const preview = await this.toTargetsAt(target, "scrub");
    if (!preview || token !== this.scrubToken || this.disposed) return;
    this.scheduler.updateScrub(preview);
  }

  async endScrub(time: number): Promise<void> {
    if (this.disposed) return;
    const target = this.clamp(time);
    const token = ++this.scrubToken;
    this.latest = target;
    const preview = await this.toTargetsAt(target, "exact");
    if (preview && token === this.scrubToken) await this.scheduler.endScrub(preview);
    this.sink.onSessionChange?.("commit");
  }

  cancelScrub(): void {
    this.scrubToken += 1;
    this.scheduler.cancelScrub();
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

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopPlayback();
    this.scheduler.dispose();
    this.audio.dispose();
    this.pool.dispose();
    this.sourceStore.dispose();
  }

  private stopPlayback(): void {
    this.playing = false;
    this.visualTarget = null;
    this.clearRaf();
    this.scheduler.setPlaying(false);
    this.audio.stop();
    this.clock.stop();
  }

  private haltPlayback(): number {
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

  private clamp(time: number): number {
    if (!Number.isFinite(time)) return 0;
    return Math.max(0, Math.min(time, this.getDuration()));
  }

  private fps(): number {
    return this.document?.fps ?? FALLBACK_FPS;
  }

  private frameDuration(): number {
    return 1 / this.fps();
  }

  private frameIndexOf(time: number): number {
    return Math.floor(time * this.fps() + 1e-6);
  }

  private tick(): void {
    if (!this.playing || this.disposed) return;
    const duration = this.getDuration();
    const time = this.clock.now();
    if (time >= duration) {
      this.playing = false;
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
      layers.push({
        source,
        sourceTime: ref.kind === "image" ? 0 : ref.sourceTime,
      });
    }
    return {
      time,
      // 图片内容与时间无关，拖动期间同一素材只解码一次。
      frame: refs.every((ref) => ref.kind === "image") ? 0 : this.frameIndexOf(time),
      layers,
      quality,
    };
  }

  private async ensureSource(
    ref: VisualFrameRef,
    sources: Map<string, MediaSourceHandle> = this.sources,
  ): Promise<MediaSourceHandle | null> {
    const existing = sources.get(ref.sourceId);
    if (existing) return existing;
    const resolved = await this.sourceStore.acquire(sourceKeyOf(ref.kind, ref.src));
    const handle = this.pool.register(resolved);
    sources.set(ref.sourceId, handle);
    return handle;
  }

  private async prepareAudio(document: PlaybackEngineDocument): Promise<void> {
    const clips: ScheduledAudioClip[] = [];
    for (const clip of document.audioClips()) {
      let resolved: ResolvedTimelineSource | null = null;
      try {
        resolved = await this.sourceStore.acquire(sourceKeyOf(clip.kind, clip.src));
      } catch {
        resolved = null;
      }
      if (!resolved) continue;
      clips.push({
        id: clip.id,
        sourceId: clip.sourceId,
        blob: resolved.blob,
        timelineStart: clip.timelineStart,
        timelineEnd: clip.timelineEnd,
        sourceStart: clip.sourceStart,
        gain: clip.gain,
        muted: clip.muted,
      });
    }
    await this.audio.prepare(clips);
  }
}
