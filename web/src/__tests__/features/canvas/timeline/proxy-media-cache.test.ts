// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/file-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/file-access")>();
  return {
    ...actual,
    resolveMediaUrlWithRetry: vi.fn(),
    credentialsForDelivery: vi.fn(() => "include" as RequestCredentials),
  };
});

import { MediaStats } from "@/features/canvas/timeline/frame-service/media-stats";
import {
  PROXY_MEDIA_BLOB_MAX_BYTES,
  PROXY_MEDIA_FULL_MAX_SECONDS,
  ProxyMediaCache,
  type ProxyMediaDescriptor,
  proxyMediaKeyOf,
  proxyMediaVariantOf,
} from "@/features/canvas/timeline/source/proxy-media-cache";
import {
  credentialsForDelivery,
  resolveMediaUrlWithRetry,
} from "@/lib/file-access";

const resolveMock = vi.mocked(resolveMediaUrlWithRetry);
const credentialsMock = vi.mocked(credentialsForDelivery);

const REF = { id: "media-a", src: "01900000-0000-7000-8000-000000000001/aa/file" };
const PROXY_URL = "/api/files/proxy/01900000-0000-7000-8000-000000000001/aa/file?digest=abc";

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function proxyOf(overrides: Partial<ProxyMediaDescriptor> = {}): ProxyMediaDescriptor {
  return {
    url: PROXY_URL,
    duration: 30,
    width: 480,
    height: 270,
    fps: 24,
    ...overrides,
  };
}

function blobResponse(bytes: number, headers: Record<string, string> = {}): Response {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "video/mp4",
      "content-length": String(bytes),
      ...headers,
    },
  });
}

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
}

describe("ProxyMediaCache", () => {
  beforeEach(() => {
    resolveMock.mockReset();
    credentialsMock.mockReset();
    credentialsMock.mockReturnValue("include");
    let salt = 0;
    resolveMock.mockImplementation(async (url) => ({
      url: `https://signed.test${url}?sig=${++salt}`,
      delivery: "signed",
    }));
  });

  afterEach(() => {
    setVisibility("visible");
    vi.restoreAllMocks();
  });

  it("页面隐藏时不启动短代理整包读取，恢复可见后再次 prepare 才读取", async () => {
    const fetcher = vi.fn(async () => blobResponse(16));
    const cache = new ProxyMediaCache({ fetcher });

    setVisibility("hidden");
    cache.prepare(REF, proxyOf());
    await flush();
    expect(fetcher).not.toHaveBeenCalled();

    setVisibility("visible");
    cache.prepare(REF, proxyOf());
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("短代理先返回 Range 描述并在后台整包读取，成功后直接命中 Blob", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn(async () => blobResponse(1024));
    const cache = new ProxyMediaCache({ stats, fetcher });

    const first = await cache.sourceFor(REF, proxyOf());
    expect(first).toMatchObject({
      type: "url",
      id: REF.id,
      src: REF.src,
      version: `${proxyMediaVariantOf(PROXY_URL)}@url-1`,
      profile: "playback",
    });
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.hasBlob(proxyOf())).toBe(true);
    expect(credentialsMock).toHaveBeenCalledWith("signed");

    const second = await cache.sourceFor(REF, proxyOf());
    expect(second?.type).toBe("blob");
    if (second?.type !== "blob") throw new Error("expected blob source");
    expect(second.blob.size).toBe(1024);
    expect(second.version).toBe(proxyMediaVariantOf(PROXY_URL));

    const snapshot = stats.snapshot();
    expect(snapshot["media.proxy.blob.load"]).toBe(1);
    expect(snapshot["media.proxy.blob.hit"]).toBe(1);
    cache.dispose();
  });

  it("长代理只提供 Range 描述，不发起整包读取", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn(async () => blobResponse(1024));
    const cache = new ProxyMediaCache({ stats, fetcher });
    const long = proxyOf({ duration: PROXY_MEDIA_FULL_MAX_SECONDS + 1 });

    const source = await cache.sourceFor(REF, long);
    cache.prepare(REF, long);
    await flush();

    expect(source?.type).toBe("url");
    expect(fetcher).not.toHaveBeenCalled();
    expect(cache.hasBlob(long)).toBe(false);
    cache.dispose();
  });

  it("Content-Length 超限立即转长代理路径，不继续读取", async () => {
    const stats = new MediaStats();
    let bodyRead = false;
    const fetcher = vi.fn(async () => new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(16));
          controller.close();
        },
        pull() {
          bodyRead = true;
        },
      }),
      { headers: { "content-length": String(PROXY_MEDIA_BLOB_MAX_BYTES + 1) } },
    ));
    const cache = new ProxyMediaCache({ stats, fetcher });

    await cache.sourceFor(REF, proxyOf());
    await flush();
    await cache.sourceFor(REF, proxyOf());
    cache.prepare(REF, proxyOf());
    await flush();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(bodyRead).toBe(false);
    expect(stats.snapshot()["media.proxy.blob.overLimit"]).toBe(1);
    cache.dispose();
  });

  it("流式读取超过上限时中止并转长代理，不写入缓存", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn(async () => new Response(
      new Uint8Array(PROXY_MEDIA_BLOB_MAX_BYTES + 1),
      { headers: { "content-type": "video/mp4" } },
    ));
    const cache = new ProxyMediaCache({ stats, fetcher });

    await cache.sourceFor(REF, proxyOf());
    await flush();
    const source = await cache.sourceFor(REF, proxyOf());
    expect(source?.type).toBe("url");
    expect(stats.snapshot()["media.proxy.blob.overLimit"]).toBe(1);
    cache.dispose();
  });

  it("整包读取地址解析失败后本次挂载不再整包读取，改走调用方的 Range 解析", async () => {
    const stats = new MediaStats();
    resolveMock.mockRejectedValue(new Error("expired"));
    const fetcher = vi.fn(async () => blobResponse(16));
    const cache = new ProxyMediaCache({ stats, fetcher });

    await expect(cache.sourceFor(REF, proxyOf())).resolves.toBeNull();
    await flush();
    await expect(cache.sourceFor(REF, proxyOf())).resolves.toBeNull();
    await flush();

    expect(cache.hasBlob(proxyOf())).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    expect(stats.snapshot()["media.proxy.blob.loadFailed"]).toBe(1);
    cache.dispose();
  });

  it("整包读取非 2xx 时回退 Range，不把代理源判为失败", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
    const cache = new ProxyMediaCache({ stats, fetcher });

    const first = await cache.sourceFor(REF, proxyOf());
    expect(first?.type).toBe("url");
    await flush();
    expect(cache.hasBlob(proxyOf())).toBe(false);

    const second = await cache.sourceFor(REF, proxyOf());
    expect(second?.type).toBe("url");
    if (second?.type !== "url") throw new Error("expected url source");

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(stats.snapshot()["media.proxy.blob.loadFailed"]).toBe(1);
    cache.dispose();
  });

  it("源集合变化释放 Blob，再次使用重新读取", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn(async () => blobResponse(1024));
    const cache = new ProxyMediaCache({ stats, fetcher });

    await cache.sourceFor(REF, proxyOf());
    await flush();
    expect((await cache.sourceFor(REF, proxyOf()))?.type).toBe("blob");

    cache.retainSources(new Set());
    expect(stats.snapshot()["media.proxy.blob.bytes"]).toBe(0);
    await cache.sourceFor(REF, proxyOf());
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(2);
    cache.dispose();
  });

  it("按条目上限淘汰最久未用源，pin 住的条目不淘汰", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn(async () => blobResponse(1024));
    const cache = new ProxyMediaCache({ stats, fetcher, maxEntries: 1 });
    const first = proxyOf();
    const second = proxyOf({ url: "/api/files/proxy/01900000-0000-7000-8000-000000000001/bb/file?digest=def" });
    const third = proxyOf({ url: "/api/files/proxy/01900000-0000-7000-8000-000000000001/cc/file?digest=ghi" });

    await cache.sourceFor(REF, first);
    await flush();
    cache.pin(first);
    await cache.sourceFor(REF, second);
    await flush();

    // pin 住的第一条不会被第二条挤出
    expect((await cache.sourceFor(REF, first))?.type).toBe("blob");
    cache.unpin(first);
    await cache.sourceFor(REF, third);
    await flush();
    // 解除 pin 后按 LRU 淘汰第一条
    expect((await cache.sourceFor(REF, first))?.type).toBe("url");
    cache.dispose();
  });

  it("取消在途读取后状态复位，下一次定位可重新发起", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => (
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      })
    ));
    const cache = new ProxyMediaCache({ stats, fetcher });

    await cache.sourceFor(REF, proxyOf());
    cache.cancelLoads();
    await flush();
    await cache.sourceFor(REF, proxyOf());
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(2);
    cache.dispose();
  });

  it("整包读取遇 401 时强制重描述一次并重试，成功后写入 Blob", async () => {
    const stats = new MediaStats();
    resolveMock.mockImplementation(async (url, options) => ({
      url: `https://signed.test${url}?sig=${options?.forceRefresh ? "refreshed" : "initial"}`,
      delivery: "signed",
    }));
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(blobResponse(256));
    const cache = new ProxyMediaCache({ stats, fetcher });

    await cache.sourceFor(REF, proxyOf());
    await flush();

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]![0]).toContain("sig=refreshed");
    expect(resolveMock).toHaveBeenLastCalledWith(
      PROXY_URL,
      expect.objectContaining({ forceRefresh: true }),
    );
    expect(cache.hasBlob(proxyOf())).toBe(true);
    expect(stats.snapshot()["source.authRefresh"]).toBe(1);
    expect(stats.snapshot()["source.authRefreshFail"]).toBeUndefined();
    cache.dispose();
  });

  it("重描述后仍返回 401：整包预取放弃并回退 Range，源仍可用", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn(async () => new Response(null, { status: 401 }));
    const cache = new ProxyMediaCache({ stats, fetcher });

    await cache.sourceFor(REF, proxyOf());
    await flush();

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(cache.hasBlob(proxyOf())).toBe(false);
    expect(stats.snapshot()["source.authRefresh"]).toBe(1);
    expect(stats.snapshot()["source.authRefreshFail"]).toBe(1);
    expect(stats.snapshot()["media.proxy.blob.loadFailed"]).toBe(1);
    // 失败的是整包预取，不是源：后续选择仍返回 Range 描述，由实际读取方判定失败。
    const source = await cache.sourceFor(REF, proxyOf());
    expect(source?.type).toBe("url");
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(2);
    cache.dispose();
  });

  it("dispose 释放已就绪 Blob 与字节统计", async () => {
    const stats = new MediaStats();
    const fetcher = vi.fn(async () => blobResponse(512));
    const cache = new ProxyMediaCache({ stats, fetcher });

    await cache.sourceFor(REF, proxyOf());
    await flush();
    cache.pin(proxyOf());
    expect(cache.hasBlob(proxyOf())).toBe(true);

    cache.dispose();

    expect(cache.blobFor(PROXY_URL)).toBeNull();
    expect(cache.hasBlob(proxyOf())).toBe(false);
    expect(stats.snapshot()["media.proxy.blob.bytes"]).toBe(0);
    await expect(cache.sourceFor(REF, proxyOf())).resolves.toBeNull();
  });

  it("dispose 中止在途整包读取", async () => {
    let aborted = false;
    const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => (
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      })
    ));
    const cache = new ProxyMediaCache({ fetcher });

    await cache.sourceFor(REF, proxyOf());
    cache.dispose();
    await flush();

    expect(aborted).toBe(true);
  });

  it("refresh 强制重新解析地址并返回新的签名代次", async () => {
    const stats = new MediaStats();
    const cache = new ProxyMediaCache({ stats, fetcher: vi.fn(async () => blobResponse(8)) });
    const proxy = proxyOf({ duration: 300 });

    const first = await cache.sourceFor(REF, proxy);
    const refreshed = await cache.refresh(REF, proxy);

    expect(first?.version).toBe(`${proxyMediaVariantOf(proxy.url)}@url-1`);
    expect(refreshed?.version).toBe(`${proxyMediaVariantOf(proxy.url)}@url-2`);
    expect(resolveMock).toHaveBeenLastCalledWith(
      proxy.url,
      expect.objectContaining({ forceRefresh: true }),
    );
    cache.dispose();
  });

  it("blobFor 只在整包读取完成后返回共享 Blob，查询本身不取址", async () => {
    const fetcher = vi.fn(async () => blobResponse(512));
    const cache = new ProxyMediaCache({ fetcher });

    expect(cache.blobFor(PROXY_URL)).toBeNull();
    await cache.sourceFor(REF, proxyOf());
    // 整包读取仍在后台，查询不得阻塞或返回未完成数据
    expect(cache.blobFor(PROXY_URL)).toBeNull();
    await flush();

    expect(cache.blobFor(PROXY_URL)?.size).toBe(512);
    expect(resolveMock).toHaveBeenCalledTimes(1);
    expect(cache.blobFor("/api/files/proxy/01900000-0000-7000-8000-000000000001/zz/unknown")).toBeNull();
    expect(resolveMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("会话切换中止在途描述时在新作用域重新描述，不把取消当成源失败", async () => {
    const stats = new MediaStats();
    const long = proxyOf({ duration: PROXY_MEDIA_FULL_MAX_SECONDS + 1 });
    resolveMock
      .mockRejectedValueOnce(new DOMException("File access request cancelled", "AbortError"))
      .mockResolvedValueOnce({ url: "https://signed.test/retry", delivery: "signed" });
    const cache = new ProxyMediaCache({ stats, fetcher: vi.fn(async () => blobResponse(8)) });

    const source = await cache.sourceFor(REF, long);

    expect(source).toMatchObject({ type: "url", url: "https://signed.test/retry" });
    expect(resolveMock).toHaveBeenCalledTimes(2);
    expect(resolveMock.mock.calls[1]?.[1]).toMatchObject({ forceRefresh: true });
    expect(stats.snapshot()["source.sessionRetry"]).toBe(1);
    cache.dispose();
  });

  it("描述取消重试一次后仍中止时返回 null，不无限重试", async () => {
    const stats = new MediaStats();
    const long = proxyOf({ duration: PROXY_MEDIA_FULL_MAX_SECONDS + 1 });
    resolveMock.mockRejectedValue(new DOMException("File access request cancelled", "AbortError"));
    const cache = new ProxyMediaCache({ stats, fetcher: vi.fn(async () => blobResponse(8)) });

    await expect(cache.sourceFor(REF, long)).resolves.toBeNull();

    expect(resolveMock).toHaveBeenCalledTimes(2);
    expect(stats.snapshot()["source.sessionRetry"]).toBe(1);
    cache.dispose();
  });

  it("调用方中止只结束本次等待，共享描述继续完成供其它消费方复用", async () => {
    const stats = new MediaStats();
    const long = proxyOf({ duration: PROXY_MEDIA_FULL_MAX_SECONDS + 1 });
    let finish!: (value: { url: string; delivery: "signed" }) => void;
    resolveMock.mockImplementationOnce(() => new Promise((resolve) => {
      finish = resolve;
    }));
    const cache = new ProxyMediaCache({ stats, fetcher: vi.fn(async () => blobResponse(8)) });
    const controller = new AbortController();

    const pending = cache.sourceFor(REF, long, controller.signal);
    expect(resolveMock).toHaveBeenCalledTimes(1);
    controller.abort();
    await expect(pending).resolves.toBeNull();

    finish({ url: "https://signed.test/shared", delivery: "signed" });
    const source = await cache.sourceFor(REF, long);

    expect(source).toMatchObject({ type: "url", url: "https://signed.test/shared" });
    expect(resolveMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("整包预取被取消不波及共享描述，其它消费方仍能解析同一代理", async () => {
    const stats = new MediaStats();
    let finish!: (value: { url: string; delivery: "signed" }) => void;
    resolveMock.mockImplementationOnce((_url, options) => new Promise((resolve, reject) => {
      options?.signal?.addEventListener("abort", () => {
        reject(new DOMException("File access request cancelled", "AbortError"));
      }, { once: true });
      finish = resolve;
    }));
    const cache = new ProxyMediaCache({ stats, fetcher: vi.fn(async () => blobResponse(8)) });

    cache.prepare(REF, proxyOf());
    cache.cancelLoads();
    const pending = cache.sourceFor(REF, proxyOf());
    finish({ url: "https://signed.test/shared", delivery: "signed" });
    const source = await pending;

    expect(source).toMatchObject({ type: "url", url: "https://signed.test/shared" });
    expect(resolveMock).toHaveBeenCalledTimes(1);
    expect(stats.snapshot()["source.sessionRetry"]).toBeUndefined();
    cache.dispose();
  });

  it("代理逻辑键去掉签名参数，变体身份保持稳定", () => {
    expect(proxyMediaKeyOf(`${PROXY_URL}&sig=1#x`)).toBe(proxyMediaKeyOf(`${PROXY_URL}&sig=2`));
    expect(proxyMediaVariantOf(`${PROXY_URL}&sig=1`)).toBe(
      proxyMediaVariantOf(PROXY_URL),
    );
  });
});
