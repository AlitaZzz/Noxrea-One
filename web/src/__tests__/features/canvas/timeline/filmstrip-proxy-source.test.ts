// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/canvas/api/file-api", () => ({
  fetchVideoPreviews: vi.fn(),
}));

import { fetchVideoPreviews } from "@/features/canvas/api/file-api";
import type { FilmstripDecodeSourceSelection } from "@/features/canvas/timeline/editor/filmstrip-proxy-source";
import { TimelineProxySources } from "@/features/canvas/timeline/editor/timeline-proxy-sources";

const fetchMock = vi.mocked(fetchVideoPreviews);

let sequence = 0;

function sourceKey(): string {
  const hash = (++sequence).toString(16).padStart(64, "0");
  return `1/${hash.slice(0, 2)}/${hash}`;
}

function response(data: unknown): Response {
  return { ok: true, json: async () => ({ data }) } as unknown as Response;
}

function proxyReady(url: string) {
  return {
    proxy: { status: "ready", url, duration: 8, width: 480, height: 270, fps: 24 },
    sprite: { status: "pending", retry_after_ms: 1_500 },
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

describe("FilmstripProxySources（10.15.3.6）", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("初次查询就绪时选择代理；结算前保持未结算，组件不得订阅", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = new TimelineProxySources();
    const seen: FilmstripDecodeSourceSelection[] = [];
    store.observe(key, false, (selection) => seen.push(selection));

    const release = store.retainRequest(key);
    expect(store.selectionOf(key, false)).toEqual({ src: null, settled: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(store.selectionOf(key, false)).toEqual({ src: proxy, settled: true });
    expect(seen.at(-1)).toEqual({ src: proxy, settled: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    store.dispose();
  });

  it("未就绪按原源结算；订阅存续期间就绪不切换，全部退出后下一次进入选代理", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock
      .mockResolvedValueOnce(response(proxyPending()))
      .mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = new TimelineProxySources();

    const releaseRequest = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.selectionOf(key, false)).toEqual({ src: key, settled: true });

    const releaseSource = store.retainSource(key);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // 解码订阅存续：即使代理已就绪也不换代
    expect(store.selectionOf(key, false)).toEqual({ src: key, settled: true });

    releaseSource();
    expect(store.selectionOf(key, false)).toEqual({ src: proxy, settled: true });

    releaseRequest();
    store.dispose();
  });

  it("服务端失败按原源结算，本次挂载不再轮询", async () => {
    const key = sourceKey();
    fetchMock.mockResolvedValueOnce(response(proxyFailed()));
    const store = new TimelineProxySources();
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);

    expect(store.selectionOf(key, false)).toEqual({ src: key, settled: true });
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
    const store = new TimelineProxySources();

    const first = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.selectionOf(key, false)).toEqual({ src: key, settled: true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    first();

    const second = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.selectionOf(key, false)).toEqual({ src: proxy, settled: true });
    second();
    store.dispose();
  });

  it("初次状态查询 300ms 未结算时按原源建立订阅", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    const pending: { resolve: ((value: Response) => void) | null } = { resolve: null };
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        pending.resolve = resolve;
      }),
    );
    const store = new TimelineProxySources();
    const release = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(299);
    expect(store.selectionOf(key, false)).toEqual({ src: null, settled: false });

    await vi.advanceTimersByTimeAsync(1);
    expect(store.selectionOf(key, false)).toEqual({ src: key, settled: true });

    // 尚无订阅占用该源：迟到的就绪结果可以升级为代理
    pending.resolve?.(response(proxyReady(proxy)));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.selectionOf(key, false)).toEqual({ src: proxy, settled: true });
    release();
    store.dispose();
  });

  it("页面会话缓存跨实例复用已就绪代理，且不再请求", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const first = new TimelineProxySources();
    const releaseFirst = first.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.selectionOf(key, false)).toEqual({ src: proxy, settled: true });
    releaseFirst();
    first.dispose();

    const second = new TimelineProxySources();
    const callsBefore = fetchMock.mock.calls.length;
    expect(second.selectionOf(key, false)).toEqual({ src: proxy, settled: true });
    const releaseSecond = second.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(callsBefore);
    releaseSecond();
    second.dispose();
  });

  it("只读缓存不发起查询；无页面缓存时立即按原源结算", async () => {
    const key = sourceKey();
    const store = new TimelineProxySources();
    expect(store.selectionOf(key, true)).toEqual({ src: key, settled: true });

    const releaseSource = store.retainSource(key);
    const releaseRequest = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    // 普通片段仍等待初次查询；只读消费者不改变这一状态
    expect(store.selectionOf(key, true)).toEqual({ src: key, settled: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    releaseRequest();
    releaseSource();
    store.dispose();
  });

  it("同一源并发请求用户只发起一次状态查询", async () => {
    const key = sourceKey();
    fetchMock.mockResolvedValue(response(proxyPending()));
    const store = new TimelineProxySources();
    const first = store.retainRequest(key);
    const second = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    first();
    second();
    store.dispose();
  });

  it("预览请求窗口与胶片条共享同一状态查询，预览只读状态不等待", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = new TimelineProxySources();
    const releaseFilmstrip = store.retainRequest(key);
    const releasePreview = store.retainPreviewRequest(key);

    // 预览首帧不等待：查询未完成前状态保持 unknown。
    expect(store.previewStatusOf(key)).toEqual({ status: "unknown", proxy: null });
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.previewStatusOf(key)).toEqual({
      status: "ready",
      proxy: { url: proxy, duration: 8, width: 480, height: 270, fps: 24 },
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
    const store = new TimelineProxySources();
    const releaseFilmstrip = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    releaseFilmstrip();

    const releasePreview = store.retainPreviewRequest(key);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.previewStatusOf(key)).toEqual({ status: "failed", proxy: null });
    releasePreview();
    store.dispose();
  });

  it("代理源解码失败切回原源、删除页面缓存并在本次挂载内不再选代理", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${sourceKey()}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));
    const store = new TimelineProxySources();
    const releaseRequest = store.retainRequest(key);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.selectionOf(key, false)).toEqual({ src: proxy, settled: true });

    const releaseSource = store.retainSource(key);
    store.reportSourceFailure(proxy);
    expect(store.selectionOf(key, false)).toEqual({ src: key, settled: true });
    releaseSource();
    expect(store.selectionOf(key, false)).toEqual({ src: key, settled: true });

    releaseRequest();
    store.dispose();

    // 页面缓存已删除：新实例重新进入时不再直接选择代理
    const next = new TimelineProxySources();
    expect(next.selectionOf(key, false)).toEqual({ src: null, settled: false });
    next.dispose();
  });
});
