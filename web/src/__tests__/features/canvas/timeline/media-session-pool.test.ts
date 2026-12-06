import { describe, expect, it, vi } from "vitest";

import { MediaStats } from "@/features/canvas/timeline/frame-service/media-stats";
import {
  MediaSessionPool,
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
    });
    const pending = pool.sampleAnchors(handle, {
      sessionId: 1,
      maxAnchors: 5,
      maxWidth: 64,
      minSpacing: 0.5,
    });

    const message = worker.messages.find((item) => item.type === "sample-anchors");
    if (message?.type !== "sample-anchors") throw new Error("expected sample-anchors message");
    expect(message.request).toMatchObject({
      mediaId: "video:1",
      sessionId: 1,
      maxAnchors: 5,
      maxWidth: 64,
      minSpacing: 0.5,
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

  it("迟到 session 的 anchor 位图在主线程关闭", async () => {
    const worker = new FakeWorker();
    const pool = new MediaSessionPool({ createWorker: () => worker as unknown as Worker });
    const handle = pool.register({
      id: "video:1",
      kind: "video",
      src: "noxrea-file:one",
      version: "v1",
      blob: new Blob(["bytes"]),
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
