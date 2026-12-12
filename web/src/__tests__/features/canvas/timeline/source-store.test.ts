import { describe, expect, it, vi } from "vitest";

import {
  type ResolvedTimelineSource,
  type SourceCacheAdapter,
  SourceStore,
} from "@/features/canvas/timeline/source";

vi.mock("@/lib/file-access", () => ({
  credentialsForDelivery: vi.fn((delivery?: string) => (
    delivery === "signed" ? "omit" : delivery === "stream" ? "include" : undefined
  )),
  isAbortError: vi.fn((error: unknown) => error instanceof DOMException && error.name === "AbortError"),
  resolveMediaUrlWithRetry: vi.fn(async (src: string) => (
    src.startsWith("http") ? { url: src } : { url: `resolved:${src}` }
  )),
}));

function blobOf(source: ResolvedTimelineSource): Blob {
  if (source.type !== "blob") throw new Error("expected local blob source");
  return source.blob;
}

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

    expect(blobOf(first)).toBe(blobOf(second));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith("resolved:noxrea-file:abc", expect.anything());
  });

  it("reuses a cached blob without fetching", async () => {
    const adapter = cache();
    await adapter.put("video|noxrea-file:cached|current", new Blob(["cached"]));
    const fetcher = vi.fn(() => Promise.resolve(new Response("remote")));
    const store = new SourceStore({ cache: adapter, fetcher: fetcher as unknown as typeof fetch });

    const source = await store.acquire({ kind: "video", src: "noxrea-file:cached" });

    expect(await blobOf(source).text()).toBe("cached");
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

describe("远端源描述与播放源（timeline-range-media-source.md 规则 1）", () => {
  it("describe 只解析地址，不读取字节；open 返回 URL 与凭据", async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response("bytes")));
    const store = new SourceStore({ fetcher: fetcher as unknown as typeof fetch });
    const key = { kind: "video" as const, src: "https://media.example/a.mp4" };

    const descriptor = await store.describe(key);
    expect(descriptor).toEqual({
      kind: "video",
      src: key.src,
      version: "current",
      url: key.src,
      delivery: undefined,
    });
    expect(fetcher).not.toHaveBeenCalled();

    const opened = await store.open(key);
    expect(opened).toEqual({ type: "url", url: key.src, credentials: undefined });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("signed / stream 映射为 omit / include，描述缓存命中不重复解析", async () => {
    const resolve = vi.mocked(
      (await import("@/lib/file-access")).resolveMediaUrlWithRetry,
    );
    resolve.mockResolvedValueOnce({ url: "https://media.example/signed", delivery: "signed" });
    const fetcher = vi.fn(() => Promise.resolve(new Response("bytes")));
    const store = new SourceStore({ fetcher: fetcher as unknown as typeof fetch });
    const key = { kind: "audio" as const, src: "noxrea-file:signed" };

    await expect(store.open(key)).resolves.toEqual({
      type: "url",
      url: "https://media.example/signed",
      credentials: "omit",
    });
    resolve.mockResolvedValueOnce({ url: "https://media.example/stream", delivery: "stream" });
    await expect(store.open({ kind: "video", src: "noxrea-file:stream" })).resolves.toEqual({
      type: "url",
      url: "https://media.example/stream",
      credentials: "include",
    });

    // 同一逻辑源再次解析直接命中描述缓存，不触发签名刷新，也不 fetch
    const calls = resolve.mock.calls.length;
    await expect(store.open(key)).resolves.toMatchObject({ url: "https://media.example/signed" });
    expect(resolve.mock.calls.length).toBe(calls);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("forceRefresh 跳过描述缓存；本地 blob: 源 open 物化为 Blob", async () => {
    const resolve = vi.mocked(
      (await import("@/lib/file-access")).resolveMediaUrlWithRetry,
    );
    resolve
      .mockResolvedValueOnce({ url: "https://media.example/v1" })
      .mockResolvedValueOnce({ url: "https://media.example/v2" });
    const fetcher = vi.fn(() => Promise.resolve(new Response("bytes")));
    const store = new SourceStore({ fetcher: fetcher as unknown as typeof fetch });
    const key = { kind: "audio" as const, src: "noxrea-file:refresh" };

    await expect(store.describe(key)).resolves.toMatchObject({ url: "https://media.example/v1" });
    await expect(store.describe(key, { forceRefresh: true }))
      .resolves.toMatchObject({ url: "https://media.example/v2" });
    expect(fetcher).not.toHaveBeenCalled();

    await expect(store.open({ kind: "audio", src: "blob:local" })).resolves.toMatchObject({
      type: "blob",
      blob: expect.any(Blob),
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("远端 acquire 描述化（timeline-range-media-source.md 规则 1.1–1.3）", () => {
  it("只返回 URL 描述，不 fetch，也不读取整包缓存", async () => {
    const adapter = cache();
    const get = vi.spyOn(adapter, "get");
    const fetcher = vi.fn(() => Promise.resolve(new Response("bytes")));
    const store = new SourceStore({ cache: adapter, fetcher: fetcher as unknown as typeof fetch });
    const key = { kind: "video" as const, src: "https://media.example/big.mp4" };

    const first = await store.acquire(key);
    const second = await store.acquire(key);

    expect(first).toMatchObject({
      type: "url",
      id: "remote:video|https://media.example/big.mp4|current",
      kind: "video",
      src: key.src,
      url: key.src,
      profile: "playback",
      version: "current@1",
    });
    expect(second).toMatchObject({ type: "url", version: "current@1" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(adapter.put).not.toHaveBeenCalled();
  });

  it("forceRefresh 递增 Worker 会话代次，逻辑 id 保持稳定", async () => {
    const resolve = vi.mocked(
      (await import("@/lib/file-access")).resolveMediaUrlWithRetry,
    );
    resolve
      .mockResolvedValueOnce({ url: "https://media.example/v1" })
      .mockResolvedValueOnce({ url: "https://media.example/v2" });
    const fetcher = vi.fn(() => Promise.resolve(new Response("bytes")));
    const store = new SourceStore({ fetcher: fetcher as unknown as typeof fetch });
    const key = { kind: "audio" as const, src: "noxrea-file:refresh-playback" };

    const first = await store.acquire(key);
    const second = await store.acquire(key, { forceRefresh: true });

    expect(first).toMatchObject({ type: "url", id: "remote:audio|noxrea-file:refresh-playback|current" });
    expect(second).toMatchObject({
      type: "url",
      id: "remote:audio|noxrea-file:refresh-playback|current",
      url: "https://media.example/v2",
      version: "current@2",
    });
    if (first.type !== "url" || second.type !== "url") throw new Error("expected URL sources");
    expect(first.id).toBe(second.id);
    expect(first.version).not.toBe(second.version);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("pin 保护描述释放，release 后重新解析", async () => {
    const resolve = vi.mocked(
      (await import("@/lib/file-access")).resolveMediaUrlWithRetry,
    );
    const key = { kind: "video" as const, src: "https://media.example/pinned.mp4" };
    const store = new SourceStore({ fetcher: vi.fn() as unknown as typeof fetch });

    const before = resolve.mock.calls.length;
    await store.acquire(key);
    store.release(key);
    // 未 pin：release 删除描述，下一次重新解析
    await store.acquire(key);
    expect(resolve.mock.calls.length).toBe(before + 2);

    store.pin(key);
    store.release(key);
    const calls = resolve.mock.calls.length;
    await store.acquire(key);
    expect(resolve.mock.calls.length).toBe(calls);
    store.dispose();
  });
});
