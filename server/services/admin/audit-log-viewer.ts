/**
 * 管理后台审计日志只读查询（specs/platform/admin-audit-log-viewer.md）。
 *
 * 仅读取 admin_audit_logs 与操作者 username；不写数据库、不修改既有审计写入链。
 * created_at 在库中是 timestamp(3)（无时区），查询与展示统一按 UTC 口径解释。
 */
import {
  type AdminAuditAction,
  type AdminAuditTargetType,
  parseUtcIsoDateTime,
} from "@leosa/shared/admin";

import { prisma } from "@server/core/database/client";
import type { Prisma } from "@server/core/database/generated/client";

import { AdminError } from "./errors";

export interface AdminAuditLogListParams {
  page: number;
  pageSize: number;
  search?: string;
  action?: AdminAuditAction;
  targetType?: AdminAuditTargetType;
  targetId?: string;
  from?: string;
  to?: string;
}

export interface AdminAuditLogListItem {
  id: number;
  operatorId: number;
  operatorUsername: string | null;
  action: string;
  targetType: string;
  targetId: string;
  ip: string | null;
  createdAt: Date;
}

export interface AdminAuditLogListResponse {
  items: AdminAuditLogListItem[];
  total: number;
}

export interface AdminAuditLogDetail extends AdminAuditLogListItem {
  before: unknown;
  after: unknown;
}

const LIST_AUDIT_SELECT = {
  id: true,
  operatorId: true,
  action: true,
  targetType: true,
  targetId: true,
  ip: true,
  createdAt: true,
} as const satisfies Prisma.AdminAuditLogSelect;

function parseUtcBoundary(value: string | undefined): Date | null {
  if (!value) return null;
  const date = parseUtcIsoDateTime(value);
  if (!date) {
    throw new AdminError(422, "common.invalid_request");
  }
  // 无时区 timestamp 按 UTC 解释：ISO 时刻换算后的 UTC 年月日时分秒毫秒即边界值。
  return new Date(date.getTime());
}

function auditWhere(params: AdminAuditLogListParams): Prisma.AdminAuditLogWhereInput {
  const where: Prisma.AdminAuditLogWhereInput = {};
  const search = params.search?.trim();
  if (search) {
    // 仅把规范十进制文本当作操作者 ID 精确匹配；前导零、超 int4 的值只按 targetId 文本搜索。
    const operatorId = /^(?:0|[1-9]\d*)$/.test(search) ? Number(search) : null;
    const canMatchOperatorId =
      operatorId !== null && Number.isSafeInteger(operatorId) && operatorId <= 2_147_483_647;
    where.AND = [
      {
        OR: [
          { targetId: { contains: search, mode: "insensitive" } },
          ...(canMatchOperatorId ? [{ operatorId: { equals: operatorId } }] : []),
        ],
      },
    ];
  }
  if (params.action) where.action = params.action;
  if (params.targetType) where.targetType = params.targetType;
  if (params.targetId) where.targetId = params.targetId;

  const from = parseUtcBoundary(params.from);
  const to = parseUtcBoundary(params.to);
  if (from && to && from.getTime() > to.getTime()) {
    throw new AdminError(422, "common.invalid_request");
  }
  if (from || to) {
    where.createdAt = {
      ...(from ? { gte: from } : {}),
      ...(to ? { lt: to } : {}),
    };
  }
  return where;
}

function withOperatorUsername<T extends { operatorId: number }>(row: T, username: string | null) {
  return { ...row, operatorUsername: username };
}

export async function listAdminAuditLogs(
  params: AdminAuditLogListParams,
): Promise<AdminAuditLogListResponse> {
  const where = auditWhere(params);
  const skip = (params.page - 1) * params.pageSize;
  const [rows, total] = await Promise.all([
    prisma.adminAuditLog.findMany({
      where,
      select: LIST_AUDIT_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: params.pageSize,
    }),
    prisma.adminAuditLog.count({ where }),
  ]);
  const operatorIds = [...new Set(rows.map((row) => row.operatorId))];
  const operators = operatorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: operatorIds } },
        select: { id: true, username: true },
      })
    : [];
  const usernameById = new Map(operators.map((user) => [user.id, user.username]));
  return {
    items: rows.map((row) =>
      withOperatorUsername(row, usernameById.get(row.operatorId) ?? null),
    ),
    total,
  };
}

export async function getAdminAuditLog(id: number): Promise<AdminAuditLogDetail> {
  const row = await prisma.adminAuditLog.findUnique({
    where: { id },
    select: { ...LIST_AUDIT_SELECT, before: true, after: true },
  });
  if (!row) throw new AdminError(404, "admin.audit_log_not_found");
  const operator = await prisma.user.findUnique({
    where: { id: row.operatorId },
    select: { username: true },
  });
  return withOperatorUsername(row, operator?.username ?? null);
}
