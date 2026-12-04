import { describe, expect, it, vi } from "vitest";

import type { MediaFrameHandle, MediaSessionPool, MediaSourceHandle } from "@/features/canvas/timeline/media-session";
import {
  PreviewScheduler,
  type PreviewTarget,
} from "@/features/canvas/timeline/preview/preview-scheduler";

interface PendingAcquire {
  sourceId: string;
  sourceTime: number;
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
    acquire: vi.fn((handle: MediaSourceHandle, options: { sourceTime: number }) => (
      new Promise<MediaFrameHandle | null>((resolve) => {
        acquires.push({ sourceId: handle.id, sourceTime: options.sourceTime, resolve });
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

function schedulerHarness(): {
  scheduler: PreviewScheduler;
  pool: MediaSessionPool;
  acquires: PendingAcquire[];
  present: ReturnType<typeof vi.fn>;
  raf: Array<() => void>;
  pump: () => void;
} {
  const { pool: fakePool, acquires } = pool();
  const present = vi.fn();
  const raf: Array<() => void> = [];
  const scheduler = new PreviewScheduler({
    pool: fakePool,
    present,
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
