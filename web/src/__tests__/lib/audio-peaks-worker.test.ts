// @vitest-environment jsdom
/**
 * 峰值扫描 Worker 协议（specs/canvas/canvas-audio-peaks-cache.md 规则 2A.3 / 2A.4 / 2A.5）：
 * 字节以 transferable 传入、结果形状、能力分支回退、扫描失败、超时取消与终止重建、
 * Worker 崩溃按环境类失败处理。
 *
 * Worker 以全局替身模拟（jsdom 没有 Worker）：本文件不执行 mediabunny 或
 * Worker 入口，只验证主线程侧的协议与编排；分桶本身见
 * `audio-peaks-buckets.test.ts`，`decodeAudioData` 回退见 `audio-peaks.test.ts`。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  audioBuffer,
  audioContexts,
  decodeState,
  FakeAudioContext,
  MEDIA_URL,
  resetAudioContexts,
  responseOf,
  stubProbe,
} from "@/__tests__/test-utils/audio-peaks-fixtures";
import { makeStorageKey } from "@/__tests__/test-utils/storage-fixtures";

const fileAccess = vi.hoisted(() => ({
  resolveMediaUrlWithRetry: vi.fn(),
  credentialsForDelivery: vi.fn(),
}));

const store = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  touch: vi.fn(),
}));

vi.mock("@/lib/file-access", () => fileAccess);
vi.mock("@/lib/audio-peaks/store", () => ({
  readPeaks: store.read,
  writePeaks: store.write,
  touchPeaks: store.touch,
}));

import { getAudioPeaks } from "@/lib/audio-peaks";

/** 每个用例一个独立 key：内存缓存与失败记忆跨用例存活 */
const KEYS = {
  ready: makeStorageKey("audio-peaks-worker-ready", ".mp3"),
  fallback: makeStorageKey("audio-peaks-worker-fallback", ".mp3"),
  failed: makeStorageKey("audio-peaks-worker-failed", ".mp3"),
  timeout: makeStorageKey("audio-peaks-worker-timeout", ".mp3"),
  hung: makeStorageKey("audio-peaks-worker-hung", ".mp3"),
  crash: makeStorageKey("audio-peaks-worker-crash", ".mp3"),
  error: makeStorageKey("audio-peaks-worker-error", ".mp3"),
  malformed: makeStorageKey("audio-peaks-worker-malformed", ".mp3"),
  postThrow: makeStorageKey("audio-peaks-worker-post-throw", ".mp3"),
  messageError: makeStorageKey("audio-peaks-worker-message-error", ".mp3"),
  emptyReady: makeStorageKey("audio-peaks-worker-empty-ready", ".mp3"),
  invalidReady: makeStorageKey("audio-peaks-worker-invalid-ready", ".mp3"),
  sparseReady: makeStorageKey("audio-peaks-worker-sparse-ready", ".mp3"),
  cancelPostThrow: makeStorageKey("audio-peaks-worker-cancel-post-throw", ".mp3"),
  noDecoder: makeStorageKey("audio-peaks-worker-no-decoder", ".mp3"),
  blocked: makeStorageKey("audio-peaks-worker-blocked", ".mp3"),
};

/** 主线程发给 Worker 的消息（扫描请求或取消请求） */
interface ScanMessage {
  id: number;
  bytes?: ArrayBuffer;
  duration?: number;
  cancel?: boolean;
}

/** 全局 Worker 替身：记录消息与 transferable，可手动回复 / 崩溃 / 终止 */
class FakeWorker {
  static instances: FakeWorker[] = [];
  readonly posted: { message: ScanMessage; transfer?: Transferable[] }[] = [];
  terminated = false;
  throwOnPost = false;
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
    if (this.throwOnPost) {
      this.posted.push({ message, transfer });
      throw new Error("postMessage failed");
    }
    this.posted.push({ message, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  /** 模拟 Worker 发回消息 */
  reply(data: unknown): void {
    for (const listener of this.listeners.get("message") ?? []) listener({ data });
  }

  /** 模拟 Worker 未捕获异常（error 事件） */
  crash(): void {
    for (const listener of this.listeners.get("error") ?? []) listener({});
  }

  /** 模拟消息反序列化失败（messageerror 事件：不会有 message 事件） */
  messageError(): void {
    for (const listener of this.listeners.get("messageerror") ?? []) listener({});
  }

  /** 按顺序的扫描请求（不含取消消息） */
  scanRequests(): ScanMessage[] {
    return this.posted.map((entry) => entry.message).filter((message) => !message.cancel);
  }
}

const fetchMock = vi.fn();

/** 推进 0ms 定时器与微任务，直到条件成立（探测桩用 setTimeout(0) 派发元数据） */
async function flushUntil(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !predicate(); i += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(predicate()).toBe(true);
}

async function waitForWorker(index = 0): Promise<FakeWorker> {
  await flushUntil(() => FakeWorker.instances.length > index);
  return FakeWorker.instances[index];
}

async function waitForScan(worker: FakeWorker, index = 0): Promise<ScanMessage> {
  await flushUntil(() => worker.scanRequests().length > index);
  return worker.scanRequests()[index];
}

beforeEach(() => {
  vi.useFakeTimers();
  // 能力主路径存在：AudioDecoder 与 Worker 都在，扫描走 Worker
  vi.stubGlobal("AudioDecoder", class {});
  vi.stubGlobal("Worker", FakeWorker as unknown as typeof Worker);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("fetch", fetchMock);
  fileAccess.resolveMediaUrlWithRetry.mockResolvedValue({ url: MEDIA_URL, delivery: "signed" });
  fileAccess.credentialsForDelivery.mockImplementation((delivery?: "signed" | "stream") =>
    delivery === undefined ? undefined : delivery === "signed" ? "omit" : "include");
  store.read.mockResolvedValue(null);
  store.write.mockResolvedValue(undefined);
  store.touch.mockResolvedValue(undefined);
  fetchMock.mockImplementation(async () => responseOf(new Uint8Array([1, 2, 3])));
  decodeState.nextBuffer = audioBuffer([new Float32Array(1024)], 0.128);
  FakeWorker.instances.length = 0;
  resetAudioContexts();
});

afterEach(() => {
  // 模块级 Worker 单例跨用例存活：先让它「崩溃」触发模块侧终止与置空，隔离用例
  for (const worker of FakeWorker.instances) {
    if (!worker.terminated) worker.crash();
  }
  FakeWorker.instances.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  resetAudioContexts();
});

describe("Worker 扫描主路径（规则 2A.1 / 2A.3）", () => {
  it("字节以 transferable 传给 Worker，结果还原为 Float32Array 并缓存", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.ready);

    const worker = await waitForWorker();
    const request = await waitForScan(worker);

    // 压缩字节以 transferable 传递，探测时长一并带给 Worker；扫描阶段不再发网络请求
    expect(request.bytes).toBeInstanceOf(ArrayBuffer);
    expect(request.duration).toBe(1);
    const posted = worker.posted.find((entry) => entry.message === request);
    expect(posted?.transfer).toEqual([request.bytes]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    worker.reply({
      id: request.id,
      status: "ready",
      channels: [Float32Array.from([0.25, 0.5]).buffer],
      duration: 0.128,
    });

    const result = await pending;
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.peaks.duration).toBe(0.128);
    expect(Array.from(result.peaks.channels[0])).toEqual([0.25, 0.5]);
    // 主路径不创建 AudioContext
    expect(audioContexts).toHaveLength(0);

    // 结果入内存缓存：再次请求不再扫描、不再下载
    const again = await getAudioPeaks(KEYS.ready);
    expect(again).toMatchObject({ status: "ready" });
    expect(worker.scanRequests()).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("能力分支回退（规则 2A.4）", () => {
  it("Worker 报告回退时，用转回的原始字节走 decodeAudioData", async () => {
    stubProbe(1);
    decodeState.nextBuffer = audioBuffer([new Float32Array([0.5])], 0.064);
    const pending = getAudioPeaks(KEYS.fallback);

    const worker = await waitForWorker();
    const request = await waitForScan(worker);
    worker.reply({ id: request.id, status: "fallback", bytes: request.bytes });

    const result = await pending;
    expect(result.status).toBe("ready");
    expect(audioContexts).toHaveLength(1);
    expect(audioContexts[0].sampleRate).toBe(8000);
    if (result.status === "ready") {
      expect(Array.from(result.peaks.channels[0])).toEqual([0.5]);
    }
  });

  it("环境没有 AudioDecoder 时直接回退，不创建 Worker", async () => {
    vi.stubGlobal("AudioDecoder", undefined);
    stubProbe(1);
    decodeState.nextBuffer = audioBuffer([new Float32Array([0.3])], 0.064);

    const pending = getAudioPeaks(KEYS.noDecoder);
    await flushUntil(() => audioContexts.length > 0);
    const result = await pending;

    expect(result.status).toBe("ready");
    expect(FakeWorker.instances).toHaveLength(0);
    expect(audioContexts).toHaveLength(1);
  });

  it("Worker 构造失败（如 CSP 未放行）按能力分支回退", async () => {
    class BlockedWorker {
      constructor() {
        throw new Error("worker blocked");
      }
    }
    vi.stubGlobal("Worker", BlockedWorker);
    stubProbe(1);
    decodeState.nextBuffer = audioBuffer([new Float32Array([0.2])], 0.064);

    const pending = getAudioPeaks(KEYS.blocked);
    await flushUntil(() => audioContexts.length > 0);
    const result = await pending;

    expect(result.status).toBe("ready");
    expect(audioContexts).toHaveLength(1);
  });
});

describe("失败分类与超时（规则 2A.5 / 2A.7）", () => {
  it("扫描失败按 decode_failed 落定并进入会话失败记忆", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.failed);

    const worker = await waitForWorker();
    const request = await waitForScan(worker);
    worker.reply({ id: request.id, status: "failed" });

    const result = await pending;
    expect(result).toMatchObject({ status: "unavailable", error: "decode_failed" });

    // 终止性失败：重挂载不再扫描、不再下载
    const second = await getAudioPeaks(KEYS.failed);
    expect(second).toBe(result);
    expect(worker.scanRequests()).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("扫描超时：发送取消；Worker 回复 cancelled 后按超时落定且不缓存", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.timeout);

    const worker = await waitForWorker();
    const request = await waitForScan(worker);

    await vi.advanceTimersByTimeAsync(30_000);
    const cancel = worker.posted.find((entry) => entry.message.cancel);
    expect(cancel?.message.id).toBe(request.id);
    // Worker 已响应取消，无需终止
    expect(worker.terminated).toBe(false);

    worker.reply({ id: request.id, status: "cancelled" });
    const result = await pending;
    expect(result).toMatchObject({ status: "unavailable", error: "timeout" });

    // 超时是环境类：不进入失败记忆，下一次请求重新扫描
    const second = getAudioPeaks(KEYS.timeout);
    const next = await waitForScan(worker, 1);
    worker.reply({
      id: next.id,
      status: "ready",
      channels: [new Float32Array(16).fill(0.4).buffer],
      duration: 1,
    });
    await expect(second).resolves.toMatchObject({ status: "ready" });
  });

  it("取消后 Worker 无响应：终止并重建，结果仍为超时", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.hung);

    const worker = await waitForWorker();
    await waitForScan(worker);

    await vi.advanceTimersByTimeAsync(30_000); // 发出取消
    await vi.advanceTimersByTimeAsync(2_000); // 宽限期耗尽 → 终止

    const result = await pending;
    expect(result).toMatchObject({ status: "unavailable", error: "timeout" });
    expect(worker.terminated).toBe(true);

    // 下一次扫描使用重建的新 Worker
    const second = getAudioPeaks(KEYS.hung);
    const rebuilt = await waitForWorker(1);
    const next = await waitForScan(rebuilt);
    rebuilt.reply({
      id: next.id,
      status: "ready",
      channels: [new Float32Array(16).fill(0.1).buffer],
      duration: 1,
    });
    await expect(second).resolves.toMatchObject({ status: "ready" });
  });

  it("Worker 基础设施失败按 internal 落定：不缓存、下一次重建", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.crash);

    const worker = await waitForWorker();
    await waitForScan(worker);
    worker.crash();

    const result = await pending;
    expect(result).toMatchObject({ status: "unavailable", error: "internal" });
    expect(worker.terminated).toBe(true);

    // 环境类失败：下一次请求重新扫描（重建 Worker）
    const second = getAudioPeaks(KEYS.crash);
    const rebuilt = await waitForWorker(1);
    const next = await waitForScan(rebuilt);
    rebuilt.reply({
      id: next.id,
      status: "ready",
      channels: [new Float32Array(16).fill(0.6).buffer],
      duration: 1,
    });
    await expect(second).resolves.toMatchObject({ status: "ready" });
  });

  it("Worker 显式 error 回复：internal、terminate、下一次重建且不写失败记忆", async () => {
    stubProbe(1);
    // error 回复前先建立一个未失败的请求，确保错误终止只影响在途扫描
    const pending = getAudioPeaks(KEYS.error);

    const worker = await waitForWorker();
    const request = await waitForScan(worker);
    worker.reply({ id: request.id, status: "error" });

    const result = await pending;
    expect(result).toMatchObject({ status: "unavailable", error: "internal" });
    expect(worker.terminated).toBe(true);

    // internal 不写终止性失败记忆：下一次请求重新下载、重新扫描（重建 Worker）
    const second = getAudioPeaks(KEYS.error);
    const rebuilt = await waitForWorker(1);
    const next = await waitForScan(rebuilt);
    rebuilt.reply({
      id: next.id,
      status: "ready",
      channels: [new Float32Array(16).fill(0.55).buffer],
      duration: 1,
    });
    await expect(second).resolves.toMatchObject({ status: "ready" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("messageerror（反序列化失败）：internal、terminate，不挂到 30s 超时", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.messageError);
    const worker = await waitForWorker();
    await waitForScan(worker);

    worker.messageError();

    await expect(pending).resolves.toMatchObject({ status: "unavailable", error: "internal" });
    expect(worker.terminated).toBe(true);
  });

  it("ready 回复空声道 / 零时长：按畸形回复 internal，不当作有效峰值", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.emptyReady);
    const worker = await waitForWorker();
    const request = await waitForScan(worker);

    worker.reply({ id: request.id, status: "ready", channels: [], duration: 1 });
    await expect(pending).resolves.toMatchObject({ status: "unavailable", error: "internal" });
    expect(worker.terminated).toBe(true);

    // 零时长同样畸形：下一次请求用重建 Worker 验证
    const second = getAudioPeaks(KEYS.emptyReady);
    const rebuilt = await waitForWorker(1);
    const next = await waitForScan(rebuilt);
    rebuilt.reply({
      id: next.id,
      status: "ready",
      channels: [new Float32Array([0.5]).buffer],
      duration: 0,
    });
    await expect(second).resolves.toMatchObject({ status: "unavailable", error: "internal" });
  });

  it("ready 回复声道长度不一致 / 非 4 字节对齐：按畸形回复 internal", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.invalidReady);
    const worker = await waitForWorker();
    const request = await waitForScan(worker);

    worker.reply({
      id: request.id,
      status: "ready",
      channels: [new Float32Array(16).buffer, new Float32Array(15).buffer],
      duration: 1,
    });
    await expect(pending).resolves.toMatchObject({ status: "unavailable", error: "internal" });
    expect(worker.terminated).toBe(true);

    const second = getAudioPeaks(KEYS.invalidReady);
    const rebuilt = await waitForWorker(1);
    const next = await waitForScan(rebuilt);
    const misaligned = new ArrayBuffer(63);
    rebuilt.reply({
      id: next.id,
      status: "ready",
      channels: [misaligned],
      duration: 1,
    });
    await expect(second).resolves.toMatchObject({ status: "unavailable", error: "internal" });
  });

  it("ready 回复的稀疏 channels：按畸形回复 internal，空洞不会进入缓存", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.sparseReady);
    const worker = await waitForWorker();
    const request = await waitForScan(worker);
    const channels: ArrayBuffer[] = [new Float32Array(16).buffer];
    channels.length = 2;

    worker.reply({ id: request.id, status: "ready", channels, duration: 1 });

    await expect(pending).resolves.toMatchObject({ status: "unavailable", error: "internal" });
    expect(worker.terminated).toBe(true);
  });

  it("未知或畸形回复：internal 并 terminate，畸形负载不会从消息处理器抛出", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.malformed);

    const worker = await waitForWorker();
    const request = await waitForScan(worker);

    // 无 id / 抛错 getter / 归属失败的回复都代表 Worker 不可信：消息处理器不向外抛错，
    // 但必须终止 Worker，并把在途扫描按环境类落定
    expect(() => worker.reply(null)).not.toThrow();
    expect(() =>
      worker.reply({
        get id() {
          throw new Error("malformed id");
        },
      }),
    ).not.toThrow();
    worker.reply({ id: request.id + 1000, status: "ready" });

    const result = await pending;
    expect(result).toMatchObject({ status: "unavailable", error: "internal" });
    expect(worker.terminated).toBe(true);

    // 未知状态走同一条不可信回复路径：下一次请求使用重建后的 Worker
    const unknownPending = getAudioPeaks(KEYS.malformed);
    const rebuilt = await waitForWorker(1);
    const unknownRequest = await waitForScan(rebuilt);
    rebuilt.reply({ id: unknownRequest.id, status: "unknown" });
    await expect(unknownPending).resolves.toMatchObject({
      status: "unavailable",
      error: "internal",
    });
    expect(rebuilt.terminated).toBe(true);

    const second = getAudioPeaks(KEYS.malformed);
    const finalWorker = await waitForWorker(2);
    const next = await waitForScan(finalWorker);
    finalWorker.reply({
      id: next.id,
      status: "ready",
      channels: [new Float32Array(16).fill(0.35).buffer],
      duration: 1,
    });
    await expect(second).resolves.toMatchObject({ status: "ready" });
  });

  it("postMessage 同步抛错：internal、terminate，且不卡住队列与单飞", async () => {
    stubProbe(1);
    // postMessage 抛错的 Worker：扫描请求同步投递即失败，无需回复
    class ThrowingWorker extends FakeWorker {
      override postMessage(message: ScanMessage, transfer?: Transferable[]): void {
        this.throwOnPost = true;
        super.postMessage(message, transfer);
      }
    }
    globalThis.Worker = ThrowingWorker as unknown as typeof Worker;

    const pending = getAudioPeaks(KEYS.postThrow);
    const worker = await waitForWorker();
    await flushUntil(() => worker.posted.length > 0);
    expect(worker.throwOnPost).toBe(true);

    // 不依赖回复即可落定：internal 不进终止性失败记忆，后续请求仍可用
    expect(await pending).toMatchObject({ status: "unavailable", error: "internal" });
    expect(worker.terminated).toBe(true);
    globalThis.Worker = FakeWorker as unknown as typeof Worker;

    const retry = getAudioPeaks(KEYS.postThrow);
    const rebuilt = await waitForWorker(1);
    const next = await waitForScan(rebuilt);
    rebuilt.reply({
      id: next.id,
      status: "ready",
      channels: [new Float32Array(16).fill(0.15).buffer],
      duration: 1,
    });
    await expect(retry).resolves.toMatchObject({ status: "ready" });
  });

  it("取消信号 postMessage 抛错：timeout、terminate，不挂住队列与单飞", async () => {
    stubProbe(1);
    const pending = getAudioPeaks(KEYS.cancelPostThrow);

    const worker = await waitForWorker();
    await waitForScan(worker);
    // 仅取消投递抛错：类级开关会让初次请求也抛错，无法进入超时分支
    const originalPostMessage = worker.postMessage.bind(worker);
    worker.postMessage = ((message: ScanMessage, transfer?: Transferable[]) => {
      if (message.cancel) {
        worker.posted.push({ message, transfer });
        throw new Error("cancel postMessage failed");
      }
      originalPostMessage(message, transfer);
    }) as typeof worker.postMessage;

    await vi.advanceTimersByTimeAsync(30_000);

    await expect(pending).resolves.toMatchObject({ status: "unavailable", error: "timeout" });
    expect(worker.posted.some((entry) => entry.message.cancel)).toBe(true);
    expect(worker.terminated).toBe(true);

    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    const retry = getAudioPeaks(KEYS.cancelPostThrow);
    const rebuilt = await waitForWorker(1);
    const next = await waitForScan(rebuilt);
    rebuilt.reply({
      id: next.id,
      status: "ready",
      channels: [new Float32Array(16).fill(0.18).buffer],
      duration: 1,
    });
    await expect(retry).resolves.toMatchObject({ status: "ready" });
  });
});
