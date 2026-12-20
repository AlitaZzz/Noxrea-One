/**
 * 管理后台审计写入（specs/platform/admin-console.md 规则 8，D4）。
 *
 * 与业务写入同事务提交：审计写入失败抛出异常 → 事务回滚 → 业务失败。
 * before / after 只保存脱敏摘要：密钥字段值以 REDACTED 占位，明文不得进入审计与日志。
 */
import type { AdminAuditAction, AdminAuditTargetType } from "@leosa/shared/admin";
import { Prisma } from "@server/core/database/generated/client";
import type { DbTx } from "@server/core/database/transaction";

export type { AdminAuditAction, AdminAuditTargetType };

/** 密钥字段在审计摘要中的占位符 */
export const AUDIT_REDACTED = "[redacted]";

export interface AdminAuditInput {
  operatorId: number;
  action: AdminAuditAction;
  targetType: AdminAuditTargetType;
  targetId: string;
  /** 创建操作为 null；其余为脱敏后的变更前摘要 */
  before: Record<string, unknown> | null;
  /** 删除操作为 null；其余为脱敏后的变更后摘要 */
  after: Record<string, unknown> | null;
  ip: string | null;
}

function auditJsonValue(value: Record<string, unknown> | null): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}

export async function writeAdminAuditTx(tx: DbTx, input: AdminAuditInput): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      operatorId: input.operatorId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      before: auditJsonValue(input.before),
      after: auditJsonValue(input.after),
      ip: input.ip,
    },
  });
}
