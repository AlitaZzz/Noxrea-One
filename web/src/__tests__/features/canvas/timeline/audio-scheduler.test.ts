import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeBuffer {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}

const mediabunny = vi.hoisted(() => {
  const state = {
    buffers: [] as Array<{ buffer: FakeBuffer; timestamp: number }>,
    inputs: 0,
    disposedInputs: 0,
    authFailures: 0,
    noTrack: false,
    urlRequests: [] as Request[],
    urlOptions: [] as unknown[],
    blobSources: [] as Blob[],
  };
  class Input {
    constructor() { state.inputs += 1; }
    async getPrimaryAudioTrack() {
      if (state.authFailures > 0) {
        state.authFailures -= 1;
        const { RangeAuthError } = await import("@/lib/media/range-fetch");
        throw new RangeAuthError(401);
      }
      if (state.noTrack) return null;
      return { numberOfChannels: 2 };
    }
    dispose() { state.disposedInputs += 1; }
  }
  class AudioBufferSink {
    async *buffers(startTime?: number, endTime?: number) {
      for (const entry of state.buffers) {
        const start = entry.timestamp;
        const end = start + entry.buffer.duration;
        if (startTime !== undefined && end <= startTime) continue;
        if (endTime !== undefined && start >= endTime) continue;
        yield entry;
      }
    }
  }
  class BlobSource {
    constructor(blob: Blob) { state.blobSources.push(blob); }
  }
  class UrlSource {
    constructor(request: Request, options: unknown) {
      state.urlRequests.push(request);
      state.urlOptions.push(options);
    }
  }
  return { state, Input, AudioBufferSink, BlobSource, UrlSource, ALL_FORMATS: [] };
});

vi.mock("mediabunny", () => ({
  ALL_FORMATS: mediabunny.ALL_FORMATS,
  BlobSource: mediabunny.BlobSource,
  UrlSource: mediabunny.UrlSource,
  Input: mediabunny.Input,
  AudioBufferSink: mediabunny.AudioBufferSink,
}));

interface FakePitchNode {
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  addBuffers: ReturnType<typeof vi.fn>;
  dropBuffers: ReturnType<typeof vi.fn>;
  addedFrames: number[];
}

const pitchWorklet = vi.hoisted(() => ({
  nodes: [] as unknown[],
  preloads: 0,
}));

vi.mock("@/features/canvas/timeline/audio/pitch-worklet", () => ({
  createPitchWorkletNode: vi.fn(async () => {
    const node: FakePitchNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      addBuffers: vi.fn(async (channels: Float32Array[]) => {
        node.addedFrames.push(channels[0]?.length ?? 0);
      }),
      dropBuffers: vi.fn(async () => undefined),
      addedFrames: [],
    };
    pitchWorklet.nodes.push(node);
    return node;
  }),
  preloadPitchWorklet: vi.fn(async () => {
    pitchWorklet.preloads += 1;
  }),
}));

import { TimelineAudioScheduler } from "@/features/canvas/timeline/audio/audio-scheduler";

interface FakeSource {
  buffer: FakeBuffer | null;
  onended: (() => void) | null;
  playbackRate: { value: number };
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

interface FakeGain {
  gain: {
    value: number;
    cancelScheduledValues: ReturnType<typeof vi.fn>;
    setValueAtTime: ReturnType<typeof vi.fn>;
    linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  };
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

interface FakeCompressor {
  threshold: { value: number };
  knee: { value: number };
  ratio: { value: number };
  attack: { value: number };
  release: { value: number };
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

function bufferOf(rate: number, duration: number, channels = 2): FakeBuffer {
  const length = Math.round(rate * duration);
  const data = Array.from({ length: channels }, (_, channel) => {
    const samples = new Float32Array(length);
    for (let index = 0; index < length; index += 1) {
      samples[index] = 0.2 * Math.sin((2 * Math.PI * (220 + channel * 110) * index) / rate);
    }
    return samples;
  });
  return {
    numberOfChannels: channels,
    length,
    sampleRate: rate,
    duration: length / rate,
    getChannelData: (channel) => data[channel]!,
  };
}

function bufferWithLength(numberOfChannels: number, length: number, sampleRate: number): FakeBuffer {
  return {
    numberOfChannels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: (channel) => {
      void channel;
      return new Float32Array(length);
    },
  };
}

function audioContext(): {
  context: AudioContext;
  sources: FakeSource[];
  gains: FakeGain[];
  compressors: FakeCompressor[];
} {
  const sources: FakeSource[] = [];
  const gains: FakeGain[] = [];
  const compressors: FakeCompressor[] = [];
  let masteringHeadroomCreated = false;
  const context = {
    state: "running" as AudioContextState,
    currentTime: 0,
    sampleRate: 44_100,
    destination: {},
    resume: vi.fn(async () => undefined),
    createBuffer: vi.fn((numberOfChannels: number, length: number, sampleRate: number) => (
      bufferWithLength(numberOfChannels, length, sampleRate)
    )),
    createDynamicsCompressor: vi.fn(() => {
      const compressor: FakeCompressor = {
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 1 },
        attack: { value: 0 },
        release: { value: 0 },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      compressors.push(compressor);
      return compressor;
    }),
    createGain: vi.fn(() => {
      const gain = {
        gain: {
          value: 1,
          cancelScheduledValues: vi.fn(),
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      // master 之后、压缩器之后的第一个 GainNode 是 mastering headroom，
      // 不属于片段增益；其余 GainNode 按片段增益断言。
      if (compressors.length > 0 && !masteringHeadroomCreated) {
        masteringHeadroomCreated = true;
      } else {
        gains.push(gain);
      }
      return gain;
    }),
    createBufferSource: vi.fn(() => {
      const source: FakeSource = {
        buffer: null,
        onended: null,
        playbackRate: { value: 1 },
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      sources.push(source);
      return source;
    }),
  } as unknown as AudioContext;
  return { context, sources, gains, compressors };
}

const blobProvider = {
  open: vi.fn(async () => ({ type: "blob" as const, blob: new Blob(["bytes"]) })),
};

function clip(): Parameters<TimelineAudioScheduler["prepare"]>[0][number] {
  return {
    id: "clip-1",
    sourceId: "audio-1",
    source: { kind: "audio", src: "audio-key" },
    timelineStart: 0,
    timelineEnd: 1.2,
    sourceStart: 0,
    rate: 1,
    preservePitch: false,
    gain: 0.8,
    trackGain: 0.8,
    muted: false,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

function mediaBunnyBuffersTo(duration: number): void {
  mediabunny.state.buffers = [];
  for (let timestamp = 0; timestamp < duration - 1e-9; timestamp += 0.4) {
    mediabunny.state.buffers.push({
      buffer: bufferOf(32_000, Math.min(0.4, duration - timestamp)),
      timestamp,
    });
  }
}

describe("TimelineAudioScheduler", () => {
  beforeEach(() => {
    // 32 kHz 源 / 44.1 kHz 上下文：覆盖源与上下文采样率不一致的路径。
    mediabunny.state.buffers = [0, 0.4, 0.8].map((timestamp) => ({
      buffer: bufferOf(32_000, 0.4),
      timestamp,
    }));
    mediabunny.state.inputs = 0;
    mediabunny.state.disposedInputs = 0;
    mediabunny.state.authFailures = 0;
    mediabunny.state.noTrack = false;
    mediabunny.state.urlRequests = [];
    mediabunny.state.urlOptions = [];
    mediabunny.state.blobSources = [];
    blobProvider.open.mockClear();
    pitchWorklet.nodes = [];
    pitchWorklet.preloads = 0;
  });

  it("把解码块连续重采样到上下文采样率后按顺序排程", async () => {
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();

    expect(mediabunny.state.inputs).toBe(1);
    expect(sources.length).toBeGreaterThan(0);
    const starts = sources.map((source) => source.start.mock.calls[0]!.slice(0, 3) as number[]);
    expect(starts[0]![0]).toBeCloseTo(0, 4);
    expect(starts[0]![1]).toBeCloseTo(0, 6);
    for (let index = 1; index < starts.length; index += 1) {
      // 相邻重采样块连续：下一块起点等于上一块起点 + 时长，中间无空隙/重叠。
      expect(starts[index]![0]).toBeCloseTo(starts[index - 1]![0]! + starts[index - 1]![2]!, 4);
      expect(starts[index]![1]).toBeCloseTo(0, 6);
    }
    const last = starts.at(-1)!;
    expect(last[0]! + last[2]!).toBeCloseTo(1.2, 2);
    // 交给 AudioBufferSourceNode 的缓冲必须已是上下文采样率，节点内不再重采样。
    for (const source of sources) {
      expect(source.buffer?.sampleRate).toBe(44_100);
    }
    // 片段增益只在节点上设一次；缓冲区之间没有 setValueAtTime/ramp 增益台阶。
    const clipGains = gains.filter((gain) => gain !== gains[0]);
    for (const gain of clipGains) {
      expect(gain.gain.setValueAtTime).not.toHaveBeenCalled();
      expect(gain.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
      expect(gain.gain.value).toBeCloseTo(0.8, 5);
    }
    scheduler.dispose();
  });

  it("主输出串入限幅链：压缩器参数对齐 OpenCut，释放时断开", async () => {
    const { context, gains, compressors } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();

    expect(compressors).toHaveLength(1);
    const compressor = compressors[0]!;
    expect(compressor.threshold.value).toBe(-1);
    expect(compressor.knee.value).toBe(0);
    expect(compressor.ratio.value).toBe(20);
    expect(compressor.attack.value).toBe(0.001);
    expect(compressor.release.value).toBe(0.12);
    // master（gains[0]）接入压缩器，压缩器接出 headroom
    expect(compressor.connect).toHaveBeenCalledTimes(1);
    expect(gains[0]!.connect).toHaveBeenCalledWith(compressor);

    scheduler.dispose();
    expect(compressor.disconnect).toHaveBeenCalledTimes(1);
  });

  it("静音/音量变化只更新在途节点，不重建或停止排程", async () => {
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();

    const sourceCount = sources.length;
    const clipGains = gains.filter((gain) => gain !== gains[0]);
    expect(clipGains.length).toBeGreaterThan(0);

    await scheduler.prepare([{ ...clip(), gain: 0.4 }]);
    expect(sources).toHaveLength(sourceCount);
    for (const source of sources) expect(source.stop).not.toHaveBeenCalled();
    for (const gain of clipGains) {
      expect(gain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.4, 0.01);
    }

    await scheduler.prepare([{ ...clip(), muted: true }]);
    expect(sources).toHaveLength(sourceCount);
    for (const source of sources) expect(source.stop).not.toHaveBeenCalled();
    for (const gain of clipGains) {
      expect(gain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.01);
    }

    await scheduler.prepare([clip()]);
    expect(sources).toHaveLength(sourceCount);
    for (const source of sources) expect(source.stop).not.toHaveBeenCalled();
    for (const gain of clipGains) {
      expect(gain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.8, 0.01);
    }
    expect(scheduler.isPlaying()).toBe(true);
    scheduler.dispose();
  });

  it("静音片段首次解除静音时从当前位置补排，并对首块淡入", async () => {
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([{ ...clip(), muted: true }]);
    await scheduler.start(0, 1);
    await flush();
    expect(sources).toHaveLength(0);

    await scheduler.prepare([clip()]);
    await flush();

    expect(sources.length).toBeGreaterThan(0);
    // gains[0] 是 master；首个片段增益节点负责首块淡入。
    const firstClipGain = gains[1]!;
    expect(firstClipGain.gain.setValueAtTime).toHaveBeenCalledWith(0, expect.any(Number));
    expect(firstClipGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.8, expect.any(Number));
    expect(scheduler.isPlaying()).toBe(true);
    scheduler.dispose();
  });

  it("轻量增益预览直接更新在途节点，清除后恢复文档增益且不重建排程", async () => {
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();

    const clipGains = gains.filter((gain) => gain !== gains[0]);
    expect(clipGains.length).toBeGreaterThan(0);
    const sourceCount = sources.length;

    scheduler.previewGain("clip-1", 10);
    for (const gain of clipGains) {
      expect(gain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(10, 0.01);
    }
    // 预览只改增益，不新建/重启任何源
    expect(sources).toHaveLength(sourceCount);

    // 超过 +20 dB 的线性增益同样按共享上限 10 截断
    scheduler.previewGain("clip-1", 100);
    for (const gain of clipGains) {
      expect(gain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(10, 0.01);
    }

    scheduler.clearGainPreview("clip-1");
    for (const gain of clipGains) {
      expect(gain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.8, 0.01);
    }
    expect(sources).toHaveLength(sourceCount);

    // 未知事件 id 与非法值被忽略
    scheduler.previewGain("missing", 1);
    scheduler.previewGain("clip-1", Number.NaN);
    scheduler.dispose();
  });

  it("stops scheduled buffers with one short ramp on pause", async () => {
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();

    const clipGains = gains.filter((gain) => gain !== gains[0]);
    scheduler.pause();
    for (const gain of clipGains) {
      expect(gain.gain.linearRampToValueAtTime).toHaveBeenCalledTimes(1);
    }
    for (const source of sources) {
      expect(source.stop).toHaveBeenCalledTimes(1);
    }
    scheduler.dispose();
  });

  it("restarts a clip from the current clock position after a seek", async () => {
    const { context, sources } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();

    (context as unknown as { currentTime: number }).currentTime = 0.5;
    scheduler.seek(0.9, 2);
    await flush();

    // 第二次起排从 source 0.9s 所在的解码块（0.8s 起点）连续重采样后继续；旧节点已停止。
    const lastStart = sources.at(-1)!.start.mock.calls[0]!;
    expect(lastStart[0]).toBeCloseTo(0.5, 5);
    expect(lastStart[1]).toBeGreaterThanOrEqual(0);
    scheduler.dispose();
  });

  it("按 rate 映射源窗口、排程时间与节点播放速率", async () => {
    const { context, sources } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([{
      ...clip(),
      timelineEnd: 2.4,
      sourceStart: 0.4,
      rate: 2,
    }]);
    await scheduler.start(0, 1);
    await flush();

    const starts = sources.map((source) => source.start.mock.calls[0]!.slice(0, 3) as number[]);
    // 源时间 0.4s 对应时间线 0：首块立即播放；下一源块 0.8s 对应时间线 0.2s。
    expect(starts[0]![0]).toBeCloseTo(0, 6);
    expect(starts[0]![1]).toBeCloseTo(0, 6);
    expect(starts[0]![2]).toBeCloseTo(0.4, 2);
    expect(starts[1]![0]).toBeCloseTo(0.2, 3);
    expect(starts[1]![1]).toBeCloseTo(0, 6);
    for (const source of sources) {
      expect(source.playbackRate.value).toBe(2);
    }
    scheduler.dispose();
  });

  it("保持音高时把重采样 PCM 送入 AudioWorklet，按片段时间与倍率启动", async () => {
    mediaBunnyBuffersTo(2.4);
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([{
      ...clip(),
      timelineEnd: 1.2,
      sourceStart: 0,
      rate: 2,
      preservePitch: true,
    }]);
    await scheduler.start(0, 1);
    // 先让片段在时钟 0 处起排。
    await flush();
    // 输出逼近 1s 预排程上限时调度器按 100ms 轮询等待时钟前进；假时钟停住会卡在收尾前。
    for (let step = 1; step <= 12; step += 1) {
      (context as unknown as { currentTime: number }).currentTime = step * 0.05;
      await new Promise((resolve) => setTimeout(resolve, 110));
    }

    // 保持音高路径不创建 AudioBufferSourceNode，全部由 Worklet 节点出声。
    expect(sources).toHaveLength(0);
    expect(pitchWorklet.nodes).toHaveLength(1);
    const node = pitchWorklet.nodes[0] as FakePitchNode;
    expect(node.start).toHaveBeenCalledTimes(1);
    const [when, offset, duration, rate] = node.start.mock.calls[0] as [
      number,
      number,
      number | undefined,
      number,
    ];
    // 片段在时间线 0 起播，但节点按上下文时钟至少延后 20ms 启动。
    expect(when).toBeCloseTo(0.02, 6);
    expect(offset).toBe(0);
    // 0.2.0 的 duration 参数会移除当前活动段导致静音；结束时由 voice 定时器断连。
    expect(duration).toBeUndefined();
    expect(rate).toBe(2);
    expect(node.addedFrames.length).toBeGreaterThan(0);
    const fedFrames = node.addedFrames.reduce((sum, frames) => sum + frames, 0);
    // 起播延后 0.02s 使源窗口从 0.04s 开始；源剩余 2.36s 重采样到 44.1kHz 后喂入。
    expect(fedFrames).toBeGreaterThan(2.36 * 44_100 * 0.97);
    expect(fedFrames).toBeLessThan(2.36 * 44_100 * 1.03);
    const clipGain = gains.find((gain) => gain !== gains[0]);
    expect(clipGain?.gain.value).toBeCloseTo(0.8, 5);
    scheduler.dispose();
  });

  it("保持音高时把跨出源窗口的末块裁到源结束时间", async () => {
    // 解码块按 0.4s 对齐：片段源窗口 0–2.2s，最后一个块 2.0–2.4s 必须裁剪。
    mediaBunnyBuffersTo(3.2);
    const { context } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([{
      ...clip(),
      timelineEnd: 1.1,
      sourceStart: 0,
      rate: 2,
      preservePitch: true,
    }]);
    await scheduler.start(0, 1);
    await flush();
    for (let step = 1; step <= 12; step += 1) {
      (context as unknown as { currentTime: number }).currentTime = step * 0.05;
      await new Promise((resolve) => setTimeout(resolve, 110));
    }

    expect(pitchWorklet.nodes).toHaveLength(1);
    const node = pitchWorklet.nodes[0] as FakePitchNode;
    const fedFrames = node.addedFrames.reduce((sum, frames) => sum + frames, 0);
    // 起播延后 0.02s 使源窗口从 0.04s 开始，源结束 2.2s：应喂入约 2.16s。
    const expected = (2.2 - 0.04) * 44_100;
    expect(fedFrames).toBeGreaterThan(expected * 0.97);
    // 未裁剪会多喂 2.2–2.4s（约 8.8k 帧），上界必须排除。
    expect(fedFrames).toBeLessThan(expected * 1.03);
    scheduler.dispose();
  });

  it("预加载创建并释放一个 Worklet 节点，不阻塞后续播放", async () => {
    const { context, sources } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.preload();
    expect(pitchWorklet.preloads).toBe(1);
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();
    expect(sources.length).toBeGreaterThan(0);
    scheduler.dispose();
  });

  it("fails closed and leaves no sources when audio cannot be opened", async () => {
    const { context, sources } = audioContext();
    const original = mediabunny.AudioBufferSink.prototype.buffers;
    mediabunny.AudioBufferSink.prototype.buffers = async function* empty() {
      yield* [];
    };
    try {
      const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
      await scheduler.prepare([clip()]);
      await scheduler.start(0, 1);
      await flush();
      expect(sources).toHaveLength(0);
      scheduler.dispose();
    } finally {
      mediabunny.AudioBufferSink.prototype.buffers = original;
    }
  });
});

describe("TimelineAudioScheduler 音量自动化（规则 5.6/5.7）", () => {
  function automatedClip(values: Array<[number, number]>): ReturnType<typeof clip> {
    return {
      ...clip(),
      volumeKeyframes: values.map(([time, value], index) => ({
        id: `auto-${index}`,
        time,
        value,
      })),
    };
  }

  it("有关键帧时按 60Hz 在缓冲窗口内排程 ramp", async () => {
    const { context, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([automatedClip([[0, 0], [120_000, -20]])]);
    await scheduler.start(0, 1);
    await flush();

    const clipGains = gains.filter((gain) => gain !== gains[0]);
    expect(clipGains.length).toBeGreaterThan(0);
    const automations = clipGains.flatMap((gain) => gain.gain.linearRampToValueAtTime.mock.calls);
    // 0→-20 dB 的包络：窗口起点由 setValueAtTime 写入 0 dB（轨道 0.8 × 1 = 0.8），
    // ramp 从下一个 60Hz 网格点开始，因此峰值不超过 0.8；末端约 0.08。
    const starts = clipGains.flatMap((gain) => gain.gain.setValueAtTime.mock.calls);
    expect(starts[0]![0]).toBeCloseTo(0.8, 3);
    expect(automations.length).toBeGreaterThan(30);
    const values = automations.map((call) => call[0] as number);
    expect(Math.max(...values)).toBeGreaterThan(0.75);
    expect(Math.max(...values)).toBeLessThanOrEqual(0.8);
    expect(values.at(-1)!).toBeCloseTo(0.08, 3);
    // 采样网格按 60 Hz：相邻 ramp 目标时间间隔约 1/60s。
    const times = automations.map((call) => call[1] as number);
    for (let index = 1; index < times.length; index += 1) {
      expect(times[index]!).toBeGreaterThan(times[index - 1]!);
    }
    for (const gain of clipGains) {
      expect(gain.gain.setValueAtTime).toHaveBeenCalled();
    }
    scheduler.dispose();
  });

  it("只改音量关键帧时重排在途节点，不重建解码源", async () => {
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context, sourceProvider: blobProvider });
    await scheduler.prepare([automatedClip([[0, 0], [120_000, -20]])]);
    await scheduler.start(0, 1);
    await flush();

    const sourceCount = sources.length;
    const clipGains = gains.filter((gain) => gain !== gains[0]);
    const rampsBefore = clipGains.map(
      (gain) => gain.gain.linearRampToValueAtTime.mock.calls.length,
    );

    await scheduler.prepare([automatedClip([[0, -20], [120_000, 0]])]);
    expect(sources).toHaveLength(sourceCount);
    for (const source of sources) expect(source.stop).not.toHaveBeenCalled();
    for (const [index, gain] of clipGains.entries()) {
      expect(gain.gain.cancelScheduledValues).toHaveBeenCalled();
      expect(gain.gain.linearRampToValueAtTime.mock.calls.length)
        .toBeGreaterThan(rampsBefore[index]!);
    }
    scheduler.dispose();
  });
});

describe("窗口内懒加载（timeline-range-media-source.md 规则 3）", () => {
  beforeEach(() => {
    mediabunny.state.buffers = [0, 0.4, 0.8].map((timestamp) => ({
      buffer: bufferOf(32_000, 0.4),
      timestamp,
    }));
    mediabunny.state.inputs = 0;
    mediabunny.state.disposedInputs = 0;
    mediabunny.state.authFailures = 0;
    mediabunny.state.noTrack = false;
    mediabunny.state.urlRequests = [];
    mediabunny.state.urlOptions = [];
    mediabunny.state.blobSources = [];
    blobProvider.open.mockClear();
  });

  it("prepare 不取源；进入窗口后用 UrlSource + 凭据打开，结束后释放 sink", async () => {
    const { context } = audioContext();
    const provider = {
      open: vi.fn(async () => ({
        type: "url" as const,
        url: "https://media.example/audio.m4a",
        credentials: "include" as const,
      })),
    };
    const scheduler = new TimelineAudioScheduler({
      getContext: () => context,
      sourceProvider: provider,
    });
    await scheduler.prepare([{ ...clip(), timelineEnd: 0.8 }]);
    expect(provider.open).not.toHaveBeenCalled();
    expect(mediabunny.state.inputs).toBe(0);

    await scheduler.start(0, 1);
    await flush();

    expect(provider.open).toHaveBeenCalledWith(
      { kind: "audio", src: "audio-key" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(mediabunny.state.blobSources).toHaveLength(0);
    expect(mediabunny.state.urlRequests).toHaveLength(1);
    expect(mediabunny.state.urlRequests[0]!.url).toBe("https://media.example/audio.m4a");
    expect(mediabunny.state.urlRequests[0]!.credentials).toBe("include");
    expect(mediabunny.state.urlOptions[0]).toMatchObject({
      maxCacheSize: 16 * 1024 * 1024,
      parallelism: 2,
    });
    // 片段结束、离开排程窗口后 Input 被释放
    expect(mediabunny.state.disposedInputs).toBe(1);
    scheduler.dispose();
  });

  it("本地源使用 BlobSource，不构造 UrlSource", async () => {
    const { context } = audioContext();
    const scheduler = new TimelineAudioScheduler({
      getContext: () => context,
      sourceProvider: blobProvider,
    });
    await scheduler.prepare([{ ...clip(), timelineEnd: 0.8 }]);
    await scheduler.start(0, 1);
    await flush();

    expect(mediabunny.state.blobSources).toHaveLength(1);
    expect(mediabunny.state.urlRequests).toHaveLength(0);
    scheduler.dispose();
  });

  it("401 强制重描述一次并重试；没有源提供者时静音且不建立 Input", async () => {
    const { context } = audioContext();
    const provider = {
      open: vi.fn(async () => ({
        type: "url" as const,
        url: "https://media.example/audio.m4a",
        credentials: "omit" as const,
      })),
    };
    mediabunny.state.authFailures = 1;
    const scheduler = new TimelineAudioScheduler({
      getContext: () => context,
      sourceProvider: provider,
    });
    await scheduler.prepare([{ ...clip(), timelineEnd: 0.8 }]);
    await scheduler.start(0, 1);
    await flush();

    expect(provider.open).toHaveBeenCalledTimes(2);
    expect(provider.open).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ forceRefresh: true, signal: expect.any(AbortSignal) }),
    );
    // 重试成功后照常排程
    expect(mediabunny.state.inputs).toBe(2);
    scheduler.dispose();

    mediabunny.state.inputs = 0;
    const silent = new TimelineAudioScheduler({ getContext: () => context });
    await silent.prepare([{ ...clip(), timelineEnd: 0.8 }]);
    await silent.start(0, 1);
    await flush();
    expect(mediabunny.state.inputs).toBe(0);
    silent.dispose();
  });

  it("同一 sourceId 的代理与原源使用不同 sink，变体切换时释放旧 sink", async () => {
    const { context } = audioContext();
    const scheduler = new TimelineAudioScheduler({
      getContext: () => context,
      sourceProvider: blobProvider,
    });
    await scheduler.prepare([{ ...clip(), timelineEnd: 0.8, variant: "proxy:one" }]);
    await scheduler.start(0, 1);
    await flush();
    expect(mediabunny.state.blobSources).toHaveLength(1);

    scheduler.pause();
    await scheduler.prepare([{ ...clip(), timelineEnd: 0.8 }]);
    expect(mediabunny.state.disposedInputs).toBe(1);

    await scheduler.start(0, 2);
    await flush();
    expect(mediabunny.state.blobSources).toHaveLength(2);
    expect(mediabunny.state.inputs).toBe(2);
    scheduler.dispose();
  });

  it("源打开失败通知消费方，取消打开不通知", async () => {
    const { context } = audioContext();
    const failures: string[] = [];
    const scheduler = new TimelineAudioScheduler({
      getContext: () => context,
      sourceProvider: blobProvider,
      onSourceOpenFailure: (failed) => failures.push(failed.id),
    });
    mediabunny.state.noTrack = true;
    await scheduler.prepare([{ ...clip(), timelineEnd: 0.8 }]);
    await scheduler.start(0, 1);
    await flush();
    expect(failures).toEqual(["clip-1"]);

    failures.length = 0;
    mediabunny.state.noTrack = false;
    await scheduler.prepare([{ ...clip(), timelineEnd: 10 }]);
    await scheduler.start(0, 2);
    scheduler.pause();
    await flush();
    expect(failures).toEqual([]);
    scheduler.dispose();
  });
});
