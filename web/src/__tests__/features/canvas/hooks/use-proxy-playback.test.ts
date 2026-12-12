/**
 * 代理播放就绪度（specs/media/media-rendition-pipeline.md 规则 5.1）：
 * 产物状态来自 useVideoPreviews；ready 只代表可下载，换入节点播放器并 canplay
 * 后才解锁 scrub；浏览器解不出来时上报 markFailed("proxy")，不自动重复请求。
 */
// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  VideoPreviewsState,
  VideoProxyPreviewState,
} from "@/features/canvas/hooks/use-video-previews";

const mocks = vi.hoisted(() => ({
  swapVideoSource: vi.fn(),
  isVideoPlaying: vi.fn(() => false),
}));

vi.mock("@/features/canvas/shared/video-playback-registry", () => ({
  swapVideoSource: mocks.swapVideoSource,
  isVideoPlaying: mocks.isVideoPlaying,
}));

import { useProxyPlayback } from "@/features/canvas/hooks/use-proxy-playback";

const NODE = "node-1";

interface SwapOptions {
  resume?: boolean;
  onReady?: (ok: boolean) => void;
}
interface Swap {
  url: string;
  options: SwapOptions;
  cleanup: ReturnType<typeof vi.fn>;
}

let swaps: Swap[] = [];
let retryProxy: ReturnType<typeof vi.fn>;
let markFailed: ReturnType<typeof vi.fn>;

function readyProxy(url = "http://test/proxy.mp4"): VideoProxyPreviewState {
  return { status: "ready", url, duration: 12.5, error: null };
}

function previewsOf(proxy: VideoProxyPreviewState): Pick<
  VideoPreviewsState,
  "proxy" | "retryProxy" | "markFailed"
> {
  return { proxy, retryProxy, markFailed };
}

describe("useProxyPlayback", () => {
  beforeEach(() => {
    retryProxy = vi.fn();
    markFailed = vi.fn();
    mocks.isVideoPlaying.mockReset();
    mocks.isVideoPlaying.mockReturnValue(false);
    mocks.swapVideoSource.mockReset();
    swaps = [];
    mocks.swapVideoSource.mockImplementation((_nodeId: string, url: string, options: SwapOptions) => {
      const entry: Swap = { url, options, cleanup: vi.fn() };
      swaps.push(entry);
      return entry.cleanup;
    });
  });
  afterEach(cleanup);

  it("代理就绪后换入节点播放器；canplay 前不可播放，canplay 后才解锁", () => {
    const { result } = renderHook(() => useProxyPlayback(NODE, previewsOf(readyProxy())));

    expect(mocks.swapVideoSource).toHaveBeenCalledWith(
      NODE,
      "http://test/proxy.mp4",
      expect.any(Object),
    );
    expect(swaps).toHaveLength(1);
    // URL 就绪只代表产物可下载：浏览器未 canplay 前仍不可播放
    expect(result.current.playable).toBe(false);

    act(() => swaps[0].options.onReady?.(true));
    expect(result.current.playable).toBe(true);
  });

  it("待定 / 不可用状态不换源，只保留状态与重试入口", () => {
    const pending = renderHook(() =>
      useProxyPlayback(NODE, previewsOf({ status: "pending", url: null, duration: null, error: null })),
    );
    expect(mocks.swapVideoSource).not.toHaveBeenCalled();
    expect(pending.result.current.playable).toBe(false);
    expect(pending.result.current.retry).toBe(retryProxy);
    pending.unmount();

    const failed = renderHook(() =>
      useProxyPlayback(
        NODE,
        previewsOf({
          status: "failed",
          url: null,
          duration: null,
          error: { code: "video_previews.render_failed", retryable: true, retryAfterSeconds: null, receivedAt: 1 },
        }),
      ),
    );
    expect(mocks.swapVideoSource).not.toHaveBeenCalled();
    expect(failed.result.current.retry).toBe(retryProxy);
  });

  it("换源发生在播放中途时续播，暂停中的换源保持暂停", () => {
    mocks.isVideoPlaying.mockReturnValue(true);
    renderHook(() => useProxyPlayback(NODE, previewsOf(readyProxy())));

    expect(swaps).toHaveLength(1);
    expect(swaps[0].options.resume).toBe(true);
  });

  it("浏览器解不出代理：上报 markFailed，不自动重复请求同一缓存产物", () => {
    const { result, rerender } = renderHook(
      ({ proxy }) => useProxyPlayback(NODE, previewsOf(proxy)),
      { initialProps: { proxy: readyProxy() } },
    );

    act(() => swaps[0].options.onReady?.(false));

    expect(markFailed).toHaveBeenCalledWith("proxy");
    expect(result.current.playable).toBe(false);

    // 父级 useVideoPreviews 收到 markFailed 后把该产物置为 failed：effect 清理
    // 把节点播放器换回原视频，且不得再换入同一条代理
    rerender({
      proxy: {
        status: "failed",
        url: null,
        duration: null,
        error: { code: "video_previews.render_failed", retryable: true, retryAfterSeconds: null, receivedAt: 1 },
      },
    });
    expect(swaps[0].cleanup).toHaveBeenCalled();
    expect(swaps).toHaveLength(1);
  });

  it("代理地址变化后旧缓冲状态失效，新地址 canplay 后才重新可播放", () => {
    const { result, rerender } = renderHook(
      ({ proxy }) => useProxyPlayback(NODE, previewsOf(proxy)),
      { initialProps: { proxy: readyProxy("http://test/old.mp4") } },
    );
    act(() => swaps[0].options.onReady?.(true));
    expect(result.current.playable).toBe(true);

    rerender({ proxy: readyProxy("http://test/new.mp4") });

    expect(swaps[0].cleanup).toHaveBeenCalled();
    expect(swaps).toHaveLength(2);
    expect(swaps[1].url).toBe("http://test/new.mp4");
    expect(result.current.playable).toBe(false);

    act(() => swaps[1].options.onReady?.(true));
    expect(result.current.playable).toBe(true);
  });
});
