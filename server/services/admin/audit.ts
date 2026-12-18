/**
 * 管理后台审计写入（specs/platform/admin-console.md 规则 8，D4）。
 *
 * 与业务写入同事务提交：审计写入失败抛出异常 → 事务回滚 → 业务失败。
 * before / after 只保存脱敏摘要：密钥字段值以 REDACTED 占位，明文不得进入审计与日志。
 */
import type { Prisma } from "@server/core/database/generated/client";
import type { DbTx } from "@server/core/database/transaction";

export type AdminAuditAction =
  | "settings.save"
  | "user.disable"
  | "user.enable"
  | "user.role_change"
  | "user.quota_override_set"
  | "user.quota_override_clear"
  | "user.revoke_sessions"
  | "prompt_template.create"
  | "prompt_template.update"
  | "prompt_template.reorder"
  | "prompt_template.delete"
  | "prompt_template_group.create"
  | "prompt_template_group.update"
  | "prompt_template_group.delete"
  | "prompt_feature_prompt.update";

export type AdminAuditTargetType =
  | "settings"
  | "user"
  | "prompt_template"
  | "prompt_template_group"
  | "prompt_feature_prompt";

/** 密钥字段在审计摘要中的占位符 */
export const AUDIT_REDACTED = "[redacted]";

export interface AdminAuditInput {
  operatorId: number;
  action: AdminAuditAction;
  targetType: AdminAuditTargetType;
  targetId: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  ip: string | null;
}

export async function writeAdminAuditTx(tx: DbTx, input: AdminAuditInput): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      operatorId: input.operatorId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      before: input.before as Prisma.InputJsonValue,
      after: input.after as Prisma.InputJsonValue,
      ip: input.ip,
    },
  });
}
