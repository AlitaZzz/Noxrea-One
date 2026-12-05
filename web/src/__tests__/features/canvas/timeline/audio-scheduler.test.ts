import { beforeEach, describe, expect, it, vi } from "vitest";

const mediabunny = vi.hoisted(() => {
  const state = {
    buffers: [] as Array<{ buffer: { duration: number }; timestamp: number }>,
    inputs: 0,
    disposedInputs: 0,
  };
  class Input {
    constructor() { state.inputs += 1; }
    async getPrimaryAudioTrack() { return {}; }
    dispose() { state.disposedInputs += 1; }
  }
  class AudioBufferSink {
    async *buffers() {
      for (const entry of state.buffers) yield entry;
    }
  }
  class BlobSource {
    constructor(_blob: Blob) { void _blob; }
  }
  return { state, Input, AudioBufferSink, BlobSource, ALL_FORMATS: [] };
});

vi.mock("mediabunny", () => ({
  ALL_FORMATS: mediabunny.ALL_FORMATS,
  BlobSource: mediabunny.BlobSource,
  Input: mediabunny.Input,
  AudioBufferSink: mediabunny.AudioBufferSink,
}));

import { TimelineAudioScheduler } from "@/features/canvas/timeline/audio/audio-scheduler";

interface FakeSource {
  buffer: unknown;
  onended: (() => void) | null;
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

function audioContext(): { context: AudioContext; sources: FakeSource[]; gains: FakeGain[] } {
  const sources: FakeSource[] = [];
  const gains: FakeGain[] = [];
  const context = {
    state: "running" as AudioContextState,
    currentTime: 0,
    destination: {},
    resume: vi.fn(async () => undefined),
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
      gains.push(gain);
      return gain;
    }),
    createBufferSource: vi.fn(() => {
      const source: FakeSource = {
        buffer: null,
        onended: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      sources.push(source);
      return source;
    }),
  } as unknown as AudioContext;
  return { context, sources, gains };
}

function clip(): Parameters<TimelineAudioScheduler["prepare"]>[0][number] {
  return {
    id: "clip-1",
    sourceId: "audio-1",
    blob: new Blob(["bytes"]),
    timelineStart: 0,
    timelineEnd: 1.2,
    sourceStart: 0,
    gain: 0.8,
    muted: false,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("TimelineAudioScheduler", () => {
  beforeEach(() => {
    mediabunny.state.buffers = [0, 0.4, 0.8].map((timestamp) => ({
      buffer: { duration: 0.4 },
      timestamp,
    }));
    mediabunny.state.inputs = 0;
    mediabunny.state.disposedInputs = 0;
  });

  it("schedules each streamed buffer once without per-chunk fades", async () => {
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context });
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();

    expect(mediabunny.state.inputs).toBe(1);
    expect(sources).toHaveLength(3);
    const starts = sources.map((source) => source.start.mock.calls[0]!.slice(0, 3) as number[]);
    expect(starts).toHaveLength(3);
    [0, 0.4, 0.8].forEach((when, index) => {
      expect(starts[index]![0]).toBeCloseTo(when, 5);
      expect(starts[index]![1]).toBeCloseTo(0, 5);
      expect(starts[index]![2]).toBeCloseTo(0.4, 5);
    });
    // 片段增益只在节点上设一次；缓冲区之间没有 setValueAtTime/ramp 增益台阶。
    const clipGains = gains.filter((gain) => gain !== gains[0]);
    for (const gain of clipGains) {
      expect(gain.gain.setValueAtTime).not.toHaveBeenCalled();
      expect(gain.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
      expect(gain.gain.value).toBeCloseTo(0.8, 5);
    }
    scheduler.dispose();
  });

  it("轻量增益预览直接更新在途节点，清除后恢复文档增益且不重建排程", async () => {
    const { context, sources, gains } = audioContext();
    const scheduler = new TimelineAudioScheduler({ getContext: () => context });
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
    const scheduler = new TimelineAudioScheduler({ getContext: () => context });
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
    const scheduler = new TimelineAudioScheduler({ getContext: () => context });
    await scheduler.prepare([clip()]);
    await scheduler.start(0, 1);
    await flush();

    (context as unknown as { currentTime: number }).currentTime = 0.5;
    scheduler.seek(0.9, 2);
    await flush();

    // 第二次起排从 source 0.9s 对应的缓冲位置继续；旧节点已停止。
    const lastStart = sources.at(-1)!.start.mock.calls[0]!;
    expect(lastStart[0]).toBeCloseTo(0.5, 5);
    expect(lastStart[1]).toBeGreaterThanOrEqual(0);
    scheduler.dispose();
  });

  it("fails closed and leaves no sources when audio cannot be opened", async () => {
    const { context, sources } = audioContext();
    const original = mediabunny.AudioBufferSink.prototype.buffers;
    mediabunny.AudioBufferSink.prototype.buffers = async function* empty() {
      yield* [];
    };
    try {
      const scheduler = new TimelineAudioScheduler({ getContext: () => context });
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
