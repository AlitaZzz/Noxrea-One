/**
 * 管理后台「灵感来源」服务（真实 PostgreSQL）：
 * 来源 CRUD / 启停调度语义 / 默认值归一、手动同步单飞与审计、试抓取只读/限频/错误映射、
 * 运行记录与只读条目视图分页筛选、审计脱敏与同事务回滚、删除级联与对象回收。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureJob: vi.fn(async () => "added" as const),
  fetchText: vi.fn(),
  checkLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
  backend: {
    list: vi.fn(async () => [] as Array<{ key: string; size: number; lastModifiedMs: number }>),
    delete: vi.fn(),
    put: vi.fn(),
    get: vi.fn(),
    stat: vi.fn(),
  },
  auditCalls: 0,
  auditFailAt: null as number | null,
}));

vi.mock("@server/services/inspiration/queue", () => ({
  ensureInspirationSyncJobBestEffort: mocks.ensureJob,
}));
vi.mock("@server/services/inspiration/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/inspiration/http")>();
  return { ...actual, fetchInspirationText: mocks.fetchText };
});
vi.mock("@server/services/inspiration/test-fetch-limiter", () => ({
  checkInspirationTestFetchLimit: mocks.checkLimit,
}));
vi.mock("@server/services/storage/service", () => ({
  getStorageBackend: () => mocks.backend,
}));
vi.mock("@server/services/admin/audit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/admin/audit")>();
  return {
    ...actual,
    writeAdminAuditTx: async (tx: unknown, input: unknown) => {
      mocks.auditCalls += 1;
      if (mocks.auditFailAt !== null && mocks.auditCalls === mocks.auditFailAt) {
        mocks.auditFailAt = null;
        throw new Error("audit write failed");
      }
      return actual.writeAdminAuditTx(tx as never, input as never);
    },
  };
});

import type { PrismaClient } from "@server/core/database/generated/client";
import type { AdminInspirationSourceWriteBody } from "@server/schemas/inspirations";
import {
  createAdminInspirationSource,
  deleteAdminInspirationSource,
  listAdminInspirationEntries,
  listAdminInspirationSources,
  listAdminInspirationSourceRuns,
  startAdminInspirationSourceSync,
  testFetchAdminInspirationSource,
  updateAdminInspirationSource,
} from "@server/services/admin/inspirations";
import { AdminError } from "@server/services/admin/errors";
import { InspirationFetchError } from "@server/services/inspiration/errors";
import { coverKeyFor, sourceCoverPrefix } from "@server/services/inspiration/cover";
import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const CTX = { operatorId: "01900000-0000-7000-8000-000000000007", ip: "198.51.100.1" };
const SECRET_FEED_URL = "https://Feed.Example:8443/path/feed.json?token=SECRET&key=SECRET";
const REDACTED_FEED_URL = "https://feed.example:8443/path/feed.json";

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
  mocks.backend.list.mockResolvedValue([]);
  mocks.checkLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.auditCalls = 0;
  mocks.auditFailAt = null;
  if (!databaseTestsEnabled) return;
  await prisma.adminAuditLog.deleteMany();
  await prisma.inspirationSyncRun.deleteMany();
  await prisma.inspirationEntry.deleteMany();
  await prisma.inspirationSource.deleteMany();
});

function feedBody(overrides: Partial<AdminInspirationSourceWriteBody> = {}): AdminInspirationSourceWriteBody {
  return {
    name: "  Weekly Feed  ",
    kind: "json_feed",
    config: { feedUrl: SECRET_FEED_URL },
    enabled: true,
    intervalMinutes: 720,
    defaults: {
      mode: "text",
      category: " 精选 ",
      tags: [" A ", "a", "B"],
      credit: " 作者 ",
      license: " CC-BY ",
    },
    ...overrides,
  };
}

async function audits() {
  return prisma.adminAuditLog.findMany({ orderBy: { id: "asc" } });
}

function asRecord(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

async function expectAdminError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(AdminError);
  const adminError = error as AdminError;
  expect(adminError.status).toBe(status);
  expect(adminError.code).toBe(code);
  return adminError;
}

async function createDisabledSource(name = "基线来源") {
  return createAdminInspirationSource(CTX, {
    name,
    kind: "json_feed",
    config: { feedUrl: "https://feed.example/base.json" },
    enabled: false,
    intervalMinutes: 360,
  });
}

async function seedEntry(sourceId: string, overrides: Record<string, unknown> = {}) {
  const id = `ent_${Math.random().toString(36).slice(2, 12)}`;
  const now = new Date();
  return prisma.inspirationEntry.create({
    data: {
      id,
      sourceId,
      externalId: `ext_${id}`,
      mode: "image",
      title: "标题",
      description: "描述",
      prompt: "提示词",
      originalImageUrl: "https://img.example/pic.jpg",
      category: "分类",
      tags: JSON.stringify(["t1"]),
      contentHash: "hash",
      coverStatus: "none",
      coverAttempts: 0,
      firstSeenAt: now,
      lastSeenAt: now,
      ...overrides,
    },
  });
}

describe.skipIf(!databaseTestsEnabled)("管理端灵感来源服务（真实库）", () => {
  it("新建启用：归一化保存、立即创建 create 运行并入队、审计摘要 URL 脱敏且不含查询串", async () => {
    const before = Date.now();
    const record = await createAdminInspirationSource(CTX, feedBody());
    expect(record).toMatchObject({
      name: "Weekly Feed",
      kind: "json_feed",
      config: { feedUrl: SECRET_FEED_URL },
      enabled: true,
      intervalMinutes: 720,
      entryCount: 0,
      lastError: null,
      lastSuccessAt: null,
      lastAttemptAt: null,
      defaults: { mode: "text", category: "精选", tags: ["A", "B"], credit: "作者", license: "CC-BY" },
    });
    expect(record.id).toMatch(/^src_/);
    expect(record.nextSyncAt).not.toBeNull();
    expect(Date.parse(record.nextSyncAt!)).toBeGreaterThanOrEqual(before + 720 * 60_000 - 2000);
    expect(record.lastRun).toMatchObject({
      sourceId: record.id,
      trigger: "create",
      status: "queued",
      created: 0,
      updated: 0,
      skipped: 0,
      absent: 0,
    });

    const runs = await prisma.inspirationSyncRun.findMany({ where: { sourceId: record.id } });
    expect(runs).toHaveLength(1);
    expect(mocks.ensureJob).toHaveBeenCalledTimes(1);
    expect(mocks.ensureJob).toHaveBeenCalledWith(runs[0].id);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      operatorId: CTX.operatorId,
      action: "inspiration_source.create",
      targetType: "inspiration_source",
      targetId: record.id,
      before: null,
      ip: CTX.ip,
    });
    const after = asRecord(logs[0].after);
    expect(after).toMatchObject({
      name: "Weekly Feed",
      kind: "json_feed",
      enabled: true,
      intervalMinutes: 720,
      config: { feedUrl: REDACTED_FEED_URL },
    });
    expect(JSON.stringify(logs[0])).not.toContain("SECRET");
    expect(JSON.stringify(logs[0])).not.toContain("token=");
  });

  it("新建未启用：不创建运行、不调度、不入队；seedance_cases 只保存本类型地址", async () => {
    const record = await createAdminInspirationSource(CTX, {
      name: "Seedance",
      kind: "seedance_cases",
      config: {
        casesUrl: "https://seedance.example/cases.json?key=SECRET",
        taxonomyUrl: "https://seedance.example/taxonomy.json",
        feedUrl: "https://ignored.example/feed",
      },
      enabled: false,
      intervalMinutes: 360,
    });
    expect(record.config).toEqual({
      casesUrl: "https://seedance.example/cases.json?key=SECRET",
      taxonomyUrl: "https://seedance.example/taxonomy.json",
    });
    expect(record.nextSyncAt).toBeNull();
    expect(record.lastRun).toBeNull();
    expect(await prisma.inspirationSyncRun.count()).toBe(0);
    expect(mocks.ensureJob).not.toHaveBeenCalled();

    const logs = await audits();
    const after = asRecord(logs[0].after);
    expect(after.config).toEqual({
      casesUrl: "https://seedance.example/cases.json",
      taxonomyUrl: "https://seedance.example/taxonomy.json",
    });
    expect(JSON.stringify(logs[0])).not.toContain("SECRET");
  });

  it("校验失败抛 422 inspiration.validation_failed 且不落库、不写审计", async () => {
    const error = await expectAdminError(
      createAdminInspirationSource(CTX, {
        name: "   ",
        kind: "rss_atom",
        config: { feedUrl: "ftp://invalid.example/feed" },
        intervalMinutes: 30,
        defaults: { mode: "audio" },
      }),
      422,
      "inspiration.validation_failed",
    );
    expect(error.ctx).toEqual({
      fields: [
        "name:name_required",
        "config.feedUrl:url_invalid",
        "intervalMinutes:interval_invalid",
        "defaults.mode:default_mode_invalid",
      ],
    });
    expect(await prisma.inspirationSource.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
    expect(mocks.ensureJob).not.toHaveBeenCalled();
  });

  it("编辑 / 启停：停用置 next_sync_at=null，停用→启用置 now（不立即入队），保持启用不改调度；审计动作与摘要正确", async () => {
    const created = await createDisabledSource();
    expect(created.enabled).toBe(false);

    const enabled = await updateAdminInspirationSource(CTX, created.id, {
      ...feedBody(),
      name: "重新启用",
      enabled: true,
    });
    expect(enabled.enabled).toBe(true);
    expect(enabled.nextSyncAt).not.toBeNull();
    expect(Math.abs(Date.parse(enabled.nextSyncAt!) - Date.now())).toBeLessThan(10_000);
    expect(await prisma.inspirationSyncRun.count({ where: { sourceId: created.id } })).toBe(0);
    expect(mocks.ensureJob).not.toHaveBeenCalled();

    const nextSyncAtBefore = enabled.nextSyncAt;
    const renamed = await updateAdminInspirationSource(CTX, created.id, {
      ...feedBody(),
      name: "改名",
      enabled: true,
    });
    expect(renamed.name).toBe("改名");
    expect(renamed.nextSyncAt).toBe(nextSyncAtBefore);

    const disabled = await updateAdminInspirationSource(CTX, created.id, {
      ...feedBody(),
      name: "改名",
      enabled: false,
    });
    expect(disabled.enabled).toBe(false);
    expect(disabled.nextSyncAt).toBeNull();

    const logs = await audits();
    expect(logs.map((log) => log.action)).toEqual([
      "inspiration_source.create",
      "inspiration_source.enable",
      "inspiration_source.update",
      "inspiration_source.disable",
    ]);
    const enableLog = logs[1];
    expect(asRecord(enableLog.before)).toMatchObject({ enabled: false });
    expect(asRecord(enableLog.after)).toMatchObject({ enabled: true, name: "重新启用" });
    expect(asRecord(enableLog.after).config).toEqual({ feedUrl: REDACTED_FEED_URL });
    expect(JSON.stringify(enableLog)).not.toContain("SECRET");
    expect(asRecord(logs[3].before)).toMatchObject({ enabled: true, name: "改名" });
    expect(asRecord(logs[3].after)).toMatchObject({ enabled: false });

    await expectAdminError(
      updateAdminInspirationSource(CTX, "src_missing", feedBody()),
      404,
      "inspiration.source_not_found",
    );
  });

  it("写操作与审计同事务：审计失败时新建与编辑均完整回滚", async () => {
    mocks.auditFailAt = mocks.auditCalls + 1;
    await expect(createAdminInspirationSource(CTX, feedBody())).rejects.toThrow("audit write failed");
    expect(await prisma.inspirationSource.count()).toBe(0);
    expect(await prisma.inspirationSyncRun.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
    expect(mocks.ensureJob).not.toHaveBeenCalled();

    const baseline = await createDisabledSource("原始名称");
    mocks.auditFailAt = mocks.auditCalls + 1;
    await expect(
      updateAdminInspirationSource(CTX, baseline.id, {
        ...feedBody(),
        name: "不应生效",
        enabled: true,
      }),
    ).rejects.toThrow("audit write failed");
    const unchanged = await prisma.inspirationSource.findUniqueOrThrow({ where: { id: baseline.id } });
    expect(unchanged.name).toBe("原始名称");
    expect(unchanged.enabled).toBe(false);
    expect(unchanged.nextSyncAt).toBeNull();
    expect((await audits()).map((log) => log.action)).toEqual(["inspiration_source.create"]);
  });

  it("手动同步：创建 manual 运行并入队、清零 failed 封面 attempts、写审计；活跃运行存在返回 409 且不产生新运行", async () => {
    const created = await createAdminInspirationSource(CTX, feedBody());
    const initialRunId = created.lastRun!.id;
    // 收口初始 create 运行，避免干扰手动同步
    await prisma.inspirationSyncRun.update({
      where: { id: initialRunId },
      data: { status: "success" },
    });
    mocks.ensureJob.mockClear();
    const failedEntry = await seedEntry(created.id, { coverStatus: "failed", coverAttempts: 3 });
    const readyEntry = await seedEntry(created.id, {
      coverStatus: "ready",
      coverKey: coverKeyFor(created.id, "https://img.example/x.jpg"),
      coverAttempts: 0,
    });

    const started = await startAdminInspirationSourceSync(CTX, created.id);
    expect(started.runId).toMatch(/^run_/);
    const run = await prisma.inspirationSyncRun.findUniqueOrThrow({ where: { id: started.runId } });
    expect(run).toMatchObject({ sourceId: created.id, trigger: "manual", status: "queued" });
    expect(mocks.ensureJob).toHaveBeenCalledWith(started.runId);

    const failedAfter = await prisma.inspirationEntry.findUniqueOrThrow({ where: { id: failedEntry.id } });
    expect(failedAfter.coverAttempts).toBe(0);
    expect(failedAfter.coverStatus).toBe("failed");
    const readyAfter = await prisma.inspirationEntry.findUniqueOrThrow({ where: { id: readyEntry.id } });
    expect(readyAfter.coverAttempts).toBe(0);

    const syncLog = (await audits()).at(-1)!;
    expect(syncLog).toMatchObject({
      action: "inspiration_source.sync",
      targetType: "inspiration_source",
      targetId: created.id,
    });
    expect(asRecord(syncLog.after).runId).toBe(started.runId);
    expect(JSON.stringify(syncLog)).not.toContain("SECRET");

    // 活跃（queued）运行存在：单飞 409
    await expectAdminError(
      startAdminInspirationSourceSync(CTX, created.id),
      409,
      "inspiration.source_busy",
    );
    expect(await prisma.inspirationSyncRun.count({ where: { sourceId: created.id, status: "queued" } })).toBe(1);
    expect((await audits()).filter((log) => log.action === "inspiration_source.sync")).toHaveLength(1);

    // 运行结束后可再次触发
    await prisma.inspirationSyncRun.update({ where: { id: started.runId }, data: { status: "failed" } });
    const second = await startAdminInspirationSourceSync(CTX, created.id);
    expect(second.runId).not.toBe(started.runId);

    await expectAdminError(
      startAdminInspirationSourceSync(CTX, "src_missing"),
      404,
      "inspiration.source_not_found",
    );
  });

  it("试抓取：只读不写库不写审计不下载封面，返回摘要/预览/首条；限频 429；校验先于限频；错误映射", async () => {
    mocks.fetchText.mockResolvedValue(
      JSON.stringify({
        items: [
          {
            id: "item-1",
            title: "条目一",
            content_text: "提示词一",
            summary: "简介一",
            url: "https://origin.example/1",
            image: "https://img.example/1.jpg",
            tags: ["A"],
            authors: [{ name: "作者" }],
          },
          { id: "item-2", content_text: "提示词二" },
          { id: "item-3", title: "缺正文" },
        ],
      }),
    );
    const result = await testFetchAdminInspirationSource(CTX, feedBody());
    expect(result).toMatchObject({
      kind: "json_feed",
      total: 3,
      accepted: 2,
      skipped: 1,
      truncated: false,
    });
    expect(result.previews).toHaveLength(2);
    expect(result.previews[0]).toMatchObject({
      externalId: "item-1",
      title: "条目一",
      mode: "text",
      category: "精选",
      tags: ["A"],
      credit: "作者",
      sourceUrl: "https://origin.example/1",
      hasCover: true,
    });
    expect(result.previews[1]).toMatchObject({ externalId: "item-2", hasCover: false });
    expect(result.first?.prompt).toBe("提示词一");
    expect(mocks.checkLimit).toHaveBeenCalledWith(CTX.operatorId);
    expect(mocks.backend.put).not.toHaveBeenCalled();
    expect(mocks.backend.get).not.toHaveBeenCalled();
    expect(await prisma.inspirationSource.count()).toBe(0);
    expect(await prisma.inspirationEntry.count()).toBe(0);
    expect(await audits()).toHaveLength(0);

    // 校验失败：不消耗限频、不抓取
    mocks.checkLimit.mockClear();
    mocks.fetchText.mockClear();
    await expectAdminError(
      testFetchAdminInspirationSource(CTX, feedBody({ config: { feedUrl: "javascript:alert(1)" } })),
      422,
      "inspiration.validation_failed",
    );
    expect(mocks.checkLimit).not.toHaveBeenCalled();
    expect(mocks.fetchText).not.toHaveBeenCalled();

    // 限频
    mocks.checkLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 42 });
    const limited = await expectAdminError(
      testFetchAdminInspirationSource(CTX, feedBody()),
      429,
      "inspiration.test_fetch_rate_limited",
    );
    expect(limited.ctx).toEqual({ retryAfterSeconds: 42 });
    expect(mocks.fetchText).not.toHaveBeenCalled();
    mocks.checkLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });

    // 错误映射
    const cases: Array<[InspirationFetchError, number, string]> = [
      [new InspirationFetchError("fetch_timeout"), 504, "inspiration.fetch_timeout"],
      [new InspirationFetchError("fetch_failed"), 502, "inspiration.fetch_failed"],
      [new InspirationFetchError("response_too_large"), 502, "inspiration.response_too_large"],
      [new InspirationFetchError("too_many_redirects"), 502, "inspiration.too_many_redirects"],
      [new InspirationFetchError("invalid_payload"), 422, "inspiration.invalid_payload"],
      [new InspirationFetchError("fetch_blocked"), 422, "inspiration.fetch_blocked"],
      [new InspirationFetchError("xml_unsafe"), 422, "inspiration.xml_unsafe"],
    ];
    for (const [thrown, status, code] of cases) {
      mocks.fetchText.mockRejectedValueOnce(thrown);
      await expectAdminError(testFetchAdminInspirationSource(CTX, feedBody()), status, code);
    }

    // XML 不安全内容经适配器拒绝
    mocks.fetchText.mockResolvedValueOnce('<!DOCTYPE x><rss><channel/></rss>');
    await expectAdminError(
      testFetchAdminInspirationSource(CTX, feedBody({ kind: "rss_atom", config: { feedUrl: "https://rss.example/feed" } })),
      422,
      "inspiration.xml_unsafe",
    );

    expect(await audits()).toHaveLength(0);
  });

  it("删除来源：级联删除条目与运行、审计记录 before 摘要、提交后按前缀回收封面对象；对象回收失败仍成功", async () => {
    const source = await createDisabledSource("待删除");
    const entry1 = await seedEntry(source.id);
    const entry2 = await seedEntry(source.id);
    const run = await prisma.inspirationSyncRun.create({
      data: { id: "run_del_1", sourceId: source.id, trigger: "manual", status: "success" },
    });
    const prefix = sourceCoverPrefix(source.id);
    mocks.backend.list.mockResolvedValue([
      { key: `${prefix}a.webp`, size: 1, lastModifiedMs: 1 },
      { key: `${prefix}b.webp`, size: 1, lastModifiedMs: 1 },
    ]);

    const result = await deleteAdminInspirationSource(CTX, source.id);
    expect(result).toEqual({ id: source.id, removedEntries: 2 });
    expect(await prisma.inspirationSource.findUnique({ where: { id: source.id } })).toBeNull();
    expect(await prisma.inspirationEntry.count({ where: { id: { in: [entry1.id, entry2.id] } } })).toBe(0);
    expect(await prisma.inspirationSyncRun.findUnique({ where: { id: run.id } })).toBeNull();
    expect(mocks.backend.list).toHaveBeenCalledWith(prefix);
    expect(mocks.backend.delete).toHaveBeenCalledTimes(2);
    expect(mocks.backend.delete).toHaveBeenCalledWith(`${prefix}a.webp`);
    expect(mocks.backend.delete).toHaveBeenCalledWith(`${prefix}b.webp`);

    const deleteLog = (await audits()).at(-1)!;
    expect(deleteLog).toMatchObject({
      action: "inspiration_source.delete",
      targetType: "inspiration_source",
      targetId: source.id,
      after: null,
    });
    expect(asRecord(deleteLog.before)).toMatchObject({ name: "待删除", kind: "json_feed" });

    // 对象列表失败：DB 已删除，操作仍成功（留给 24h 孤立清理）
    const source2 = await createDisabledSource("列表失败");
    await seedEntry(source2.id);
    mocks.backend.list.mockRejectedValueOnce(new Error("storage down"));
    expect(await deleteAdminInspirationSource(CTX, source2.id)).toEqual({
      id: source2.id,
      removedEntries: 1,
    });

    await expectAdminError(
      deleteAdminInspirationSource(CTX, "src_missing"),
      404,
      "inspiration.source_not_found",
    );
  });

  it("列表、运行记录与只读条目视图：排序、计数、分页与筛选", async () => {
    const first = await createDisabledSource("来源一");
    const second = await createDisabledSource("来源二");

    const entryImage = await seedEntry(first.id, {
      mode: "image",
      coverStatus: "ready",
      coverKey: coverKeyFor(first.id, "https://img.example/1.jpg"),
      firstSeenAt: new Date("2026-02-01T00:00:00Z"),
    });
    const entryVideo = await seedEntry(first.id, {
      mode: "video",
      coverStatus: "failed",
      coverAttempts: 2,
      firstSeenAt: new Date("2026-02-03T00:00:00Z"),
    });
    const entryOther = await seedEntry(second.id, {
      mode: "text",
      coverStatus: "none",
      firstSeenAt: new Date("2026-02-02T00:00:00Z"),
    });

    const list = await listAdminInspirationSources();
    expect(list.sources.map((source) => source.id)).toEqual([second.id, first.id]);
    expect(list.sources.find((s) => s.id === first.id)?.entryCount).toBe(2);
    expect(list.sources.find((s) => s.id === second.id)?.entryCount).toBe(1);

    for (let i = 0; i < 3; i += 1) {
      const run = await prisma.inspirationSyncRun.create({
        data: { id: `run_list_${i}`, sourceId: first.id, trigger: "schedule", status: "success" },
      });
      await prisma.$executeRaw`UPDATE inspiration_sync_runs SET created_at = ${new Date(Date.UTC(2026, 1, 1 + i))} WHERE id = ${run.id}`;
    }
    const runsPage1 = await listAdminInspirationSourceRuns(first.id, { page: 1, pageSize: 2 });
    expect(runsPage1.total).toBe(3);
    expect(runsPage1.items.map((run) => run.id)).toEqual(["run_list_2", "run_list_1"]);
    expect(runsPage1).toMatchObject({ page: 1, pageSize: 2 });
    const runsPage2 = await listAdminInspirationSourceRuns(first.id, { page: 2, pageSize: 2 });
    expect(runsPage2.items.map((run) => run.id)).toEqual(["run_list_0"]);
    await expectAdminError(
      listAdminInspirationSourceRuns("src_missing", { page: 1, pageSize: 20 }),
      404,
      "inspiration.source_not_found",
    );

    const allEntries = await listAdminInspirationEntries({ page: 1, pageSize: 20 });
    expect(allEntries.total).toBe(3);
    expect(allEntries.items.map((entry) => entry.id)).toEqual([
      entryVideo.id,
      entryOther.id,
      entryImage.id,
    ]);
    const readyRecord = allEntries.items.find((entry) => entry.id === entryImage.id)!;
    expect(readyRecord.coverUrl).toMatch(/^\/api\/inspirations\/covers\/ent_.+\?v=[0-9a-f]{16}$/);
    expect(readyRecord.sourceName).toBe("来源一");
    expect(allEntries.items.find((entry) => entry.id === entryVideo.id)).toMatchObject({
      coverStatus: "failed",
      coverAttempts: 2,
      coverUrl: null,
    });

    const bySource = await listAdminInspirationEntries({ page: 1, pageSize: 20, source: first.id });
    expect(bySource.items.map((entry) => entry.id)).toEqual([entryVideo.id, entryImage.id]);
    const byMode = await listAdminInspirationEntries({ page: 1, pageSize: 20, mode: "text" });
    expect(byMode.items.map((entry) => entry.id)).toEqual([entryOther.id]);
    const byCover = await listAdminInspirationEntries({
      page: 1,
      pageSize: 20,
      coverStatus: "ready",
    });
    expect(byCover.items.map((entry) => entry.id)).toEqual([entryImage.id]);
    const paged = await listAdminInspirationEntries({
      page: 2,
      pageSize: 1,
      source: first.id,
    });
    expect(paged.total).toBe(2);
    expect(paged.items.map((entry) => entry.id)).toEqual([entryImage.id]);
  });

  it("扩展来源：haohaoxue_prompts 与 youmind_readmes 保存本类型配置，审计摘要单值 / 数组逐条去查询串", async () => {
    const haohaoxue = await createAdminInspirationSource(CTX, {
      name: "好好学 AI",
      kind: "haohaoxue_prompts",
      config: {
        pageUrl: "https://www.haohaoxue.com/prompts/?token=SECRET&x=1",
        feedUrl: "https://ignored.example/feed",
        readmeUrls: ["https://ignored.example/readme"],
      },
      enabled: false,
      intervalMinutes: 360,
    });
    expect(haohaoxue.config).toEqual({
      pageUrl: "https://www.haohaoxue.com/prompts/?token=SECRET&x=1",
    });

    const youmind = await createAdminInspirationSource(CTX, {
      name: "YouMind",
      kind: "youmind_readmes",
      config: {
        readmeUrls: [
          "https://raw.githubusercontent.com/a/b/main/README_zh.md?token=SECRET",
          "https://raw.githubusercontent.com/c/d/main/README_zh.md",
          "https://raw.githubusercontent.com/a/b/main/README_zh.md?token=SECRET",
        ],
        pageUrl: "https://ignored.example/page",
      },
      enabled: false,
      intervalMinutes: 360,
    });
    expect(youmind.config).toEqual({
      readmeUrls: [
        "https://raw.githubusercontent.com/a/b/main/README_zh.md?token=SECRET",
        "https://raw.githubusercontent.com/c/d/main/README_zh.md",
      ],
    });

    const logs = await audits();
    expect(logs).toHaveLength(2);
    const haohaoxueAfter = asRecord(logs[0].after);
    expect(haohaoxueAfter).toMatchObject({
      kind: "haohaoxue_prompts",
      config: { pageUrl: "https://www.haohaoxue.com/prompts/" },
    });
    expect(Object.keys(asRecord(haohaoxueAfter.config))).toEqual(["pageUrl"]);
    const youmindAfter = asRecord(logs[1].after);
    expect(youmindAfter).toMatchObject({
      kind: "youmind_readmes",
      config: {
        readmeUrls: [
          "https://raw.githubusercontent.com/a/b/main/README_zh.md",
          "https://raw.githubusercontent.com/c/d/main/README_zh.md",
        ],
      },
    });
    expect(Object.keys(asRecord(youmindAfter.config))).toEqual(["readmeUrls"]);
    expect(JSON.stringify(logs)).not.toContain("SECRET");
    expect(JSON.stringify(logs)).not.toContain("token=");
  });

  it("试抓取扩展来源：haohaoxue_prompts 解析 HTML，youmind_readmes 并行解析 Markdown 且均以 text 类型抓取", async () => {
    const longPrompt =
      "生成一张电影感城市夜景海报，霓虹灯反射在湿润街道上，主角背影，35mm 胶片质感，细节丰富，超清画质，电影级光影层次与构图。";
    const html = `<html><script type="application/json">${JSON.stringify({
      prompts: [
        {
          id: "p-1",
          title_zh: "霓虹海报",
          prompt: longPrompt,
          category: "poster",
          tags: ["海报"],
          ratio: "9:16",
          author: "作者甲",
        },
      ],
    })}</script></html>`;
    mocks.fetchText.mockResolvedValueOnce(html);
    const haohaoxue = await testFetchAdminInspirationSource(
      CTX,
      feedBody({
        name: "好好学 AI",
        kind: "haohaoxue_prompts",
        config: { pageUrl: "https://www.haohaoxue.com/prompts/" },
      }),
    );
    expect(mocks.fetchText).toHaveBeenLastCalledWith(
      "https://www.haohaoxue.com/prompts/",
      expect.objectContaining({
        kind: "text",
        accept: expect.stringContaining("text/html"),
      }),
    );
    expect(haohaoxue).toMatchObject({
      kind: "haohaoxue_prompts",
      total: 1,
      accepted: 1,
      skipped: 0,
      truncated: false,
    });
    expect(haohaoxue.previews[0]).toMatchObject({
      externalId: "p-1",
      title: "霓虹海报",
      mode: "image",
      category: "海报设计",
      tags: ["海报"],
      credit: "作者甲",
      sourceUrl: "https://www.haohaoxue.com/prompts/",
      hasCover: true,
    });
    expect(haohaoxue.first).toMatchObject({
      prompt: longPrompt,
      originalImageUrl: "https://www.haohaoxue.com/images/prompts/p-1.webp",
      ratio: "9:16",
      publishedAt: null,
    });

    const readmeA = [
      "- [摄影](https://youmind.com/prompts?categories=photography)",
      "",
      "### No. 1: 摄影 - 第一条",
      "#### 📝 提示词",
      "```",
      "First prompt 16:9 detailed description for preview",
      "```",
      '<img src="https://img.example/501.webp">',
      "- **作者:** [甲](https://youmind.com/u/a)",
      "- **来源:** [Original](https://youmind.com/prompts/x?id=501)",
      "- **发布时间:** 2026年3月5日",
    ].join("\n");
    const readmeB = [
      "- [插画](https://youmind.com/prompts?categories=illustration)",
      "",
      "### No. 1: 插画 - 第二条",
      "#### 📝 提示词",
      "```",
      "Second prompt 4:5 detailed description for preview",
      "```",
      '<img src="https://img.example/502.webp">',
      "- **来源:** [Original](https://youmind.com/prompts/x?id=502)",
    ].join("\n");
    mocks.fetchText.mockReset();
    mocks.fetchText.mockResolvedValueOnce(readmeA).mockResolvedValueOnce(readmeB);
    const urlA = "https://raw.example/a/README_zh.md";
    const urlB = "https://raw.example/b/README_zh.md";
    const youmind = await testFetchAdminInspirationSource(
      CTX,
      feedBody({
        name: "YouMind",
        kind: "youmind_readmes",
        config: { readmeUrls: [urlA, urlB] },
      }),
    );
    expect(mocks.fetchText).toHaveBeenCalledTimes(2);
    expect(mocks.fetchText).toHaveBeenCalledWith(
      urlA,
      expect.objectContaining({ kind: "text", accept: expect.stringContaining("text/markdown") }),
    );
    expect(mocks.fetchText).toHaveBeenCalledWith(
      urlB,
      expect.objectContaining({ kind: "text", accept: expect.stringContaining("text/markdown") }),
    );
    expect(youmind).toMatchObject({
      kind: "youmind_readmes",
      total: 2,
      accepted: 2,
      skipped: 0,
      truncated: false,
    });
    expect(youmind.previews.map((preview) => preview.externalId)).toEqual(["501", "502"]);
    expect(youmind.previews[0]).toMatchObject({
      title: "第一条",
      mode: "image",
      category: "摄影",
      credit: "甲",
      sourceUrl: "https://youmind.com/prompts/x?id=501",
      hasCover: true,
    });
    expect(youmind.first).toMatchObject({
      ratio: "16:9",
      publishedAt: "2026-03-05T00:00:00.000Z",
      originalImageUrl: "https://img.example/501.webp",
    });
    expect(await audits()).toHaveLength(0);
  });
});
