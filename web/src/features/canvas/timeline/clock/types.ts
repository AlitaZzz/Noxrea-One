/** 播放时钟与会话契约。 */
export type PlaybackState = "stopped" | "playing" | "paused" | "ended";

export interface AudioClockProvider {
  readonly state: AudioContextState;
  readonly currentTime: number;
  resume(): Promise<void>;
}

export interface MasterClockOptions {
  readonly getAudioClock?: () => AudioClockProvider | null;
  readonly now?: () => number;
}

export interface MasterClock {
  readonly state: PlaybackState;
  readonly currentSessionId: number;
  now(): number;
  start(time: number, sessionId: number): Promise<void>;
  pause(): number;
  resume(): Promise<void>;
  seek(time: number): void;
  stop(): void;
  setRate(rate: number): void;
  dispose(): void;
}
