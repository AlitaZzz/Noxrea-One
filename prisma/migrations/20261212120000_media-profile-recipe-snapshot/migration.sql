-- 配方模型从「不可变修订」改为「单行可更新 + 产物配方快照」：
-- 1) 为既有 rendition 行回填创建时的 params / runtime 快照；
-- 2) 删除到 media_profiles 的外键与 profile_revision；
-- 3) media_profiles 每个 id 只保留 revision 最大的一行，重建为 id 单主键；
-- 4) 同步更新表与列注释（specs/media/media-rendition-pipeline.md 1.2 / 1.3）。

-- 1. 先以可空列加入快照字段，按既有 (profile_id, profile_revision) 回填
ALTER TABLE "media_renditions" ADD COLUMN "recipe_params" TEXT;
ALTER TABLE "media_renditions" ADD COLUMN "recipe_runtime" TEXT;

UPDATE "media_renditions" AS r
SET "recipe_params" = p."params",
    "recipe_runtime" = p."runtime"
FROM "media_profiles" AS p
WHERE p."id" = r."profile_id"
  AND p."revision" = r."profile_revision";

-- 外键保证每行都能匹配；匹配不到时中止迁移，避免以空快照进入新模型
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "media_renditions"
    WHERE "recipe_params" IS NULL OR "recipe_runtime" IS NULL
  ) THEN
    RAISE EXCEPTION 'media_renditions rows have no matching media_profiles revision';
  END IF;
END $$;

ALTER TABLE "media_renditions" ALTER COLUMN "recipe_params" SET NOT NULL;
ALTER TABLE "media_renditions" ALTER COLUMN "recipe_runtime" SET NOT NULL;

-- 2. 快照已独立于配方行：拆除外键与 revision 列
ALTER TABLE "media_renditions" DROP CONSTRAINT "media_renditions_profile_id_profile_revision_fkey";
ALTER TABLE "media_renditions" DROP COLUMN "profile_revision";

-- 3. 每个 id 只保留当前（最大 revision）一行，再重建 id 单主键
DELETE FROM "media_profiles" AS older
USING "media_profiles" AS newer
WHERE older."id" = newer."id"
  AND older."revision" < newer."revision";

ALTER TABLE "media_profiles" DROP CONSTRAINT "media_profiles_pkey";
ALTER TABLE "media_profiles" DROP COLUMN "revision";
ALTER TABLE "media_profiles" ADD CONSTRAINT "media_profiles_pkey" PRIMARY KEY ("id");

ALTER TABLE "media_profiles" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- 4. 表与列注释：与单行配方 + 产物快照模型一致
COMMENT ON TABLE "media_profiles" IS '媒体渲染配方（每个 id 单行）。配方是当前配置：修改直接 UPDATE 本行，不保留历史修订。params 是影响输出的参数（参与 digest），runtime 是超时等执行限制（不参与 digest）。产物历史语义由 media_renditions 的 recipe_params / recipe_runtime 快照与 digest 保证。';
COMMENT ON COLUMN "media_profiles"."id" IS '配方稳定标识，格式 <kind>.<name>，如 proxy.scrub、sprite.storyboard；主键，废弃后不得复用。';
COMMENT ON COLUMN "media_profiles"."kind" IS '产物种类：proxy（拖动代理视频）或 sprite（时间线雪碧图）；同一 id 始终为同一 kind。';
COMMENT ON COLUMN "media_profiles"."params" IS '影响输出的参数 JSON 文本（参与 digest），按 kind 的 zod schema 校验；不得含凭据、URL 或用户数据；修改直接 UPDATE，后续请求按新摘要创建产物。';
COMMENT ON COLUMN "media_profiles"."runtime" IS '运行参数 JSON 文本（如 timeoutSeconds），不参与 digest；按 kind 的 zod schema 校验。';
COMMENT ON COLUMN "media_profiles"."note" IS '当前配方的说明（播种或管理端备注）；不参与 digest。';
COMMENT ON COLUMN "media_profiles"."created_by" IS '最近一次修改的管理员 userId；NULL 表示系统播种。';
COMMENT ON COLUMN "media_profiles"."created_at" IS '行创建时间。';
COMMENT ON COLUMN "media_profiles"."updated_at" IS '最近一次修改时间；UPDATE 时自动更新。';

COMMENT ON TABLE "media_renditions" IS '媒体渲染产物登记与工作项状态。一行一件产物，是「是否已生成、对象键、输出几何、失败原因」的唯一真相；BullMQ 只派发任务，不承担状态。状态机为 pending → running → ready/failed，可重试失败回退 pending；代理与雪碧图同源快照共享 bundle_id。创建时把配方 params / runtime 写入行内快照，配方后续更新不影响在途行与既有 digest。';
COMMENT ON COLUMN "media_renditions"."profile_id" IS '创建时采用的配方 id；仅记录来源，不建外键；行的历史语义由 recipe_params / recipe_runtime 快照与 digest 保证。';
COMMENT ON COLUMN "media_renditions"."recipe_params" IS '创建时 media_profiles.params 的规范化 JSON 快照；worker 按此渲染；摘要按同一份参数计算。';
COMMENT ON COLUMN "media_renditions"."recipe_runtime" IS '创建时 media_profiles.runtime 的规范化 JSON 快照（超时等执行限制）；不参与摘要。';
