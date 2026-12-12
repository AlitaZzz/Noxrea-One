// @vitest-environment jsdom
/**
 * Range 契约（specs/canvas/timeline/timeline-range-media-source.md 规则 1.4–1.5）：
 * 远端 Range 请求必须得到 206；200 整包在读取响应体之前取消并显式失败，
 * Content-Range 缺失/不匹配同样拒绝；401/403/404 交给上层重描述，416 不重试。
 */
import { describe, expect, it, vi } from "vitest";

import {
  rangeOnlyFetch,
  rangeRetryDelay,
  RangeAuthError,
  RangeHttpError,
  RangeUnsatisfiedError,
  RangeUnsupportedError,
  type RangeRejection,
} from "@/lib/media/range-fetch";

function responseOf(
  status: number,
  headers: Record<string, string> = {},
  onCancel?: () => void,
): Response {
  const body = status === 204
    ? null
    : new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
        },
        cancel() {
          onCancel?.();
        },
      });
  return new Response(body, { status, headers });
}

function request(range = "bytes=0-"): Request {
  return new Request("https://media.example/video.mp4", {
    headers: { Range: range },
  });
}

describe("rangeOnlyFetch", () => {
  it("Range + 206 + Content-Range 匹配：原样返回响应", async () => {
    const fetchFn = vi.fn(async () => responseOf(206, {
      "Content-Range": "bytes 0-2/100",
    }));
    const rangeFetch = rangeOnlyFetch({ fetch: fetchFn });
    const response = await rangeFetch(request());
    expect(response.status).toBe(206);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("200 整包：读取响应体之前取消，抛 RangeUnsupportedError 并记账", async () => {
    const cancelled = vi.fn();
    const rejected: RangeRejection[] = [];
    const rangeFetch = rangeOnlyFetch({
      fetch: async () => responseOf(200, { "Content-Length": "100" }, cancelled),
      onRejected: (rejection) => rejected.push(rejection),
    });

    await expect(rangeFetch(request("bytes=50-"))).rejects.toBeInstanceOf(RangeUnsupportedError);
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(rejected).toEqual([{ reason: "ignored_range", status: 200 }]);
  });

  it("206 缺少 Content-Range：按不支持 Range 处理", async () => {
    const cancelled = vi.fn();
    const rangeFetch = rangeOnlyFetch({ fetch: async () => responseOf(206, {}, cancelled) });
    await expect(rangeFetch(request())).rejects.toBeInstanceOf(RangeUnsupportedError);
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it("206 Content-Range 起始位置与请求不一致：拒绝", async () => {
    const rangeFetch = rangeOnlyFetch({
      fetch: async () => responseOf(206, { "Content-Range": "bytes 10-12/100" }),
    });
    await expect(rangeFetch(request("bytes=0-"))).rejects.toBeInstanceOf(RangeUnsupportedError);
  });

  it("401 / 403 / 404：抛 RangeAuthError 并由上层重描述", async () => {
    for (const status of [401, 403, 404] as const) {
      const rangeFetch = rangeOnlyFetch({
        fetch: async () => responseOf(status),
      });
      await expect(rangeFetch(request())).rejects.toMatchObject({
        name: "RangeAuthError",
        status,
      });
    }
  });

  it("416：RangeUnsatisfiedError（长度变化/损坏，不重试）", async () => {
    const rangeFetch = rangeOnlyFetch({ fetch: async () => responseOf(416) });
    await expect(rangeFetch(request())).rejects.toBeInstanceOf(RangeUnsatisfiedError);
  });

  it("5xx：RangeHttpError；非 Range 请求原样透传 200", async () => {
    const rangeFetch = rangeOnlyFetch({ fetch: async () => responseOf(500) });
    await expect(rangeFetch(request())).rejects.toBeInstanceOf(RangeHttpError);

    const passthrough = vi.fn(async () => responseOf(200));
    const plainFetch = rangeOnlyFetch({ fetch: passthrough });
    const plain = new Request("https://media.example/video.mp4");
    await expect(plainFetch(plain)).resolves.toMatchObject({ status: 200 });
    expect(passthrough).toHaveBeenCalledTimes(1);
  });
});

describe("rangeRetryDelay", () => {
  it("契约 / 鉴权 / 416 错误不重试，其余按最多 3 次退避", () => {
    expect(rangeRetryDelay(1, new RangeUnsupportedError())).toBeNull();
    expect(rangeRetryDelay(1, new RangeUnsatisfiedError())).toBeNull();
    expect(rangeRetryDelay(1, new RangeAuthError(403))).toBeNull();
    expect(rangeRetryDelay(1, new RangeHttpError(404))).toBeNull();
    expect(rangeRetryDelay(1, new RangeHttpError(503))).toBe(0.25);
    expect(rangeRetryDelay(3, new TypeError("network"))).toBe(1);
    expect(rangeRetryDelay(4, new TypeError("network"))).toBeNull();
  });
});
