/**
 * 管理后台存储与文件只读快照（specs/platform/admin-console.md 规则 13 / D16）
 * 真实 PostgreSQL 库回归测试：
 * file_objects 总量与 Top 用户排序 / 截断、media_renditions 状态与近期失败、
 * 运行后端与本地磁盘、策略摘要与 GC 状态，以及只读边界与敏感信息不泄露。
 */
import { newUuidV7 } from "@server/utils/uuid";
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";
import { resetTestSettings } from "../../helpers/settings";

const mocks = vi.hoisted(() => ({
  readRuntimeSnapshot: vi.fn(),
  getStorageGcLastRun: vi.fn(),
  storageRuntimeInfo: vi.fn(),
  statfs: vi.fn(),
}));

vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());
vi.mock("@server/core/metrics", () => ({
  metrics: { readRuntimeSnapshot: mocks.readRuntimeSnapshot },
}));
vi.mock("@server/services/storage/gc", () => ({
  getStorageGcLastRun: mocks.getStorageGcLastRun,
}));
vi.mock("@server/services/storage/service", () => ({
  storageRuntimeInfo: mocks.storageRuntimeInfo,
}));
vi.mock("node:fs/promises", () => ({
  default: { statfs: mocks.statfs },
}));

import { getAdminStorage } from "@server/services/admin/storage";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

const SECRET_ENDPOINT = "https://s3.secret.internal:9000";
const SECRET_BUCKET = "secret-bucket-name";
const SECRET_KEY_ID = "AKIASECRETKEYID";
const SECRET_ACCESS_KEY = "super-secret-access-key";

const GC_CUMULATIVE = {
  runsOk: 3,
  runsPartial: 1,
  runsFailed: 2,
  reclaimedBytes: 4096,
};

const POLICY_DEFAULTS = {
  backend: "local",
  upstreamRefDelivery: "signed-url",
  defaultQuotaMb: 20 * 1024,
  gcDryRun: true,
  gcGraceHours: 48,
  gcIntervalSeconds: 86_400,
  gcStartupDelaySeconds: 60,
  gcBatchSize: 500,
  derivedTtlHours: 720,
  stagingMaxAgeHours: 24,
} as const;

async function seedUser(input: {
  username: string;
  displayName?: string | null;
  email?: string | null;
}) {
  return prisma.user.create({
    data: { id: newUuidV7(),
      username: input.username,
      hashedPassword: "hashed-secret-value",
      role: "user",
      isActive: true,
      displayName: input.displayName ?? null,
      email: input.email ?? null,
    },
  });
}

let hashSeq = 0;
function nextHash(): string {
  hashSeq += 1;
  return hashSeq.toString(16).padStart(64, "0");
}

async function seedFile(userId: string, size: number) {
  return prisma.fileObject.create({
    data: {
      userId,
      hash: nextHash(),
      size: BigInt(size),
      mimeType: "image/png",
      ext: ".png",
      source: "test",
    },
  });
}

let renditionSeq = 0;
async function seedRendition(input: {
  userId: string;
  status: string;
  kind?: string;
  errorCode?: string | null;
  attempts?: number;
  updatedAt?: Date;
  sourceKey?: string;
}) {
  renditionSeq += 1;
  const n = renditionSeq;
  return prisma.mediaRendition.create({
    data: {
      userId: input.userId,
      sourceKey: input.sourceKey ?? `${input.userId}/01900000-0000-7000-8000-000000000000/${n.toString(16).padStart(64, "0")}.mp4`,
      kind: input.kind ?? "proxy",
      profileId: "proxy.scrub",
      recipeParams: '{"secret":"recipe-params"}',
      recipeRuntime: '{"secret":"recipe-runtime"}',
      rendererVersion: 1,
      digest: `digest-${n}`,
      bundleId: `bundle-${n}`,
      status: input.status,
      storageKey: input.status === "ready" ? `_renditions/${n}.mp4` : null,
      metadata: input.status === "ready" ? '{"secret":"metadata"}' : null,
      errorCode: input.errorCode ?? null,
      attempts: input.attempts ?? 0,
      ...(input.updatedAt ? { updatedAt: input.updatedAt } : {}),
    },
  });
}

beforeAll(async () => {
  cleanup = await setupTestDatabase();
  const client = await import("@server/core/database/client");
  prisma = client.prisma;
}, 60_000);

afterAll(async () => {
  await cleanup?.();
});

beforeEach(async () => {
  vi.clearAllMocks();
  resetTestSettings();
  mocks.storageRuntimeInfo.mockReturnValue({ backend: "local", diskRoot: "/var/lib/leosa" });
  mocks.statfs.mockResolvedValue({
    bsize: 1024,
    blocks: 1000,
    bfree: 400,
    bavail: 300,
  });
  mocks.getStorageGcLastRun.mockReturnValue({
    completedAt: "2026-12-17T04:00:00.000Z",
    result: "partial",
  });
  mocks.readRuntimeSnapshot.mockResolvedValue({
    processing: { storageGc: GC_CUMULATIVE },
  });
  await prisma.mediaRendition.deleteMany();
  await prisma.fileObject.deleteMany();
  await prisma.systemSetting.deleteMany();
  await prisma.user.deleteMany();
});

async function seedUsageFixture() {
  const users = [];
  for (let i = 1; i <= 10; i += 1) {
    users.push(
      await seedUser({
        username: `user${i}`,
        displayName: i === 2 ? null : `User ${i}`,
        email: i === 1 ? "alice@example.com" : null,
      }),
    );
  }
  // 用量：u3 最高；u1 与 u2 并列（u1 更低 id 应在前）；u9 / u10 应被 Top 8 截断
  await seedFile(users[2].id, 5000);
  await seedFile(users[0].id, 1000);
  await seedFile(users[0].id, 500);
  await seedFile(users[1].id, 1500);
  await seedFile(users[3].id, 1200);
  await seedFile(users[4].id, 900);
  await seedFile(users[5].id, 800);
  await seedFile(users[6].id, 700);
  await seedFile(users[7].id, 600);
  await seedFile(users[8].id, 500);
  await seedFile(users[9].id, 400);
  return users;
}

describe.skipIf(!databaseTestsEnabled)("getAdminStorage（真实 PostgreSQL 库）", () => {
  it("聚合存储总量与 Top 8 用户用量，返回媒体状态、近期失败、策略与 GC 状态", async () => {
    const users = await seedUsageFixture();
    // 策略摘要来自库中已保存配置（运行快照保持默认 local，模拟 backend 保存后待重启生效）
    await prisma.systemSetting.createMany({
      data: [
        { key: "storage.backend", value: "s3" },
        { key: "storage.upstream_ref_delivery", value: "base64" },
        { key: "storage.quota.default_mb", value: "2048" },
        { key: "storage.gc_dry_run", value: "false" },
        { key: "storage.gc_grace_hours", value: "72" },
        { key: "storage.gc_interval_seconds", value: "3600" },
        { key: "storage.gc_startup_delay_seconds", value: "30" },
        { key: "storage.gc_batch_size", value: "250" },
        { key: "storage.derived_ttl_hours", value: "168" },
        { key: "storage.staging_max_age_hours", value: "12" },
        { key: "storage.s3.endpoint", value: SECRET_ENDPOINT },
        { key: "storage.s3.bucket", value: SECRET_BUCKET },
        { key: "storage.s3.access_key_id", value: SECRET_KEY_ID },
        { key: "storage.s3.secret_access_key", value: SECRET_ACCESS_KEY },
      ],
    });

    const base = Date.parse("2026-12-17T00:00:00.000Z");
    await seedRendition({ userId: users[0].id, status: "ready" });
    await seedRendition({ userId: users[1].id, status: "ready", kind: "sprite" });
    await seedRendition({ userId: users[0].id, status: "running" });
    await seedRendition({ userId: users[1].id, status: "pending" });
    for (let i = 0; i < 10; i += 1) {
      await seedRendition({
        userId: users[0].id,
        status: "failed",
        kind: i % 2 === 0 ? "proxy" : "sprite",
        errorCode: i === 0 ? "render_timeout" : i === 1 ? null : "render_failed",
        attempts: i + 1,
        updatedAt: new Date(base + i * 60_000),
        sourceKey: `${users[0].id}/01900000-0000-7000-8000-000000000000/${String(i).padStart(64, "a")}.mp4`,
      });
    }

    const result = await getAdminStorage();

    expect(Number.isNaN(Date.parse(result.generatedAt))).toBe(false);
    expect(result.backend).toBe("local");
    expect(result.disk).toEqual({
      totalBytes: 1000 * 1024,
      usedBytes: 600 * 1024,
      availableBytes: 300 * 1024,
      usagePercent: 60,
    });
    expect(result.totals).toEqual({ usedBytes: 13_100, fileCount: 11 });
    expect(result.topUsers).toEqual([
      { userId: users[2].id, username: "user3", displayName: "User 3", usedBytes: 5000, fileCount: 1 },
      { userId: users[0].id, username: "user1", displayName: "User 1", usedBytes: 1500, fileCount: 2 },
      { userId: users[1].id, username: "user2", displayName: "user2", usedBytes: 1500, fileCount: 1 },
      { userId: users[3].id, username: "user4", displayName: "User 4", usedBytes: 1200, fileCount: 1 },
      { userId: users[4].id, username: "user5", displayName: "User 5", usedBytes: 900, fileCount: 1 },
      { userId: users[5].id, username: "user6", displayName: "User 6", usedBytes: 800, fileCount: 1 },
      { userId: users[6].id, username: "user7", displayName: "User 7", usedBytes: 700, fileCount: 1 },
      { userId: users[7].id, username: "user8", displayName: "User 8", usedBytes: 600, fileCount: 1 },
    ]);

    expect(result.renditions.total).toBe(14);
    expect(result.renditions.byStatus).toEqual({ pending: 1, running: 1, ready: 2, failed: 10 });
    expect(result.renditions.failedRecent).toHaveLength(8);
    expect(result.renditions.failedRecent.map((item) => item.sourceKey)).toEqual(
      Array.from({ length: 8 }, (_, index) => {
        const i = 9 - index;
        return `${users[0].id}/01900000-0000-7000-8000-000000000000/${String(i).padStart(64, "a")}.mp4`;
      }),
    );
    const newest = result.renditions.failedRecent[0];
    expect(newest).toEqual({
      id: expect.any(String),
      sourceKey: `${users[0].id}/01900000-0000-7000-8000-000000000000/${"9".padStart(64, "a")}.mp4`,
      kind: "sprite",
      errorCode: "render_failed",
      attempts: 10,
      updatedAt: new Date(base + 9 * 60_000),
    });
    expect(Object.keys(newest).sort()).toEqual([
      "attempts",
      "errorCode",
      "id",
      "kind",
      "sourceKey",
      "updatedAt",
    ]);

    expect(result.policy).toEqual({
      backend: "s3",
      upstreamRefDelivery: "base64",
      defaultQuotaMb: 2048,
      gcDryRun: false,
      gcGraceHours: 72,
      gcIntervalSeconds: 3600,
      gcStartupDelaySeconds: 30,
      gcBatchSize: 250,
      derivedTtlHours: 168,
      stagingMaxAgeHours: 12,
    });
    expect(result.gc).toEqual({
      lastRunAt: "2026-12-17T04:00:00.000Z",
      lastResult: "partial",
      ...GC_CUMULATIVE,
    });

    const serialized = JSON.stringify(result);
    for (const secret of [
      "alice@example.com",
      "hashed-secret-value",
      SECRET_ENDPOINT,
      SECRET_BUCKET,
      SECRET_KEY_ID,
      SECRET_ACCESS_KEY,
      "recipe-params",
      "recipe-runtime",
      "metadata",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(result.topUsers.some((user) => "email" in user)).toBe(false);
  });

  it("未知历史渲染状态计入 renditions.total，但不计入 byStatus 已知状态分解", async () => {
    const user = await seedUser({ username: "legacy-rendition" });
    await seedRendition({ userId: user.id, status: "ready" });
    await seedRendition({ userId: user.id, status: "queued_legacy" });

    const result = await getAdminStorage();

    expect(result.renditions.total).toBe(2);
    expect(result.renditions.byStatus).toEqual({ pending: 0, running: 0, ready: 1, failed: 0 });
  });

  it("空数据时返回零值与空数组，策略沿用注册表默认值", async () => {
    const result = await getAdminStorage();

    expect(result.totals).toEqual({ usedBytes: 0, fileCount: 0 });
    expect(result.topUsers).toEqual([]);
    expect(result.renditions).toEqual({
      total: 0,
      byStatus: { pending: 0, running: 0, ready: 0, failed: 0 },
      failedRecent: [],
    });
    expect(result.policy).toEqual(POLICY_DEFAULTS);
  });

  it("策略摘要读取已保存配置而非运行快照：重启生效前的配置差异可被识别", async () => {
    // 运行快照（getSetting）仍为 local，库中已保存 storage.backend=s3（待重启生效）
    await prisma.systemSetting.create({
      data: { key: "storage.backend", value: "s3" },
    });
    mocks.storageRuntimeInfo.mockReturnValue({ backend: "local", diskRoot: "/var/lib/leosa" });

    const result = await getAdminStorage();

    expect(result.backend).toBe("local");
    expect(result.policy.backend).toBe("s3");
  });

  it("s3 运行后端不读取本地磁盘；未初始化后端返回 null", async () => {
    mocks.storageRuntimeInfo.mockReturnValueOnce({ backend: "s3", diskRoot: null });
    const s3 = await getAdminStorage();
    expect(s3.backend).toBe("s3");
    expect(s3.disk).toBeNull();
    expect(mocks.statfs).not.toHaveBeenCalled();

    mocks.storageRuntimeInfo.mockReturnValueOnce(null);
    const uninitialized = await getAdminStorage();
    expect(uninitialized.backend).toBeNull();
    expect(uninitialized.disk).toBeNull();
    expect(mocks.statfs).not.toHaveBeenCalled();
  });

  it("local 后端磁盘读取失败时保留 backend=local 且 disk=null", async () => {
    mocks.statfs.mockRejectedValueOnce(new Error("statfs failed"));
    const failed = await getAdminStorage();
    expect(failed.backend).toBe("local");
    expect(failed.disk).toBeNull();

    mocks.statfs.mockResolvedValueOnce({ bsize: 0, blocks: 1000, bfree: 0, bavail: 0 });
    const invalid = await getAdminStorage();
    expect(invalid.backend).toBe("local");
    expect(invalid.disk).toBeNull();
  });

  it("GC 最近运行与累计指标读取失败时降级为空 / 零值，不影响数据库聚合", async () => {
    await seedUsageFixture();
    mocks.getStorageGcLastRun.mockImplementationOnce(() => {
      throw new Error("gc state unavailable");
    });
    mocks.readRuntimeSnapshot.mockRejectedValueOnce(new Error("metrics unavailable"));

    const result = await getAdminStorage();
    expect(result.totals).toEqual({ usedBytes: 13_100, fileCount: 11 });
    expect(result.gc).toEqual({
      lastRunAt: null,
      lastResult: null,
      runsOk: 0,
      runsPartial: 0,
      runsFailed: 0,
      reclaimedBytes: 0,
    });
  });
});
