import type { MediaStats } from "../frame-service/media-stats";

/** AudioScheduler 契约。 */
export interface ScheduledAudioClip {
  readonly id: string;
  readonly sourceId: string;
  readonly blob: Blob;
  readonly timelineStart: number;
  readonly timelineEnd: number;
  readonly sourceStart: number;
  readonly gain: number;
  readonly muted: boolean;
}

export interface AudioSchedulerOptions {
  readonly getContext: () => AudioContext | null;
  readonly lookaheadSeconds?: number;
  readonly tickMs?: number;
  readonly stats?: MediaStats;
}

export interface AudioScheduler {
  prepare(clips: readonly ScheduledAudioClip[], signal?: AbortSignal): Promise<void>;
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
