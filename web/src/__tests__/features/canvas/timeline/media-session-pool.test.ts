import { describe, expect, it, vi } from "vitest";

import { MediaStats } from "@/features/canvas/timeline/frame-service/media-stats";
import {
  MediaSessionPool,
  mediaSourceKeyOf,
  type MediaWorkerRequest,
  type MediaWorkerResponse,
} from "@/features/canvas/timeline/media-session";

class FakeWorker {
  onmessage: ((event: MessageEvent<MediaWorkerResponse>) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly messages: MediaWorkerRequest[] = [];
  terminated = false;

  postMessage(message: MediaWorkerRequest): void {
    this.messages.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe("MediaSessionPool", () => {
  it("注册 URL 源时把已解析地址原样交给 Worker", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "filmstrip:1/aa/file",
      kind: "video",
      src: "1/aa/file",
      version: "url-1",
      url: "https://cdn.example/file.mp4",
      credentials: "omit",
    });
    const pending = pool.acquire(handle, {
      sourceTime: 1.5,
      quality: "thumbnail",
      sessionId: 1,
      desiredWidth: 120,
      desiredHeight: 64,
    });

    const decode = worker.messages.find((message) => message.type === "decode");
    expect(decode).toMatchObject({
      type: "decode",
      request: {
        mediaId: "filmstrip:1/aa/file",
        source: {
          url: "https://cdn.example/file.mp4",
          credentials: "omit",
          version: "url-1",
        },
        sourceTime: 1.5,
        desiredWidth: 120,
        desiredHeight: 64,
      },
    });
    pool.dispose();
    await expect(pending).rejects.toThrow("pool disposed");
  });

  it("代理变体使用独立句柄身份，Worker 消息携带 variant 且释放互不影响", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const original = pool.register({
      id: "media-a",
      kind: "video",
      src: "1/aa/file",
      version: "url-1",
      url: "https://cdn.example/file.mp4",
    });
    const proxy = pool.register({
      type: "blob",
      id: "media-a",
      kind: "video",
      src: "1/aa/file",
      version: "proxy:/api/files/proxy",
      blob: new Blob(["proxy"]),
    }, { variant: "proxy:/api/files/proxy" });

    expect(proxy.variant).toBe("proxy:/api/files/proxy");
    expect(mediaSourceKeyOf(proxy)).toBe("media-a\u0000proxy:/api/files/proxy");
    expect(mediaSourceKeyOf(original)).toBe("media-a");

    const proxyPending = pool.acquire(proxy, {
      sourceTime: 1,
      quality: "exact",
      sessionId: 1,
    });
    const decode = worker.messages.find((message) => message.type === "decode");
    if (decode?.type !== "decode") throw new Error("expected decode message");
    expect(decode.request).toMatchObject({
      mediaId: "media-a",
      variant: "proxy:/api/files/proxy",
      source: { version: "proxy:/api/files/proxy" },
    });

    const originalPending = pool.acquire(original, {
      sourceTime: 2,
      quality: "exact",
      sessionId: 1,
    });
    pool.releaseSource(proxy);

    // 释放代理变体只影响其自身请求；原源请求仍可正常完成。
    await expect(proxyPending).rejects.toThrow("source released");
    const originalDecode = worker.messages
      .filter((message) => message.type === "decode")
      .at(-1);
    if (originalDecode?.type !== "decode") throw new Error("expected decode message");
    expect(originalDecode.request.variant).toBeUndefined();
    worker.onmessage?.({
      data: {
        type: "frame",
        result: {
          requestId: originalDecode.request.requestId,
          sessionId: 1,
          mediaId: "media-a",
          sourceTime: 2,
          duration: 1 / 30,
          quality: "exact",
          bitmap: { width: 2, height: 2, close: vi.fn() } as unknown as ImageBitmap,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(originalPending).resolves.toMatchObject({ sourceTime: 2 });
    pool.dispose();
  });

  it("稀疏批量取帧发送 decode-many 并原样返回各源时间帧", async () => {
    const worker = new FakeWorker();
    const stats = new MediaStats();
    const pool = new MediaSessionPool({
      createWorker: () => worker as unknown as Worker,
      stats,
    });
    const handle = pool.register({
      id: "filmstrip:1/aa/file",
      kind: "video",
      src: "1/aa/file",
      version: "url-1",
      url: "https://cdn.example/file.mp4",
      credentials: "omit",
    });
    const pending = pool.acquireMany(handle, {
      sourceTimes: [0, 0.5, 1.5],
      quality: "thumbnail",
      sessionId: 3,
      desiredWidth: 120,
      desiredHeight: 64,
    });

    const message = worker.messages.find((item) => item.type === "decode-many");
    if (message?.type !== "decode-many") throw new Error("expected decode-many message");
    expect(message.request).toMatchObject({
      sessionId: 3,
      mediaId: "filmstrip:1/aa/file",
      sourceTimes: [0, 0.5, 1.5],
      quality: "thumbnail",
      desiredWidth: 120,
      desiredHeight: 64,
      source: { url: "https://cdn.example/file.mp4", version: "url-1" },
    });

    const frames = [0, 0.5, 1.5].map((sourceTime) => ({
      sourceTime,
      frameTime: sourceTime,
      duration: 1 / 30,
      quality: "thumbnail" as const,
      bitmap: { width: 120, height: 64, close: vi.fn() } as unknown as ImageBitmap,
    }));
    worker.onmessage?.({
      data: {
        type: "frames",
        result: {
          requestId: message.request.requestId,
          sessionId: 3,
          mediaId: "filmstrip:1/aa/file",
          frames,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);

    await expect(pending).resolves.toHaveLength(3);
    expect(stats.snapshot()["frame.batch.request"]).toBe(1);
    expect(stats.snapshot()["frame.batch.frames"]).toBe(3);
    pool.dispose();
  });

  it("批量帧迟到会话在主线程关闭全部位图并拒绝", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "filmstrip:1/aa/file",
      kind: "video",
      src: "1/aa/file",
      version: "url-1",
      url: "https://cdn.example/file.mp4",
    });
    const pending = pool.acquireMany(handle, {
      sourceTimes: [0, 1],
      quality: "thumbnail",
      sessionId: 4,
    });
    const message = worker.messages.find((item) => item.type === "decode-many");
    if (message?.type !== "decode-many") throw new Error("expected decode-many message");

    const first = { width: 120, height: 64, close: vi.fn() } as unknown as ImageBitmap;
    const second = { width: 120, height: 64, close: vi.fn() } as unknown as ImageBitmap;
    worker.onmessage?.({
      data: {
        type: "frames",
        result: {
          requestId: message.request.requestId,
          sessionId: 2,
          mediaId: "filmstrip:1/aa/file",
          frames: [
            { sourceTime: 0, frameTime: 0, duration: 0.1, quality: "thumbnail", bitmap: first },
            { sourceTime: 1, frameTime: 1, duration: 0.1, quality: "thumbnail", bitmap: second },
          ],
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);

    await expect(pending).rejects.toThrow("stale session frame");
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).toHaveBeenCalledTimes(1);
    pool.dispose();
  });

  it("中止批量取帧立即拒绝并通知 Worker 取消请求", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "filmstrip:1/aa/file",
      kind: "video",
      src: "1/aa/file",
      version: "url-1",
      url: "https://cdn.example/file.mp4",
    });
    const controller = new AbortController();
    const pending = pool.acquireMany(handle, {
      sourceTimes: [0, 1],
      quality: "thumbnail",
      sessionId: 5,
      signal: controller.signal,
    });
    const message = worker.messages.find((item) => item.type === "decode-many");
    if (message?.type !== "decode-many") throw new Error("expected decode-many message");

    controller.abort();
    await expect(pending).rejects.toThrow("frame batch aborted");
    expect(worker.messages).toContainEqual({
      type: "cancel-requests",
      requestIds: [message.request.requestId],
    });
    pool.dispose();
  });

  it("描述源尺寸复用 Worker 会话并返回显示宽高", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "filmstrip:1/aa/file",
      kind: "video",
      src: "1/aa/file",
      version: "url-1",
      url: "https://cdn.example/file.mp4",
    });
    const pending = pool.describe(handle, { sessionId: 1 });

    const message = worker.messages.find((item) => item.type === "describe");
    if (message?.type !== "describe") throw new Error("expected describe message");
    expect(message.request).toMatchObject({
      mediaId: "filmstrip:1/aa/file",
      sessionId: 1,
      source: { url: "https://cdn.example/file.mp4", version: "url-1" },
    });

    worker.onmessage?.({
      data: {
        type: "described",
        result: {
          requestId: message.request.requestId,
          sessionId: 1,
          width: 1920,
          height: 1080,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(pending).resolves.toEqual({ width: 1920, height: 1080 });
    pool.dispose();
  });

  it("中止请求会立即拒绝并通知 Worker 取消排队请求", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "filmstrip:1/aa/file",
      kind: "video",
      src: "1/aa/file",
      version: "url-1",
      url: "https://cdn.example/file.mp4",
    });
    const controller = new AbortController();
    const pending = pool.acquire(handle, {
      sourceTime: 0,
      quality: "thumbnail",
      sessionId: 1,
      signal: controller.signal,
    });

    controller.abort();
    await expect(pending).rejects.toThrow("frame request aborted");
    expect(worker.messages).toContainEqual({
      type: "cancel-requests",
      requestIds: [1],
    });
    pool.dispose();
  });

  it("采样 anchor 发送 sample-anchors 并原样返回位图", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
      type: "blob",
    });
    const pending = pool.sampleAnchors(handle, {
      sessionId: 1,
      maxAnchors: 5,
      maxWidth: 64,
      minSpacing: 0.5,
      startTime: 40,
      endTime: 70,
    });

    const message = worker.messages.find((item) => item.type === "sample-anchors");
    if (message?.type !== "sample-anchors") throw new Error("expected sample-anchors message");
    expect(message.request).toMatchObject({
      mediaId: "video:1",
      sessionId: 1,
      maxAnchors: 5,
      maxWidth: 64,
      minSpacing: 0.5,
      startTime: 40,
      endTime: 70,
    });

    const bitmap = { width: 64, height: 36, close: vi.fn() } as unknown as ImageBitmap;
    worker.onmessage?.({
      data: {
        type: "anchors",
        result: {
          requestId: message.request.requestId,
          sessionId: 1,
          mediaId: "video:1",
          anchors: [{ time: 1, bitmap }],
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(pending).resolves.toEqual([{ time: 1, bitmap }]);
    expect(bitmap.close).not.toHaveBeenCalled();
    pool.dispose();
  });

  it("预滚窗口发送 prefetch-window 并返回缓存帧数", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
      type: "blob",
    });
    const pending = pool.prefetchWindow(handle, {
      sessionId: 5,
      windows: [{ sourceTime: 2, before: 0.5 }],
    });

    const message = worker.messages.find((item) => item.type === "prefetch-window");
    if (message?.type !== "prefetch-window") throw new Error("expected prefetch-window message");
    expect(message.request).toMatchObject({
      mediaId: "video:1",
      sessionId: 5,
      windows: [{ sourceTime: 2, before: 0.5 }],
    });

    worker.onmessage?.({
      data: {
        type: "prefetched",
        result: {
          requestId: message.request.requestId,
          sessionId: 5,
          mediaId: "video:1",
          frames: 6,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(pending).resolves.toMatchObject({ frames: 6 });
    pool.dispose();
  });

  it("方向预填使用独立统计键并回写 ring 观测", async () => {
    const worker = new FakeWorker();
    const stats = new MediaStats();
    const pool = new MediaSessionPool({
      createWorker: () => worker as unknown as Worker,
      stats,
    });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
      type: "blob",
    });
    const pending = pool.prefetchWindow(handle, {
      sessionId: 7,
      windows: [{ sourceTime: 2, before: 1 }],
      intent: "direction",
      blockBudgetRatio: 0.375,
      previewMaxWidth: 1600,
      previewMaxHeight: 900,
    });

    const message = worker.messages.find((item) => item.type === "prefetch-window");
    if (message?.type !== "prefetch-window") throw new Error("expected prefetch-window message");
    expect(message.request).toMatchObject({
      intent: "direction",
      blockBudgetRatio: 0.375,
      previewMaxWidth: 1600,
      previewMaxHeight: 900,
    });

    worker.onmessage?.({
      data: {
        type: "prefetched",
        result: {
          requestId: message.request.requestId,
          sessionId: 7,
          mediaId: "video:1",
          frames: 4,
          skipped: false,
          capacityMiss: false,
          yielded: true,
          blockSeconds: 0.5,
          cachedSeconds: 0.6,
          ringFrames: 9,
          ringBytes: 2048,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(pending).resolves.toMatchObject({ frames: 4, blockSeconds: 0.5 });
    expect(stats.snapshot()).toMatchObject({
      "prefill.request": 1,
      "prefill.frames": 4,
      "prefill.yield": 1,
      "ring.frames": 9,
      "ring.bytes": 2048,
      "ring.contiguousSpan": 0.6,
    });
    expect(stats.snapshot()["preview.preRoll.request"]).toBeUndefined();
    pool.dispose();
  });

  it("中止预滚立即拒绝并通知 Worker 取消请求", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
      type: "blob",
    });
    const controller = new AbortController();
    const pending = pool.prefetchWindow(handle, {
      sessionId: 5,
      windows: [{ sourceTime: 2, before: 0.5 }],
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toThrow("prefetch window aborted");
    const message = worker.messages.find((item) => item.type === "prefetch-window");
    if (message?.type !== "prefetch-window") throw new Error("expected prefetch-window message");
    expect(worker.messages).toContainEqual({
      type: "cancel-requests",
      requestIds: [message.request.requestId],
    });
    pool.dispose();
  });

  it("粗帧通过 pending 的 onCoarse 回调交付，不提前结束最终请求", async () => {
    const worker = new FakeWorker();
    const stats = new MediaStats();
    const pool = new MediaSessionPool({
      createWorker: () => worker as unknown as Worker,
      stats,
    });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
      type: "blob",
    });
    const onCoarse = vi.fn();
    let settled = false;
    const pending = pool.acquire(handle, {
      sourceTime: 10,
      quality: "scrub",
      sessionId: 1,
      cache: "scrub",
      coarseFrom: 2,
      onCoarse,
    });
    void pending.then(() => {
      settled = true;
    });

    const decode = worker.messages.find((message) => message.type === "decode");
    if (decode?.type !== "decode") throw new Error("expected decode message");
    expect(decode.request.coarseFrom).toBe(2);

    const coarseBitmap = {
      width: 64,
      height: 36,
      close: vi.fn(),
    } as unknown as ImageBitmap;
    worker.onmessage?.({
      data: {
        type: "coarse",
        result: {
          requestId: decode.request.requestId,
          sessionId: 1,
          mediaId: "video:1",
          sourceTime: 5,
          duration: 0.1,
          quality: "coarse",
          bitmap: coarseBitmap,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);

    expect(onCoarse).toHaveBeenCalledTimes(1);
    const coarse = onCoarse.mock.calls[0]![0];
    expect(coarse).toMatchObject({
      sourceTime: 5,
      quality: "coarse",
      duration: 0.1,
      width: 64,
      height: 36,
    });
    expect(coarse.path).toBeUndefined();
    expect(coarseBitmap.close).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(settled).toBe(false);

    const finalBitmap = {
      width: 64,
      height: 36,
      close: vi.fn(),
    } as unknown as ImageBitmap;
    worker.onmessage?.({
      data: {
        type: "frame",
        result: {
          requestId: decode.request.requestId,
          sessionId: 1,
          mediaId: "video:1",
          sourceTime: 10,
          duration: 0.1,
          quality: "scrub",
          bitmap: finalBitmap,
          framePath: "seek",
          coarseFailures: 2,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(pending).resolves.toMatchObject({
      sourceTime: 10,
      quality: "scrub",
      duration: 0.1,
      path: "seek",
    });
    expect(stats.snapshot()["preview.coarse.fail"]).toBe(2);
    pool.dispose();
  });

  it("请求中止后到达的粗帧在主线程关闭，不再回调", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
      type: "blob",
    });
    const onCoarse = vi.fn();
    const controller = new AbortController();
    const pending = pool.acquire(handle, {
      sourceTime: 10,
      quality: "scrub",
      sessionId: 1,
      cache: "scrub",
      signal: controller.signal,
      onCoarse,
    });
    const decode = worker.messages.find((message) => message.type === "decode");
    if (decode?.type !== "decode") throw new Error("expected decode message");

    controller.abort();
    await expect(pending).rejects.toThrow("frame request aborted");

    const bitmap = { width: 64, height: 36, close: vi.fn() } as unknown as ImageBitmap;
    worker.onmessage?.({
      data: {
        type: "coarse",
        result: {
          requestId: decode.request.requestId,
          sessionId: 1,
          mediaId: "video:1",
          sourceTime: 5,
          duration: 0.1,
          quality: "coarse",
          bitmap,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    expect(onCoarse).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    pool.dispose();
  });

  it("无回调或 session 不匹配的粗帧在主线程关闭", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
      type: "blob",
    });
    const noCallback = pool.acquire(handle, {
      sourceTime: 10,
      quality: "scrub",
      sessionId: 1,
      cache: "scrub",
    });
    const noCallbackDecode = worker.messages.find((message) => message.type === "decode");
    if (noCallbackDecode?.type !== "decode") throw new Error("expected decode message");
    const firstBitmap = {
      width: 64,
      height: 36,
      close: vi.fn(),
    } as unknown as ImageBitmap;
    worker.onmessage?.({
      data: {
        type: "coarse",
        result: {
          requestId: noCallbackDecode.request.requestId,
          sessionId: 1,
          mediaId: "video:1",
          sourceTime: 5,
          duration: 0.1,
          quality: "coarse",
          bitmap: firstBitmap,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    expect(firstBitmap.close).toHaveBeenCalledTimes(1);

    const onCoarse = vi.fn();
    const stale = pool.acquire(handle, {
      sourceTime: 10,
      quality: "scrub",
      sessionId: 1,
      cache: "scrub",
      onCoarse,
    });
    const staleDecode = [...worker.messages].reverse()
      .find((message) => message.type === "decode");
    if (staleDecode?.type !== "decode") throw new Error("expected decode message");
    const secondBitmap = {
      width: 64,
      height: 36,
      close: vi.fn(),
    } as unknown as ImageBitmap;
    worker.onmessage?.({
      data: {
        type: "coarse",
        result: {
          requestId: staleDecode.request.requestId,
          sessionId: 2,
          mediaId: "video:1",
          sourceTime: 5,
          duration: 0.1,
          quality: "coarse",
          bitmap: secondBitmap,
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    expect(onCoarse).not.toHaveBeenCalled();
    expect(secondBitmap.close).toHaveBeenCalledTimes(1);

    pool.dispose();
    await expect(noCallback).rejects.toThrow("pool disposed");
    await expect(stale).rejects.toThrow("pool disposed");
  });

  it("迟到 session 的 anchor 位图在主线程关闭", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
      type: "blob",
    });
    const pending = pool.sampleAnchors(handle, {
      sessionId: 1,
      maxAnchors: 5,
      maxWidth: 64,
    });
    const message = worker.messages.find((item) => item.type === "sample-anchors");
    if (message?.type !== "sample-anchors") throw new Error("expected sample-anchors message");

    const bitmap = { width: 64, height: 36, close: vi.fn() } as unknown as ImageBitmap;
    worker.onmessage?.({
      data: {
        type: "anchors",
        result: {
          requestId: message.request.requestId,
          sessionId: 2,
          mediaId: "video:1",
          anchors: [{ time: 1, bitmap }],
        },
      },
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(pending).rejects.toThrow("stale session frame");
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    pool.dispose();
  });
});

describe("远端源鉴权重描述（timeline-range-media-source.md 规则 1.5）", () => {
  function urlSource(version = "url-1") {
    return {
      id: "remote:video|https://cdn.example/v.mp4|current",
      kind: "video" as const,
      src: "https://cdn.example/v.mp4",
      version,
      url: `https://cdn.example/v.mp4?rev=${version}`,
      credentials: "omit" as const,
      profile: "playback" as const,
    };
  }

  function errorResponse(
    requestId: number,
    sessionId: number,
    code: "source_auth" | "range_unsupported" = "source_auth",
  ): MediaWorkerResponse {
    return {
      type: "error",
      error: { requestId, sessionId, message: "request failed", code },
    };
  }

  function frameResponse(requestId: number, sessionId: number): MediaWorkerResponse {
    return {
      type: "frame",
      result: {
        requestId,
        sessionId,
        mediaId: "video:1",
        sourceTime: 1.5,
        duration: 0.1,
        quality: "thumbnail",
        bitmap: { width: 64, height: 36, close: vi.fn() } as unknown as ImageBitmap,
      },
    };
  }

  function decodeMessages(worker: FakeWorker): Extract<MediaWorkerRequest, { type: "decode" }>[] {
    return worker.messages.filter(
      (message): message is Extract<MediaWorkerRequest, { type: "decode" }> => message.type === "decode",
    );
  }

  it("401 后强制重描述一次，用新签名代次重发并返回帧", async () => {
    const worker = new FakeWorker();
    const stats = new MediaStats();
    const pool = new MediaSessionPool({
      createWorker: () => worker as unknown as Worker,
      stats,
    });
    const refresh = vi.fn(async () => urlSource("url-2"));
    const handle = pool.register(urlSource("url-1"), { refresh });
    const pending = pool.acquire(handle, {
      sourceTime: 1.5,
      quality: "thumbnail",
      sessionId: 1,
    });

    const [first] = decodeMessages(worker);
    expect(first?.request.source.version).toBe("url-1");
    worker.onmessage?.({
      data: errorResponse(first!.request.requestId, 1),
    } as unknown as MessageEvent<MediaWorkerResponse>);

    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(decodeMessages(worker)).toHaveLength(2));
    const [, second] = decodeMessages(worker);
    expect(second?.request.source).toMatchObject({
      id: "remote:video|https://cdn.example/v.mp4|current",
      version: "url-2",
      profile: "playback",
    });
    expect(second?.request.requestId).not.toBe(first?.request.requestId);

    worker.onmessage?.({
      data: frameResponse(second!.request.requestId, 1),
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(pending).resolves.toMatchObject({ sourceTime: 1.5 });
    expect(stats.snapshot()["source.authRefresh"]).toBe(1);
    pool.dispose();
  });

  it("重描述后的第二次鉴权失败不再重试", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const refresh = vi.fn(async () => urlSource("url-2"));
    const handle = pool.register(urlSource("url-1"), { refresh });
    const pending = pool.acquire(handle, {
      sourceTime: 1.5,
      quality: "thumbnail",
      sessionId: 1,
    });

    const [first] = decodeMessages(worker);
    worker.onmessage?.({
      data: errorResponse(first!.request.requestId, 1),
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await vi.waitFor(() => expect(decodeMessages(worker)).toHaveLength(2));

    const [, second] = decodeMessages(worker);
    worker.onmessage?.({
      data: errorResponse(second!.request.requestId, 1),
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(pending).rejects.toThrow("request failed");
    expect(refresh).toHaveBeenCalledTimes(1);
    pool.dispose();
  });

  it("未登记刷新回调或 Range 不支持时不重试", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const authHandle = pool.register(urlSource("url-1"));
    const authPending = pool.acquire(authHandle, {
      sourceTime: 1.5,
      quality: "thumbnail",
      sessionId: 1,
    });
    const [authDecode] = decodeMessages(worker);
    worker.onmessage?.({
      data: errorResponse(authDecode!.request.requestId, 1),
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(authPending).rejects.toThrow("request failed");

    const refresh = vi.fn(async () => urlSource("url-2"));
    const rangeHandle = pool.register(urlSource("url-3"), { refresh });
    const rangePending = pool.acquire(rangeHandle, {
      sourceTime: 1.5,
      quality: "thumbnail",
      sessionId: 1,
    });
    const messages = decodeMessages(worker);
    const rangeDecode = messages[messages.length - 1]!;
    worker.onmessage?.({
      data: errorResponse(rangeDecode.request.requestId, 1, "range_unsupported"),
    } as unknown as MessageEvent<MediaWorkerResponse>);
    await expect(rangePending).rejects.toThrow("request failed");
    expect(refresh).not.toHaveBeenCalled();
    pool.dispose();
  });
});
