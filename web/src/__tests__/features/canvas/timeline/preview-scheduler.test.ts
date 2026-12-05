import { afterEach, describe, expect, it, vi } from "vitest";

import { MediaStats } from "@/features/canvas/timeline/frame-service/media-stats";
import type {
  FrameCacheIntent,
  MediaFrameHandle,
  MediaSessionPool,
  MediaSourceHandle,
} from "@/features/canvas/timeline/media-session";
import {
  type PreviewAnchorResolver,
  PreviewScheduler,
  type PreviewTarget,
} from "@/features/canvas/timeline/preview/preview-scheduler";

interface PendingAcquire {
  sourceId: string;
  sourceTime: number;
  cache?: FrameCacheIntent;
  resolve: (handle: MediaFrameHandle | null) => void;
}

function source(id: string): MediaSourceHandle {
  return {
    id,
    kind: "video",
    source: {
      id,
      kind: "video",
      src: `noxrea-file:${id}`,
      blob: new Blob(["bytes"]),
    } as MediaSourceHandle["source"],
  };
}

function pool(): { pool: MediaSessionPool; acquires: PendingAcquire[] } {
  const acquires: PendingAcquire[] = [];
  const fake = {
    acquire: vi.fn((
      handle: MediaSourceHandle,
      options: { sourceTime: number; cache?: FrameCacheIntent },
    ) => (
      new Promise<MediaFrameHandle | null>((resolve) => {
        acquires.push({
          sourceId: handle.id,
          sourceTime: options.sourceTime,
          cache: options.cache,
          resolve,
        });
      })
    )),
    register: vi.fn(),
    cancelSession: vi.fn(),
    dispose: vi.fn(),
  } as unknown as MediaSessionPool;
  return { pool: fake, acquires };
}

function frame(sourceTime: number): MediaFrameHandle {
  const bitmap = { width: 2, height: 2 } as ImageBitmap;
  return {
    mediaId: "source-a",
    sourceTime,
    quality: "scrub",
    bitmap,
    width: 2,
    height: 2,
    close: vi.fn(),
  };
}

function target(frameIndex: number, layers = [source("source-a")]): PreviewTarget {
  return {
    time: frameIndex / 30,
    frame: frameIndex,
    layers: layers.map((layer) => ({ source: layer, sourceTime: frameIndex / 30 })),
    quality: "scrub",
  };
}

function schedulerHarness(now?: () => number): {
  scheduler: PreviewScheduler;
  pool: MediaSessionPool;
  acquires: PendingAcquire[];
  present: ReturnType<typeof vi.fn>;
  stats: MediaStats;
  raf: Array<() => void>;
  pump: () => void;
} {
  const { pool: fakePool, acquires } = pool();
  const present = vi.fn();
  const stats = new MediaStats();
  const raf: Array<() => void> = [];
  const scheduler = new PreviewScheduler({
    pool: fakePool,
    present,
    now,
    stats,
    schedule: (callback) => {
      raf.push(callback);
      return raf.length;
    },
    cancelSchedule: () => undefined,
  });
  return {
    scheduler,
    pool: fakePool,
    acquires,
    present,
    stats,
    raf,
    pump: () => {
      const callbacks = raf.splice(0);
      for (const callback of callbacks) callback();
    },
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("PreviewScheduler", () => {
  it("decodes one frame per project frame while scrubbing", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(0));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.scheduler.updateScrub(target(0));
    h.pump();
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.acquires[0]!.resolve(frame(0));
    await flush();
    h.pump();
    expect(h.acquires).toHaveLength(1);
    expect(h.present).toHaveBeenCalledTimes(1);
  });

  it("keeps the newest target when a scrub decode is already in flight", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(0));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.scheduler.updateScrub(target(1));
    h.pump();
    h.scheduler.updateScrub(target(2));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.acquires[0]!.resolve(frame(0));
    await flush();
    // 拖动中的迟到帧允许上屏。
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(2 / 30, 5);

    h.acquires[1]!.resolve(frame(2 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(2);
  });

  it("presents every visual layer and resolves endScrub after the exact frame", async () => {
    const h = schedulerHarness();
    const layers = [source("source-a"), source("source-b")];
    h.scheduler.beginScrub(target(0, layers));
    h.pump();
    expect(h.acquires).toHaveLength(2);

    h.scheduler.updateScrub(target(5, layers));
    const done = h.scheduler.endScrub(target(5, layers));

    h.acquires[0]!.resolve(frame(0));
    h.acquires[1]!.resolve(frame(0));
    await flush();
    // 拖动中的迟到帧允许上屏，随后继续执行精确 settle。
    expect(h.acquires).toHaveLength(4);
    expect(h.acquires[2]!.sourceId).toBe("source-a");
    expect(h.acquires[3]!.sourceId).toBe("source-b");

    h.acquires[2]!.resolve(frame(5 / 30));
    h.acquires[3]!.resolve(frame(5 / 30));
    await flush();
    expect(await done).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(2);
    const [frames, presented] = h.present.mock.calls[1]!;
    expect(frames).toHaveLength(2);
    expect(presented.layers).toHaveLength(2);
    expect(presented.frame).toBe(5);
  });

  it("presents an empty layer set to clear a gap", async () => {
    const h = schedulerHarness();
    const done = h.scheduler.seek(target(3, []));
    await flush();
    expect(await done).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![0]).toEqual([]);
  });
});

describe("PreviewScheduler step sequence", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("连续步进不中止在途 exact，窗口内的完成帧允许先上屏", async () => {
    let clock = 0;
    const h = schedulerHarness(() => clock);
    const first = h.scheduler.stepSeek(target(10));
    await flush();
    expect(h.acquires).toHaveLength(1);
    expect(h.acquires[0]!.cache).toBe("exact");

    clock = 30;
    const second = h.scheduler.stepSeek(target(9));
    await flush();
    // 同一序列只保留一个在途 + 一个最新待办，不中止在途解码。
    expect(h.acquires).toHaveLength(1);

    h.acquires[0]!.resolve(frame(10 / 30));
    await flush();
    // 完成帧 10 与最新目标 9 相差一帧，允许上屏后再处理目标 9。
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].frame).toBe(10);
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(9 / 30, 5);

    h.acquires[1]!.resolve(frame(9 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].frame).toBe(9);
    expect(await first).toBe(true);
    expect(await second).toBe(true);
  });

  it("迟到的步进帧仍上屏，按住方向键时画面持续移动", async () => {
    let clock = 0;
    const h = schedulerHarness(() => clock);
    void h.scheduler.stepSeek(target(20));
    await flush();
    expect(h.acquires).toHaveLength(1);

    clock = 30;
    void h.scheduler.stepSeek(target(19));
    clock = 60;
    void h.scheduler.stepSeek(target(17));
    await flush();
    expect(h.acquires).toHaveLength(1);

    h.acquires[0]!.resolve(frame(20 / 30));
    await flush();
    // 在途帧 20 与最新目标 17 相差 3 帧：仍在当前序列内上屏，保证按住方向键时
    // 画面持续移动；随后只解码最新目标。
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].frame).toBe(20);
    expect(h.stats.snapshot()["preview.stepDeferred"]).toBeUndefined();
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(17 / 30, 5);

    h.acquires[1]!.resolve(frame(17 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].frame).toBe(17);
  });

  it("超过时间窗口开启新序列并作废旧目标", async () => {
    let clock = 0;
    const h = schedulerHarness(() => clock);
    void h.scheduler.stepSeek(target(10));
    await flush();
    expect(h.acquires).toHaveLength(1);

    clock = 250;
    void h.scheduler.stepSeek(target(9));
    await flush();
    // 新序列先作废旧目标；旧解码结束前不会叠加新的在途请求。
    expect(h.acquires).toHaveLength(1);

    h.acquires[0]!.resolve(frame(10 / 30));
    await flush();
    expect(h.present).not.toHaveBeenCalled();
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(9 / 30, 5);
  });

  it("step 请求不启用 anchor 近似", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const { pool: fakePool, acquires } = pool();
    const present = vi.fn();
    const stats = new MediaStats();
    const scheduler = new PreviewScheduler({
      pool: fakePool,
      present,
      resolveAnchor: () => ({ time: 0.5, bitmap: anchorBitmap }),
      anchorDelayMs: 20,
      stats,
      schedule: (callback) => {
        callback();
        return 1;
      },
      cancelSchedule: () => undefined,
    });
    const done = scheduler.stepSeek(target(3));
    await vi.advanceTimersByTimeAsync(20);
    expect(present).not.toHaveBeenCalled();
    expect(stats.snapshot()["preview.anchorPresent"]).toBeUndefined();

    acquires[0]!.resolve(frame(3 / 30));
    await vi.advanceTimersByTimeAsync(0);
    expect(present).toHaveBeenCalledTimes(1);
    expect(present.mock.calls[0]![1].quality).toBe("exact");
    expect(await done).toBe(true);
  });

  it("按请求来源传递缓存意图", async () => {
    const exactHarness = schedulerHarness();
    const exact = exactHarness.scheduler.seek(target(2));
    await flush();
    expect(exactHarness.acquires[0]!.cache).toBe("exact");
    exactHarness.acquires[0]!.resolve(frame(2 / 30));
    await flush();
    expect(await exact).toBe(true);

    const scrubHarness = schedulerHarness();
    scrubHarness.scheduler.beginScrub(target(0));
    scrubHarness.pump();
    expect(scrubHarness.acquires[0]!.cache).toBe("scrub");

    const playbackHarness = schedulerHarness();
    playbackHarness.scheduler.setPlaying(true);
    void playbackHarness.scheduler.playbackFrame(target(3));
    await flush();
    expect(playbackHarness.acquires[0]!.cache).toBe("none");
  });
});

describe("PreviewScheduler anchor fallback", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function anchorHarness(resolveAnchor: PreviewAnchorResolver) {
    const { pool: fakePool, acquires } = pool();
    const present = vi.fn();
    const scheduled: Array<() => void> = [];
    const stats = new MediaStats();
    const scheduler = new PreviewScheduler({
      pool: fakePool,
      present,
      resolveAnchor,
      anchorDelayMs: 20,
      stats,
      schedule: (callback) => {
        scheduled.push(callback);
        return scheduled.length;
      },
      cancelSchedule: () => undefined,
    });
    return {
      scheduler,
      acquires,
      present,
      stats,
      pump: () => {
        for (const callback of scheduled.splice(0)) callback();
      },
    };
  }

  it("20ms 内无精确帧时先展示 anchor，精确帧到达后覆盖", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const h = anchorHarness(() => ({ time: 0.5, bitmap: anchorBitmap }));
    const done = h.scheduler.seek(target(3));
    await vi.advanceTimersByTimeAsync(0);

    expect(h.acquires).toHaveLength(1);
    expect(h.present).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(20);
    expect(h.present).toHaveBeenCalledTimes(1);
    const [anchorFrames, anchorTarget] = h.present.mock.calls[0]!;
    expect(anchorTarget.quality).toBe("anchor");
    expect(anchorFrames[0]!.bitmap).toBe(anchorBitmap);
    expect(anchorFrames[0]!.sourceTime).toBe(0.5);

    h.acquires[0]!.resolve(frame(0.1));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("exact");
    expect(await done).toBe(true);
  });

  it("连续拖动时不用 anchor 补位，等待 scrub 帧", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const h = anchorHarness(() => ({ time: 0, bitmap: anchorBitmap }));
    h.scheduler.beginScrub(target(0));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.scheduler.updateScrub(target(10));
    h.pump();
    await vi.advanceTimersByTimeAsync(20);
    // 拖动不会先拿采样 anchor 近似；画面保持到旧 scrub 帧或最新 scrub 帧到达。
    expect(h.present).not.toHaveBeenCalled();
    expect(h.stats.snapshot()["preview.anchorPresent"]).toBeUndefined();

    h.acquires[0]!.resolve(frame(0));
    await vi.advanceTimersByTimeAsync(0);
    // 旧目标的 scrub 帧仍按 allowStale 上屏；最新目标由新的 scrub job 接替。
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].quality).toBe("scrub");
    expect(h.present.mock.calls[0]![1].frame).toBe(0);
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(10 / 30, 5);
  });

  it("拖动结束后的旧 scrub anchor 不抢先上屏，由 exact settle 负责", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const h = anchorHarness(() => ({ time: 0.5, bitmap: anchorBitmap }));
    h.scheduler.beginScrub(target(0));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.scheduler.updateScrub(target(10));
    const done = h.scheduler.endScrub(target(10));
    await vi.advanceTimersByTimeAsync(20);
    // scrubbing 已结束，旧 scrub job 的 fallback 不得先于 exact settle 上屏。
    expect(h.present).not.toHaveBeenCalled();

    h.acquires[0]!.resolve(frame(0));
    await vi.advanceTimersByTimeAsync(0);
    // 旧 job 的完成帧仍按 allowStale 上屏；随后 exact 任务开始。
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].quality).toBe("scrub");
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(10 / 30, 5);

    await vi.advanceTimersByTimeAsync(20);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("anchor");
    expect(h.present.mock.calls[1]![1].frame).toBe(10);

    h.acquires[1]!.resolve(frame(10 / 30));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.present).toHaveBeenCalledTimes(3);
    expect(h.present.mock.calls[2]![1].quality).toBe("exact");
    expect(await done).toBe(true);
  });

  it("精确定位与当前画面相差一帧时不使用 anchor 近似", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const h = anchorHarness(() => ({ time: 0, bitmap: anchorBitmap }));

    const first = h.scheduler.seek(target(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.acquires).toHaveLength(1);
    h.acquires[0]!.resolve(frame(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(await first).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].quality).toBe("exact");

    const second = h.scheduler.endScrub(target(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.acquires).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(20);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.stats.snapshot()["preview.anchorPresent"]).toBeUndefined();
    expect(h.stats.snapshot()["preview.anchorSkipped"]).toBe(1);

    h.acquires[1]!.resolve(frame(1 / 30));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("exact");
    expect(await second).toBe(true);
  });

  it("目标更远时 anchor 必须逐层严格更近才上屏", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const layers = [source("source-a"), source("source-b")];
    const anchors: Record<string, number> = { "source-a": 0.5, "source-b": 0 };
    const h = anchorHarness((layer) => ({
      time: anchors[layer.source.id]!,
      bitmap: anchorBitmap,
    }));

    const first = h.scheduler.seek(target(0, layers));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.acquires).toHaveLength(2);
    h.acquires[0]!.resolve(frame(0));
    h.acquires[1]!.resolve(frame(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(await first).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(1);

    const second = h.scheduler.endScrub(target(10, layers));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.acquires).toHaveLength(4);

    await vi.advanceTimersByTimeAsync(20);
    // source-a 的 anchor 更近，但 source-b 的 anchor 与当前帧同样近，整组不得上屏。
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.stats.snapshot()["preview.anchorSkipped"]).toBe(1);

    h.acquires[2]!.resolve(frame(10 / 30));
    h.acquires[3]!.resolve(frame(10 / 30));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("exact");
    expect(await second).toBe(true);
  });

  it("任一层缺少 anchor 时不绘制近似帧", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const layers = [source("source-a"), source("source-b")];
    const h = anchorHarness((layer) => (
      layer.source.id === "source-a" ? { time: 0, bitmap: anchorBitmap } : null
    ));
    const done = h.scheduler.seek(target(3, layers));
    await vi.advanceTimersByTimeAsync(20);
    expect(h.present).not.toHaveBeenCalled();

    h.acquires[0]!.resolve(frame(0.1));
    h.acquires[1]!.resolve(frame(0.1));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(await done).toBe(true);
  });

  it("播放帧不使用 anchor 近似", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const h = anchorHarness(() => ({ time: 0, bitmap: anchorBitmap }));
    h.scheduler.setPlaying(true);
    const done = h.scheduler.playbackFrame(target(3));
    await vi.advanceTimersByTimeAsync(20);
    expect(h.present).not.toHaveBeenCalled();

    h.acquires[0]!.resolve(frame(0.1));
    await vi.advanceTimersByTimeAsync(0);
    expect(await done).toBe(true);
  });
});
