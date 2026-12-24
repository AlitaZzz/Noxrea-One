/**
 * 管理后台审计日志只读查询（specs/platform/admin-audit-log-viewer.md）真实 PostgreSQL 库回归测试。
 */
import { newUuidV7 } from "@server/utils/uuid";
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  cleanup = await setupTestDatabase();
  const client = await import("@server/core/database/client");
  prisma = client.prisma;
}, 60_000);

afterAll(async () => {
  await cleanup?.();
});

beforeEach(async () => {
  await prisma.adminAuditLog.deleteMany();
  await prisma.user.deleteMany();
});

async function seed() {
  const alice = await prisma.user.create({
    data: { id: newUuidV7(), username: "alice", hashedPassword: "h", role: "admin" },
  });
  const bob = await prisma.user.create({
    data: { id: newUuidV7(), username: "bob", hashedPassword: "h", role: "user" },
  });
  const first = await prisma.adminAuditLog.create({
    data: {
      operatorId: alice.id,
      action: "user.disable",
      targetType: "user",
      targetId: String(bob.id),
      before: { isActive: true },
      after: { isActive: false },
      ip: "203.0.113.10",
      createdAt: new Date("2026-12-18T10:00:00.000Z"),
    },
  });
  const second = await prisma.adminAuditLog.create({
    data: {
      operatorId: bob.id,
      action: "settings.save",
      targetType: "settings",
      targetId: "system_settings",
      before: {},
      after: { "storage.gc_dry_run": "[redacted]" },
      createdAt: new Date("2026-12-19T10:00:00.000Z"),
    },
  });
  return { alice, bob, first, second };
}

describe.skipIf(!databaseTestsEnabled)("审计日志只读查询（真实 PostgreSQL 库）", () => {
  it("列表分页、排序、筛选与操作者用户名", async () => {
    const { first, second } = await seed();
    const { listAdminAuditLogs } = await import("@server/services/admin/audit-log-viewer");

    const all = await listAdminAuditLogs({ page: 1, pageSize: 20 });
    expect(all.total).toBe(2);
    expect(all.items.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(all.items[0]?.operatorUsername).toBe("bob");
    expect(all.items[1]?.operatorUsername).toBe("alice");

    const byTarget = await listAdminAuditLogs({
      page: 1,
      pageSize: 20,
      targetType: "user",
      targetId: String(first.targetId),
    });
    expect(byTarget.items.map((item) => item.id)).toEqual([first.id]);

    const byRange = await listAdminAuditLogs({
      page: 1,
      pageSize: 20,
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-20T00:00:00Z",
    });
    expect(byRange.items.map((item) => item.id)).toEqual([second.id]);

    const page2 = await listAdminAuditLogs({ page: 2, pageSize: 1 });
    expect(page2.items.map((item) => item.id)).toEqual([first.id]);
  });

  it("search 与精确 targetId 同时传入时都生效", async () => {
    const { alice, first, second } = await seed();
    const { listAdminAuditLogs } = await import("@server/services/admin/audit-log-viewer");

    const matching = await listAdminAuditLogs({
      page: 1,
      pageSize: 20,
      search: String(second.operatorId),
      targetId: second.targetId,
    });
    expect(matching.items.map((item) => item.id)).toEqual([second.id]);

    const noMatch = await listAdminAuditLogs({
      page: 1,
      pageSize: 20,
      search: alice.username,
      targetId: first.targetId,
    });
    expect(noMatch.items).toEqual([]);
  });

  it("非法时间区间、前导零搜索与 int4 越界数字搜索", async () => {
    const { bob, first } = await seed();
    const { listAdminAuditLogs } = await import("@server/services/admin/audit-log-viewer");

    await expect(
      listAdminAuditLogs({
        page: 1,
        pageSize: 20,
        from: "2026-12-20T00:00:00Z",
        to: "2026-12-19T00:00:00Z",
      }),
    ).rejects.toMatchObject({ status: 422, code: "common.invalid_request" });

    // 仅规范小写 UUID 文本可作为操作者 ID 精确匹配；非规范形态只走 targetId 文本搜索。
    const nonCanonical = await listAdminAuditLogs({
      page: 1,
      pageSize: 20,
      search: `0${bob.id}`,
    });
    expect(nonCanonical.items).toEqual([]);

    const outOfRange = await listAdminAuditLogs({
      page: 1,
      pageSize: 20,
      search: "9999999999",
    });
    expect(outOfRange.items).toEqual([]);

    const byAction = await listAdminAuditLogs({
      page: 1,
      pageSize: 20,
      action: "user.disable",
    });
    expect(byAction.items.map((item) => item.id)).toEqual([first.id]);
  });

  it("详情返回脱敏 JSON 摘要；不存在记录返回 AdminError", async () => {
    const { second } = await seed();
    const { getAdminAuditLog } = await import("@server/services/admin/audit-log-viewer");
    const { AdminError } = await import("@server/services/admin/errors");

    const detail = await getAdminAuditLog(second.id);
    expect(detail.after).toEqual({ "storage.gc_dry_run": "[redacted]" });
    expect(detail.operatorUsername).toBe("bob");

    await expect(getAdminAuditLog(999_999)).rejects.toMatchObject({
      status: 404,
      code: "admin.audit_log_not_found",
    });
    await expect(getAdminAuditLog(999_999)).rejects.toBeInstanceOf(AdminError);
  });
});
