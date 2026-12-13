/**
 * AudioScheduler：AudioBufferSink 流式读取 + AudioBufferSourceNode 绝对时间排程。
 *
 * 语义对齐 OpenCut AudioManager：
 * - 每个片段连续遍历一次缓冲，按缓冲自身的时间戳映射到 AudioContext 时间轴上播放，
 *   不在片段内部按窗口切片，因此不会产生窗口边界的增益台阶与爆音；
 * - 2s 预排程 / 500ms 补充，片段只在进入窗口时启动一次；
 * - seek / 暂停只做一次短渐变停止，重新开始按新的时间锚点排程。
 *
 * 解码块先经 StreamingAudioResampler 连续重采样到 AudioContext 采样率再排程：
 * 直接把源采样率的块交给 AudioBufferSourceNode 会让每个节点独立重采样，
 * 源/上下文采样率不同时相邻节点边界会产生单采样点跳变（听感为爆音）。
 */
import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  Input,
  UrlSource,
  type WrappedAudioBuffer,
} from "mediabunny";

import {
  RangeAuthError,
  rangeOnlyFetch,
  rangeRetryDelay,
} from "@/lib/media/range-fetch";

import {
  evaluateTimelineChannel,
  TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ,
} from "../animation";
import type { MediaStats } from "../frame-service/media-stats";
import { timelineTicks } from "../model";
import type {
  TimelinePlayableSource,
  TimelineSourceProvider,
} from "../source";
import { type ResampledAudioChunk, StreamingAudioResampler } from "./audio-resampler";
import { createTimelineMasteringChain, type TimelineMasteringChain } from "./mastering";
import {
  createPitchWorkletNode,
  type PitchWorkletNode,
  preloadPitchWorklet,
} from "./pitch-worklet";
import type { AudioScheduler, AudioSchedulerOptions, ScheduledAudioClip } from "./types";
import { clipDbToGain } from "./volume";

interface SourceSink {
  readonly input: Input;
  readonly sink: AudioBufferSink;
  readonly channels: number;
}

interface PitchVoice {
  readonly clipId: string;
  readonly node: PitchWorkletNode;
  readonly gain: GainNode;
  /** 声部在上下文时间轴上的起止；增益自动化只在该窗口内排程。 */
  readonly startAt: number;
  readonly endAt: number;
  /** 已排程到的上下文时间；音量自动化随喂入向前延伸。 */
  automationScheduledUntil: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface QueuedSource {
  readonly clipId: string;
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  /** 节点结束的上下文时间；自动化刷新以此为界。 */
  readonly endAt: number;
}

const LOOKAHEAD_SECONDS = 2;
const REFILL_INTERVAL_MS = 500;
const MAX_SCHEDULE_AHEAD_SECONDS = 1;
const STOP_FADE_SECONDS = 0.008;
const RESYNC_LATE_BUFFER_COUNT = 5;
/** 片段绝对线性增益上限：+20 dB = 10 倍；不得按 0–1 截断 */
const MAX_CLIP_GAIN = 10;
const GAIN_RAMP_SECONDS = 0.01;
/** 保持音高路径的声部增益自动化只向前预排程该窗口，随喂入推进。 */
const AUTOMATION_SCHEDULE_AHEAD_SECONDS = 2;
/** 音频 Range 缓存与并行预算：16 MiB / 2（timeline-range-media-source.md 规则 1.3） */
const AUDIO_RANGE_CACHE_BYTES = 16 * 1024 * 1024;
const AUDIO_RANGE_PARALLELISM = 2;

/** 401 / 403 / 404 可能被 mediabunny 包装，沿 cause 链识别 */
function isAuthFailure(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (current instanceof RangeAuthError) return true;
    current = current instanceof Error ? current.cause : null;
  }
  return false;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 解码会话按「源 + 播放变体」隔离；原源与代理不得复用同一个 sink。 */
function sourceSinkKeyOf(clip: ScheduledAudioClip): string {
  return clip.variant ? `${clip.sourceId}\u0000${clip.variant}` : clip.sourceId;
}

/**
 * 把解码块裁剪到片段源出点：`AudioBufferSink.buffers` 会整包产出跨越终点的
 * 最后一个样本，保持音高路径若整包喂入伸缩器，片尾之后的源音频会被拉伸后
 * 溢出到下一片段（变速 Spec 7.19）。返回 null 表示整块都在出点之后。
 */
function cropSourceBuffer(
  context: AudioContext,
  buffer: AudioBuffer,
  timestamp: number,
  sourceEnd: number,
): AudioBuffer | null {
  const frames = Math.floor((sourceEnd - timestamp) * buffer.sampleRate + 1e-6);
  if (frames <= 0) return null;
  if (frames >= buffer.length) return buffer;
  const cropped = context.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    cropped.getChannelData(channel).set(buffer.getChannelData(channel).subarray(0, frames));
  }
  return cropped;
}

export class TimelineAudioScheduler implements AudioScheduler {
  private readonly getContext: () => AudioContext | null;
  private readonly sourceProvider: TimelineSourceProvider | undefined;
  private readonly lookaheadSeconds: number;
  private readonly tickMs: number;
  private readonly stats: MediaStats | undefined;
  private readonly onSourceOpenFailure:
    ((clip: ScheduledAudioClip, reason: "open" | "no-audio-track") => void) | undefined;
  private clips: readonly ScheduledAudioClip[] = [];
  private readonly clipById = new Map<string, ScheduledAudioClip>();
  private readonly fadeInClipIds = new Set<string>();
  private readonly sinks = new Map<string, SourceSink>();
  private readonly sinkPromises = new Map<string, Promise<SourceSink | null>>();
  /** 在途打开的中止器：seek / pause / 文档替换 / dispose 时取消（规则 3.3） */
  private readonly sinkAborts = new Map<string, AbortController>();
  /** 正在使用每个源 sink 的片段数；归零即释放，片段离开窗口后不常驻 */
  private readonly sinkUsers = new Map<string, number>();
  private readonly iterators = new Map<string, AsyncGenerator<WrappedAudioBuffer, void, unknown>>();
  private readonly activeClipIds = new Set<string>();
  private readonly queued = new Set<QueuedSource>();
  private readonly pitchVoices = new Set<PitchVoice>();
  private readonly pitchTimers = new Set<ReturnType<typeof setTimeout>>();
  private preloadPromise: Promise<void> | null = null;
  private readonly previewGains = new Map<string, number>();
  private readonly waitTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly waitResolvers = new Set<() => void>();
  private master: GainNode | null = null;
  private mastering: TimelineMasteringChain | null = null;
  private context: AudioContext | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sessionId = 0;
  private startedAt = 0;
  private anchorTime = 0;
  private playing = false;
  private masterGain = 1;
  private disposed = false;

  constructor(options: AudioSchedulerOptions) {
    this.getContext = options.getContext;
    this.sourceProvider = options.sourceProvider;
    this.lookaheadSeconds = options.lookaheadSeconds ?? LOOKAHEAD_SECONDS;
    this.tickMs = options.tickMs ?? REFILL_INTERVAL_MS;
    this.stats = options.stats;
    this.onSourceOpenFailure = options.onSourceOpenFailure;
  }

  async prepare(clips: readonly ScheduledAudioClip[], signal?: AbortSignal): Promise<void> {
    if (this.disposed) return;
    const previous = new Map(this.clips.map((clip) => [clip.id, clip] as const));
    this.clips = clips;
    this.clipById.clear();
    for (const clip of clips) this.clipById.set(clip.id, clip);
    if (signal?.aborted) return;
    const liveSources = new Set(clips.map(sourceSinkKeyOf));
    for (const sourceId of [...this.sinks.keys()]) {
      if (!liveSources.has(sourceId)) this.disposeSink(sourceId);
    }
    for (const [sourceId, controller] of this.sinkAborts) {
      if (liveSources.has(sourceId)) continue;
      controller.abort();
      this.sinkAborts.delete(sourceId);
    }
    // 预览覆盖只属于当前文档中的片段，避免已删除片段的覆盖值残留。
    const liveIds = new Set(clips.map((clip) => clip.id));
    for (const id of [...this.previewGains.keys()]) {
      if (!liveIds.has(id)) this.previewGains.delete(id);
    }
    for (const id of [...this.fadeInClipIds]) {
      if (!liveIds.has(id)) this.fadeInClipIds.delete(id);
    }
    // 同一片段只改增益/静音/音量自动化时，直接更新在途 GainNode 与后续 chunk，
    // 不重建排程。静音解除且片段尚未在排程中时，首块用短淡入重新起播。
    let rescheduleNeeded = false;
    for (const clip of clips) {
      const before = previous.get(clip.id);
      if (!before) continue;
      const wasAudible = !before.muted && this.effectiveGainOf(before) > 0;
      const isAudible = !clip.muted && this.effectiveGainOf(clip) > 0;
      if (!wasAudible && isAudible && !this.activeClipIds.has(clip.id)) {
        this.fadeInClipIds.add(clip.id);
      }
      const automationChanged = before.volumeKeyframes !== clip.volumeKeyframes;
      const scalarChanged = before.gain !== clip.gain
        || before.trackGain !== clip.trackGain
        || before.muted !== clip.muted;
      if (!automationChanged && !scalarChanged) continue;
      if (clip.volumeKeyframes || before.volumeKeyframes) {
        // 自动化片段（含「删除最后关键帧回退静态值」）从当前播放位置重排包络。
        this.applyQueuedAutomation(clip);
      } else {
        this.applyQueuedGain(clip.id, this.effectiveGainOf(clip));
      }
      rescheduleNeeded = true;
    }
    if (this.playing && rescheduleNeeded) this.scheduleUpcoming();
  }

  async start(time: number, sessionId: number): Promise<void> {
    const context = this.ensureContext();
    if (!context || this.disposed) return;
    if (context.state === "suspended") await context.resume().catch(() => undefined);
    if (this.disposed) return;
    this.resetPlayback(time, sessionId);
    this.playing = true;
    this.scheduleUpcoming();
    if (this.timer === null) {
      this.timer = setInterval(() => this.scheduleUpcoming(), this.tickMs);
    }
  }

  /**
   * 空闲预加载：注册 Worklet 模块并编译内嵌 WASM。
   * 失败不阻断播放（首次播放会再次尝试）；只记录统计，不静默改变音高策略。
   */
  preload(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const context = this.ensureContext();
    if (!context) return Promise.resolve();
    if (!this.preloadPromise) {
      this.preloadPromise = preloadPitchWorklet(context)
        .catch(() => {
          this.stats?.increment("audio.pitchStretchPreloadFailure");
        })
        .finally(() => {
          this.preloadPromise = null;
        });
    }
    return this.preloadPromise;
  }

  seek(time: number, sessionId: number): void {
    if (this.disposed) return;
    const context = this.context;
    if (!context) return;
    this.resetPlayback(time, sessionId);
    if (this.playing) this.scheduleUpcoming();
  }

  pause(): void {
    this.playing = false;
    this.stopSources();
    this.clearTimer();
  }

  isPlaying(): boolean {
    return this.playing;
  }

  stop(): void {
    this.playing = false;
    this.stopSources();
    this.clearTimer();
    this.sessionId += 1;
  }

  setMasterGain(value: number): void {
    this.masterGain = clamp(value, 0, 1);
    const context = this.context;
    if (this.master && context) {
      this.master.gain.cancelScheduledValues(context.currentTime);
      this.master.gain.linearRampToValueAtTime(this.masterGain, context.currentTime + 0.01);
    }
  }

  previewGain(id: string, gain: number): void {
    if (this.disposed || !Number.isFinite(gain)) return;
    const clip = this.clipById.get(id);
    // 音量自动化片段的音量线只读，拖拽预览不得覆盖自动化包络。
    if (clip && this.isAutomated(clip)) return;
    this.previewGains.set(id, clamp(gain, 0, MAX_CLIP_GAIN));
    if (clip) this.applyQueuedGain(id, this.effectiveGainOf(clip));
  }

  clearGainPreview(id: string): void {
    if (this.disposed) return;
    if (!this.previewGains.delete(id)) return;
    const clip = this.clipById.get(id);
    if (!clip) return;
    if (this.isAutomated(clip)) this.applyQueuedAutomation(clip);
    else this.applyQueuedGain(id, this.effectiveGainOf(clip));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.playing = false;
    this.stopSources();
    this.clearTimer();
    for (const timer of this.pitchTimers) clearTimeout(timer);
    this.pitchTimers.clear();
    this.pitchVoices.clear();
    for (const controller of this.sinkAborts.values()) controller.abort();
    this.sinkAborts.clear();
    for (const sourceId of [...this.sinks.keys()]) this.disposeSink(sourceId);
    this.sinks.clear();
    this.master?.disconnect();
    this.master = null;
    this.mastering?.disconnect();
    this.mastering = null;
    this.clips = [];
    this.clipById.clear();
    this.fadeInClipIds.clear();
    this.context = null;
  }

  private resetPlayback(time: number, sessionId: number): void {
    const context = this.context;
    this.sessionId = sessionId;
    this.anchorTime = Math.max(0, time);
    this.startedAt = context?.currentTime ?? 0;
    this.stopSources();
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    const context = this.getContext();
    if (!context) return null;
    if (this.context === context) return context;
    // 旧 AudioContext 的图随 context 一起废弃；换 context 时先断开旧链，避免
    // 旧 master/压缩器继续挂在已弃用的 destination 上。
    this.master?.disconnect();
    this.master = null;
    this.mastering?.disconnect();
    this.mastering = null;
    this.context = context;
    this.mastering = createTimelineMasteringChain(context, context.destination);
    this.master = context.createGain();
    this.master.gain.value = this.masterGain;
    this.master.connect(this.mastering.input);
    return context;
  }

  private clockTime(context: AudioContext): number {
    return this.anchorTime + Math.max(0, context.currentTime - this.startedAt);
  }

  /**
   * 只有片段的起始时间进入窗口才启动；启动后由迭代器连续排完，
   * 不做按窗口重复排程，避免同一片段被多次切片。
   */
  private scheduleUpcoming(): void {
    const context = this.context;
    if (!context || !this.master || !this.playing || context.state !== "running") return;
    const current = this.clockTime(context);
    const windowEnd = current + this.lookaheadSeconds;
    for (const clip of this.clips) {
      if (clip.muted || this.effectiveGainOf(clip) <= 0) continue;
      if (this.activeClipIds.has(clip.id)) continue;
      if (clip.timelineEnd <= current) continue;
      if (clip.timelineStart > windowEnd) continue;
      this.activeClipIds.add(clip.id);
      void this.runClip(clip, this.sessionId);
    }
  }

  private async runClip(clip: ScheduledAudioClip, sessionId: number): Promise<void> {
    const source = await this.getSink(clip);
    if (!source) return;
    const sinkKey = sourceSinkKeyOf(clip);
    this.acquireSinkUse(sinkKey);
    try {
      await this.runClipWithSource(clip, source, sessionId);
    } finally {
      this.releaseSinkUse(sinkKey);
    }
  }

  private async runClipWithSource(
    clip: ScheduledAudioClip,
    source: SourceSink,
    sessionId: number,
  ): Promise<void> {
    if (!this.playing || sessionId !== this.sessionId || this.disposed) return;
    const context = this.context;
    if (!context) return;
    if (clip.preservePitch) {
      await this.runPitchClip(clip, source, sessionId, context);
      return;
    }
    const sink = source.sink;

    const sourceStartTime =
      clip.sourceStart + Math.max(0, this.clockTime(context) - clip.timelineStart) * clip.rate;
    const sourceEndTime =
      clip.sourceStart + Math.max(0, clip.timelineEnd - clip.timelineStart) * clip.rate;
    if (sourceEndTime <= sourceStartTime) return;

    const iterator = sink.buffers(sourceStartTime, sourceEndTime);
    this.iterators.set(clip.id, iterator);
    const resampler = new StreamingAudioResampler(context);
    const late = { count: 0 };
    try {
      for await (const { buffer, timestamp } of iterator) {
        if (!this.playing || sessionId !== this.sessionId || this.disposed) return;
        const timelineTime = clip.timelineStart + (timestamp - clip.sourceStart) / clip.rate;
        if (timelineTime >= clip.timelineEnd - 1e-6) break;
        const outcome = await this.scheduleChunks(
          clip,
          resampler.push(buffer, timestamp),
          context,
          sessionId,
          late,
        );
        if (outcome !== "continue") return;
      }
      await this.scheduleChunks(clip, resampler.flush(), context, sessionId, late);
    } finally {
      if (this.iterators.get(clip.id) === iterator) this.iterators.delete(clip.id);
    }
  }

  /**
   * 保持音高路径：解码 → 连续重采样 → 送入 AudioWorklet，DSP 在音频线程执行。
   *
   * - 节点按上下文时钟在 `when` 起播，节点内 `rate` 与片段速率一致；输出时长按
   *   源窗口换算，不依赖主线程产出帧计数。
   * - 主线程只做解码/重采样/`addBuffers`，并以 1 s 输出预排程为上限节流喂入；
   *   已消费的缓冲通过 `dropBuffers` 回收，避免整段 PCM 常驻。
   * - seek/暂停销毁节点并重建；DSP 或 Worklet 异常只停止该片段并记录统计，
   *   不回退为改变音高。
   */
  private async runPitchClip(
    clip: ScheduledAudioClip,
    source: SourceSink,
    sessionId: number,
    context: AudioContext,
  ): Promise<void> {
    const sampleRate = context.sampleRate;
    const desiredTimeline = Math.max(clip.timelineStart, this.clockTime(context));
    const desiredWhen = this.startedAt + (desiredTimeline - this.anchorTime);
    const when = Math.max(desiredWhen, context.currentTime + 0.02);
    const runStartTimeline = desiredTimeline + (when - desiredWhen);
    const sourceStartTime =
      clip.sourceStart + Math.max(0, runStartTimeline - clip.timelineStart) * clip.rate;
    const sourceEndTime =
      clip.sourceStart + Math.max(0, clip.timelineEnd - clip.timelineStart) * clip.rate;
    if (sourceEndTime <= sourceStartTime + 1e-6) return;
    const outputDuration = (sourceEndTime - sourceStartTime) / clip.rate;
    if (outputDuration <= 0) return;

    const iterator = source.sink.buffers(sourceStartTime, sourceEndTime);
    this.iterators.set(clip.id, iterator);
    const resampler = new StreamingAudioResampler(context, { origin: sourceStartTime });
    let voice: PitchVoice | null = null;
    let fedFrames = 0;
    let droppedTo = 0;
    try {
      const node = await createPitchWorkletNode(context, source.channels);
      if (!this.playing || sessionId !== this.sessionId || this.disposed || !this.master) {
        node.disconnect();
        return;
      }
      const current = this.clipById.get(clip.id) ?? clip;
      const gain = context.createGain();
      node.connect(gain);
      gain.connect(this.master);
      const endAt = when + outputDuration;
      let automationScheduledUntil = when;
      if (this.isAutomated(current)) {
        automationScheduledUntil = Math.min(endAt, when + AUTOMATION_SCHEDULE_AHEAD_SECONDS);
        this.startAutomation(gain.gain, current, when, automationScheduledUntil);
      } else {
        gain.gain.value = this.effectiveGainOf(current);
      }
      voice = {
        clipId: clip.id,
        node,
        gain,
        startAt: when,
        endAt,
        automationScheduledUntil,
        timer: null,
      };
      this.pitchVoices.add(voice);
      const activeVoice = voice;
      const cleanupDelay = Math.min(
        Math.max(0, when + outputDuration - context.currentTime) * 1000 + 500,
        2_147_483_647,
      );
      activeVoice.timer = setTimeout(
        () => this.releasePitchVoice(activeVoice),
        cleanupDelay,
      );
      this.pitchTimers.add(activeVoice.timer);

      // 不能把输出时长交给 `start` 的 duration 参数：0.2.0 的 Worklet 在预排程
      // stop 段时会立即移除当前活动段，导致整段静音。播放结束由 voice 定时器
      // 断连，输入耗尽后 Worklet 自然输出静音。
      await node.start(when, 0, undefined, clip.rate);

      const feed = async (buffer: AudioBuffer): Promise<boolean> => {
        if (!this.playing || sessionId !== this.sessionId || this.disposed) return false;
        if (buffer.length <= 0) return true;
        if (buffer.numberOfChannels !== source.channels) {
          throw new Error("audio channel count changed during pitch stretch");
        }
        const channels = Array.from(
          { length: buffer.numberOfChannels },
          (_, channel) => buffer.getChannelData(channel),
        );
        fedFrames += buffer.length;
        await node.addBuffers(channels);
        // 音量自动化随喂入向前延伸，保持声部增益领先播放头且不整段预排。
        this.extendPitchAutomation(activeVoice, clip);
        // 只保留工作节点重新定位窗口所需的近期输入；历史 PCM 及时释放。
        const consumed = Math.max(0, this.clockTime(context) - runStartTimeline) * clip.rate;
        if (consumed - droppedTo > 1) {
          droppedTo = consumed;
          void node.dropBuffers(Math.max(0, consumed - 0.5)).catch(() => undefined);
        }
        await this.waitUntilCaughtUp(
          sessionId,
          runStartTimeline + fedFrames / sampleRate / clip.rate,
        );
        return this.playing && sessionId === this.sessionId && !this.disposed;
      };

      for await (const { buffer, timestamp } of iterator) {
        if (!this.playing || sessionId !== this.sessionId || this.disposed) return;
        const cropped = cropSourceBuffer(context, buffer, timestamp, sourceEndTime);
        if (!cropped) break;
        for (const chunk of resampler.push(cropped, timestamp)) {
          if (!(await feed(chunk.buffer))) return;
        }
        if (runStartTimeline + fedFrames / sampleRate / clip.rate >= clip.timelineEnd - 1e-6) {
          break;
        }
      }
      if (this.playing && sessionId === this.sessionId && !this.disposed) {
        for (const chunk of resampler.flush()) {
          if (!(await feed(chunk.buffer))) return;
        }
      }
    } catch {
      if (!this.disposed && sessionId === this.sessionId) {
        this.stats?.increment("audio.pitchStretchError");
        if (voice) this.releasePitchVoice(voice);
      }
    } finally {
      if (this.iterators.get(clip.id) === iterator) this.iterators.delete(clip.id);
    }
  }

  /** 旧路径：按源时间戳映射；块时间戳仍属源时间域。 */
  private scheduleChunks(
    clip: ScheduledAudioClip,
    chunks: readonly ResampledAudioChunk[],
    context: AudioContext,
    sessionId: number,
    late: { count: number },
  ): Promise<"continue" | "end" | "cancelled" | "resync"> {
    return this.scheduleSequence(
      clip,
      chunks.map((chunk) => ({
        buffer: chunk.buffer,
        timelineTime: clip.timelineStart + (chunk.timestamp - clip.sourceStart) / clip.rate,
      })),
      context,
      sessionId,
      late,
      clip.rate,
    );
  }

  /**
   * 按序排程缓冲块；连续多个块迟到说明主线程长时间阻塞，按当前时钟重新起排。
   * `playbackRate` 只影响节点播放速率与源缓冲偏移换算（保持音高路径恒为 1）。
   */
  private async scheduleSequence(
    clip: ScheduledAudioClip,
    chunks: readonly { buffer: AudioBuffer; timelineTime: number }[],
    context: AudioContext,
    sessionId: number,
    late: { count: number },
    playbackRate: number,
  ): Promise<"continue" | "end" | "cancelled" | "resync"> {
    let lastTimelineTime: number | null = null;
    for (const chunk of chunks) {
      if (!this.playing || sessionId !== this.sessionId || this.disposed) return "cancelled";
      if (chunk.timelineTime >= clip.timelineEnd - 1e-6) return "end";
      const scheduled = this.startBuffer(
        clip,
        chunk.buffer,
        chunk.timelineTime,
        context,
        playbackRate,
      );
      if (scheduled === "late") {
        late.count += 1;
        if (late.count >= RESYNC_LATE_BUFFER_COUNT) {
          // 主线程长时间阻塞导致排程整体落后：从当前播放时间重新起排，
          // 让音频追上时钟，而不是永远以旧偏移播放。
          this.stats?.increment("audio.resync");
          this.iterators.delete(clip.id);
          if (this.playing && sessionId === this.sessionId) void this.runClip(clip, sessionId);
          return "resync";
        }
        continue;
      }
      late.count = 0;
      lastTimelineTime = chunk.timelineTime;
    }
    if (lastTimelineTime !== null) {
      const ahead = lastTimelineTime - this.clockTime(context);
      if (ahead >= MAX_SCHEDULE_AHEAD_SECONDS) {
        await this.waitUntilCaughtUp(sessionId, lastTimelineTime);
        if (!this.playing || sessionId !== this.sessionId || this.disposed) return "cancelled";
      }
    }
    return "continue";
  }

  private startBuffer(
    clip: ScheduledAudioClip,
    buffer: AudioBuffer,
    timelineTime: number,
    context: AudioContext,
    playbackRate: number,
  ): "scheduled" | "late" {
    if (!this.master) return "late";
    // 缓冲起点可能早于片段入点（sink 返回包含目标时间的缓冲），
    // 统一用三个时间下界求真正开始的位置：缓冲映射时间、片段入点、当前时间。
    const desired = this.startedAt + (timelineTime - this.anchorTime);
    const clipStart = this.startedAt + (clip.timelineStart - this.anchorTime);
    const clipEnd = this.startedAt + (clip.timelineEnd - this.anchorTime);
    const when = Math.max(desired, clipStart, context.currentTime);
    // 时间线迟到量换算到源缓冲秒；节点按 playbackRate 播放，剩余时间线窗口同样按该速率缩放。
    const offset = (when - desired) * playbackRate;
    const duration = Math.min(buffer.duration - offset, (clipEnd - when) * playbackRate);
    if (offset >= buffer.duration || duration <= 0.001) return "late";

    // runClip 持有的是启动时的片段快照；增益/静音/自动化必须以当前文档为准，
    // 否则静音期间后续 chunk 仍会按旧增益排入。
    const current = this.clipById.get(clip.id) ?? clip;
    const gainValue = this.effectiveGainOf(current);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    const gain = context.createGain();
    source.connect(gain);
    gain.connect(this.master);
    const endAt = when + duration / playbackRate;
    const fadeIn = this.fadeInClipIds.delete(clip.id);
    if (this.isAutomated(current)) {
      if (fadeIn) {
        // 静音解除后的首块先淡入，再接管自动化包络。
        gain.gain.setValueAtTime(0, when);
        const rampEnd = Math.min(endAt, when + GAIN_RAMP_SECONDS);
        gain.gain.linearRampToValueAtTime(
          this.gainAtTimeline(current, this.timelineAt(rampEnd)),
          rampEnd,
        );
        this.scheduleAutomationRamps(gain.gain, current, rampEnd, endAt);
      } else {
        this.startAutomation(gain.gain, current, when, endAt);
      }
    } else if (fadeIn) {
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(gainValue, when + GAIN_RAMP_SECONDS);
    } else {
      gain.gain.value = gainValue;
    }
    source.start(when, offset, duration);

    const queued: QueuedSource = { clipId: clip.id, source, gain, endAt };
    this.queued.add(queued);
    source.onended = () => {
      this.queued.delete(queued);
      source.disconnect();
      gain.disconnect();
    };
    this.stats?.increment("audio.bufferScheduled");
    return "scheduled";
  }

  private releasePitchVoice(voice: PitchVoice): void {
    if (voice.timer !== null) {
      clearTimeout(voice.timer);
      this.pitchTimers.delete(voice.timer);
      voice.timer = null;
    }
    this.pitchVoices.delete(voice);
    try {
      void voice.node.stop().catch(() => undefined);
    } catch {
      // 节点已停止。
    }
    voice.node.disconnect();
    voice.gain.disconnect();
  }

  private baseGainOf(clip: ScheduledAudioClip): number {
    return clamp(this.previewGains.get(clip.id) ?? clip.gain, 0, MAX_CLIP_GAIN);
  }

  private effectiveGainOf(clip: ScheduledAudioClip): number {
    if (clip.muted) return 0;
    // 自动化片段的实际增益随播放头变化；此处只用于可听性判断与静态回退。
    if (this.isAutomated(clip)) return clip.trackGain;
    return this.baseGainOf(clip);
  }

  private isAutomated(clip: ScheduledAudioClip): boolean {
    return (clip.volumeKeyframes?.length ?? 0) > 0;
  }

  private timelineAt(contextTime: number): number {
    return this.anchorTime + (contextTime - this.startedAt);
  }

  /** 片段在时间线时间处的线性增益：静音优先，其余按自动化 dB 或静态增益求值。 */
  private gainAtTimeline(clip: ScheduledAudioClip, timelineTime: number): number {
    if (!this.isAutomated(clip)) return this.effectiveGainOf(clip);
    if (clip.muted) return 0;
    const db = evaluateTimelineChannel(
      clip.volumeKeyframes,
      timelineTicks(timelineTime - clip.timelineStart),
    );
    return clamp(clip.trackGain * clipDbToGain(db ?? 0), 0, MAX_CLIP_GAIN);
  }

  /**
   * 在 [from, to] 上下文窗口内按 60 Hz 采样并写入线性 ramp（规则 5.6）。
   * 采样点对齐时间线绝对网格，使相邻解码块/导出块在边界取到同一值；
   * 调用方必须保证窗口起点已有增益事件。
   */
  private scheduleAutomationRamps(
    param: AudioParam,
    clip: ScheduledAudioClip,
    from: number,
    to: number,
  ): void {
    if (to <= from) return;
    const hz = TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ;
    const step = 1 / hz;
    const startTimeline = this.timelineAt(from);
    const endTimeline = this.timelineAt(to);
    const firstIndex = Math.floor(startTimeline * hz + 1e-6) + 1;
    for (let index = firstIndex; ; index += 1) {
      const sampleTimeline = index * step;
      if (sampleTimeline >= endTimeline - 1e-9) break;
      const sampleContext = this.startedAt + (sampleTimeline - this.anchorTime);
      if (sampleContext <= from + 1e-6) continue;
      param.linearRampToValueAtTime(this.gainAtTimeline(clip, sampleTimeline), sampleContext);
    }
    param.linearRampToValueAtTime(this.gainAtTimeline(clip, endTimeline), to);
  }

  /** 新节点从 `from` 起排音量自动化，直到窗口结束。 */
  private startAutomation(
    param: AudioParam,
    clip: ScheduledAudioClip,
    from: number,
    to: number,
  ): void {
    param.setValueAtTime(this.gainAtTimeline(clip, this.timelineAt(from)), from);
    this.scheduleAutomationRamps(param, clip, from, to);
  }

  /** 按事件 id 更新所有在途节点；不重建 sink、不重启排程。 */
  private applyQueuedGain(clipId: string, value: number): void {
    const context = this.context;
    if (!context) return;
    const now = context.currentTime;
    const apply = (gain: GainNode): void => {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(value, now + GAIN_RAMP_SECONDS);
    };
    for (const queued of this.queued) {
      if (queued.clipId !== clipId) continue;
      apply(queued.gain);
    }
    for (const voice of this.pitchVoices) {
      if (voice.clipId !== clipId) continue;
      apply(voice.gain);
    }
  }

  /**
   * 音量自动化/标量回退变化：只重排受影响片段在途窗口的增益包络，
   * 不重建排程、不重启其他音频（规则 5.7）。
   */
  private applyQueuedAutomation(clip: ScheduledAudioClip): void {
    const context = this.context;
    if (!context) return;
    const now = context.currentTime;
    for (const queued of this.queued) {
      if (queued.clipId !== clip.id || queued.endAt <= now) continue;
      this.rescheduleGain(queued.gain.gain, clip, now, queued.endAt);
    }
    for (const voice of this.pitchVoices) {
      if (voice.clipId !== clip.id || voice.endAt <= now) continue;
      const from = Math.max(voice.startAt, now);
      const target = Math.min(voice.endAt, now + AUTOMATION_SCHEDULE_AHEAD_SECONDS);
      if (target <= from) continue;
      this.rescheduleGain(voice.gain.gain, clip, from, target);
      voice.automationScheduledUntil = target;
    }
  }

  /** 取消 [from, ...] 的旧事件并按当前片段状态重排；静态回退用短 ramp 避免爆音。 */
  private rescheduleGain(
    param: AudioParam,
    clip: ScheduledAudioClip,
    from: number,
    to: number,
  ): void {
    const context = this.context;
    if (!context) return;
    if (this.isAutomated(clip)) {
      param.cancelScheduledValues(from);
      param.setValueAtTime(this.gainAtTimeline(clip, this.timelineAt(from)), from);
      this.scheduleAutomationRamps(param, clip, from, to);
      return;
    }
    const value = this.effectiveGainOf(clip);
    if (from > context.currentTime + 1e-3) {
      param.cancelScheduledValues(from);
      param.setValueAtTime(value, from);
      return;
    }
    const current = param.value;
    param.cancelScheduledValues(from);
    param.setValueAtTime(current, from);
    param.linearRampToValueAtTime(value, from + GAIN_RAMP_SECONDS);
  }

  /** 保持音高声部随喂入向前延伸自动化窗口，避免一次性排完整段。 */
  private extendPitchAutomation(voice: PitchVoice, fallback: ScheduledAudioClip): void {
    const clip = this.clipById.get(voice.clipId) ?? fallback;
    if (!this.isAutomated(clip)) return;
    const context = this.context;
    if (!context) return;
    const target = Math.min(voice.endAt, context.currentTime + AUTOMATION_SCHEDULE_AHEAD_SECONDS);
    if (target <= voice.automationScheduledUntil) return;
    this.scheduleAutomationRamps(
      voice.gain.gain,
      clip,
      voice.automationScheduledUntil,
      target,
    );
    voice.automationScheduledUntil = target;
  }

  private waitUntilCaughtUp(sessionId: number, timelineTime: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        this.waitResolvers.delete(finish);
        resolve();
      };
      this.waitResolvers.add(finish);
      const check = (): void => {
        const context = this.context;
        const ahead = context ? timelineTime - this.clockTime(context) : 0;
        if (
          ahead < MAX_SCHEDULE_AHEAD_SECONDS
          || !this.playing
          || sessionId !== this.sessionId
          || this.disposed
        ) {
          finish();
          return;
        }
        schedule();
      };
      const schedule = (): void => {
        const timer = setTimeout(() => {
          this.waitTimers.delete(timer);
          check();
        }, 100);
        this.waitTimers.add(timer);
      };
      // 先同步判定：未达到预排程上限时立即继续，避免每次喂入都固定等待一个
      // 轮询周期。保持音高路径的 Worklet 输入必须始终领先播放头，100ms/块的
      // 节流会把喂入速率压到约 0.4× 实时并导致整段静音。
      check();
    });
  }

  /**
   * 排程窗口内的源打开（规则 3.3）：通过 `SourceProvider` 取源，远端用 `UrlSource`
   * + Range 读取音频轨，本地用 `BlobSource`；同一 `sourceId` 共享会话。
   * 打开失败只让该窗口静音，记录统计，不回退整包。
   */
  private async getSink(clip: ScheduledAudioClip): Promise<SourceSink | null> {
    const sinkKey = sourceSinkKeyOf(clip);
    const existing = this.sinks.get(sinkKey);
    if (existing) return existing;
    const opening = this.sinkPromises.get(sinkKey);
    if (opening) return opening;
    const provider = this.sourceProvider;
    if (!provider) return null;

    const controller = new AbortController();
    this.sinkAborts.set(sinkKey, controller);
    const promise = (async (): Promise<SourceSink | null> => {
      try {
        const source = await this.openSink(clip, controller.signal);
        if (!source) return null;
        if (this.disposed || controller.signal.aborted) {
          source.input.dispose();
          return null;
        }
        this.sinks.set(sinkKey, source);
        this.stats?.increment("audio.sourceOpened");
        return source;
      } catch {
        if (!controller.signal.aborted && !this.disposed) {
          this.stats?.increment("audio.sourceOpenFailure");
          this.onSourceOpenFailure?.(clip, "open");
        }
        return null;
      } finally {
        // 同一源 + 变体同时只有一个打开任务；清理时不会覆盖更新的条目
        this.sinkAborts.delete(sinkKey);
        this.sinkPromises.delete(sinkKey);
      }
    })();
    this.sinkPromises.set(sinkKey, promise);
    return promise;
  }

  /** 打开一次源；401 / 403 / 404 强制重描述一次并重试一次（规则 1.5 / 6） */
  private async openSink(
    clip: ScheduledAudioClip,
    signal: AbortSignal,
  ): Promise<SourceSink | null> {
    const provider = this.sourceProvider;
    if (!provider) return null;
    let opened = await provider.open(clip.source, { signal });
    for (let attempt = 0; ; attempt += 1) {
      const input = this.inputOf(opened, signal);
      try {
        const track = await input.getPrimaryAudioTrack();
        if (!track) {
          input.dispose();
          // 无音轨不是失败：视频可以静音播放。会话已被 seek/pause 取消时
          // 不通知，避免把取消误判为代理失败。
          if (!signal.aborted) this.onSourceOpenFailure?.(clip, "no-audio-track");
          return null;
        }
        return {
          input,
          sink: new AudioBufferSink(track),
          channels: Math.max(1, track.numberOfChannels),
        };
      } catch (error) {
        input.dispose();
        if (attempt === 0 && isAuthFailure(error)) {
          opened = await provider.open(clip.source, { signal, forceRefresh: true });
          continue;
        }
        throw error;
      }
    }
  }

  /** 远端源必须走 Range：200 整包由 `rangeOnlyFetch` 在读取前拒绝（规则 1.4） */
  private inputOf(source: TimelinePlayableSource, signal: AbortSignal): Input {
    if (source.type === "blob") {
      return new Input({ source: new BlobSource(source.blob), formats: ALL_FORMATS });
    }
    const init: RequestInit = { signal };
    if (source.credentials) init.credentials = source.credentials;
    const urlSource = new UrlSource(new Request(source.url, init), {
      maxCacheSize: AUDIO_RANGE_CACHE_BYTES,
      parallelism: AUDIO_RANGE_PARALLELISM,
      fetchFn: rangeOnlyFetch({
        onRejected: () => this.stats?.increment("audio.rangeRejected"),
      }),
      getRetryDelay: (previousAttempts, error) => rangeRetryDelay(previousAttempts, error),
    });
    return new Input({ source: urlSource, formats: ALL_FORMATS });
  }

  private acquireSinkUse(sourceId: string): void {
    this.sinkUsers.set(sourceId, (this.sinkUsers.get(sourceId) ?? 0) + 1);
  }

  /** 片段结束（含提前返回）后释放 sink；同一源仍有片段在用则保留。 */
  private releaseSinkUse(sourceId: string): void {
    const remaining = (this.sinkUsers.get(sourceId) ?? 1) - 1;
    if (remaining > 0) {
      this.sinkUsers.set(sourceId, remaining);
      return;
    }
    this.sinkUsers.delete(sourceId);
    this.disposeSink(sourceId);
  }

  private disposeSink(sourceId: string): void {
    const sink = this.sinks.get(sourceId);
    if (!sink) return;
    sink.input.dispose();
    this.sinks.delete(sourceId);
  }

  private stopSources(): void {
    // 会话失效时取消在途源打开；已建立的 sink 保留到片段结束或文档替换
    for (const controller of this.sinkAborts.values()) controller.abort();
    this.sinkAborts.clear();
    for (const iterator of this.iterators.values()) void iterator.return(undefined).catch(() => undefined);
    this.iterators.clear();
    this.activeClipIds.clear();
    for (const timer of this.waitTimers) clearTimeout(timer);
    this.waitTimers.clear();
    for (const resolve of [...this.waitResolvers]) resolve();
    this.waitResolvers.clear();

    const context = this.context;
    const now = context?.currentTime ?? 0;
    for (const queued of [...this.queued]) {
      try {
        queued.gain.gain.cancelScheduledValues(now);
        queued.gain.gain.setValueAtTime(queued.gain.gain.value, now);
        queued.gain.gain.linearRampToValueAtTime(0, now + STOP_FADE_SECONDS);
        queued.source.stop(now + STOP_FADE_SECONDS + 0.002);
      } catch {
        // 已经结束。
      }
      this.stats?.increment("audio.stopFade");
      this.queued.delete(queued);
    }
    for (const voice of [...this.pitchVoices]) {
      if (voice.timer !== null) {
        clearTimeout(voice.timer);
        this.pitchTimers.delete(voice.timer);
        voice.timer = null;
      }
      try {
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
        voice.gain.gain.linearRampToValueAtTime(0, now + STOP_FADE_SECONDS);
        // 不向 Worklet 预排程 stop：0.2.0 会在排程时移除当前活动段并立即静音。
        // 淡出由增益包络完成，随后由下面的定时器断开节点。
      } catch {
        // 已经结束。
      }
      this.stats?.increment("audio.stopFade");
      this.pitchVoices.delete(voice);
      const timer = setTimeout(() => {
        this.pitchTimers.delete(timer);
        voice.node.disconnect();
        voice.gain.disconnect();
      }, (STOP_FADE_SECONDS + 0.05) * 1000);
      this.pitchTimers.add(timer);
    }
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}
