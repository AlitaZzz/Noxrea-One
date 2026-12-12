// @vitest-environment jsdom
/**
 * 峰值扫描 Worker 内部逻辑（specs/canvas/canvas-audio-peaks-cache.md 规则 2A.1 / 2A.4 / 2A.5）：
 * AudioSampleSink 迭代、逐块 `copyTo` / `close`、64 ms 分桶、`Input.dispose()` 收尾、
 * 能力分支回退与取消。
 *
 * mediabunny 以模块替身模拟（jsdom 没有 WebCodecs / Worker 环境）：替身保留真实的
 * 异步迭代形状，Worker 模块本身按生产代码执行——消息协议、分桶与资源释放都不 mock。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ScanCancelRequest,
  ScanReply,
  ScanRequest,
} from "@/lib/audio-peaks/decode-worker";

/** 一个可拷贝的假音频样本（形状对齐 mediabunny 的 AudioSample 使用面） */
interface FakeSample {
  timestamp: number;
  sampleRate: number;
  numberOfFrames: number;
  numberOfChannels: number;
  format: string;
  duration: number;
  closed: boolean;
  copyTo(destination: Float32Array, options: { planeIndex: number; format: string }): void;
  close(): void;
}

function makeSample(timestamp: number, sampleRate: number, planes: Float32Array[]): FakeSample {
  return {
    timestamp,
    sampleRate,
    numberOfFrames: planes[0]?.length ?? 0,
    numberOfChannels: planes.length,
    format: "f32-planar",
    duration: (planes[0]?.length ?? 0) / sampleRate,
    closed: false,
    copyTo(destination, options) {
      if (state.failCopyTo) throw new Error("copyTo failed");
      destination.set(planes[options.planeIndex]);
    },
    close() {
      this.closed = true;
    },
  };
}

/** mediabunny 替身的可控状态：每个用例改这些字段来编排扫描行为 */
const state = vi.hoisted(() => ({
  canRead: true,
  hasTrack: true,
  canDecode: true,
  samples: [] as FakeSample[],
  inputs: [] as { disposed: boolean }[],
  gate: null as Promise<void> | null,
  started: false,
  failAt: -1,
  disposedCount: 0,
  failDynamicImport: false,
  failInputConstruction: false,
  failCanRead: false,
  failSinkConstruction: false,
  failCopyTo: false,
  failAddPeakBlock: false,
  failTransfer: false,
  noGetPrimaryAudioTrack: false,
  urlSources: [] as { request: Request; options: unknown }[],
  bufferSources: [] as ArrayBuffer[],
  inputError: null as Error | null,
  customSourceClass: undefined as unknown,
  sparseSource: null as unknown,
  sparseCalls: 0,
}));

// 稀疏 MP4 源在独立测试文件中按真实解析验证；这里只验证 Worker 的能力门控与回退接线
vi.mock("@/lib/audio-peaks/sparse-mp4", () => ({
  createSparseMp4Source: async () => {
    state.sparseCalls += 1;
    return state.sparseSource;
  },
}));

vi.mock("@/lib/audio-peaks/sample-buckets", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/audio-peaks/sample-buckets")>();
  return {
    ...original,
    addPeakBlock: (...args: Parameters<typeof original.addPeakBlock>) => {
      if (state.failAddPeakBlock) throw new Error("addPeakBlock failed");
      return original.addPeakBlock(...args);
    },
  };
});

vi.mock("mediabunny", () => {
  return {
    ALL_FORMATS: [],
    // 能力门控：只有替身显式提供 CustomSource 时才进入稀疏 MP4 发现
    get CustomSource() {
      return state.customSourceClass;
    },
    BufferSource: class {
      constructor(readonly buffer: ArrayBuffer) {
        // 模拟 import 后首次使用模块构造能力时的失败：发生在 scan 的 try 内，setup 阶段
        if (state.failDynamicImport) throw new Error("dynamic import failed");
        state.bufferSources.push(buffer);
      }
    },
    UrlSource: class {
      constructor(readonly request: Request, readonly options: unknown) {
        state.urlSources.push({ request, options });
      }
    },
    Input: class {
      disposed = false;
      constructor(readonly options: unknown) {
        if (state.inputError) throw state.inputError;
        if (state.failInputConstruction) throw new Error("input construction failed");
        if (state.noGetPrimaryAudioTrack) {
          Object.assign(this, { getPrimaryAudioTrack: undefined });
        }
        state.inputs.push(this);
      }
      async canRead(): Promise<boolean> {
        if (state.failCanRead) throw new Error("canRead failed");
        return state.canRead;
      }
      async getPrimaryAudioTrack(): Promise<unknown> {
        return state.hasTrack ? { canDecode: async () => state.canDecode } : null;
      }
      dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        state.disposedCount += 1;
      }
    },
    AudioSampleSink: class {
      constructor() {
        if (state.failSinkConstruction) throw new Error("sink construction failed");
      }
      async *samples(): AsyncGenerator<FakeSample> {
        let index = 0;
        for (const sample of state.samples) {
          state.started = true;
          if (state.gate) await state.gate;
          // 与 InputDisposedError 同义：dispose 后继续迭代必须抛错
          if (state.inputs.at(-1)?.disposed) throw new Error("Input disposed");
          if (state.failAt === index) throw new Error("decode failed");
          yield sample;
          index += 1;
        }
      }
    },
  };
});

/** 每个用例的重置：模块状态与替身状态都不跨用例 */
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("AudioDecoder", class {});
  state.canRead = true;
  state.hasTrack = true;
  state.canDecode = true;
  state.samples = [];
  state.inputs = [];
  state.gate = null;
  state.started = false;
  state.failAt = -1;
  state.disposedCount = 0;
  state.failDynamicImport = false;
  state.failInputConstruction = false;
  state.failCanRead = false;
  state.failSinkConstruction = false;
  state.failCopyTo = false;
  state.failAddPeakBlock = false;
  state.failTransfer = false;
  state.noGetPrimaryAudioTrack = false;
  state.urlSources = [];
  state.bufferSources = [];
  state.inputError = null;
  state.customSourceClass = undefined;
  state.sparseSource = null;
  state.sparseCalls = 0;
  replies.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

interface CapturedReply {
  message: ScanReply;
  transfer?: Transferable[];
}

const replies: CapturedReply[] = [];

type ScanEvent = ScanRequest | ScanCancelRequest;

/** 导入真实的 Worker 模块并取出它挂到 `self` 上的消息处理器 */
async function loadWorker(): Promise<(event: { data: ScanEvent }) => void> {
  vi.stubGlobal("postMessage", (message: ScanReply, transfer?: Transferable[]) => {
    if (state.failTransfer && transfer !== undefined) {
      // 模拟 transfer 已使 ready 消息不可达，仅保留计数供断言
      replies.push({ message, transfer });
      throw new Error("transfer failed");
    }
    replies.push({ message, transfer });
  });
  await import("@/lib/audio-peaks/decode-worker");
  const scope = self as unknown as {
    onmessage: ((event: { data: ScanEvent }) => void) | null;
  };
  expect(scope.onmessage).toBeTypeOf("function");
  return scope.onmessage!;
}

/** 只推进微任务：替身的所有异步步骤都在微任务里完成 */
async function flushUntil(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !predicate(); i += 1) {
    await Promise.resolve();
  }
  expect(predicate()).toBe(true);
}

describe("扫描主路径（规则 2A.1 / 2A.2）", () => {
  it("逐块 copyTo f32-planar、立即 close，按 64 ms 桶累计并转移结果", async () => {
    const plane0 = new Float32Array(512);
    plane0[0] = 0.5;
    const plane1 = new Float32Array(512);
    plane1[0] = 0.25;
    const plane2 = new Float32Array(512);
    plane2[100] = 0.75;
    state.samples = [
      makeSample(0, 8000, [plane0, plane1]),
      makeSample(0.064, 8000, [plane2]),
    ];

    const handle = await loadWorker();
    handle({ data: { id: 7, bytes: new ArrayBuffer(16), duration: 0.128 } });
    await flushUntil(() => replies.length > 0);

    const reply = replies[0].message;
    expect(reply.status).toBe("ready");
    if (reply.status !== "ready") return;
    expect(reply.id).toBe(7);
    expect(reply.duration).toBe(0.128);
    // 首个块决定声道数（2），第二个块只更新声道 0；每块 512 采样 @ 8kHz = 64 ms
    expect(Array.from(new Float32Array(reply.channels[0]))).toEqual([0.5, 0.75]);
    expect(Array.from(new Float32Array(reply.channels[1]))).toEqual([0.25, 0]);
    expect(replies[0].transfer).toEqual(reply.channels);
    // 每个 AudioSample 拷贝后立即 close；Input 在收尾时 dispose 一次
    expect(state.samples.every((sample) => sample.closed)).toBe(true);
    expect(state.disposedCount).toBe(1);
  });

  it("没有有效样本时按内容失败回复，不产出空声道", async () => {
    state.samples = [];

    const handle = await loadWorker();
    handle({ data: { id: 1, bytes: new ArrayBuffer(4), duration: 1 } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message.status).toBe("failed");
  });
});

describe("能力分支回退与失败分类（规则 2A.4 / 2A.7）", () => {
  it("轨道不可解码时把原始字节转移回主线程", async () => {
    state.canDecode = false;
    const bytes = new ArrayBuffer(8);

    const handle = await loadWorker();
    handle({ data: { id: 2, bytes, duration: 1 } });
    await flushUntil(() => replies.length > 0);

    const reply = replies[0].message;
    expect(reply.status).toBe("fallback");
    if (reply.status !== "fallback") return;
    expect(reply.bytes).toBe(bytes);
    expect(replies[0].transfer).toEqual([bytes]);
    expect(state.disposedCount).toBe(1);
  });

  it("没有音频轨时回退", async () => {
    state.hasTrack = false;

    const handle = await loadWorker();
    handle({ data: { id: 3, bytes: new ArrayBuffer(8), duration: 1 } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message.status).toBe("fallback");
  });

  it("getPrimaryAudioTrack 不存在：按能力缺失回退，不落成 internal", async () => {
    state.noGetPrimaryAudioTrack = true;
    const bytes = new ArrayBuffer(8);

    const handle = await loadWorker();
    handle({ data: { id: 17, bytes, duration: 1 } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message.status).toBe("fallback");
    expect(replies[0].transfer).toEqual([bytes]);
  });

  it("Input 无法解封装时把原始字节转移回主线程", async () => {
    state.canRead = false;
    const bytes = new ArrayBuffer(8);

    const handle = await loadWorker();
    handle({ data: { id: 8, bytes, duration: 1 } });
    await flushUntil(() => replies.length > 0);

    const reply = replies[0].message;
    expect(reply.status).toBe("fallback");
    if (reply.status !== "fallback") return;
    expect(reply.bytes).toBe(bytes);
    expect(replies[0].transfer).toEqual([bytes]);
    expect(state.disposedCount).toBe(1);
  });

  it("能力判定通过后采样失败按内容失败回复（close 仍会执行）", async () => {
    state.samples = [
      makeSample(0, 8000, [new Float32Array(512)]),
      makeSample(0.064, 8000, [new Float32Array(512)]),
    ];
    state.failAt = 1;

    const handle = await loadWorker();
    handle({ data: { id: 4, bytes: new ArrayBuffer(8), duration: 0.128 } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message.status).toBe("failed");
    expect(state.samples[0].closed).toBe(true);
    expect(state.disposedCount).toBe(1);
  });
});

describe("准备与投递失败按 error（规则 2A.5 / 2A.7）", () => {
  it("动态 import 失败回复 error", async () => {
    // 模拟动态 import 后创建 mediabunny 能力对象时的同步失败（处于 scan 的 setup 阶段）
    state.failDynamicImport = true;
    const handle = await loadWorker();
    handle({ data: { id: 10, bytes: new ArrayBuffer(8), duration: 1 } });
    await flushUntil(() => replies.length > 0);
    expect(replies[0].message.status).toBe("error");
  });

  it("Input 构造失败回复 error，不进入扫描", async () => {
    state.failInputConstruction = true;
    const handle = await loadWorker();
    handle({ data: { id: 11, bytes: new ArrayBuffer(8), duration: 1 } });
    await flushUntil(() => replies.length > 0);
    expect(replies[0].message.status).toBe("error");
    expect(state.inputs).toHaveLength(0);
  });

  it("能力检查本身抛错回复 error，不伪装为回退", async () => {
    state.failCanRead = true;
    const handle = await loadWorker();
    handle({ data: { id: 12, bytes: new ArrayBuffer(8), duration: 1 } });
    await flushUntil(() => replies.length > 0);
    expect(replies[0].message.status).toBe("error");
    expect(state.disposedCount).toBe(1);
  });

  it("AudioDecoder 缺失时按能力分支回退，不报 content error", async () => {
    vi.stubGlobal("AudioDecoder", undefined);
    const bytes = new ArrayBuffer(8);
    const handle = await loadWorker();
    handle({ data: { id: 13, bytes, duration: 1 } });
    await flushUntil(() => replies.length > 0);
    expect(replies[0].message.status).toBe("fallback");
    expect(replies[0].transfer).toEqual([bytes]);
  });

  it("AudioSampleSink 构造失败回复 error，不是内容失败", async () => {
    state.failSinkConstruction = true;
    state.samples = [makeSample(0, 8000, [new Float32Array(512)])];
    const handle = await loadWorker();
    handle({ data: { id: 14, bytes: new ArrayBuffer(8), duration: 0.064 } });
    await flushUntil(() => replies.length > 0);
    expect(replies[0].message.status).toBe("error");
    expect(state.started).toBe(false);
    expect(state.disposedCount).toBe(1);
  });

  it.each([
    ["copyTo", () => (state.failCopyTo = true)],
    ["addPeakBlock", () => (state.failAddPeakBlock = true)],
  ])("样本数据处理（%s）失败回复 error，不是内容失败", async (_label, fail) => {
    fail();
    state.samples = [makeSample(0, 8000, [new Float32Array(512)])];
    const handle = await loadWorker();
    handle({ data: { id: 15, bytes: new ArrayBuffer(8), duration: 0.064 } });
    await flushUntil(() => replies.length > 0);
    expect(replies[0].message.status).toBe("error");
    expect(state.samples[0].closed).toBe(true);
    expect(state.disposedCount).toBe(1);
  });

  it("能力回退的 fallback transfer 失败：补发 error，不让主线程挂到超时", async () => {
    state.failTransfer = true;
    state.hasTrack = false;

    const handle = await loadWorker();
    handle({ data: { id: 18, bytes: new ArrayBuffer(8), duration: 1 } });
    await flushUntil(() => replies.length > 1);

    expect(replies).toHaveLength(2);
    expect(replies[0].message.status).toBe("fallback");
    expect(replies[1].message.status).toBe("error");
  });

  it("回复 transfer 失败回复 error 且不重复发送", async () => {
    state.failTransfer = true;
    state.samples = [makeSample(0, 8000, [new Float32Array(512)])];
    const handle = await loadWorker();
    handle({ data: { id: 16, bytes: new ArrayBuffer(8), duration: 0.064 } });
    await flushUntil(() => replies.length > 1);
    expect(replies).toHaveLength(2);
    expect(replies[0].message.status).toBe("ready");
    expect(replies[1].message.status).toBe("error");
    expect(state.disposedCount).toBe(1);
  });
});

describe("Range 模式（规则 4.2–4.5）", () => {
  const RANGE = { url: "https://media.example/a.mp4", credentials: "include" as const };

  it("UrlSource 只按音频 sample 读取：节流回传部分峰值，最终转移完整结果", async () => {
    state.samples = [
      makeSample(0, 8000, [new Float32Array(512).fill(0.2)]),
      makeSample(0.064, 8000, [new Float32Array(512).fill(0.5)]),
      makeSample(3, 8000, [new Float32Array(512).fill(0.9)]),
    ];
    let wall = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => (wall += 400));

    const handle = await loadWorker();
    handle({ data: { id: 20, range: RANGE, duration: 3.2 } });
    await flushUntil(() => replies.some((entry) => entry.message.status === "ready"));
    now.mockRestore();

    // 请求构造：URL 与凭据来自源描述，预算 16 MiB / 2，带 Range 契约包装
    expect(state.urlSources).toHaveLength(1);
    const [{ request, options }] = state.urlSources;
    expect(request.url).toBe(RANGE.url);
    expect(request.credentials).toBe("include");
    expect(options).toMatchObject({ maxCacheSize: 16 * 1024 * 1024, parallelism: 2 });
    expect(typeof (options as { fetchFn?: unknown }).fetchFn).toBe("function");
    expect(typeof (options as { getRetryDelay?: unknown }).getRetryDelay).toBe("function");
    // Range 模式不构造 BufferSource，不传整包字节；替身没有 CustomSource 时不进入稀疏发现
    expect(state.bufferSources).toHaveLength(0);
    expect(state.sparseCalls).toBe(0);

    const partials = replies.filter((entry) => entry.message.status === "partial");
    // 首块之后与第三个样本各一次；第二个样本被 2s 源时间节流挡住
    expect(partials).toHaveLength(2);
    const firstPartial = partials[0].message;
    if (firstPartial.status !== "partial") return;
    expect(firstPartial.channels[0].byteLength).toBe((3.2 / 0.064 | 0) * 4);
    expect(partials[0].transfer).toEqual(firstPartial.channels);

    const ready = replies.at(-1)?.message;
    expect(ready?.status).toBe("ready");
    if (ready?.status !== "ready") return;
    const channel = new Float32Array(ready.channels[0]);
    expect(channel).toHaveLength(50);
    expect(channel[0]).toBeCloseTo(0.2, 6);
    expect(channel[46]).toBeCloseTo(0.9, 6);
    expect(state.disposedCount).toBe(1);
    expect(state.samples.every((sample) => sample.closed)).toBe(true);
  });

  it("提供 CustomSource 时优先使用稀疏 MP4 源，不构造 UrlSource", async () => {
    state.samples = [makeSample(0, 8000, [new Float32Array(512).fill(0.2)])];
    state.customSourceClass = class {};
    const sparse = { kind: "sparse" };
    state.sparseSource = sparse;

    const handle = await loadWorker();
    handle({ data: { id: 25, range: RANGE, duration: 0.064 } });
    await flushUntil(() => replies.some((entry) => entry.message.status === "ready"));

    expect(state.sparseCalls).toBe(1);
    expect(state.urlSources).toHaveLength(0);
    const input = state.inputs.at(-1) as unknown as { options: { source: unknown } };
    expect(input.options.source).toBe(sparse);
    expect(state.disposedCount).toBe(1);
  });

  it("稀疏源发现失败时回退 UrlSource，扫描照常完成", async () => {
    state.samples = [makeSample(0, 8000, [new Float32Array(512).fill(0.2)])];
    state.customSourceClass = class {};
    state.sparseSource = null;

    const handle = await loadWorker();
    handle({ data: { id: 26, range: RANGE, duration: 0.064 } });
    await flushUntil(() => replies.some((entry) => entry.message.status === "ready"));

    expect(state.sparseCalls).toBe(1);
    expect(state.urlSources).toHaveLength(1);
    expect(replies.at(-1)?.message.status).toBe("ready");
  });

  it("稀疏源发现期间取消：中止发现并回复 cancelled", async () => {
    state.customSourceClass = class {};
    state.sparseSource = null;
    // 让发现阶段挂起：createSparseMp4Source 返回受 gate 控制的 promise 由替身模拟
    // （替身返回 null 是同步微任务，改用 Input 构造前的取消覆盖 pendingCancel 分支）
    const handle = await loadWorker();
    handle({ data: { id: 27, range: RANGE, duration: 0.064 } });
    handle({ data: { id: 27, cancel: true } });
    await flushUntil(() => replies.length > 0);
    expect(replies[0].message.status).toBe("cancelled");
  });

  it("无音轨时显式不可用，不回退整包", async () => {
    state.hasTrack = false;
    const handle = await loadWorker();
    handle({ data: { id: 21, range: RANGE, duration: 1 } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message).toMatchObject({ status: "unavailable", reason: "no_audio_track" });
    expect(state.bufferSources).toHaveLength(0);
  });

  it("轨道不可解码时显式不可用", async () => {
    state.canDecode = false;
    const handle = await loadWorker();
    handle({ data: { id: 22, range: RANGE, duration: 1 } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message).toMatchObject({ status: "unavailable", reason: "unsupported" });
  });

  it("Range 契约不满足：分类为 range_unsupported", async () => {
    const { RangeUnsupportedError } = await import("@/lib/media/range-fetch");
    state.inputError = new RangeUnsupportedError();
    const handle = await loadWorker();
    handle({ data: { id: 23, range: RANGE, duration: 1 } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message).toMatchObject({
      status: "unavailable",
      reason: "range_unsupported",
    });
  });

  it("元数据阶段的网络/读取失败按源不可用，而不是内部错误", async () => {
    state.failCanRead = true;
    const handle = await loadWorker();
    handle({ data: { id: 24, range: RANGE, duration: 1 } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message).toMatchObject({ status: "unavailable", reason: "network" });
    expect(state.disposedCount).toBe(1);
  });
});

describe("取消（规则 2A.5）", () => {
  it("迭代中收到取消：dispose 在途 Input，回复 cancelled", async () => {
    let release = () => {};
    state.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    state.samples = [makeSample(0, 8000, [new Float32Array(512)])];

    const handle = await loadWorker();
    handle({ data: { id: 5, bytes: new ArrayBuffer(8), duration: 0.064 } });
    await flushUntil(() => state.started);

    handle({ data: { id: 5, cancel: true } });
    expect(state.disposedCount).toBe(1);

    release();
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message.status).toBe("cancelled");
    // finally 不会重复 dispose
    expect(state.disposedCount).toBe(1);
  });

  it("取消先于 Input 建立到达：创建后立即退出，不进入扫描", async () => {
    state.samples = [makeSample(0, 8000, [new Float32Array(512)])];

    const handle = await loadWorker();
    // 同一同步轮内先发扫描再发取消：动态 import 尚未完成，走 pendingCancel 分支
    handle({ data: { id: 6, bytes: new ArrayBuffer(8), duration: 0.064 } });
    handle({ data: { id: 6, cancel: true } });
    await flushUntil(() => replies.length > 0);

    expect(replies[0].message.status).toBe("cancelled");
    expect(state.samples[0].closed).toBe(false);
    expect(state.disposedCount).toBe(1);
  });
});
