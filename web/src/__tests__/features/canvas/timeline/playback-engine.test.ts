import { describe, expect, it, vi } from "vitest";

import type { AudioScheduler, ScheduledAudioClip } from "@/features/canvas/timeline/audio";
import { type MasterClock,TimelineMasterClock } from "@/features/canvas/timeline/clock";
import {
  MediaSessionPool,
  type PrefetchWindowResult,
} from "@/features/canvas/timeline/media-session";
import type {
  PlaybackEngineDocument,
  PlaybackEngineOptions,
  PlaybackEngineSink,
} from "@/features/canvas/timeline/playback-engine";
import { PlaybackEngine } from "@/features/canvas/timeline/playback-engine";
import { SourceStore } from "@/features/canvas/timeline/source";

vi.mock("@/lib/file-access", () => ({
  credentialsForDelivery: vi.fn(() => undefined),
  isAbortError: vi.fn((error: unknown) => error instanceof DOMException && error.name === "AbortError"),
  resolveMediaUrlWithRetry: vi.fn(async (src: string) => ({ url: `resolved:${src}` })),
}));

function prefetchResult(frames = 0): PrefetchWindowResult {
  return { requestId: 1, sessionId: 1, mediaId: "video-1", frames };
}

function fakePool(): MediaSessionPool {
  return {
    register: (source: { id: string }) => ({ id: source.id, kind: "video" as const, source }),
    acquire: vi.fn(async () => null),
    prefetchWindow: vi.fn(async () => prefetchResult()),
    cancelSession: vi.fn(),
    dispose: vi.fn(),
  } as unknown as MediaSessionPool;
}

interface FrameRequestLog {
  sourceTime: number;
  quality: string;
  cache?: string;
  previewMaxWidth?: number;
  previewMaxHeight?: number;
  desiredWidth?: number;
  desiredHeight?: number;
  resolve: (frame: {
    mediaId: string;
    sourceTime: number;
    quality: string;
    bitmap: ImageBitmap;
    width: number;
    height: number;
    close: () => void;
  }) => void;
}

interface PrefetchLog {
  handle: { id: string };
  options: {
    sessionId: number;
    windows: { sourceTime: number; before: number }[];
    intent?: string;
    blockBudgetRatio?: number;
    signal?: AbortSignal;
  };
}

function controllablePool(): {
  pool: MediaSessionPool;
  requests: FrameRequestLog[];
  prefetches: PrefetchLog[];
} {
  const requests: FrameRequestLog[] = [];
  const prefetches: PrefetchLog[] = [];
  const pool = {
    register: (source: { id: string }) => ({ id: source.id, kind: "video" as const, source }),
    acquire: vi.fn((
      _handle: unknown,
      options: {
        sourceTime: number;
        quality: string;
        cache?: string;
        previewMaxWidth?: number;
        previewMaxHeight?: number;
        desiredWidth?: number;
        desiredHeight?: number;
      },
    ) => (
      new Promise((resolve) => {
        requests.push({
          sourceTime: options.sourceTime,
          quality: options.quality,
          cache: options.cache,
          previewMaxWidth: options.previewMaxWidth,
          previewMaxHeight: options.previewMaxHeight,
          desiredWidth: options.desiredWidth,
          desiredHeight: options.desiredHeight,
          resolve,
        });
      })
    )),
    prefetchWindow: vi.fn(async (handle: PrefetchLog["handle"], options: PrefetchLog["options"]) => {
      prefetches.push({ handle, options });
      return prefetchResult();
    }),
    cancelSession: vi.fn(),
    dispose: vi.fn(),
  } as unknown as MediaSessionPool;
  return { pool, requests, prefetches };
}

/** 方向预填在途时保持 pending，便于断言取消信号；中止后 resolve。 */
function prefillPool(): {
  pool: MediaSessionPool;
  prefetches: PrefetchLog[];
} {
  const prefetches: PrefetchLog[] = [];
  const pool = {
    register: (source: { id: string }) => ({ id: source.id, kind: "video" as const, source }),
    acquire: vi.fn(async () => null),
    prefetchWindow: vi.fn((handle: PrefetchLog["handle"], options: PrefetchLog["options"]) => {
      prefetches.push({ handle, options });
      return new Promise<PrefetchWindowResult>((resolve) => {
        options.signal?.addEventListener("abort", () => resolve(prefetchResult()), { once: true });
      });
    }),
    cancelSession: vi.fn(),
    dispose: vi.fn(),
  } as unknown as MediaSessionPool;
  return { pool, prefetches };
}

/** 手动控制预填结果，用于验证低水位续块与容量不足熔断。 */
function manualPrefillPool(): {
  pool: MediaSessionPool;
  prefetches: PrefetchLog[];
  resolveNext: (result: PrefetchWindowResult) => void;
} {
  const prefetches: PrefetchLog[] = [];
  const resolvers: ((result: PrefetchWindowResult) => void)[] = [];
  const pool = {
    register: (source: { id: string }) => ({ id: source.id, kind: "video" as const, source }),
    acquire: vi.fn(async () => null),
    prefetchWindow: vi.fn((handle: PrefetchLog["handle"], options: PrefetchLog["options"]) => {
      prefetches.push({ handle, options });
      return new Promise<PrefetchWindowResult>((resolve) => {
        resolvers.push(resolve);
        options.signal?.addEventListener("abort", () => resolve(prefetchResult()), { once: true });
      });
    }),
    cancelSession: vi.fn(),
    dispose: vi.fn(),
  } as unknown as MediaSessionPool;
  return {
    pool,
    prefetches,
    resolveNext: (result) => resolvers.shift()?.(result),
  };
}

function frameAt(sourceTime: number, quality: string) {
  return {
    mediaId: "video-1",
    sourceTime,
    quality,
    bitmap: {} as ImageBitmap,
    width: 1,
    height: 1,
    close: vi.fn(),
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function sink(): PlaybackEngineSink & { playheads: number[]; sessions: string[] } {
  return {
    playheads: [],
    sessions: [],
    present: vi.fn(),
    setPlayhead(time) { this.playheads.push(time); },
    onSessionChange(session) { this.sessions.push(session); },
  };
}

function document(duration = 10): PlaybackEngineDocument {
  return {
    duration,
    fps: 30,
    visualAt: () => [],
    audioClips: () => [],
  };
}

function videoDocument(): PlaybackEngineDocument {
  return {
    duration: 10,
    fps: 30,
    visualAt: (time) => [{
      sourceId: "source-1",
      kind: "video",
      src: "noxrea-file:one",
      sourceTime: time,
      gain: 1,
      clipId: "clip-1",
      trackId: "track-1",
      trackIndex: 0,
      displayWidth: 1920,
      displayHeight: 1080,
      transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotate: 0 },
      opacity: 1,
      blendMode: "normal",
    }],
    audioClips: () => [],
  };
}

/** 8K 源在 3,000×2,000 backing 上放大 5×：现行采样达到源分辨率上限。 */
function scaledVideoDocument(
  blendMode: "normal" | "multiply" = "normal",
): PlaybackEngineDocument {
  return {
    duration: 10,
    fps: 30,
    width: 3000,
    height: 2000,
    visualAt: (time) => [{
      sourceId: "source-1",
      kind: "video",
      src: "noxrea-file:one",
      sourceTime: time,
      gain: 1,
      clipId: "clip-1",
      trackId: "track-1",
      trackIndex: 0,
      displayWidth: 7680,
      displayHeight: 4320,
      transform: { positionX: 0, positionY: 0, scaleX: 5, scaleY: 5, rotate: 0 },
      opacity: 1,
      blendMode,
    }],
    audioClips: () => [],
  };
}

function engineWithSink(
  output: PlaybackEngineSink,
  options: Partial<Omit<PlaybackEngineOptions, "sink">> = {},
): PlaybackEngine {
  return new PlaybackEngine({
    sourceStore: new SourceStore({
      fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
    }),
    pool: fakePool(),
    getAudioContext: () => null,
    sink: output,
    schedule: () => 1,
    cancelSchedule: () => undefined,
    ...options,
  });
}

function audioDocument(
  overrides: {
    structureKey?: string;
    muted?: boolean;
    timelineEnd?: number;
  } = {},
): PlaybackEngineDocument {
  return {
    duration: 10,
    fps: 30,
    structureKey: overrides.structureKey ?? "audio-base",
    visualAt: () => [],
    audioClips: () => [{
      id: JSON.stringify(["t-audio", "a1"]),
      sourceId: "s-audio",
      kind: "audio",
      src: "audio-key",
      timelineStart: 0,
      timelineEnd: overrides.timelineEnd ?? 5,
      sourceStart: 0,
      rate: 1,
      preservePitch: false,
      gain: 1,
      trackGain: 1,
      muted: overrides.muted ?? false,
    }],
  };
}

function fakeAudioScheduler(): {
  scheduler: AudioScheduler;
  prepare: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
} {
  let playing = false;
  const prepare = vi.fn(async (clips: readonly ScheduledAudioClip[]) => {
    void clips;
  });
  const start = vi.fn(async (time: number, sessionId: number) => {
    void time;
    void sessionId;
    playing = true;
  });
  const stop = vi.fn(() => {
    playing = false;
  });
  const scheduler: AudioScheduler = {
    prepare,
    start,
    seek: vi.fn(),
    pause: vi.fn(() => {
      playing = false;
    }),
    stop,
    setMasterGain: vi.fn(),
    previewGain: vi.fn(),
    clearGainPreview: vi.fn(),
    isPlaying: () => playing,
    dispose: vi.fn(),
  };
  return { scheduler, prepare, start, stop };
}

describe("PlaybackEngine", () => {
  it("keeps UI-driven seek and scrub positions beyond the document duration", async () => {
    const output = sink();
    const engine = engineWithSink(output);
    engine.setDocument(document(10));
    await flush();

    // 可寻址上界由编辑器按有效跨度负责，引擎不得按文档时长二次钳制（model-revision 1.12）。
    await engine.seek(12);
    expect(engine.getTime()).toBe(12);
    expect(output.playheads.at(-1)).toBe(12);

    await engine.beginScrub(20);
    expect(output.playheads.at(-1)).toBe(20);
    await engine.updateScrub(25);
    expect(output.playheads.at(-1)).toBe(25);
    await engine.endScrub(30);
    expect(engine.getTime()).toBe(30);

    engine.dispose();
  });

  it("首个 move 早于 beginScrub 目标完成时仍进入拖动并解码最新位置", async () => {
    const output = sink();
    const engine = engineWithSink(output);
    engine.setDocument(document(10));
    await flush();
    vi.mocked(output.present).mockClear();

    // 不等待 beginScrub：首个 update 先于 begin 的目标构建完成到达，
    // 会话必须仍处于拖动状态，最新位置由 update 的 scrub job 解码。
    const begin = engine.beginScrub(5);
    const update = engine.updateScrub(6);
    await Promise.all([begin, update]);
    await flush();

    expect(output.present).toHaveBeenCalledTimes(1);
    const [frames, target] = vi.mocked(output.present).mock.calls[0]!;
    expect(frames).toEqual([]);
    expect(target.time).toBeCloseTo(6, 5);
    expect(target.quality).toBe("scrub");
    expect(engine.getTime()).toBe(6);

    engine.dispose();
  });

  it("keeps scrub positions outside an empty document", async () => {
    const output = sink();
    const engine = engineWithSink(output);
    engine.setDocument(document(0));
    await flush();

    await engine.beginScrub(18);
    await engine.updateScrub(30);
    expect(output.playheads.at(-1)).toBe(30);
    expect(engine.getTime()).toBe(30);
    await engine.endScrub(30);
    expect(engine.getTime()).toBe(30);

    engine.dispose();
  });

  it("keeps the existing data clamp when the document is replaced", async () => {
    const output = sink();
    const engine = engineWithSink(output);
    engine.setDocument(document(10));
    await flush();
    await engine.seek(30);
    expect(engine.getTime()).toBe(30);

    // 文档替换属于数据钳制，不属于 UI 驱动定位，仍按新文档时长收回播放头。
    engine.setDocument(document(10));
    await flush();
    expect(engine.getTime()).toBe(10);

    engine.dispose();
  });

  it("does not stop a running session when the document is replaced", async () => {
    const seconds = 0;
    const sourceStore = new SourceStore({
      fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
    });
    const pool = fakePool();
    const clock = new TimelineMasterClock({ now: () => seconds });
    const output = sink();
    const engine = new PlaybackEngine({
      sourceStore,
      pool,
      clock,
      getAudioContext: () => null,
      sink: output,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    engine.setDocument(document());
    await engine.play();
    expect(engine.isPlaying()).toBe(true);

    engine.setDocument(document());
    expect(engine.isPlaying()).toBe(true);
  });

  it("等待音频 resume 的 play 被 pause 取消后不再进入播放", async () => {
    const output = sink();
    const resolvers: Array<(value: boolean) => void> = [];
    const cancelStart = vi.fn();
    const clock = {
      state: "stopped",
      currentSessionId: 0,
      now: () => 0,
      start: vi.fn(() => new Promise<boolean>((resolve) => resolvers.push(resolve))),
      cancelStart,
      pause: vi.fn(() => 0),
      resume: vi.fn(async () => undefined),
      seek: vi.fn(),
      stop: vi.fn(),
      setRate: vi.fn(),
      dispose: vi.fn(),
    } as unknown as MasterClock;
    const engine = engineWithSink(output, { clock });
    engine.setDocument(document(10));
    await flush();

    const play = engine.play();
    await flush();
    expect(resolvers).toHaveLength(1);
    engine.pause();
    resolvers[0]?.(true);
    await play;
    await flush();

    expect(engine.isPlaying()).toBe(false);
    expect(cancelStart).toHaveBeenCalled();
    engine.dispose();
  });

  it("等待中的 play 被 seek 取代后按新位置重新启动", async () => {
    const output = sink();
    const resolvers: Array<(value: boolean) => void> = [];
    const start = vi.fn(() => new Promise<boolean>((resolve) => resolvers.push(resolve)));
    const clock = {
      state: "stopped",
      currentSessionId: 0,
      now: () => 0,
      start,
      cancelStart: vi.fn(),
      pause: vi.fn(() => 0),
      resume: vi.fn(async () => undefined),
      seek: vi.fn(),
      stop: vi.fn(),
      setRate: vi.fn(),
      dispose: vi.fn(),
    } as unknown as MasterClock;
    const engine = engineWithSink(output, { clock });
    engine.setDocument(document(10));
    await flush();

    const play = engine.play();
    await flush();
    expect(resolvers).toHaveLength(1);
    const seek = engine.seek(4);
    await flush();
    expect(resolvers.length).toBeGreaterThanOrEqual(2);
    for (const resolve of resolvers) resolve(true);
    await Promise.all([play, seek]);
    await flush();

    expect(engine.isPlaying()).toBe(true);
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[1]).toEqual([4, expect.any(Number)]);
    engine.dispose();
  });

  it("keeps one playback frame request in flight and renders the newest target", async () => {
    let seconds = 0;
    const scheduled: Array<() => void> = [];
    const { pool, requests } = controllablePool();
    const output = sink();
    const sourceStore = new SourceStore({
      fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
    });
    const engine = new PlaybackEngine({
      sourceStore,
      pool,
      getAudioContext: () => null,
      sink: output,
      now: () => seconds,
      schedule: (callback) => {
        scheduled.push(callback);
        return scheduled.length;
      },
      cancelSchedule: () => undefined,
    });
    const doc: PlaybackEngineDocument = {
      duration: 10,
      fps: 30,
      visualAt: (time) => [{
        sourceId: "source-1",
        kind: "video",
        src: "noxrea-file:one",
        sourceTime: time,
        gain: 1,
        clipId: "clip-1",
        trackId: "track-1",
        trackIndex: 0,
        displayWidth: 1920,
        displayHeight: 1080,
        transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotate: 0 },
        opacity: 1,
        blendMode: "normal",
      }],
      audioClips: () => [],
    };

    engine.setDocument(doc);
    await flush();
    expect(requests).toHaveLength(1);
    requests[0]!.resolve(frameAt(0, "exact"));
    await flush();
    expect(output.present).toHaveBeenCalledTimes(1);

    await engine.play();
    await flush();
    expect(requests).toHaveLength(2);

    const firstTick = scheduled.shift();
    seconds = 0.1;
    firstTick?.();
    const secondTick = scheduled.shift();
    seconds = 0.2;
    secondTick?.();
    await flush();
    // 解码未完成时不再叠加请求，只保留最新目标。
    expect(requests).toHaveLength(2);

    requests[1]!.resolve(frameAt(0, "exact"));
    await flush();
    // 播放中的迟到帧允许上屏；随后直接跳到最新目标。
    expect(output.present).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(3);
    expect(requests[2]!.sourceTime).toBeCloseTo(0.2, 5);

    requests[2]!.resolve(frameAt(0.2, "exact"));
    await flush();
    expect(output.present).toHaveBeenCalledTimes(3);

    engine.dispose();
  });

  it("连续 step 请求保持 exact 并合并为一个序列", async () => {
    const { pool, requests } = controllablePool();
    const output = sink();
    const sourceStore = new SourceStore({
      fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
    });
    const engine = new PlaybackEngine({
      sourceStore,
      pool,
      getAudioContext: () => null,
      sink: output,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    engine.setDocument(videoDocument());
    await flush();
    expect(requests).toHaveLength(1);
    requests[0]!.resolve(frameAt(0, "exact"));
    await flush();
    expect(output.present).toHaveBeenCalledTimes(1);

    const step1 = engine.step(1 / 30);
    await flush();
    expect(requests).toHaveLength(2);
    expect(requests[1]!.quality).toBe("exact");
    expect(requests[1]!.cache).toBe("exact");

    const step2 = engine.step(2 / 30);
    await flush();
    // 连续步进不中止在途 exact，也不叠加第二个请求。
    expect(requests).toHaveLength(2);

    requests[1]!.resolve(frameAt(1 / 30, "exact"));
    await flush();
    expect(requests).toHaveLength(3);
    expect(requests[2]!.sourceTime).toBeCloseTo(2 / 30, 5);

    requests[2]!.resolve(frameAt(2 / 30, "exact"));
    await flush();
    expect(output.present).toHaveBeenCalledTimes(3);
    expect(await step1).toBeUndefined();
    expect(await step2).toBeUndefined();
    engine.dispose();
  });

  it("暂停定位稳定后按预算窗口预滚播放头前区域，并在拖动时取消", async () => {
    const { pool, requests, prefetches } = controllablePool();
    const output = sink();
    const sourceStore = new SourceStore({
      fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
    });
    const engine = new PlaybackEngine({
      sourceStore,
      pool,
      getAudioContext: () => null,
      sink: output,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    engine.setDocument(videoDocument());
    await flush();
    requests[0]!.resolve(frameAt(0, "exact"));
    await flush();
    await flush();

    const seek = engine.seek(1);
    await flush();
    expect(requests).toHaveLength(2);
    requests[1]!.resolve(frameAt(1, "exact"));
    await seek;

    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(prefetches).toHaveLength(1);
    expect(prefetches[0]!.options.windows).toEqual([{ sourceTime: 1, before: 1 }]);
    expect(prefetches[0]!.options.intent).toBe("preroll");
    expect(prefetches[0]!.options.blockBudgetRatio).toBe(0.75);

    const seekAgain = engine.seek(2);
    await flush();
    requests[2]!.resolve(frameAt(2, "exact"));
    await seekAgain;
    await new Promise((resolve) => setTimeout(resolve, 100));
    await engine.beginScrub(3);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // 拖动取消已排定的预滚，不会在交互期间抢占解码。
    expect(prefetches).toHaveLength(1);

    engine.dispose();
  });

  it("后退拖动启动方向预填，换向时中止在途块", async () => {
    const { pool, prefetches } = prefillPool();
    const output = sink();
    const engine = new PlaybackEngine({
      sourceStore: new SourceStore({
        fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
      }),
      pool,
      getAudioContext: () => null,
      sink: output,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    engine.setDocument(videoDocument());
    await flush();

    await engine.beginScrub(5);
    await engine.updateScrub(4.9);
    await flush();
    expect(prefetches).toHaveLength(1);
    expect(prefetches[0]!.options.intent).toBe("direction");
    expect(prefetches[0]!.options.windows).toEqual([{ sourceTime: 4.9, before: 1 }]);
    expect(prefetches[0]!.options.blockBudgetRatio).toBe(0.75);
    expect(prefetches[0]!.options.signal?.aborted).toBe(false);

    await engine.updateScrub(5.1);
    await flush();
    expect(prefetches[0]!.options.signal?.aborted).toBe(true);
    expect(prefetches).toHaveLength(1);

    await engine.endScrub(5.1);
    engine.dispose();
  });

  it("连续 ← 启动方向预填，停止输入后交给 settle 预滚", async () => {
    const { pool, prefetches } = prefillPool();
    const output = sink();
    const engine = new PlaybackEngine({
      sourceStore: new SourceStore({
        fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
      }),
      pool,
      getAudioContext: () => null,
      sink: output,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    engine.setDocument(videoDocument());
    await flush();

    await engine.seek(5);
    await engine.step(4.9);
    await flush();
    expect(prefetches).toHaveLength(1);
    expect(prefetches[0]!.options.intent).toBe("direction");
    expect(prefetches[0]!.options.signal?.aborted).toBe(false);

    await engine.step(4.85);
    await flush();
    expect(prefetches).toHaveLength(1);

    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(prefetches.length).toBeGreaterThanOrEqual(2);
    expect(prefetches.at(-1)!.options.intent).toBe("preroll");
    expect(prefetches[0]!.options.signal?.aborted).toBe(true);
    engine.dispose();
  });

  it("前向 step 不启动方向预填，并中止后退方向在途块", async () => {
    const { pool, prefetches } = prefillPool();
    const output = sink();
    const engine = new PlaybackEngine({
      sourceStore: new SourceStore({
        fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
      }),
      pool,
      getAudioContext: () => null,
      sink: output,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    engine.setDocument(videoDocument());
    await flush();

    await engine.seek(5);
    await engine.step(4.9);
    await flush();
    expect(prefetches).toHaveLength(1);

    await engine.step(5);
    await flush();
    expect(prefetches).toHaveLength(1);
    expect(prefetches[0]!.options.signal?.aborted).toBe(true);
    engine.dispose();
  });

  it("后退目标持续移动不中止在途块，完成后按低水位续块", async () => {
    const { pool, prefetches, resolveNext } = manualPrefillPool();
    const output = sink();
    const engine = new PlaybackEngine({
      sourceStore: new SourceStore({
        fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
      }),
      pool,
      getAudioContext: () => null,
      sink: output,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    engine.setDocument(videoDocument());
    await flush();

    await engine.beginScrub(5);
    await engine.updateScrub(4.9);
    await flush();
    expect(prefetches).toHaveLength(1);
    expect(prefetches[0]!.options.signal?.aborted).toBe(false);

    // 指针越过块起点 0.3s：在途块覆盖的仍是将要使用的更早帧，不得取消。
    await engine.updateScrub(4.6);
    await flush();
    expect(prefetches).toHaveLength(1);
    expect(prefetches[0]!.options.signal?.aborted).toBe(false);

    resolveNext({ ...prefetchResult(10), cachedSeconds: 1, blockSeconds: 1 });
    await flush();
    // 4.6 距覆盖起点 3.9 还有 0.7s，高于 0.3×W 的低水位。
    expect(prefetches).toHaveLength(1);

    // 剩余覆盖 0.2s，低于低水位，排下一块并补更早区间。
    await engine.updateScrub(4.1);
    await flush();
    expect(prefetches).toHaveLength(2);
    expect(prefetches[1]!.options.windows).toEqual([{ sourceTime: 4.1, before: 1 }]);
    expect(prefetches[1]!.options.signal?.aborted).toBe(false);

    await engine.endScrub(4.1);
    engine.dispose();
  });

  it("预填容量不足后本次方向会话不再重试", async () => {
    const { pool, prefetches, resolveNext } = manualPrefillPool();
    const output = sink();
    const engine = new PlaybackEngine({
      sourceStore: new SourceStore({
        fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
      }),
      pool,
      getAudioContext: () => null,
      sink: output,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    engine.setDocument(videoDocument());
    await flush();

    await engine.beginScrub(5);
    await engine.updateScrub(4.9);
    await flush();
    expect(prefetches).toHaveLength(1);

    resolveNext({
      ...prefetchResult(),
      capacityMiss: true,
      blockSeconds: 0,
      cachedSeconds: 0,
    });
    await flush();
    await engine.updateScrub(4.5);
    await flush();
    await engine.updateScrub(4);
    await flush();
    // 装不下最小块时走现有 fill/seek，不得进入重试风暴。
    expect(prefetches).toHaveLength(1);

    await engine.endScrub(4);
    engine.dispose();
  });

  it("文档只改可见性/静音/音量时不重启音频，时间线变化才重启", async () => {
    const { scheduler: audio, prepare: prepareAudio, start: startAudio } = fakeAudioScheduler();
    const sourceStore = new SourceStore({
      fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
    });
    vi.spyOn(sourceStore, "acquire").mockImplementation(async (key) => ({
      id: `resolved:${key.kind}`,
      kind: key.kind,
      src: key.src,
      version: "v",
      type: "blob" as const,
      blob: new Blob(["bytes"]),
    }));
    const engine = new PlaybackEngine({
      sourceStore,
      pool: fakePool(),
      getAudioContext: () => null,
      sink: sink(),
      schedule: () => 1,
      cancelSchedule: () => undefined,
      audioScheduler: audio,
      now: () => 0,
    });

    engine.setDocument(audioDocument());
    await flush();
    await engine.play();
    await flush();
    expect(startAudio).toHaveBeenCalledTimes(1);
    const preparedBefore = prepareAudio.mock.calls.length;

    // 可见性/名称等变化不改变音频投影：不 prepare、不 start/stop。
    engine.setDocument(audioDocument({ structureKey: "audio-hidden" }));
    await flush();
    expect(prepareAudio).toHaveBeenCalledTimes(preparedBefore);
    expect(startAudio).toHaveBeenCalledTimes(1);

    // 仅静音变化：更新片段状态，但不重启 session。
    engine.setDocument(audioDocument({ structureKey: "audio-muted", muted: true }));
    await flush();
    expect(prepareAudio).toHaveBeenCalledTimes(preparedBefore + 1);
    expect((prepareAudio.mock.lastCall?.[0] as ScheduledAudioClip[])[0]?.muted).toBe(true);
    expect(startAudio).toHaveBeenCalledTimes(1);

    // 时间线/源变化：重建片段排程并重启。
    engine.setDocument(audioDocument({ structureKey: "audio-timeline", timelineEnd: 6 }));
    await flush();
    expect(prepareAudio).toHaveBeenCalledTimes(preparedBefore + 2);
    expect(startAudio).toHaveBeenCalledTimes(2);

    engine.dispose();
  });

  it("音频排程只登记源引用，不在文档刷新时获取音频字节", async () => {
    const sourceStore = new SourceStore({
      fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
    });
    const acquire = vi.spyOn(sourceStore, "acquire").mockImplementation(async (key) => ({
      id: `resolved:${key.kind}`,
      kind: key.kind,
      src: key.src,
      version: "v",
      type: "blob" as const,
      blob: new Blob(["bytes"]),
    }));
    const { scheduler: audio, prepare: prepareAudio } = fakeAudioScheduler();
    const engine = new PlaybackEngine({
      sourceStore,
      pool: fakePool(),
      getAudioContext: () => null,
      sink: sink(),
      schedule: () => 1,
      cancelSchedule: () => undefined,
      audioScheduler: audio,
    });
    engine.setDocument({
      duration: 10,
      fps: 30,
      visualAt: () => [],
      audioClips: () => [
        {
          id: JSON.stringify(["t-video", "v1"]),
          sourceId: "s-video",
          kind: "video",
          src: "video-key",
          timelineStart: 0,
          timelineEnd: 5,
          sourceStart: 0,
          rate: 1,
          preservePitch: false,
          gain: 1,
          trackGain: 1,
          muted: false,
        },
        {
          id: JSON.stringify(["t-audio", "a1"]),
          sourceId: "s-audio",
          kind: "audio",
          src: "audio-key",
          timelineStart: 0,
          timelineEnd: 5,
          sourceStart: 0,
          rate: 1,
          preservePitch: false,
          gain: 1,
          trackGain: 1,
          muted: false,
        },
      ],
    });

    await vi.waitFor(() => expect(prepareAudio).toHaveBeenCalled());
    const clips = prepareAudio.mock.lastCall?.[0] as ScheduledAudioClip[];
    expect(clips.map((clip) => ({
      kind: clip.source.kind,
      src: clip.source.src,
    }))).toEqual([
      { kind: "video", src: "video-key" },
      { kind: "audio", src: "audio-key" },
    ]);
    // 文档刷新不得为音频调用 acquire：字节在排程窗口内按 Range 读取
    expect(acquire).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("按当前混合状态与设备边长限制单层采样（预览纹理预算 §2）", async () => {
    const firstRequest = async (
      doc: PlaybackEngineDocument,
      options: { maxTextureSize: number; transientBlend?: () => boolean },
    ): Promise<FrameRequestLog> => {
      const { pool, requests } = controllablePool();
      const engine = engineWithSink(sink(), {
        pool,
        getPreviewSize: () => ({ width: 3000, height: 2000 }),
        getTextureCapabilities: () => ({ maxTextureSize: options.maxTextureSize }),
        ...(options.transientBlend ? { getTransientBlendLayer: options.transientBlend } : {}),
      });
      engine.setDocument(doc);
      await flush();
      expect(requests).toHaveLength(1);
      const request = requests[0]!;
      request.resolve({
        mediaId: "video-1",
        sourceTime: request.sourceTime,
        quality: request.quality,
        bitmap: {} as ImageBitmap,
        width: 1,
        height: 1,
        close: vi.fn(),
      });
      await flush();
      engine.dispose();
      return request;
    };

    const normal = await firstRequest(scaledVideoDocument("normal"), { maxTextureSize: 8192 });
    expect(normal.previewMaxWidth).toBe(7680);
    expect(normal.previewMaxHeight).toBe(4320);

    // 3,000×2,000 backing 的混合场景预留 72 MB，源纹理容量收缩到约 62.2 MB。
    const blend = await firstRequest(scaledVideoDocument("multiply"), { maxTextureSize: 8192 });
    expect(blend.previewMaxWidth!).toBeLessThan(normal.previewMaxWidth!);
    expect(blend.previewMaxWidth! * blend.previewMaxHeight! * 4).toBeLessThanOrEqual(62_217_728);
    expect(Math.abs(blend.previewMaxWidth! / blend.previewMaxHeight! - 16 / 9)).toBeLessThan(0.01);

    // 检查器瞬态混合覆盖尚未写入文档时，同样按收缩容量采样。
    const transient = await firstRequest(scaledVideoDocument("normal"), {
      maxTextureSize: 8192,
      transientBlend: () => true,
    });
    expect(transient.previewMaxWidth).toBe(blend.previewMaxWidth);
    expect(transient.previewMaxHeight).toBe(blend.previewMaxHeight);

    // 设备边长上限独立生效。
    const edge = await firstRequest(scaledVideoDocument("normal"), { maxTextureSize: 4096 });
    expect(edge.previewMaxWidth!).toBeLessThanOrEqual(4096);
    expect(edge.previewMaxWidth!).toBeGreaterThan(4000);
    expect(edge.previewMaxHeight!).toBeLessThanOrEqual(4096);
  });
});
