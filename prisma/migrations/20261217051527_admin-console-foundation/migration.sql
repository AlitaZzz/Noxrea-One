-- AlterTable
ALTER TABLE "users" ADD COLUMN     "quota_bytes" BIGINT;

-- CreateTable
CREATE TABLE "admin_audit_logs" (
    "id" SERIAL NOT NULL,
    "operator_id" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "ip" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_audit_logs_created_at_idx" ON "admin_audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "admin_audit_logs_target_type_target_id_idx" ON "admin_audit_logs"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "generation_tasks_created_at_idx" ON "generation_tasks"("created_at");

-- Comments
COMMENT ON COLUMN "users"."quota_bytes" IS '用户专属存储配额（字节）；NULL 表示跟随全局默认 storage.quota.default_mb；0 表示不限量。';
COMMENT ON TABLE "admin_audit_logs" IS '管理后台敏感写操作审计日志。与业务写入同事务落库，审计失败即回滚业务写；before/after 仅存脱敏快照（密钥键值以 [redacted] 占位）。';
COMMENT ON COLUMN "admin_audit_logs"."id" IS '行 id（自增）。';
COMMENT ON COLUMN "admin_audit_logs"."operator_id" IS '执行操作的管理员用户 id。';
COMMENT ON COLUMN "admin_audit_logs"."action" IS '审计动作：settings.save | user.disable | user.enable | user.role_change | user.quota_override_set | user.quota_override_clear | user.revoke_sessions。';
COMMENT ON COLUMN "admin_audit_logs"."target_type" IS '操作对象类型：settings 或 user。';
COMMENT ON COLUMN "admin_audit_logs"."target_id" IS '操作对象标识：system_settings（全局设置）或用户 id 字符串。';
COMMENT ON COLUMN "admin_audit_logs"."before" IS '操作前脱敏快照（JSON）；无前置状态时为 NULL。';
COMMENT ON COLUMN "admin_audit_logs"."after" IS '操作后脱敏快照（JSON）；无后置状态时为 NULL。';
COMMENT ON COLUMN "admin_audit_logs"."ip" IS '请求来源 IP（可空）。';
COMMENT ON COLUMN "admin_audit_logs"."created_at" IS '操作发生时间。';

