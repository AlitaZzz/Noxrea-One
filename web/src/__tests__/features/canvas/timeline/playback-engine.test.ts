import { describe, expect, it, vi } from "vitest";

import type { AudioScheduler, ScheduledAudioClip } from "@/features/canvas/timeline/audio";
import { type MasterClock,TimelineMasterClock } from "@/features/canvas/timeline/clock";
import {
  MediaSessionPool,
  type MediaSourceHandle,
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

/** 真实计时器下等待异步条件，避免固定睡眠在满载时抖动。 */
async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return true;
}

/** 仅满足 anchor 跳过所需的代理缓存端口；暂停定位在测试中不使用代理。 */
function fakeProxyCache(): NonNullable<PlaybackEngineOptions["proxyCache"]> {
  return {
    sourceFor: vi.fn(async () => null),
    canUse: vi.fn(() => true),
    hasBlob: vi.fn(() => false),
    pin: vi.fn(),
    unpin: vi.fn(),
    prepare: vi.fn(),
    cancelLoads: vi.fn(),
    drop: vi.fn(),
    refresh: vi.fn(),
    retainSources: vi.fn(),
    dispose: vi.fn(),
  } as unknown as NonNullable<PlaybackEngineOptions["proxyCache"]>;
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

  it("暂停拖动按边界固定代理变体，代理中途就绪不切换，播放回到原源", async () => {
    const proxy = {
      url: "http://localhost:3000/api/files/_renditions/proxy/1/aa/proxy_f7.mp4",
      duration: 5,
      width: 480,
      height: 270,
      fps: null,
    };
    let snapshot: { status: "unknown" | "ready"; proxy: typeof proxy | null } = {
      status: "unknown",
      proxy: null,
    };
    const previewStatusOf = vi.fn(() => snapshot);
    const proxySources = {
      previewStatusOf,
      retainPreviewRequest: vi.fn(() => () => undefined),
      reportSourceFailure: vi.fn(),
    } as unknown as NonNullable<PlaybackEngineOptions["proxySources"]>;
    const sourceFor = vi.fn(async () => ({
      type: "blob" as const,
      id: "proxied-video",
      kind: "video" as const,
      src: "noxrea-file:one",
      version: "proxy:v",
      blob: new Blob(["proxied"]),
    }));
    const proxyCache = {
      sourceFor,
      canUse: vi.fn(() => true),
      hasBlob: vi.fn(() => false),
      pin: vi.fn(),
      unpin: vi.fn(),
      prepare: vi.fn(),
      cancelLoads: vi.fn(),
      drop: vi.fn(),
      refresh: vi.fn(),
      retainSources: vi.fn(),
      dispose: vi.fn(),
    } as unknown as NonNullable<PlaybackEngineOptions["proxyCache"]>;
    const registered: Array<{ variant?: string; source: { type: string } }> = [];
    const acquired: Array<{ variant?: string; source: { type: string } }> = [];
    const pool = {
      register: (
        source: { id: string; type: string },
        options?: { variant?: string },
      ) => {
        const handle = {
          id: source.id,
          kind: "video" as const,
          source,
          ...(options?.variant ? { variant: options.variant } : {}),
        };
        registered.push(handle);
        return handle;
      },
      acquire: vi.fn(async (handle: { variant?: string; source: { type: string } }) => {
        acquired.push(handle);
        return null;
      }),
      prefetchWindow: vi.fn(async () => prefetchResult()),
      cancelSession: vi.fn(),
      dispose: vi.fn(),
    } as unknown as MediaSessionPool;
    const engine = engineWithSink(sink(), {
      pool,
      proxySources,
      proxyCache,
    });

    engine.setDocument(videoDocument());
    await flush();
    // 状态未知：首次定位继续原源，不等待代理。
    await engine.beginScrub(1);
    await flush();
    expect(sourceFor).not.toHaveBeenCalled();
    expect(acquired.at(-1)?.variant).toBeUndefined();

    // 会话内代理就绪：当前拖动与 settle 不切换，只记账。
    snapshot = { status: "ready", proxy };
    await engine.updateScrub(2);
    await flush();
    expect(acquired.at(-1)?.variant).toBeUndefined();
    await engine.endScrub(2);
    await flush();
    expect(engine.getMediaStats()["preview.proxy.readyDuringSession"]).toBe(1);

    // 下一次 beginScrub 才选择代理 Blob 变体。
    await engine.beginScrub(3);
    await flush();
    expect(sourceFor).toHaveBeenCalledTimes(1);
    const proxyHandle = acquired.at(-1);
    expect(proxyHandle?.variant?.startsWith("proxy:")).toBe(true);
    expect(proxyHandle?.source.type).toBe("blob");
    expect(registered.some((handle) => handle.variant?.startsWith("proxy:"))).toBe(true);

    // 播放放弃代理计划并回到原源句柄；不再触发代理解析。
    await engine.endScrub(3);
    await flush();
    await engine.play();
    await flush();
    expect(sourceFor).toHaveBeenCalledTimes(1);
    expect(acquired.at(-1)?.variant).toBeUndefined();
    engine.dispose();
  });

  it("短代理整包在首次定位后完成时，同一变体升级为 Blob 源", async () => {
    const proxy = {
      url: "http://localhost:3000/api/files/_renditions/proxy/1/aa/proxy_f7.mp4",
      duration: 5,
      width: 480,
      height: 270,
      fps: null,
    };
    const reportSourceFailure = vi.fn();
    const proxySources = {
      previewStatusOf: vi.fn(() => ({ status: "ready" as const, proxy })),
      retainPreviewRequest: vi.fn(() => () => undefined),
      reportSourceFailure,
    } as unknown as NonNullable<PlaybackEngineOptions["proxySources"]>;
    let blobReady = false;
    const sourceFor = vi.fn(async () => (blobReady
      ? {
          type: "blob" as const,
          id: "proxied-video",
          kind: "video" as const,
          src: "noxrea-file:one",
          version: "proxy:http://localhost:3000/api/files/_renditions/proxy/1/aa/proxy_f7.mp4",
          blob: new Blob(["proxied"]),
        }
      : {
          type: "url" as const,
          id: "proxied-video",
          kind: "video" as const,
          src: "noxrea-file:one",
          version: "proxy:http://localhost:3000/api/files/_renditions/proxy/1/aa/proxy_f7.mp4@url-1",
          url: "https://signed.test/proxy.mp4",
          delivery: "signed" as const,
          credentials: "include" as RequestCredentials,
          profile: "playback" as const,
        }));
    const proxyCache = {
      sourceFor,
      canUse: vi.fn(() => true),
      hasBlob: vi.fn(() => blobReady),
      pin: vi.fn(),
      unpin: vi.fn(),
      prepare: vi.fn(),
      cancelLoads: vi.fn(),
      drop: vi.fn(),
      refresh: vi.fn(),
      retainSources: vi.fn(),
      dispose: vi.fn(),
    } as unknown as NonNullable<PlaybackEngineOptions["proxyCache"]>;
    const acquired: Array<{ variant?: string; source: { type: string } }> = [];
    const pool = {
      register: (
        source: { id: string; type: string },
        options?: { variant?: string },
      ) => ({
        id: source.id,
        kind: "video" as const,
        source,
        ...(options?.variant ? { variant: options.variant } : {}),
      }),
      acquire: vi.fn(async (handle: { variant?: string; source: { type: string } }) => {
        acquired.push(handle);
        return null;
      }),
      prefetchWindow: vi.fn(async () => prefetchResult()),
      cancelSession: vi.fn(),
      dispose: vi.fn(),
    } as unknown as MediaSessionPool;
    const engine = engineWithSink(sink(), { pool, proxySources, proxyCache });

    engine.setDocument(videoDocument());
    await flush();
    // 首次定位时整包读取尚未完成：本次会话使用代理 Range 源。
    await engine.beginScrub(1);
    await flush();
    expect(acquired.at(-1)?.variant?.startsWith("proxy:")).toBe(true);
    expect(acquired.at(-1)?.source.type).toBe("url");
    await engine.endScrub(1);
    await flush();

    // 整包读取在本次拖动后完成；下一次边界同一变体升级为 Blob 源。
    blobReady = true;
    await engine.beginScrub(2);
    await flush();
    expect(sourceFor).toHaveBeenCalledTimes(2);
    expect(acquired.at(-1)?.variant?.startsWith("proxy:")).toBe(true);
    expect(acquired.at(-1)?.source.type).toBe("blob");
    expect(engine.getMediaStats()["preview.proxy.blob.upgrade"]).toBe(1);
    expect(reportSourceFailure).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("代理变体解码失败后按当前播放头立即重绘原源", async () => {
    const proxy = {
      url: "http://localhost:3000/api/files/_renditions/proxy/1/aa/proxy_f7.mp4",
      duration: 5,
      width: 480,
      height: 270,
      fps: null,
    };
    const reportSourceFailure = vi.fn();
    const proxySources = {
      previewStatusOf: vi.fn(() => ({ status: "ready" as const, proxy })),
      retainPreviewRequest: vi.fn(() => () => undefined),
      reportSourceFailure,
    } as unknown as NonNullable<PlaybackEngineOptions["proxySources"]>;
    const sourceFor = vi.fn(async () => ({
      type: "blob" as const,
      id: "proxied-video",
      kind: "video" as const,
      src: "noxrea-file:one",
      version: "proxy:v",
      blob: new Blob(["proxied"]),
    }));
    const proxyCache = {
      sourceFor,
      canUse: vi.fn(() => true),
      hasBlob: vi.fn(() => false),
      pin: vi.fn(),
      unpin: vi.fn(),
      prepare: vi.fn(),
      cancelLoads: vi.fn(),
      drop: vi.fn(),
      refresh: vi.fn(),
      retainSources: vi.fn(),
      dispose: vi.fn(),
    } as unknown as NonNullable<PlaybackEngineOptions["proxyCache"]>;
    const acquired: Array<{ variant?: string; source: { type: string } }> = [];
    const pool = {
      register: (
        source: { id: string; type: string },
        options?: { variant?: string },
      ) => ({
        id: source.id,
        kind: "video" as const,
        source,
        ...(options?.variant ? { variant: options.variant } : {}),
      }),
      acquire: vi.fn(async (handle: { variant?: string; source: { type: string } }) => {
        acquired.push(handle);
        if (handle.variant) throw new Error("proxy decode failed");
        return null;
      }),
      prefetchWindow: vi.fn(async () => prefetchResult()),
      cancelSession: vi.fn(),
      dispose: vi.fn(),
    } as unknown as MediaSessionPool;
    const engine = engineWithSink(sink(), { pool, proxySources, proxyCache });

    engine.setDocument(videoDocument());
    await flush();
    await engine.beginScrub(1);

    // 代理层失败后引擎排队一次微任务重绘：代理 acquire 之后必须再出现原源 acquire。
    const fellBack = await waitFor(() => {
      const proxyIndex = acquired.findIndex((handle) => handle.variant !== undefined);
      return reportSourceFailure.mock.calls.length > 0
        && proxyIndex >= 0
        && acquired.slice(proxyIndex + 1).some((handle) => handle.variant === undefined);
    });

    expect(fellBack).toBe(true);
    expect(sourceFor).toHaveBeenCalledTimes(1);
    expect(reportSourceFailure).toHaveBeenCalledWith(proxy.url);
    expect(proxyCache.drop).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it.each(["ready", "pending"] as const)(
    "代理 %s 时跳过原源 anchor 采样，避免整窗读取被代理会话废弃",
    async (status) => {
      const proxy = {
        url: "http://localhost:3000/api/files/_renditions/proxy/1/aa/proxy_f7.mp4",
        duration: 5,
        width: 480,
        height: 270,
        fps: null,
      };
      const snapshot: {
        status: "unknown" | "ready" | "pending";
        proxy: typeof proxy | null;
      } = { status: "unknown", proxy: null };
      const previewStatusOf = vi.fn(() => snapshot);
      const proxySources = {
        previewStatusOf,
        retainPreviewRequest: vi.fn(() => () => undefined),
        reportSourceFailure: vi.fn(),
      } as unknown as NonNullable<PlaybackEngineOptions["proxySources"]>;
      const sampleAnchors = vi.fn<
        (...args: [MediaSourceHandle, unknown]) => Promise<never[]>
      >(async () => []);
      const anchorPool = {
        sampleAnchors,
        dispose: vi.fn(),
      } as unknown as MediaSessionPool;
      const { pool } = controllablePool();
      const engine = engineWithSink(sink(), {
        pool,
        anchorPool,
        proxySources,
        proxyCache: fakeProxyCache(),
      });

      // 首帧 exact 悬挂未返回；20ms 后的 anchor fallback 登记原源需求。
      engine.setDocument(videoDocument());
      await flush();
      // 采样执行前代理变为 ready/pending：需求在执行时跳过，不读取原源字节。
      snapshot.status = status;
      snapshot.proxy = status === "ready" ? proxy : null;
      const skipped = await waitFor(
        () => (engine.getMediaStats()["anchor.skipProxy"] ?? 0) === 1,
      );

      expect(skipped).toBe(true);
      expect(sampleAnchors).not.toHaveBeenCalled();
      expect(engine.getMediaStats()["anchor.start"]).toBeUndefined();
      expect(previewStatusOf).toHaveBeenCalledWith("noxrea-file:one");
      engine.dispose();
    },
  );

  it("代理失败时仍按原源采样 anchor", async () => {
    const previewStatusOf = vi.fn(() => ({ status: "failed" as const, proxy: null }));
    const proxySources = {
      previewStatusOf,
      retainPreviewRequest: vi.fn(() => () => undefined),
      reportSourceFailure: vi.fn(),
    } as unknown as NonNullable<PlaybackEngineOptions["proxySources"]>;
    const sampleAnchors = vi.fn<
      (...args: [MediaSourceHandle, unknown]) => Promise<never[]>
    >(async () => []);
    const anchorPool = {
      sampleAnchors,
      dispose: vi.fn(),
    } as unknown as MediaSessionPool;
    const { pool } = controllablePool();
    const engine = engineWithSink(sink(), {
      pool,
      anchorPool,
      proxySources,
      proxyCache: fakeProxyCache(),
    });

    engine.setDocument(videoDocument());
    const sampled = await waitFor(() => sampleAnchors.mock.calls.length > 0);

    expect(sampled).toBe(true);
    expect(sampleAnchors).toHaveBeenCalledTimes(1);
    const handle = sampleAnchors.mock.calls[0]![0];
    expect(handle.variant).toBeUndefined();
    expect(engine.getMediaStats()["anchor.skipProxy"]).toBeUndefined();
    expect(engine.getMediaStats()["anchor.start"]).toBe(1);
    engine.dispose();
  });
});
