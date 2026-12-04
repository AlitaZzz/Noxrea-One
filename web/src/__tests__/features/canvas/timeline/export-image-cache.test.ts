// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import {
  ExportImageCache,
  exportImageKey,
} from "@/features/canvas/timeline/export/image-cache";
import type {
  ExportImageFrame,
  ExportImageRequest,
  ExportImageSource,
} from "@/features/canvas/timeline/export/image-source";

const SRC = `1/aa/${"a".repeat(64)}`;

function bitmap(width: number, height: number): ImageBitmap {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}

function frame(image: ImageBitmap): ExportImageFrame {
  return { bitmap: image, close: () => image.close() };
}

function source(impl: (request: ExportImageRequest) => Promise<ExportImageFrame | null>): {
  source: ExportImageSource;
  load: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
} {
  const load = vi.fn(impl);
  const dispose = vi.fn();
  return {
    source: { load, dispose },
    load,
    dispose,
  };
}

describe("ExportImageCache", () => {
  it("loads images through the export frame source and reuses the cached bitmap", async () => {
    const image = bitmap(320, 180);
    const mock = source(async () => frame(image));
    const cache = new ExportImageCache({ maxEntries: 4, maxBytes: 1024 * 1024, source: mock.source });

    const loaded = await cache.load(SRC, 320, 180);

    expect(loaded).toBe(image);
    expect(mock.load).toHaveBeenCalledTimes(1);
    expect(mock.load).toHaveBeenCalledWith(expect.objectContaining({
      src: SRC,
      width: 320,
      height: 180,
    }));
    expect(await cache.load(SRC, 320, 180)).toBe(image);
    expect(mock.load).toHaveBeenCalledTimes(1);
    cache.dispose();
    expect(image.close).toHaveBeenCalledTimes(1);
    expect(mock.dispose).not.toHaveBeenCalled();
  });

  it("keeps pinned entries and closes unpinned bitmaps immediately", async () => {
    const requests: ((value: ExportImageFrame | null) => void)[] = [];
    const mock = source(() => new Promise<ExportImageFrame | null>((resolve) => { requests.push(resolve); }));
    const cache = new ExportImageCache({ maxEntries: 4, maxBytes: 1024 * 1024, source: mock.source });

    const firstPending = cache.load(SRC, 320, 180);
    const secondPending = cache.load(SRC, 640, 360);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const resolveFirst = requests[0];
    const resolveSecond = requests[1];
    expect(resolveFirst).toBeDefined();
    expect(resolveSecond).toBeDefined();
    const images = [bitmap(320, 180), bitmap(640, 360)];
    resolveFirst!(frame(images[0]));
    resolveSecond!(frame(images[1]));
    const pinned = await firstPending;
    const unpinned = await secondPending;
    cache.setPinned([exportImageKey(SRC, 320, 180)]);
    cache.pruneUnpinned();

    expect(images[0].close).not.toHaveBeenCalled();
    expect(images[1].close).toHaveBeenCalledTimes(1);
    expect(cache.get(SRC, 320, 180)).toBe(pinned);
    expect(cache.get(SRC, 640, 360)).toBeNull();
    expect(unpinned).toBe(images[1]);
    cache.dispose();
  });

  it("rejects new keys when all slots are pinned, then reloads after replacement", async () => {
    const images = [bitmap(320, 180), bitmap(320, 180), bitmap(320, 180)];
    let index = 0;
    const mock = source(async () => frame(images[index++]));
    const cache = new ExportImageCache({ maxEntries: 2, maxBytes: 1024 * 1024, source: mock.source });
    const keys = [exportImageKey(SRC, 320, 180), exportImageKey(SRC, 480, 270)];
    await cache.load(SRC, 320, 180);
    await cache.load(SRC, 480, 270);
    cache.setPinned(keys);

    expect(await cache.load(SRC, 640, 360)).toBeNull();
    expect(mock.load).toHaveBeenCalledTimes(2);

    cache.setPinned([exportImageKey(SRC, 640, 360)]);
    expect(await cache.load(SRC, 640, 360)).toBe(images[2]);
    cache.dispose();
  });

  it("cancels the frame source request when the external signal aborts", async () => {
    const mock = source((request: ExportImageRequest) => new Promise<ExportImageFrame | null>((resolve, reject) => {
      request.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    const cache = new ExportImageCache({ maxEntries: 4, maxBytes: 1024 * 1024, source: mock.source });
    const controller = new AbortController();

    const pending = cache.load(SRC, 320, 180, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    await expect(pending).resolves.toBeNull();
    expect(mock.load).toHaveBeenCalledTimes(1);
    expect(mock.load.mock.calls[0][0].signal?.aborted).toBe(true);
    cache.dispose();
  });

  it("drops failed entries so the next request can retry", async () => {
    const image = bitmap(320, 180);
    const mock = source(async () => null);
    const cache = new ExportImageCache({ maxEntries: 4, maxBytes: 1024 * 1024, source: mock.source });

    expect(await cache.load(SRC, 320, 180)).toBeNull();
    mock.load.mockImplementationOnce(async () => frame(image));
    expect(await cache.load(SRC, 320, 180)).toBe(image);
    expect(mock.load).toHaveBeenCalledTimes(2);
    cache.dispose();
  });

  it("closes late frames after prune without leaking a request", async () => {
    const image = bitmap(320, 180);
    let release: ((value: ExportImageFrame | null) => void) | undefined;
    const load = vi.fn(() => new Promise<ExportImageFrame | null>((resolve) => {
      release = resolve;
    }));
    const mock = { load, dispose: vi.fn() } satisfies ExportImageSource;
    const cache = new ExportImageCache({ maxEntries: 4, maxBytes: 1024 * 1024, source: mock });
    const pending = cache.load(SRC, 320, 180);
    cache.setPinned([]);
    cache.pruneUnpinned();
    release?.(frame(image));
    expect(release).toBeDefined();
    expect(await pending).toBeNull();
    expect(image.close).toHaveBeenCalledTimes(1);

    cache.dispose();
    expect(mock.dispose).not.toHaveBeenCalled();
  });
});
