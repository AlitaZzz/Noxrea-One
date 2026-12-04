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
});
