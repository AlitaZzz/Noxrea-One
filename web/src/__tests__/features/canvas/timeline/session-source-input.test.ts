/**
 * 解码 Worker 源打开（timeline-range-media-source.md 规则 1.3–1.5）：
 * 本地 BlobSource；远端 UrlSource + 206 强制 + 分用途预算；错误分类。
 */
import { describe, expect, it, vi } from "vitest";

import {
  RangeAuthError,
  RangeHttpError,
  RangeUnsatisfiedError,
  RangeUnsupportedError,
} from "@/lib/media/range-fetch";

const state = vi.hoisted(() => ({
  inputs: [] as unknown[],
  urlSources: [] as Array<{
    request: Request;
    options: {
      maxCacheSize: number;
      parallelism: number;
      fetchFn: typeof fetch;
      getRetryDelay: (previousAttempts: number, error: unknown) => number | null;
    };
  }>,
  blobSources: [] as Blob[],
}));

vi.mock("mediabunny", () => ({
  ALL_FORMATS: ["all"],
  BlobSource: class {
    constructor(readonly blob: Blob) {
      state.blobSources.push(blob);
    }
  },
  UrlSource: class {
    constructor(
      readonly request: Request,
      readonly options: (typeof state.urlSources)[number]["options"],
    ) {
      state.urlSources.push({ request, options });
    }
  },
  Input: class {
    constructor(readonly options: unknown) {
      state.inputs.push(options);
    }
  },
}));

import {
  createMediaInput,
  mediaWorkerErrorCode,
  PLAYBACK_SOURCE_CACHE_BYTES,
  PLAYBACK_SOURCE_PARALLELISM,
  THUMBNAIL_SOURCE_CACHE_BYTES,
  THUMBNAIL_SOURCE_PARALLELISM,
} from "@/features/canvas/timeline/media-worker/source-input";

describe("createMediaInput", () => {
  it("本地源使用 BlobSource", () => {
    state.blobSources.length = 0;
    state.urlSources.length = 0;
    createMediaInput({
      type: "blob",
      id: "video:1",
      kind: "video",
      src: "blob:local",
      version: "v1",
      blob: new Blob(["bytes"]),
    });
    expect(state.blobSources).toHaveLength(1);
    expect(state.urlSources).toHaveLength(0);
  });

  it("远端缩略图源使用 16 MiB / 2 预算并保留凭据", () => {
    state.urlSources.length = 0;
    createMediaInput({
      id: "remote:video|a|current",
      kind: "video",
      src: "noxrea-file:a",
      version: "current@1",
      url: "https://cdn.example/v.mp4",
      credentials: "omit",
    });
    const source = state.urlSources[0]!;
    expect(source.request.url).toBe("https://cdn.example/v.mp4");
    expect(source.request.credentials).toBe("omit");
    expect(source.options.maxCacheSize).toBe(THUMBNAIL_SOURCE_CACHE_BYTES);
    expect(source.options.parallelism).toBe(THUMBNAIL_SOURCE_PARALLELISM);
  });

  it("远端播放源使用 32 MiB / 4 预算", () => {
    state.urlSources.length = 0;
    createMediaInput({
      id: "remote:video|b|current",
      kind: "video",
      src: "noxrea-file:b",
      version: "current@1",
      url: "https://cdn.example/play.mp4",
      profile: "playback",
    });
    const source = state.urlSources[0]!;
    expect(source.options.maxCacheSize).toBe(PLAYBACK_SOURCE_CACHE_BYTES);
    expect(source.options.parallelism).toBe(PLAYBACK_SOURCE_PARALLELISM);
    expect(PLAYBACK_SOURCE_CACHE_BYTES).toBe(32 * 1024 * 1024);
    expect(PLAYBACK_SOURCE_PARALLELISM).toBe(4);
  });

  it("Range 请求收到 200 整包时在读取前拒绝，并保留请求凭据", async () => {
    const originalFetch = globalThis.fetch;
    let captured: Request | null = null;
    const fetchMock = vi.fn(async (request: RequestInfo | URL) => {
      captured = request instanceof Request ? request : new Request(request);
      return new Response("full-file", { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      state.urlSources.length = 0;
      createMediaInput({
        id: "remote:video|c|current",
        kind: "video",
        src: "noxrea-file:c",
        version: "current@1",
        url: "https://cdn.example/ignore-range.mp4",
        credentials: "omit",
        profile: "playback",
      });
      const source = state.urlSources[0]!;
      await expect(
        source.options.fetchFn(source.request, { headers: { Range: "bytes=0-" } }),
      ).rejects.toBeInstanceOf(RangeUnsupportedError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(captured).not.toBeNull();
      expect((captured as unknown as Request).credentials).toBe("omit");
      expect((captured as unknown as Request).headers.get("Range")).toBe("bytes=0-");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("重试策略不重试鉴权、Range 契约与 416，仅重试 5xx", () => {
    state.urlSources.length = 0;
    createMediaInput({
      id: "remote:video|d|current",
      kind: "video",
      src: "noxrea-file:d",
      version: "current@1",
      url: "https://cdn.example/retry.mp4",
    });
    const { getRetryDelay } = state.urlSources[0]!.options;
    expect(getRetryDelay(1, new RangeAuthError(401))).toBeNull();
    expect(getRetryDelay(1, new RangeUnsupportedError())).toBeNull();
    expect(getRetryDelay(1, new RangeHttpError(503))).not.toBeNull();
  });
});

describe("mediaWorkerErrorCode", () => {
  it("沿 cause 链识别鉴权与 Range 不支持", () => {
    expect(mediaWorkerErrorCode(new RangeAuthError(403))).toBe("source_auth");
    expect(
      mediaWorkerErrorCode(new Error("fetch failed", { cause: new RangeAuthError(401) })),
    ).toBe("source_auth");
    expect(mediaWorkerErrorCode(new RangeUnsupportedError())).toBe("range_unsupported");
    expect(mediaWorkerErrorCode(new RangeUnsatisfiedError())).toBe("range_unsupported");
    expect(mediaWorkerErrorCode(new Error("other"))).toBeUndefined();
  });
});
