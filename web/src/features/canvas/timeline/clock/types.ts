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
  /** 返回 false 表示启动在等待音频恢复期间被 pause/seek/stop 取消，时钟未提交。 */
  start(time: number, sessionId: number): Promise<boolean>;
  /** 作废正在等待音频恢复的 start；已提交的播放状态不变。 */
  cancelStart(): void;
  pause(): number;
  resume(): Promise<void>;
  seek(time: number): void;
  stop(): void;
  setRate(rate: number): void;
  dispose(): void;
}
