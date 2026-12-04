/**
 * MasterClock：运行中的 AudioContext 优先，其它情况用单调墙钟。
 *
 * 与旧实现的关键差别：play 前显式等待 resume；时钟切换时重锚，时间不跳变。
 */
import type { AudioClockProvider, MasterClock, MasterClockOptions, PlaybackState } from "./types";

function wallSeconds(): number {
  return performance.now() / 1000;
}

export class TimelineMasterClock implements MasterClock {
  private readonly getAudioClock: () => AudioClockProvider | null;
  private readonly wall: () => number;
  private stateValue: PlaybackState = "stopped";
  private sessionId = 0;
  private anchor = 0;
  private anchorClock = 0;
  private rate = 1;
  private useAudio = false;

  constructor(options: MasterClockOptions = {}) {
    this.getAudioClock = options.getAudioClock ?? (() => null);
    this.wall = options.now ?? wallSeconds;
    this.anchorClock = this.readClock(false);
  }

  get state(): PlaybackState {
    return this.stateValue;
  }

  get currentSessionId(): number {
    return this.sessionId;
  }

  now(): number {
    if (this.stateValue !== "playing") return this.anchor;
    const elapsed = Math.max(0, this.readClock(this.useAudio) - this.anchorClock);
    return Math.max(0, this.anchor + elapsed * this.rate);
  }

  async start(time: number, sessionId: number): Promise<void> {
    const audio = this.getAudioClock();
    if (audio && audio.state !== "running") {
      try {
        await audio.resume();
      } catch {
        // 音频不可用不阻止画面播放。
      }
    }
    this.anchor = Math.max(0, time);
    this.anchorClock = this.readClock(this.audioRunning());
    this.useAudio = this.audioRunning();
    this.rate = 1;
    this.sessionId = sessionId;
    this.stateValue = "playing";
  }

  pause(): number {
    const time = this.now();
    this.anchor = time;
    this.stateValue = "paused";
    return time;
  }

  async resume(): Promise<void> {
    if (this.stateValue !== "paused") return;
    const audio = this.getAudioClock();
    if (audio && audio.state !== "running") {
      try {
        await audio.resume();
      } catch {
        // 继续用墙钟。
      }
    }
    this.useAudio = this.audioRunning();
    this.anchorClock = this.readClock(this.useAudio);
    this.stateValue = "playing";
  }

  seek(time: number): void {
    this.anchor = Math.max(0, time);
    this.anchorClock = this.readClock(this.useAudio);
    if (this.stateValue === "ended") this.stateValue = "paused";
  }

  stop(): void {
    this.anchor = 0;
    this.anchorClock = this.readClock(this.useAudio);
    this.stateValue = "stopped";
  }

  setRate(rate: number): void {
    if (this.stateValue !== "playing") {
      this.rate = Math.max(0.1, rate);
      return;
    }
    const current = this.now();
    this.anchor = current;
    this.anchorClock = this.readClock(this.useAudio);
    this.rate = Math.max(0.1, rate);
  }

  dispose(): void {
    this.stateValue = "stopped";
    this.sessionId += 1;
  }

  private audioRunning(): boolean {
    return this.getAudioClock()?.state === "running";
  }

  private readClock(useAudio: boolean): number {
    if (useAudio) {
      const audio = this.getAudioClock();
      if (audio?.state === "running") return audio.currentTime;
    }
    return this.wall();
  }
}
