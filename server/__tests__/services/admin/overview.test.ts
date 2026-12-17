/**
 * 管理后台概览聚合（specs/platform/admin-console.md 规则 1 / 验收标准）
 * 真实 PostgreSQL 库回归测试：
 * 用户 / 任务区间统计与 UTC 日趋势补零、成功率口径（无终态样本为 null）、
 * 存储用量、能力分布排序、需要关注项（近 24h 失败与 topErrorCode、失败产物、GC 试运行）、
 * 就绪摘要映射与最近 5 条任务。
 */
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const mocks = vi.hoisted(() => ({
  gcDryRun: true,
  readReadiness: vi.fn(),
}));

vi.mock("@server/core/settings", () => ({
  getSetting: (key: string) => {
    if (key === "storage.gc_dry_run") return mocks.gcDryRun;
    throw new Error(`unexpected getSetting(${key})`);
  },
}));
vi.mock("@server/services/health/readiness", () => ({
  readReadiness: mocks.readReadiness,
}));

import { getAdminOverview } from "@server/services/admin/overview";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

const DAY = 86_400_000;
const READY_CHECKS = {
  database: true,
  redis: true,
  worker: true,
  queueDepth: 0,
  mediaWorker: true,
  mediaQueueDepth: 0,
  storage: true,
};

function utcTodayStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

async function seedUser(input: {
  username: string;
  role?: string;
  isActive?: boolean;
  createdAt?: Date;
}) {
  return prisma.user.create({
    data: {
      username: input.username,
      hashedPassword: "h",
      role: input.role ?? "user",
      isActive: input.isActive ?? true,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
}

async function seedTask(input: {
  id: string;
  userId: number;
  type: string;
  status: string;
  errorCode?: string | null;
  createdAt: Date;
}) {
  return prisma.generationTask.create({
    data: {
      id: input.id,
      userId: input.userId,
      nodeId: `node-${input.id}`,
      type: input.type,
      status: input.status,
      errorCode: input.errorCode ?? null,
      createdAt: input.createdAt,
    },
  });
}

async function seedFile(userId: number, hashChar: string, size: number) {
  return prisma.fileObject.create({
    data: { userId, hash: hashChar.repeat(64), size: BigInt(size) },
  });
}

let renditionSeq = 0;
async function seedRendition(userId: number, status: string) {
  const n = renditionSeq++;
  return prisma.mediaRendition.create({
    data: {
      userId,
      sourceKey: `${userId}/00/${String(n).padStart(64, "a")}.mp4`,
      kind: "proxy",
      profileId: "proxy-default",
      recipeParams: "{}",
      recipeRuntime: "{}",
      rendererVersion: 1,
      digest: `digest-${n}`,
      bundleId: `bundle-${n}`,
      status,
      ...(status === "failed" ? { errorCode: "decode_failed" } : {}),
    },
  });
}

beforeAll(async () => {
  // 以非 UTC 会话时区运行：趋势日桶必须按 UTC 墙钟归组，不随数据库会话时区偏移
  cleanup = await setupTestDatabase({ sessionTimeZone: "Asia/Shanghai" });
  const client = await import("@server/core/database/client");
  prisma = client.prisma;
}, 60_000);

afterAll(async () => {
  await cleanup?.();
});

beforeEach(async () => {
  vi.clearAllMocks();
  renditionSeq = 0;
  mocks.gcDryRun = true;
  mocks.readReadiness.mockResolvedValue({ ready: true, checks: READY_CHECKS });
  await prisma.mediaRendition.deleteMany();
  await prisma.fileObject.deleteMany();
  await prisma.canvasProject.deleteMany();
  await prisma.generationTask.deleteMany();
  await prisma.user.deleteMany();
});

describe.skipIf(!databaseTestsEnabled)("getAdminOverview（真实 PostgreSQL 库）", () => {
  it("7 天窗口：汇总、趋势补零、能力分布、关注项、健康摘要与最近任务", async () => {
    const now = new Date();
    const todayStart = utcTodayStart(now);
    const rangeStart7 = new Date(todayStart.getTime() - 6 * DAY);
    const previousStart7 = new Date(rangeStart7.getTime() - 7 * DAY);
    mocks.gcDryRun = false;

    const u1 = await seedUser({
      username: "alice",
      role: "admin",
      createdAt: new Date(todayStart.getTime() - DAY),
    });
    const u2 = await seedUser({
      username: "bob",
      createdAt: new Date(todayStart.getTime() - 8 * DAY),
    });
    const u3 = await seedUser({
      username: "carol",
      isActive: false,
      createdAt: new Date(todayStart.getTime() - 20 * DAY),
    });

    // 今日 5 条：completed 1 / failed 3（E_UPSTREAM ×2、E_OTHER ×1）/ cancelled 1
    await seedTask({
      id: "t1",
      userId: u1.id,
      type: "image",
      status: "completed",
      createdAt: new Date(todayStart.getTime() + 1_000),
    });
    await seedTask({
      id: "t2",
      userId: u1.id,
      type: "image",
      status: "failed",
      errorCode: "E_UPSTREAM",
      createdAt: new Date(todayStart.getTime() + 2_000),
    });
    await seedTask({
      id: "t3",
      userId: u1.id,
      type: "video",
      status: "failed",
      errorCode: "E_UPSTREAM",
      createdAt: new Date(todayStart.getTime() + 3_000),
    });
    await seedTask({
      id: "t4",
      userId: u1.id,
      type: "video",
      status: "cancelled",
      createdAt: new Date(todayStart.getTime() + 4_000),
    });
    await seedTask({
      id: "t5",
      userId: u1.id,
      type: "image",
      status: "failed",
      errorCode: "E_OTHER",
      createdAt: new Date(todayStart.getTime() + 5_000),
    });
    // 窗口起始日 1 条失败（超过 24h，不计入失败任务关注项）
    await seedTask({
      id: "t6",
      userId: u1.id,
      type: "llm",
      status: "failed",
      errorCode: "E_OLD",
      createdAt: new Date(rangeStart7.getTime() + 1_000),
    });
    // 上一周期 1 条（completed），更早 1 条不计入任何窗口
    await seedTask({
      id: "t7",
      userId: u1.id,
      type: "image",
      status: "completed",
      createdAt: new Date(rangeStart7.getTime() - 1_000),
    });
    await seedTask({
      id: "t8",
      userId: u1.id,
      type: "image",
      status: "completed",
      createdAt: new Date(previousStart7.getTime() - 1_000),
    });
    // 在途任务（不随窗口过滤）：pending + processing
    await seedTask({
      id: "t9",
      userId: u2.id,
      type: "image",
      status: "pending",
      createdAt: new Date(previousStart7.getTime() - 2_000),
    });
    await seedTask({
      id: "t10",
      userId: u2.id,
      type: "image",
      status: "processing",
      createdAt: new Date(previousStart7.getTime() - 3_000),
    });

    await seedFile(u1.id, "a", 100);
    await seedFile(u1.id, "b", 200);
    await seedFile(u2.id, "c", 50);

    await seedRendition(u1.id, "failed");
    await seedRendition(u1.id, "failed");
    await seedRendition(u1.id, "pending");
    await seedRendition(u1.id, "ready");

    const checks = {
      database: true,
      redis: false,
      worker: true,
      queueDepth: 3,
      mediaWorker: false,
      mediaQueueDepth: null,
      storage: true,
    };
    mocks.readReadiness.mockResolvedValue({ ready: false, checks });

    const overview = await getAdminOverview(7);

    expect(overview.rangeDays).toBe(7);
    expect(Number.isNaN(Date.parse(overview.generatedAt))).toBe(false);

    expect(overview.users).toEqual({
      total: 3,
      active: 2,
      disabled: 1,
      newInRange: 1,
      newPrevious: 1,
    });

    expect(overview.tasks).toMatchObject({
      totalInRange: 6,
      previousTotal: 1,
      succeeded: 1,
      failed: 4,
      cancelled: 1,
      inFlight: 2,
      successRate: 1 / 5,
    });

    const trend = overview.tasks.trend;
    expect(trend).toHaveLength(7);
    expect(trend[0]).toEqual({
      date: rangeStart7.toISOString().slice(0, 10),
      total: 1,
      succeeded: 0,
      failed: 1,
      cancelled: 0,
    });
    for (let i = 1; i < 6; i += 1) {
      expect(trend[i]).toEqual({
        date: new Date(rangeStart7.getTime() + i * DAY).toISOString().slice(0, 10),
        total: 0,
        succeeded: 0,
        failed: 0,
        cancelled: 0,
      });
    }
    expect(trend[6]).toEqual({
      date: todayStart.toISOString().slice(0, 10),
      total: 5,
      succeeded: 1,
      failed: 3,
      cancelled: 1,
    });

    expect(overview.storage).toEqual({ usedBytes: 350, fileCount: 3 });
    expect(overview.capability).toEqual([
      { type: "image", count: 3 },
      { type: "video", count: 2 },
      { type: "llm", count: 1 },
    ]);
    expect(overview.attention).toEqual({
      failedTasks24h: 3,
      topErrorCode: "E_UPSTREAM",
      failedRenditions: 2,
      gcDryRun: false,
    });
    expect(overview.health).toEqual({ status: "not_ready", checks });

    expect(overview.recentTasks.map((t) => t.id)).toEqual(["t5", "t4", "t3", "t2", "t1"]);
    expect(overview.recentTasks[0]).toEqual({
      id: "t5",
      type: "image",
      status: "failed",
      errorCode: "E_OTHER",
      userId: u1.id,
      username: "alice",
      createdAt: new Date(todayStart.getTime() + 5_000),
    });
    expect(overview.recentTasks[4]).toMatchObject({ id: "t1", errorCode: null });
    // 未进入最近任务的用户不影响聚合
    expect(u3.id).toBeGreaterThan(0);
  });

  it("空库 30 天窗口：趋势全零补满、成功率 null、健康 ready 映射", async () => {
    const now = new Date();
    const todayStart = utcTodayStart(now);
    const rangeStart30 = new Date(todayStart.getTime() - 29 * DAY);

    const overview = await getAdminOverview(30);

    expect(overview.rangeDays).toBe(30);
    expect(overview.users).toEqual({
      total: 0,
      active: 0,
      disabled: 0,
      newInRange: 0,
      newPrevious: 0,
    });
    expect(overview.tasks).toEqual({
      totalInRange: 0,
      previousTotal: 0,
      succeeded: 0,
      failed: 0,
      cancelled: 0,
      inFlight: 0,
      successRate: null,
      trend: Array.from({ length: 30 }, (_, i) => ({
        date: new Date(rangeStart30.getTime() + i * DAY).toISOString().slice(0, 10),
        total: 0,
        succeeded: 0,
        failed: 0,
        cancelled: 0,
      })),
    });
    expect(overview.storage).toEqual({ usedBytes: 0, fileCount: 0 });
    expect(overview.capability).toEqual([]);
    expect(overview.attention).toEqual({
      failedTasks24h: 0,
      topErrorCode: null,
      failedRenditions: 0,
      gcDryRun: true,
    });
    expect(overview.health).toEqual({ status: "ready", checks: READY_CHECKS });
    expect(overview.recentTasks).toEqual([]);
  });

  it("30 天窗口边界：新增用户与上一周期任务按窗口切分正确", async () => {
    const now = new Date();
    const todayStart = utcTodayStart(now);
    const rangeStart30 = new Date(todayStart.getTime() - 29 * DAY);
    const previousStart30 = new Date(rangeStart30.getTime() - 30 * DAY);

    const uRecent = await seedUser({
      username: "recent",
      createdAt: new Date(todayStart.getTime() - 20 * DAY),
    });
    await seedUser({
      username: "previous",
      createdAt: new Date(todayStart.getTime() - 40 * DAY),
    });

    await seedTask({
      id: "cur-1",
      userId: uRecent.id,
      type: "image",
      status: "completed",
      createdAt: new Date(todayStart.getTime() + 1_000),
    });
    await seedTask({
      id: "prev-1",
      userId: uRecent.id,
      type: "image",
      status: "completed",
      createdAt: new Date(previousStart30.getTime() + DAY),
    });
    // 超过上一周期起点：不计入
    await seedTask({
      id: "old-1",
      userId: uRecent.id,
      type: "image",
      status: "completed",
      createdAt: new Date(previousStart30.getTime() - 1_000),
    });

    const overview = await getAdminOverview(30);

    expect(overview.users).toMatchObject({
      total: 2,
      active: 2,
      disabled: 0,
      newInRange: 1,
      newPrevious: 1,
    });
    expect(overview.tasks.totalInRange).toBe(1);
    expect(overview.tasks.previousTotal).toBe(1);
    expect(overview.tasks.succeeded).toBe(1);
    expect(overview.tasks.successRate).toBe(1);
    expect(overview.capability).toEqual([{ type: "image", count: 1 }]);
    expect(overview.tasks.trend).toHaveLength(30);
    expect(overview.tasks.trend[29]).toMatchObject({ total: 1, succeeded: 1 });
  });

  it("趋势日桶按 UTC 日期归组，不受数据库会话时区影响", async () => {
    const [{ timezone }] = await prisma.$queryRaw<{ timezone: string }[]>`
      SELECT current_setting('TimeZone') AS timezone
    `;
    expect(timezone).toBe("Asia/Shanghai");

    const now = new Date();
    const todayStart = utcTodayStart(now);
    const yesterdayStart = new Date(todayStart.getTime() - DAY);
    const user = await seedUser({ username: "tz-buckets" });
    await seedTask({
      id: "tz-yesterday-late",
      userId: user.id,
      type: "image",
      status: "completed",
      // 昨日 20:30 UTC：在 +08 会话下按本地日期会落到今日
      createdAt: new Date(yesterdayStart.getTime() + 20.5 * 3_600_000),
    });
    await seedTask({
      id: "tz-today-early",
      userId: user.id,
      type: "image",
      status: "completed",
      createdAt: new Date(todayStart.getTime() + 30 * 60_000),
    });

    const overview = await getAdminOverview(7);

    const yesterdayKey = yesterdayStart.toISOString().slice(0, 10);
    const todayKey = todayStart.toISOString().slice(0, 10);
    expect(overview.tasks.trend).toHaveLength(7);
    expect(overview.tasks.trend[5]).toMatchObject({
      date: yesterdayKey,
      total: 1,
      succeeded: 1,
    });
    expect(overview.tasks.trend[6]).toMatchObject({
      date: todayKey,
      total: 1,
      succeeded: 1,
    });
  });
});
