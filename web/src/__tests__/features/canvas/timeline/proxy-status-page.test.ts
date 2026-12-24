// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/canvas/api/file-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/canvas/api/file-api")>()),
  fetchVideoPreviews: vi.fn(),
}));

import { fetchVideoPreviews } from "@/features/canvas/api/file-api";
import { DEFAULT_TIMELINE_BLEND_MODE } from "@/features/canvas/timeline/blend-mode";
import { TimelineProxySources } from "@/features/canvas/timeline/editor/timeline-proxy-sources";
import {
  createTimelineClipTransform,
  TIMELINE_SCHEMA_VERSION,
  TIMELINE_TICKS_PER_SECOND,
  type TimelineNodeData,
  type TimelineVisualClip,
} from "@/features/canvas/timeline/model";
import type { ProxyMediaCache } from "@/features/canvas/timeline/source/proxy-media-cache";
import {
  clearPageProxies,
  firstScreenVideoSourceKeys,
  pageReadyProxy,
  prefetchProxyStatuses,
  requestPageProxyStatus,
  retryPageProxyStatus,
} from "@/features/canvas/timeline/source/proxy-status-page";

const fetchMock = vi.mocked(fetchVideoPreviews);

function sourceKey(): string {
  return `01900000-0000-7000-8000-000000000001/ab/${Math.random().toString(16).slice(2).padStart(64, "0")}`;
}

function response(data: unknown): Response {
  return { ok: true, json: async () => ({ data }) } as unknown as Response;
}

/** 两件均已结算的 ready：页面缓存命中后不再查询状态 */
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

function createStore(): TimelineProxySources {
  const media = {
    prepare: vi.fn(),
    drop: vi.fn(),
    cancelLoads: vi.fn(),
    dispose: vi.fn(),
  };
  return new TimelineProxySources({ media: media as unknown as ProxyMediaCache });
}

function videoSource(id: string) {
  return {
    id,
    src: `01900000-0000-7000-8000-000000000001/ab/${id}.mp4`,
    label: id,
    kind: "video" as const,
    duration: 20,
    hasAudio: true,
    channels: 2 as const,
    width: 1280,
    height: 720,
  };
}

function visualClip(id: string, sourceId: string, start: number): TimelineVisualClip {
  return {
    id,
    sourceId,
    in: 0,
    out: 20,
    start,
    volume: 0,
    transform: createTimelineClipTransform(),
    opacity: 1,
    blendMode: DEFAULT_TIMELINE_BLEND_MODE,
  };
}

describe("页面级代理状态预取（timeline-proxy-first-media 规则 3.9）", () => {
  beforeEach(() => {
    clearPageProxies();
    fetchMock.mockReset();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  });

  it("预取就绪结果进入页面缓存，编辑器打开时直接选代理且不重复请求", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${key}`;
    fetchMock.mockResolvedValueOnce(response(proxyReady(proxy)));

    prefetchProxyStatuses([key]);
    await vi.waitFor(() => expect(pageReadyProxy(key)).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const store = createStore();
    expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true });
    const release = store.retainRequest(key);
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    store.dispose();
  });

  it("页面缓存只有代理就绪、雪碧图未结算时继续查询同一接口", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${key}`;
    const spriteUrl = "/api/files/_renditions/sprite/01900000-0000-7000-8000-000000000001/ab/x_ffeeddcc.webp";
    fetchMock
      .mockResolvedValueOnce(response({
        proxy: { status: "ready", url: proxy, duration: 8, width: 480, height: 270, fps: 24 },
        sprite: { status: "pending", retry_after_ms: 250 },
      }))
      .mockResolvedValueOnce(response({
        proxy: { status: "ready", url: proxy, duration: 8, width: 480, height: 270, fps: 24 },
        sprite: {
          status: "ready",
          url: spriteUrl,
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
      }));

    prefetchProxyStatuses([key]);
    await vi.waitFor(() => expect(pageReadyProxy(key)).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const store = createStore();
    const release = store.retainRequest(key);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(store.spriteStatusOf(key)).toBe("ready"));
    expect(store.spriteOf(key)).toMatchObject({ url: spriteUrl, columns: 3, rows: 3 });
    release();
    store.dispose();
  });

  it("编辑器打开时加入预取在途请求，不重复 POST", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${key}`;
    const pending: { resolve: ((value: Response) => void) | null } = { resolve: null };
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        pending.resolve = resolve;
      }),
    );

    prefetchProxyStatuses([key]);
    const store = createStore();
    const release = store.retainRequest(key);
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.selectionOf(key)).toEqual({ source: null, settled: false });

    pending.resolve?.(response(proxyReady(proxy)));
    await vi.waitFor(() =>
      expect(store.selectionOf(key)).toEqual({ source: proxy, settled: true }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    store.dispose();
  });

  it("手动重试中止同源在途查询时，旧订阅方结算为取消而不是请求失败", async () => {
    const key = sourceKey();
    const proxy = `/api/files/${key}`;
    fetchMock
      .mockImplementationOnce(
        (_key, _retry, signal) =>
          new Promise<Response>((_resolve, reject) => {
            signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      )
      .mockResolvedValueOnce(response(proxyReady(proxy)));

    const inFlight = requestPageProxyStatus(key);
    const retried = retryPageProxyStatus(key);

    await expect(inFlight).resolves.toEqual({ kind: "cancelled" });
    await expect(retried).resolves.toMatchObject({ kind: "ready", proxy: { url: proxy } });
    expect(pageReadyProxy(key)).not.toBeNull();
  });

  it("页面隐藏时不发起预取", () => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    prefetchProxyStatuses([sourceKey()]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("首批可见源取时间线起点窗口内的非隐藏视频片段", () => {
    const s1 = videoSource("s1");
    const s2 = videoSource("s2");
    const s3 = videoSource("s3");
    const s4 = videoSource("s4");
    const data: TimelineNodeData = {
      schemaVersion: TIMELINE_SCHEMA_VERSION,
      label: "timeline",
      width: 1920,
      height: 1080,
      fps: { numerator: 24, denominator: 1 },
      sources: [s1, s2, s3, s4],
      tracks: [
        {
          id: "v-primary",
          kind: "video",
          role: "primary",
          hidden: false,
          volume: 1,
          muted: false,
          clips: [
            visualClip("c1", "s1", 0),
            visualClip("c3", "s3", 51 * TIMELINE_TICKS_PER_SECOND),
          ],
        },
        {
          id: "v-overlay",
          kind: "video",
          role: "overlay",
          hidden: false,
          volume: 1,
          muted: false,
          clips: [visualClip("c2", "s2", 5 * TIMELINE_TICKS_PER_SECOND)],
        },
        {
          id: "v-hidden",
          kind: "video",
          role: "overlay",
          hidden: true,
          volume: 1,
          muted: false,
          clips: [visualClip("c4", "s4", 0)],
        },
      ],
    };

    expect(firstScreenVideoSourceKeys(data)).toEqual([s1.src, s2.src]);
  });
});
