/**
 * 连续流式重采样器：把逐个解码的 AudioBuffer 以源采样率连续重采样到目标采样率。
 *
 * 不能把每个解码块直接交给 AudioBufferSourceNode：源采样率与 AudioContext
 * 不一致时，浏览器会为每个 source 独立重采样，相邻 source 的边界会产生
 * 单采样点跳变（爆音）。这里跨解码块连续线性插值，输出与目标采样率一致的
 * 缓冲，排程时不再触发节点级重采样。
 *
 * 输出块按目标采样率整数帧切分，时间戳保持源时间域，调用方沿用解码块的
 * 时间戳映射即可。解码器输出采样率在单条轨道内恒定。
 */

export interface ResamplerAudioContext {
  readonly sampleRate: number;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBuffer;
}

export interface ResampledAudioChunk {
  readonly buffer: AudioBuffer;
  /** 缓冲第 0 帧对应的源时间（秒） */
  readonly timestamp: number;
  readonly duration: number;
}

export interface StreamingAudioResamplerOptions {
  /**
   * 输出第 0 帧对应的源时间（秒）。缺省取首个输入缓冲的时间戳。
   * 导出分块传入分块起点对应的源时间，使每块的插值网格都与时间线采样网格对齐。
   */
  readonly origin?: number;
}

const MIN_CAPACITY_FRAMES = 4096;
const COMPACT_THRESHOLD_FRAMES = 8192;

export class StreamingAudioResampler {
  private readonly targetSampleRate: number;
  private readonly context: ResamplerAudioContext;
  private origin: number | null;
  private sourceSampleRate = 0;
  private numberOfChannels = 0;
  private readonly channels: Float32Array[] = [];
  private capacity = 0;
  /** 已保留数据起点（相对 origin 的源帧号，可为负） */
  private startFrame = 0;
  /** 已保留数据帧数 */
  private frameCount = 0;
  /** 下一输出帧（相对 origin 的目标帧号） */
  private nextOutputFrame = 0;

  constructor(context: ResamplerAudioContext, options: StreamingAudioResamplerOptions = {}) {
    this.context = context;
    this.targetSampleRate = context.sampleRate;
    this.origin = options.origin ?? null;
  }

  push(buffer: AudioBuffer, timestamp: number): ResampledAudioChunk[] {
    if (this.origin === null) this.origin = timestamp;
    if (this.sourceSampleRate === 0) {
      this.sourceSampleRate = buffer.sampleRate;
      this.numberOfChannels = Math.max(1, buffer.numberOfChannels);
      this.ensureCapacity(MIN_CAPACITY_FRAMES);
    }
    const origin = this.origin;
    if (origin === null) return [];

    const bufferStart = Math.round((timestamp - origin) * this.sourceSampleRate);
    // 输出原点早于首块数据（导出分块从片段入点之前开始）：跳过原点与首块之间的静音帧，
    // 数据队列也直接从首块开始，不为这段静音分配内存。
    if (this.frameCount === 0 && bufferStart > this.startFrame) {
      const firstFrame = Math.ceil((bufferStart * this.targetSampleRate) / this.sourceSampleRate);
      this.nextOutputFrame = Math.max(this.nextOutputFrame, firstFrame);
      this.startFrame = bufferStart;
    }

    // 只写入已保留数据之后的部分；解码块应连续，重叠裁掉、空隙补静音。
    const queueEnd = this.startFrame + this.frameCount;
    const writeStart = Math.max(bufferStart, queueEnd);
    const writeEnd = bufferStart + buffer.length;
    if (writeEnd <= writeStart) return this.emit(false);

    this.ensureCapacity(writeEnd - this.startFrame);
    if (writeStart > queueEnd) {
      const from = queueEnd - this.startFrame;
      const to = writeStart - this.startFrame;
      for (const channel of this.channels) channel.fill(0, from, to);
    }
    const sourceOffset = writeStart - bufferStart;
    const frames = writeEnd - writeStart;
    for (let channel = 0; channel < this.numberOfChannels; channel += 1) {
      const target = this.channels[channel]!;
      const from = writeStart - this.startFrame;
      if (channel < buffer.numberOfChannels) {
        target.set(buffer.getChannelData(channel).subarray(sourceOffset, sourceOffset + frames), from);
      } else {
        target.fill(0, from, from + frames);
      }
    }
    this.frameCount = Math.max(this.frameCount, writeEnd - this.startFrame);
    return this.emit(false);
  }

  flush(): ResampledAudioChunk[] {
    return this.emit(true);
  }

  private emit(flush: boolean): ResampledAudioChunk[] {
    const origin = this.origin;
    if (origin === null || this.sourceSampleRate === 0 || this.frameCount === 0) return [];
    const queueEnd = this.startFrame + this.frameCount;
    const maxPosition = queueEnd - 1;

    // 先数出可以完整插值的输出帧：非 flush 需要下一个源采样，flush 允许用最后一个采样收尾。
    let count = 0;
    while (true) {
      const position = ((this.nextOutputFrame + count) * this.sourceSampleRate) / this.targetSampleRate;
      const lower = Math.floor(position);
      if (lower < this.startFrame || lower > maxPosition) break;
      const upper = flush ? Math.min(lower + 1, maxPosition) : lower + 1;
      if (upper > maxPosition) break;
      count += 1;
    }
    if (count === 0) return [];

    const chunkStart = this.nextOutputFrame;
    const audioBuffer = this.context.createBuffer(
      this.numberOfChannels,
      count,
      this.targetSampleRate,
    );
    for (let channel = 0; channel < this.numberOfChannels; channel += 1) {
      const output = audioBuffer.getChannelData(channel);
      const source = this.channels[channel]!;
      for (let frame = 0; frame < count; frame += 1) {
        const position = ((chunkStart + frame) * this.sourceSampleRate) / this.targetSampleRate;
        const lower = Math.floor(position);
        const upper = flush ? Math.min(lower + 1, maxPosition) : lower + 1;
        const fraction = position - lower;
        const low = source[lower - this.startFrame]!;
        const high = source[upper - this.startFrame]!;
        output[frame] = low + fraction * (high - low);
      }
    }

    this.nextOutputFrame += count;
    this.compact();
    return [{
      buffer: audioBuffer,
      timestamp: origin + chunkStart / this.targetSampleRate,
      duration: count / this.targetSampleRate,
    }];
  }

  /** 丢弃下一输出帧不再需要的源数据；按阈值批量搬移，避免每次 push 都复制整段队列。 */
  private compact(): void {
    const needed = Math.floor((this.nextOutputFrame * this.sourceSampleRate) / this.targetSampleRate);
    const drop = needed - this.startFrame;
    if (drop < COMPACT_THRESHOLD_FRAMES) return;
    const keep = this.frameCount - drop;
    if (keep <= 0) {
      this.startFrame = needed;
      this.frameCount = 0;
      return;
    }
    for (const channel of this.channels) channel.copyWithin(0, drop, drop + keep);
    this.startFrame = needed;
    this.frameCount = keep;
  }

  private ensureCapacity(frames: number): void {
    if (frames <= this.capacity) return;
    const capacity = Math.max(MIN_CAPACITY_FRAMES, frames, this.capacity * 2);
    for (let channel = 0; channel < this.numberOfChannels; channel += 1) {
      const next = new Float32Array(capacity);
      const current = this.channels[channel];
      if (current) next.set(current.subarray(0, this.frameCount));
      this.channels[channel] = next;
    }
    this.capacity = capacity;
  }
}
