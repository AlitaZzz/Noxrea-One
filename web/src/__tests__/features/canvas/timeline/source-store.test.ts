import { describe, expect, it, vi } from "vitest";

import { type SourceCacheAdapter,SourceStore } from "@/features/canvas/timeline/source";

vi.mock("@/lib/file-access", () => ({
  credentialsForDelivery: vi.fn(() => undefined),
  isAbortError: vi.fn((error: unknown) => error instanceof DOMException && error.name === "AbortError"),
  resolveMediaUrlWithRetry: vi.fn(async (src: string) => ({ url: `resolved:${src}` })),
}));

function cache(): SourceCacheAdapter {
  const values = new Map<string, Blob>();
  return {
    get: vi.fn(async (key) => values.get(key) ?? null),
    put: vi.fn(async (key, blob) => { values.set(key, blob); }),
    delete: vi.fn(async (key) => { values.delete(key); }),
  };
}

describe("SourceStore", () => {
  it("fetches once and reuses the stable blob", async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response("video-bytes")));
    const store = new SourceStore({ fetcher: fetcher as unknown as typeof fetch });
    const key = { kind: "video" as const, src: "noxrea-file:abc" };

    const first = await store.acquire(key);
    const second = await store.acquire(key);

    expect(first.blob).toBe(second.blob);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith("resolved:noxrea-file:abc", expect.anything());
  });

  it("reuses a cached blob without fetching", async () => {
    const adapter = cache();
    await adapter.put("video|noxrea-file:cached|current", new Blob(["cached"]));
    const fetcher = vi.fn(() => Promise.resolve(new Response("remote")));
    const store = new SourceStore({ cache: adapter, fetcher: fetcher as unknown as typeof fetch });

    const source = await store.acquire({ kind: "video", src: "noxrea-file:cached" });

    expect(await source.blob.text()).toBe("cached");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent acquires", async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response("video-bytes")));
    const store = new SourceStore({ fetcher: fetcher as unknown as typeof fetch });
    const key = { kind: "video" as const, src: "noxrea-file:concurrent" };

    const [first, second] = await Promise.all([store.acquire(key), store.acquire(key)]);

    expect(first).toBe(second);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("pin 可在加载前登记，保护条目不被 LRU 驱逐", async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response("video-bytes")));
    const store = new SourceStore({
      maxCachedBlobs: 1,
      fetcher: fetcher as unknown as typeof fetch,
    });
    const pinned = { kind: "video" as const, src: "noxrea-file:pinned" };

    store.pin(pinned);
    await store.acquire({ kind: "video", src: "noxrea-file:other" });
    await store.acquire(pinned);
    // pinned 保留，other 被驱逐；再次 acquire pinned 不应重新 fetch。
    await store.acquire(pinned);
    expect(fetcher).toHaveBeenCalledTimes(2);

    store.setPinned([]);
    store.release(pinned);
    await store.acquire(pinned);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("setPinned 整体替换集合，离开窗口的源恢复 LRU", async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response("video-bytes")));
    const store = new SourceStore({
      maxCachedBlobs: 2,
      fetcher: fetcher as unknown as typeof fetch,
    });
    const first = { kind: "video" as const, src: "noxrea-file:first" };
    const second = { kind: "video" as const, src: "noxrea-file:second" };
    const third = { kind: "video" as const, src: "noxrea-file:third" };

    store.setPinned([first]);
    await store.acquire(first);
    await store.acquire(second);
    store.setPinned([second]);
    await store.acquire(third);
    // first 已离开 pin 集合，被最旧的 third 挤出，需重新 fetch。
    await store.acquire(first);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("pin 数量超过上限时仍按 LRU 淘汰，缓存不无限增长", async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response("video-bytes")));
    const store = new SourceStore({
      maxCachedBlobs: 1,
      fetcher: fetcher as unknown as typeof fetch,
    });
    const first = { kind: "video" as const, src: "noxrea-file:first" };
    const second = { kind: "video" as const, src: "noxrea-file:second" };

    store.setPinned([first, second]);
    await store.acquire(first);
    await store.acquire(second);
    // 两条都已 pin，仍必须守住上限：最旧的 first 被淘汰。
    await store.acquire(first);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
