import { describe, expect, it, vi } from "vitest";

import { MediaStats } from "@/features/canvas/timeline/frame-service/media-stats";
import { PlaybackSourceProvider } from "@/features/canvas/timeline/playback-engine/playback-source-provider";
import { SourceError } from "@/features/canvas/timeline/source";
import type {
  ProxyEditSource,
  ProxyMediaCache,
  ProxyMediaDescriptor,
} from "@/features/canvas/timeline/source/proxy-media-cache";

const proxy: ProxyMediaDescriptor = {
  url: "http://localhost:3000/api/files/_renditions/proxy/01900000-0000-7000-8000-000000000001/aa/proxy_f7.mp4",
  duration: 10,
  width: 960,
  height: 540,
  fps: null,
};

const proxyEdit: ProxyEditSource = { kind: "proxy", proxy };

function sourceStore() {
  return {
    open: vi.fn(async () => ({ type: "blob" as const, blob: new Blob(["original"]) })),
  };
}

function cache(overrides: Partial<ProxyMediaCache> = {}): ProxyMediaCache {
  return {
    sourceFor: vi.fn(async () => ({
      type: "blob" as const,
      id: "src",
      kind: "video" as const,
      src: "src",
      version: "proxy:v",
      blob: new Blob(["proxied"]),
    })),
    refresh: vi.fn(async () => null),
    hasBlob: vi.fn(() => true),
    pin: vi.fn(),
    unpin: vi.fn(),
    prepare: vi.fn(),
    cancelLoads: vi.fn(),
    drop: vi.fn(),
    retainSources: vi.fn(),
    dispose: vi.fn(),
    ...overrides,
  } as unknown as ProxyMediaCache;
}

function providerFor(
  edit: ProxyEditSource,
  options: {
    store?: ReturnType<typeof sourceStore>;
    media?: ProxyMediaCache;
    stats?: MediaStats;
    onProxyFailure?: (src: string, proxy: ProxyMediaDescriptor) => void;
    onUnavailable?: (src: string) => void;
  } = {},
): PlaybackSourceProvider {
  return new PlaybackSourceProvider({
    sourceStore: options.store ?? sourceStore(),
    proxyCache: options.media ?? cache(),
    ...(options.stats ? { stats: options.stats } : {}),
    sourceOf: () => edit,
    ...(options.onProxyFailure ? { onProxyFailure: options.onProxyFailure } : {}),
    ...(options.onUnavailable ? { onUnavailable: options.onUnavailable } : {}),
  });
}

describe("PlaybackSourceProvider", () => {
  it("代理编辑源返回共享 Blob，不打开原源，音频统计按源去重", async () => {
    const store = sourceStore();
    const media = cache();
    const stats = new MediaStats();
    const provider = providerFor(proxyEdit, { store, media, stats });

    await expect(provider.open({ kind: "video", src: "src" })).resolves.toMatchObject({
      type: "blob",
    });
    await provider.open({ kind: "video", src: "src" });

    expect(media.sourceFor).toHaveBeenCalledTimes(2);
    expect(store.open).not.toHaveBeenCalled();
    expect(stats.snapshot()["audio.source.proxy"]).toBe(1);
  });

  it("原源编辑源（纯音频/图片/手动降级）继续走 SourceStore", async () => {
    const store = sourceStore();
    const stats = new MediaStats();
    const provider = providerFor({ kind: "original" }, { store, stats });

    await expect(provider.open({ kind: "audio", src: "audio-key" })).resolves.toMatchObject({
      type: "blob",
    });
    expect(store.open).toHaveBeenCalledWith(
      { kind: "audio", src: "audio-key" },
      expect.any(Object),
    );
    expect(stats.snapshot()["audio.source.original"]).toBe(1);
  });

  it("代理编辑源未就绪：通知引擎并抛错，不读原源", async () => {
    const store = sourceStore();
    const onUnavailable = vi.fn();
    const provider = providerFor(
      { kind: "unavailable", status: "pending" },
      { store, onUnavailable },
    );

    await expect(provider.open({ kind: "video", src: "src" })).rejects.toBeInstanceOf(
      SourceError,
    );
    expect(store.open).not.toHaveBeenCalled();
    expect(onUnavailable).toHaveBeenCalledWith("src");
  });

  it("整包超限转 Range 的短代理按长代理返回 URL，不判失败", async () => {
    const onProxyFailure = vi.fn();
    const sourceFor = vi.fn(async () => ({
      type: "url" as const,
      id: "src",
      kind: "video" as const,
      src: "src",
      version: "proxy:v@url-1",
      url: "https://signed.test/proxy.mp4",
      delivery: "signed" as const,
      credentials: "include" as RequestCredentials,
      profile: "playback" as const,
    }));
    const provider = providerFor(proxyEdit, {
      media: cache({
        sourceFor,
        hasBlob: vi.fn(() => false),
      } as unknown as Partial<ProxyMediaCache>),
      onProxyFailure,
    });

    await expect(provider.open({ kind: "video", src: "src" })).resolves.toMatchObject({
      type: "url",
      url: "https://signed.test/proxy.mp4",
    });
    expect(sourceFor).toHaveBeenCalledTimes(1);
    expect(onProxyFailure).not.toHaveBeenCalled();
  });

  it("代理读取失败：通知引擎标失败并抛错，不热切原源", async () => {
    const store = sourceStore();
    const onProxyFailure = vi.fn();
    const sourceFor = vi.fn(async () => null);
    const provider = providerFor(proxyEdit, {
      store,
      media: cache({ sourceFor } as unknown as Partial<ProxyMediaCache>),
      onProxyFailure,
    });

    await expect(provider.open({ kind: "video", src: "src" })).rejects.toBeInstanceOf(
      SourceError,
    );
    expect(store.open).not.toHaveBeenCalled();
    expect(onProxyFailure).toHaveBeenCalledWith("src", proxy);
  });

  it("401 重试走共享缓存 refresh，返回新的代理 URL", async () => {
    const refresh = vi.fn(async () => ({
      type: "url" as const,
      id: "src",
      kind: "video" as const,
      src: "src",
      version: "proxy:v@url-1",
      url: "https://signed.test/proxy.mp4",
      delivery: "signed" as const,
      credentials: "include" as RequestCredentials,
      profile: "playback" as const,
    }));
    const sourceFor = vi.fn(async () => null);
    const provider = providerFor(proxyEdit, {
      media: cache({ refresh, sourceFor } as unknown as Partial<ProxyMediaCache>),
    });

    await expect(
      provider.open({ kind: "video", src: "src" }, { forceRefresh: true }),
    ).resolves.toMatchObject({ type: "url", url: "https://signed.test/proxy.mp4" });
    expect(refresh).toHaveBeenCalledWith({ id: "src", src: "src" }, proxy);
    expect(sourceFor).not.toHaveBeenCalled();
  });

  it("取消在途打开不标记代理失败", async () => {
    const onProxyFailure = vi.fn();
    const provider = providerFor(proxyEdit, {
      media: cache({
        sourceFor: vi.fn(async () => null),
      } as unknown as Partial<ProxyMediaCache>),
      onProxyFailure,
    });
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.open({ kind: "video", src: "src" }, { signal: controller.signal }),
    ).rejects.toMatchObject({ reason: "aborted" });
    expect(onProxyFailure).not.toHaveBeenCalled();
  });
});
