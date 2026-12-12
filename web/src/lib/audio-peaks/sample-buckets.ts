/**
 * 峰值分桶（specs/canvas/canvas-audio-peaks-cache.md 规则 2A.2）。
 *
 * 桶宽固定 64 ms——与原「512 采样 @ 8kHz」等价，波形密度不变；按样本播放时间
 * 归桶而不是按采样计数，主路径可以直接在源采样率上累计（不重采样、不物化
 * 整段 PCM），回退路径的 8kHz AudioBuffer 走同一函数，两条路径产物同形。
 *
 * 分桶是纯函数，Worker 与主线程（回退）共用，不依赖 DOM / WebCodecs。
 *
 * 桶宽默认 64 ms；时间线 Range 模式对超长音频按 `MAX_PEAK_BUCKETS` 自动降分辨率
 * （timeline-range-media-source.md 规则 4.3），时长 ≤ 约 70 分钟时仍保持 64 ms，
 * 旧缓存记录可直接复用。
 */

/** 默认桶宽（秒）：与原实现的 512 采样 @ 8kHz 等价（规则 2A.2） */
export const PEAK_BUCKET_SECONDS = 0.064;

/** 峰值桶数上限：超长音频按此上限自动降低时间分辨率（Range 模式规则 4.3） */
export const MAX_PEAK_BUCKETS = 65536;

/** 最多保留的声道数（规则 2.2） */
export const PEAK_MAX_CHANNELS = 2;

/**
 * 时长 → 桶宽：默认 64 ms，超过 `MAX_PEAK_BUCKETS` 后按时长均分，
 * 波形仍覆盖完整时长、只降低横向精度。
 */
export function peakBucketSeconds(duration: number): number {
  if (!(duration > 0) || !Number.isFinite(duration)) return PEAK_BUCKET_SECONDS;
  return Math.max(PEAK_BUCKET_SECONDS, duration / MAX_PEAK_BUCKETS);
}

/** 峰值记录的桶宽（秒）：由记录时长与声道桶数反推，供绘制与片段映射复用。 */
export function peakBucketSecondsOf(peaks: {
  readonly channels: readonly Float32Array[];
  readonly duration: number;
}): number {
  const count = peaks.channels[0]?.length ?? 0;
  if (count <= 0 || !(peaks.duration > 0)) return PEAK_BUCKET_SECONDS;
  return peaks.duration / count;
}

/** 一个样本块：通常是一条 `AudioSample` 按声道拆出的平面数据 */
export interface PeakBlock {
  /** 块首样本的播放时间戳（秒）；容器预滚时可能为负 */
  timestamp: number;
  /** 采样率（Hz） */
  sampleRate: number;
  /** 各声道的平面数据（f32-planar），按声道顺序排列 */
  planes: Float32Array[];
}

/** 分桶累加器：桶数与桶宽按探测时长确定，声道数在首个块到达时确定 */
export interface PeakAccumulator {
  readonly bucketCount: number;
  readonly bucketSeconds: number;
  readonly channels: Float32Array[];
}

/** 峰值产物：与持久化记录同形（规则 3.2），交给渲染层前视为不可变 */
export interface PeakChannels {
  channels: Float32Array[];
  duration: number;
}

/**
 * 时长 → 桶数（规则 2A.2）。bin 宽是 512 采样 @ 8 kHz 的十进制近似，
 * `duration / 0.064` 对旧记录整桶边界可能略大于整数（`256.064 / 0.064 =
 * 4001.0000000000005`），直接 `ceil` 会把旧 8 kHz 记录多算一桶。按桶宽相对
 * 容差吸收该误差；真正超过边界半个桶宽的值仍向上取整。
 */
export function peakBucketCount(
  duration: number,
  bucketSeconds = PEAK_BUCKET_SECONDS,
): number {
  const bins = duration / bucketSeconds;
  const nearestInteger = Math.round(bins);
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(bins)) * 8;
  return Math.max(1, Math.ceil(Math.abs(bins - nearestInteger) <= tolerance ? nearestInteger : bins));
}

/**
 * 按已知时长预分配桶数与桶宽（规则 2A.2 / Range 模式规则 4.3）。
 * 时长来自解码前的元数据探测；超出桶数的样本在 `addPeakBlock` 中忽略。
 */
export function createPeakAccumulator(duration: number): PeakAccumulator {
  const bucketSeconds = peakBucketSeconds(duration);
  return {
    bucketCount: peakBucketCount(duration, bucketSeconds),
    bucketSeconds,
    channels: [],
  };
}

/**
 * 归桶并累计桶内绝对值最大（规则 2A.2）：样本播放位置 = `timestamp + i / sampleRate`，
 * 桶序号 = `floor(播放位置 / bucketSeconds)`。
 *
 * 负时间戳的样本（容器预滚，播放位置仍为负）与超出桶数的样本直接忽略；缺失的桶
 * 保持 0——渲染层按 0 画静音。样本连续分块到达时，同一桶可能被跨块累计。
 */
export function addPeakBlock(accumulator: PeakAccumulator, block: PeakBlock): void {
  const { timestamp, sampleRate, planes } = block;
  if (!(sampleRate > 0)) return;
  const channels = Math.min(planes.length, PEAK_MAX_CHANNELS);
  if (channels === 0) return;
  while (accumulator.channels.length < channels) {
    accumulator.channels.push(new Float32Array(accumulator.bucketCount));
  }
  const { bucketSeconds, bucketCount } = accumulator;
  for (let channel = 0; channel < channels; channel += 1) {
    const samples = planes[channel];
    const buckets = accumulator.channels[channel];
    for (let i = 0; i < samples.length; i += 1) {
      const index = Math.floor((timestamp + i / sampleRate) / bucketSeconds);
      if (index < 0 || index >= bucketCount) continue;
      const value = Math.abs(samples[i]);
      if (value > buckets[index]) buckets[index] = value;
    }
  }
}

/**
 * 汇总产物；一个样本都没收到时返回 null，由调用方按解码失败处理
 * （wavesurfer 的 `createBuffer` 拒绝空声道，规则 2.3）。
 */
export function finalizePeaks(accumulator: PeakAccumulator, duration: number): PeakChannels | null {
  if (accumulator.channels.length === 0) return null;
  return { channels: accumulator.channels, duration };
}

/**
 * 峰值记录的不变量：所有声道共用同一个按探测时长与动态桶宽预分配的桶数
 * （规则 2A.2 / 3.2 / Range 模式规则 4.3）。旧 64 ms 记录在 ≤ 约 70 分钟时
 * 仍满足同一公式，可直接复用。
 */
export function isValidPeaks(value: unknown): value is PeakChannels {
  if (!value || typeof value !== "object") return false;
  const peaks = value as Partial<PeakChannels>;
  if (
    !Array.isArray(peaks.channels)
    || peaks.channels.length === 0
    || peaks.channels.length > PEAK_MAX_CHANNELS
    || Object.keys(peaks.channels).length !== peaks.channels.length
    || typeof peaks.duration !== "number"
    || !Number.isFinite(peaks.duration)
    || peaks.duration <= 0
  ) return false;
  const bucketCount = peakBucketCount(peaks.duration, peakBucketSeconds(peaks.duration));
  // every() 会跳过稀疏数组空洞：空洞在绘制时仍是 undefined，必须在边界上拒绝。
  // TypedArray 的 Object.keys 不反映索引空洞，需用 in 逐项确认每个桶都已填充。
  return peaks.channels.every(
    (channel) => {
      if (!(channel instanceof Float32Array) || channel.length !== bucketCount) return false;
      for (let index = 0; index < bucketCount; index += 1) {
        if (!(index in channel)) return false;
      }
      return true;
    },
  );
}
