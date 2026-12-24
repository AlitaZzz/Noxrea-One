-- 用户主键 UUIDv7 化（specs/platform/user-id-uuidv7.md）
--
-- 目标：users.id 及全部用户引用列由自增 Int / Int 外键换为原生 uuid；
-- 既有用户行生成 UUIDv7 并保持全部外键/索引/唯一约束语义。
--
-- 已有用户数据时会把旧 int → 新 uuid 映射保留在 "_user_id_uuidv7_map" 中，
-- 供一次性存量迁移工具（S3 对象搬迁与 JSON/媒体 key 引用改写）读取；
-- 空库（新环境 / 测试库）不保留该表。迁移工具完成后删除映射表。

CREATE FUNCTION "_uuidv7_migration"() RETURNS uuid AS $$
DECLARE
  ts_hex text;
  rnd text;
  variant_nibble text;
BEGIN
  ts_hex := lpad(to_hex(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint), 12, '0');
  rnd := replace(gen_random_uuid()::text, '-', '');
  variant_nibble := substr('89ab', floor(random() * 4)::int + 1, 1);
  RETURN (
    substr(ts_hex, 1, 8) || '-' || substr(ts_hex, 9, 4) || '-' ||
    '7' || substr(rnd, 1, 3) || '-' ||
    variant_nibble || substr(rnd, 4, 3) || '-' ||
    substr(rnd, 7, 12)
  )::uuid;
END;
$$ LANGUAGE plpgsql VOLATILE;

CREATE TABLE "_user_id_uuidv7_map" (
    "old_id" INTEGER NOT NULL,
    "new_id" UUID NOT NULL,
    CONSTRAINT "_user_id_uuidv7_map_pkey" PRIMARY KEY ("old_id"),
    CONSTRAINT "_user_id_uuidv7_map_new_id_key" UNIQUE ("new_id")
);

INSERT INTO "_user_id_uuidv7_map" ("old_id", "new_id")
SELECT "id", "_uuidv7_migration"() FROM "users";

-- 孤儿校验：无外键表的 user_id / 审计操作者 / 配方创建者必须都能映射到现有用户，
-- 否则整条迁移中止并回滚（不静默丢行或置空）。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "file_objects" t LEFT JOIN "_user_id_uuidv7_map" m ON m.old_id = t.user_id WHERE m.new_id IS NULL) THEN
    RAISE EXCEPTION 'user_id_uuidv7 migration: file_objects contains user_id without matching users row';
  END IF;
  IF EXISTS (SELECT 1 FROM "file_refs" t LEFT JOIN "_user_id_uuidv7_map" m ON m.old_id = t.user_id WHERE m.new_id IS NULL) THEN
    RAISE EXCEPTION 'user_id_uuidv7 migration: file_refs contains user_id without matching users row';
  END IF;
  IF EXISTS (SELECT 1 FROM "media_renditions" t LEFT JOIN "_user_id_uuidv7_map" m ON m.old_id = t.user_id WHERE m.new_id IS NULL) THEN
    RAISE EXCEPTION 'user_id_uuidv7 migration: media_renditions contains user_id without matching users row';
  END IF;
  IF EXISTS (SELECT 1 FROM "admin_audit_logs" t LEFT JOIN "_user_id_uuidv7_map" m ON m.old_id = t.operator_id WHERE m.new_id IS NULL) THEN
    RAISE EXCEPTION 'user_id_uuidv7 migration: admin_audit_logs contains operator_id without matching users row';
  END IF;
  IF EXISTS (SELECT 1 FROM "media_profiles" t LEFT JOIN "_user_id_uuidv7_map" m ON m.old_id = t.created_by WHERE t.created_by IS NOT NULL AND m.new_id IS NULL) THEN
    RAISE EXCEPTION 'user_id_uuidv7 migration: media_profiles contains created_by without matching users row';
  END IF;
END $$;

-- DropForeignKey（用户列类型切换前先解除依赖）
ALTER TABLE "agent_sessions" DROP CONSTRAINT "agent_sessions_user_id_fkey";
ALTER TABLE "asset_folders" DROP CONSTRAINT "asset_folders_user_id_fkey";
ALTER TABLE "asset_items" DROP CONSTRAINT "asset_items_user_id_fkey";
ALTER TABLE "canvas_projects" DROP CONSTRAINT "canvas_projects_user_id_fkey";
ALTER TABLE "generation_tasks" DROP CONSTRAINT "generation_tasks_user_id_fkey";
ALTER TABLE "model_providers" DROP CONSTRAINT "model_providers_user_id_fkey";

-- users 主键
ALTER TABLE "users" ADD COLUMN "id_new" UUID;
UPDATE "users" t SET "id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."id";
ALTER TABLE "users" DROP CONSTRAINT "users_pkey";
ALTER TABLE "users" DROP COLUMN "id";
ALTER TABLE "users" RENAME COLUMN "id_new" TO "id";
ALTER TABLE "users" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "users" ADD CONSTRAINT "users_pkey" PRIMARY KEY ("id");

-- admin_audit_logs
ALTER TABLE "admin_audit_logs" ADD COLUMN "operator_id_new" UUID;
UPDATE "admin_audit_logs" t SET "operator_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."operator_id";
ALTER TABLE "admin_audit_logs" DROP COLUMN "operator_id";
ALTER TABLE "admin_audit_logs" RENAME COLUMN "operator_id_new" TO "operator_id";
ALTER TABLE "admin_audit_logs" ALTER COLUMN "operator_id" SET NOT NULL;
UPDATE "admin_audit_logs" t SET "target_id" = m."new_id"::text FROM "_user_id_uuidv7_map" m
 WHERE t."target_type" = 'user' AND t."target_id" = m."old_id"::text;

-- media_profiles
ALTER TABLE "media_profiles" ADD COLUMN "created_by_new" UUID;
UPDATE "media_profiles" t SET "created_by_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."created_by";
ALTER TABLE "media_profiles" DROP COLUMN "created_by";
ALTER TABLE "media_profiles" RENAME COLUMN "created_by_new" TO "created_by";

-- agent_sessions
ALTER TABLE "agent_sessions" ADD COLUMN "user_id_new" UUID;
UPDATE "agent_sessions" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "agent_sessions" DROP COLUMN "user_id";
ALTER TABLE "agent_sessions" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "agent_sessions" ALTER COLUMN "user_id" SET NOT NULL;

-- asset_folders
ALTER TABLE "asset_folders" ADD COLUMN "user_id_new" UUID;
UPDATE "asset_folders" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "asset_folders" DROP COLUMN "user_id";
ALTER TABLE "asset_folders" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "asset_folders" ALTER COLUMN "user_id" SET NOT NULL;

-- asset_items
ALTER TABLE "asset_items" ADD COLUMN "user_id_new" UUID;
UPDATE "asset_items" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "asset_items" DROP COLUMN "user_id";
ALTER TABLE "asset_items" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "asset_items" ALTER COLUMN "user_id" SET NOT NULL;

-- canvas_projects
ALTER TABLE "canvas_projects" ADD COLUMN "user_id_new" UUID;
UPDATE "canvas_projects" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "canvas_projects" DROP COLUMN "user_id";
ALTER TABLE "canvas_projects" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "canvas_projects" ALTER COLUMN "user_id" SET NOT NULL;

-- file_objects（复合主键 user_id + hash）
ALTER TABLE "file_objects" ADD COLUMN "user_id_new" UUID;
UPDATE "file_objects" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "file_objects" DROP CONSTRAINT "file_objects_pkey";
ALTER TABLE "file_objects" DROP COLUMN "user_id";
ALTER TABLE "file_objects" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "file_objects" ALTER COLUMN "user_id" SET NOT NULL;
ALTER TABLE "file_objects" ADD CONSTRAINT "file_objects_pkey" PRIMARY KEY ("user_id", "hash");

-- file_refs
ALTER TABLE "file_refs" ADD COLUMN "user_id_new" UUID;
UPDATE "file_refs" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "file_refs" DROP COLUMN "user_id";
ALTER TABLE "file_refs" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "file_refs" ALTER COLUMN "user_id" SET NOT NULL;
UPDATE "file_refs" t SET "source_id" = m."new_id"::text FROM "_user_id_uuidv7_map" m
 WHERE t."source_type" = 'avatar' AND t."source_id" = m."old_id"::text;

-- generation_tasks
ALTER TABLE "generation_tasks" ADD COLUMN "user_id_new" UUID;
UPDATE "generation_tasks" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "generation_tasks" DROP COLUMN "user_id";
ALTER TABLE "generation_tasks" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "generation_tasks" ALTER COLUMN "user_id" SET NOT NULL;

-- media_renditions
ALTER TABLE "media_renditions" ADD COLUMN "user_id_new" UUID;
UPDATE "media_renditions" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "media_renditions" DROP COLUMN "user_id";
ALTER TABLE "media_renditions" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "media_renditions" ALTER COLUMN "user_id" SET NOT NULL;

-- model_providers
ALTER TABLE "model_providers" ADD COLUMN "user_id_new" UUID;
UPDATE "model_providers" t SET "user_id_new" = m."new_id" FROM "_user_id_uuidv7_map" m WHERE m."old_id" = t."user_id";
ALTER TABLE "model_providers" DROP COLUMN "user_id";
ALTER TABLE "model_providers" RENAME COLUMN "user_id_new" TO "user_id";
ALTER TABLE "model_providers" ALTER COLUMN "user_id" SET NOT NULL;

-- CreateIndex
CREATE INDEX "agent_sessions_user_id_project_id_idx" ON "agent_sessions"("user_id", "project_id");
CREATE INDEX "asset_folders_user_id_scope_parent_id_idx" ON "asset_folders"("user_id", "scope", "parent_id");
CREATE INDEX "asset_folders_user_id_scope_kind_idx" ON "asset_folders"("user_id", "scope", "kind");
CREATE INDEX "asset_items_user_id_scope_folder_id_created_at_idx" ON "asset_items"("user_id", "scope", "folder_id", "created_at");
CREATE UNIQUE INDEX "asset_items_user_id_scope_file_key_key" ON "asset_items"("user_id", "scope", "file_key");
CREATE INDEX "canvas_projects_user_id_idx" ON "canvas_projects"("user_id");
CREATE INDEX "file_refs_user_id_hash_idx" ON "file_refs"("user_id", "hash");
CREATE INDEX "file_refs_user_id_source_type_source_id_idx" ON "file_refs"("user_id", "source_type", "source_id");
CREATE INDEX "generation_tasks_user_id_created_at_idx" ON "generation_tasks"("user_id", "created_at");
CREATE INDEX "media_renditions_user_id_status_idx" ON "media_renditions"("user_id", "status");
CREATE INDEX "model_providers_user_id_idx" ON "model_providers"("user_id");

-- AddForeignKey
ALTER TABLE "generation_tasks" ADD CONSTRAINT "generation_tasks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "canvas_projects" ADD CONSTRAINT "canvas_projects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "model_providers" ADD CONSTRAINT "model_providers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "asset_folders" ADD CONSTRAINT "asset_folders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "asset_items" ADD CONSTRAINT "asset_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_sessions" ADD CONSTRAINT "agent_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP FUNCTION "_uuidv7_migration"();

-- 空库（新环境 / 测试库）不保留映射表；已有用户数据时保留，供一次性存量迁移工具读取并在完成后删除。
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "_user_id_uuidv7_map") THEN
    DROP TABLE "_user_id_uuidv7_map";
  END IF;
END $$;

-- 手写部分唯一索引不在 Prisma schema 中，列重建后必须显式恢复。
CREATE UNIQUE INDEX "asset_folders_uncategorized_key" ON "asset_folders"("user_id", "scope") WHERE kind = 'uncategorized';

-- 列被重建后恢复 COMMENT（与基线迁移一致；users.id 注释随 UUID 主键更新）。
COMMENT ON COLUMN "users"."id" IS '用户主键（UUIDv7）。';
COMMENT ON COLUMN "media_renditions"."user_id" IS '源对象归属用户；创建时由源键解析，必须等于源键首段，用于租约与权限过滤。';
COMMENT ON COLUMN "media_profiles"."created_by" IS '最近一次修改的管理员 userId；NULL 表示系统播种。';
COMMENT ON COLUMN "generation_tasks"."user_id" IS '发起任务的用户，外键 users.id。';
COMMENT ON COLUMN "canvas_projects"."user_id" IS '归属用户，外键 users.id。';
COMMENT ON COLUMN "model_providers"."user_id" IS '渠道归属用户，外键 users.id；删除用户时级联删除。';
COMMENT ON COLUMN "asset_folders"."user_id" IS '文件夹归属用户，外键 users.id；删除用户时级联删除。';
COMMENT ON COLUMN "asset_items"."user_id" IS '条目归属用户，外键 users.id；删除用户时级联删除。';
COMMENT ON COLUMN "file_objects"."user_id" IS '对象归属用户；与 hash 组成复合主键。';
COMMENT ON COLUMN "file_refs"."user_id" IS '引用归属用户。';
COMMENT ON COLUMN "agent_sessions"."user_id" IS '会话归属用户，外键 users.id；删除用户时级联删除。';
COMMENT ON COLUMN "admin_audit_logs"."operator_id" IS '执行操作的管理员用户 id。';
