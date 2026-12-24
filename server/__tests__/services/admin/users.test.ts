/**
 * 管理后台用户管理服务（specs/platform/admin-console.md 规则 2–5、9、10，D5–D8）
 * 真实 PostgreSQL 库回归测试：
 * - 列表 / 详情聚合（用量、项目数、任务数）、筛选、分页、配额解析（覆盖 / 全局 / 0 = 不限量）
 * - 写操作语义（幂等无操作不写审计）、管理员自我保护与最后管理员保护（含并发互降）
 * - 审计与业务同事务写入、启停与吊销会话提交后失效鉴权快照
 */
import { testUid } from "../../helpers/test-ids";
import { newUuidV7 } from "@server/utils/uuid";
import { MAX_QUOTA_MB } from "@leosa/shared/quota";
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const mocks = vi.hoisted(() => ({
  invalidateAuthSnapshot: vi.fn(),
  globalQuotaMb: 500,
}));

vi.mock("@server/core/auth/snapshot", () => ({
  invalidateAuthSnapshot: mocks.invalidateAuthSnapshot,
}));
vi.mock("@server/core/settings", () => ({
  getSetting: (key: string) => {
    if (key === "storage.quota.default_mb") return mocks.globalQuotaMb;
    throw new Error(`unexpected getSetting(${key})`);
  },
}));

import { AdminError } from "@server/services/admin/errors";
import {
  getAdminUserDetail,
  listAdminUsers,
  revokeAdminUserSessions,
  setAdminUserActive,
  setAdminUserQuota,
  setAdminUserRole,
} from "@server/services/admin/users";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

const MB = 1024 * 1024;
const IP = "203.0.113.7";

interface SeedUser {
  username: string;
  role?: string;
  isActive?: boolean;
  quotaBytes?: bigint | null;
  displayName?: string | null;
  email?: string | null;
  createdAt?: Date;
  tokenVersion?: number;
  lastLoginAt?: Date | null;
}

async function seedUser(input: SeedUser) {
  return prisma.user.create({
    data: { id: newUuidV7(),
      username: input.username,
      hashedPassword: "h",
      role: input.role ?? "user",
      isActive: input.isActive ?? true,
      quotaBytes: input.quotaBytes ?? null,
      displayName: input.displayName ?? null,
      email: input.email ?? null,
      tokenVersion: input.tokenVersion ?? 0,
      lastLoginAt: input.lastLoginAt ?? null,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
}

async function seedTask(userId: string, id: string, status: string, type = "image") {
  return prisma.generationTask.create({
    data: { id, userId, nodeId: `node-${id}`, type, status },
  });
}

async function seedProject(userId: string, id: string) {
  return prisma.canvasProject.create({ data: { id, userId } });
}

async function seedFile(userId: string, hash: string, size: number) {
  return prisma.fileObject.create({ data: { userId, hash, size: BigInt(size) } });
}

async function audits() {
  return prisma.adminAuditLog.findMany({ orderBy: { id: "asc" } });
}

function expectAdminError(err: unknown, status: number, code: string, ctx?: Record<string, unknown>) {
  expect(err).toBeInstanceOf(AdminError);
  const adminError = err as AdminError;
  expect(adminError.status).toBe(status);
  expect(adminError.code).toBe(code);
  if (ctx) expect(adminError.ctx).toEqual(ctx);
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
  mocks.globalQuotaMb = 500;
  await prisma.adminAuditLog.deleteMany();
  await prisma.fileObject.deleteMany();
  await prisma.canvasProject.deleteMany();
  await prisma.generationTask.deleteMany();
  await prisma.user.deleteMany();
});

describe.skipIf(!databaseTestsEnabled)("listAdminUsers（真实 PostgreSQL 库）", () => {
  async function seedRoster() {
    const admin = await seedUser({
      username: "admin",
      role: "admin",
      quotaBytes: 0n,
      displayName: "管理员A",
      email: "admin@example.com",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      lastLoginAt: new Date("2026-01-10T08:00:00.000Z"),
    });
    const bob = await seedUser({
      username: "bob",
      quotaBytes: BigInt(10 * MB),
      email: "bob@example.com",
      createdAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    const charlie = await seedUser({
      username: "charlie",
      isActive: false,
      displayName: "Charlie",
      createdAt: new Date("2026-01-03T00:00:00.000Z"),
    });
    await seedFile(bob.id, "a".repeat(64), 100);
    await seedFile(bob.id, "b".repeat(64), 200);
    await seedProject(bob.id, "p1");
    await seedTask(bob.id, "t1", "completed");
    return { admin, bob, charlie };
  }

  it("分页按创建时间倒序，聚合成用量 / 项目数 / 任务数并解析配额来源", async () => {
    const { admin, bob, charlie } = await seedRoster();

    const page1 = await listAdminUsers({ page: 1, pageSize: 2 });
    expect(page1.total).toBe(3);
    expect(page1.items.map((u) => u.id)).toEqual([charlie.id, bob.id]);

    const bobItem = page1.items[1]!;
    expect(bobItem).toMatchObject({
      username: "bob",
      displayName: "bob",
      email: "bob@example.com",
      role: "user",
      isActive: true,
      quotaOverrideBytes: 10 * MB,
      effectiveQuotaBytes: 10 * MB,
      quotaSource: "override",
      usedBytes: 300,
      projectCount: 1,
      taskCount: 1,
    });
    const charlieItem = page1.items[0]!;
    expect(charlieItem).toMatchObject({
      username: "charlie",
      displayName: "Charlie",
      email: null,
      isActive: false,
      quotaOverrideBytes: null,
      effectiveQuotaBytes: 500 * MB,
      quotaSource: "global",
      usedBytes: 0,
      projectCount: 0,
      taskCount: 0,
    });

    const page2 = await listAdminUsers({ page: 2, pageSize: 2 });
    expect(page2.total).toBe(3);
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]).toMatchObject({
      id: admin.id,
      displayName: "管理员A",
      role: "admin",
      // 覆盖值为 0：生效配额为不限量（null）
      quotaOverrideBytes: 0,
      effectiveQuotaBytes: null,
      quotaSource: "override",
      lastLoginAt: new Date("2026-01-10T08:00:00.000Z"),
    });

    const page5 = await listAdminUsers({ page: 5, pageSize: 2 });
    expect(page5.total).toBe(3);
    expect(page5.items).toEqual([]);
  });

  it("全局默认配额为 0 且用户未覆盖时生效配额为 null（不限量）", async () => {
    mocks.globalQuotaMb = 0;
    const user = await seedUser({ username: "unlimited" });

    const result = await listAdminUsers({ page: 1, pageSize: 20 });

    expect(result.items[0]).toMatchObject({
      id: user.id,
      quotaOverrideBytes: null,
      effectiveQuotaBytes: null,
      quotaSource: "global",
    });
  });

  it("search 对用户名 / 显示名 / 邮箱做大小写不敏感模糊匹配，并支持 UUID 精确匹配", async () => {
    const { charlie } = await seedRoster();

    const byUsername = await listAdminUsers({ page: 1, pageSize: 20, search: "CHAR" });
    expect(byUsername.total).toBe(1);
    expect(byUsername.items[0]!.id).toBe(charlie.id);

    const byDisplayName = await listAdminUsers({ page: 1, pageSize: 20, search: "管理员" });
    expect(byDisplayName.items.map((u) => u.username)).toEqual(["admin"]);

    const byEmail = await listAdminUsers({ page: 1, pageSize: 20, search: "BOB@EXAMPLE" });
    expect(byEmail.items.map((u) => u.username)).toEqual(["bob"]);

    const trimmed = await listAdminUsers({ page: 1, pageSize: 20, search: "  bob  " });
    expect(trimmed.items.map((u) => u.username)).toEqual(["bob"]);

    const byId = await listAdminUsers({ page: 1, pageSize: 20, search: `  ${charlie.id.toUpperCase()}  ` });
    expect(byId.total).toBe(1);
    expect(byId.items[0]!.id).toBe(charlie.id);

    const byIdPrefix = await listAdminUsers({ page: 1, pageSize: 20, search: charlie.id.slice(0, 8) });
    expect(byIdPrefix.total).toBe(0);
  });

  it("role / status 筛选与组合筛选", async () => {
    const { admin, bob, charlie } = await seedRoster();

    const admins = await listAdminUsers({ page: 1, pageSize: 20, role: "admin" });
    expect(admins.items.map((u) => u.id)).toEqual([admin.id]);

    const users = await listAdminUsers({ page: 1, pageSize: 20, role: "user" });
    expect(users.items.map((u) => u.id)).toEqual([charlie.id, bob.id]);

    const active = await listAdminUsers({ page: 1, pageSize: 20, status: "active" });
    expect(active.items.map((u) => u.id)).toEqual([bob.id, admin.id]);

    const disabled = await listAdminUsers({ page: 1, pageSize: 20, status: "disabled" });
    expect(disabled.items.map((u) => u.id)).toEqual([charlie.id]);

    const combined = await listAdminUsers({
      page: 1,
      pageSize: 20,
      role: "user",
      status: "active",
    });
    expect(combined.items.map((u) => u.id)).toEqual([bob.id]);
  });
});

describe.skipIf(!databaseTestsEnabled)("getAdminUserDetail（真实 PostgreSQL 库）", () => {
  it("返回详情聚合与配额解析；用户不存在抛 404", async () => {
    const user = await seedUser({
      username: "detail-user",
      quotaBytes: BigInt(20 * MB),
      tokenVersion: 2,
    });
    await seedFile(user.id, "c".repeat(64), 100);
    await seedFile(user.id, "d".repeat(64), 300);
    await seedProject(user.id, "p1");
    await seedProject(user.id, "p2");
    await seedTask(user.id, "t1", "completed");
    await seedTask(user.id, "t2", "completed");
    await seedTask(user.id, "t3", "failed");

    const detail = await getAdminUserDetail(user.id);

    expect(detail).toMatchObject({
      id: user.id,
      username: "detail-user",
      displayName: "detail-user",
      role: "user",
      isActive: true,
      quotaOverrideBytes: 20 * MB,
      effectiveQuotaBytes: 20 * MB,
      quotaSource: "override",
      globalQuotaMb: 500,
      usedBytes: 400,
      fileCount: 2,
      projectCount: 2,
      taskCount: 3,
      completedTaskCount: 2,
    });
    expect(detail.lastLoginAt).toBeNull();
    expect(detail.createdAt).toBeInstanceOf(Date);

    const err = await getAdminUserDetail(testUid(999999)).catch((e: unknown) => e);
    expectAdminError(err, 404, "admin.user_not_found");
  });
});

describe.skipIf(!databaseTestsEnabled)("setAdminUserActive（真实 PostgreSQL 库）", () => {
  it("禁止禁用自己（409 protected_self），不写审计", async () => {
    const admin = await seedUser({ username: "self-admin", role: "admin" });

    const err = await setAdminUserActive({
      operatorId: admin.id,
      targetId: admin.id,
      active: false,
      ip: IP,
    }).catch((e: unknown) => e);

    expectAdminError(err, 409, "admin.protected_self");
    expect((await prisma.user.findUnique({ where: { id: admin.id } }))?.isActive).toBe(true);
    expect(await audits()).toHaveLength(0);
    expect(mocks.invalidateAuthSnapshot).not.toHaveBeenCalled();
  });

  it("禁止禁用最后一个启用状态管理员（409 last_admin_protected）", async () => {
    const admin = await seedUser({ username: "only-admin", role: "admin" });
    const other = await seedUser({ username: "someone" });

    const err = await setAdminUserActive({
      operatorId: other.id,
      targetId: admin.id,
      active: false,
      ip: IP,
    }).catch((e: unknown) => e);

    expectAdminError(err, 409, "admin.last_admin_protected");
    expect((await prisma.user.findUnique({ where: { id: admin.id } }))?.isActive).toBe(true);
    expect(await audits()).toHaveLength(0);
  });

  it("禁用普通用户：更新状态、写审计并失效鉴权快照；重复禁用为幂等无操作", async () => {
    const admin = await seedUser({ username: "op-admin", role: "admin" });
    const target = await seedUser({ username: "target" });

    const disabled = await setAdminUserActive({
      operatorId: admin.id,
      targetId: target.id,
      active: false,
      ip: IP,
    });

    expect(disabled.isActive).toBe(false);
    expect((await prisma.user.findUnique({ where: { id: target.id } }))?.isActive).toBe(false);
    expect(mocks.invalidateAuthSnapshot).toHaveBeenCalledTimes(1);
    expect(mocks.invalidateAuthSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ id: target.id, isActive: false }),
    );
    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      operatorId: admin.id,
      action: "user.disable",
      targetType: "user",
      targetId: String(target.id),
      before: { isActive: true },
      after: { isActive: false },
      ip: IP,
    });

    const again = await setAdminUserActive({
      operatorId: admin.id,
      targetId: target.id,
      active: false,
      ip: IP,
    });
    expect(again.isActive).toBe(false);
    expect(await audits()).toHaveLength(1);
    expect(mocks.invalidateAuthSnapshot).toHaveBeenCalledTimes(1);
  });

  it("启用用户：写 user.enable 审计并失效鉴权快照", async () => {
    const admin = await seedUser({ username: "op-admin2", role: "admin" });
    const target = await seedUser({ username: "disabled-user", isActive: false });

    const enabled = await setAdminUserActive({
      operatorId: admin.id,
      targetId: target.id,
      active: true,
      ip: IP,
    });

    expect(enabled.isActive).toBe(true);
    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      action: "user.enable",
      before: { isActive: false },
      after: { isActive: true },
    });
    expect(mocks.invalidateAuthSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ id: target.id, isActive: true }),
    );
  });

  it("目标不存在：404 admin.user_not_found", async () => {
    const err = await setAdminUserActive({
      operatorId: "01900000-0000-7000-8000-000000000001",
      targetId: testUid(123456),
      active: false,
      ip: null,
    }).catch((e: unknown) => e);
    expectAdminError(err, 404, "admin.user_not_found");
  });

  it("两个管理员并发互相禁用：advisory 锁串行化后恰有一方失败（最后一个管理员被保护）", async () => {
    const a = await seedUser({ username: "admin-a", role: "admin" });
    const b = await seedUser({ username: "admin-b", role: "admin" });

    const results = await Promise.allSettled([
      setAdminUserActive({ operatorId: a.id, targetId: b.id, active: false, ip: IP }),
      setAdminUserActive({ operatorId: b.id, targetId: a.id, active: false, ip: IP }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expectAdminError(rejected[0]!.reason, 409, "admin.last_admin_protected");
    expect(await prisma.user.count({ where: { role: "admin", isActive: true } })).toBe(1);
    expect(await audits()).toHaveLength(1);
  });
});

describe.skipIf(!databaseTestsEnabled)("setAdminUserRole（真实 PostgreSQL 库）", () => {
  it("禁止修改自己的角色（409 protected_self）；重复设置同一角色为无操作", async () => {
    const admin = await seedUser({ username: "role-admin", role: "admin" });

    const err = await setAdminUserRole({
      operatorId: admin.id,
      targetId: admin.id,
      role: "user",
      ip: IP,
    }).catch((e: unknown) => e);
    expectAdminError(err, 409, "admin.protected_self");
    expect(await audits()).toHaveLength(0);

    const same = await setAdminUserRole({
      operatorId: admin.id,
      targetId: admin.id,
      role: "admin",
      ip: IP,
    });
    expect(same.role).toBe("admin");
    expect(await audits()).toHaveLength(0);
  });

  it("提升用户为管理员并写审计；角色变更不失效鉴权快照", async () => {
    const admin = await seedUser({ username: "promoter", role: "admin" });
    const target = await seedUser({ username: "to-promote" });

    const promoted = await setAdminUserRole({
      operatorId: admin.id,
      targetId: target.id,
      role: "admin",
      ip: IP,
    });

    expect(promoted.role).toBe("admin");
    expect((await prisma.user.findUnique({ where: { id: target.id } }))?.role).toBe("admin");
    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      operatorId: admin.id,
      action: "user.role_change",
      targetType: "user",
      targetId: String(target.id),
      before: { role: "user" },
      after: { role: "admin" },
      ip: IP,
    });
    expect(mocks.invalidateAuthSnapshot).not.toHaveBeenCalled();

    // 重复设置同一角色：幂等无操作
    await setAdminUserRole({
      operatorId: admin.id,
      targetId: target.id,
      role: "admin",
      ip: IP,
    });
    expect(await audits()).toHaveLength(1);
  });

  it("存在多个启用管理员时可降级其他管理员；降级最后一个启用管理员被拒", async () => {
    const a = await seedUser({ username: "demote-a", role: "admin" });
    const b = await seedUser({ username: "demote-b", role: "admin" });

    const demoted = await setAdminUserRole({
      operatorId: a.id,
      targetId: b.id,
      role: "user",
      ip: IP,
    });
    expect(demoted.role).toBe("user");
    expect((await prisma.user.findUnique({ where: { id: b.id } }))?.role).toBe("user");
    expect(await audits()).toHaveLength(1);

    // 此时仅剩 a 一个启用管理员：另一个操作者降级 a 被拒
    const outsider = await seedUser({ username: "demote-outsider" });
    const err = await setAdminUserRole({
      operatorId: outsider.id,
      targetId: a.id,
      role: "user",
      ip: IP,
    }).catch((e: unknown) => e);
    expectAdminError(err, 409, "admin.last_admin_protected");
    expect((await prisma.user.findUnique({ where: { id: a.id } }))?.role).toBe("admin");
  });

  it("非启用状态的管理员行可被降级（不计入启用管理员保护）", async () => {
    const active = await seedUser({ username: "active-admin", role: "admin" });
    const inactive = await seedUser({
      username: "inactive-admin",
      role: "admin",
      isActive: false,
    });

    const demoted = await setAdminUserRole({
      operatorId: active.id,
      targetId: inactive.id,
      role: "user",
      ip: IP,
    });

    expect(demoted.role).toBe("user");
    expect(await audits()).toHaveLength(1);
  });

  it("目标不存在：404 admin.user_not_found", async () => {
    const err = await setAdminUserRole({
      operatorId: "01900000-0000-7000-8000-000000000001",
      targetId: testUid(654321),
      role: "user",
      ip: null,
    }).catch((e: unknown) => e);
    expectAdminError(err, 404, "admin.user_not_found");
  });

  it("两个管理员并发互相降级：恰有一方失败，至少保留一个启用管理员", async () => {
    const a = await seedUser({ username: "race-a", role: "admin" });
    const b = await seedUser({ username: "race-b", role: "admin" });

    const results = await Promise.allSettled([
      setAdminUserRole({ operatorId: a.id, targetId: b.id, role: "user", ip: IP }),
      setAdminUserRole({ operatorId: b.id, targetId: a.id, role: "user", ip: IP }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expectAdminError(rejected[0]!.reason, 409, "admin.last_admin_protected");
    expect(await prisma.user.count({ where: { role: "admin", isActive: true } })).toBe(1);
    expect(await audits()).toHaveLength(1);
  });
});

describe.skipIf(!databaseTestsEnabled)("setAdminUserQuota（真实 PostgreSQL 库）", () => {
  it.each([
    ["负数", -1],
    ["小数", 1.5],
    ["超过上限", MAX_QUOTA_MB + 1],
    ["NaN", Number.NaN],
  ])("非法配额（%s）→ 422 admin.quota_invalid，ctx 含上限", async (_label, quotaMb) => {
    const target = await seedUser({ username: "quota-target" });

    const err = await setAdminUserQuota({
      operatorId: "01900000-0000-7000-8000-000000000001",
      targetId: target.id,
      quotaMb,
      ip: IP,
    }).catch((e: unknown) => e);

    expectAdminError(err, 422, "admin.quota_invalid", { max: MAX_QUOTA_MB });
    expect((await prisma.user.findUnique({ where: { id: target.id } }))?.quotaBytes).toBeNull();
    expect(await audits()).toHaveLength(0);
  });

  it("设置覆盖配额：写库 + 审计 before/after（字节数）；重复设置同一值为无操作", async () => {
    const admin = await seedUser({ username: "quota-admin", role: "admin" });
    const target = await seedUser({ username: "quota-user" });

    const updated = await setAdminUserQuota({
      operatorId: admin.id,
      targetId: target.id,
      quotaMb: 20,
      ip: IP,
    });

    expect(updated).toMatchObject({
      quotaOverrideBytes: 20 * MB,
      effectiveQuotaBytes: 20 * MB,
      quotaSource: "override",
    });
    expect((await prisma.user.findUnique({ where: { id: target.id } }))?.quotaBytes).toBe(
      BigInt(20 * MB),
    );
    let log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      operatorId: admin.id,
      action: "user.quota_override_set",
      targetType: "user",
      targetId: String(target.id),
      before: { quotaBytes: null },
      after: { quotaBytes: 20 * MB },
      ip: IP,
    });

    await setAdminUserQuota({
      operatorId: admin.id,
      targetId: target.id,
      quotaMb: 20,
      ip: IP,
    });
    expect(await audits()).toHaveLength(1);

    // 覆盖值 0 = 不限量
    const unlimited = await setAdminUserQuota({
      operatorId: admin.id,
      targetId: target.id,
      quotaMb: 0,
      ip: IP,
    });
    expect(unlimited).toMatchObject({
      quotaOverrideBytes: 0,
      effectiveQuotaBytes: null,
      quotaSource: "override",
    });
    log = await audits();
    expect(log).toHaveLength(2);
    expect(log[1]).toMatchObject({
      action: "user.quota_override_set",
      before: { quotaBytes: 20 * MB },
      after: { quotaBytes: 0 },
    });
  });

  it("清除覆盖配额：回落到全局默认并写 user.quota_override_clear；重复清除为无操作", async () => {
    const admin = await seedUser({ username: "quota-admin2", role: "admin" });
    const target = await seedUser({ username: "quota-override", quotaBytes: BigInt(10 * MB) });

    const cleared = await setAdminUserQuota({
      operatorId: admin.id,
      targetId: target.id,
      quotaMb: null,
      ip: IP,
    });

    expect(cleared).toMatchObject({
      quotaOverrideBytes: null,
      effectiveQuotaBytes: 500 * MB,
      quotaSource: "global",
    });
    expect((await prisma.user.findUnique({ where: { id: target.id } }))?.quotaBytes).toBeNull();
    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      action: "user.quota_override_clear",
      before: { quotaBytes: 10 * MB },
      after: { quotaBytes: null },
      ip: IP,
    });

    await setAdminUserQuota({
      operatorId: admin.id,
      targetId: target.id,
      quotaMb: null,
      ip: IP,
    });
    expect(await audits()).toHaveLength(1);
    expect(mocks.invalidateAuthSnapshot).not.toHaveBeenCalled();
  });

  it("目标不存在：404 admin.user_not_found", async () => {
    const err = await setAdminUserQuota({
      operatorId: "01900000-0000-7000-8000-000000000001",
      targetId: testUid(888888),
      quotaMb: 10,
      ip: null,
    }).catch((e: unknown) => e);
    expectAdminError(err, 404, "admin.user_not_found");
  });
});

describe.skipIf(!databaseTestsEnabled)("revokeAdminUserSessions（真实 PostgreSQL 库）", () => {
  it("递增 tokenVersion、写审计并失效鉴权快照；目标不存在 404", async () => {
    const admin = await seedUser({ username: "revoke-admin", role: "admin" });
    const target = await seedUser({ username: "revoke-user", tokenVersion: 2 });

    await revokeAdminUserSessions({ operatorId: admin.id, targetId: target.id, ip: IP });

    expect((await prisma.user.findUnique({ where: { id: target.id } }))?.tokenVersion).toBe(3);
    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      operatorId: admin.id,
      action: "user.revoke_sessions",
      targetType: "user",
      targetId: String(target.id),
      before: { tokenVersion: 2 },
      after: { tokenVersion: 3 },
      ip: IP,
    });
    expect(mocks.invalidateAuthSnapshot).toHaveBeenCalledTimes(1);
    expect(mocks.invalidateAuthSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ id: target.id, tokenVersion: 3 }),
    );

    const err = await revokeAdminUserSessions({
      operatorId: admin.id,
      targetId: testUid(777777),
      ip: null,
    }).catch((e: unknown) => e);
    expectAdminError(err, 404, "admin.user_not_found");
  });
});
