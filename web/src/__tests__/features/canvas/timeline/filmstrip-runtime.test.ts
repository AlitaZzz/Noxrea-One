// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  inputs: [] as Array<{ disposed: boolean }>,
  sinkCalls: [] as number[][],
  sinkOptions: [] as unknown[],
  displayWidth: 1920,
  displayHeight: 1080,
  displayWidthReads: 0,
  displayCacheAvailable: true,
  describeCalls: 0,
  describeGate: null as Promise<void> | null,
  failFirstDescribe: false,
  rejectFirstDescribe: false,
  firstTimestamp: 0,
  canReadFails: false,
  gate: null as Promise<void> | null,
  decode: (() => "canvas") as (tick: number) => "canvas" | "null" | "throw",
  revoked: [] as string[],
  created: 0,
}));

vi.mock("@/lib/file-access", () => ({
  resolveMediaUrlWithRetry: vi.fn(async (src: string) => ({
    url: `resolved:${src}`,
    delivery: "direct",
  })),
  credentialsForDelivery: vi.fn(() => "include"),
}));

vi.mock("@/features/canvas/timeline/editor/filmstrip", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/canvas/timeline/editor/filmstrip")>();
  // 缩小缓存预算以覆盖引用保护与 LRU 行为
  return { ...actual, FILMSTRIP_MAX_CACHE_BYTES: 1000 };
});

// 胶片帧源替身：记录请求与尺寸，按 tick 行为返回位图租约。
// 源可解码性/尺寸由导入阶段的会话探测提供，因此这里只模拟 Worker 解码边界。
vi.mock("@/features/canvas/timeline/source-probe", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/canvas/timeline/source-probe")>();
  return {
    ...actual,
    timelineVideoDisplaySize: () => {
      if (harness.canReadFails || !harness.displayCacheAvailable) return null;
      harness.displayWidthReads += 1;
      return { width: harness.displayWidth, height: harness.displayHeight };
    },
    rememberTimelineVideoDisplaySize: () => {
      harness.inputs.push({ disposed: false });
    },
  };
});

vi.mock("@/features/canvas/timeline/editor/filmstrip-frame-source", () => {
  class FakeFilmstripFrameSource {
    disposed = false;
    constructor() {
      // Input 生命周期断言沿用同一记录：每个源的会话建立/取消对应一次读写
      harness.inputs.push({ disposed: false });
    }
    async describe() {
      const call = harness.describeCalls + 1;
      harness.describeCalls = call;
      if (harness.describeGate) await harness.describeGate;
      if (harness.canReadFails || (harness.failFirstDescribe && call === 1)) return null;
      if (harness.rejectFirstDescribe && call === 1) throw new Error("describe failed");
      return { width: harness.displayWidth, height: harness.displayHeight };
    }
    async requestMany(request: {
      src: string;
      sourceTimes: readonly number[];
      width?: number;
      height?: number;
      signal?: AbortSignal;
    }) {
      const ticks = request.sourceTimes.map((time) => Math.round(time * 120_000));
      for (const tick of ticks) {
        harness.sinkOptions.push({
          width: request.width,
          height: request.height,
        });
        harness.sinkCalls.push([tick]);
      }
      const gate = harness.gate;
      if (gate) {
        await new Promise<void>((resolve) => {
          if (request.signal?.aborted) {
            resolve();
            return;
          }
          const done = (): void => {
            request.signal?.removeEventListener("abort", done);
            resolve();
          };
          gate.then(done, done);
          request.signal?.addEventListener("abort", done, { once: true });
        });
      }
      return ticks.map((tick) => {
        if (request.signal?.aborted) return null;
        const result = harness.decode(tick);
        if (result === "throw") throw new Error("decode failed");
        if (result === "null") return null;
        return {
          bitmap: { width: 1, height: 1, close: vi.fn() },
          close: () => undefined,
        };
      });
    }
    dispose() {
      this.disposed = true;
    }
  }
  return { WorkerFilmstripFrameSource: FakeFilmstripFrameSource };
});

import {
  FilmstripRuntime,
  type FilmstripSubscriberSpec,
} from "@/features/canvas/timeline/editor/filmstrip-runtime";

const SRC = `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}`;
const SRC_B = `01900000-0000-7000-8000-000000000001/ab/${"b".repeat(64)}`;

function output(overrides: Partial<FilmstripSubscriberSpec> = {}) {
  const tiles = new Map<number, string>();
  const plans: number[] = [];
  const spec: FilmstripSubscriberSpec = {
    src: SRC,
    clipIn: 0,
    clipOut: 1,
    clipWidth: 250,
    dpr: 1,
    onPlan: (plan) => plans.push(plan.tiles.length),
    onTile: (tick, url) => tiles.set(tick, url),
    ...overrides,
  };
  return { spec, tiles, plans };
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("FilmstripRuntime（10.15.3.3）", () => {
  beforeEach(() => {
    harness.inputs.length = 0;
    harness.sinkCalls.length = 0;
    harness.sinkOptions.length = 0;
    harness.displayWidth = 1920;
    harness.displayHeight = 1080;
    harness.displayWidthReads = 0;
    harness.displayCacheAvailable = true;
    harness.describeCalls = 0;
    harness.describeGate = null;
    harness.failFirstDescribe = false;
    harness.rejectFirstDescribe = false;
    harness.firstTimestamp = 0;
    harness.canReadFails = false;
    harness.gate = null;
    harness.decode = () => "canvas";
    harness.revoked.length = 0;
    harness.created = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
      callback(new Blob([new Uint8Array(100)], { type: "image/jpeg" }));
    });
    vi.spyOn(URL, "createObjectURL").mockImplementation(
      () => `blob:test/${harness.created++}`,
    );
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) =>
      harness.revoked.push(String(url)),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("共享缓存键：两个片段只解码一次并复用同一 URL", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    expect(first.plans).toEqual([3]);

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));

    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1);
    expect([...second.tiles.entries()]).toEqual([...first.tiles.entries()]);
    expect(vi.mocked(URL.createObjectURL)).toHaveBeenCalledTimes(3);
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("只读缓存订阅命中已缓存块，不重开源也不新建请求", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();
    await flush();

    const floating = output({ cacheOnly: true });
    const offFloating = runtime.subscribe(floating.spec);
    expect(floating.plans).toEqual([3]);
    expect(floating.tiles.size).toBe(3);
    expect([...floating.tiles.entries()]).toEqual([...first.tiles.entries()]);

    await flush();
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1);
    expect(vi.mocked(URL.createObjectURL)).toHaveBeenCalledTimes(3);
    offFloating();
    runtime.dispose();
  });

  it("同步缓存快照只返回已有块，不开源、不建请求也不改变引用", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();
    await flush();

    const spec = output({ cacheOnly: true }).spec;
    const plan = runtime.cachedPlan(spec);
    expect(plan).not.toBeNull();
    const snapshot = runtime.borrowCachedTiles(plan, SRC);
    expect([...snapshot.urls.entries()]).toEqual([...first.tiles.entries()]);

    await flush();
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1);
    expect(vi.mocked(URL.createObjectURL)).toHaveBeenCalledTimes(3);
    expect(harness.revoked).toHaveLength(0);
    runtime.dispose();
  });

  it("cachedPlan 与订阅按可视窗口只规划相交块（验收 1 收敛）", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();
    await flush();

    const full = runtime.cachedPlan(output({ cacheOnly: true }).spec);
    expect(full?.tiles).toHaveLength(3);
    // 窗口 [120,130) 只与第二块相交
    const windowed = runtime.cachedPlan(
      output({ cacheOnly: true, visibleStart: 120, visibleEnd: 130 }).spec,
    );
    expect(windowed?.tiles.map((tile) => tile.index)).toEqual([1]);
    expect(windowed?.ticks).toEqual([full!.tiles[1]!.tick]);
    runtime.dispose();

    // 正式订阅同样只按窗口登记解码：5000px 片段 46 块中只解窗口内的 2 块
    const wideRuntime = new FilmstripRuntime();
    const windowedStream = output({
      clipWidth: 5000,
      clipOut: 50,
      visibleStart: 2000,
      visibleEnd: 2100,
    });
    const offWindowed = wideRuntime.subscribe(windowedStream.spec);
    await vi.waitFor(() => expect(windowedStream.tiles.size).toBe(2));
    expect(windowedStream.plans[0]).toBe(2);
    offWindowed();
    wideRuntime.dispose();
  });

  it("同步缓存快照在源元数据未缓存或缺块时返回空结果", async () => {
    const runtime = new FilmstripRuntime();
    const spec = output({ cacheOnly: true }).spec;
    expect(runtime.cachedPlan(spec)).toBeNull();
    expect(runtime.borrowCachedTiles(null, SRC).urls.size).toBe(0);

    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();
    await flush();

    const partial = output({ clipIn: 1, clipOut: 2, cacheOnly: true }).spec;
    const plan = runtime.cachedPlan(partial);
    expect(plan).not.toBeNull();
    // 片段起点锚定后，入点不同的窗口不共享采样 tick
    expect([...runtime.borrowCachedTiles(plan, SRC).urls.keys()]).toEqual([]);
    runtime.dispose();
  });

  it("只读缓存订阅在源元数据未缓存时不开源、不排计划", async () => {
    const runtime = new FilmstripRuntime();
    const floating = output({ cacheOnly: true });
    const offFloating = runtime.subscribe(floating.spec);

    await flush();
    await flush();
    expect(harness.sinkCalls.length).toBe(0);
    expect(floating.plans).toHaveLength(0);
    expect(floating.tiles.size).toBe(0);
    offFloating();
    runtime.dispose();
  });

  it("只读缓存订阅缺块只保留海报，不为缺失键登记解码", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();
    await flush();

    const callsBefore = harness.sinkCalls.length;
    const floating = output({ clipOut: 1.5, clipWidth: 375, cacheOnly: true });
    const offFloating = runtime.subscribe(floating.spec);
    expect(floating.plans).toEqual([4]);
    // 浮层 tileCount=4：采样中心 26453/79360/132266，末块夹取到 outTick−1=179999；
    // 缓存命中前两个源时间 tick
    expect([...floating.tiles.keys()]).toEqual([26453, 79360]);

    await flush();
    expect(harness.sinkCalls.length).toBe(callsBefore);
    offFloating();
    runtime.dispose();
  });

  it("播放中暂停新解码（源元数据已缓存时只排计划），恢复后按当前计划继续", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();

    runtime.setPlaybackActive(true);
    const second = output({ clipIn: 1, clipOut: 2 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));
    await flush();
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1);
    expect(second.tiles.size).toBe(0);

    runtime.setPlaybackActive(false);
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(2);
    offSecond();
    runtime.dispose();
  });

  it("播放开始中止在途批次，恢复后重新请求且不写负缓存", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));
    const callsBeforePause = harness.sinkCalls.length;

    runtime.setPlaybackActive(true);
    await flush();
    await flush();
    expect(first.tiles.size).toBe(0);
    expect(harness.created).toBe(0);

    runtime.setPlaybackActive(false);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThan(callsBeforePause));
    gate.release?.();
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    expect(harness.created).toBe(3);
    offFirst();
    runtime.dispose();
  });

  it("拖动门控独立于播放：在途批次中止，结束后按当前计划恢复", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));
    const callsBeforeScrub = harness.sinkCalls.length;

    runtime.setScrubbingActive(true);
    await flush();
    await flush();
    expect(first.tiles.size).toBe(0);

    runtime.setScrubbingActive(false);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThan(callsBeforeScrub));
    gate.release?.();
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();
    runtime.dispose();
  });

  it("主动取消不写负缓存：重新订阅会重新打开源并解码", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));
    offFirst();
    gate.release?.();
    await flush();
    await flush();
    expect(first.tiles.size).toBe(0);

    harness.gate = null;
    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(2);
    offSecond();
    runtime.dispose();
  });

  it("源检查失败按次尝试记录；重新订阅会重新检查源", async () => {
    harness.canReadFails = true;
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await flush();
    await flush();
    expect(first.plans).toHaveLength(0);
    expect(harness.describeCalls).toBe(1);

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await flush();
    await flush();
    expect(second.plans).toHaveLength(0);
    // 新订阅是新一轮尝试：重新描述一次，不在订阅入口直接判死。
    expect(harness.describeCalls).toBe(2);
    expect(harness.sinkCalls.length).toBe(0);
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("会话探测缓存缺失时由 Worker 描述显示尺寸后继续排块", async () => {
    harness.displayCacheAvailable = false;
    const runtime = new FilmstripRuntime();
    const { spec, tiles, plans } = output();
    const off = runtime.subscribe(spec);
    await vi.waitFor(() => expect(tiles.size).toBe(3));
    expect(harness.describeCalls).toBe(1);
    expect(plans).toHaveLength(1);
    off();
    runtime.dispose();
  });

  it("等待 Worker 描述期间取消订阅只丢弃结果，不写源级负缓存", async () => {
    harness.displayCacheAvailable = false;
    const gate: { release: (() => void) | null } = { release: null };
    harness.describeGate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.describeCalls).toBe(1));
    offFirst();
    await flush();
    gate.release?.();
    await flush();
    await flush();
    harness.describeGate = null;

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.describeCalls).toBe(2);
    offSecond();
    runtime.dispose();
  });

  it("单块解码返回 null 只跳过该块并写负缓存，重订阅不重试", async () => {
    harness.decode = (tick) => (tick === 26453 ? "null" : "canvas");
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(2));
    expect(first.tiles.has(26453)).toBe(false);
    offFirst();

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.tiles.size).toBe(2));
    await flush();
    offSecond();
    runtime.dispose();
  });

  it("所有块解码失败时标记源不可用并保留海报回退", async () => {
    harness.decode = () => "throw";
    const runtime = new FilmstripRuntime();
    const { spec, tiles } = output();
    const off = runtime.subscribe(spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThan(0));
    await flush();
    expect(tiles.size).toBe(0);
    off();
    runtime.dispose();
  });

  it("源描述失败时通知当前订阅者；新的订阅重新尝试，再次失败时再通知一次", async () => {
    harness.canReadFails = true;
    const runtime = new FilmstripRuntime();
    const failed = vi.fn();
    const first = output({ onSourceFailed: failed });
    const offFirst = runtime.subscribe(first.spec);
    await flush();
    await flush();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledWith(SRC);

    // 共享状态层重新放行后的新订阅是新一轮尝试：不在订阅入口直接判死，
    // 而是重新描述源；仍然失败时再通知一次。
    const late = vi.fn();
    const offLate = runtime.subscribe(output({ onSourceFailed: late }).spec);
    expect(late).not.toHaveBeenCalled();
    await flush();
    await flush();
    expect(late).toHaveBeenCalledTimes(1);
    expect(late).toHaveBeenCalledWith(SRC);
    offFirst();
    offLate();
    runtime.dispose();
  });

  it("源级失败诊断回调在每次失败尝试内只触发一次，并携带失败原因", async () => {
    harness.canReadFails = true;
    const reasons: string[] = [];
    const runtime = new FilmstripRuntime({
      onSourceUnavailable: (reason) => reasons.push(reason),
    });
    const off = runtime.subscribe(output().spec);
    await flush();
    await flush();
    expect(reasons).toEqual(["describe-failed"]);

    // 失败尝试内的后续清扫/退订不得重复通知。
    off();
    await flush();
    expect(reasons).toEqual(["describe-failed"]);

    // 状态层重新放行后的新订阅是新一轮尝试：再次失败再通知一次。
    const offAgain = runtime.subscribe(output().spec);
    await flush();
    await flush();
    expect(reasons).toEqual(["describe-failed", "describe-failed"]);
    offAgain();
    runtime.dispose();
  });

  it("已取消尝试的迟到描述失败不得打断新尝试", async () => {
    // 元数据缓存缺失时才会走 Worker 描述；首个描述在途时取消并重新订阅，
    // 新尝试会以新 epoch 重新描述，旧尝试的迟到失败必须只丢弃。
    harness.displayCacheAvailable = false;
    harness.failFirstDescribe = true;
    let release: () => void = () => undefined;
    harness.describeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.describeCalls).toBe(1));
    offFirst();
    await flush();
    expect(harness.describeCalls).toBe(1);

    const failed = vi.fn();
    const retried = output({ onSourceFailed: failed });
    const offRetried = runtime.subscribe(retried.spec);
    release();
    await vi.waitFor(() => expect(retried.tiles.size).toBeGreaterThan(0));
    expect(harness.describeCalls).toBe(2);
    expect(failed).not.toHaveBeenCalled();
    offRetried();
    runtime.dispose();
  });

  it("已取消尝试的迟到描述异常不得打断新尝试", async () => {
    harness.displayCacheAvailable = false;
    harness.rejectFirstDescribe = true;
    let release: () => void = () => undefined;
    harness.describeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.describeCalls).toBe(1));
    offFirst();
    await flush();

    const failed = vi.fn();
    const retried = output({ onSourceFailed: failed });
    const offRetried = runtime.subscribe(retried.spec);
    release();
    await vi.waitFor(() => expect(retried.tiles.size).toBeGreaterThan(0));
    expect(harness.describeCalls).toBe(2);
    expect(failed).not.toHaveBeenCalled();
    offRetried();
    runtime.dispose();
  });

  it("全部块解码失败判定源不可用时通知订阅者一次", async () => {
    harness.decode = () => "throw";
    const runtime = new FilmstripRuntime();
    const failed = vi.fn();
    const { spec } = output({ onSourceFailed: failed });
    const off = runtime.subscribe(spec);
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith(SRC));
    expect(failed).toHaveBeenCalledTimes(1);
    await flush();
    await flush();
    expect(failed).toHaveBeenCalledTimes(1);
    off();
    runtime.dispose();
  });

  it("源级失败后重新订阅（状态层重新放行）清掉失败记忆并重新取帧", async () => {
    harness.decode = () => "throw";
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(3));
    await flush();
    expect(first.tiles.size).toBe(0);
    offFirst();
    await flush();

    // 手动重试成功后状态层恢复同一代理 URL：运行时必须重新描述/取帧，
    // 不能被上一轮的源级失败与键级负缓存永久拉黑。
    harness.decode = () => "canvas";
    const retried = output();
    const offRetried = runtime.subscribe(retried.spec);
    await vi.waitFor(() => expect(retried.tiles.size).toBeGreaterThan(0));
    offRetried();
    runtime.dispose();
  });

  it("在途请求的等待者归零后失败只丢弃，不写键级负缓存", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    harness.decode = (tick) => (tick === 26453 ? "null" : "canvas");
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));

    const keeper = output({ clipIn: 2, clipOut: 3 });
    const offKeeper = runtime.subscribe(keeper.spec);
    await vi.waitFor(() => expect(keeper.plans).toHaveLength(1));

    offFirst();
    await flush();
    gate.release?.();
    await vi.waitFor(() => expect(keeper.tiles.size).toBe(keeper.plans[0] ?? 0));
    await flush();

    const retry = output();
    const offRetry = runtime.subscribe(retry.spec);
    await vi.waitFor(() => expect(retry.plans).toHaveLength(1));
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(3));
    expect(harness.sinkCalls.flat()).toContain(26453);
    offKeeper();
    offRetry();
    runtime.dispose();
  });

  it("播放中不打开源、不排计划；恢复后按当前计划解码", async () => {
    const runtime = new FilmstripRuntime();
    runtime.setPlaybackActive(true);
    const { spec, tiles, plans } = output();
    const off = runtime.subscribe(spec);
    await flush();
    await flush();
    expect(harness.sinkCalls.length).toBe(0);
    expect(plans).toHaveLength(0);

    runtime.setPlaybackActive(false);
    await vi.waitFor(() => expect(tiles.size).toBe(3));
    off();
    runtime.dispose();
  });

  it("页面在订阅前变为隐藏时不打开源；恢复可见后按当前计划解码", async () => {
    const visibility = vi
      .spyOn(Document.prototype, "visibilityState", "get")
      .mockReturnValue("hidden");
    const runtime = new FilmstripRuntime();
    const { spec, tiles, plans } = output();
    runtime.subscribe(spec);
    await flush();
    await flush();
    expect(harness.sinkCalls.length).toBe(0);
    expect(plans).toHaveLength(0);
    expect(tiles.size).toBe(0);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(tiles.size).toBe(3));
    runtime.dispose();
  });

  it("单源预算只累计实际解码耗时：长时间闲置后仍可打开并解码新几何", async () => {
    let clock = 1000;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const runtime = new FilmstripRuntime();
      const first = output();
      const offFirst = runtime.subscribe(first.spec);
      await vi.waitFor(() => expect(first.tiles.size).toBe(3));
      offFirst();
      expect(harness.displayWidthReads).toBe(1);

      clock += 10 * 60 * 1000;
      const second = output({ dpr: 2 });
      const offSecond = runtime.subscribe(second.spec);
      await vi.waitFor(() => expect(second.tiles.size).toBe(3));
      offSecond();
      runtime.dispose();
    } finally {
      now.mockRestore();
    }
  });

  it("单块解码与编码共享 5 秒预算：编码超出剩余预算按超时处理", async () => {
    let clock = 1000;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      harness.decode = () => {
        clock += 4_900;
        return "canvas";
      };
      vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(() => undefined);

      const runtime = new FilmstripRuntime();
      const first = output();
      const offFirst = runtime.subscribe(first.spec);
      await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(first.tiles.size).toBe(0);
      offFirst();

      const second = output({ clipIn: 2, clipOut: 3 });
      const offSecond = runtime.subscribe(second.spec);
      await vi.waitFor(() => expect(second.plans).toHaveLength(1));
      await flush();
      expect(second.tiles.size).toBe(0);
      offSecond();
      runtime.dispose();
    } finally {
      now.mockRestore();
    }
  });

  it("末块工作把单源累计耗时带过 300 秒时，结算仍标记源不可用", async () => {
    let clock = 1000;
    let decodes = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      harness.decode = () => {
        decodes += 1;
        if (decodes === 3) clock += 301_000;
        return "canvas";
      };

      const runtime = new FilmstripRuntime();
      const first = output();
      const offFirst = runtime.subscribe(first.spec);
      await vi.waitFor(() => expect(first.tiles.size).toBe(3));
      offFirst();

      const callsBefore = harness.sinkCalls.length;
      const second = output({ clipIn: 2, clipOut: 3 });
      const offSecond = runtime.subscribe(second.spec);
      await vi.waitFor(() => expect(second.plans).toHaveLength(1));
      await flush();
      expect(second.tiles.size).toBe(0);
      expect(harness.sinkCalls.length).toBeLessThanOrEqual(callsBefore);
      offSecond();
      runtime.dispose();
    } finally {
      now.mockRestore();
    }
  });

  it("部分几何解码失败后，已缓存块仍可显示且不重新解码", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();

    harness.decode = () => "throw";
    const failing = output({ clipIn: 2, clipOut: 3 });
    const offFailing = runtime.subscribe(failing.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThan(1));
    await flush();
    expect(failing.tiles.size).toBe(0);
    offFailing();

    harness.decode = () => "canvas";
    const callsBefore = harness.sinkCalls.length;
    const again = output();
    const offAgain = runtime.subscribe(again.spec);
    await vi.waitFor(() => expect(again.tiles.size).toBe(3));
    expect(harness.sinkCalls.length).toBeLessThanOrEqual(callsBefore);
    offAgain();
    runtime.dispose();
  });

  it("预算已满且条目都被相交片段引用时停止插入；释放引用后可继续", async () => {
    const runtime = new FilmstripRuntime();
    const first = output({ clipWidth: 1200, clipOut: 5 });
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.created).toBe(11));
    expect(first.tiles.size).toBe(10);

    const second = output({ src: SRC_B, clipWidth: 1200, clipOut: 5 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(harness.created).toBeGreaterThanOrEqual(12));
    expect(second.plans).toHaveLength(1);
    expect(second.tiles.size).toBe(0);

    offFirst();
    const third = output({ src: SRC_B, clipWidth: 1200, clipOut: 5 });
    const offThird = runtime.subscribe(third.spec);
    await vi.waitFor(() => expect(third.tiles.size).toBe(10));
    expect(second.tiles.has(27555)).toBe(true);
    expect(third.tiles.has(27555)).toBe(true);
    expect(second.tiles.size).toBe(10);
    offSecond();
    offThird();
    runtime.dispose();
  });

  it("借出的缓存快照在交还前阻止 LRU 驱逐，交还后允许继续插入", async () => {
    const runtime = new FilmstripRuntime();
    const first = output({ clipWidth: 1200, clipOut: 5 });
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(10));
    offFirst();
    await flush();

    const cached = output({ clipWidth: 1200, clipOut: 5, cacheOnly: true }).spec;
    const plan = runtime.cachedPlan(cached);
    expect(plan).not.toBeNull();
    const snapshot = runtime.borrowCachedTiles(plan, SRC);
    expect(snapshot.keys).toHaveLength(10);
    expect(snapshot.urls.size).toBe(10);

    // 预算已满且全部条目被借出：新源无法插入，也不得撤销借出条目的 URL。
    const second = output({ src: SRC_B, clipWidth: 1200, clipOut: 5 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(harness.created).toBeGreaterThanOrEqual(11));
    await flush();
    expect(second.tiles.size).toBe(0);
    // 失败插入会撤销它自己新建的 URL，但借出的快照 URL 不得被撤销。
    const borrowedUrls = [...snapshot.urls.values()];
    for (const url of borrowedUrls) expect(harness.revoked).not.toContain(url);
    offSecond();

    runtime.releaseCachedTiles(snapshot.keys);
    const third = output({ src: SRC_B, clipWidth: 1200, clipOut: 5 });
    const offThird = runtime.subscribe(third.spec);
    await vi.waitFor(() => expect(third.tiles.size).toBeGreaterThan(0));
    expect(harness.revoked.length).toBeGreaterThan(0);
    offThird();
    runtime.dispose();
  });

  it("导出冻结保留已解块与 URL，解冻后沿用缓存不重新解码", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    const firstUrls = [...first.tiles.values()];
    expect(runtime.isFrozen).toBe(false);

    runtime.setFrozen(true);
    expect(runtime.isFrozen).toBe(true);
    expect(harness.revoked).toEqual([]);
    expect([...first.tiles.values()]).toEqual(firstUrls);

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await flush();
    expect([...second.tiles.entries()]).toEqual([...first.tiles.entries()]);
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1);

    runtime.setFrozen(false);
    expect(runtime.isFrozen).toBe(false);
    await flush();
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1);
    expect(harness.revoked).toEqual([]);
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("同源同 tick 订阅只打开一次源，按唯一键合并两个片段的计划", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const second = output({ clipOut: 1.5, clipWidth: 375 });
    const offFirst = runtime.subscribe(first.spec);
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    await vi.waitFor(() => expect(second.tiles.size).toBe(4));

    // 两个窗口共享采样中心 26453/79360；唯一 tick 共 5 个
    expect(new Set([...first.tiles.values(), ...second.tiles.values()]).size).toBe(5);
    expect(second.tiles.get(79360)).toBe(first.tiles.get(79360));
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("同键在途单飞：两个订阅共享一次解码并广播同一 URL", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1);

    gate.release?.();
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.created).toBe(3);
    expect([...second.tiles.entries()]).toEqual([...first.tiles.entries()]);
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("同键在途：先订阅者离开只释放自己的等待引用，剩余订阅者继续", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));
    offFirst();
    await flush();

    gate.release?.();
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(first.tiles.size).toBe(0);
    expect(harness.created).toBe(3);
    offSecond();
    await flush();
    runtime.dispose();
  });

  it("最后一个等待者退订才取消会话，晚到块丢弃且不写负缓存", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const second = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));

    offFirst();
    offSecond();
    await flush();

    gate.release?.();
    await flush();
    await flush();
    expect(first.tiles.size).toBe(0);
    expect(second.tiles.size).toBe(0);
    expect(harness.created).toBe(0);

    harness.gate = null;
    const third = output();
    const offThird = runtime.subscribe(third.spec);
    await vi.waitFor(() => expect(third.tiles.size).toBe(3));
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(2));
    expect(first.tiles.size).toBe(0);
    offThird();
    runtime.dispose();
  });

  it("同 tick 退订重订复用原请求，不另起同键解码", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));
    offFirst();

    const replacement = output();
    const offReplacement = runtime.subscribe(replacement.spec);
    gate.release?.();
    await vi.waitFor(() => expect(replacement.tiles.size).toBe(3));
    expect(harness.created).toBe(3);
    expect(first.tiles.size).toBe(0);
    offReplacement();
    runtime.dispose();
  });

  it("同源不同解码几何共享源会话，并按几何各自建批次", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));
    const second = output({ dpr: 2 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));

    gate.release?.();
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.created).toBe(6);
    const options = harness.sinkOptions as Array<{ width: number; height: number }>;
    expect(new Set(options.map((option) => `${option.width}x${option.height}`)).size).toBe(2);
    expect(second.tiles.get(26453)).not.toBe(first.tiles.get(26453));
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("导出冻结停在中心门控：在途任务与订阅不被取消，解冻后继续", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));

    runtime.setFrozen(true);
    const second = output({ clipIn: 1, clipOut: 2 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));
    await flush();
    expect(second.tiles.size).toBe(0);
    expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1);
    expect(harness.created).toBe(0);

    runtime.setFrozen(false);
    gate.release?.();
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.revoked).toEqual([]);
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("取消后的晚到批次按 epoch 丢弃，不结算同键新请求", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(1));
    offFirst();
    await flush();

    harness.gate = null;
    const replacement = output();
    const offReplacement = runtime.subscribe(replacement.spec);
    gate.release?.();
    await vi.waitFor(() => expect(replacement.tiles.size).toBe(3));
    expect(harness.created).toBe(3);
    await flush();
    await flush();
    expect(replacement.tiles.size).toBe(3);
    expect(harness.created).toBe(3);
    expect(first.tiles.size).toBe(0);
    offReplacement();
    runtime.dispose();
  });

  it("dispose 释放全部缓存 URL 并停止后续通知", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    const urls = [...first.tiles.values()];
    runtime.dispose();
    expect(vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => String(url))).toEqual(
      expect.arrayContaining(urls),
    );
    const after = output();
    const offAfter = runtime.subscribe(after.spec);
    await flush();
    expect(after.plans).toHaveLength(0);
    expect(after.tiles.size).toBe(0);
    offFirst();
    offAfter();
  });
});
