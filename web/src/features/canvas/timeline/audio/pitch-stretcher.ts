/**
 * 流式保持音高时间伸缩核心：Signalsmith Stretch WASM 处理器。
 *
 * 只运行在导出 Worker 与单测中（预览在 AudioWorklet 内运行同一算法的官方实现，
 * 见 `pitch-worklet.ts`）。输入/输出均为非交错 PCM；输入采样率必须已由
 * `StreamingAudioResampler` 对齐到目标采样率。
 *
 * - `timeRatio = 1 / rate`；rate 越低输出越长。官方流式 API 限制 timeRatio
 *   [0.02, 50]；0.02 以下（即 rate < 0.02）用两级伸缩级联，每级比例不超过 50。
 * - 流式输出开头包含 `latencyFrames` 帧预卷；逐级裁掉预卷后再交给下一级/调用方，
 *   使输出时间线与输入严格对齐，且最终长度等于 `输入帧数 × timeRatio`。
 * - 每次 `push` 的输出按 ≤8192 帧切块，并由调用方按块帧号排程。
 */
import {
  createSignalsmithStretch,
  type SignalsmithStretch,
  type SignalsmithStretchStreamProcessor,
} from "signalsmith-stretch-js";

export interface PitchStretchChunkData {
  /** 该块第 0 帧在伸缩输出中的绝对帧号（自伸缩开始计）。 */
  readonly frameOffset: number;
  /** 非交错通道数据；每声道帧数一致。 */
  readonly channels: Float32Array[];
}

export interface StreamingPitchStretcher {
  /** 已产出的输出总帧数（已裁掉预卷）。 */
  readonly producedFrames: number;
  /** 单次喂入的输入帧数上限；调用方补齐静音时据此分片。 */
  readonly feedFrames: number;
  push(channels: Float32Array[]): PitchStretchChunkData[];
  pushSilence(frames: number): PitchStretchChunkData[];
  /** 冲出处理器尾部，返回剩余输出；只能调用一次。 */
  finish(): PitchStretchChunkData[];
  dispose(): void;
}

export interface StreamingPitchStretcherOptions {
  readonly engine: SignalsmithStretch;
  readonly sampleRate: number;
  readonly rate: number;
  readonly channels: number;
}

const MAX_FEED_FRAMES = 4096;
const MIN_FEED_FRAMES = 128;
const MAX_OUTPUT_FRAMES = 8192;
/** 每次喂入的目标输出时长（按 rate 折算成输入帧数）；低速时小片喂入，输出有界。 */
const FEED_OUTPUT_SECONDS = 0.25;
/** 官方流式 API 的 timeRatio 上限。 */
const MAX_TIME_RATIO = 50;

/** 按块裁掉处理器输出开头的预卷帧；跨调用只丢弃整帧。 */
class LatencyTrimmer {
  private remaining: number;

  constructor(frames: number) {
    this.remaining = Math.max(0, Math.round(frames));
  }

  trim(channels: Float32Array[]): Float32Array[] | null {
    const frames = channels[0]?.length ?? 0;
    if (frames === 0) return null;
    if (this.remaining >= frames) {
      this.remaining -= frames;
      return null;
    }
    const skip = this.remaining;
    this.remaining = 0;
    return skip === 0 ? channels : channels.map((channel) => channel.subarray(skip));
  }
}

export async function createStreamingPitchStretcher(
  options: StreamingPitchStretcherOptions,
): Promise<StreamingPitchStretcher> {
  const { engine, sampleRate, rate, channels } = options;
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new RangeError(`invalid pitch stretch rate: ${rate}`);
  }
  if (!Number.isInteger(channels) || channels < 1) {
    throw new RangeError(`invalid pitch stretch channels: ${channels}`);
  }
  const timeRatio = 1 / rate;
  const feedFrames = Math.max(
    MIN_FEED_FRAMES,
    Math.min(MAX_FEED_FRAMES, Math.round(FEED_OUTPUT_SECONDS * sampleRate * rate)),
  );
  const stages: SignalsmithStretchStreamProcessor[] = [];
  let midTrimmer: LatencyTrimmer | null = null;
  /** 级联第二级单次可处理的输入上限；flush 尾部可能超过该值，需再分块。 */
  let secondBlockSize = 0;
  if (timeRatio > MAX_TIME_RATIO) {
    // 两级级联：每级比例 = sqrt(timeRatio)，0.01× 为 10× + 10×。
    const firstRatio = Math.sqrt(timeRatio);
    const secondRatio = timeRatio / firstRatio;
    const first = await engine.createStreamProcessor({
      sampleRate,
      channels,
      timeRatio: firstRatio,
      quality: "balanced",
      maxBlockSize: feedFrames,
    });
    stages.push(first);
    midTrimmer = new LatencyTrimmer(first.latencyFrames);
    secondBlockSize = Math.ceil(feedFrames * firstRatio) + 2;
    const second = await engine.createStreamProcessor({
      sampleRate,
      channels,
      timeRatio: secondRatio,
      quality: "balanced",
      maxBlockSize: secondBlockSize,
    });
    stages.push(second);
  } else {
    stages.push(await engine.createStreamProcessor({
      sampleRate,
      channels,
      timeRatio,
      quality: "balanced",
      maxBlockSize: feedFrames,
    }));
  }

  const finalStage = stages[stages.length - 1]!;
  const finalTrimmer = new LatencyTrimmer(finalStage.latencyFrames);
  let produced = 0;
  let finished = false;

  /** 级联第二级：普通喂入不超过 maxBlockSize，flush 尾部再按上限分块。 */
  const runSecond = (input: Float32Array[]): Float32Array[] => {
    const stage = stages[1]!;
    const frames = input[0]?.length ?? 0;
    if (frames <= secondBlockSize) return stage.process(input);
    const parts: Float32Array[][] = [];
    for (let offset = 0; offset < frames; offset += secondBlockSize) {
      const length = Math.min(secondBlockSize, frames - offset);
      parts.push(stage.process(input.map((channel) => channel.subarray(offset, offset + length))));
    }
    const total = parts.reduce((sum, part) => sum + (part[0]?.length ?? 0), 0);
    const merged = Array.from({ length: channels }, () => new Float32Array(total));
    let outputOffset = 0;
    for (const part of parts) {
      const partFrames = part[0]?.length ?? 0;
      part.forEach((channel, index) => merged[index]!.set(channel, outputOffset));
      outputOffset += partFrames;
    }
    return merged;
  };

  const emit = (output: PitchStretchChunkData[], channelsOut: Float32Array[] | null): void => {
    if (!channelsOut) return;
    const frames = channelsOut[0]?.length ?? 0;
    for (let offset = 0; offset < frames; offset += MAX_OUTPUT_FRAMES) {
      const length = Math.min(MAX_OUTPUT_FRAMES, frames - offset);
      output.push({
        frameOffset: produced,
        // 拷贝成独立缓冲：Worker 回传时按块转移，不能共享同一 ArrayBuffer。
        channels: channelsOut.map((channel) => channel.slice(offset, offset + length)),
      });
      produced += length;
    }
  };

  const processInto = (
    output: PitchStretchChunkData[],
    input: Float32Array[],
  ): void => {
    if (stages.length === 1) {
      emit(output, finalTrimmer.trim(finalStage.process(input)));
      return;
    }
    const mid = midTrimmer!.trim(stages[0]!.process(input));
    if (!mid) return;
    emit(output, finalTrimmer.trim(runSecond(mid)));
  };

  return {
    get producedFrames() {
      return produced;
    },
    get feedFrames() {
      return feedFrames;
    },
    push(input: Float32Array[]): PitchStretchChunkData[] {
      if (finished) throw new Error("pitch stretcher is already finished");
      if (input.length !== channels) {
        throw new RangeError(`expected ${channels} channels, got ${input.length}`);
      }
      const frames = input[0]?.length ?? 0;
      if (frames === 0) return [];
      for (const channel of input) {
        if (!(channel instanceof Float32Array) || channel.length !== frames) {
          throw new RangeError("pitch stretcher channels must be equal-length Float32Array");
        }
      }
      const output: PitchStretchChunkData[] = [];
      for (let offset = 0; offset < frames; offset += feedFrames) {
        const length = Math.min(feedFrames, frames - offset);
        processInto(output, input.map((channel) => channel.subarray(offset, offset + length)));
      }
      return output;
    },
    pushSilence(frames: number): PitchStretchChunkData[] {
      if (finished) throw new Error("pitch stretcher is already finished");
      if (!Number.isFinite(frames) || frames <= 0) return [];
      const output: PitchStretchChunkData[] = [];
      let remaining = Math.floor(frames);
      while (remaining > 0) {
        const length = Math.min(feedFrames, remaining);
        processInto(
          output,
          Array.from({ length: channels }, () => new Float32Array(length)),
        );
        remaining -= length;
      }
      return output;
    },
    finish(): PitchStretchChunkData[] {
      if (finished) return [];
      finished = true;
      const output: PitchStretchChunkData[] = [];
      if (stages.length === 1) {
        emit(output, finalTrimmer.trim(finalStage.flush()));
      } else {
        const mid = midTrimmer!.trim(stages[0]!.flush());
        if (mid) emit(output, finalTrimmer.trim(runSecond(mid)));
        emit(output, finalTrimmer.trim(stages[1]!.flush()));
      }
      return output;
    },
    dispose(): void {
      for (const stage of stages) {
        if (!stage.disposed) stage.dispose();
      }
    },
  };
}

/** 导出/Worker 共用的引擎加载入口；WASM 只加载一次。 */
export function loadSignalsmithStretch(): Promise<SignalsmithStretch> {
  return createSignalsmithStretch();
}
