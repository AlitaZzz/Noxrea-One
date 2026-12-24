// @vitest-environment jsdom
/**
 * 胶片条帧源短代理 Blob 优先（timeline-proxy-first-media.md 规则 6.2 / 6.5）。
 *
 * - 共享短代理 Blob 就绪时，describe/requestMany 用 BlobSource 打开源，
 *   不再解析 URL、不发起代理 Range 请求；
 * - Blob 未就绪时维持 URL Range；就绪后的下一批请求改用 Blob，不中止已发出
 *   的批次；
 * - 同一 Blob 对象复用同一 BlobSource 句柄，避免重复注册 Worker 会话。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

interface PoolMock {
  register: ReturnType<typeof vi.fn>;
  describe: ReturnType<typeof vi.fn>;
  acquireMany: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

interface RegistryMock {
  withResolved: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

const pools = vi.hoisted(() => ({ instances: [] as PoolMock[] }));
const registries = vi.hoisted(() => ({ instances: [] as RegistryMock[] }));

vi.mock("@/features/canvas/timeline/media-session", () => ({
  MediaSessionPool: class {
    register = vi.fn((source: { id: string; kind: string }) => ({
      id: source.id,
      kind: source.kind,
      source,
    }));
    describe = vi.fn();
    acquireMany = vi.fn();
    dispose = vi.fn();

    constructor() {
      pools.instances.push(this as unknown as PoolMock);
    }
  },
}));

vi.mock("@/features/canvas/timeline/media-session/url-source", () => ({
  UrlSourceRegistry: class {
    withResolved = vi.fn(async (
      src: string,
      _signal: AbortSignal | undefined,
      task: (resolved: unknown) => Promise<unknown>,
    ) => task({
      handle: { id: `filmstrip:${src}`, kind: "video", source: { type: "url" } },
      url: `https://cdn.test/${src}`,
      delivery: "stream",
    }));
    dispose = vi.fn();

    constructor() {
      registries.instances.push(this as unknown as RegistryMock);
    }
  },
}));

import { WorkerFilmstripFrameSource } from "@/features/canvas/timeline/editor/filmstrip-frame-source";

const SRC = `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}`;

function bitmap(): ImageBitmap {
  return { close: vi.fn() } as unknown as ImageBitmap;
}

function latestPool(): PoolMock {
  const pool = pools.instances.at(-1);
  if (!pool) throw new Error("MediaSessionPool not constructed");
  return pool;
}

function latestRegistry(): RegistryMock {
  const registry = registries.instances.at(-1);
  if (!registry) throw new Error("UrlSourceRegistry not constructed");
  return registry;
}

beforeEach(() => {
  pools.instances.length = 0;
  registries.instances.length = 0;
});

describe("WorkerFilmstripFrameSource 短代理 Blob", () => {
  it("共享 Blob 就绪时 describe/requestMany 使用 BlobSource，不解析 URL", async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])]);
    const source = new WorkerFilmstripFrameSource({ blobOf: () => blob });
    const pool = latestPool();
    const registry = latestRegistry();
    pool.describe.mockResolvedValue({ width: 640, height: 360 });
    pool.acquireMany.mockResolvedValue([{ sourceTime: 1.5, bitmap: bitmap() }]);

    await expect(source.describe({ src: SRC })).resolves.toEqual({ width: 640, height: 360 });
    expect(pool.register).toHaveBeenCalledWith({
      type: "blob",
      id: `filmstrip:blob:${SRC}`,
      kind: "video",
      src: SRC,
      version: "blob-1",
      blob,
    });
    expect(registry.withResolved).not.toHaveBeenCalled();

    const frames = await source.requestMany({
      src: SRC,
      sourceTimes: [1.5],
      width: 160,
      height: 90,
    });
    expect(frames).toHaveLength(1);
    expect(frames[0]?.bitmap).toBeDefined();
    expect(pool.acquireMany).toHaveBeenCalledWith(
      expect.objectContaining({ id: `filmstrip:blob:${SRC}` }),
      expect.objectContaining({
        sourceTimes: [1.5],
        quality: "thumbnail",
        sessionId: 1,
      }),
    );
    expect(registry.withResolved).not.toHaveBeenCalled();
    // 同一 Blob 对象复用同一句柄
    expect(pool.register).toHaveBeenCalledTimes(1);
    source.dispose();
  });

  it("Blob 未就绪时走 URL Range，就绪后的下一批改用 BlobSource", async () => {
    let blob: Blob | null = null;
    const source = new WorkerFilmstripFrameSource({ blobOf: () => blob });
    const pool = latestPool();
    const registry = latestRegistry();
    pool.acquireMany.mockResolvedValue([]);

    await source.requestMany({ src: SRC, sourceTimes: [1], width: 160, height: 90 });
    expect(registry.withResolved).toHaveBeenCalledTimes(1);
    expect(pool.register).not.toHaveBeenCalled();

    blob = new Blob([new Uint8Array([9])]);
    await source.requestMany({ src: SRC, sourceTimes: [2], width: 160, height: 90 });
    expect(registry.withResolved).toHaveBeenCalledTimes(1);
    expect(pool.register).toHaveBeenCalledWith(expect.objectContaining({
      type: "blob",
      id: `filmstrip:blob:${SRC}`,
      blob,
    }));
    source.dispose();
  });
});
