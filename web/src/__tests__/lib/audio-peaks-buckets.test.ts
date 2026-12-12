/**
 * 峰值分桶纯函数（specs/canvas/canvas-audio-peaks-cache.md 规则 2A.2）：
 * 64 ms 桶宽、按样本播放时间归桶、跨块累计、缺失桶为 0、最多 2 声道。
 *
 * 分桶不依赖 DOM / WebCodecs，Worker 与回退路径共用同一实现，这里直接单测。
 */
import { describe, expect, it } from "vitest";

import {
  addPeakBlock,
  createPeakAccumulator,
  finalizePeaks,
  isValidPeaks,
  MAX_PEAK_BUCKETS,
  PEAK_BUCKET_SECONDS,
  peakBucketCount,
  peakBucketSeconds,
  peakBucketSecondsOf,
} from "@/lib/audio-peaks/sample-buckets";

describe("createPeakAccumulator（桶数预分配）", () => {
  it("桶数按探测时长向上取整：ceil(duration / 0.064)", () => {
    expect(PEAK_BUCKET_SECONDS).toBe(0.064);
    expect(createPeakAccumulator(0.128).bucketCount).toBe(2);
    expect(createPeakAccumulator(0.2).bucketCount).toBe(4);
    expect(createPeakAccumulator(5).bucketCount).toBe(79);
    // 20 分钟上限：1200 / 0.064 = 18750
    expect(createPeakAccumulator(20 * 60).bucketCount).toBe(18_750);
  });

  it("时长非正时仍保留 1 个桶，声道在首个块到达时才分配", () => {
    const accumulator = createPeakAccumulator(0);
    expect(accumulator.bucketCount).toBe(1);
    expect(accumulator.channels).toHaveLength(0);
  });
});

describe("addPeakBlock（按播放时间归桶）", () => {
  it("以源采样率归桶、桶内取绝对值最大（8kHz 下等价于 512 采样/桶）", () => {
    const accumulator = createPeakAccumulator(0.192); // 3 个桶
    const samples = new Float32Array(1200);
    samples[10] = -0.5; // 桶 0
    samples[511] = 0.25; // 桶 0（位置 511/8000 < 0.064）
    samples[512] = -0.75; // 桶 1（位置恰为 0.064）
    samples[600] = 0.375; // 桶 1

    addPeakBlock(accumulator, { timestamp: 0, sampleRate: 8000, planes: [samples] });

    const peaks = finalizePeaks(accumulator, 0.192);
    expect(peaks).not.toBeNull();
    expect(Array.from(peaks!.channels[0])).toEqual([0.5, 0.75, 0]);
  });

  it("非 8kHz 源按同一时间宽度归桶（48kHz 下每桶 3072 采样）", () => {
    const accumulator = createPeakAccumulator(0.192);
    const samples = new Float32Array(7200); // 0.15 秒
    samples[3071] = 0.25; // 桶 0 最后一个样本
    samples[3072] = -0.75; // 桶 1 第一个样本
    samples[6143] = 0.5; // 桶 1 最后一个样本
    samples[6144] = 0.125; // 桶 2

    addPeakBlock(accumulator, { timestamp: 0, sampleRate: 48_000, planes: [samples] });

    const peaks = finalizePeaks(accumulator, 0.192);
    expect(Array.from(peaks!.channels[0])).toEqual([0.25, 0.75, 0.125]);
  });

  it("跨块累计到同一桶：后到的块与先到的块取最大", () => {
    const accumulator = createPeakAccumulator(0.128); // 2 个桶

    const first = new Float32Array(512); // 0 – 0.064s
    first[0] = 0.5;
    addPeakBlock(accumulator, { timestamp: 0, sampleRate: 8000, planes: [first] });

    const second = new Float32Array(512); // 0.032 – 0.096s，横跨两个桶
    second[0] = 0.875; // 位置 0.032 → 桶 0
    second[300] = 0.625; // 位置 0.0695 → 桶 1
    addPeakBlock(accumulator, { timestamp: 0.032, sampleRate: 8000, planes: [second] });

    const peaks = finalizePeaks(accumulator, 0.128);
    expect(Array.from(peaks!.channels[0])).toEqual([0.875, 0.625]);
  });

  it("缺失的桶保持 0，超出桶数的样本被忽略", () => {
    const accumulator = createPeakAccumulator(0.128);
    const late = new Float32Array(100);
    late.fill(0.875); // 全部落在 0.2s 之后 → 桶序号 3，超过 2 个桶
    addPeakBlock(accumulator, { timestamp: 0.2, sampleRate: 8000, planes: [late] });

    const peaks = finalizePeaks(accumulator, 0.128);
    expect(Array.from(peaks!.channels[0])).toEqual([0, 0]);
  });

  it("负时间戳按播放位置归桶：播放位置为负的样本忽略", () => {
    const accumulator = createPeakAccumulator(0.128);
    const samples = new Float32Array(1024); // -0.064 – 0.064s
    samples[511] = 0.875; // 位置 -0.000125 → 忽略
    samples[512] = 0.625; // 位置 0 → 桶 0
    addPeakBlock(accumulator, { timestamp: -0.064, sampleRate: 8000, planes: [samples] });

    const peaks = finalizePeaks(accumulator, 0.128);
    expect(Array.from(peaks!.channels[0])).toEqual([0.625, 0]);
  });

  it("最多保留前 2 个声道", () => {
    const accumulator = createPeakAccumulator(0.064);
    const planes = [
      Float32Array.from([0.125]),
      Float32Array.from([0.25]),
      Float32Array.from([0.875]),
    ];
    addPeakBlock(accumulator, { timestamp: 0, sampleRate: 8000, planes });

    const peaks = finalizePeaks(accumulator, 0.064);
    expect(peaks!.channels).toHaveLength(2);
    expect(Array.from(peaks!.channels[0])).toEqual([0.125]);
    expect(Array.from(peaks!.channels[1])).toEqual([0.25]);
  });

  it("非法采样率或没有声道时不写入任何样本", () => {
    const accumulator = createPeakAccumulator(1);
    addPeakBlock(accumulator, { timestamp: 0, sampleRate: 0, planes: [new Float32Array(10)] });
    addPeakBlock(accumulator, { timestamp: 0, sampleRate: 8000, planes: [] });

    expect(finalizePeaks(accumulator, 1)).toBeNull();
  });
});

describe("finalizePeaks", () => {
  it("没有收到任何样本时返回 null（空声道不会被 wavesurfer 接受）", () => {
    expect(finalizePeaks(createPeakAccumulator(1), 1)).toBeNull();
  });

  it("产物只含 channels 与 duration，时长取自解码前探测值", () => {
    const accumulator = createPeakAccumulator(1);
    addPeakBlock(accumulator, {
      timestamp: 0,
      sampleRate: 8000,
      planes: [new Float32Array(8000)],
    });

    const peaks = finalizePeaks(accumulator, 1);
    expect(Object.keys(peaks!).sort()).toEqual(["channels", "duration"]);
    expect(peaks!.duration).toBe(1);
  });
});

describe("peakBucketCount（旧 8kHz 记录兼容）", () => {
  it("整桶边界附近的浮点误差不把旧记录多算一桶", () => {
    // 旧 8kHz 实现写入 4001 桶，AudioBuffer.duration = 2048512 / 8000 = 256.064，
    // 直接 Math.ceil(256.064 / 0.064) 会得到 4002 而误拒旧记录。
    expect(256.064 / PEAK_BUCKET_SECONDS).toBeGreaterThan(4001);
    expect(peakBucketCount(256.064)).toBe(4001);
    expect(createPeakAccumulator(256.064).bucketCount).toBe(4001);
    expect(isValidPeaks({ channels: [new Float32Array(4001)], duration: 256.064 })).toBe(true);
  });

  it("真正越过整桶边界仍向上取整", () => {
    expect(peakBucketCount(0.2)).toBe(4);
    expect(peakBucketCount(0.201)).toBe(4);
  });
});

describe("isValidPeaks（Worker 回复与持久层共用的唯一不变量）", () => {
  it("合法产物通过：桶数按 duration 向上取整，最多两个声道", () => {
    expect(isValidPeaks({ channels: [new Float32Array(2)], duration: 0.1 })).toBe(true);
    expect(isValidPeaks({
      channels: [new Float32Array(16), new Float32Array(16)],
      duration: 1,
    })).toBe(true);
  });

  it("声道长度不一致、与时长不符、空声道或超出声道上限均拒绝", () => {
    expect(isValidPeaks({
      channels: [new Float32Array(16), new Float32Array(15)],
      duration: 1,
    })).toBe(false);
    expect(isValidPeaks({ channels: [new Float32Array(15)], duration: 1 })).toBe(false);
    expect(isValidPeaks({ channels: [], duration: 1 })).toBe(false);
    expect(isValidPeaks({
      channels: [new Float32Array(16), new Float32Array(16), new Float32Array(16)],
      duration: 1,
    })).toBe(false);
  });

  it("非正 / 非有限时长与非 Float32Array 声道均拒绝", () => {
    expect(isValidPeaks({ channels: [new Float32Array(1)], duration: 0 })).toBe(false);
    expect(isValidPeaks({ channels: [new Float32Array(1)], duration: Number.NaN })).toBe(false);
    expect(isValidPeaks({ channels: [new Uint8Array(16)], duration: 1 })).toBe(false);
  });

  it("长度正确但含空洞的稀疏 channels 数组也拒绝", () => {
    const sparse: Float32Array[] = [new Float32Array(16)];
    sparse.length = 2;
    expect(isValidPeaks({ channels: sparse, duration: 1 })).toBe(false);
  });
});

describe("超长音频的桶宽降级（Range 模式规则 4.3）", () => {
  it("≤ 约 70 分钟保持 64 ms 桶宽，超过后按 MAX_PEAK_BUCKETS 均分", () => {
    expect(MAX_PEAK_BUCKETS).toBe(65_536);
    expect(peakBucketSeconds(3000)).toBe(PEAK_BUCKET_SECONDS);
    expect(createPeakAccumulator(3000).bucketCount).toBe(Math.ceil(3000 / PEAK_BUCKET_SECONDS));

    // 2 小时：桶宽放大到 7200 / 65536，桶数封顶
    const twoHours = 2 * 60 * 60;
    expect(peakBucketSeconds(twoHours)).toBeCloseTo(twoHours / MAX_PEAK_BUCKETS, 12);
    const accumulator = createPeakAccumulator(twoHours);
    expect(accumulator.bucketCount).toBe(MAX_PEAK_BUCKETS);
    expect(accumulator.bucketSeconds).toBeCloseTo(twoHours / MAX_PEAK_BUCKETS, 12);
  });

  it("超长记录按动态桶宽通过校验；旧 64 ms 记录仍可复用", () => {
    const twoHours = 7200;
    const long = { channels: [new Float32Array(MAX_PEAK_BUCKETS)], duration: twoHours };
    expect(isValidPeaks(long)).toBe(true);
    expect(isValidPeaks({
      channels: [new Float32Array(MAX_PEAK_BUCKETS - 1)],
      duration: twoHours,
    })).toBe(false);

    const old = { channels: [new Float32Array(4001)], duration: 256.064 };
    expect(peakBucketSecondsOf(old)).toBeCloseTo(PEAK_BUCKET_SECONDS, 12);
    expect(peakBucketSecondsOf(long)).toBeCloseTo(twoHours / MAX_PEAK_BUCKETS, 12);
  });
});
