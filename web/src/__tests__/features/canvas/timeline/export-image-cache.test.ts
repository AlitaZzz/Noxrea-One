// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import {
  ExportImageCache,
  ExportImageCacheBudgetError,
  exportImageKey,
} from "@/features/canvas/timeline/export/image-cache";
import type {
  ExportImageFrame,
  ExportImageRequest,
  ExportImageSource,
} from "@/features/canvas/timeline/export/image-source";

const SRC = `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}`;
const BYTES_PER_PIXEL = 4;

function pixels(width: number, height: number): number {
  return width * height * BYTES_PER_PIXEL;
}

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
    const cache = new ExportImageCache({ maxBytes: 1024 * 1024, source: mock.source });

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

  it("keeps held bitmaps through prune until every hold is released", async () => {
    const image = bitmap(320, 180);
    const mock = source(async () => frame(image));
    const cache = new ExportImageCache({ maxBytes: 1024 * 1024, source: mock.source });
    const key = exportImageKey(SRC, 320, 180);

    expect(await cache.load(SRC, 320, 180, undefined, { hold: true })).toBe(image);
    cache.pruneUnpinned();

    expect(image.close).not.toHaveBeenCalled();
    expect(cache.get(SRC, 320, 180)).toBe(image);

    cache.release(key);
    cache.pruneUnpinned();

    expect(image.close).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("holds before decode so an in-flight bitmap survives prune", async () => {
    let release: ((value: ExportImageFrame | null) => void) | undefined;
    const mock = source(() => new Promise<ExportImageFrame | null>((resolve) => {
      release = resolve;
    }));
    const image = bitmap(320, 180);
    const cache = new ExportImageCache({ maxBytes: 1024 * 1024, source: mock.source });
    const key = exportImageKey(SRC, 320, 180);

    const pending = cache.load(SRC, 320, 180, undefined, { hold: true });
    cache.pruneUnpinned();
    release?.(frame(image));

    expect(await pending).toBe(image);
    expect(image.close).not.toHaveBeenCalled();

    cache.release(key);
    cache.pruneUnpinned();
    expect(image.close).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("rejects a single image whose reservation exceeds the budget", async () => {
    const mock = source(async () => frame(bitmap(320, 180)));
    const cache = new ExportImageCache({
      maxBytes: pixels(320, 180) - 1,
      source: mock.source,
    });

    await expect(cache.load(SRC, 320, 180, undefined, { hold: true }))
      .rejects.toBeInstanceOf(ExportImageCacheBudgetError);
    expect(mock.load).not.toHaveBeenCalled();
    cache.dispose();
  });

  it("evicts unpinned LRU entries but never active bitmaps to stay within budget", async () => {
    const mock = source(async (request) => frame(bitmap(request.width, request.height)));
    const keyA = exportImageKey(SRC, 320, 180);
    const maxBytes = pixels(320, 180) + pixels(640, 360);
    const cache = new ExportImageCache({ maxBytes, source: mock.source });

    const active = await cache.load(SRC, 320, 180, undefined, { hold: true });
    const first = await cache.load(SRC, 640, 360);
    expect(active).not.toBeNull();
    expect(first).not.toBeNull();

    // 新增 480×270 需要驱逐未持有的 640×360；活动图片保留。
    const third = await cache.load(SRC, 480, 270);
    expect(third).not.toBeNull();
    expect(first?.close).toHaveBeenCalledTimes(1);
    expect(cache.get(SRC, 320, 180)).toBe(active);

    // 再装入 640×360 会驱逐未持有的 480×270，活动图片仍保留。
    const reloaded = await cache.load(SRC, 640, 360);
    expect(reloaded).not.toBeNull();
    expect(third?.close).toHaveBeenCalledTimes(1);
    expect(cache.get(SRC, 320, 180)).toBe(active);

    cache.release(keyA);
    cache.dispose();
  });

  it("fails with a budget error when active images together exceed the budget", async () => {
    const mock = source(async (request) => frame(bitmap(request.width, request.height)));
    const maxBytes = 1_000_000;
    const cache = new ExportImageCache({ maxBytes, source: mock.source });
    const keyA = exportImageKey(SRC, 320, 180);
    const keyB = exportImageKey(SRC, 640, 360);

    const active = await cache.load(SRC, 320, 180, undefined, { hold: true });
    await expect(cache.load(SRC, 640, 360, undefined, { hold: true }))
      .rejects.toBeInstanceOf(ExportImageCacheBudgetError);
    expect(cache.get(SRC, 320, 180)).toBe(active);

    cache.release(keyA);
    expect(await cache.load(SRC, 640, 360, undefined, { hold: true })).not.toBeNull();
    cache.release(keyB);
    cache.dispose();
  });

  it("does not evict the entry that is completing when actual bytes exceed its reservation", async () => {
    const images = {
      active: bitmap(100, 100),
      evictable: bitmap(320, 180),
      oversized: bitmap(640, 360),
    };
    const mock = source(async (request) => {
      if (request.width === 100) return frame(images.active);
      if (request.width === 320) return frame(images.evictable);
      // 模拟解码结果大于请求尺寸（预留不足），必须按实际字节重新校验预算。
      return frame(images.oversized);
    });
    // 实际位图（640×360 = 921600 字节）小于总预算，但与活动图片合计后超限。
    const maxBytes = 950_000;
    const cache = new ExportImageCache({ maxBytes, source: mock.source });

    expect(await cache.load(SRC, 100, 100, undefined, { hold: true })).toBe(images.active);
    expect(await cache.load(SRC, 320, 180)).toBe(images.evictable);

    // 第三个请求预留 300×180 时仍可容纳；实际返回 640×360 后超出预算。
    await expect(cache.load(SRC, 300, 180)).rejects.toBeInstanceOf(ExportImageCacheBudgetError);

    expect(images.evictable.close).toHaveBeenCalledTimes(1);
    expect(images.oversized.close).toHaveBeenCalledTimes(1);
    expect(cache.get(SRC, 100, 100)).toBe(images.active);
    cache.dispose();
  });

  it("cancels the frame source request when the external signal aborts", async () => {
    const mock = source((request: ExportImageRequest) => new Promise<ExportImageFrame | null>((_resolve, reject) => {
      request.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    const cache = new ExportImageCache({ maxBytes: 1024 * 1024, source: mock.source });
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
    const cache = new ExportImageCache({ maxBytes: 1024 * 1024, source: mock.source });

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
    const cache = new ExportImageCache({ maxBytes: 1024 * 1024, source: mock });
    const pending = cache.load(SRC, 320, 180);
    cache.pruneUnpinned();
    release?.(frame(image));

    expect(await pending).toBeNull();
    expect(image.close).toHaveBeenCalledTimes(1);

    cache.dispose();
    expect(mock.dispose).not.toHaveBeenCalled();
  });
});
