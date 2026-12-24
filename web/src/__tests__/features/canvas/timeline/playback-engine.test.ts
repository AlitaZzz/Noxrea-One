import { describe, expect, it, vi } from "vitest";

import type { AudioScheduler, ScheduledAudioClip } from "@/features/canvas/timeline/audio";
import { type MasterClock,TimelineMasterClock } from "@/features/canvas/timeline/clock";
import { MediaSessionPool } from "@/features/canvas/timeline/media-session";
import type {
  EditSourceState,
  PlaybackEngineDocument,
  PlaybackEngineOptions,
  PlaybackEngineSink,
} from "@/features/canvas/timeline/playback-engine";
import { PlaybackEngine } from "@/features/canvas/timeline/playback-engine";
import { SourceStore } from "@/features/canvas/timeline/source";
import type {
  ProxyEditSource,
  ProxyMediaDescriptor,
} from "@/features/canvas/timeline/source/proxy-media-cache";

vi.mock("@/lib/file-access", () => ({
  credentialsForDelivery: vi.fn(() => undefined),
  isAbortError: vi.fn((error: unknown) => error instanceof DOMException && error.name === "AbortError"),
  resolveMediaUrlWithRetry: vi.fn(async (src: string) => ({ url: `resolved:${src}` })),
}));

function fakePool(): MediaSessionPool {
  return {
    register: (source: { id: string }) => ({ id: source.id, kind: "video" as const, source }),
    acquire: vi.fn(async () => null),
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

function controllablePool(): {
  pool: MediaSessionPool;
  requests: FrameRequestLog[];
} {
  const requests: FrameRequestLog[] = [];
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
    releaseSource: vi.fn(),
    cancelSession: vi.fn(),
    dispose: vi.fn(),
  } as unknown as MediaSessionPool;
  return { pool, requests };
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

function sink(): PlaybackEngineSink & {
  playheads: number[];
  sessions: string[];
  blocked: string[];
  editStates: Array<EditSourceState | null>;
} {
  return {
    playheads: [],
    sessions: [],
    blocked: [],
    editStates: [],
    present: vi.fn(),
    setPlayhead(time) { this.playheads.push(time); },
    onSessionChange(session) { this.sessions.push(session); },
    onPlaybackBlocked(reason) { this.blocked.push(reason); },
    onEditSourceState(state) { this.editStates.push(state); },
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
      src: "leosa-file:one",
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
    sourceRefsNear: () => [{
      sourceId: "source-1",
      kind: "video",
      src: "leosa-file:one",
    }],
    sourceDurationOf: () => 10,
  };
}

/** 视频源同时产生视频帧与音频事件：用于断言播放期视觉/音频同一变体。 */
function videoWithAudioDocument(): PlaybackEngineDocument {
  const base = videoDocument();
  return {
    ...base,
    audioClips: () => [{
      id: JSON.stringify(["t-video", "clip-1"]),
      sourceId: "source-1",
      kind: "video",
      src: "leosa-file:one",
      timelineStart: 0,
      timelineEnd: 5,
      sourceStart: 0,
      rate: 1,
      preservePitch: false,
      gain: 1,
      trackGain: 1,
      muted: false,
    }],
  };
}

function imageDocument(): PlaybackEngineDocument {
  return {
    duration: 10,
    fps: 30,
    visualAt: () => [{
      sourceId: "source-image",
      kind: "image",
      src: "leosa-file:image",
      sourceTime: 0,
      gain: 1,
      clipId: "clip-image",
      trackId: "track-image",
      trackIndex: 0,
      displayWidth: 1920,
      displayHeight: 1080,
      transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotate: 0 },
      opacity: 1,
      blendMode: "normal",
    }],
    audioClips: () => [],
    sourceRefsNear: () => [{
      sourceId: "source-image",
      kind: "image",
      src: "leosa-file:image",
    }],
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
      src: "leosa-file:one",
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
        src: "leosa-file:one",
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

  it("暂停定位稳定后不发起后台预填，连续步进只为当前目标解码", async () => {
    const { pool, requests } = controllablePool();
    const engine = new PlaybackEngine({
      sourceStore: new SourceStore({
        fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
      }),
      pool,
      getAudioContext: () => null,
      sink: sink(),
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

    // 超过旧 settle 预滚延迟：定位稳定后不得再发起后台解码。
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(requests).toHaveLength(2);

    for (const [index, time] of [1.1, 1.2, 1.3].entries()) {
      const step = engine.step(time);
      await flush();
      expect(requests).toHaveLength(3 + index);
      const request = requests.at(-1)!;
      expect(request.sourceTime).toBeCloseTo(time, 5);
      request.resolve(frameAt(time, "exact"));
      await step;
    }

    // 连续步进同样不产生方向预填或其他后台请求。
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(requests).toHaveLength(5);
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

  // ----- 单一代理编辑源（timeline-proxy-only-editing）：定位/拖动/播放都只读代理 -----

  type ProxySourcesStub = NonNullable<PlaybackEngineOptions["proxySources"]>;

  function proxySourcesStub(
    initial: ProxyEditSource,
    options: {
      onReportFailure?: () => ProxyEditSource;
    } = {},
  ): {
    provider: ProxySourcesStub;
    set: (next: ProxyEditSource) => void;
    reportSourceFailure: ReturnType<typeof vi.fn>;
    retainPreviewRequest: ReturnType<typeof vi.fn>;
    retainPlaybackRequest: ReturnType<typeof vi.fn>;
  } {
    let edit = initial;
    const listeners = new Set<() => void>();
    const emit = (): void => {
      for (const listener of [...listeners]) listener();
    };
    const retainPreviewRequest = vi.fn(() => () => undefined);
    const retainPlaybackRequest = vi.fn(() => () => undefined);
    const reportSourceFailure = vi.fn(() => {
      if (!options.onReportFailure) return;
      edit = options.onReportFailure();
      emit();
    });
    const provider = {
      editSourceOf: vi.fn(() => edit),
      retainPreviewRequest,
      retainPlaybackRequest,
      subscribeChanges: vi.fn((listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }),
      reportSourceFailure,
    } as unknown as ProxySourcesStub;
    return {
      provider,
      set(next) {
        edit = next;
        emit();
      },
      reportSourceFailure,
      retainPreviewRequest,
      retainPlaybackRequest,
    };
  }

  function proxyCacheStub(
    sourceFor: (ref: { id: string; src: string }, proxy: ProxyMediaDescriptor) => Promise<unknown>,
    overrides: Record<string, unknown> = {},
  ): NonNullable<PlaybackEngineOptions["proxyCache"]> {
    return {
      sourceFor: vi.fn(sourceFor),
      refresh: vi.fn(async () => null),
      hasBlob: vi.fn(() => false),
      pin: vi.fn(),
      unpin: vi.fn(),
      prepare: vi.fn(),
      cancelLoads: vi.fn(),
      drop: vi.fn(),
      retainSources: vi.fn(),
      dispose: vi.fn(),
      ...overrides,
    } as unknown as NonNullable<PlaybackEngineOptions["proxyCache"]>;
  }

  interface RecordedHandle {
    variant?: string;
    source: { id: string; type: string };
  }

  function recordingPool(throwForVariant = false): {
    pool: MediaSessionPool;
    registered: RecordedHandle[];
    acquired: RecordedHandle[];
  } {
    const registered: RecordedHandle[] = [];
    const acquired: RecordedHandle[] = [];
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
      acquire: vi.fn(async (handle: RecordedHandle) => {
        acquired.push(handle);
        if (throwForVariant && handle.variant) throw new Error("proxy decode failed");
        return null;
      }),
      releaseSource: vi.fn(),
      cancelSession: vi.fn(),
      dispose: vi.fn(),
    } as unknown as MediaSessionPool;
    return { pool, registered, acquired };
  }

  function proxyBlobSource() {
    return {
      type: "blob" as const,
      id: "proxied-video",
      kind: "video" as const,
      src: "leosa-file:one",
      version: "proxy:v",
      blob: new Blob(["proxied"]),
    };
  }

  function proxyUrlSource(url: string) {
    return {
      type: "url" as const,
      id: "proxied-video",
      kind: "video" as const,
      src: "leosa-file:one",
      version: "proxy:v@url-1",
      url,
      delivery: "signed" as const,
      credentials: "include" as RequestCredentials,
      profile: "playback" as const,
    };
  }

  const PROXY: ProxyMediaDescriptor = {
    url: "http://localhost:3000/api/files/_renditions/proxy/01900000-0000-7000-8000-000000000001/aa/proxy_f7.mp4",
    duration: 10,
    width: 960,
    height: 540,
    fps: null,
  };

  it("定位、拖动与播放都只读同一代理编辑源，不打开原源", async () => {
    const sources = proxySourcesStub({ kind: "proxy", proxy: PROXY });
    const sourceFor = vi.fn(async () => proxyBlobSource());
    const proxyCache = proxyCacheStub(sourceFor);
    const { pool, registered, acquired } = recordingPool();
    const audio = fakeAudioScheduler();
    const output = sink();
    const engine = engineWithSink(output, {
      pool,
      proxySources: sources.provider,
      proxyCache,
      audioScheduler: audio.scheduler,
    });

    engine.setDocument(videoWithAudioDocument());
    await flush();
    expect(sources.retainPreviewRequest).toHaveBeenCalledWith("leosa-file:one");
    expect(registered.length).toBeGreaterThan(0);
    expect(registered.every((handle) => handle.source.id === "proxied-video")).toBe(true);

    await engine.beginScrub(1);
    await flush();
    await engine.updateScrub(2);
    await flush();
    await engine.endScrub(2);
    await flush();
    await engine.play();
    await flush();

    expect(sources.retainPlaybackRequest).toHaveBeenCalledWith("leosa-file:one");
    expect(acquired.length).toBeGreaterThan(0);
    expect(acquired.every((handle) => handle.variant?.startsWith("proxy:"))).toBe(true);
    const clips = audio.prepare.mock.calls.at(-1)?.[0] as ScheduledAudioClip[];
    expect(clips[0]?.variant?.startsWith("proxy:")).toBe(true);
    const stats = engine.getMediaStats();
    expect(stats["preview.source.original"]).toBeUndefined();
    expect(stats["preview.source.proxy"]).toBeGreaterThan(0);
    engine.dispose();
  });

  it("代理未就绪时起播门控暂停并提示，不读原源", async () => {
    const sources = proxySourcesStub({ kind: "unavailable", status: "pending" });
    const sourceFor = vi.fn(async () => proxyBlobSource());
    const proxyCache = proxyCacheStub(sourceFor);
    const { pool, registered } = recordingPool();
    const output = sink();
    const engine = engineWithSink(output, { pool, proxySources: sources.provider, proxyCache });

    engine.setDocument(videoDocument());
    await flush();
    expect(registered).toHaveLength(0);
    expect(output.editStates.at(-1)).toEqual({ kind: "processing", sourceId: "source-1" });

    await engine.play();
    await flush();

    expect(engine.isPlaying()).toBe(false);
    expect(output.blocked).toEqual(["source-not-ready"]);
    expect(engine.getMediaStats()["playback.blocked.notReady"]).toBe(1);
    expect(sourceFor).not.toHaveBeenCalled();
    expect(registered).toHaveLength(0);
    expect(engine.getMediaStats()["preview.source.original"]).toBeUndefined();
    engine.dispose();
  });

  it("播放中源变为不可用时立即暂停并提示，不回退原源", async () => {
    const sources = proxySourcesStub({ kind: "proxy", proxy: PROXY });
    const proxyCache = proxyCacheStub(async () => proxyBlobSource());
    const { pool, acquired } = recordingPool();
    const output = sink();
    const engine = engineWithSink(output, { pool, proxySources: sources.provider, proxyCache });

    engine.setDocument(videoDocument());
    await flush();
    await engine.play();
    await flush();
    expect(engine.isPlaying()).toBe(true);

    sources.set({ kind: "unavailable", status: "failed" });
    await flush();

    expect(engine.isPlaying()).toBe(false);
    expect(output.blocked).toContain("source-not-ready");
    expect(acquired.every((handle) => handle.variant?.startsWith("proxy:"))).toBe(true);
    expect(engine.getMediaStats()["preview.source.original"]).toBeUndefined();
    engine.dispose();
  });

  it("代理时长不覆盖源时显示占位，不切回原源", async () => {
    const shortProxy: ProxyMediaDescriptor = { ...PROXY, duration: 5 };
    const sources = proxySourcesStub({ kind: "proxy", proxy: shortProxy });
    const sourceFor = vi.fn(async () => proxyBlobSource());
    const proxyCache = proxyCacheStub(sourceFor);
    const { pool, registered } = recordingPool();
    const output = sink();
    const engine = engineWithSink(output, { pool, proxySources: sources.provider, proxyCache });

    engine.setDocument(videoDocument());
    await flush();

    expect(registered).toHaveLength(0);
    expect(sourceFor).not.toHaveBeenCalled();
    expect(output.editStates.at(-1)).toEqual({ kind: "failed", sourceId: "source-1" });
    await engine.play();
    expect(engine.isPlaying()).toBe(false);
    expect(engine.getMediaStats()["preview.source.original"]).toBeUndefined();
    engine.dispose();
  });

  it("手动降级原源后可播放，切回代理后统一使用代理", async () => {
    const sources = proxySourcesStub({ kind: "unavailable", status: "failed" });
    const sourceFor = vi.fn(async () => proxyBlobSource());
    const proxyCache = proxyCacheStub(sourceFor);
    const { pool, acquired } = recordingPool();
    const output = sink();
    const engine = engineWithSink(output, { pool, proxySources: sources.provider, proxyCache });

    engine.setDocument(videoDocument());
    await flush();
    expect(acquired).toHaveLength(0);

    // 用户显式降级：该源所有消费方改读原源。
    sources.set({ kind: "original" });
    await flush();
    expect(acquired.length).toBeGreaterThan(0);
    expect(acquired.every((handle) => handle.variant === undefined)).toBe(true);
    expect(sourceFor).not.toHaveBeenCalled();
    await engine.play();
    await flush();
    expect(engine.isPlaying()).toBe(true);

    // 用户切回代理：占位/原源句柄释放，改读代理。
    sources.set({ kind: "proxy", proxy: PROXY });
    const switched = await waitFor(() =>
      acquired.some((handle) => handle.variant?.startsWith("proxy:")),
    );
    expect(switched).toBe(true);
    expect(sourceFor).toHaveBeenCalledTimes(1);
    expect(output.editStates.at(-1)).toEqual({ kind: "ready" });
    engine.dispose();
  });

  it("手动降级后预览窗口预热不再读取代理", async () => {
    const sources = proxySourcesStub({ kind: "proxy", proxy: PROXY });
    const sourceFor = vi.fn(async () => proxyBlobSource());
    const proxyCache = proxyCacheStub(sourceFor);
    const { pool, requests } = controllablePool();
    const engine = engineWithSink(sink(), { pool, proxySources: sources.provider, proxyCache });

    engine.setDocument(videoDocument());
    await flush();
    expect(requests).toHaveLength(1);
    requests[0]!.resolve(frameAt(0, "exact"));
    await flush();
    // 暂停预览首帧上屏后正常预热窗口内代理。
    expect(proxyCache.prepare).toHaveBeenCalled();

    // 手动降级后编辑源切换为原源：窗口预热必须按编辑源判断，
    // 不得重新读取代理 Blob。
    vi.mocked(proxyCache.prepare).mockClear();
    sources.set({ kind: "original" });
    await flush();
    expect(proxyCache.prepare).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("代理就绪后占位自动替换，不重新打开文档", async () => {
    const sources = proxySourcesStub({ kind: "unavailable", status: "pending" });
    const sourceFor = vi.fn(async () => proxyBlobSource());
    const proxyCache = proxyCacheStub(sourceFor);
    const { pool, registered } = recordingPool();
    const output = sink();
    const engine = engineWithSink(output, { pool, proxySources: sources.provider, proxyCache });

    engine.setDocument(videoDocument());
    await flush();
    expect(registered).toHaveLength(0);

    sources.set({ kind: "proxy", proxy: PROXY });
    const replaced = await waitFor(() => registered.length > 0);
    expect(replaced).toBe(true);
    expect(sourceFor).toHaveBeenCalledTimes(1);
    expect(registered.every((handle) => handle.variant?.startsWith("proxy:"))).toBe(true);
    expect(output.editStates.at(-1)).toEqual({ kind: "ready" });
    engine.dispose();
  });

  it("短代理整包在首次定位后完成时，同一变体升级为 Blob 源", async () => {
    const sources = proxySourcesStub({ kind: "proxy", proxy: PROXY });
    let blobReady = false;
    const sourceFor = vi.fn(async () => (
      blobReady ? proxyBlobSource() : proxyUrlSource("https://signed.test/proxy.mp4")
    ));
    const proxyCache = proxyCacheStub(sourceFor, {
      hasBlob: vi.fn(() => blobReady),
    });
    const { pool, acquired } = recordingPool();
    const engine = engineWithSink(sink(), {
      pool,
      proxySources: sources.provider,
      proxyCache,
    });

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
    expect(sources.reportSourceFailure).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("代理变体解码失败后显示占位并标记失败，不重绘原源", async () => {
    const sources = proxySourcesStub(
      { kind: "proxy", proxy: PROXY },
      { onReportFailure: () => ({ kind: "unavailable", status: "failed" }) },
    );
    const proxyCache = proxyCacheStub(async () => proxyBlobSource());
    const { pool, acquired } = recordingPool(true);
    const engine = engineWithSink(sink(), {
      pool,
      proxySources: sources.provider,
      proxyCache,
    });

    engine.setDocument(videoDocument());
    await flush();
    await engine.beginScrub(1);

    const failed = await waitFor(() =>
      sources.reportSourceFailure.mock.calls.length > 0,
    );
    expect(failed).toBe(true);
    await flush();

    expect(sources.reportSourceFailure).toHaveBeenCalledWith(PROXY.url);
    expect(proxyCache.drop).toHaveBeenCalledWith(PROXY);
    expect(acquired.every((handle) => handle.variant?.startsWith("proxy:"))).toBe(true);
    expect(engine.getMediaStats()["preview.source.original"]).toBeUndefined();
    expect(engine.getMediaStats()["media.proxy.failed"]).toBe(1);
    engine.dispose();
  });

  it("图片片段不经过视频代理，代理未就绪时仍读取原源并注册图层", async () => {
    const sources = proxySourcesStub({ kind: "unavailable", status: "pending" });
    const proxyCache = proxyCacheStub(async () => proxyBlobSource());
    const { pool, registered } = recordingPool();
    const engine = engineWithSink(sink(), {
      pool,
      proxySources: sources.provider,
      proxyCache,
    });

    engine.setDocument(imageDocument());
    await flush();

    expect(registered.length).toBeGreaterThan(0);
    expect(registered[0]?.source).toMatchObject({ kind: "image", src: "leosa-file:image" });
    expect(sources.provider.editSourceOf).not.toHaveBeenCalled();
    expect(proxyCache.sourceFor).not.toHaveBeenCalled();
    expect(engine.getMediaStats()["preview.source.original"]).toBe(1);
    engine.dispose();
  });

  it("纯音频片段不经过视频代理，代理未就绪时仍进入音频排程", async () => {
    const sources = proxySourcesStub({ kind: "unavailable", status: "pending" });
    const proxyCache = proxyCacheStub(async () => proxyBlobSource());
    const { pool } = recordingPool();
    const { scheduler: audio, prepare: prepareAudio } = fakeAudioScheduler();
    const engine = engineWithSink(sink(), {
      pool,
      proxySources: sources.provider,
      proxyCache,
      audioScheduler: audio,
    });

    engine.setDocument(audioDocument());
    await vi.waitFor(() => expect(prepareAudio).toHaveBeenCalled());

    const clips = prepareAudio.mock.lastCall?.[0] as ScheduledAudioClip[];
    expect(clips).toHaveLength(1);
    expect(clips[0]?.source).toEqual({ kind: "audio", src: "audio-key" });
    expect(clips[0]?.variant).toBeUndefined();
    expect(sources.provider.editSourceOf).not.toHaveBeenCalled();
    expect(proxyCache.sourceFor).not.toHaveBeenCalled();
    engine.dispose();
  });
});
