// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  inputs: [] as Array<{ disposed: boolean }>,
  sinkCalls: [] as number[][],
  sinkOptions: [] as unknown[],
  displayWidth: 1920,
  displayHeight: 1080,
  displayWidthReads: 0,
  firstTimestamp: 0,
  canReadFails: false,
  gate: null as Promise<void> | null,
  decode: (() => "canvas") as (tick: number) => "canvas" | "null" | "throw",
  revoked: [] as string[],
  created: 0,
}));

vi.mock("mediabunny", () => {
  class UrlSource {
    constructor(readonly source: unknown) {}
  }
  class Input {
    disposed = false;
    constructor() {
      harness.inputs.push(this);
    }
    async canRead(): Promise<boolean> {
      return !harness.canReadFails;
    }
    async getPrimaryVideoTrack() {
      return {
        canDecode: async () => true,
        getDisplayWidth: async () => {
          harness.displayWidthReads += 1;
          return harness.displayWidth;
        },
        getDisplayHeight: async () => harness.displayHeight,
        getFirstTimestamp: async () => harness.firstTimestamp,
      };
    }
    dispose(): void {
      this.disposed = true;
    }
  }
  class CanvasSink {
    constructor(_track: unknown, options: unknown) {
      harness.sinkOptions.push(options);
    }
    canvasesAtTimestamps(timestamps: number[]) {
      harness.sinkCalls.push(timestamps);
      const gate = harness.gate;
      return (async function* () {
        for (const timestamp of timestamps) {
          if (gate) await gate;
          const result = harness.decode(Math.round(timestamp * 30));
          if (result === "throw") throw new Error("decode failed");
          yield result === "null"
            ? null
            : { canvas: { width: 1, height: 1 }, timestamp, duration: 1 / 30 };
        }
      })();
    }
  }
  return { ALL_FORMATS: {}, UrlSource, Input, CanvasSink };
});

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

import {
  FilmstripRuntime,
  type FilmstripSubscriberSpec,
} from "@/features/canvas/timeline/editor/filmstrip-runtime";

const SRC = `1/aa/${"a".repeat(64)}`;
const SRC_B = `1/ab/${"b".repeat(64)}`;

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

    expect(harness.sinkCalls).toHaveLength(1);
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
    expect(harness.inputs[0]?.disposed).toBe(true);

    const floating = output({ cacheOnly: true });
    const offFloating = runtime.subscribe(floating.spec);
    // 元数据已缓存：同步排计划并交付命中块，无需等待调度器
    expect(floating.plans).toEqual([3]);
    expect(floating.tiles.size).toBe(3);
    expect([...floating.tiles.entries()]).toEqual([...first.tiles.entries()]);

    await flush();
    expect(harness.sinkCalls).toHaveLength(1);
    expect(harness.inputs).toHaveLength(1);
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
    expect(harness.inputs[0]?.disposed).toBe(true);

    const spec = output({ cacheOnly: true }).spec;
    const plan = runtime.cachedPlan(spec);
    expect(plan).not.toBeNull();
    const snapshot = runtime.cachedTiles(plan, SRC);
    expect([...snapshot.entries()]).toEqual([...first.tiles.entries()]);

    await flush();
    expect(harness.inputs).toHaveLength(1);
    expect(harness.sinkCalls).toHaveLength(1);
    expect(vi.mocked(URL.createObjectURL)).toHaveBeenCalledTimes(3);
    expect(harness.revoked).toHaveLength(0);
    runtime.dispose();
  });

  it("同步缓存快照在源元数据未缓存或缺块时返回空结果", async () => {
    const runtime = new FilmstripRuntime();
    const spec = output({ cacheOnly: true }).spec;
    expect(runtime.cachedPlan(spec)).toBeNull();
    expect([...runtime.cachedTiles(null, SRC)]).toEqual([]);

    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    offFirst();
    await flush();

    const partial = output({ clipIn: 1, clipOut: 2, cacheOnly: true }).spec;
    const plan = runtime.cachedPlan(partial);
    expect(plan).not.toBeNull();
    expect([...runtime.cachedTiles(plan, SRC).keys()]).toEqual([22]);
    runtime.dispose();
  });

  it("只读缓存订阅在源元数据未缓存时不开源、不排计划", async () => {
    const runtime = new FilmstripRuntime();
    const floating = output({ cacheOnly: true });
    const offFloating = runtime.subscribe(floating.spec);

    await flush();
    await flush();
    expect(harness.inputs).toHaveLength(0);
    expect(harness.sinkCalls).toHaveLength(0);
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

    // 相邻片段只共享 tick 22 的块，其余键不在缓存中
    const floating = output({ clipIn: 1, clipOut: 2, cacheOnly: true });
    const offFloating = runtime.subscribe(floating.spec);
    expect(floating.plans).toEqual([4]);
    expect([...floating.tiles.keys()]).toEqual([22]);

    await flush();
    expect(harness.sinkCalls).toHaveLength(1);
    expect(harness.inputs).toHaveLength(1);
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
    expect(harness.sinkCalls).toHaveLength(1);
    // 源栅格相邻片段会复用已缓存块（tick 22）；播放中只允许显示缓存，不启动新解码
    expect(second.tiles.size).toBe(1);

    runtime.setPlaybackActive(false);
    await vi.waitFor(() => expect(second.tiles.size).toBe(4));
    expect(harness.sinkCalls).toHaveLength(2);
    offSecond();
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
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));
    offFirst();
    gate.release?.();
    await flush();
    await flush();
    expect(first.tiles.size).toBe(0);
    expect(harness.inputs[0]?.disposed).toBe(true);

    harness.gate = null;
    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.sinkCalls).toHaveLength(2);
    offSecond();
    runtime.dispose();
  });

  it("源检查失败记录本次挂载负缓存，后续订阅不再打开源", async () => {
    harness.canReadFails = true;
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.inputs).toHaveLength(1));
    await flush();
    expect(first.plans).toHaveLength(0);

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await flush();
    await flush();
    expect(harness.inputs).toHaveLength(1);
    expect(second.plans).toHaveLength(0);
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("单块解码返回 null 只跳过该块并写负缓存，重订阅不重试", async () => {
    harness.decode = (tick) => (tick === 0 ? "null" : "canvas");
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(2));
    expect(first.tiles.has(0)).toBe(false);
    offFirst();

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.tiles.size).toBe(2));
    await flush();
    expect(harness.sinkCalls).toHaveLength(1);
    offSecond();
    runtime.dispose();
  });

  it("单块解码抛错后为剩余块重建迭代器，后续块继续解码", async () => {
    harness.decode = (tick) => (tick === 11 ? "throw" : "canvas");
    const runtime = new FilmstripRuntime();
    const { spec, tiles } = output();
    const off = runtime.subscribe(spec);
    await vi.waitFor(() => expect(tiles.size).toBe(2));
    expect(tiles.has(11)).toBe(false);
    // 抛错会关闭原生成器：运行时应为剩余块新建迭代器，而不是静默结束
    expect(harness.sinkCalls).toHaveLength(2);
    expect(harness.sinkCalls[1]).toHaveLength(1);
    off();
    runtime.dispose();
  });

  it("源已失败且无成功块、无其他需求时标记不可用，不因新几何重开流", async () => {
    harness.decode = () => "throw";
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(3));
    await flush();
    expect(first.tiles.size).toBe(0);

    const inputsBefore = harness.inputs.length;
    const second = output({ clipIn: 2, clipOut: 3 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));
    await flush();
    await flush();
    expect(second.tiles.size).toBe(0);
    expect(harness.inputs).toHaveLength(inputsBefore);
    expect(harness.sinkCalls).toHaveLength(3);
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("在途请求的等待者归零后失败只丢弃，不写键级负缓存", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    harness.decode = (tick) => (tick === 0 ? "null" : "canvas");
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));

    // 另一个片段保持会话存活；第一个片段的在途块随后在无等待者时失败
    const keeper = output({ clipIn: 2, clipOut: 3 });
    const offKeeper = runtime.subscribe(keeper.spec);
    await vi.waitFor(() => expect(keeper.plans).toHaveLength(1));

    offFirst();
    await flush();
    gate.release?.();
    await vi.waitFor(() => expect(keeper.tiles.size).toBe(keeper.plans[0] ?? 0));
    await flush();

    // 重新订阅同一计划：tick 0 若被错误写入负缓存会被跳过
    const retry = output();
    const offRetry = runtime.subscribe(retry.spec);
    await vi.waitFor(() => expect(retry.plans).toHaveLength(1));
    await vi.waitFor(() => expect(harness.sinkCalls.length).toBeGreaterThanOrEqual(3));
    const lastTicks = harness.sinkCalls[harness.sinkCalls.length - 1] ?? [];
    expect(lastTicks).toContain(0);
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
    expect(harness.inputs).toHaveLength(0);
    expect(plans).toHaveLength(0);

    runtime.setPlaybackActive(false);
    await vi.waitFor(() => expect(tiles.size).toBe(3));
    expect(harness.inputs).toHaveLength(1);
    off();
    runtime.dispose();
  });

  it("页面在订阅前变为隐藏时不打开源；恢复可见后按当前计划解码", async () => {
    // 构造时可见、首个订阅前已隐藏：监听注册较晚，不能依赖事件缓存可见性
    const visibility = vi
      .spyOn(Document.prototype, "visibilityState", "get")
      .mockReturnValue("hidden");
    const runtime = new FilmstripRuntime();
    const { spec, tiles, plans } = output();
    runtime.subscribe(spec);
    await flush();
    await flush();
    expect(harness.inputs).toHaveLength(0);
    expect(plans).toHaveLength(0);
    expect(tiles.size).toBe(0);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(tiles.size).toBe(3));
    expect(harness.inputs).toHaveLength(1);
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

      // 闲置 10 分钟远超 300s 墙钟预算，但没有解码工作发生
      clock += 10 * 60 * 1000;
      const second = output({ dpr: 2 });
      const offSecond = runtime.subscribe(second.spec);
      await vi.waitFor(() => expect(second.tiles.size).toBe(3));
      expect(harness.inputs).toHaveLength(2);
      // 重开只恢复 Input/轨道，显示尺寸元数据复用
      expect(harness.displayWidthReads).toBe(1);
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
      await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));
      // 解码已用掉 4.9s，编码只剩约 100ms；toBlob 不返回应触发单块超时
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(first.tiles.size).toBe(0);
      offFirst();

      const second = output({ clipIn: 2, clipOut: 3 });
      const offSecond = runtime.subscribe(second.spec);
      await vi.waitFor(() => expect(second.plans).toHaveLength(1));
      await flush();
      expect(harness.sinkCalls).toHaveLength(1);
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
        // 最后一块在块间预算检查之后把累计耗时带过 300s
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
      expect(harness.sinkCalls.length).toBe(callsBefore);
      offSecond();
      runtime.dispose();
    } finally {
      now.mockRestore();
    }
  });

  it("源级负缓存只阻止继续解码，已缓存块仍可显示", async () => {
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
    // 全部命中缓存，不再打开源或新建解码器
    expect(harness.sinkCalls.length).toBe(callsBefore);
    offAgain();
    runtime.dispose();
  });

  it("预算已满且条目都被相交片段引用时停止插入；释放引用后可继续", async () => {
    const runtime = new FilmstripRuntime();
    const first = output({ clipWidth: 1000, clipOut: 5 });
    const offFirst = runtime.subscribe(first.spec);
    // 第 11 块已解码并创建 URL，但引用保护使其无法插入，随即 revoke
    await vi.waitFor(() => expect(harness.created).toBe(11));
    expect(first.tiles.size).toBe(10);

    const second = output({ src: SRC_B, clipWidth: 1000, clipOut: 5 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(harness.created).toBe(12));
    expect(second.plans).toHaveLength(1);
    expect(second.tiles.size).toBe(0);

    offFirst();
    const third = output({ src: SRC_B, clipWidth: 1000, clipOut: 5 });
    const offThird = runtime.subscribe(third.spec);
    await vi.waitFor(() => expect(third.tiles.size).toBe(10));
    // 第二个订阅者首个因饱和未能插入的等待请求一直保留，引用释放后
    // 与第三个订阅者一起收到结果；若被丢弃或写负缓存，首个键会永久缺失
    expect(second.tiles.has(0)).toBe(true);
    expect(third.tiles.has(0)).toBe(true);
    expect(second.tiles.size).toBe(10);
    offSecond();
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
    expect(harness.sinkCalls).toHaveLength(1);

    runtime.setFrozen(false);
    expect(runtime.isFrozen).toBe(false);
    await flush();
    expect(harness.sinkCalls).toHaveLength(1);
    expect(harness.revoked).toEqual([]);
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("同源同 tick 订阅只打开一次源，按唯一键合并两个片段的计划", async () => {
    const runtime = new FilmstripRuntime();
    const first = output();
    const second = output({ clipIn: 1, clipOut: 2 });
    const offFirst = runtime.subscribe(first.spec);
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    await vi.waitFor(() => expect(second.tiles.size).toBe(4));

    expect(harness.inputs).toHaveLength(1);
    expect(harness.sinkCalls).toHaveLength(1);
    // 两个计划按缓存键合并为升序唯一 tick 列表
    expect(harness.sinkCalls[0]).toHaveLength(6);
    expect(new Set([...first.tiles.values(), ...second.tiles.values()]).size).toBe(6);
    expect(second.tiles.get(22)).toBe(first.tiles.get(22));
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
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));
    expect(harness.inputs).toHaveLength(1);
    expect(harness.sinkCalls).toHaveLength(1);

    gate.release?.();
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.inputs).toHaveLength(1);
    expect(harness.sinkCalls).toHaveLength(1);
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
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));

    const second = output();
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));
    offFirst();
    await flush();
    // 第二个订阅仍在等待同键：不能因第一个离开而 dispose 会话 Input
    expect(harness.inputs).toHaveLength(1);
    expect(harness.inputs[0]?.disposed).toBe(false);

    gate.release?.();
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(first.tiles.size).toBe(0);
    expect(harness.sinkCalls).toHaveLength(1);
    expect(harness.created).toBe(3);
    offSecond();
    await flush();
    expect(harness.inputs[0]?.disposed).toBe(true);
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
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));

    offFirst();
    offSecond();
    await flush();
    expect(harness.inputs).toHaveLength(1);
    expect(harness.inputs[0]?.disposed).toBe(true);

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
    expect(harness.inputs).toHaveLength(2);
    expect(harness.sinkCalls).toHaveLength(2);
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
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));
    offFirst();

    // 模拟 StrictMode 同一提交内的重建：微任务清扫前重新订阅
    const replacement = output();
    const offReplacement = runtime.subscribe(replacement.spec);
    gate.release?.();
    await vi.waitFor(() => expect(replacement.tiles.size).toBe(3));
    expect(harness.inputs).toHaveLength(1);
    expect(harness.sinkCalls).toHaveLength(1);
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
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));
    const second = output({ dpr: 2 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));

    gate.release?.();
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    await vi.waitFor(() => expect(second.tiles.size).toBe(3));
    expect(harness.inputs).toHaveLength(1);
    expect(harness.sinkCalls).toHaveLength(2);
    expect(harness.created).toBe(6);
    const options = harness.sinkOptions as Array<{ width: number; height: number }>;
    expect(new Set(options.map((option) => `${option.width}x${option.height}`)).size).toBe(2);
    expect(second.tiles.get(0)).not.toBe(first.tiles.get(0));
    offFirst();
    offSecond();
    runtime.dispose();
  });

  it("导出冻结停在中心门控：在途任务、订阅与 Input 不被取消，解冻后继续", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    harness.gate = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const runtime = new FilmstripRuntime();
    const first = output();
    const offFirst = runtime.subscribe(first.spec);
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));

    runtime.setFrozen(true);
    const second = output({ clipIn: 1, clipOut: 2 });
    const offSecond = runtime.subscribe(second.spec);
    await vi.waitFor(() => expect(second.plans).toHaveLength(1));
    await flush();
    expect(harness.inputs[0]?.disposed).toBe(false);
    expect(second.tiles.size).toBe(0);
    expect(harness.sinkCalls).toHaveLength(1);
    expect(harness.created).toBe(0);

    runtime.setFrozen(false);
    gate.release?.();
    await vi.waitFor(() => expect(first.tiles.size).toBe(3));
    await vi.waitFor(() => expect(second.tiles.size).toBe(4));
    expect(harness.inputs).toHaveLength(1);
    expect(harness.sinkCalls).toHaveLength(2);
    expect(harness.displayWidthReads).toBe(1);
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
    await vi.waitFor(() => expect(harness.sinkCalls).toHaveLength(1));
    offFirst();
    await flush();
    expect(harness.inputs[0]?.disposed).toBe(true);

    // 新请求先入队；旧批次仍挂在旧 gate 上，释放后必须按 epoch 丢弃而不是结算新请求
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
    expect(harness.inputs).toHaveLength(2);
    expect(harness.sinkCalls).toHaveLength(2);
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
