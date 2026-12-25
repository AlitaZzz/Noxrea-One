/**
 * 灵感同步执行、调度认领、滞留收口、运行记录保留与孤立封面清理（真实 PostgreSQL）。
 * 适配器、队列与封面下载/存储以 mock 替代；数据库状态机与封面策略走真实实现。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runAdapter: vi.fn(),
  ensureJob: vi.fn(async () => "added" as const),
  downloadCover: vi.fn(),
  putCover: vi.fn(),
  backend: {
    list: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    get: vi.fn(),
    stat: vi.fn(),
  },
}));

vi.mock("@server/services/inspiration/adapters", () => ({
  runInspirationAdapter: mocks.runAdapter,
}));
vi.mock("@server/services/inspiration/queue", () => ({
  ensureInspirationSyncJobBestEffort: mocks.ensureJob,
  INSPIRATION_QUEUE_NAME: "inspiration-sync",
  INSPIRATION_QUEUE_PREFIX: "leosa:queue:",
}));
vi.mock("@server/services/inspiration/cover", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/inspiration/cover")>();
  return {
    ...actual,
    downloadAndTranscodeCover: mocks.downloadCover,
    putCoverObject: mocks.putCover,
  };
});
vi.mock("@server/services/storage/service", () => ({
  getStorageBackend: () => mocks.backend,
}));

import type { InspirationNormalizedEntry } from "@leosa/shared/inspirations";
import type { PrismaClient } from "@server/core/database/generated/client";
import { coverKeyFor, sourceCoverPrefix } from "@server/services/inspiration/cover";
import { cleanupOrphanedInspirationCovers } from "@server/services/inspiration/covers-cleanup";
import { InspirationFetchError } from "@server/services/inspiration/errors";
import { pruneInspirationRuns } from "@server/services/inspiration/retention";
import {
  claimDueInspirationSources,
  recoverStaleInspirationRuns,
} from "@server/services/inspiration/scheduler";
import { executeInspirationRun } from "@server/services/inspiration/sync";
import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  if (!databaseTestsEnabled) return;
  cleanup = await setupTestDatabase();
  prisma = (await import("@server/core/database/client")).prisma;
}, 60_000);

afterAll(async () => {
  if (cleanup) await cleanup();
});

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.ensureJob.mockResolvedValue("added");
  if (!databaseTestsEnabled) return;
  await prisma.inspirationSyncRun.deleteMany();
  await prisma.inspirationEntry.deleteMany();
  await prisma.inspirationSource.deleteMany();
});

let sourceCounter = 0;
const DEFAULT_SOURCE_DEFAULTS = JSON.stringify({
  mode: "image",
  category: "",
  tags: [],
  credit: "",
  license: "",
});

async function createSource(overrides: Record<string, unknown> = {}) {
  sourceCounter += 1;
  const now = new Date();
  return prisma.inspirationSource.create({
    data: {
      id: `src_test_${sourceCounter}`,
      name: `来源${sourceCounter}`,
      kind: "json_feed",
      config: JSON.stringify({ feedUrl: "https://feed.example/feed.json" }),
      enabled: true,
      intervalMinutes: 60,
      defaults: DEFAULT_SOURCE_DEFAULTS,
      nextSyncAt: new Date(now.getTime() - 60_000),
      ...overrides,
    },
  });
}

async function createRun(sourceId: string, trigger = "manual", status = "queued") {
  return prisma.inspirationSyncRun.create({
    data: { id: `run_test_${Math.random().toString(36).slice(2, 12)}`, sourceId, trigger, status },
  });
}

function makeEntry(overrides: Partial<InspirationNormalizedEntry> = {}): InspirationNormalizedEntry {
  return {
    externalId: "ext-1",
    mode: "image",
    title: "标题",
    description: "描述",
    prompt: "提示词",
    originalImageUrl: null,
    category: "分类",
    tags: ["tag"],
    ratio: null,
    credit: null,
    license: null,
    sourceUrl: "https://origin.example/1",
    publishedAt: null,
    ...overrides,
  };
}

function adapterResult(entries: InspirationNormalizedEntry[], skipped = 0) {
  return {
    total: entries.length + skipped,
    accepted: entries.length,
    skipped,
    truncated: false,
    entries,
  };
}

function coverResult(bytes: string, width = 800, height = 600) {
  return { buffer: Buffer.from(bytes), width, height };
}

async function runOnce(sourceId: string, trigger = "manual", status = "queued"): Promise<string> {
  const run = await createRun(sourceId, trigger, status);
  await executeInspirationRun(run.id);
  return run.id;
}

describe.skipIf(!databaseTestsEnabled)("灵感同步执行（真实库）", () => {
  it("成功同步创建条目与封面 ready、推进调度并清空错误；重复运行幂等且不重复抓封面", async () => {
    const source = await createSource({ lastError: JSON.stringify({ code: "old", message: "x", at: "2026-01-01T00:00:00.000Z" }) });
    const entries = [
      makeEntry({ externalId: "e1", title: "有图", originalImageUrl: "https://img.example/1.jpg" }),
      makeEntry({ externalId: "e2", title: "无图" }),
      makeEntry({ externalId: "e3", title: "失败图", originalImageUrl: "https://img.example/3.jpg" }),
    ];
    mocks.runAdapter.mockResolvedValue(adapterResult(entries, 1));
    mocks.downloadCover.mockImplementation(async (url: string) => {
      if (url.includes("/3.jpg")) throw new InspirationFetchError("fetch_timeout");
      return coverResult("webp-bytes", 640, 480);
    });
    mocks.putCover.mockResolvedValue(undefined);

    const run1Id = await runOnce(source.id);

    const run1 = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: run1Id } });
    expect(run1).toMatchObject({
      status: "success",
      trigger: "manual",
      created: 3,
      updated: 0,
      skipped: 1,
      absent: 0,
      errorCode: null,
      errorMessage: null,
    });
    expect(run1.startedAt).not.toBeNull();
    expect(run1.finishedAt).not.toBeNull();
    expect(run1.durationMs).toBeGreaterThanOrEqual(0);

    const rows = await prisma.inspirationEntry.findMany({ where: { sourceId: source.id } });
    const byExt = new Map(rows.map((row) => [row.externalId, row]));
    const e1 = byExt.get("e1")!;
    const e2 = byExt.get("e2")!;
    const e3 = byExt.get("e3")!;
    expect(e1).toMatchObject({
      coverStatus: "ready",
      coverKey: coverKeyFor(source.id, "https://img.example/1.jpg"),
      coverAttempts: 0,
      coverWidth: 640,
      coverHeight: 480,
      originalImageUrl: "https://img.example/1.jpg",
      title: "有图",
    });
    expect(e2).toMatchObject({ coverStatus: "none", coverKey: null, coverAttempts: 0, coverWidth: null, coverHeight: null });
    expect(e3).toMatchObject({ coverStatus: "failed", coverKey: null, coverAttempts: 1, coverWidth: null, coverHeight: null });
    expect(mocks.putCover).toHaveBeenCalledTimes(1);
    expect(mocks.putCover).toHaveBeenCalledWith(e1.coverKey, Buffer.from("webp-bytes"));

    const sourceAfter = await prisma.inspirationSource.findUniqueOrThrow({ where: { id: source.id } });
    expect(sourceAfter.lastError).toBeNull();
    expect(sourceAfter.lastSuccessAt).not.toBeNull();
    expect(sourceAfter.lastAttemptAt).not.toBeNull();
    expect(sourceAfter.nextSyncAt!.getTime()).toBeGreaterThanOrEqual(
      sourceAfter.lastSuccessAt!.getTime() + 60 * 60_000 - 1,
    );

    // 第二次相同内容：不新增、不改动哈希内容，仅刷新 lastSeenAt；已有 ready 封面不重抓
    vi.clearAllMocks();
    mocks.runAdapter.mockResolvedValue(adapterResult(entries, 1));
    mocks.downloadCover.mockRejectedValue(new InspirationFetchError("fetch_failed"));
    const firstSeen = e1.firstSeenAt.getTime();
    const prevSeen = e1.lastSeenAt.getTime();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const run2Id = await runOnce(source.id);
    const run2 = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: run2Id } });
    expect(run2).toMatchObject({ status: "success", created: 0, updated: 0, absent: 0, skipped: 1 });

    const e1Again = await prisma.inspirationEntry.findUniqueOrThrow({ where: { id: e1.id } });
    expect(e1Again.firstSeenAt.getTime()).toBe(firstSeen);
    expect(e1Again.lastSeenAt.getTime()).toBeGreaterThan(prevSeen);
    // 只有尚未成功且 attempts < 3 的 e3 还会尝试抓取，e1 的 ready 不再请求
    expect(mocks.downloadCover).toHaveBeenCalledTimes(1);
    expect(mocks.downloadCover).toHaveBeenCalledWith("https://img.example/3.jpg", expect.anything());
  });

  it("内容变更更新计数；上游缺失条目保留并记 absent；URL 移除后清除封面并删旧对象", async () => {
    const source = await createSource();
    const e1 = makeEntry({ externalId: "e1", title: "旧标题", originalImageUrl: "https://img.example/1.jpg" });
    const e2 = makeEntry({ externalId: "e2", title: "会被移除" });
    mocks.runAdapter.mockResolvedValue(adapterResult([e1, e2]));
    mocks.downloadCover.mockResolvedValue(coverResult("webp", 640, 360));
    await runOnce(source.id);

    const oldKey = coverKeyFor(source.id, "https://img.example/1.jpg");
    // 上游：e1 标题变化且图片被移除；e2 不再出现
    mocks.runAdapter.mockResolvedValue(
      adapterResult([makeEntry({ externalId: "e1", title: "新标题", originalImageUrl: null })]),
    );
    mocks.backend.delete.mockResolvedValue(undefined);
    const run2Id = await runOnce(source.id);
    const run2 = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: run2Id } });
    expect(run2).toMatchObject({ status: "success", created: 0, updated: 1, absent: 1 });

    const e1Row = await prisma.inspirationEntry.findFirstOrThrow({
      where: { sourceId: source.id, externalId: "e1" },
    });
    expect(e1Row.title).toBe("新标题");
    expect(e1Row.originalImageUrl).toBeNull();
    expect(e1Row.coverStatus).toBe("none");
    expect(e1Row.coverKey).toBeNull();
    expect(e1Row.coverAttempts).toBe(0);
    expect(e1Row.coverWidth).toBeNull();
    expect(e1Row.coverHeight).toBeNull();
    expect(mocks.backend.delete).toHaveBeenCalledWith(oldKey);
    // absent 条目未被删除
    expect(
      await prisma.inspirationEntry.findFirst({ where: { sourceId: source.id, externalId: "e2" } }),
    ).not.toBeNull();
  });

  it("封面替换失败保留旧 ready 封面并累加 attempts；连续 3 次后暂停自动重试；手动同步清零重试并替换", async () => {
    const source = await createSource();
    const imageA = "https://img.example/a.jpg";
    const imageB = "https://img.example/b.jpg";
    mocks.runAdapter.mockResolvedValue(
      adapterResult([makeEntry({ externalId: "e1", originalImageUrl: imageA })]),
    );
    mocks.downloadCover.mockResolvedValueOnce(coverResult("a-webp", 640, 360));
    await runOnce(source.id);
    const keyA = coverKeyFor(source.id, imageA);
    expect(mocks.putCover).toHaveBeenCalledWith(keyA, Buffer.from("a-webp"));

    // 地址改为 B，下载连续失败
    mocks.runAdapter.mockResolvedValue(
      adapterResult([makeEntry({ externalId: "e1", originalImageUrl: imageB })]),
    );
    mocks.downloadCover.mockRejectedValue(new InspirationFetchError("fetch_failed"));
    mocks.putCover.mockClear();
    const keyB = coverKeyFor(source.id, imageB);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      mocks.downloadCover.mockClear();
      await runOnce(source.id, "schedule");
      expect(mocks.downloadCover).toHaveBeenCalledTimes(1);
      const row = await prisma.inspirationEntry.findFirstOrThrow({
        where: { sourceId: source.id, externalId: "e1" },
      });
      expect(row).toMatchObject({
        coverStatus: "ready",
        coverKey: keyA,
        coverAttempts: attempt,
        coverWidth: 640,
        coverHeight: 360,
      });
    }

    // 第 4 次常规同步：已连续失败 3 次，不再尝试，保留旧封面
    mocks.downloadCover.mockClear();
    await runOnce(source.id, "schedule");
    expect(mocks.downloadCover).not.toHaveBeenCalled();
    const paused = await prisma.inspirationEntry.findFirstOrThrow({
      where: { sourceId: source.id, externalId: "e1" },
    });
    expect(paused).toMatchObject({
      coverStatus: "ready",
      coverKey: keyA,
      coverAttempts: 3,
      coverWidth: 640,
      coverHeight: 360,
    });

    // 手动同步：即使 attempts=3 也重试；成功切到 keyB 并替换宽高，在提交后删除旧 keyA
    mocks.downloadCover.mockClear();
    mocks.downloadCover.mockResolvedValueOnce(coverResult("b-webp", 360, 640));
    await runOnce(source.id, "manual");
    expect(mocks.downloadCover).toHaveBeenCalledTimes(1);
    expect(mocks.putCover).toHaveBeenCalledWith(keyB, Buffer.from("b-webp"));
    const replaced = await prisma.inspirationEntry.findFirstOrThrow({
      where: { sourceId: source.id, externalId: "e1" },
    });
    expect(replaced).toMatchObject({
      coverStatus: "ready",
      coverKey: keyB,
      coverAttempts: 0,
      coverWidth: 360,
      coverHeight: 640,
    });
    expect(mocks.backend.delete).toHaveBeenCalledWith(keyA);
  });

  it("运行中断时已完成封面即时落库：后续同步仅处理未完成条目", async () => {
    const source = await createSource();
    const entries = [
      makeEntry({ externalId: "e1", originalImageUrl: "https://img.example/1.jpg" }),
      makeEntry({ externalId: "e2", originalImageUrl: "https://img.example/2.jpg" }),
    ];
    mocks.runAdapter.mockResolvedValue(adapterResult(entries));
    mocks.putCover.mockResolvedValue(undefined);
    mocks.downloadCover.mockImplementation(
      (url: string, options: { signal?: AbortSignal }) => {
        if (url.includes("/1.jpg")) return Promise.resolve(coverResult("one", 640, 400));
        return new Promise<ReturnType<typeof coverResult>>((_resolve, reject) => {
          const signal = options.signal;
          if (signal?.aborted) {
            reject(new Error("aborted"));
            return;
          }
          signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      },
    );

    const createdRun = await createRun(source.id, "manual");
    const outer = new AbortController();
    const execution = executeInspirationRun(createdRun.id, outer.signal);
    const deadline = Date.now() + 5000;
    let e1Row = await prisma.inspirationEntry.findFirst({
      where: { sourceId: source.id, externalId: "e1" },
    });
    while (e1Row?.coverStatus !== "ready" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      e1Row = await prisma.inspirationEntry.findFirst({
        where: { sourceId: source.id, externalId: "e1" },
      });
    }
    expect(e1Row?.coverStatus).toBe("ready");
    outer.abort();
    await execution;

    const failedRun = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: createdRun.id } });
    expect(failedRun.status).toBe("failed");
    expect(failedRun.errorCode).toBe("internal_error");
    const e1AfterFail = await prisma.inspirationEntry.findUniqueOrThrow({ where: { id: e1Row!.id } });
    expect(e1AfterFail).toMatchObject({
      coverStatus: "ready",
      coverKey: coverKeyFor(source.id, "https://img.example/1.jpg"),
      coverAttempts: 0,
      coverWidth: 640,
      coverHeight: 400,
    });
    const e2AfterFail = await prisma.inspirationEntry.findFirstOrThrow({
      where: { sourceId: source.id, externalId: "e2" },
    });
    expect(e2AfterFail).toMatchObject({ coverStatus: "pending", coverKey: null, coverAttempts: 0 });

    mocks.downloadCover.mockReset();
    mocks.downloadCover.mockResolvedValue(coverResult("two", 512, 512));
    const run2Id = await runOnce(source.id, "manual");
    const run2 = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: run2Id } });
    expect(run2.status).toBe("success");
    expect(mocks.downloadCover).toHaveBeenCalledTimes(1);
    expect(mocks.downloadCover).toHaveBeenCalledWith("https://img.example/2.jpg", expect.anything());
    const e2AfterRetry = await prisma.inspirationEntry.findUniqueOrThrow({ where: { id: e2AfterFail.id } });
    expect(e2AfterRetry).toMatchObject({
      coverStatus: "ready",
      coverKey: coverKeyFor(source.id, "https://img.example/2.jpg"),
      coverAttempts: 0,
      coverWidth: 512,
      coverHeight: 512,
    });
  });

  it("多个条目共享同一封面 key 时：仅当无其他条目引用才删除旧对象", async () => {
    const source = await createSource();
    const sharedUrl = "https://img.example/shared.jpg";
    const nextUrl = "https://img.example/next.jpg";
    const sharedKey = coverKeyFor(source.id, sharedUrl);
    const nextKey = coverKeyFor(source.id, nextUrl);
    mocks.runAdapter.mockResolvedValue(
      adapterResult([
        makeEntry({ externalId: "e1", originalImageUrl: sharedUrl }),
        makeEntry({ externalId: "e2", originalImageUrl: sharedUrl }),
      ]),
    );
    mocks.downloadCover.mockResolvedValue(coverResult("webp"));
    mocks.putCover.mockResolvedValue(undefined);
    await runOnce(source.id);

    // e1 移除图片：e2 仍引用共享 key，不得删除对象
    mocks.backend.delete.mockClear();
    mocks.runAdapter.mockResolvedValue(
      adapterResult([
        makeEntry({ externalId: "e1", originalImageUrl: null }),
        makeEntry({ externalId: "e2", originalImageUrl: sharedUrl }),
      ]),
    );
    await runOnce(source.id);
    expect(mocks.backend.delete).not.toHaveBeenCalled();
    const e1Row = await prisma.inspirationEntry.findFirstOrThrow({
      where: { sourceId: source.id, externalId: "e1" },
    });
    expect(e1Row).toMatchObject({ coverStatus: "none", coverKey: null, coverWidth: null, coverHeight: null });

    // e2 换图并成功：旧共享 key 已无引用，删除旧对象
    mocks.backend.delete.mockClear();
    mocks.downloadCover.mockResolvedValue(coverResult("next-webp", 480, 640));
    mocks.runAdapter.mockResolvedValue(
      adapterResult([
        makeEntry({ externalId: "e1", originalImageUrl: null }),
        makeEntry({ externalId: "e2", originalImageUrl: nextUrl }),
      ]),
    );
    await runOnce(source.id);
    const e2Row = await prisma.inspirationEntry.findFirstOrThrow({
      where: { sourceId: source.id, externalId: "e2" },
    });
    expect(e2Row).toMatchObject({ coverStatus: "ready", coverKey: nextKey, coverWidth: 480, coverHeight: 640 });
    expect(mocks.backend.delete).toHaveBeenCalledTimes(1);
    expect(mocks.backend.delete).toHaveBeenCalledWith(sharedKey);
  });

  it("无封面条目的运行在适配器返回时被中止仍记 failed，不写入条目也不写 success", async () => {
    const source = await createSource();
    const controller = new AbortController();
    mocks.runAdapter.mockImplementation(async () => {
      controller.abort();
      return adapterResult([makeEntry({ externalId: "e1", originalImageUrl: null })]);
    });
    const run = await createRun(source.id, "manual");
    await executeInspirationRun(run.id, controller.signal);

    const runRow = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(runRow).toMatchObject({
      status: "failed",
      errorCode: "internal_error",
      errorMessage: "Sync run interrupted",
      created: 0,
    });
    expect(await prisma.inspirationEntry.count({ where: { sourceId: source.id } })).toBe(0);
  });

  it("来源停用：运行标 skipped(source_disabled)，不调用适配器", async () => {
    const source = await createSource({ enabled: false, nextSyncAt: null });
    const runId = await runOnce(source.id);
    expect(mocks.runAdapter).not.toHaveBeenCalled();
    const run = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run).toMatchObject({
      status: "skipped",
      errorCode: "source_disabled",
      errorMessage: "Source is disabled",
      created: 0,
    });
    expect(run.finishedAt).not.toBeNull();
  });

  it("适配器失败：运行 failed 写安全错误摘要、保留旧条目、推进 next_sync_at；停用来源失败后 next_sync_at 保持 null", async () => {
    const source = await createSource();
    mocks.runAdapter.mockResolvedValue(
      adapterResult([makeEntry({ externalId: "keep", title: "保留条目" })]),
    );
    await runOnce(source.id);

    mocks.runAdapter.mockRejectedValue(new InspirationFetchError("fetch_timeout"));
    const failedRunId = await runOnce(source.id, "schedule");
    const failedRun = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: failedRunId } });
    expect(failedRun).toMatchObject({
      status: "failed",
      errorCode: "fetch_timeout",
      errorMessage: "Upstream request timed out",
    });
    const sourceAfter = await prisma.inspirationSource.findUniqueOrThrow({ where: { id: source.id } });
    const lastError = JSON.parse(sourceAfter.lastError!);
    expect(lastError.code).toBe("fetch_timeout");
    expect(lastError.message).toBe("Upstream request timed out");
    // 错误摘要不包含任何 URL / 响应正文
    expect(sourceAfter.lastError).not.toContain("http");
    expect(sourceAfter.nextSyncAt!.getTime()).toBeGreaterThan(failedRun.finishedAt!.getTime() + 59 * 60_000 - 1000);

    const kept = await prisma.inspirationEntry.findFirstOrThrow({
      where: { sourceId: source.id, externalId: "keep" },
    });
    expect(kept.title).toBe("保留条目");

    // 未知异常归为 internal_error，不落堆栈
    mocks.runAdapter.mockRejectedValue(new Error("boom at https://secret.example?token=abc"));
    const internalRunId = await runOnce(source.id, "schedule");
    const internalRun = await prisma.inspirationSyncRun.findUniqueOrThrow({
      where: { id: internalRunId },
    });
    expect(internalRun).toMatchObject({
      status: "failed",
      errorCode: "internal_error",
      errorMessage: "Unexpected error during sync",
    });
    const sourceAfterInternal = await prisma.inspirationSource.findUniqueOrThrow({
      where: { id: source.id },
    });
    expect(sourceAfterInternal.lastError).not.toContain("secret");
    expect(sourceAfterInternal.lastError).not.toContain("boom");
  });

  it("非 queued 运行（重复投递 / 已终态）不重复执行；来源删除后运行不存在直接返回", async () => {
    const doneSource = await createSource();
    const doneRun = await createRun(doneSource.id, "manual", "success");
    await executeInspirationRun(doneRun.id);
    expect(mocks.runAdapter).not.toHaveBeenCalled();
    const runningSource = await createSource();
    const runningRun = await createRun(runningSource.id, "manual", "running");
    await executeInspirationRun(runningRun.id);
    expect(mocks.runAdapter).not.toHaveBeenCalled();
    await executeInspirationRun("run_missing");
    expect(mocks.runAdapter).not.toHaveBeenCalled();

    const deletedSource = await createSource();
    const queued = await createRun(deletedSource.id, "manual", "queued");
    await prisma.inspirationSource.delete({ where: { id: deletedSource.id } });
    await executeInspirationRun(queued.id);
    expect(mocks.runAdapter).not.toHaveBeenCalled();
  });
});

describe.skipIf(!databaseTestsEnabled)("调度认领、滞留收口、运行保留与孤立封面清理（真实库）", () => {
  it("认领到期且无活跃运行的启用来源，推进 next_sync_at 并尽力入队", async () => {
    const now = new Date();
    const due = await createSource({ nextSyncAt: new Date(now.getTime() - 1000) });
    const future = await createSource({ nextSyncAt: new Date(now.getTime() + 60_000) });
    const disabled = await createSource({ enabled: false, nextSyncAt: new Date(now.getTime() - 1000) });
    const busy = await createSource({ nextSyncAt: new Date(now.getTime() - 1000) });
    const activeRun = await createRun(busy.id, "manual", "running");

    const claimed = await claimDueInspirationSources(now);
    expect(claimed).toHaveLength(1);
    expect(claimed[0].sourceId).toBe(due.id);
    expect(mocks.ensureJob).toHaveBeenCalledTimes(1);
    expect(mocks.ensureJob).toHaveBeenCalledWith(claimed[0].runId);

    const run = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: claimed[0].runId } });
    expect(run).toMatchObject({ sourceId: due.id, trigger: "schedule", status: "queued" });
    const dueAfter = await prisma.inspirationSource.findUniqueOrThrow({ where: { id: due.id } });
    expect(dueAfter.nextSyncAt!.getTime()).toBe(now.getTime() + 60 * 60_000);

    const futureAfter = await prisma.inspirationSource.findUniqueOrThrow({ where: { id: future.id } });
    expect(futureAfter.nextSyncAt!.getTime()).toBe(future.nextSyncAt!.getTime());
    const disabledAfter = await prisma.inspirationSource.findUniqueOrThrow({ where: { id: disabled.id } });
    expect(disabledAfter.nextSyncAt!.getTime()).toBe(disabled.nextSyncAt!.getTime());
    expect(await prisma.inspirationSyncRun.count({ where: { sourceId: disabled.id } })).toBe(0);
    expect(await prisma.inspirationSyncRun.count({ where: { sourceId: busy.id } })).toBe(1);
    expect(activeRun.status).toBe("running");

    // 推进后立即再次认领不会重复创建
    expect(await claimDueInspirationSources(now)).toEqual([]);
  });

  it("滞留 running 判 failed(stale_timeout) 并写来源错误；滞留 queued 重新入队；未滞留运行不动", async () => {
    const now = new Date();
    const staleTime = new Date(now.getTime() - 11 * 60_000);

    const staleRunningSource = await createSource({ enabled: true });
    const staleRunning = await createRun(staleRunningSource.id, "manual", "running");
    await prisma.inspirationSyncRun.update({
      where: { id: staleRunning.id },
      data: { startedAt: staleTime },
    });

    const freshRunningSource = await createSource({ enabled: true });
    const freshRunning = await createRun(freshRunningSource.id, "manual", "running");
    await prisma.inspirationSyncRun.update({
      where: { id: freshRunning.id },
      data: { startedAt: new Date(now.getTime() - 60_000) },
    });

    const staleQueuedSource = await createSource({ enabled: true });
    const staleQueued = await createRun(staleQueuedSource.id, "schedule", "queued");
    await prisma.$executeRaw`UPDATE inspiration_sync_runs SET created_at = ${staleTime} WHERE id = ${staleQueued.id}`;

    const freshQueuedSource = await createSource({ enabled: true });
    const freshQueued = await createRun(freshQueuedSource.id, "schedule", "queued");

    const outcome = await recoverStaleInspirationRuns(now);
    expect(outcome).toEqual({ runningFailed: 1, queuedEnqueued: 1 });
    expect(mocks.ensureJob).toHaveBeenCalledTimes(1);
    expect(mocks.ensureJob).toHaveBeenCalledWith(staleQueued.id);

    const failedRow = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: staleRunning.id } });
    expect(failedRow).toMatchObject({
      status: "failed",
      errorCode: "stale_timeout",
      errorMessage: "Sync run stalled and was marked failed",
    });
    expect(failedRow.finishedAt).not.toBeNull();
    const sourceAfter = await prisma.inspirationSource.findUniqueOrThrow({
      where: { id: staleRunningSource.id },
    });
    expect(JSON.parse(sourceAfter.lastError!).code).toBe("stale_timeout");

    expect(
      (await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: freshRunning.id } })).status,
    ).toBe("running");
    expect(
      (await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: staleQueued.id } })).status,
    ).toBe("queued");
    expect(
      (await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: freshQueued.id } })).status,
    ).toBe("queued");
  });

  it("滞留运行超过单批 500 条时分页收口全部记录", async () => {
    const now = new Date();
    const staleTime = new Date(now.getTime() - 11 * 60_000);
    const bulkCount = 501;
    const sourceBase = {
      name: "批量来源",
      kind: "json_feed",
      config: JSON.stringify({ feedUrl: "https://feed.example/feed.json" }),
      enabled: true,
      intervalMinutes: 60,
      defaults: DEFAULT_SOURCE_DEFAULTS,
      nextSyncAt: null,
    };
    await prisma.inspirationSource.createMany({
      data: Array.from({ length: bulkCount * 2 }, (_, i) => ({
        ...sourceBase,
        id: `src_bulk_${String(i).padStart(4, "0")}`,
      })),
    });
    await prisma.inspirationSyncRun.createMany({
      data: [
        ...Array.from({ length: bulkCount }, (_, i) => ({
          id: `run_bulk_q_${String(i).padStart(4, "0")}`,
          sourceId: `src_bulk_${String(i).padStart(4, "0")}`,
          trigger: "schedule",
          status: "queued",
          createdAt: staleTime,
        })),
        ...Array.from({ length: bulkCount }, (_, i) => ({
          id: `run_bulk_r_${String(i).padStart(4, "0")}`,
          sourceId: `src_bulk_${String(bulkCount + i).padStart(4, "0")}`,
          trigger: "schedule",
          status: "running",
          startedAt: staleTime,
        })),
      ],
    });

    const outcome = await recoverStaleInspirationRuns(now);
    expect(outcome).toEqual({ runningFailed: bulkCount, queuedEnqueued: bulkCount });
    expect(mocks.ensureJob).toHaveBeenCalledTimes(bulkCount);
    expect(mocks.ensureJob).toHaveBeenLastCalledWith(`run_bulk_q_${String(bulkCount - 1).padStart(4, "0")}`);
    expect(
      await prisma.inspirationSyncRun.count({
        where: { status: "failed", errorCode: "stale_timeout" },
      }),
    ).toBe(bulkCount);
    const lastRunning = await prisma.inspirationSyncRun.findUniqueOrThrow({
      where: { id: `run_bulk_r_${String(bulkCount - 1).padStart(4, "0")}` },
    });
    expect(lastRunning.status).toBe("failed");
  }, 60_000);

  it("运行记录保留：每来源最多 50 条或 30 天（先到为准），按来源隔离", async () => {
    const now = new Date();
    const sourceA = await createSource();
    const sourceB = await createSource();
    for (let i = 0; i < 55; i += 1) {
      const run = await createRun(sourceA.id, "schedule", "success");
      await prisma.$executeRaw`UPDATE inspiration_sync_runs SET created_at = ${new Date(now.getTime() - i * 60_000)} WHERE id = ${run.id}`;
    }
    const oldRun = await createRun(sourceA.id, "schedule", "success");
    await prisma.$executeRaw`UPDATE inspiration_sync_runs SET created_at = ${new Date(now.getTime() - 31 * 24 * 60 * 60_000)} WHERE id = ${oldRun.id}`;
    const otherSourceRun = await createRun(sourceB.id, "schedule", "success");
    await prisma.$executeRaw`UPDATE inspiration_sync_runs SET created_at = ${new Date(now.getTime() - 31 * 24 * 60 * 60_000)} WHERE id = ${otherSourceRun.id}`;

    // 按来源清理：源 A 旧记录与超 50 条的部分被删，源 B 不受影响
    await pruneInspirationRuns(now, sourceA.id);
    const remainingA = await prisma.inspirationSyncRun.findMany({
      where: { sourceId: sourceA.id },
      orderBy: { createdAt: "desc" },
    });
    expect(remainingA).toHaveLength(50);
    expect(remainingA.some((run) => run.id === oldRun.id)).toBe(false);
    expect(await prisma.inspirationSyncRun.findUnique({ where: { id: otherSourceRun.id } })).not.toBeNull();

    // 全局清理会删掉源 B 超过 31 天的记录
    await pruneInspirationRuns(now);
    expect(
      await prisma.inspirationSyncRun.findUnique({ where: { id: otherSourceRun.id } }),
    ).toBeNull();
  });

  it("孤立封面清理：ready 缺对象置回 failed（保留 attempts），只删超过 24h 宽限期的无引用对象", async () => {
    const now = new Date();
    const old = now.getTime() - 25 * 60 * 60_000;
    const fresh = now.getTime() - 1 * 60 * 60_000;
    const source = await createSource();
    const baseEntry = {
      sourceId: source.id,
      mode: "image",
      title: "t",
      description: "d",
      prompt: "p",
      category: "c",
      tags: "[]",
      contentHash: "h",
      coverAttempts: 0,
      firstSeenAt: now,
      lastSeenAt: now,
    };
    const readyKey = `${sourceCoverPrefix(source.id)}ready.webp`;
    const missingKey = `${sourceCoverPrefix(source.id)}missing.webp`;
    const orphanOldKey = `${sourceCoverPrefix(source.id)}orphan-old.webp`;
    const orphanFreshKey = `${sourceCoverPrefix(source.id)}orphan-fresh.webp`;
    const userKey = "user-files/keep.png";

    await prisma.inspirationEntry.createMany({
      data: [
        { ...baseEntry, id: "ent_ready", externalId: "r", coverStatus: "ready", coverKey: readyKey, coverWidth: 640, coverHeight: 480 },
        {
          ...baseEntry,
          id: "ent_missing",
          externalId: "m",
          coverStatus: "ready",
          coverKey: missingKey,
          coverAttempts: 1,
          coverWidth: 640,
          coverHeight: 480,
        },
      ],
    });
    mocks.backend.list.mockResolvedValue([
      { key: readyKey, size: 1, lastModifiedMs: old },
      { key: orphanOldKey, size: 1, lastModifiedMs: old },
      { key: orphanFreshKey, size: 1, lastModifiedMs: fresh },
    ]);
    mocks.backend.stat.mockImplementation(async (key: string) => {
      if (key === missingKey) return null;
      return { key, size: 1, lastModifiedMs: old };
    });
    mocks.backend.delete.mockResolvedValue(undefined);

    const outcome = await cleanupOrphanedInspirationCovers(now);
    expect(outcome).toEqual({ scanned: 3, deleted: 1, missingReady: 1 });
    expect(mocks.backend.list).toHaveBeenCalledWith("inspirations/covers/");
    expect(mocks.backend.delete).toHaveBeenCalledTimes(1);
    expect(mocks.backend.delete).toHaveBeenCalledWith(orphanOldKey);
    expect(mocks.backend.delete).not.toHaveBeenCalledWith(orphanFreshKey);
    expect(mocks.backend.delete).not.toHaveBeenCalledWith(readyKey);
    expect(mocks.backend.delete).not.toHaveBeenCalledWith(userKey);

    const readyRow = await prisma.inspirationEntry.findUniqueOrThrow({ where: { id: "ent_ready" } });
    expect(readyRow).toMatchObject({ coverStatus: "ready", coverKey: readyKey, coverWidth: 640, coverHeight: 480 });
    const missingRow = await prisma.inspirationEntry.findUniqueOrThrow({ where: { id: "ent_missing" } });
    expect(missingRow).toMatchObject({
      coverStatus: "failed",
      coverKey: null,
      coverAttempts: 1,
      coverWidth: null,
      coverHeight: null,
    });
  });
});
