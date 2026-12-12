/**
 * MasterClock：运行中的 AudioContext 优先，其它情况用单调墙钟。
 *
 * 播放前显式等待 resume；时钟切换时重锚，时间不跳变。
 * 时间基准只有一个：播放中一旦音频时钟停止运行或提供者被替换，先用旧基准
 * 算出当前逻辑时间并以该时间重新锚定，再切换基准；计算 elapsed 时绝不把
 * 音频锚点与墙钟读数混用。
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
  private audioProvider: AudioClockProvider | null = null;
  private lastAudioTime = 0;
  private startEpoch = 0;

  constructor(options: MasterClockOptions = {}) {
    this.getAudioClock = options.getAudioClock ?? (() => null);
    this.wall = options.now ?? wallSeconds;
    this.anchorClock = this.wall();
  }

  get state(): PlaybackState {
    return this.stateValue;
  }

  get currentSessionId(): number {
    return this.sessionId;
  }

  now(): number {
    if (this.stateValue !== "playing") return this.anchor;
    this.syncClockSource();
    const elapsed = Math.max(0, this.readClock() - this.anchorClock);
    return Math.max(0, this.anchor + elapsed * this.rate);
  }

  async start(time: number, sessionId: number): Promise<boolean> {
    const epoch = ++this.startEpoch;
    const audio = this.getAudioClock();
    if (audio && audio.state !== "running") {
      try {
        await audio.resume();
      } catch {
        // 音频不可用不阻止画面播放。
      }
    }
    // resume 期间可能已 pause / seek / stop，旧启动不得提交到时钟。
    if (epoch !== this.startEpoch) return false;
    this.anchor = Math.max(0, time);
    this.rate = 1;
    this.sessionId = sessionId;
    this.bindClockSource();
    this.stateValue = "playing";
    return true;
  }

  cancelStart(): void {
    this.startEpoch += 1;
  }

  pause(): number {
    this.startEpoch += 1;
    const time = this.now();
    this.anchor = time;
    this.stateValue = "paused";
    return time;
  }

  async resume(): Promise<void> {
    if (this.stateValue !== "paused") return;
    const epoch = this.startEpoch;
    const audio = this.getAudioClock();
    if (audio && audio.state !== "running") {
      try {
        await audio.resume();
      } catch {
        // 继续用墙钟。
      }
    }
    if (epoch !== this.startEpoch || this.stateValue !== "paused") return;
    this.bindClockSource();
    this.stateValue = "playing";
  }

  seek(time: number): void {
    this.startEpoch += 1;
    this.anchor = Math.max(0, time);
    if (this.stateValue === "ended") this.stateValue = "paused";
    this.bindClockSource();
  }

  stop(): void {
    this.startEpoch += 1;
    this.anchor = 0;
    this.anchorClock = this.wall();
    this.useAudio = false;
    this.audioProvider = null;
    this.stateValue = "stopped";
  }

  setRate(rate: number): void {
    if (this.stateValue !== "playing") {
      this.rate = Math.max(0.1, rate);
      return;
    }
    const current = this.now();
    this.anchor = current;
    this.bindClockSource();
    this.rate = Math.max(0.1, rate);
  }

  dispose(): void {
    this.startEpoch += 1;
    this.stateValue = "stopped";
    this.sessionId += 1;
  }

  /** 以当前逻辑时间重新锚定，再绑定当前可用的时钟基准。 */
  private bindClockSource(): void {
    const audio = this.getAudioClock();
    this.useAudio = audio?.state === "running";
    this.audioProvider = this.useAudio ? audio : null;
    this.anchorClock = this.readClock();
  }

  /**
   * 播放中的基准漂移检测：音频从 running 变为其它状态、提供者被替换或消失
   * 时，先用旧基准把逻辑时间推进到切换点，再从该点改用新基准。
   */
  private syncClockSource(): void {
    if (!this.useAudio) return;
    const audio = this.getAudioClock();
    if (audio && audio === this.audioProvider && audio.state === "running") return;
    const current = this.anchor
      + Math.max(0, this.readAudioTime() - this.anchorClock) * this.rate;
    this.anchor = Math.max(0, current);
    this.useAudio = audio?.state === "running";
    this.audioProvider = this.useAudio ? audio : null;
    this.anchorClock = this.readClock();
  }

  private readClock(): number {
    return this.useAudio ? this.readAudioTime() : this.wall();
  }

  /**
   * AudioContext 暂停后 currentTime 停在暂停时刻；读取它作为切换点仍是旧
   * 基准的有效读数。上下文关闭等异常保留最后一次读数，不回退到墙钟。
   */
  private readAudioTime(): number {
    const audio = this.audioProvider;
    if (!audio) return this.lastAudioTime;
    try {
      this.lastAudioTime = audio.currentTime;
    } catch {
      // 保留 lastAudioTime。
    }
    return this.lastAudioTime;
  }
}
