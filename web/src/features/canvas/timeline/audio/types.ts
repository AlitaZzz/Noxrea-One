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
}

export interface AudioScheduler {
  prepare(clips: readonly ScheduledAudioClip[], signal?: AbortSignal): Promise<void>;
  start(time: number, sessionId: number): Promise<void>;
  seek(time: number, sessionId: number): void;
  pause(): void;
  stop(): void;
  setMasterGain(value: number): void;
  dispose(): void;
}
