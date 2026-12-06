import { describe, expect, it } from "vitest";

import {
  type ResampledAudioChunk,
  type ResamplerAudioContext,
  StreamingAudioResampler,
} from "@/features/canvas/timeline/audio/audio-resampler";

interface FakeBuffer {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}

function bufferOf(rate: number, channels: Float32Array[]): FakeBuffer {
  return {
    numberOfChannels: channels.length,
    length: channels[0]!.length,
    sampleRate: rate,
    duration: channels[0]!.length / rate,
    getChannelData: (channel) => channels[channel]!,
  };
}

function contextOf(rate: number): ResamplerAudioContext {
  return {
    sampleRate: rate,
    createBuffer: (numberOfChannels, length, sampleRate) => bufferOf(
      sampleRate,
      Array.from({ length: numberOfChannels }, () => new Float32Array(length)),
    ) as unknown as AudioBuffer,
  };
}

function sine(rate: number, seconds: number, frequency: number, amplitude = 0.5, phase = 0): Float32Array {
  const frames = Math.round(rate * seconds);
  const samples = new Float32Array(frames);
  for (let index = 0; index < frames; index += 1) {
    samples[index] = amplitude * Math.sin((2 * Math.PI * frequency * index) / rate + phase);
  }
  return samples;
}

/** 以完整源数组为参照的连续线性重采样（与流式实现使用同一插值定义）。 */
function referenceResample(source: Float32Array, sourceRate: number, targetRate: number, frames: number): Float32Array {
  const output = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    const position = (frame * sourceRate) / targetRate;
    const lower = Math.floor(position);
    const upper = Math.min(lower + 1, source.length - 1);
    const fraction = position - lower;
    output[frame] = source[lower]! + fraction * (source[upper]! - source[lower]!);
  }
  return output;
}

function maxError(actual: Float32Array, expected: Float32Array): number {
  let error = 0;
  const length = Math.min(actual.length, expected.length);
  for (let index = 0; index < length; index += 1) {
    error = Math.max(error, Math.abs(actual[index]! - expected[index]!));
  }
  return error;
}

describe("StreamingAudioResampler", () => {
  it("跨解码块连续重采样，输出块在目标采样率上无缝衔接", () => {
    const sourceRate = 32_000;
    const targetRate = 44_100;
    const chunkFrames = 1024;
    const source = sine(sourceRate, 1, 440);
    const resampler = new StreamingAudioResampler(contextOf(targetRate));
    const chunks: ResampledAudioChunk[] = [];
    for (let start = 0; start < source.length; start += chunkFrames) {
      const frames = Math.min(chunkFrames, source.length - start);
      const buffer = bufferOf(sourceRate, [source.slice(start, start + frames)]);
      chunks.push(...resampler.push(buffer as unknown as AudioBuffer, start / sourceRate));
    }
    chunks.push(...resampler.flush());

    expect(chunks.length).toBeGreaterThan(1);
    const samples = new Float32Array(chunks.reduce((total, chunk) => total + chunk.buffer.length, 0));
    let offset = 0;
    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index]!;
      expect(chunk.buffer.sampleRate).toBe(targetRate);
      expect(chunk.duration).toBeCloseTo(chunk.buffer.length / targetRate, 10);
      samples.set(chunk.buffer.getChannelData(0), offset);
      if (index > 0) {
        const previous = chunks[index - 1]!;
        expect(chunk.timestamp).toBeCloseTo(previous.timestamp + previous.duration, 9);
        if (chunk.buffer.length > 1 && offset + 1 < samples.length) {
          // 块边界处不得出现单采样点跳变（爆音）。440 Hz 正弦的二阶差分理论上界约 0.002。
          const d2 = Math.abs(
            samples[offset + 1]! - 2 * samples[offset]! + samples[offset - 1]!,
          );
          expect(d2).toBeLessThan(0.01);
        }
      }
      offset += chunk.buffer.length;
    }

    const reference = referenceResample(source, sourceRate, targetRate, samples.length);
    expect(samples.length).toBe(Math.ceil((source.length * targetRate) / sourceRate));
    expect(maxError(samples, reference)).toBeLessThan(1e-5);
  });

  it("输出原点锚定到给定源时间，跳过首块之前的静音", () => {
    const sourceRate = 32_000;
    const targetRate = 44_100;
    const source = sine(sourceRate, 0.5, 440);
    const origin = -0.25;
    const resampler = new StreamingAudioResampler(contextOf(targetRate), { origin });
    const chunks = [
      ...resampler.push(bufferOf(sourceRate, [source]) as unknown as AudioBuffer, 0),
      ...resampler.flush(),
    ];

    // 首块数据从源时间 0 开始，输出网格锚定在 -0.25s：首帧恰为 0s。
    expect(chunks[0]!.timestamp).toBeCloseTo(0, 9);
    expect(chunks[0]!.buffer.getChannelData(0)[0]).toBeCloseTo(source[0]!, 6);
    for (const chunk of chunks) {
      const gridFrame = (chunk.timestamp - origin) * targetRate;
      expect(gridFrame).toBeCloseTo(Math.round(gridFrame), 6);
      expect(chunk.timestamp).toBeGreaterThanOrEqual(0);
    }
  });

  it("逐通道独立重采样，保留立体声声像", () => {
    const sourceRate = 48_000;
    const targetRate = 44_100;
    const left = sine(sourceRate, 0.4, 330, 0.4);
    const right = sine(sourceRate, 0.4, 660, 0.3, 0.5);
    const resampler = new StreamingAudioResampler(contextOf(targetRate));
    const chunks = [
      ...resampler.push(bufferOf(sourceRate, [left, right]) as unknown as AudioBuffer, 0),
      ...resampler.flush(),
    ];
    const outputLeft = new Float32Array(chunks.reduce((total, chunk) => total + chunk.buffer.length, 0));
    const outputRight = new Float32Array(outputLeft.length);
    let offset = 0;
    for (const chunk of chunks) {
      expect(chunk.buffer.numberOfChannels).toBe(2);
      outputLeft.set(chunk.buffer.getChannelData(0), offset);
      outputRight.set(chunk.buffer.getChannelData(1), offset);
      offset += chunk.buffer.length;
    }
    expect(maxError(outputLeft, referenceResample(left, sourceRate, targetRate, outputLeft.length)))
      .toBeLessThan(1e-5);
    expect(maxError(outputRight, referenceResample(right, sourceRate, targetRate, outputRight.length)))
      .toBeLessThan(1e-5);
  });
});
