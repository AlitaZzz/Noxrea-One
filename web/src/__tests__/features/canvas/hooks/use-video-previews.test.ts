/**
 * 预览产物状态 Hook（specs/media/media-rendition-pipeline.md 规则 5.1）。
 *
 * 回归点：服务端改为异步登记后，前端只读 DB 状态并按 retry_after_ms 轮询；
 * 卸载 / 换源停止轮询但不得取消服务端任务；失败件只有 retryable 才提供重试；
 * 雪碧图失败仍以原视频时长兜底，不回落原视频 scrub。
 */
// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jsonResponse, makeStorageKey } from "@/__tests__/test-utils/storage-fixtures";

const { fetchVideoPreviews, readMediaError, networkError, resolveMediaUrlString } = vi.hoisted(() => ({
  fetchVideoPreviews: vi.fn(),
  readMediaError: vi.fn(),
  networkError: vi.fn(() => ({ code: "network_error", retryAfterSeconds: null, receivedAt: Date.now() })),
  resolveMediaUrlString: vi.fn((url: string) => Promise.resolve(url)),
}));

vi.mock("@/features/canvas/api/file-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/canvas/api/file-api")>()),
  fetchVideoPreviews,
  readMediaError,
  networkError,
}));
vi.mock("@/lib/file-access", () => ({ resolveMediaUrlString }));

import { useVideoPreviews } from "@/features/canvas/hooks/use-video-previews";

const KEY = makeStorageKey("preview", ".mp4");
const NEXT_KEY = makeStorageKey("preview-2", ".mp4");
const PROXY_LOGICAL = "/api/files/_renditions/proxy/01900000-0000-7000-8000-000000000001/ab/x_a1b2c3d4e5f60718.mp4";
const SPRITE_LOGICAL = "/api/files/_renditions/sprite/01900000-0000-7000-8000-000000000001/ab/x_ffeeddccbbaa9988.webp";
const SIGNED = "https://bucket.example/_renditions/proxy/x.mp4?X-Amz-Signature=abc";

const PENDING = { status: "pending", retry_after_ms: 1500 } as const;

const PROXY_READY = {
  status: "ready",
  url: PROXY_LOGICAL,
  duration: 12,
  width: 480,
  height: 270,
  fps: 24,
} as const;

const SPRITE_READY = {
  status: "ready",
  url: SPRITE_LOGICAL,
  count: 8,
  cell_width: 100,
  cell_height: 112,
  columns: 4,
  rows: 2,
  duration: 12,
  fps: 24,
  truncated: false,
  declared_duration: 12,
} as const;

class SizedImage {
  naturalWidth = 400;
  naturalHeight = 224;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = "";
  get src() { return this._src; }
  set src(value: string) {
    this._src = value;
    queueMicrotask(() => this.onload?.());
  }
}

/** jsdom 不触发 video 元数据：给探测元素一个固定 duration，并在设 src 后派发事件 */
function stubVideoProbe(duration: number): void {
  const original = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string, options?: ElementCreationOptions) => {
    const element = original(tag, options);
    if (tag !== "video") return element;
    Object.defineProperty(element, "duration", { configurable: true, value: duration });
    Object.defineProperty(element, "src", {
      configurable: true,
      get: () => "",
      set: () => queueMicrotask(() => element.dispatchEvent(new Event("loadedmetadata"))),
    });
    return element;
  });
}

function resetMocks(): void {
  fetchVideoPreviews.mockReset();
  readMediaError.mockReset();
  resolveMediaUrlString.mockReset();
  resolveMediaUrlString.mockImplementation((url: string) => Promise.resolve(url));
  vi.stubGlobal("Image", SizedImage);
}

describe("useVideoPreviews", () => {
  beforeEach(resetMocks);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("非 key 源不发请求：代理定论为不可用，雪碧图用原视频时长兜底", async () => {
    stubVideoProbe(5);
    const { result } = renderHook(() => useVideoPreviews("https://example.com/a.mp4"));

    await waitFor(() => expect(result.current.sprite.status).toBe("ready"));
    expect(fetchVideoPreviews).not.toHaveBeenCalled();
    expect(result.current.proxy).toMatchObject({ status: "ready", url: null });
    expect(result.current.sprite).toMatchObject({
      duration: 5,
      durationSource: "fallback",
      status: "ready",
      error: null,
    });
  });

  it("pending 按服务端建议间隔轮询，两件就绪后停止；URL 经访问解析层输出", async () => {
    vi.useFakeTimers();
    fetchVideoPreviews
      .mockResolvedValueOnce(jsonResponse({ data: { proxy: PENDING, sprite: PENDING } }))
      .mockResolvedValueOnce(jsonResponse({ data: { proxy: PROXY_READY, sprite: SPRITE_READY } }));
    resolveMediaUrlString.mockResolvedValue(SIGNED);

    const { result } = renderHook(() => useVideoPreviews(KEY));

    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.proxy.status).toBe("pending");
    expect(fetchVideoPreviews).toHaveBeenCalledWith(KEY, false, expect.any(AbortSignal));

    // 1500ms × 1.15 抖动上限 ≈ 1725ms
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

    expect(fetchVideoPreviews).toHaveBeenCalledTimes(2);
    expect(result.current.proxy).toMatchObject({ status: "ready", url: SIGNED, duration: 12 });
    expect(result.current.sprite).toMatchObject({
      status: "ready",
      url: SIGNED,
      spriteWidth: 400,
      spriteHeight: 224,
      count: 8,
      columns: 4,
      rows: 2,
      cellWidth: 100,
      cellHeight: 112,
      displayCount: 8,
      frameWidth: 125,
      duration: 12,
      durationSource: "sprite",
    });

    const calls = fetchVideoPreviews.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetchVideoPreviews).toHaveBeenCalledTimes(calls);
  });

  it("两件均 failed 时停止轮询，并保留服务端 retryable", async () => {
    vi.useFakeTimers();
    fetchVideoPreviews.mockResolvedValue(jsonResponse({
      data: {
        proxy: { status: "failed", error: "video_previews.proxy_failed", retryable: true },
        sprite: { status: "failed", error: "video_previews.metadata_invalid", retryable: false },
      },
    }));

    const { result } = renderHook(() => useVideoPreviews(KEY));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(result.current.proxy.error).toMatchObject({
      code: "video_previews.proxy_failed",
      retryable: true,
    });
    expect(result.current.sprite.error).toMatchObject({
      code: "video_previews.metadata_invalid",
      retryable: false,
    });

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetchVideoPreviews).toHaveBeenCalledTimes(1);
  });

  it("retry 只对失败件发 retry: true，并在新结果返回前保持 pending", async () => {
    fetchVideoPreviews
      .mockResolvedValueOnce(jsonResponse({
        data: {
          proxy: { status: "failed", error: "video_previews.render_timeout", retryable: true },
          sprite: { status: "failed", error: "video_previews.render_failed", retryable: true },
        },
      }))
      .mockResolvedValueOnce(jsonResponse({ data: { proxy: PROXY_READY, sprite: SPRITE_READY } }));

    const { result } = renderHook(() => useVideoPreviews(KEY));
    await waitFor(() => expect(result.current.proxy.status).toBe("failed"));

    act(() => result.current.retry("proxy"));
    expect(result.current.proxy.status).toBe("pending");

    await waitFor(() => expect(result.current.proxy.status).toBe("ready"));
    expect(fetchVideoPreviews).toHaveBeenNthCalledWith(2, KEY, true, expect.any(AbortSignal));
  });

  it("markFailed 把代理钉在失败态，后续轮询不得把它翻回 ready", async () => {
    vi.useFakeTimers();
    fetchVideoPreviews
      .mockResolvedValueOnce(jsonResponse({ data: { proxy: PROXY_READY, sprite: PENDING } }))
      .mockResolvedValueOnce(jsonResponse({ data: { proxy: PROXY_READY, sprite: SPRITE_READY } }));

    const { result } = renderHook(() => useVideoPreviews(KEY));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.proxy.status).toBe("ready");

    act(() => result.current.markFailed("proxy"));
    expect(result.current.proxy.status).toBe("failed");

    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(result.current.proxy.status).toBe("failed");
    expect(result.current.sprite.status).toBe("ready");
  });

  it("卸载停止轮询并中止在途请求，但服务端任务不被取消", async () => {
    vi.useFakeTimers();
    fetchVideoPreviews.mockResolvedValue(jsonResponse({ data: { proxy: PENDING, sprite: PENDING } }));
    const { unmount } = renderHook(() => useVideoPreviews(KEY));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    const signal = fetchVideoPreviews.mock.calls[0][2] as AbortSignal;
    expect(signal.aborted).toBe(false);

    unmount();
    expect(signal.aborted).toBe(true);
    const calls = fetchVideoPreviews.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetchVideoPreviews).toHaveBeenCalledTimes(calls);
  });

  it("换源使旧结果立即失效，并按新键重新请求", async () => {
    fetchVideoPreviews
      .mockResolvedValueOnce(jsonResponse({ data: { proxy: PROXY_READY, sprite: SPRITE_READY } }))
      .mockResolvedValueOnce(jsonResponse({ data: { proxy: PENDING, sprite: PENDING } }));

    const { result, rerender } = renderHook(({ src }) => useVideoPreviews(src), {
      initialProps: { src: KEY },
    });
    await waitFor(() => expect(result.current.proxy.status).toBe("ready"));

    rerender({ src: NEXT_KEY });
    expect(result.current.proxy.status).toBe("pending");
    expect(result.current.sprite.status).toBe("loading");

    await waitFor(() => expect(fetchVideoPreviews).toHaveBeenCalledWith(NEXT_KEY, false, expect.any(AbortSignal)));
  });

  it("响应契约破坏（缺字段）按 metadata_invalid 不可重试失败处理", async () => {
    fetchVideoPreviews.mockResolvedValue(jsonResponse({ data: { proxy: PROXY_READY } }));

    const { result } = renderHook(() => useVideoPreviews(KEY));
    await waitFor(() => expect(result.current.proxy.status).toBe("failed"));
    expect(result.current.proxy.error).toMatchObject({
      code: "video_previews.metadata_invalid",
      retryable: false,
    });
  });

  it("请求级失败映射为可重试错误，且不自动轮询", async () => {
    vi.useFakeTimers();
    fetchVideoPreviews.mockResolvedValue(new Response(null, { status: 503 }));
    readMediaError.mockResolvedValue({ code: "media.busy", retryAfterSeconds: 3, receivedAt: 1 });

    const { result } = renderHook(() => useVideoPreviews(KEY));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(result.current.proxy.status).toBe("failed");
    expect(result.current.proxy.error).toMatchObject({ code: "media.busy", retryable: true });

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetchVideoPreviews).toHaveBeenCalledTimes(1);
  });
});
