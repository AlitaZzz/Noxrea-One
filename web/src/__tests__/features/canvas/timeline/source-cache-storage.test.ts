import { describe, expect, it } from "vitest";

import { CacheStorageSourceCache } from "@/features/canvas/timeline/source";

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

class FakeCache {
  readonly entries = new Map<string, Response>();

  async match(input: RequestInfo | URL): Promise<Response | undefined> {
    return this.entries.get(urlOf(input))?.clone();
  }

  async put(input: RequestInfo | URL, response: Response): Promise<void> {
    this.entries.set(urlOf(input), response.clone());
  }

  async delete(input: RequestInfo | URL): Promise<boolean> {
    return this.entries.delete(urlOf(input));
  }

  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
}

class FakeCacheStorage {
  readonly caches = new Map<string, FakeCache>();

  async open(name: string): Promise<Cache> {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.caches.set(name, cache);
    }
    return cache as unknown as Cache;
  }
}

function adapter(
  storage: FakeCacheStorage,
  options: { maxEntries?: number; maxBytes?: number } = {},
): { cache: CacheStorageSourceCache; clock: { value: number } } {
  const clock = { value: 1 };
  return {
    cache: new CacheStorageSourceCache({
      cacheStorage: storage as unknown as CacheStorage,
      maxEntries: options.maxEntries,
      maxBytes: options.maxBytes,
      now: () => clock.value++,
    }),
    clock,
  };
}

describe("CacheStorageSourceCache", () => {
  it("写入后可跨实例读取素材字节", async () => {
    const storage = new FakeCacheStorage();
    const first = adapter(storage).cache;
    await first.put("video|file-a|current", new Blob(["aaaa"]));
    const second = adapter(storage).cache;
    const blob = await second.get("video|file-a|current");
    expect(await blob?.text()).toBe("aaaa");
  });

  it("按最近使用淘汰条目", async () => {
    const storage = new FakeCacheStorage();
    const { cache, clock } = adapter(storage, { maxEntries: 2 });
    await cache.put("a", new Blob(["a"]));
    clock.value = 2;
    await cache.put("b", new Blob(["b"]));
    clock.value = 3;
    expect(await (await cache.get("a"))?.text()).toBe("a");
    clock.value = 4;
    await cache.put("c", new Blob(["c"]));
    expect(await cache.get("b")).toBeNull();
    expect(await (await cache.get("a"))?.text()).toBe("a");
  });

  it("总字节超过上限时淘汰最旧条目", async () => {
    const storage = new FakeCacheStorage();
    const { cache, clock } = adapter(storage, { maxEntries: 10, maxBytes: 15 });
    await cache.put("a", new Blob(["0123456789"]));
    clock.value = 2;
    await cache.put("b", new Blob(["0123456789"]));
    expect(await cache.get("a")).toBeNull();
    expect(await (await cache.get("b"))?.text()).toBe("0123456789");
  });

  it("删除移除该键的全部条目", async () => {
    const storage = new FakeCacheStorage();
    const { cache } = adapter(storage);
    await cache.put("a", new Blob(["a"]));
    await cache.delete("a");
    expect(await cache.get("a")).toBeNull();
  });

  it("LRU 元数据刷新失败时仍返回已读出的缓存字节", async () => {
    const storage = new FakeCacheStorage();
    const first = adapter(storage).cache;
    await first.put("a", new Blob(["a"]));
    const raw = storage.caches.get("leosa-timeline-source-v1");
    if (!raw) throw new Error("expected cache");
    // get 命中后会 touch（重写元数据 URL）；模拟配额不足导致写入失败。
    raw.put = async () => {
      throw new Error("quota exceeded");
    };
    let tick = 100;
    const second = new CacheStorageSourceCache({
      cacheStorage: storage as unknown as CacheStorage,
      now: () => tick++,
    });
    const blob = await second.get("a");
    expect(await blob?.text()).toBe("a");
  });
  it("畸形百分号编码的缓存条目被跳过，不阻断读取、写入与淘汰", async () => {
    const storage = new FakeCacheStorage();
    const raw = (await storage.open("leosa-timeline-source-v1")) as unknown as FakeCache;
    await raw.put("https://leosa.invalid/timeline-source/1.1/%E0%A4%A", new Response("bad"));
    const { cache } = adapter(storage, { maxEntries: 1 });

    await cache.put("good", new Blob(["good"]));
    expect(await (await cache.get("good"))?.text()).toBe("good");

    await cache.put("next", new Blob(["next"]));
    expect(await cache.get("good")).toBeNull();
    expect(await (await cache.get("next"))?.text()).toBe("next");
  });

});
