// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchVideoPreviews } from "@/features/canvas/api/file-api";
import {
  type FilmstripPlan,
  planFilmstrip,
} from "@/features/canvas/timeline/editor/filmstrip";
import {
  type FilmstripCachedSnapshot,
  FilmstripRuntimeProvider,
  type FilmstripSubscriberSpec,
} from "@/features/canvas/timeline/editor/filmstrip-runtime";
import {
  TimelineProxySourceProvider,
  TimelineProxySources,
} from "@/features/canvas/timeline/editor/timeline-proxy-sources";
import { TimelineClipFilmstrip } from "@/features/canvas/timeline/editor/TimelineClipFilmstrip";
import type { ProxyMediaCache } from "@/features/canvas/timeline/source/proxy-media-cache";
import { clearSpriteImages } from "@/features/canvas/timeline/source/sprite-image-cache";

vi.mock("@/features/canvas/api/file-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/canvas/api/file-api")>();
  return { ...actual, fetchVideoPreviews: vi.fn() };
});

vi.mock("@/lib/file-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/file-access")>();
  return {
    ...actual,
    resolveMediaUrlString: vi.fn((url: string) => Promise.resolve(url)),
  };
});

const SRC = `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}`;
const POSTER_URL = "https://media.test/poster.webp";

const PLAN: FilmstripPlan = {
  tileHeight: 62,
  displayTileWidth: 99.56,
  decodeWidth: 114,
  decodeHeight: 64,
  tiles: [
    { index: 0, left: 0, width: 99.56, tick: 0 },
    { index: 1, left: 99.56, width: 99.56, tick: 10 },
  ],
  ticks: [0, 10],
};

const PLAN3: FilmstripPlan = {
  ...PLAN,
  tiles: [
    { index: 0, left: 0, width: 99.56, tick: 0 },
    { index: 1, left: 99.56, width: 99.56, tick: 10 },
    { index: 2, left: 199.12, width: 99.56, tick: 20 },
  ],
  ticks: [0, 10, 20],
};

class FakeRuntime {
  specs: FilmstripSubscriberSpec[] = [];
  cachedSpecs: Array<Omit<FilmstripSubscriberSpec, "onPlan" | "onTile">> = [];
  unsubscribed = 0;
  cachedPlan(spec: Omit<FilmstripSubscriberSpec, "onPlan" | "onTile">): FilmstripPlan | null {
    this.cachedSpecs.push(spec);
    return null;
  }
  borrowCachedTiles(): FilmstripCachedSnapshot {
    return { urls: new Map(), keys: [] };
  }
  releaseCachedTiles(): void {}
  subscribe(spec: FilmstripSubscriberSpec): () => void {
    this.specs.push(spec);
    return () => {
      this.unsubscribed += 1;
    };
  }
  setPlaybackActive(): void {}
  setFrozen(): void {}
  dispose(): void {}
}

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observed = new Set<Element>();
  readonly callback: IntersectionObserverCallback;
  disconnected = 0;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(element: Element): void {
    this.observed.add(element);
  }

  unobserve(element: Element): void {
    this.observed.delete(element);
  }

  disconnect(): void {
    this.disconnected += 1;
    this.observed.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(states: boolean | readonly boolean[]): void {
    const target = [...this.observed][0];
    if (!target) throw new Error("observer has no observed element");
    const batch: readonly boolean[] = Array.isArray(states) ? states : [states];
    this.callback(
      batch.map(
        (isIntersecting) => ({ isIntersecting, target }) as unknown as IntersectionObserverEntry,
      ),
      this as unknown as IntersectionObserver,
    );
  }
}

function latestObserver(): FakeIntersectionObserver {
  const observer = FakeIntersectionObserver.instances.at(-1);
  if (!observer) throw new Error("no observer created");
  return observer;
}

function renderFilmstrip(
  runtime: FakeRuntime,
  props: Partial<{
    clipIn: number;
    clipOut: number;
    clipWidth: number;
    suspended: boolean;
    cacheOnly: boolean;
    initialSnapshot: boolean;
    posterUrl: string | null;
    posterReloadToken: number;
    posterSize: { width: number; height: number } | null;
    trimPreview: boolean;
  }> = {},
) {
  const scrollRoot = { current: document.createElement("div") };
  const view = render(
    <FilmstripRuntimeProvider value={runtime as never}>
      <TimelineClipFilmstrip
        src={SRC}
        clipIn={props.clipIn ?? 0}
        clipOut={props.clipOut ?? 2}
        clipWidth={props.clipWidth ?? 200}
        scrollRoot={scrollRoot}
        suspended={props.suspended ?? false}
        cacheOnly={props.cacheOnly ?? props.trimPreview ?? false}
        initialSnapshot={props.initialSnapshot ?? false}
        posterUrl={props.posterUrl === undefined ? POSTER_URL : props.posterUrl}
        posterReloadToken={props.posterReloadToken ?? 0}
        posterSize={props.posterSize ?? null}
      />
    </FilmstripRuntimeProvider>,
  );
  return { ...view, scrollRoot };
}

function srcsOf(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("img")).map((image) => image.getAttribute("src") ?? "");
}

function layoutRect(left: number, width: number, height = 62): DOMRect {
  return {
    left,
    right: left + width,
    top: 0,
    bottom: height,
    width,
    height,
    x: left,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

function renderSuspended(runtime: FakeRuntime, container: HTMLElement): void {
  act(() => {
    render(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineClipFilmstrip
          src={SRC}
          clipIn={0}
          clipOut={2}
          clipWidth={200}
          scrollRoot={{ current: null }}
          suspended
          posterUrl={POSTER_URL}
        />
      </FilmstripRuntimeProvider>,
      { container },
    );
  });
}

function renderResumed(runtime: FakeRuntime, container: HTMLElement): void {
  act(() => {
    render(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineClipFilmstrip
          src={SRC}
          clipIn={0}
          clipOut={2}
          clipWidth={200}
          scrollRoot={{ current: null }}
          suspended={false}
          posterUrl={POSTER_URL}
        />
      </FilmstripRuntimeProvider>,
      { container },
    );
  });
}

const initialDprDescriptor = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");

function setDevicePixelRatio(value: number): void {
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value });
}

function installMatchMediaStub(): { queries: string[]; change: () => void } {
  const listeners = new Set<() => void>();
  const queries: string[] = [];
  const matchMedia = vi.fn((query: string) => {
    queries.push(query);
    return {
      matches: false,
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: () => void) => {
        listeners.delete(listener);
      },
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
  });
  vi.stubGlobal("matchMedia", matchMedia);
  return {
    queries,
    change: () => {
      for (const listener of [...listeners]) listener();
    },
  };
}

describe("TimelineClipFilmstrip（10.15.3.4 / 10.15.12）", () => {
  beforeEach(() => {
    FakeIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    if (initialDprDescriptor) {
      Object.defineProperty(window, "devicePixelRatio", initialDprDescriptor);
    } else {
      Reflect.deleteProperty(window, "devicePixelRatio");
    }
  });

  it("相交后才订阅；缺块槽位按同几何渲染回退块，tile 就绪后原位替换", () => {
    const runtime = new FakeRuntime();
    const { container } = renderFilmstrip(runtime);
    expect(runtime.specs).toHaveLength(0);

    act(() => latestObserver().trigger(true));
    expect(runtime.specs).toHaveLength(1);
    const spec = runtime.specs[0];
    expect(spec.clipWidth).toBe(200);

    // 元数据缓存后显示计划按实时宽度生成；解码未就时每个槽位渲染同几何回退块
    runtime.cachedPlan = () => PLAN;
    act(() => spec.onPlan(PLAN));
    const fallbacks = container.querySelectorAll("img");
    expect(fallbacks).toHaveLength(2);
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
    expect(Number.parseFloat(fallbacks[0].style.left)).toBeCloseTo(0, 5);
    expect(Number.parseFloat(fallbacks[0].style.width)).toBeCloseTo(99.56, 5);
    expect(Number.parseFloat(fallbacks[1].style.left)).toBeCloseTo(99.56, 5);
    expect(fallbacks[0].getAttribute("alt")).toBe("");
    expect(fallbacks[0].getAttribute("draggable")).toBe("false");
    expect(fallbacks[0].getAttribute("decoding")).toBe("async");

    // 真实块就绪：同槽位原位替换，left/width 不变
    act(() => {
      spec.onTile(0, "blob:first");
      spec.onTile(10, "blob:second");
    });
    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(2);
    expect(srcsOf(container)).toEqual(["blob:first", "blob:second"]);
    expect(Number.parseFloat(images[0].style.left)).toBeCloseTo(0, 5);
    expect(Number.parseFloat(images[0].style.width)).toBeCloseTo(99.56, 5);
    expect(Number.parseFloat(images[1].style.left)).toBeCloseTo(99.56, 5);

    const layer = container.querySelector<HTMLElement>("[data-timeline-filmstrip]");
    expect(layer).not.toBeNull();
    expect(layer?.getAttribute("aria-hidden")).toBe("true");
    expect(layer?.className).toContain("pointer-events-none");
  });

  it("代理就绪时以代理逻辑 URL 订阅；结算前不订阅，解码失败显示占位不回退", async () => {
    const proxyUrl = `/api/files/01900000-0000-7000-8000-000000000009/bb/${"b".repeat(64)}`;
    vi.mocked(fetchVideoPreviews).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: {
          proxy: {
            status: "ready",
            url: proxyUrl,
            duration: 8,
            width: 480,
            height: 270,
            fps: 24,
          },
          sprite: { status: "pending", retry_after_ms: 1_500 },
        },
      }),
    } as unknown as Response);
    const runtime = new FakeRuntime();
    // 共享 Blob 缓存用桩替换：本用例只验证状态层与订阅源选择。
    const store = new TimelineProxySources({
      media: {
        prepare: vi.fn(),
        drop: vi.fn(),
        dispose: vi.fn(),
      } as unknown as ProxyMediaCache,
    });
    render(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineProxySourceProvider value={store}>
          <TimelineClipFilmstrip
            src={SRC}
            clipIn={0}
            clipOut={2}
            clipWidth={200}
            scrollRoot={{ current: document.createElement("div") }}
            suspended={false}
            posterUrl={POSTER_URL}
          />
        </TimelineProxySourceProvider>
      </FilmstripRuntimeProvider>,
    );

    act(() => latestObserver().trigger(true));
    // 初次状态查询未结算：不建立解码订阅
    expect(runtime.specs).toHaveLength(0);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(runtime.specs).toHaveLength(1);
    expect(runtime.specs[0].src).toBe(proxyUrl);

    // 代理源解码失败：标记失败并显示占位，不重订原源。
    act(() => runtime.specs[0]?.onSourceFailed?.(proxyUrl));
    expect(runtime.unsubscribed).toBe(1);
    expect(runtime.specs).toHaveLength(1);
    expect(store.selectionOf(SRC)).toEqual({ source: null, settled: true });
    store.dispose();
  });

  it("海报未就绪时真实块与最近已解码块照常，不渲染海报来源的回退块", () => {
    const runtime = new FakeRuntime();
    const { container } = renderFilmstrip(runtime, { posterUrl: null });
    act(() => latestObserver().trigger(true));
    const spec = runtime.specs[0];
    runtime.cachedPlan = () => PLAN;

    act(() => spec.onPlan(PLAN));
    expect(container.querySelectorAll("img")).toHaveLength(0);

    // 海报不可用不影响已解码块；另一槽位按最近已解码块回退
    act(() => spec.onTile(0, "blob:first"));
    expect(srcsOf(container)).toEqual(["blob:first", "blob:first"]);
  });

  it("胶片计划缺失且可见时按海报宽高比生成临时逐块计划，元数据就绪后切换", () => {
    const runtime = new FakeRuntime();
    const { container } = renderFilmstrip(runtime, {
      posterSize: { width: 1920, height: 1080 },
    });
    act(() => latestObserver().trigger(true));

    // 计划未到：以海报 16:9 的源比例排临时逐块计划（块宽 62×16/9，200px 片段排 2 块）
    const tiles = container.querySelectorAll("img");
    expect(tiles).toHaveLength(2);
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
    const tileWidth = (62 * 16) / 9;
    expect(Number.parseFloat(tiles[0].style.left)).toBeCloseTo(0, 5);
    expect(Number.parseFloat(tiles[0].style.width)).toBeCloseTo(tileWidth, 5);
    expect(Number.parseFloat(tiles[1].style.left)).toBeCloseTo(tileWidth, 5);

    // 胶片元数据就绪：切换到胶片计划，不重新请求海报（同一地址）
    runtime.cachedPlan = () => PLAN;
    const spec = runtime.specs[0];
    act(() => spec.onPlan(PLAN));
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
    // 第二个槽位真实块就绪后，第一个槽位按最近已解码块回退，不再用海报
    act(() => spec.onTile(10, "blob:second"));
    expect(srcsOf(container)).toEqual(["blob:second", "blob:second"]);
    expect(runtime.specs).toHaveLength(1);
  });

  it("重挂令牌变化时回退块重新挂载，地址保持不变", () => {
    const runtime = new FakeRuntime();
    const { container, rerender } = renderFilmstrip(runtime);
    act(() => latestObserver().trigger(true));
    const spec = runtime.specs[0];
    runtime.cachedPlan = () => PLAN;
    act(() => spec.onPlan(PLAN));
    const fallback = container.querySelector("img");
    if (!fallback) throw new Error("回退块未渲染");

    rerender(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineClipFilmstrip
          src={SRC}
          clipIn={0}
          clipOut={2}
          clipWidth={200}
          scrollRoot={{ current: document.createElement("div") }}
          suspended={false}
          posterUrl={POSTER_URL}
          posterReloadToken={1}
        />
      </FilmstripRuntimeProvider>,
    );
    const nextFallback = container.querySelector("img");
    expect(nextFallback).not.toBe(fallback);
    expect(nextFallback?.getAttribute("src")).toBe(POSTER_URL);
  });

  it("没有 IntersectionObserver：普通片段不订阅、不钉住缓存", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const runtime = new FakeRuntime();
    renderFilmstrip(runtime);

    expect(FakeIntersectionObserver.instances).toHaveLength(0);
    expect(runtime.specs).toHaveLength(0);
  });

  it("同一批多条相交记录取最后状态，较早的 true 不会让离屏片段保持订阅", () => {
    const runtime = new FakeRuntime();
    const { container } = renderFilmstrip(runtime);
    const observer = latestObserver();

    act(() => observer.trigger([true, false]));
    expect(runtime.specs).toHaveLength(0);
    expect(container.querySelectorAll("img")).toHaveLength(0);

    act(() => observer.trigger([false, true]));
    expect(runtime.specs).toHaveLength(1);
    const spec = runtime.specs[0];
    runtime.cachedPlan = () => PLAN;
    act(() => {
      spec.onPlan(PLAN);
      spec.onTile(0, "blob:first");
    });
    // 有解码块的槽位显示真实块，缺块槽位按最近已解码块回退
    expect(srcsOf(container)).toEqual(["blob:first", "blob:first"]);

    act(() => observer.trigger([true, false]));
    expect(runtime.unsubscribed).toBe(1);
    // 离屏：不渲染 blob URL，缺块槽位仍按回退块填充
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
  });

  it("只读缓存模式只消费缓存计划，命中块显示且缺失块逐块回退", () => {
    const runtime = new FakeRuntime();
    runtime.cachedPlan = () => PLAN;
    runtime.borrowCachedTiles = () => ({ urls: new Map([[0, "blob:hit"]]), keys: [] });
    const { container } = renderFilmstrip(runtime, { cacheOnly: true });

    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(2);
    expect(images[0].getAttribute("src")).toBe("blob:hit");
    expect(images[1].getAttribute("src")).toBe("blob:hit");
    expect(Number.parseFloat(images[1].style.left)).toBeCloseTo(99.56, 5);
    expect(Number.parseFloat(images[1].style.width)).toBeCloseTo(99.56, 5);
  });

  it("同步快照在首帧直接显示已缓存块，不等待观察器回调", () => {
    const runtime = new FakeRuntime();
    runtime.cachedPlan = () => PLAN;
    runtime.borrowCachedTiles = () => ({ urls: new Map([[0, "blob:cached"]]), keys: [] });
    const { container } = renderFilmstrip(runtime, {
      cacheOnly: true,
      initialSnapshot: true,
    });

    // 命中块显示真实块，缺失槽位按最近已解码块回退
    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(2);
    expect(srcsOf(container)).toEqual(["blob:cached", "blob:cached"]);
    expect(images[1].getAttribute("src")).toBe("blob:cached");
    expect(runtime.specs).toHaveLength(1);
    expect(runtime.specs[0].cacheOnly).toBe(true);
    expect(FakeIntersectionObserver.instances).toHaveLength(1);
  });

  it("快照块不因观察器非相交回调卸载，挂起后恢复仍需新的相交回调", () => {
    const runtime = new FakeRuntime();
    runtime.cachedPlan = () => PLAN;
    runtime.borrowCachedTiles = () => ({ urls: new Map([[0, "blob:cached"]]), keys: [] });
    const { container, rerender } = renderFilmstrip(runtime, {
      cacheOnly: true,
      initialSnapshot: true,
    });
    expect(runtime.specs).toHaveLength(1);
    expect(srcsOf(container)).toEqual(["blob:cached", "blob:cached"]);

    act(() => latestObserver().trigger(false));
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:cached");
    expect(runtime.unsubscribed).toBe(0);

    const image = container.querySelector("img");
    act(() => {
      rerender(
        <FilmstripRuntimeProvider value={runtime as never}>
          <TimelineClipFilmstrip
            src={SRC}
            clipIn={0}
            clipOut={2}
            clipWidth={200}
            scrollRoot={{ current: null }}
            suspended
            posterUrl={POSTER_URL}
          />
        </FilmstripRuntimeProvider>,
      );
    });
    expect(container.querySelector("img")).toBe(image);
    expect(container.querySelector("[data-timeline-filmstrip]")).not.toBeNull();
    expect(runtime.unsubscribed).toBe(1);

    act(() => {
      render(
        <FilmstripRuntimeProvider value={runtime as never}>
          <TimelineClipFilmstrip
            src={SRC}
            clipIn={0}
            clipOut={2}
            clipWidth={200}
            scrollRoot={{ current: null }}
            suspended={false}
            posterUrl={POSTER_URL}
          />
        </FilmstripRuntimeProvider>,
        { container },
      );
    });
    // 恢复为普通片段且无新相交回调：不显示旧 blob 块，只保留海报回退块
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
    expect(runtime.specs).toHaveLength(1);
  });

  it("离开相交范围立即卸载 tile 并释放订阅；重新相交按当前计划订阅", () => {
    const runtime = new FakeRuntime();
    const { container } = renderFilmstrip(runtime);
    act(() => latestObserver().trigger(true));
    const firstSpec = runtime.specs[0];
    runtime.cachedPlan = () => PLAN;
    act(() => {
      firstSpec.onPlan(PLAN);
      firstSpec.onTile(0, "blob:first");
    });
    expect(srcsOf(container)).toEqual(["blob:first", "blob:first"]);

    act(() => latestObserver().trigger(false));
    // 离屏不渲染 blob URL：真实块卸载，缺块槽位仍按回退块填充
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
    expect(runtime.unsubscribed).toBe(1);

    act(() => latestObserver().trigger(true));
    expect(runtime.specs).toHaveLength(2);
  });

  it("导出挂起停止观察并退订，保留 tile 可见；恢复需新相交回调", () => {
    const runtime = new FakeRuntime();
    const { container } = renderFilmstrip(runtime);
    act(() => latestObserver().trigger(true));
    const spec = runtime.specs[0];
    runtime.cachedPlan = () => PLAN;
    act(() => {
      spec.onPlan(PLAN);
      spec.onTile(0, "blob:first");
    });
    const image = container.querySelector("img");
    expect(image).not.toBeNull();

    const observer = latestObserver();
    renderSuspended(runtime, container);
    expect(srcsOf(container)).toEqual(["blob:first", "blob:first"]);
    expect(container.querySelector("img")).toBe(image);
    expect(container.querySelector("[data-timeline-filmstrip]")).not.toBeNull();
    expect(runtime.unsubscribed).toBe(1);
    expect(observer.disconnected).toBe(1);

    // 挂起时已清掉相交知识：恢复后没有新回调就不订阅，也不显示旧块
    renderResumed(runtime, container);
    expect(container.querySelector("[data-timeline-filmstrip]")).not.toBeNull();
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
    expect(runtime.specs).toHaveLength(1);

    const resumedObserver = latestObserver();
    act(() => resumedObserver.trigger(true));
    expect(runtime.specs).toHaveLength(2);
    expect(runtime.specs[1].clipWidth).toBe(200);
  });

  it("只读裁剪预览按当前 in/out 逐帧换几何，不重建订阅且缺失块逐块回退", () => {
    const runtime = new FakeRuntime();
    runtime.cachedPlan = (spec: Omit<FilmstripSubscriberSpec, "onPlan" | "onTile">) => {
      const count = Math.ceil(spec.clipWidth / PLAN.displayTileWidth);
      return {
        ...PLAN,
        tiles: Array.from({ length: count }, (_, index) => ({
          index,
          left: index * PLAN.displayTileWidth + spec.clipIn * 100,
          width: PLAN.displayTileWidth,
          tick: index * 10,
        })),
        ticks: Array.from({ length: count }, (_, index) => index * 10),
      };
    };
    runtime.borrowCachedTiles = () => ({ urls: new Map([[0, "blob:first"]]), keys: [] });
    const { container, rerender, scrollRoot } = renderFilmstrip(runtime, {
      trimPreview: true,
      clipIn: 0,
      clipOut: 2,
      clipWidth: 400,
      posterSize: { width: 16, height: 9 },
    });
    expect(srcsOf(container)).toEqual([
      "blob:first",
      "blob:first",
      "blob:first",
      "blob:first",
      "blob:first",
    ]);
    const firstImages = Array.from(container.querySelectorAll("img"));

    rerender(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineClipFilmstrip
          src={SRC}
          clipIn={0.5}
          clipOut={3}
          clipWidth={300}
          scrollRoot={scrollRoot}
          suspended={false}
          cacheOnly
          posterUrl={POSTER_URL}
          posterSize={{ width: 16, height: 9 }}
        />
      </FilmstripRuntimeProvider>,
    );

    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(4);
    expect(srcsOf(container)).toEqual(["blob:first", "blob:first", "blob:first", "blob:first"]);
    expect(Number.parseFloat(images[0].style.left)).toBeCloseTo(50, 5);
    expect(runtime.specs).toHaveLength(0);
    expect(runtime.unsubscribed).toBe(0);
    expect(firstImages).toHaveLength(5);
    // 预览 key 在所有拖动帧保持稳定：React 复用同一组 img 节点，仅就地更新几何，
    // 不把整层卸载重挂；首块 left 随 clipIn 从 0 → 0.5 更新为 50px。
    expect(images[0]).toBe(firstImages[0]);
    expect(Number.parseFloat(images[0].style.left)).toBeCloseTo(50, 5);
  });

  it("只读裁剪预览向右延长按当前宽度补槽：已缓存块原位保留，新增槽位逐块回退", () => {
    const runtime = new FakeRuntime();
    runtime.cachedPlan = (spec: Omit<FilmstripSubscriberSpec, "onPlan" | "onTile">) => {
      const count = Math.ceil(spec.clipWidth / PLAN.displayTileWidth);
      return {
        ...PLAN,
        tiles: Array.from({ length: count }, (_, index) => ({
          index,
          left: index * PLAN.displayTileWidth,
          width: PLAN.displayTileWidth,
          tick: index * 10,
        })),
        ticks: Array.from({ length: count }, (_, index) => index * 10),
      };
    };
    runtime.borrowCachedTiles = () => ({
      urls: new Map([
        [0, "blob:0"],
        [10, "blob:10"],
        [20, "blob:20"],
        [30, "blob:30"],
        [40, "blob:40"],
      ]),
      keys: [],
    });
    const { container, rerender, scrollRoot } = renderFilmstrip(runtime, {
      trimPreview: true,
      clipIn: 0,
      clipOut: 2,
      clipWidth: 400,
      posterSize: { width: 16, height: 9 },
    });
    expect(srcsOf(container)).toEqual(["blob:0", "blob:10", "blob:20", "blob:30", "blob:40"]);
    const initialImages = Array.from(container.querySelectorAll("img"));

    // 右边缘延长到 3s：窗口宽度 400→600px，原栅格块保持不变，尾部新增 2 槽。
    rerender(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineClipFilmstrip
          src={SRC}
          clipIn={0}
          clipOut={3}
          clipWidth={600}
          scrollRoot={scrollRoot}
          suspended={false}
          cacheOnly
          posterUrl={POSTER_URL}
          posterSize={{ width: 16, height: 9 }}
        />
      </FilmstripRuntimeProvider>,
    );

    const images = Array.from(container.querySelectorAll("img"));
    expect(images).toHaveLength(7);
    expect(srcsOf(container)).toEqual([
      "blob:0",
      "blob:10",
      "blob:20",
      "blob:30",
      "blob:40",
      "blob:40",
      "blob:40",
    ]);
    // 已缓存块不因宽度/槽位数变化重挂载，新增槽位在真实 tile 到达前由最近已解码块覆盖。
    initialImages.forEach((image, index) => {
      expect(images[index]).toBe(image);
    });
    expect(Number.parseFloat(images[6].style.left)).toBeCloseTo(PLAN.displayTileWidth * 6, 5);
    expect(runtime.specs).toHaveLength(0);
    expect(runtime.unsubscribed).toBe(0);
  });

  it("裁剪提交退出只读预览时首帧沿用已显示缓存块，不退回海报回退", () => {
    const runtime = new FakeRuntime();
    runtime.cachedPlan = () => PLAN;
    runtime.borrowCachedTiles = () => ({
      urls: new Map([
        [0, "blob:first"],
        [10, "blob:second"],
      ]),
      keys: [],
    });
    const { container, rerender, scrollRoot } = renderFilmstrip(runtime, {
      trimPreview: true,
      clipIn: 0,
      clipOut: 2,
      clipWidth: 200,
      posterSize: { width: 16, height: 9 },
    });
    act(() => latestObserver().trigger(true));
    expect(srcsOf(container)).toEqual(["blob:first", "blob:second"]);

    // 松手提交退出只读预览：显示几何不变，但内层按正式订阅代次换 key。
    // 订阅计划尚未回调时，首帧必须继续使用预览已显示的缓存块，不能退回逐块海报。
    rerender(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineClipFilmstrip
          src={SRC}
          clipIn={0}
          clipOut={2}
          clipWidth={200}
          scrollRoot={scrollRoot}
          suspended={false}
          posterUrl={POSTER_URL}
          posterSize={{ width: 16, height: 9 }}
        />
      </FilmstripRuntimeProvider>,
    );
    expect(srcsOf(container)).toEqual(["blob:first", "blob:second"]);
    expect(runtime.specs).toHaveLength(1);
  });

  it("裁剪切点变化立即隐藏旧代块，再按新计划显示", () => {
    const runtime = new FakeRuntime();
    const { container, rerender } = renderFilmstrip(runtime);
    act(() => latestObserver().trigger(true));
    const firstSpec = runtime.specs[0];
    runtime.cachedPlan = () => PLAN;
    act(() => {
      firstSpec.onPlan(PLAN);
      firstSpec.onTile(0, "blob:first");
    });
    expect(srcsOf(container)).toEqual(["blob:first", "blob:first"]);

    rerender(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineClipFilmstrip
          src={SRC}
          clipIn={1}
          clipOut={2}
          clipWidth={200}
          scrollRoot={{ current: null }}
          suspended={false}
          posterUrl={POSTER_URL}
        />
      </FilmstripRuntimeProvider>,
    );
    // 旧代 blob 立即卸载；新计划尚未到达时槽位以海报回退填充
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
    expect(srcsOf(container).some((src) => src.startsWith("blob:"))).toBe(false);

    const secondSpec = runtime.specs[1];
    act(() => {
      secondSpec.onPlan(PLAN);
      secondSpec.onTile(0, "blob:new");
    });
    expect(srcsOf(container)).toEqual(["blob:new", "blob:new"]);
  });

  it("原始 DPR 在钳制范围内变化不换代；有效 DPR 变化才重新订阅", () => {
    const runtime = new FakeRuntime();
    const media = installMatchMediaStub();
    setDevicePixelRatio(2.5);
    const { container } = renderFilmstrip(runtime);
    act(() => latestObserver().trigger(true));
    expect(runtime.specs).toHaveLength(1);
    expect(runtime.specs[0].dpr).toBe(2);
    expect(media.queries).toEqual(["(resolution: 2.5dppx)"]);

    const firstSpec = runtime.specs[0];
    runtime.cachedPlan = () => PLAN;
    act(() => {
      firstSpec.onPlan(PLAN);
      firstSpec.onTile(0, "blob:first");
    });
    const image = container.querySelector("img");
    expect(image?.getAttribute("src")).toBe("blob:first");

    // 2.5 → 3：钳制后的有效 DPR 仍为 2，不重挂载、不重新订阅
    setDevicePixelRatio(3);
    act(() => media.change());
    expect(runtime.specs).toHaveLength(1);
    expect(runtime.unsubscribed).toBe(0);
    expect(container.querySelector("img")).toBe(image);

    // 3 → 1.5：有效 DPR 变化，整层换代并按新有效 DPR 重新订阅
    setDevicePixelRatio(1.5);
    act(() => media.change());
    expect(runtime.specs).toHaveLength(2);
    expect(runtime.specs[1].dpr).toBe(1.5);
    expect(runtime.unsubscribed).toBe(1);
    // 旧代 blob 不再显示；新计划到达前槽位以海报回退填充
    expect(srcsOf(container)).toEqual([POSTER_URL, POSTER_URL]);
    expect(srcsOf(container).some((src) => src.startsWith("blob:"))).toBe(false);
    expect(media.queries.at(-1)).toBe("(resolution: 1.5dppx)");
  });

  it("纯缩放：显示计划立即补尾部槽位并保留已有块，防抖后才按新宽度重订解码", () => {
    vi.useFakeTimers();
    try {
      const runtime = new FakeRuntime();
      runtime.cachedPlan = (spec: Omit<FilmstripSubscriberSpec, "onPlan" | "onTile">) =>
        planFilmstrip({
          clipIn: spec.clipIn,
          clipOut: spec.clipOut,
          clipWidth: spec.clipWidth,
          displayWidth: 1920,
          displayHeight: 1080,
          dpr: spec.dpr,
        });
      const { container, rerender, scrollRoot } = renderFilmstrip(runtime, {
        clipIn: 0,
        clipOut: 2,
        clipWidth: 200,
      });
      act(() => latestObserver().trigger(true));
      const spec = runtime.specs[0];
      const narrow = runtime.cachedPlan({
        src: SRC,
        clipIn: 0,
        clipOut: 2,
        clipWidth: 200,
        dpr: 1,
      });
      if (!narrow) throw new Error("narrow plan expected");
      act(() => {
        spec.onPlan(narrow);
        narrow.tiles.forEach((tile) => spec.onTile(tile.tick, `blob:${tile.index}`));
      });
      const initialImages = Array.from(container.querySelectorAll("img"));
      expect(initialImages).toHaveLength(narrow.tiles.length);
      expect(srcsOf(container)).toEqual(narrow.tiles.map((_, index) => `blob:${index}`));

      // 拖动缩放滑块：显示计划立即按 400px 排块，防抖窗口内不重订解码
      rerender(
        <FilmstripRuntimeProvider value={runtime as never}>
          <TimelineClipFilmstrip
            src={SRC}
            clipIn={0}
            clipOut={2}
            clipWidth={400}
            scrollRoot={scrollRoot}
            suspended={false}
            posterUrl={POSTER_URL}
          />
        </FilmstripRuntimeProvider>,
      );
      const wide = runtime.cachedPlan({
        src: SRC,
        clipIn: 0,
        clipOut: 2,
        clipWidth: 400,
        dpr: 1,
      });
      if (!wide) throw new Error("wide plan expected");
      expect(wide.tiles.length).toBeGreaterThan(narrow.tiles.length);
      const draggedImages = Array.from(container.querySelectorAll("img"));
      expect(draggedImages).toHaveLength(wide.tiles.length);
      // 已有槽位 DOM 与 URL 原位保留（tick 随宽度变化也不重挂）
      narrow.tiles.forEach((tile, index) => {
        expect(draggedImages[index]).toBe(initialImages[index]);
        expect(draggedImages[index].getAttribute("src")).toBe(`blob:${tile.index}`);
      });
      // 新增尾部槽位按最近已解码块回退，不等待 150ms 防抖
      const nearest = `blob:${narrow.tiles.length - 1}`;
      for (let index = narrow.tiles.length; index < wide.tiles.length; index += 1) {
        expect(draggedImages[index].getAttribute("src")).toBe(nearest);
      }
      expect(runtime.specs).toHaveLength(1);

      // 防抖到期：按新宽度重订并补解，已有块仍不重挂
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(runtime.specs).toHaveLength(2);
      expect(runtime.specs[1].clipWidth).toBe(400);
      const nextSpec = runtime.specs[1];
      act(() => {
        nextSpec.onPlan(wide);
        wide.tiles.forEach((tile) => nextSpec.onTile(tile.tick, `blob:next-${tile.index}`));
      });
      const finalImages = Array.from(container.querySelectorAll("img"));
      narrow.tiles.forEach((tile, index) => {
        expect(finalImages[index]).toBe(initialImages[index]);
        expect(finalImages[index].getAttribute("src")).toBe(`blob:next-${tile.index}`);
      });
      expect(srcsOf(container)).toEqual(wide.tiles.map((_, index) => `blob:next-${index}`));
    } finally {
      vi.useRealTimers();
    }
  });

  it("最近已解码块并列时取左侧 index", () => {
    const runtime = new FakeRuntime();
    const { container } = renderFilmstrip(runtime);
    act(() => latestObserver().trigger(true));
    const spec = runtime.specs[0];
    runtime.cachedPlan = () => PLAN3;
    act(() => {
      spec.onPlan(PLAN3);
      spec.onTile(0, "blob:left");
      spec.onTile(20, "blob:right");
    });
    expect(srcsOf(container)).toEqual(["blob:left", "blob:left", "blob:right"]);
  });

  it("订阅只覆盖滚动视口窗口：外扩 256px、按 1024px 量化，滚动后重订", async () => {
    const layout = { clipLeft: 0, clipWidth: 5000 };
    const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        const element = this as HTMLElement;
        if (element.dataset?.timelineFilmstrip !== undefined) {
          return layoutRect(layout.clipLeft, layout.clipWidth);
        }
        // 滚动泳道：视口 [0, 800)
        return layoutRect(0, 800);
      },
    );
    try {
      const runtime = new FakeRuntime();
      renderFilmstrip(runtime, { clipWidth: 5000, clipOut: 50 });
      act(() => latestObserver().trigger(true));
      expect(runtime.specs).toHaveLength(1);
      // 可见 [0, 800)，外扩 256 → [0, 1056)，向上量化到 2048
      expect(runtime.specs[0].visibleStart).toBe(0);
      expect(runtime.specs[0].visibleEnd).toBe(2048);
      expect(
        runtime.cachedSpecs.some(
          (spec) => spec.visibleStart === 0 && spec.visibleEnd === 2048,
        ),
      ).toBe(true);

      // 片段随滚动右移 1000px：窗口 [744, 2056) → [0, 3072)，重新订阅
      layout.clipLeft = -1000;
      await act(async () => {
        document.dispatchEvent(new Event("scroll"));
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
      expect(runtime.specs).toHaveLength(2);
      expect(runtime.specs[1].visibleStart).toBe(0);
      expect(runtime.specs[1].visibleEnd).toBe(3072);
    } finally {
      rectSpy.mockRestore();
    }
  });

  it("没有布局尺寸时退回整段计划（窗口为零）", () => {
    const runtime = new FakeRuntime();
    renderFilmstrip(runtime);
    act(() => latestObserver().trigger(true));
    expect(runtime.specs).toHaveLength(1);
    expect(runtime.specs[0].visibleStart).toBe(0);
    expect(runtime.specs[0].visibleEnd).toBe(0);
  });

  it("离屏后丢弃窗口，重新相交按新位置测量并重订", async () => {
    const layout = { clipLeft: 0 };
    const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        const element = this as HTMLElement;
        if (element.dataset?.timelineFilmstrip !== undefined) {
          return layoutRect(layout.clipLeft, 5000);
        }
        return layoutRect(0, 800);
      },
    );
    try {
      const runtime = new FakeRuntime();
      renderFilmstrip(runtime, { clipWidth: 5000, clipOut: 50 });
      act(() => latestObserver().trigger(true));
      expect(runtime.specs).toHaveLength(1);
      expect(runtime.specs[0].visibleEnd).toBe(2048);

      act(() => latestObserver().trigger(false));
      expect(runtime.unsubscribed).toBe(1);

      // 离屏期间移动到新位置；重新相交前必须先测量新窗口
      layout.clipLeft = -2000;
      act(() => latestObserver().trigger(true));
      expect(runtime.specs).toHaveLength(2);
      expect(runtime.specs[1].visibleStart).toBe(1024);
      expect(runtime.specs[1].visibleEnd).toBe(3072);
    } finally {
      rectSpy.mockRestore();
    }
  });
});

describe("TimelineClipFilmstrip 雪碧图基础层（timeline-sprite-filmstrip）", () => {
  const SPRITE_URL = "/api/files/_renditions/sprite/01900000-0000-7000-8000-000000000001/ab/x_ffeeddcc.webp";

  class SpriteImage {
    naturalWidth = 400;
    naturalHeight = 124;
    decoding = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }

  function spriteResponse(): Response {
    return {
      ok: true,
      json: async () => ({
        data: {
          proxy: {
            status: "ready",
            url: `/api/files/01900000-0000-7000-8000-000000000009/bb/${"b".repeat(64)}`,
            duration: 2,
            width: 480,
            height: 270,
            fps: 24,
          },
          sprite: {
            status: "ready",
            url: SPRITE_URL,
            count: 8,
            cell_width: 100,
            cell_height: 62,
            columns: 4,
            rows: 2,
            duration: 2,
            fps: 24,
            truncated: false,
            declared_duration: 2,
          },
        },
      }),
    } as unknown as Response;
  }

  beforeEach(() => {
    FakeIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    vi.stubGlobal("Image", SpriteImage);
    clearSpriteImages();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    clearSpriteImages();
  });

  it("命中时按槽位采样时间渲染最近格，关闭代理解码订阅", async () => {
    const runtime = new FakeRuntime();
    runtime.cachedPlan = () => PLAN;
    vi.mocked(fetchVideoPreviews).mockResolvedValueOnce(spriteResponse());
    const store = new TimelineProxySources({
      media: {
        prepare: vi.fn(),
        drop: vi.fn(),
        cancelLoads: vi.fn(),
        dispose: vi.fn(),
      } as unknown as ProxyMediaCache,
    });
    const view = render(
      <FilmstripRuntimeProvider value={runtime as never}>
        <TimelineProxySourceProvider value={store}>
          <TimelineClipFilmstrip
            src={SRC}
            clipIn={0}
            clipOut={2}
            clipWidth={200}
            scrollRoot={{ current: document.createElement("div") }}
            suspended={false}
            posterUrl={POSTER_URL}
          />
        </TimelineProxySourceProvider>
      </FilmstripRuntimeProvider>,
    );

    act(() => latestObserver().trigger(true));
    await waitFor(() => {
      expect(
        view.container.querySelectorAll('div[style*="background-image"]'),
      ).toHaveLength(2);
    });
    // 雪碧图就绪后关闭代理解码订阅（加载完成前建立的占位订阅已退订）
    expect(runtime.specs).toHaveLength(1);
    expect(runtime.unsubscribed).toBe(1);
    const cells = view.container.querySelectorAll<HTMLElement>(
      'div[style*="background-image"]',
    );
    expect(cells[0].style.backgroundImage).toContain(SPRITE_URL);
    expect(cells[0].style.backgroundSize).toBe("400px 124px");
    expect(cells[0].style.backgroundPosition).toBe("0px 0px");
    store.dispose();
  });
});
