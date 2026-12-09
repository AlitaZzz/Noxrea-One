import { describe, expect, it } from "vitest";

import {
  TIMELINE_MASTER_LIMITER_ATTACK_SECONDS,
  TIMELINE_MASTER_LIMITER_LOOKAHEAD_SECONDS,
  TIMELINE_MASTER_LIMITER_RATIO,
  TIMELINE_MASTER_LIMITER_RELEASE_SECONDS,
  TIMELINE_MASTER_LIMITER_THRESHOLD_DB,
  TIMELINE_MASTER_OUTPUT_GAIN,
  TimelineMasterLimiter,
} from "@/features/canvas/timeline/audio/mastering";

const SAMPLE_RATE = 48_000;

function sine(frames: number, amplitude: number, frequency = 440): Float32Array {
  const data = new Float32Array(frames);
  for (let index = 0; index < frames; index += 1) {
    data[index] = amplitude * Math.sin((2 * Math.PI * frequency * index) / SAMPLE_RATE);
  }
  return data;
}

function concat(parts: readonly Float32Array[], frames: number): Float32Array {
  const result = new Float32Array(frames);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  expect(offset).toBe(frames);
  return result;
}

/** 连续 process，全部输入结束后统一 flush；返回拼接后的单声道输出 */
function run(
  limiter: TimelineMasterLimiter,
  input: Float32Array,
  chunkSizes: readonly number[],
): Float32Array {
  const parts: Float32Array[] = [];
  let offset = 0;
  let chunkIndex = 0;
  while (offset < input.length) {
    const size = Math.min(chunkSizes[chunkIndex % chunkSizes.length]!, input.length - offset);
    const output = limiter.process([input.subarray(offset, offset + size)], size);
    if (output.frames > 0) parts.push(output.channels[0]!);
    offset += size;
    chunkIndex += 1;
  }
  const tail = limiter.flush();
  if (tail.frames > 0) parts.push(tail.channels[0]!);
  return concat(parts, input.length);
}

function peak(data: Float32Array): number {
  let max = 0;
  for (const value of data) {
    const magnitude = Math.abs(value);
    if (magnitude > max) max = magnitude;
  }
  return max;
}

describe("TimelineMasterLimiter", () => {
  it("低于阈值的信号只乘 0.98 headroom，输出时长与输入一致", () => {
    const input = sine(4_800, 0.5);
    const output = run(new TimelineMasterLimiter(SAMPLE_RATE, 1), input, [4_800]);
    expect(output).toHaveLength(input.length);
    for (let index = 0; index < input.length; index += 1) {
      expect(output[index]).toBeCloseTo(input[index]! * TIMELINE_MASTER_OUTPUT_GAIN, 6);
    }
  });

  it("短于 lookahead 的输入由 flush 补齐，总帧数不变", () => {
    const limiter = new TimelineMasterLimiter(SAMPLE_RATE, 1);
    const input = sine(100, 0.5);
    const first = limiter.process([input], input.length);
    expect(first.frames).toBe(0);
    const tail = limiter.flush();
    expect(tail.frames).toBe(100);
    expect(tail.channels[0]).toHaveLength(100);
    const secondFlush = limiter.flush();
    expect(secondFlush.frames).toBe(0);
  });

  it("热信号峰值不超过 headroom：脉冲在到达输出前被压低", () => {
    const frames = 48_000;
    const input = new Float32Array(frames);
    for (let index = 0; index < frames; index += 1) {
      input[index] =
        4 * Math.sin((2 * Math.PI * 440 * index) / SAMPLE_RATE) +
        3 * Math.sin((2 * Math.PI * 7_919 * index) / SAMPLE_RATE);
    }
    input[10_000] = 8;
    input[30_000] = -9;
    const output = run(new TimelineMasterLimiter(SAMPLE_RATE, 1), input, [frames]);

    expect(output).toHaveLength(frames);
    expect(peak(output)).toBeLessThanOrEqual(TIMELINE_MASTER_OUTPUT_GAIN + 1e-6);
    expect(Math.abs(output[10_000]!)).toBeLessThanOrEqual(TIMELINE_MASTER_OUTPUT_GAIN + 1e-6);
    expect(Math.abs(output[30_000]!)).toBeLessThanOrEqual(TIMELINE_MASTER_OUTPUT_GAIN + 1e-6);
  });

  it("从第一个过载样本开始即受保护，启动帧不从 1.0 开始 attack", () => {
    const input = new Float32Array(2_000).fill(8);
    const output = run(new TimelineMasterLimiter(SAMPLE_RATE, 1), input, [2_000]);
    expect(output).toHaveLength(input.length);
    expect(Math.abs(output[0]!)).toBeLessThanOrEqual(TIMELINE_MASTER_OUTPUT_GAIN + 1e-6);
  });

  it("分块处理与整段处理逐样本一致，包络不随分块重置", () => {
    const input = new Float32Array(SAMPLE_RATE);
    for (let index = 0; index < input.length; index += 1) {
      input[index] =
        (index % 12_000 < 6_000 ? 6 : 0.4) *
        Math.sin((2 * Math.PI * 523 * index) / SAMPLE_RATE);
    }
    const whole = run(new TimelineMasterLimiter(SAMPLE_RATE, 1), input, [input.length]);
    const chunked = run(
      new TimelineMasterLimiter(SAMPLE_RATE, 1),
      input,
      [1, 2, 997, 4_800, 20_000, 3],
    );

    expect(chunked).toHaveLength(input.length);
    let maxDifference = 0;
    for (let index = 0; index < input.length; index += 1) {
      maxDifference = Math.max(maxDifference, Math.abs(whole[index]! - chunked[index]!));
    }
    expect(maxDifference).toBe(0);
  });

  it("立体声联动：使用同一增益，声像比例保持", () => {
    const left = new Float32Array(4_800).fill(2);
    const right = new Float32Array(4_800).fill(0.25);
    const limiter = new TimelineMasterLimiter(SAMPLE_RATE, 2);
    const first = limiter.process([left, right], left.length);
    const tail = limiter.flush();
    const leftOut = concat([first.channels[0]!, tail.channels[0]!], left.length);
    const rightOut = concat([first.channels[1]!, tail.channels[1]!], right.length);

    expect(peak(leftOut)).toBeLessThanOrEqual(TIMELINE_MASTER_OUTPUT_GAIN + 1e-6);
    for (let index = 0; index < left.length; index += 1) {
      expect(rightOut[index]).toBeCloseTo(leftOut[index]! * (0.25 / 2), 6);
    }
  });

  it("峰值过后按 release 恢复到 headroom 增益", () => {
    const loudFrames = Math.round(0.2 * SAMPLE_RATE);
    const quietFrames = Math.round(0.6 * SAMPLE_RATE);
    const input = new Float32Array(loudFrames + quietFrames);
    input.fill(2, 0, loudFrames);
    input.fill(0.5, loudFrames);
    const output = run(new TimelineMasterLimiter(SAMPLE_RATE, 1), input, [7_777]);

    const steady = output.subarray(output.length - 100);
    for (const value of steady) {
      expect(value).toBeCloseTo(0.5 * TIMELINE_MASTER_OUTPUT_GAIN, 2);
    }
  });

  it("参数口径固定为 OpenCut 对齐值", () => {
    expect(TIMELINE_MASTER_LIMITER_THRESHOLD_DB).toBe(-1);
    expect(TIMELINE_MASTER_LIMITER_RATIO).toBe(20);
    expect(TIMELINE_MASTER_LIMITER_ATTACK_SECONDS).toBe(0.001);
    expect(TIMELINE_MASTER_LIMITER_RELEASE_SECONDS).toBe(0.12);
    expect(TIMELINE_MASTER_LIMITER_LOOKAHEAD_SECONDS).toBe(0.005);
    expect(TIMELINE_MASTER_OUTPUT_GAIN).toBe(0.98);
  });
});
