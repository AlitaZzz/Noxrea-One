import { describe, expect, it, vi } from "vitest";

import { TimelineMasterClock } from "@/features/canvas/timeline/clock";
import { MediaSessionPool } from "@/features/canvas/timeline/media-session";
import type { PlaybackEngineDocument, PlaybackEngineSink } from "@/features/canvas/timeline/playback-engine";
import { PlaybackEngine } from "@/features/canvas/timeline/playback-engine";
import { SourceStore } from "@/features/canvas/timeline/source";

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

function controllablePool(): { pool: MediaSessionPool; requests: FrameRequestLog[] } {
  const requests: FrameRequestLog[] = [];
  const pool = {
    register: (source: { id: string }) => ({ id: source.id, kind: "video" as const, source }),
    acquire: vi.fn((_handle: unknown, options: { sourceTime: number; quality: string }) => (
      new Promise((resolve) => {
        requests.push({ sourceTime: options.sourceTime, quality: options.quality, resolve });
      })
    )),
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

function sink(): PlaybackEngineSink & { playheads: number[]; sessions: string[] } {
  return {
    playheads: [],
    sessions: [],
    present: vi.fn(),
    setPlayhead(time) { this.playheads.push(time); },
    onSessionChange(session) { this.sessions.push(session); },
  };
}

function document(): PlaybackEngineDocument {
  return {
    duration: 10,
    fps: 30,
    visualAt: () => [],
    audioClips: () => [],
  };
}

describe("PlaybackEngine", () => {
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

  it("prepares audio with the projected source kind", async () => {
    const sourceStore = new SourceStore({
      fetcher: vi.fn(() => Promise.resolve(new Response("bytes"))) as unknown as typeof fetch,
    });
    const acquire = vi.spyOn(sourceStore, "acquire").mockImplementation(async (key) => ({
      id: `resolved:${key.kind}`,
      kind: key.kind,
      src: key.src,
      version: "v",
      blob: new Blob(["bytes"]),
    }));
    const engine = new PlaybackEngine({
      sourceStore,
      pool: fakePool(),
      getAudioContext: () => null,
      sink: sink(),
      schedule: () => 1,
      cancelSchedule: () => undefined,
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
          gain: 1,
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
          gain: 1,
          muted: false,
        },
      ],
    });

    await vi.waitFor(() => expect(acquire).toHaveBeenCalledTimes(2));
    expect(acquire.mock.calls.map(([key]) => ({ kind: key.kind, src: key.src }))).toEqual([
      { kind: "video", src: "video-key" },
      { kind: "audio", src: "audio-key" },
    ]);
    engine.dispose();
  });
});
