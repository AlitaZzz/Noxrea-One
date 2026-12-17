/**
 * 管理后台用户管理（specs/platform/admin-console.md 规则 2–5、10，D5–D8）。
 *
 * - 列表 / 详情：服务端分页与筛选；用量按 file_objects 的 (userId, hash) 主键前缀分组聚合，
 *   项目数 / 任务数同页批量聚合，避免 N+1。
 * - 写操作：按目标状态语义设计（重复设置同一状态为幂等无操作，不写审计）；
 *   全部经 withUserWriteTx 串行化并在同一事务内写审计（审计失败即回滚）。
 * - 管理员保护：角色 / 启停事务内先取管理员集合 advisory xact 锁（锁键含 current_database()），
 *   再在事务内判定「最后一个启用状态管理员不可禁用 / 降级」与「不得禁用 / 降级自己」，
 *   并发互降恰有一方失败。
 * - 缓存：启停与吊销会话提交后 invalidateAuthSnapshot（与 updateUser 同口径）；
 *   角色由 admin 鉴权逐次查库，无需失效快照；配额下一请求读取库值，无需失效快照。
 * - 凭证边界：不读取 / 返回密码哈希，不提供密码重置；吊销会话仅递增 tokenVersion。
 */
import { invalidateAuthSnapshot } from "@server/core/auth/snapshot";
import { prisma } from "@server/core/database/client";
import type { Prisma, User } from "@server/core/database/generated/client";
import type { DbTx } from "@server/core/database/transaction";
import { getSetting } from "@server/core/settings";
import { MAX_QUOTA_MB, quotaMbToBytes } from "@server/core/settings/registry";
import { withUserWriteTx } from "@server/crud/user-write-lock";
import { updateUserTx } from "@server/services/user/update-profile";
import { writeAdminAuditTx } from "./audit";
import { AdminError } from "./errors";

export interface AdminUserListParams {
  page: number;
  pageSize: number;
  search?: string;
  role?: "admin" | "user";
  status?: "active" | "disabled";
}

export interface AdminUserListItem {
  id: number;
  username: string;
  displayName: string;
  email: string | null;
  role: string;
  isActive: boolean;
  /** 专属配额覆盖（字节）；null = 跟随全局 */
  quotaOverrideBytes: number | null;
  /** 生效配额（字节）；null = 不限量 */
  effectiveQuotaBytes: number | null;
  quotaSource: "override" | "global";
  usedBytes: number;
  projectCount: number;
  taskCount: number;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface AdminUserListResponse {
  items: AdminUserListItem[];
  total: number;
  page: number;
  pageSize: number;
  globalQuotaMb: number;
}

export interface AdminUserDetail {
  id: number;
  username: string;
  displayName: string;
  email: string | null;
  role: string;
  isActive: boolean;
  quotaOverrideBytes: number | null;
  effectiveQuotaBytes: number | null;
  quotaSource: "override" | "global";
  globalQuotaMb: number;
  usedBytes: number;
  fileCount: number;
  projectCount: number;
  taskCount: number;
  completedTaskCount: number;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const LIST_USER_SELECT = {
  id: true,
  username: true,
  email: true,
  displayName: true,
  role: true,
  isActive: true,
  quotaBytes: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

const DETAIL_USER_SELECT = {
  ...LIST_USER_SELECT,
  updatedAt: true,
} as const;

function toNumberOrNull(value: bigint | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** 生效配额与来源：COALESCE(users.quota_bytes, 全局默认)，0 视为不限量（序列化为 null） */
function resolveQuota(quotaOverrideBytes: number | null, globalBytes: number): {
  effectiveQuotaBytes: number | null;
  quotaSource: "override" | "global";
} {
  const source = quotaOverrideBytes !== null ? "override" : "global";
  const effective = quotaOverrideBytes !== null ? quotaOverrideBytes : globalBytes;
  return { effectiveQuotaBytes: effective > 0 ? effective : null, quotaSource: source };
}

export async function listAdminUsers(params: AdminUserListParams): Promise<AdminUserListResponse> {
  const search = params.search?.trim();
  const where: Prisma.UserWhereInput = {};
  if (search) {
    where.OR = [
      { username: { contains: search, mode: "insensitive" } },
      { displayName: { contains: search, mode: "insensitive" } },
      { email: { contains: search, mode: "insensitive" } },
    ];
  }
  if (params.role) where.role = params.role;
  if (params.status) where.isActive = params.status === "active";

  const skip = (params.page - 1) * params.pageSize;
  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: LIST_USER_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: params.pageSize,
    }),
  ]);

  const globalQuotaMb = getSetting("storage.quota.default_mb");
  const globalBytes = quotaMbToBytes(globalQuotaMb);

  if (rows.length === 0) {
    return { items: [], total, page: params.page, pageSize: params.pageSize, globalQuotaMb };
  }

  const ids = rows.map((row) => row.id);
  const [usageRows, projectRows, taskRows] = await Promise.all([
    prisma.fileObject.groupBy({
      by: ["userId"],
      where: { userId: { in: ids } },
      _sum: { size: true },
    }),
    prisma.canvasProject.groupBy({
      by: ["userId"],
      where: { userId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.generationTask.groupBy({
      by: ["userId"],
      where: { userId: { in: ids } },
      _count: { _all: true },
    }),
  ]);

  const usageByUser = new Map(usageRows.map((r) => [r.userId, Number(r._sum.size ?? 0)]));
  const projectsByUser = new Map(projectRows.map((r) => [r.userId, r._count._all]));
  const tasksByUser = new Map(taskRows.map((r) => [r.userId, r._count._all]));

  const items = rows.map((row): AdminUserListItem => {
    const quotaOverrideBytes = toNumberOrNull(row.quotaBytes);
    const { effectiveQuotaBytes, quotaSource } = resolveQuota(quotaOverrideBytes, globalBytes);
    return {
      id: row.id,
      username: row.username,
      displayName: row.displayName ?? row.username,
      email: row.email,
      role: row.role,
      isActive: row.isActive,
      quotaOverrideBytes,
      effectiveQuotaBytes,
      quotaSource,
      usedBytes: usageByUser.get(row.id) ?? 0,
      projectCount: projectsByUser.get(row.id) ?? 0,
      taskCount: tasksByUser.get(row.id) ?? 0,
      lastLoginAt: row.lastLoginAt,
      createdAt: row.createdAt,
    };
  });

  return { items, total, page: params.page, pageSize: params.pageSize, globalQuotaMb };
}

export async function getAdminUserDetail(userId: number): Promise<AdminUserDetail> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: DETAIL_USER_SELECT });
  if (!user) throw new AdminError(404, "admin.user_not_found");

  const [fileAgg, projectCount, taskCount, completedTaskCount] = await Promise.all([
    prisma.fileObject.aggregate({
      where: { userId },
      _sum: { size: true },
      _count: { _all: true },
    }),
    prisma.canvasProject.count({ where: { userId } }),
    prisma.generationTask.count({ where: { userId } }),
    prisma.generationTask.count({ where: { userId, status: "completed" } }),
  ]);

  const globalQuotaMb = getSetting("storage.quota.default_mb");
  const globalBytes = quotaMbToBytes(globalQuotaMb);
  const quotaOverrideBytes = toNumberOrNull(user.quotaBytes);
  const { effectiveQuotaBytes, quotaSource } = resolveQuota(quotaOverrideBytes, globalBytes);

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName ?? user.username,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    quotaOverrideBytes,
    effectiveQuotaBytes,
    quotaSource,
    globalQuotaMb,
    usedBytes: Number(fileAgg._sum.size ?? 0),
    fileCount: fileAgg._count._all,
    projectCount,
    taskCount,
    completedTaskCount,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

/**
 * 管理员集合锁：串行化所有影响「启用状态管理员数量」的事务（角色变更 / 启停）。
 * 加锁顺序固定为「用户写锁（withUserWriteTx）→ 管理员集合锁」，不存在反向路径，无死锁环。
 */
async function lockAdminRolesTx(tx: DbTx): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended('leosa:admin-roles:' || current_database(), 0))) AS admin_roles_lock`;
}

async function countActiveAdminsTx(tx: DbTx): Promise<number> {
  return tx.user.count({ where: { role: "admin", isActive: true } });
}

export interface AdminUserActionInput {
  operatorId: number;
  targetId: number;
  ip: string | null;
}

export async function setAdminUserActive(
  input: AdminUserActionInput & { active: boolean },
): Promise<AdminUserDetail> {
  const { operatorId, targetId, active, ip } = input;

  const result = await withUserWriteTx(targetId, async (tx) => {
    await lockAdminRolesTx(tx);
    const target = await tx.user.findUnique({ where: { id: targetId } });
    if (!target) throw new AdminError(404, "admin.user_not_found");
    if (!active && operatorId === targetId) {
      throw new AdminError(409, "admin.protected_self");
    }
    if (target.isActive === active) {
      return { changed: false as const, user: target };
    }
    if (!active && target.role === "admin") {
      const activeAdmins = await countActiveAdminsTx(tx);
      if (activeAdmins <= 1) throw new AdminError(409, "admin.last_admin_protected");
    }

    // 复用资料写事务原语（字段白名单 + 行更新）；提交后与 updateUser 同口径失效鉴权快照
    const user = await updateUserTx(tx, targetId, { isActive: active });
    await writeAdminAuditTx(tx, {
      operatorId,
      action: active ? "user.enable" : "user.disable",
      targetType: "user",
      targetId: String(targetId),
      before: { isActive: target.isActive },
      after: { isActive: user.isActive },
      ip,
    });
    return { changed: true as const, user };
  });

  if (result.changed) await invalidateAuthSnapshot(result.user);
  return getAdminUserDetail(targetId);
}

export async function setAdminUserRole(
  input: AdminUserActionInput & { role: "admin" | "user" },
): Promise<AdminUserDetail> {
  const { operatorId, targetId, role, ip } = input;

  await withUserWriteTx(targetId, async (tx) => {
    await lockAdminRolesTx(tx);
    const target = await tx.user.findUnique({ where: { id: targetId } });
    if (!target) throw new AdminError(404, "admin.user_not_found");
    if (operatorId === targetId && role !== target.role) {
      throw new AdminError(409, "admin.protected_self");
    }
    if (target.role === role) return;
    if (target.role === "admin" && target.isActive) {
      const activeAdmins = await countActiveAdminsTx(tx);
      if (activeAdmins <= 1) throw new AdminError(409, "admin.last_admin_protected");
    }

    const user = await tx.user.update({ where: { id: targetId }, data: { role } });
    await writeAdminAuditTx(tx, {
      operatorId,
      action: "user.role_change",
      targetType: "user",
      targetId: String(targetId),
      before: { role: target.role },
      after: { role: user.role },
      ip,
    });
  });

  // 角色由 admin 鉴权逐次查库读取：无需失效鉴权快照，下一请求即按新角色判定
  return getAdminUserDetail(targetId);
}

export async function setAdminUserQuota(
  input: AdminUserActionInput & { quotaMb: number | null },
): Promise<AdminUserDetail> {
  const { operatorId, targetId, quotaMb, ip } = input;

  if (
    quotaMb !== null &&
    (!Number.isInteger(quotaMb) || quotaMb < 0 || quotaMb > MAX_QUOTA_MB)
  ) {
    throw new AdminError(422, "admin.quota_invalid", { max: MAX_QUOTA_MB });
  }
  const nextBytes: bigint | null =
    quotaMb === null ? null : BigInt(quotaMb) * BigInt(1024 * 1024);

  await withUserWriteTx(targetId, async (tx) => {
    const target = await tx.user.findUnique({ where: { id: targetId } });
    if (!target) throw new AdminError(404, "admin.user_not_found");

    const previous = target.quotaBytes;
    const unchanged =
      (previous === null && nextBytes === null) ||
      (previous !== null && nextBytes !== null && previous === nextBytes);
    if (unchanged) return;

    const user = await tx.user.update({
      where: { id: targetId },
      data: { quotaBytes: nextBytes },
    });
    await writeAdminAuditTx(tx, {
      operatorId,
      action: quotaMb === null ? "user.quota_override_clear" : "user.quota_override_set",
      targetType: "user",
      targetId: String(targetId),
      before: { quotaBytes: toNumberOrNull(previous) },
      after: { quotaBytes: toNumberOrNull(user.quotaBytes) },
      ip,
    });
  });

  // 配额由配额单点在请求时读取库值：无需失效鉴权快照，下一请求即生效
  return getAdminUserDetail(targetId);
}

export async function revokeAdminUserSessions(
  input: AdminUserActionInput,
): Promise<AdminUserDetail> {
  const { operatorId, targetId, ip } = input;

  const user: User = await withUserWriteTx(targetId, async (tx) => {
    const target = await tx.user.findUnique({ where: { id: targetId } });
    if (!target) throw new AdminError(404, "admin.user_not_found");

    const updated = await tx.user.update({
      where: { id: targetId },
      data: { tokenVersion: { increment: 1 } },
    });
    await writeAdminAuditTx(tx, {
      operatorId,
      action: "user.revoke_sessions",
      targetType: "user",
      targetId: String(targetId),
      before: { tokenVersion: target.tokenVersion },
      after: { tokenVersion: updated.tokenVersion },
      ip,
    });
    return updated;
  });

  await invalidateAuthSnapshot(user);
  return getAdminUserDetail(targetId);
}
