// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/canvas/api/file-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/canvas/api/file-api")>()),
  fetchVideoPreviews: vi.fn(),
}));

vi.mock("@/lib/file-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/file-access")>();
  return {
    ...actual,
    resolveMediaUrlWithRetry: vi.fn(),
    credentialsForDelivery: vi.fn(() => "include" as RequestCredentials),
  };
});

import { fetchVideoPreviews } from "@/features/canvas/api/file-api";
import type { FilmstripDecodeSourceSelection } from "@/features/canvas/timeline/editor/filmstrip-proxy-source";
import { TimelineProxySources } from "@/features/canvas/timeline/editor/timeline-proxy-sources";
import { ProxyMediaCache } from "@/features/canvas/timeline/source/proxy-media-cache";
import { clearPageProxies } from "@/features/canvas/timeline/source/proxy-status-page";
import { resolveMediaUrlWithRetry } from "@/lib/file-access";

const fetchMock = vi.mocked(fetchVideoPreviews);
const resolveMock = vi.mocked(resolveMediaUrlWithRetry);

interface MediaStub {
  prepare: ReturnType<typeof vi.fn>;
  drop: ReturnType<typeof vi.fn>;
  cancelLoads: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

/** 测试只关心状态层：共享 Blob 缓存用桩替换，避免真实取址/下载。 */
function mediaStub(): MediaStub {
  return {
    prepare: vi.fn(),
    drop: vi.fn(),
    cancelLoads: vi.fn(),
    dispose: vi.fn(),
  };
}

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

function createStore(media: MediaStub = mediaStub()): TimelineProxySources {
  return new TimelineProxySources({ media: media as unknown as ProxyMediaCache });
}

let sequence = 0;

function sourceKey(): string {
  const hash = (++sequence).toString(16).padStart(64, "0");
  return `01900000-0000-7000-8000-000000000001/${hash.slice(0, 2)}/${hash}`;
}

function response(data: unknown): Response {
  return { ok: true, json: async () => ({ data }) } as unknown as Response;
}

/** 推进状态查询、共享缓存读取与事件通知的微任务链。 */
async function flushAsync(): Promise<void> {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
}

/** 两件均已结算的 ready：就绪缓存命中后不再查询雪碧图状态 */
function proxyReady(url: string) {
  return {
    proxy: { status: "ready", url, duration: 8, width: 480, height: 270, fps: 24 },
    sprite: {
      status: "ready",
      url: "/api/files/_renditions/sprite/01900000-0000-7000-8000-000000000001/ab/x_ffeeddcc.webp",
      count: 8,
      cell_width: 228,
      cell_height: 128,
      columns: 3,
      rows: 3,
      duration: 8,
      fps: 24,
      truncated: false,
      declared_duration: 8,
    },
  };
}

function spriteReady(url: string) {
  return {
    status: "ready" as const,
    url,
    count: 8,
    cell_width: 228,
    cell_height: 128,
    columns: 3,
    rows: 3,
    duration: 8,
    fps: 24,
    truncated: false,
    declared_duration: 8,
  };
}

function proxyPending(retryAfterMs = 1_000) {
  return {
    proxy: { status: "pending", retry_after_ms: retryAfterMs },
    sprite: { status: "pending", retry_after_ms: retryAfterMs },
  };
}

function proxyFailed() {
  return {
    proxy: { status: "failed", error: "video_previews.render_failed", retryable: true },
    sprite: { status: "failed", error: "video_previews.render_failed", retryable: true },
  };
}

const PROXY_DESCRIPTOR = (url: string) => ({
  url,
  duration: 8,
  width: 480,
  height: 270,
  fps: 24,
});

describe("FilmstripProxySources（timeline-proxy-only-editing）", () => {
  beforeEach(() => {
    clearPageProxies();
    fetchMock.mockReset();
    resolveMock.mockReset();
    resolveMock.mockImplementation(async (url) => ({
      url: `https://signed.test${url}`,
      delivery: "signed",
    }));
    vi.useFakeTimers();
  });

  afterEach(() => {
    setVisibility("visible");
    vi.useRealTimers();
  });

  it("初次查询就绪时选择代理；结算前保持占位，组件不得订阅", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = createStore();
    const seen: FilmstripDecodeSourceSelection[] = [];
    store.observe(key, (selection) => seen.push(selection));

    const release = store.retainRequest(key);
    expect(store.selectionOf(key)).toEqual({ source: null, settled: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    expect(seen.at(-1)).toEqual({ source: proxy, settled: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    store.dispose();
  });

  it("代理未就绪时显示占位并继续轮询，就绪后自动切换，不读原源", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock
      .mockResolvedValueOnce(response(proxyPending()))
      .mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = createStore();

    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    // 规则 2 / 5.3：未就绪不结算为原源，消费方显示占位。
    expect(store.selectionOf(key)).toEqual({ source: null, settled: false });
    expect(store.editSourceOf(key)).toEqual({ kind: "unavailable", status: "pending" });

    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    expect(store.editSourceOf(key)).toEqual({
      kind: "proxy",
      proxy: PROXY_DESCRIPTOR(proxy),
    });

    release();
    store.dispose();
  });

  it("服务端失败显示占位，本次挂载不再轮询，也没有原源回退", async () => {
    const key = sourceKey();
    fetchMock.mockResolvedValueOnce(response(proxyFailed()));
    const store = createStore();
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);

    expect(store.selectionOf(key)).toEqual({ source: null, settled: true });
    expect(store.editSourceOf(key)).toEqual({ kind: "unavailable", status: "failed" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    store.dispose();
  });

  it("请求级失败不轮询；全部请求用户离开后再次进入重试一次", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = createStore();

    const first = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.selectionOf(key)).toEqual({ source: null, settled: true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    first();

    const second = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    second();
    store.dispose();
  });

  it("页面会话切换取消在途查询时不得把源判为失败", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${key}`;
    fetchMock.mockImplementationOnce(
      (_key, _retry, signal) =>
        new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    const store = createStore();
    const release = store.retainRequest(key);
    await flushAsync();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.proxyStatusOf(key).status).toBe("unknown");

    // 会话切换清空页面缓存并中止共享查询：取消不是失败，不得显示失败角标。
    clearPageProxies();
    await flushAsync();
    expect(store.proxyStatusOf(key).status).toBe("unknown");
    expect(store.editSourceOf(key)).toEqual({ kind: "unavailable", status: "unknown" });
    expect(store.proxyBadgeOf(key)).toBeNull();
    expect(store.selectionOf(key)).toEqual({ source: null, settled: false });

    // 取消不锁存：下一次持有请求重新查询并正常结算。
    release();
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const releaseAgain = store.retainRequest(key);
    await flushAsync();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    releaseAgain();
    store.dispose();
  });

  it("处理中的在途轮询被取消时回退 unknown 而不是失败", async () => {
    const key = sourceKey();
    fetchMock
      .mockResolvedValueOnce(response(proxyPending()))
      .mockImplementationOnce(
        (_key, _retry, signal) =>
          new Promise<Response>((_resolve, reject) => {
            signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      );
    const store = createStore();
    const release = store.retainRequest(key);
    await flushAsync();
    expect(store.proxyStatusOf(key).status).toBe("pending");
    expect(store.proxyBadgeOf(key)).toBe("processing");

    // 轮询请求在途时页面会话切换：取消不得把处理中判为失败。
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    clearPageProxies();
    await flushAsync();
    expect(store.proxyStatusOf(key).status).toBe("unknown");
    expect(store.proxyBadgeOf(key)).toBeNull();
    release();
    store.dispose();
  });

  it("初次状态查询在途时保持占位，就绪后直接选代理，不先落原源", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    const pending: { resolve: ((value: Response) => void) | null } = { resolve: null };
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        pending.resolve = resolve;
      }),
    );
    const store = createStore();
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(store.selectionOf(key)).toEqual({ source: null, settled: false });

    pending.resolve?.(response(proxyReady(proxy)));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    release();
    store.dispose();
  });

  it("页面会话缓存跨实例复用已就绪代理，且不再请求", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const first = createStore();
    const releaseFirst = first.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.selectionOf(key)).toEqual({ source: proxy, settled: true });
    releaseFirst();
    first.dispose();

    const second = createStore();
    const callsBefore = fetchMock.mock.calls.length;
    expect(second.selectionOf(key)).toEqual({ source: proxy, settled: true });
    const releaseSecond = second.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(callsBefore);
    releaseSecond();
    second.dispose();
  });

  it("只读缓存不发起查询；无页面缓存时返回占位", async () => {
    const key = sourceKey();
    const store = createStore();
    const seen: FilmstripDecodeSourceSelection[] = [];
    expect(store.selectionOf(key)).toEqual({ source: null, settled: false });

    const releaseObserve = store.observe(key, (selection) => seen.push(selection), true);
    expect(seen).toEqual([{ source: null, settled: false }]);

    fetchMock.mockRejectedValueOnce(new Error("network"));
    const releaseRequest = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // 只读消费者不登记请求用户，但会收到状态变化（请求级失败结算为占位）。
    expect(seen.at(-1)).toEqual({ source: null, settled: true });
    releaseRequest();
    // 请求用户全部离开后未结算状态重置为 unknown，只读消费者与状态层保持一致。
    expect(seen.at(-1)).toEqual({ source: null, settled: false });
    releaseObserve();
    store.dispose();
  });

  it("同一源并发请求用户只发起一次状态查询", async () => {
    const key = sourceKey();
    fetchMock.mockResolvedValue(response(proxyPending()));
    const store = createStore();
    const first = store.retainRequest(key);
    const second = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    first();
    second();
    store.dispose();
  });

  it("最后一个请求用户离开后未结算的 pending 状态重置为 unknown 并停止轮询", async () => {
    const key = sourceKey();
    fetchMock.mockResolvedValue(response(proxyPending()));
    const store = createStore();
    const changes = vi.fn();
    const unsubscribe = store.subscribeChanges(changes);
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyStatusOf(key).status).toBe("pending");

    changes.mockClear();
    release();
    // 素材卡读最后一次状态：无人持有后过期 pending 不得继续呈现，且必须通知重绘。
    expect(store.proxyStatusOf(key).status).toBe("unknown");
    expect(changes).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 再次进入立即补查一次。
    const releaseAgain = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    releaseAgain();
    unsubscribe();
    store.dispose();
  });

  it("最后一个请求用户离开后请求级失败重置为 unknown 并通知", async () => {
    const key = sourceKey();
    fetchMock.mockRejectedValueOnce(new Error("network"));
    const store = createStore();
    const changes = vi.fn();
    const unsubscribe = store.subscribeChanges(changes);
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyStatusOf(key).status).toBe("request-failed");

    changes.mockClear();
    release();
    expect(store.proxyStatusOf(key).status).toBe("unknown");
    expect(changes).toHaveBeenCalled();
    unsubscribe();
    store.dispose();
  });

  it("状态请求结算前释放时，迟到结果不得回写状态或再次预热", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    const media = mediaStub();
    const store = createStore(media);
    // 先建立 entry（此时无页面缓存，不发起查询）。
    const releaseObserve = store.observe(key, () => undefined);

    // 另一个实例完成查询，只写页面级 ready 缓存。
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const other = createStore();
    const releaseOther = other.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    releaseOther();
    other.dispose();

    const versionBefore = store.getChangeVersion();
    const release = store.retainRequest(key);
    // 页面缓存命中使查询立即结算；同一 tick 内释放，结算结果必须作废。
    release();
    await vi.advanceTimersByTimeAsync(0);

    expect(store.getChangeVersion()).toBe(versionBefore);
    // 只有进入请求用户时的预热；迟到的 ready 不得再次触发缓存读取。
    expect(media.prepare).toHaveBeenCalledTimes(1);

    releaseObserve();
    store.dispose();
  });

  it("角标只映射确认处理中：无人持有后的 pending 不再显示", async () => {
    const key = sourceKey();
    fetchMock.mockResolvedValue(response(proxyPending()));
    const store = createStore();
    // 未查询不显示角标，避免把源码加入时间线的初始状态误标为处理中。
    expect(store.proxyBadgeOf(key)).toBeNull();

    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyBadgeOf(key)).toBe("processing");

    // 片段滚出可视区后状态作废：角标必须随之消失，而不是停留在最后状态。
    release();
    expect(store.proxyBadgeOf(key)).toBeNull();

    // 就绪与手动降级各有自己的角标口径。
    const readyKey = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const releaseReady = store.retainRequest(readyKey);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyBadgeOf(readyKey)).toBeNull();
    store.degradeToOriginal(readyKey);
    expect(store.proxyBadgeOf(readyKey)).toBe("manual-original");
    store.restoreProxy(readyKey);
    expect(store.proxyBadgeOf(readyKey)).toBeNull();
    releaseReady();

    store.dispose();
  });

  it("角标在服务端失败与请求级失败时提示，请求级失败在无人持有后作废", async () => {
    const failedKey = sourceKey();
    fetchMock.mockResolvedValueOnce(response(proxyFailed()));
    const store = createStore();
    const releaseFailed = store.retainRequest(failedKey);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyBadgeOf(failedKey)).toBe("failed");
    releaseFailed();
    // 服务端失败是终态：离开视野后仍保留失败提示，供素材卡手动重试/降级。
    expect(store.proxyBadgeOf(failedKey)).toBe("failed");

    const requestFailedKey = sourceKey();
    fetchMock.mockRejectedValueOnce(new Error("network"));
    const releaseRequestFailed = store.retainRequest(requestFailedKey);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyBadgeOf(requestFailedKey)).toBe("failed");
    releaseRequestFailed();
    expect(store.proxyBadgeOf(requestFailedKey)).toBeNull();

    store.dispose();
  });

  it("预览请求窗口与胶片条共享同一状态查询，预览只读状态不等待", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = createStore();
    const releaseFilmstrip = store.retainRequest(key);
    const releasePreview = store.retainPreviewRequest(key);

    // 预览首帧不等待：查询未完成前状态保持 unknown。
    expect(store.proxyStatusOf(key)).toEqual({ status: "unknown", proxy: null });
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.proxyStatusOf(key)).toEqual({
      status: "ready",
      proxy: PROXY_DESCRIPTOR(proxy),
    });
    releasePreview();
    releaseFilmstrip();
    store.dispose();
  });

  it("预览单独持有请求时继续轮询，并在失败后回退 failed", async () => {
    const key = sourceKey();
    fetchMock
      .mockResolvedValueOnce(response(proxyPending()))
      .mockResolvedValueOnce(response(proxyFailed()));
    const store = createStore();
    const releaseFilmstrip = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    releaseFilmstrip();

    const releasePreview = store.retainPreviewRequest(key);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.proxyStatusOf(key)).toEqual({ status: "failed", proxy: null });
    releasePreview();
    store.dispose();
  });

  it("播放请求窗口与预览窗口分开持有，同一查询链只发起一次请求", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = createStore();
    const releasePreview = store.retainPreviewRequest(key);
    const releasePlayback = store.retainPlaybackRequest(key);
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.proxyStatusOf(key).status).toBe("ready");
    releasePreview();
    // 播放窗口仍在：状态与请求用户保持。
    expect(store.proxyStatusOf(key).status).toBe("ready");
    releasePlayback();
    store.dispose();
  });

  it("代理源解码失败显示占位、删除 Blob 与页面缓存，不回退原源", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const media = mediaStub();
    const store = createStore(media);
    const releaseRequest = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });

    store.reportSourceFailure(proxy);
    expect(store.selectionOf(key)).toEqual({ source: null, settled: true });
    expect(store.editSourceOf(key)).toEqual({ kind: "unavailable", status: "failed" });
    // 规则 3.4：删除该源 Blob/URL 句柄，避免失败代理继续占用内存
    expect(media.drop).toHaveBeenCalledWith(
      expect.objectContaining({ url: proxy }),
    );

    releaseRequest();
    store.dispose();

    // 页面缓存已删除：新实例重新进入时不再直接选择代理，也不选原源。
    const next = createStore();
    expect(next.selectionOf(key)).toEqual({ source: null, settled: false });
    next.dispose();
  });

  it("手动降级后统一使用原源并释放 Blob，切回代理复用已就绪描述", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const media = mediaStub();
    const store = createStore(media);
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);

    store.degradeToOriginal(key);
    expect(store.selectionOf(key)).toEqual({ source: key, settled: true });
    expect(store.editSourceOf(key)).toEqual({ kind: "original" });
    // 规则 7.4：手动降级切换释放该源的代理 Blob/句柄。
    expect(media.drop).toHaveBeenCalledWith(PROXY_DESCRIPTOR(proxy));
    media.prepare.mockClear();

    store.restoreProxy(key);
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    expect(store.editSourceOf(key)).toEqual({
      kind: "proxy",
      proxy: PROXY_DESCRIPTOR(proxy),
    });
    // 描述仍就绪：不重复查询状态，只重新预热 Blob。
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(media.prepare).toHaveBeenCalledWith(
      { id: key, src: key },
      PROXY_DESCRIPTOR(proxy),
    );
    release();
    store.dispose();
  });

  it("用户手动重试以 retry:true 重新登记，失败后不自动重试", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyFailed()));
    const store = createStore();
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyStatusOf(key).status).toBe("failed");

    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    store.retry(key);
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenLastCalledWith(key, true, expect.anything());
    expect(store.proxyStatusOf(key)).toEqual({
      status: "ready",
      proxy: PROXY_DESCRIPTOR(proxy),
    });
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    release();
    store.dispose();
  });

  it("代理就绪时把短代理预热交给共享 Blob 缓存", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const media = mediaStub();
    const store = createStore(media);
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);

    expect(media.prepare).toHaveBeenCalledWith(
      { id: key, src: key },
      PROXY_DESCRIPTOR(proxy),
    );
    release();
    store.dispose();
    expect(media.dispose).toHaveBeenCalledTimes(1);
  });

  it("页面会话已就绪代理在新建 entry 时预热共享 Blob", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const first = createStore();
    const releaseFirst = first.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    releaseFirst();
    first.dispose();

    const media = mediaStub();
    const second = createStore(media);
    const releaseSecond = second.retainRequest(key);
    expect(media.prepare).toHaveBeenCalledWith(
      { id: key, src: key },
      expect.objectContaining({ url: proxy }),
    );
    releaseSecond();
    second.dispose();
  });

  it("挂载时页面已隐藏：不发起状态查询与预热，恢复可见后查询一次", async () => {
    setVisibility("hidden");
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const media = mediaStub();
    const store = createStore(media);
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(media.prepare).not.toHaveBeenCalled();

    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.proxyStatusOf(key).status).toBe("ready");

    release();
    store.dispose();
  });

  it("页面隐藏中止状态请求与整包读取，恢复后重新查询", async () => {
    const key = sourceKey();
    const media = mediaStub();
    const store = createStore(media);
    let aborted = 0;
    fetchMock.mockImplementation((_src, _force, signal) => (
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          aborted += 1;
          reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      })
    ));
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    setVisibility("hidden");
    expect(aborted).toBe(1);
    expect(media.cancelLoads).toHaveBeenCalledTimes(1);

    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    release();
    store.dispose();
  });

  it("页面隐藏与恢复不重试本次挂载已失败的源", async () => {
    const key = sourceKey();
    const media = mediaStub();
    const store = createStore(media);
    fetchMock.mockResolvedValueOnce(response(proxyFailed()));
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyStatusOf(key).status).toBe("failed");

    setVisibility("hidden");
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.proxyStatusOf(key).status).toBe("failed");
    release();
    store.dispose();
  });

  it("短代理整包预取失败回退 Range，不把源标记失败；真实读取失败仍由消费方上报", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
    const store = new TimelineProxySources({
      media: new ProxyMediaCache({ fetcher }),
    });
    const release = store.retainRequest(key);
    await flushAsync();
    expect(store.proxyStatusOf(key).status).toBe("ready");
    expect(fetcher).toHaveBeenCalledTimes(1);

    // 失败的只是整包预取优化：状态、编辑源与选择保持就绪，实际读取走 Range。
    expect(store.proxyStatusOf(key)).toEqual({
      status: "ready",
      proxy: PROXY_DESCRIPTOR(proxy),
    });
    expect(store.editSourceOf(key)).toEqual({
      kind: "proxy",
      proxy: PROXY_DESCRIPTOR(proxy),
    });
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    const resolved = await store.media.sourceFor(
      { id: key, src: key },
      PROXY_DESCRIPTOR(proxy),
    );
    expect(resolved?.type).toBe("url");

    // 只有实际读取/解码失败才上报源失败；手动重试从状态层重新开始。
    store.reportSourceFailure(proxy);
    expect(store.proxyStatusOf(key)).toEqual({ status: "failed", proxy: null });
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    store.retry(key);
    await flushAsync();
    expect(store.proxyStatusOf(key)).toEqual({
      status: "ready",
      proxy: PROXY_DESCRIPTOR(proxy),
    });
    release();
    store.dispose();
  });

  it("运行时上报源失败后，状态快照与编辑源一致按失败返回", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const media = mediaStub();
    const store = createStore(media);
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.proxyStatusOf(key).status).toBe("ready");

    store.reportSourceFailure(proxy);
    expect(store.proxyStatusOf(key)).toEqual({ status: "failed", proxy: null });
    expect(store.editSourceOf(key)).toEqual({ kind: "unavailable", status: "failed" });
    release();
    store.dispose();
  });

  it("代理就绪但雪碧图未结算时继续轮询，就绪后暴露描述与结算状态", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    const spriteUrl = "/api/files/_renditions/sprite/01900000-0000-7000-8000-000000000001/ab/x_ffeeddcc.webp";
    fetchMock
      .mockResolvedValueOnce(response({
        proxy: { status: "ready", url: proxy, duration: 8, width: 480, height: 270, fps: 24 },
        sprite: { status: "pending", retry_after_ms: 250 },
      }))
      .mockResolvedValueOnce(response({
        proxy: { status: "ready", url: proxy, duration: 8, width: 480, height: 270, fps: 24 },
        sprite: spriteReady(spriteUrl),
      }));
    const store = createStore();
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);

    // 代理可编辑，雪碧图仍在生成：胶片条据此显示代理解码回退
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    expect(store.spriteStatusOf(key)).toBe("pending");
    expect(store.spriteOf(key)).toBeNull();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.spriteStatusOf(key)).toBe("ready");
    expect(store.spriteOf(key)).toMatchObject({
      url: spriteUrl,
      count: 8,
      columns: 3,
      rows: 3,
    });
    release();
    store.dispose();
  });

  it("雪碧图失败按终态停止轮询，代理与编辑源保持可用", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock
      .mockResolvedValueOnce(response({
        proxy: { status: "ready", url: proxy, duration: 8, width: 480, height: 270, fps: 24 },
        sprite: { status: "pending", retry_after_ms: 250 },
      }))
      .mockResolvedValueOnce(response({
        proxy: { status: "ready", url: proxy, duration: 8, width: 480, height: 270, fps: 24 },
        sprite: { status: "failed", error: "video_previews.render_failed", retryable: true },
      }));
    const store = createStore();
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.spriteStatusOf(key)).toBe("failed");
    expect(store.spriteOf(key)).toBeNull();
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    release();
    store.dispose();
  });
});
