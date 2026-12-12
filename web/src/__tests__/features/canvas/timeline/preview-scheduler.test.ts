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
  signal?: AbortSignal;
  previewMaxWidth?: number;
  previewMaxHeight?: number;
  coarseFrom?: number;
  onCoarse?: (frame: MediaFrameHandle) => void;
  resolve: (handle: MediaFrameHandle | null) => void;
  reject: (error: Error) => void;
}

interface PoolOptions {
  /** Worker 在线程内无法真正中止解码时，迟到帧仍可能返回；默认模拟池层立即拒绝。 */
  readonly abortRejects?: boolean;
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

function pool(options: PoolOptions = {}): { pool: MediaSessionPool; acquires: PendingAcquire[] } {
  const abortRejects = options.abortRejects ?? true;
  const acquires: PendingAcquire[] = [];
  const fake = {
    acquire: vi.fn((
      handle: MediaSourceHandle,
      acquireOptions: {
        sourceTime: number;
        cache?: FrameCacheIntent;
        signal?: AbortSignal;
        previewMaxWidth?: number;
        previewMaxHeight?: number;
        coarseFrom?: number;
        onCoarse?: (frame: MediaFrameHandle) => void;
      },
    ) => (
      new Promise<MediaFrameHandle | null>((resolve, reject) => {
        const pending: PendingAcquire = {
          sourceId: handle.id,
          sourceTime: acquireOptions.sourceTime,
          cache: acquireOptions.cache,
          signal: acquireOptions.signal,
          previewMaxWidth: acquireOptions.previewMaxWidth,
          previewMaxHeight: acquireOptions.previewMaxHeight,
          coarseFrom: acquireOptions.coarseFrom,
          onCoarse: acquireOptions.onCoarse,
          resolve,
          reject,
        };
        acquires.push(pending);
        if (!abortRejects) return;
        acquireOptions.signal?.addEventListener("abort", () => {
          reject(new Error("frame request aborted"));
        }, { once: true });
      })
    )),
    register: vi.fn(),
    cancelSession: vi.fn(),
    dispose: vi.fn(),
  } as unknown as MediaSessionPool;
  return { pool: fake, acquires };
}

function frame(
  sourceTime: number,
  overrides: Partial<Pick<MediaFrameHandle, "quality" | "duration" | "path">> = {},
): MediaFrameHandle {
  const bitmap = { width: 2, height: 2, close: vi.fn() } as unknown as ImageBitmap;
  return {
    mediaId: "source-a",
    sourceTime,
    quality: overrides.quality ?? "scrub",
    bitmap,
    width: 2,
    height: 2,
    duration: overrides.duration,
    path: overrides.path,
    close: vi.fn(),
  };
}

function target(frameIndex: number, layers = [source("source-a")]): PreviewTarget {
  return {
    time: frameIndex / 30,
    frame: frameIndex,
    layers: layers.map((layer) => ({
      source: layer,
      sourceTime: frameIndex / 30,
      clipId: `${layer.id}-clip`,
      trackId: "track",
      displayWidth: 1920,
      displayHeight: 1080,
      transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotate: 0 },
      opacity: 1,
      blendMode: "normal",
    })),
    quality: "scrub",
  };
}

function schedulerHarness(
  now?: () => number,
  onDirection?: (direction: -1 | 1, target: PreviewTarget) => void,
  poolOptions?: PoolOptions,
): {
  scheduler: PreviewScheduler;
  pool: MediaSessionPool;
  acquires: PendingAcquire[];
  present: ReturnType<typeof vi.fn>;
  stats: MediaStats;
  raf: Array<() => void>;
  pump: () => void;
} {
  const { pool: fakePool, acquires } = pool(poolOptions);
  const present = vi.fn();
  const stats = new MediaStats();
  const raf: Array<() => void> = [];
  const scheduler = new PreviewScheduler({
    pool: fakePool,
    present,
    now,
    onScrubDirectionChange: onDirection,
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

  it("时间不变但变换动画变化时，拖动去重仍发起新请求", async () => {
    const h = schedulerHarness();
    const withPosition = (positionX: number): PreviewTarget => {
      const base = target(0);
      return {
        ...base,
        layers: base.layers.map((layer) => ({
          ...layer,
          transform: { ...layer.transform, positionX },
        })),
      };
    };
    h.scheduler.beginScrub(withPosition(0));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    // 纯图片目标 frame/sourceTime 不变，仅位置动画前进：旧键会误判为同一帧。
    h.scheduler.updateScrub(withPosition(120));
    h.pump();
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.acquires[0]!.resolve(frame(0));
    await flush();
    h.pump();
    await flush();
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBe(0);
  });

  it("present 抛错按未上屏处理，关闭帧并继续服务后续请求", async () => {
    const { pool: fakePool, acquires } = pool();
    const present = vi.fn(() => {
      throw new Error("webgl context lost");
    });
    const scheduler = new PreviewScheduler({ pool: fakePool, present });

    const done = scheduler.seek(target(0));
    const failed = frame(0);
    acquires[0]!.resolve(failed);
    await flush();
    expect(await done).toBe(false);
    // 未上屏的帧必须由调度器关闭，不能泄漏位图。
    expect(failed.close).toHaveBeenCalledTimes(1);

    const nextDone = scheduler.seek(target(1));
    expect(acquires).toHaveLength(2);
    acquires[1]!.resolve(frame(1 / 30));
    await flush();
    expect(await nextDone).toBe(false);
  });

  it("无初始目标的 beginScrub 直接接受后续 update", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub();
    expect(h.stats.snapshot()["preview.sessionChange"]).toBe(1);

    h.scheduler.updateScrub(target(3));
    expect(h.acquires).toHaveLength(1);
    expect(h.acquires[0]!.sourceTime).toBeCloseTo(3 / 30, 5);

    h.acquires[0]!.resolve(frame(3 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);
  });

  it("空闲时立即解码最新目标，不等 rAF 节拍", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(0));
    h.pump();
    h.acquires[0]!.resolve(frame(0));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);

    // 调度器空闲：updateScrub 同步发起解码，不依赖下一次节拍器回调。
    h.scheduler.updateScrub(target(3));
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(3 / 30, 5);

    h.acquires[1]!.resolve(frame(3 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(2);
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
    // endScrub 已抢占不同目标的在飞 scrub；迟到帧不得上屏，exact 重新解码。
    expect(h.acquires).toHaveLength(4);
    expect(h.acquires[2]!.sourceId).toBe("source-a");
    expect(h.acquires[3]!.sourceId).toBe("source-b");

    h.acquires[2]!.resolve(frame(5 / 30));
    h.acquires[3]!.resolve(frame(5 / 30));
    await flush();
    expect(await done).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(1);
    const [frames, presented] = h.present.mock.calls[0]!;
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

describe("PreviewScheduler preemption", () => {
  it("endScrub 抢占不同目标的在飞 scrub，exact 不等待旧解码", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(0));
    h.pump();
    const stale = h.acquires[0]!;

    h.scheduler.updateScrub(target(10));
    const done = h.scheduler.endScrub(target(10));
    expect(stale.signal?.aborted).toBe(true);
    expect(h.stats.snapshot()["preview.preempt.endScrub"]).toBe(1);

    // 迟到粗帧即使已经进入主线程回调，也必须丢弃并关闭位图。
    const lateCoarse = frame(5 / 30, { quality: "coarse", duration: 1 / 30 });
    stale.onCoarse?.(lateCoarse);
    expect(lateCoarse.close).toHaveBeenCalledTimes(1);
    expect(h.present).not.toHaveBeenCalled();

    await flush();
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.cache).toBe("exact");
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(10 / 30, 5);

    h.acquires[1]!.resolve(frame(10 / 30, {
      quality: "exact",
      duration: 1 / 30,
      path: "seek",
    }));
    await flush();
    expect(await done).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].quality).toBe("exact");
    expect(h.present.mock.calls[0]![1].frame).toBe(10);
  });

  it("被抢占 job 的迟到精确帧关闭且计入 stale.dropped", async () => {
    const h = schedulerHarness(undefined, undefined, { abortRejects: false });
    const layers = [source("source-a"), source("source-b")];
    h.scheduler.beginScrub(target(0, layers));
    h.pump();
    expect(h.acquires).toHaveLength(2);

    h.scheduler.updateScrub(target(10, layers));
    const done = h.scheduler.endScrub(target(10, layers));
    expect(h.acquires[0]!.signal?.aborted).toBe(true);
    expect(h.acquires[1]!.signal?.aborted).toBe(true);

    // 模拟解码竞态：中止后旧请求仍返回了两层精确帧。
    h.acquires[0]!.resolve(frame(0, { quality: "scrub", duration: 1 / 30 }));
    h.acquires[1]!.resolve(frame(0, { quality: "scrub", duration: 1 / 30 }));
    await flush();
    expect(h.present).not.toHaveBeenCalled();
    expect(h.stats.snapshot()["preview.stale.dropped"]).toBe(2);

    expect(h.acquires).toHaveLength(4);
    h.acquires[2]!.resolve(frame(10 / 30, { quality: "exact", duration: 1 / 30, path: "seek" }));
    h.acquires[3]!.resolve(frame(10 / 30, { quality: "exact", duration: 1 / 30, path: "seek" }));
    await flush();
    expect(await done).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].quality).toBe("exact");
  });

  it("endScrub 与在飞 scrub 同目标时复用，不中止也不重复解码当前帧", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(0));
    h.pump();
    h.acquires[0]!.resolve(frame(0, { duration: 1 / 30 }));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);

    h.scheduler.updateScrub(target(10));
    expect(h.acquires).toHaveLength(2);
    const active = h.acquires[1]!;
    const done = h.scheduler.endScrub(target(10));
    expect(active.signal?.aborted).toBe(false);
    expect(h.stats.snapshot()["preview.preempt.sameTargetReuse"]).toBe(1);
    expect(h.stats.snapshot()["preview.preempt.endScrub"]).toBeUndefined();

    active.resolve(frame(10 / 30, { quality: "scrub", duration: 1 / 30, path: "current" }));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("scrub");
    expect(h.acquires).toHaveLength(3);
    expect(h.acquires[2]!.cache).toBe("exact");

    h.acquires[2]!.resolve(frame(10 / 30, {
      quality: "exact",
      duration: 1 / 30,
      path: "current",
    }));
    await flush();
    expect(await done).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(3);
    expect(h.present.mock.calls[2]![1].quality).toBe("exact");
  });

  it("updateScrub 在图层组成变化时抢占在飞 scrub", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(0, [source("source-a")]));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.scheduler.updateScrub(target(3, [source("source-a"), source("source-b")]));
    expect(h.acquires[0]!.signal?.aborted).toBe(true);
    expect(h.stats.snapshot()["preview.preempt.composition"]).toBe(1);

    await flush();
    expect(h.acquires).toHaveLength(3);
    expect(h.acquires[1]!.sourceId).toBe("source-a");
    expect(h.acquires[2]!.sourceId).toBe("source-b");
    expect(h.present).not.toHaveBeenCalled();

    h.acquires[1]!.resolve(frame(3 / 30, { duration: 1 / 30 }));
    h.acquires[2]!.resolve(frame(3 / 30, { duration: 1 / 30 }));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].frame).toBe(3);
    expect(h.present.mock.calls[0]![0]).toHaveLength(2);
  });

  it("updateScrub 仅在超过 60 个项目帧时抢占同组成 scrub", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(0));
    h.pump();

    h.scheduler.updateScrub(target(60));
    expect(h.acquires[0]!.signal?.aborted).toBe(false);
    expect(h.stats.snapshot()["preview.preempt.farTarget"]).toBeUndefined();

    h.scheduler.updateScrub(target(61));
    expect(h.acquires[0]!.signal?.aborted).toBe(true);
    expect(h.stats.snapshot()["preview.preempt.farTarget"]).toBe(1);
    expect(h.present).not.toHaveBeenCalled();

    await flush();
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(61 / 30, 5);
    h.acquires[1]!.resolve(frame(61 / 30, { duration: 1 / 30 }));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].frame).toBe(61);
  });
});

describe("PreviewScheduler coarse frames", () => {
  it("按层原子呈现粗帧，seek 精确帧到达后停止粗帧", async () => {
    const h = schedulerHarness();
    const layers = [source("source-a"), source("source-b")];
    const done = h.scheduler.seek(target(10, layers));
    await flush();
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[0]!.coarseFrom).toBeUndefined();

    const firstA = frame(5 / 30, { quality: "coarse", duration: 1 / 30 });
    h.acquires[0]!.onCoarse?.(firstA);
    expect(h.present).not.toHaveBeenCalled();

    const firstB = frame(5 / 30, { quality: "coarse", duration: 1 / 30 });
    h.acquires[1]!.onCoarse?.(firstB);
    expect(h.present).toHaveBeenCalledTimes(1);
    const [firstFrames, firstTarget] = h.present.mock.calls[0]!;
    expect(firstFrames).toHaveLength(2);
    expect(firstTarget.quality).toBe("coarse");
    expect(firstTarget.frame).toBe(10);
    expect(firstA.close).toHaveBeenCalledTimes(1);
    expect(firstB.close).toHaveBeenCalledTimes(1);
    expect(h.stats.snapshot()["preview.coarse.present"]).toBe(1);

    // 新粗帧只替换对应层，未集齐前不呈现。
    const secondA = frame(6 / 30, { quality: "coarse", duration: 1 / 30 });
    h.acquires[0]!.onCoarse?.(secondA);
    expect(h.present).toHaveBeenCalledTimes(1);
    const secondB = frame(6 / 30, { quality: "coarse", duration: 1 / 30 });
    h.acquires[1]!.onCoarse?.(secondB);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("coarse");

    // 正在 seek 的层拿到最终帧后停止粗帧，迟到粗帧丢弃。
    h.acquires[0]!.resolve(frame(10 / 30, {
      quality: "exact",
      duration: 1 / 30,
      path: "seek",
    }));
    await flush();
    const late = frame(7 / 30, { quality: "coarse", duration: 1 / 30 });
    h.acquires[1]!.onCoarse?.(late);
    expect(late.close).toHaveBeenCalledTimes(1);
    expect(h.stats.snapshot()["preview.coarse.dropped"]).toBeGreaterThanOrEqual(1);
    expect(h.present).toHaveBeenCalledTimes(2);

    h.acquires[1]!.resolve(frame(10 / 30, {
      quality: "exact",
      duration: 1 / 30,
      path: "seek",
    }));
    await flush();
    expect(await done).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(3);
    expect(h.present.mock.calls[2]![1].quality).toBe("exact");
  });

  it("拒绝越过目标、早于当前画面与一帧内的粗帧", async () => {
    const h = schedulerHarness();
    const first = h.scheduler.seek(target(0));
    await flush();
    h.acquires[0]!.resolve(frame(0, { quality: "exact", duration: 1 / 30, path: "seek" }));
    await flush();
    expect(await first).toBe(true);

    const done = h.scheduler.seek(target(10));
    await flush();
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.coarseFrom).toBe(0);

    // 与当前画面同时间：不构成前进。
    const same = frame(0, { quality: "coarse", duration: 1 / 30 });
    h.acquires[1]!.onCoarse?.(same);
    expect(same.close).toHaveBeenCalledTimes(1);
    // 越过目标：只能是最终精确帧。
    const beyond = frame(10 / 30, { quality: "coarse", duration: 1 / 30 });
    h.acquires[1]!.onCoarse?.(beyond);
    expect(beyond.close).toHaveBeenCalledTimes(1);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.stats.snapshot()["preview.coarse.skipped"]).toBe(2);

    const valid = frame(5 / 30, { quality: "coarse", duration: 1 / 30 });
    h.acquires[1]!.onCoarse?.(valid);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("coarse");

    h.acquires[1]!.resolve(frame(10 / 30, {
      quality: "exact",
      duration: 1 / 30,
      path: "seek",
    }));
    await flush();
    expect(await done).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(3);
    expect(h.present.mock.calls[2]![1].quality).toBe("exact");
  });

  it("与当前画面相差不超过一帧时不呈现粗帧", async () => {
    const h = schedulerHarness();
    const first = h.scheduler.seek(target(10));
    await flush();
    h.acquires[0]!.resolve(frame(9.5 / 30, {
      quality: "exact",
      duration: 1 / 30,
      path: "seek",
    }));
    await flush();
    expect(await first).toBe(true);

    const done = h.scheduler.seek(target(10));
    await flush();
    const near = frame(9.6 / 30, { quality: "coarse", duration: 0.4 / 30 });
    h.acquires[1]!.onCoarse?.(near);
    expect(near.close).toHaveBeenCalledTimes(1);
    expect(h.stats.snapshot()["preview.coarse.skipped"]).toBe(1);
    expect(h.present).toHaveBeenCalledTimes(1);

    h.acquires[1]!.resolve(frame(10 / 30, {
      quality: "exact",
      duration: 1 / 30,
      path: "seek",
    }));
    await flush();
    expect(await done).toBe(true);
  });
});

describe("PreviewScheduler scrub reversal", () => {
  it("方向反转时作废在飞旧方向 scrub，并立即解码最新目标", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(10));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    // 同方向先前进，然后反向越过起点。
    h.scheduler.updateScrub(target(20));
    h.pump();
    h.scheduler.updateScrub(target(5));
    await flush();

    expect(h.acquires[0]!.signal?.aborted).toBe(true);
    expect(h.stats.snapshot()["preview.scrubReversal"]).toBe(1);

    // 旧 job 的返回帧不得上屏；最新目标已在等待下一次 drain。
    h.acquires[0]!.resolve(frame(10 / 30));
    await flush();
    expect(h.present).not.toHaveBeenCalled();
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(5 / 30, 5);

    h.acquires[1]!.resolve(frame(5 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].frame).toBe(5);
  });

  it("同方向连续拖动不中止在飞 scrub，迟到帧仍按 allowStale 上屏", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(10));
    h.pump();
    h.scheduler.updateScrub(target(14));
    h.pump();
    h.scheduler.updateScrub(target(20));
    h.pump();

    expect(h.acquires).toHaveLength(1);
    expect(h.acquires[0]!.signal?.aborted).toBe(false);
    expect(h.stats.snapshot()["preview.scrubReversal"]).toBeUndefined();

    h.acquires[0]!.resolve(frame(10 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].frame).toBe(10);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(20 / 30, 5);
  });

  it("方向变化只通过回调通知，并过滤小于 2 帧的抖动", () => {
    const directions: Array<{ direction: number; frame: number }> = [];
    const h = schedulerHarness(undefined, (direction, target) => {
      directions.push({ direction, frame: target.frame });
    });
    h.scheduler.beginScrub(target(10));
    h.scheduler.updateScrub(target(11));
    h.scheduler.updateScrub(target(20));
    h.scheduler.updateScrub(target(19));
    h.scheduler.updateScrub(target(5));
    h.scheduler.updateScrub(target(6));

    expect(directions).toEqual([
      { direction: 1, frame: 20 },
      { direction: -1, frame: 5 },
    ]);
  });

  it("小于 2 个项目帧的来回抖动不触发反转中止", async () => {
    const h = schedulerHarness();
    h.scheduler.beginScrub(target(10));
    h.pump();
    h.scheduler.updateScrub(target(20));
    h.scheduler.updateScrub(target(19));
    h.pump();

    expect(h.acquires[0]!.signal?.aborted).toBe(false);
    expect(h.stats.snapshot()["preview.scrubReversal"]).toBeUndefined();

    h.acquires[0]!.resolve(frame(10 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(19 / 30, 5);
  });

  it("单帧步进的后退拖动累计 2 个项目帧后发出方向通知", () => {
    const directions: Array<{ direction: number; frame: number }> = [];
    const h = schedulerHarness(undefined, (direction, target) => {
      directions.push({ direction, frame: target.frame });
    });
    h.scheduler.beginScrub(target(360));
    // 60Hz 指针在 30fps 项目上每次只前进 1 帧：方向必须按累计位移判定。
    for (let frame = 359; frame >= 350; frame -= 1) {
      h.scheduler.updateScrub(target(frame));
    }

    expect(directions).toEqual([{ direction: -1, frame: 358 }]);
  });

  it("单帧步进的来回抖动不产生方向通知", () => {
    const directions: number[] = [];
    const h = schedulerHarness(undefined, (direction) => {
      directions.push(direction);
    });
    h.scheduler.beginScrub(target(10));
    for (const frame of [11, 10, 11, 10, 11, 10]) {
      h.scheduler.updateScrub(target(frame));
    }

    expect(directions).toEqual([]);
  });

  it("单帧步进反向拖动越过 2 个项目帧后通知换向并中止旧方向", () => {
    const directions: Array<{ direction: number; frame: number }> = [];
    const h = schedulerHarness(undefined, (direction, target) => {
      directions.push({ direction, frame: target.frame });
    });
    h.scheduler.beginScrub(target(360));
    h.pump();
    expect(h.acquires).toHaveLength(1);
    for (let frame = 359; frame >= 350; frame -= 1) {
      h.scheduler.updateScrub(target(frame));
    }
    for (let frame = 351; frame <= 360; frame += 1) {
      h.scheduler.updateScrub(target(frame));
    }

    expect(directions).toEqual([
      { direction: -1, frame: 358 },
      { direction: 1, frame: 352 },
    ]);
    expect(h.acquires[0]!.signal?.aborted).toBe(true);
    expect(h.stats.snapshot()["preview.scrubReversal"]).toBe(1);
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
    // 新序列作废旧目标；池层 abort 立即拒绝旧请求，新目标无需等待旧解码结束。
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(9 / 30, 5);

    h.acquires[0]!.resolve(frame(10 / 30));
    await flush();
    // 旧目标的迟到帧不得上屏。
    expect(h.present).not.toHaveBeenCalled();

    h.acquires[1]!.resolve(frame(9 / 30));
    await flush();
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].frame).toBe(9);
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

  it("把预览输出上限传给解码请求", async () => {
    const h = schedulerHarness();
    const done = h.scheduler.seek({
      ...target(3),
      previewMaxWidth: 320,
      previewMaxHeight: 180,
    });
    await flush();
    expect(h.acquires[0]!.previewMaxWidth).toBe(320);
    expect(h.acquires[0]!.previewMaxHeight).toBe(180);

    h.acquires[0]!.resolve(frame(3 / 30));
    await flush();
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

  it("endScrub 抢占旧 scrub 后由其迟到帧不再上屏，exact settle 负责最终画面", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const h = anchorHarness(() => ({ time: 0.5, bitmap: anchorBitmap }));
    h.scheduler.beginScrub(target(0));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    h.scheduler.updateScrub(target(10));
    const done = h.scheduler.endScrub(target(10));
    expect(h.acquires[0]!.signal?.aborted).toBe(true);
    expect(h.stats.snapshot()["preview.preempt.endScrub"]).toBe(1);

    // 旧 scrub 被拒绝后 exact 才开始；20ms 内无精确帧时只允许 exact 的 anchor，
    // 被抢占 job 的迟到帧不得上屏。
    h.acquires[0]!.resolve(frame(0));
    await vi.advanceTimersByTimeAsync(20);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![1].quality).toBe("anchor");
    expect(h.present.mock.calls[0]![1].frame).toBe(10);
    expect(h.acquires).toHaveLength(2);
    expect(h.acquires[1]!.sourceTime).toBeCloseTo(10 / 30, 5);

    h.acquires[1]!.resolve(frame(10 / 30));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("exact");
    expect(await done).toBe(true);
  });

  it("正向远跳等待渐进帧，不先上屏 anchor 近似", async () => {
    vi.useFakeTimers();
    const anchorBitmap = { width: 2, height: 2 } as ImageBitmap;
    const h = anchorHarness(() => ({ time: 0, bitmap: anchorBitmap }));

    const first = h.scheduler.seek(target(0));
    await vi.advanceTimersByTimeAsync(0);
    h.acquires[0]!.resolve(frame(0, {
      quality: "exact",
      duration: 1 / 30,
      path: "seek",
    }));
    await vi.advanceTimersByTimeAsync(0);
    expect(await first).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(1);

    const second = h.scheduler.endScrub(target(100));
    await vi.advanceTimersByTimeAsync(20);
    expect(h.stats.snapshot()["preview.anchorSuppressed"]).toBe(1);
    expect(h.stats.snapshot()["preview.anchorPresent"]).toBeUndefined();
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.acquires).toHaveLength(2);

    h.acquires[1]!.resolve(frame(100 / 30, {
      quality: "exact",
      duration: 1 / 30,
      path: "seek",
    }));
    await vi.advanceTimersByTimeAsync(0);
    expect(await second).toBe(true);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.present.mock.calls[1]![1].quality).toBe("exact");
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

describe("PreviewScheduler retained frame ownership", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function retainedHarness(resolveAnchor?: PreviewAnchorResolver) {
    const { pool: fakePool, acquires } = pool();
    const present = vi.fn();
    const released = vi.fn();
    const scheduler = new PreviewScheduler({
      pool: fakePool,
      present,
      retainPresented: true,
      ...(resolveAnchor ? { resolveAnchor } : {}),
      anchorDelayMs: 20,
      stats: new MediaStats(),
      onRetainedReleased: released,
      schedule: () => 1,
      cancelSchedule: () => undefined,
    });
    return { scheduler, acquires, present, released };
  }

  it("播放开始释放保留帧时同步通知消费方并关闭位图", async () => {
    vi.useFakeTimers();
    const h = retainedHarness();
    const done = h.scheduler.seek(target(1));
    await vi.advanceTimersByTimeAsync(0);
    const handle = frame(1 / 30);
    h.acquires[0]!.resolve(handle);
    await vi.advanceTimersByTimeAsync(0);

    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![2]).toBe(true);
    expect(h.released).not.toHaveBeenCalled();

    h.scheduler.setPlaying(true);
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(h.released).toHaveBeenCalledTimes(1);
    expect(await done).toBe(true);
  });

  it("anchor 补位提前返回也通知释放，避免消费方继续借用已关闭位图", async () => {
    vi.useFakeTimers();
    const h = retainedHarness(() => null);
    const first = h.scheduler.seek(target(1));
    await vi.advanceTimersByTimeAsync(0);
    const handle = frame(1 / 30);
    h.acquires[0]!.resolve(handle);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(h.present.mock.calls[0]![2]).toBe(true);

    const second = h.scheduler.seek(target(3));
    await vi.advanceTimersByTimeAsync(20);
    // 没有可用的 anchor：不产生 anchor present，但旧保留帧已经关闭。
    expect(h.present).toHaveBeenCalledTimes(1);
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(h.released).toHaveBeenCalledTimes(1);

    h.acquires[1]!.resolve(frame(3 / 30));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.present).toHaveBeenCalledTimes(2);
    expect(h.released).toHaveBeenCalledTimes(1);
    expect(await first).toBe(true);
    expect(await second).toBe(true);
  });

  it("单层解码失败上报该层并让本次目标按未上屏完成", async () => {
    const { pool: fakePool, acquires } = pool();
    const onLayerError = vi.fn();
    const scheduler = new PreviewScheduler({
      pool: fakePool,
      present: vi.fn(),
      onLayerError,
      stats: new MediaStats(),
    });

    const done = scheduler.seek(target(0));
    await flush();
    const error = new Error("proxy decode failed");
    acquires[0]!.reject(error);
    await flush();

    expect(onLayerError).toHaveBeenCalledTimes(1);
    expect(onLayerError).toHaveBeenCalledWith(
      expect.objectContaining({ clipId: "source-a-clip" }),
      error,
    );
    expect(await done).toBe(false);
  });

  it("同一 mediaId 的原源与代理变体在拖动去重中保持独立", async () => {
    const h = schedulerHarness();
    const original = source("source-a");
    const proxy: MediaSourceHandle = {
      ...original,
      variant: "proxy:/api/files/proxy/1/aa/file",
    };

    h.scheduler.beginScrub(target(0, [original]));
    h.pump();
    expect(h.acquires).toHaveLength(1);

    // 时间与帧都没变，只有变体变化：去重键必须把它视为新目标。
    h.scheduler.updateScrub(target(0, [proxy]));
    h.pump();
    await flush();
    expect(h.acquires).toHaveLength(2);
    h.scheduler.cancelScrub();
  });
});
