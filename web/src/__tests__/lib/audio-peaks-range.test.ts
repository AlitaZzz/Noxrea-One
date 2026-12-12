// @vitest-environment jsdom
/**
 * Range 峰值扫描的主线程编排（specs/canvas/timeline/timeline-range-media-source.md 规则 4）：
 * 源描述由调用方注入、请求只带 URL、不探测不整包下载；部分峰值只用于绘制，
 * 完整结果才持久化；不设总扫描时限，20s 停滞才取消；401 重描述一次后重试。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeStorageKey } from "@/__tests__/test-utils/storage-fixtures";

const store = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  touch: vi.fn(),
}));

vi.mock("@/lib/audio-peaks/store", () => ({
  readPeaks: store.read,
  writePeaks: store.write,
  touchPeaks: store.touch,
}));

import { getAudioPeaks } from "@/lib/audio-peaks";

interface ScanMessage {
  id: number;
  range?: { url: string; credentials?: RequestCredentials };
  bytes?: ArrayBuffer;
  duration?: number;
  cancel?: boolean;
}

class FakeWorker {
  static instances: FakeWorker[] = [];
  readonly posted: { message: ScanMessage; transfer?: Transferable[] }[] = [];
  terminated = false;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(readonly url: URL, readonly options?: WorkerOptions) {
    FakeWorker.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let listeners = this.listeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(type, listeners);
    }
    listeners.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: Event): boolean {
    for (const listener of this.listeners.get(event.type) ?? []) listener(event);
    return true;
  }

  postMessage(message: ScanMessage, transfer?: Transferable[]): void {
    this.posted.push({ message, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(data: unknown): void {
    for (const listener of this.listeners.get("message") ?? []) listener({ data });
  }

  crash(): void {
    for (const listener of this.listeners.get("error") ?? []) listener({});
  }

  scans(): ScanMessage[] {
    return this.posted.map((entry) => entry.message).filter((message) => !message.cancel);
  }
}

const RANGE = { url: "https://media.example/video.mp4", credentials: "omit" as const };
const KEYS = {
  progress: makeStorageKey("audio-peaks-range-progress", ".mp4"),
  steady: makeStorageKey("audio-peaks-range-steady", ".mp4"),
  stall: makeStorageKey("audio-peaks-range-stall", ".mp4"),
  auth: makeStorageKey("audio-peaks-range-auth", ".mp4"),
  unsupported: makeStorageKey("audio-peaks-range-unsupported", ".mp4"),
  abort: makeStorageKey("audio-peaks-range-abort", ".mp4"),
  noSource: makeStorageKey("audio-peaks-range-no-source", ".mp4"),
};

async function flushUntil(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !predicate(); i += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(predicate()).toBe(true);
}

async function workerAndScan(index = 0): Promise<{ worker: FakeWorker; request: ScanMessage }> {
  await flushUntil(() => FakeWorker.instances.length > index);
  const worker = FakeWorker.instances[index];
  await flushUntil(() => worker.scans().length > 0);
  return { worker, request: worker.scans()[0] };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("AudioDecoder", class {});
  vi.stubGlobal("Worker", FakeWorker as unknown as typeof Worker);
  store.read.mockResolvedValue(null);
  store.write.mockResolvedValue(undefined);
  store.touch.mockResolvedValue(undefined);
  FakeWorker.instances.length = 0;
});

afterEach(() => {
  for (const worker of FakeWorker.instances) {
    if (!worker.terminated) worker.crash();
  }
  FakeWorker.instances.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Range 扫描编排（规则 4.2–4.5）", () => {
  it("请求只带已解析源描述；部分峰值先到、最终结果才写缓存", async () => {
    const progress: number[][] = [];
    const getSource = vi.fn(async () => RANGE);
    const pending = getAudioPeaks(KEYS.progress, {
      range: {
        duration: 10,
        getSource,
        onProgress: (peaks) => progress.push(Array.from(peaks.channels[0])),
      },
    });

    const { worker, request } = await workerAndScan();
    expect(request.range).toEqual(RANGE);
    expect(request.bytes).toBeUndefined();
    expect(request.duration).toBe(10);
    expect(getSource).toHaveBeenCalledWith(false);

    // 部分结果：只交给订阅者，不写持久缓存
    worker.reply({
      id: request.id,
      status: "partial",
      channels: [Float32Array.from([0.25, 0.5]).buffer],
      duration: 10,
    });
    expect(progress).toEqual([[0.25, 0.5]]);
    expect(store.write).not.toHaveBeenCalled();

    // 最终结果：入缓存并持久化
    const finalChannel = new Float32Array(Math.ceil(10 / 0.064)).fill(0.75);
    worker.reply({
      id: request.id,
      status: "ready",
      channels: [finalChannel.buffer],
      duration: 10,
    });
    const result = await pending;
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.peaks.channels[0][0]).toBeCloseTo(0.75, 6);
    expect(result.peaks.channels[0]).toHaveLength(finalChannel.length);
    expect(store.write).toHaveBeenCalledTimes(1);

    // 再取一次直接命中内存，不再解析源或扫描
    await expect(getAudioPeaks(KEYS.progress, {
      range: { duration: 10, getSource },
    })).resolves.toMatchObject({ status: "ready" });
    expect(getSource).toHaveBeenCalledTimes(1);
    expect(worker.scans()).toHaveLength(1);
  });

  it("没有总扫描时限：部分结果持续重置 20s 停滞计时", async () => {
    const pending = getAudioPeaks(KEYS.steady, {
      range: { duration: 60 * 60, getSource: async () => RANGE, onProgress: () => undefined },
    });
    const { worker, request } = await workerAndScan();

    // 每 19s 收到一个部分结果，累计超过 30s 也不会被判超时
    for (let i = 0; i < 4; i += 1) {
      await vi.advanceTimersByTimeAsync(19_000);
      worker.reply({
        id: request.id,
        status: "partial",
        channels: [new Float32Array(16).fill(0.1).buffer],
        duration: 60 * 60,
      });
    }
    expect(worker.posted.some((entry) => entry.message.cancel)).toBe(false);

    worker.reply({
      id: request.id,
      status: "ready",
      channels: [new Float32Array(Math.ceil(3600 / 0.064)).fill(0.2).buffer],
      duration: 60 * 60,
    });
    await expect(pending).resolves.toMatchObject({ status: "ready" });
  });

  it("20s 无部分/最终结果：请求取消并按 timeout 落定", async () => {
    const pending = getAudioPeaks(KEYS.stall, {
      range: { duration: 10, getSource: async () => RANGE },
    });
    const { worker, request } = await workerAndScan();

    await vi.advanceTimersByTimeAsync(20_000);
    const cancel = worker.posted.find((entry) => entry.message.cancel);
    expect(cancel?.message.id).toBe(request.id);

    worker.reply({ id: request.id, status: "cancelled" });
    await expect(pending).resolves.toMatchObject({
      status: "unavailable",
      error: "timeout",
    });
  });

  it("401/403/404：强制重描述一次并重试；仍失败则不可用", async () => {
    const getSource = vi.fn(async (forceRefresh: boolean) => (
      forceRefresh
        ? { url: "https://media.example/video.mp4?fresh=1", credentials: "omit" as const }
        : RANGE
    ));
    const pending = getAudioPeaks(KEYS.auth, {
      range: { duration: 10, getSource },
    });

    const { worker, request } = await workerAndScan();
    worker.reply({ id: request.id, status: "unavailable", reason: "unauthorized" });
    await flushUntil(() => worker.scans().length > 1);

    expect(getSource).toHaveBeenLastCalledWith(true);
    const retry = worker.scans()[1];
    expect(retry.range?.url).toContain("fresh=1");
    worker.reply({
      id: retry.id,
      status: "ready",
      channels: [new Float32Array(Math.ceil(10 / 0.064)).fill(0.4).buffer],
      duration: 10,
    });
    await expect(pending).resolves.toMatchObject({ status: "ready" });
  });

  it("Range 不支持：显式不可用，不整包回退、不重描述", async () => {
    const getSource = vi.fn(async () => RANGE);
    const pending = getAudioPeaks(KEYS.unsupported, {
      range: { duration: 10, getSource },
    });
    const { worker, request } = await workerAndScan();

    worker.reply({ id: request.id, status: "unavailable", reason: "range_unsupported" });
    await expect(pending).resolves.toMatchObject({
      status: "unavailable",
      error: "unsupported",
    });
    expect(getSource).toHaveBeenCalledTimes(1);
    expect(worker.scans()).toHaveLength(1);
    // 没有整包字节请求：主线程不发起任何媒体 fetch
    expect(worker.posted.every((entry) => entry.message.bytes === undefined)).toBe(true);
  });

  it("调用方取消：发送取消并按 cancelled 落定", async () => {
    const controller = new AbortController();
    const pending = getAudioPeaks(KEYS.abort, {
      range: { duration: 10, getSource: async () => RANGE, signal: controller.signal },
    });
    const { worker, request } = await workerAndScan();

    controller.abort();
    await flushUntil(() => worker.posted.some((entry) => entry.message.cancel));
    worker.reply({ id: request.id, status: "cancelled" });

    await expect(pending).resolves.toMatchObject({
      status: "unavailable",
      error: "cancelled",
    });
    expect(worker.posted.find((entry) => entry.message.cancel)?.message.id).toBe(request.id);
  });

  it("源描述解析失败：不可用且不启动 Worker", async () => {
    await expect(getAudioPeaks(KEYS.noSource, {
      range: { duration: 10, getSource: async () => null },
    })).resolves.toMatchObject({ status: "unavailable", error: "network" });
    expect(FakeWorker.instances).toHaveLength(0);
  });
});
