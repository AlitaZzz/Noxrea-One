import type { SignalsmithStretch } from "signalsmith-stretch-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createStreamingPitchStretcher,
  loadSignalsmithStretch,
  type PitchStretchChunkData,
  type StreamingPitchStretcher,
} from "@/features/canvas/timeline/audio/pitch-stretcher";

function sine(
  sampleRate: number,
  seconds: number,
  frequency: number,
  amplitude = 0.5,
): Float32Array {
  const frames = Math.round(sampleRate * seconds);
  const samples = new Float32Array(frames);
  for (let index = 0; index < frames; index += 1) {
    samples[index] = amplitude * Math.sin((2 * Math.PI * frequency * index) / sampleRate);
  }
  return samples;
}

function pushInChunks(
  stretcher: StreamingPitchStretcher,
  channels: Float32Array[],
  chunkFrames = 2048,
): PitchStretchChunkData[] {
  const chunks: PitchStretchChunkData[] = [];
  const frames = channels[0]!.length;
  for (let offset = 0; offset < frames; offset += chunkFrames) {
    const end = Math.min(offset + chunkFrames, frames);
    chunks.push(...stretcher.push(channels.map((channel) => channel.subarray(offset, end))));
  }
  return chunks;
}

function concatenate(chunks: readonly PitchStretchChunkData[], channel = 0): Float32Array {
  const frames = totalFrames(chunks);
  const output = new Float32Array(frames);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk.channels[channel]!, offset);
    offset += chunk.channels[channel]!.length;
  }
  return output;
}

/** 以向上过零点估计基频；首尾静音不影响两端过零点之间的时间跨度。 */
function estimateFrequency(samples: Float32Array, sampleRate: number): number {
  let firstCrossing = -1;
  let lastCrossing = -1;
  let crossings = 0;
  let previous = samples[0] ?? 0;
  for (let index = 1; index < samples.length; index += 1) {
    const value = samples[index]!;
    if (previous <= 0 && value > 0) {
      crossings += 1;
      if (firstCrossing < 0) firstCrossing = index;
      lastCrossing = index;
    }
    previous = value;
  }
  if (firstCrossing < 0 || lastCrossing <= firstCrossing) return 0;
  return ((crossings - 1) * sampleRate) / (lastCrossing - firstCrossing);
}

function totalFrames(chunks: readonly PitchStretchChunkData[]): number {
  return chunks.reduce((sum, chunk) => sum + chunk.channels[0]!.length, 0);
}

function expectContinuousChunks(chunks: readonly PitchStretchChunkData[]): number {
  let expectedOffset = 0;
  for (const chunk of chunks) {
    expect(chunk.frameOffset).toBe(expectedOffset);
    expect(chunk.channels[0]!.length).toBeLessThanOrEqual(8192);
    const frames = chunk.channels[0]!.length;
    for (const channel of chunk.channels) expect(channel.length).toBe(frames);
    expectedOffset += frames;
  }
  return expectedOffset;
}

describe("createStreamingPitchStretcher", () => {
  let engine: SignalsmithStretch;

  beforeAll(async () => {
    engine = await loadSignalsmithStretch();
  });

  afterAll(() => {
    engine.dispose();
  });

  async function create(sampleRate: number, rate: number, channels: number) {
    return createStreamingPitchStretcher({ engine, sampleRate, rate, channels });
  }

  it("0.5×/2×/5× 保持基频并按时长比例伸缩，输出块有界", async () => {
    const sampleRate = 48_000;
    for (const rate of [0.5, 2, 5]) {
      const inputSeconds = rate === 5 ? 1.5 : 1;
      const input = sine(sampleRate, inputSeconds, 440);
      const stretcher = await create(sampleRate, rate, 1);
      try {
        const chunks = pushInChunks(stretcher, [input]);
        chunks.push(...stretcher.pushSilence(Math.ceil(sampleRate * 0.5)));
        chunks.push(...stretcher.finish());

        const produced = totalFrames(chunks);
        expect(produced).toBe(expectContinuousChunks(chunks));
        expect(stretcher.producedFrames).toBe(produced);
        const theoretical = (input.length + sampleRate * 0.5) / rate;
        expect(produced).toBeGreaterThan(theoretical * 0.95);
        expect(produced).toBeLessThan(theoretical * 1.05);

        // 只统计有声段：finish 冲出的尾部是输入静音/预卷的残余，会污染过零点跨度。
        const tone = concatenate(chunks).subarray(0, Math.round(input.length / rate));
        const frequency = estimateFrequency(tone, sampleRate);
        expect(frequency).toBeGreaterThan(440 * 0.94);
        expect(frequency).toBeLessThan(440 * 1.06);
      } finally {
        stretcher.dispose();
      }
    }
  });

  it("0.01× 用两级级联输出约 100 倍时长，且单块不超过 8192 帧", async () => {
    // 用较低采样率覆盖同一时长，避免 48kHz × 100 倍在单测中分配上百 MB。
    const sampleRate = 8_000;
    const input = sine(sampleRate, 2, 440);
    const stretcher = await create(sampleRate, 0.01, 1);
    try {
      const chunks = pushInChunks(stretcher, [input]);
      chunks.push(...stretcher.pushSilence(Math.ceil(sampleRate * 0.5)));
      chunks.push(...stretcher.finish());

      const produced = totalFrames(chunks);
      expect(produced).toBe(expectContinuousChunks(chunks));
      expect(chunks.length).toBeGreaterThan(1);
      const theoretical = (input.length + sampleRate * 0.5) / 0.01;
      expect(produced).toBeGreaterThan(theoretical * 0.95);
      expect(produced).toBeLessThan(theoretical * 1.05);

      const tone = concatenate(chunks).subarray(0, Math.round(input.length / 0.01));
      const frequency = estimateFrequency(tone, sampleRate);
      expect(frequency).toBeGreaterThan(440 * 0.94);
      expect(frequency).toBeLessThan(440 * 1.06);
    } finally {
      stretcher.dispose();
    }
  });

  it("mono 源还原单声道，stereo 源左右声道独立伸缩", async () => {
    const sampleRate = 48_000;
    const monoInput = sine(sampleRate, 0.5, 440);
    const monoStretcher = await create(sampleRate, 2, 1);
    try {
      const monoChunks = pushInChunks(monoStretcher, [monoInput]);
      monoChunks.push(...monoStretcher.finish());
      expect(monoChunks.length).toBeGreaterThan(0);
      for (const chunk of monoChunks) expect(chunk.channels).toHaveLength(1);
    } finally {
      monoStretcher.dispose();
    }

    const left = sine(sampleRate, 0.5, 440);
    const right = sine(sampleRate, 0.5, 880);
    const stereoStretcher = await create(sampleRate, 2, 2);
    try {
      const stereoChunks = pushInChunks(stereoStretcher, [left, right]);
      stereoChunks.push(...stereoStretcher.finish());
      expect(stereoChunks.length).toBeGreaterThan(0);
      for (const chunk of stereoChunks) expect(chunk.channels).toHaveLength(2);
      const toneFrames = Math.round(left.length / 2);
      const leftFrequency = estimateFrequency(
        concatenate(stereoChunks, 0).subarray(0, toneFrames),
        sampleRate,
      );
      const rightFrequency = estimateFrequency(
        concatenate(stereoChunks, 1).subarray(0, toneFrames),
        sampleRate,
      );
      expect(leftFrequency).toBeGreaterThan(440 * 0.94);
      expect(leftFrequency).toBeLessThan(440 * 1.06);
      expect(rightFrequency).toBeGreaterThan(880 * 0.94);
      expect(rightFrequency).toBeLessThan(880 * 1.06);
    } finally {
      stereoStretcher.dispose();
    }
  });

  it("finish 冲出尾部，输出总长与输入成比例且帧号连续", async () => {
    const sampleRate = 48_000;
    const input = sine(sampleRate, 0.5, 440);
    const stretcher = await create(sampleRate, 0.5, 1);
    try {
      const chunks = pushInChunks(stretcher, [input]);
      const before = totalFrames(chunks);
      const flushed = stretcher.finish();
      expect(flushed.length).toBeGreaterThan(0);

      const all = [...chunks, ...flushed];
      const after = totalFrames(all);
      expect(after).toBeGreaterThan(before);
      expect(after).toBe(expectContinuousChunks(all));
      expect(stretcher.producedFrames).toBe(after);
      expect(after).toBeGreaterThanOrEqual(input.length / 0.5 - 4);
      expect(after).toBeLessThanOrEqual(input.length / 0.5 + 4);

      expect(stretcher.finish()).toEqual([]);
    } finally {
      stretcher.dispose();
    }
  });

  it("通道数不符或已结束后继续喂入会报错", async () => {
    const stretcher = await create(48_000, 2, 2);
    try {
      expect(() => stretcher.push([new Float32Array(128)])).toThrow(RangeError);
      expect(() =>
        stretcher.push([new Float32Array(128), new Float32Array(64)]),
      ).toThrow(RangeError);
      stretcher.finish();
      expect(() =>
        stretcher.push([new Float32Array(128), new Float32Array(128)]),
      ).toThrow("already finished");
    } finally {
      stretcher.dispose();
    }
  });
});
