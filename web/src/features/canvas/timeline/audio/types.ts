import type { MediaStats } from "../frame-service/media-stats";
import type { TimelineKeyframe } from "../model";
import type { TimelineMediaKey, TimelineSourceProvider } from "../source";

/** AudioScheduler 契约。 */
export interface ScheduledAudioClip {
  readonly id: string;
  readonly sourceId: string;
  /**
   * 本次播放会话固定的源变体（代理 URL 的逻辑身份）。同一 sourceId 的代理与
   * 原源必须使用不同 sink，避免播放中复用旧变体造成 A/V 不同源。
   */
  readonly variant?: string;
  /** 源引用；进入排程窗口后由 `SourceProvider` 解析，`prepare` 阶段不读字节（规则 3.2） */
  readonly source: TimelineMediaKey;
  readonly timelineStart: number;
  readonly timelineEnd: number;
  readonly sourceStart: number;
  /** 片段播放速率；决定源缓冲偏移映射与时间线时长。 */
  readonly rate: number;
  /** 有效音高策略；true 时音频先经流式伸缩，节点 playbackRate=1。 */
  readonly preservePitch: boolean;
  /** 无音量自动化时的线性增益（轨道音量 × 片段 dB 增益）。 */
  readonly gain: number;
  /** 轨道线性音量；音量自动化求值后增益 = trackGain × clipDbToGain(dB)。 */
  readonly trackGain: number;
  readonly muted: boolean;
  /** `volume` 通道关键帧（片段局部 tick）；存在时按 60 Hz 采样自动化。 */
  readonly volumeKeyframes?: readonly TimelineKeyframe[];
}

export interface AudioSchedulerOptions {
  readonly getContext: () => AudioContext | null;
  /** 源提供者：排程窗口内按源引用获取播放源（规则 3.3）；不传时排程静音 */
  readonly sourceProvider?: TimelineSourceProvider;
  readonly lookaheadSeconds?: number;
  readonly tickMs?: number;
  readonly stats?: MediaStats;
  /**
   * 源打开/解码失败（非取消）。`no-audio-track` 不是错误，引擎忽略；
   * `open` 由引擎按当前编辑源标记失败并暂停，不回退原源。
   */
  readonly onSourceOpenFailure?: (
    clip: ScheduledAudioClip,
    reason: AudioSourceOpenFailureReason,
  ) => void;
}

export type AudioSourceOpenFailureReason = "open" | "no-audio-track";

export interface AudioScheduler {
  prepare(clips: readonly ScheduledAudioClip[], signal?: AbortSignal): Promise<void>;
  /** 空闲预加载保持音高的 Worklet/WASM；未实现时引擎跳过。 */
  preload?(): Promise<void>;
  start(time: number, sessionId: number): Promise<void>;
  /** 是否已进入播放排程；用于文档刷新区分“已在播放”和“尚未起播”。 */
  isPlaying(): boolean;
  seek(time: number, sessionId: number): void;
  pause(): void;
  stop(): void;
  setMasterGain(value: number): void;
  /** 轻量增益预览：按事件 id 覆盖排程增益并更新在途 GainNode（绝对线性增益） */
  previewGain(id: string, gain: number): void;
  clearGainPreview(id: string): void;
  dispose(): void;
}
