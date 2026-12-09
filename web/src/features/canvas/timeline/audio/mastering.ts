/**
 * 时间线主输出 mastering：防止 +dB 片段增益或多轨叠加把超过 0 dBFS 的样本
 * 直接送入扬声器 / AAC 编码器造成硬削波。
 *
 * 预览与 OpenCut classic 相同：DynamicsCompressor + 0.98 输出增益。
 * 导出按 5 秒分块独立离线渲染，原生压缩器无法跨 OfflineAudioContext 保持状态，
 * 因此使用同一静态曲线与时间参数的样本级 lookahead 限幅器，状态跨块延续；
 * 若每块新建压缩器，包络会在每 5 秒边界重置，产生可闻的泵动。
 */

/** 与 OpenCut classic `audio-mastering.ts` 对齐的限幅参数 */
export const TIMELINE_MASTER_LIMITER_THRESHOLD_DB = -1;
export const TIMELINE_MASTER_LIMITER_RATIO = 20;
export const TIMELINE_MASTER_LIMITER_ATTACK_SECONDS = 0.001;
export const TIMELINE_MASTER_LIMITER_RELEASE_SECONDS = 0.12;
/** 导出限幅器的前瞻窗口：在峰值到达输出前压低增益，避免首个过载样本漏出 */
export const TIMELINE_MASTER_LIMITER_LOOKAHEAD_SECONDS = 0.005;
/** 输出 headroom（线性）；与阈值共同决定最终峰值 */
export const TIMELINE_MASTER_OUTPUT_GAIN = 0.98;

const THRESHOLD_GAIN = 10 ** (TIMELINE_MASTER_LIMITER_THRESHOLD_DB / 20);
const RATIO_EXPONENT = 1 - 1 / TIMELINE_MASTER_LIMITER_RATIO;

export interface TimelineMasteringChain {
  /** 链入口：预览主 GainNode 连接到它 */
  readonly input: AudioNode;
  /** 断开链内节点；scheduler 释放或切换 AudioContext 时调用 */
  disconnect(): void;
}

/**
 * 预览 master 输出链：input → DynamicsCompressor → 0.98 gain → destination。
 * 参数与 OpenCut classic 的 `createAudioMasteringChain` 一致。
 */
export function createTimelineMasteringChain(
  context: BaseAudioContext,
  destination: AudioNode,
): TimelineMasteringChain {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = TIMELINE_MASTER_LIMITER_THRESHOLD_DB;
  limiter.knee.value = 0;
  limiter.ratio.value = TIMELINE_MASTER_LIMITER_RATIO;
  limiter.attack.value = TIMELINE_MASTER_LIMITER_ATTACK_SECONDS;
  limiter.release.value = TIMELINE_MASTER_LIMITER_RELEASE_SECONDS;
  const headroom = context.createGain();
  headroom.gain.value = TIMELINE_MASTER_OUTPUT_GAIN;
  limiter.connect(headroom);
  headroom.connect(destination);
  return {
    input: limiter,
    disconnect() {
      limiter.disconnect();
      headroom.disconnect();
    },
  };
}

export interface TimelineLimiterOutput {
  /** 已经可以输出的平面缓冲，每个声道长度均为 `frames` */
  readonly channels: Float32Array[];
  readonly frames: number;
}

/**
 * 导出用跨块流式限幅器。
 *
 * 增益包络：
 * - 每次输出第 n 帧时，取输入窗口 [n, n + lookahead] 的峰值，按 20:1 静态曲线
 *   计算目标增益；lookahead 让增益在实际峰值输出前开始下降；
 * - attack 为线性斜率（1 个 attack 窗口内可从 1 降到 0），保证窗口内出现的任何
 *   峰值在到达输出时增益已经就位；release 为指数恢复；
 * - 立体声联动：逐帧取各声道绝对值最大者计算一个共享增益，保持声像。
 *
 * 输出第 n 帧需要等待其后 lookahead 帧到齐，因此 `process()` 的输出比输入短
 * lookahead（首块更短）；调用方在全部输入结束后必须调用一次 `flush()`，
 * 由它补齐尾部。所有输出拼接后与输入总帧数严格一致，不改变时长。
 */
export class TimelineMasterLimiter {
  private readonly channelCount: number;
  private readonly lookaheadFrames: number;
  private readonly attackDelta: number;
  private readonly releaseCoefficient: number;
  private readonly ring: Float32Array[];
  private readonly ringCapacity: number;
  private readonly dequeIndex: Float64Array;
  private readonly dequePeak: Float32Array;
  private readonly dequeCapacity: number;
  private ringStart = 0;
  private pendingFrames = 0;
  private receivedFrames = 0;
  private dequeHead = 0;
  private dequeSize = 0;
  private gain = 1;
  private started = false;
  private flushed = false;

  constructor(sampleRate: number, channelCount: number) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new RangeError(`无效采样率：${sampleRate}`);
    }
    if (!Number.isInteger(channelCount) || channelCount < 1) {
      throw new RangeError(`无效声道数：${channelCount}`);
    }
    this.channelCount = channelCount;
    this.lookaheadFrames = Math.max(1, Math.round(sampleRate * TIMELINE_MASTER_LIMITER_LOOKAHEAD_SECONDS));
    const attackFrames = Math.max(1, Math.round(sampleRate * TIMELINE_MASTER_LIMITER_ATTACK_SECONDS));
    this.attackDelta = 1 / attackFrames;
    this.releaseCoefficient = 1 - Math.exp(-1 / (sampleRate * TIMELINE_MASTER_LIMITER_RELEASE_SECONDS));
    this.ringCapacity = this.lookaheadFrames + 1;
    this.ring = Array.from({ length: channelCount }, () => new Float32Array(this.ringCapacity));
    this.dequeCapacity = this.lookaheadFrames + 2;
    this.dequeIndex = new Float64Array(this.dequeCapacity);
    this.dequePeak = new Float32Array(this.dequeCapacity);
  }

  /** 输入一段连续平面缓冲；返回已经可以输出的帧（不含仍在 lookahead 中的尾部） */
  process(channels: readonly Float32Array[], frames: number = channels[0]?.length ?? 0): TimelineLimiterOutput {
    if (this.flushed) throw new Error("TimelineMasterLimiter 已 flush，不能继续写入");
    if (channels.length !== this.channelCount) {
      throw new RangeError(`声道数不匹配：期望 ${this.channelCount}，实际 ${channels.length}`);
    }
    if (!Number.isInteger(frames) || frames < 0) throw new RangeError(`无效帧数：${frames}`);
    for (const channel of channels) {
      if (channel.length < frames) throw new RangeError("输入缓冲长度不足");
    }
    return this.processInternal(channels, frames);
  }

  /**
   * 全部输入结束后调用一次：喂入 lookahead 长度的零帧，把仍在延迟窗口中的音频
   * 推出。返回的帧数等于此前尚未输出的输入帧数；重复调用返回空结果。
   */
  flush(): TimelineLimiterOutput {
    if (this.flushed) {
      return { channels: Array.from({ length: this.channelCount }, () => new Float32Array(0)), frames: 0 };
    }
    this.flushed = true;
    const silence = Array.from({ length: this.channelCount }, () => new Float32Array(this.lookaheadFrames));
    return this.processInternal(silence, this.lookaheadFrames);
  }

  private processInternal(channels: readonly Float32Array[], frames: number): TimelineLimiterOutput {
    const output = Array.from({ length: this.channelCount }, () => new Float32Array(frames));
    let emitted = 0;
    for (let frame = 0; frame < frames; frame += 1) {
      let peak = 0;
      for (let channel = 0; channel < this.channelCount; channel += 1) {
        const value = Math.abs(channels[channel]![frame]!);
        if (value > peak) peak = value;
      }
      this.pushFrame(channels, frame, peak);
      if (this.pendingFrames > this.lookaheadFrames) {
        this.emitFrame(output, emitted);
        emitted += 1;
      }
    }
    return {
      channels: output.map((channel) => channel.subarray(0, emitted)),
      frames: emitted,
    };
  }

  private pushFrame(channels: readonly Float32Array[], frame: number, peak: number): void {
    const slot = (this.ringStart + this.pendingFrames) % this.ringCapacity;
    for (let channel = 0; channel < this.channelCount; channel += 1) {
      this.ring[channel]![slot] = channels[channel]![frame]!;
    }
    const index = this.receivedFrames;
    // 单调递减队列：队首始终是窗口内峰值；新帧弹出所有不大于它的旧帧
    while (this.dequeSize > 0) {
      const back = (this.dequeHead + this.dequeSize - 1) % this.dequeCapacity;
      if (this.dequePeak[back]! > peak) break;
      this.dequeSize -= 1;
    }
    const entry = (this.dequeHead + this.dequeSize) % this.dequeCapacity;
    this.dequeIndex[entry] = index;
    this.dequePeak[entry] = peak;
    this.dequeSize += 1;
    this.receivedFrames += 1;
    this.pendingFrames += 1;
  }

  private emitFrame(output: Float32Array[], outIndex: number): void {
    const emittedIndex = this.receivedFrames - this.pendingFrames;
    const windowPeak = this.dequePeak[this.dequeHead]!;
    this.updateGain(this.targetGain(windowPeak));

    const gain = this.gain * TIMELINE_MASTER_OUTPUT_GAIN;
    const slot = this.ringStart;
    for (let channel = 0; channel < this.channelCount; channel += 1) {
      // 20:1 曲线在极端输入下仍可能略高于 0 dBFS；最终按 headroom 钳制，
      // 与 OpenCut 导出对整段混音做的 `clampAudioBufferPeak(0.98)` 一致。
      const value = this.ring[channel]![slot]! * gain;
      output[channel]![outIndex] = Math.max(
        -TIMELINE_MASTER_OUTPUT_GAIN,
        Math.min(TIMELINE_MASTER_OUTPUT_GAIN, value),
      );
    }

    this.ringStart = (this.ringStart + 1) % this.ringCapacity;
    this.pendingFrames -= 1;
    while (this.dequeSize > 0 && this.dequeIndex[this.dequeHead]! <= emittedIndex) {
      this.dequeHead = (this.dequeHead + 1) % this.dequeCapacity;
      this.dequeSize -= 1;
    }
  }

  private targetGain(peak: number): number {
    if (!(peak > THRESHOLD_GAIN)) return 1;
    return (THRESHOLD_GAIN / peak) ** RATIO_EXPONENT;
  }

  private updateGain(target: number): void {
    if (!this.started) {
      // 启动首帧立即就位：若窗口内已有峰值，不能从 1 开始 attack
      this.started = true;
      this.gain = Math.min(this.gain, target);
      return;
    }
    if (target < this.gain) {
      this.gain = Math.max(target, this.gain - this.attackDelta);
    } else {
      this.gain += (target - this.gain) * this.releaseCoefficient;
      if (this.gain > target) this.gain = target;
    }
  }
}

/** 把限幅输出包装成编码器可接受的 AudioBuffer；`frames` 必须大于 0 */
export function createTimelineLimiterBuffer(
  output: TimelineLimiterOutput,
  sampleRate: number,
): AudioBuffer {
  if (output.frames <= 0) throw new RangeError("限幅输出为空，不能创建 AudioBuffer");
  const buffer = new AudioBuffer({
    length: output.frames,
    numberOfChannels: output.channels.length,
    sampleRate,
  });
  for (let channel = 0; channel < output.channels.length; channel += 1) {
    buffer.getChannelData(channel).set(output.channels[channel]!);
  }
  return buffer;
}
