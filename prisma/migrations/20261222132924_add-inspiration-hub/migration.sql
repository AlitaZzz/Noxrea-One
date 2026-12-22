-- CreateTable
CREATE TABLE "inspiration_sources" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "config" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "interval_minutes" INTEGER NOT NULL DEFAULT 360,
    "defaults" TEXT NOT NULL,
    "last_attempt_at" TIMESTAMP(3),
    "last_success_at" TIMESTAMP(3),
    "next_sync_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspiration_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspiration_entries" (
    "id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "original_image_url" TEXT,
    "cover_key" TEXT,
    "cover_status" TEXT NOT NULL DEFAULT 'none',
    "cover_attempts" INTEGER NOT NULL DEFAULT 0,
    "category" TEXT NOT NULL,
    "tags" TEXT NOT NULL DEFAULT '[]',
    "ratio" TEXT,
    "credit" TEXT,
    "license" TEXT,
    "source_url" TEXT,
    "published_at" TIMESTAMP(3),
    "first_seen_at" TIMESTAMP(3) NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL,
    "content_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspiration_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspiration_sync_runs" (
    "id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "created" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "absent" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspiration_sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inspiration_entries_source_id_idx" ON "inspiration_entries"("source_id");

-- CreateIndex
CREATE INDEX "inspiration_entries_category_idx" ON "inspiration_entries"("category");

-- CreateIndex
CREATE INDEX "inspiration_entries_mode_idx" ON "inspiration_entries"("mode");

-- CreateIndex
CREATE UNIQUE INDEX "inspiration_entries_source_id_external_id_key" ON "inspiration_entries"("source_id", "external_id");

-- CreateIndex
CREATE INDEX "inspiration_sync_runs_source_id_created_at_idx" ON "inspiration_sync_runs"("source_id", "created_at");

-- AddForeignKey
ALTER TABLE "inspiration_entries" ADD CONSTRAINT "inspiration_entries_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "inspiration_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspiration_sync_runs" ADD CONSTRAINT "inspiration_sync_runs_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "inspiration_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 部分唯一索引：同一来源同一时刻最多一条活跃运行（queued / running），单飞兜底
CREATE UNIQUE INDEX "inspiration_sync_runs_active_source_key" ON "inspiration_sync_runs" ("source_id") WHERE "status" IN ('queued', 'running');

-- 排序表达式索引：前台固定排序 COALESCE(published_at, first_seen_at) DESC, id DESC
CREATE INDEX "inspiration_entries_sort_idx" ON "inspiration_entries" (COALESCE("published_at", "first_seen_at") DESC, "id" DESC);

-- 调度扫描索引：到期且启用的来源
CREATE INDEX "inspiration_sources_due_idx" ON "inspiration_sources" ("next_sync_at") WHERE "enabled" = true;

-- Comments
COMMENT ON TABLE "inspiration_sources" IS '灵感订阅来源（specs/platform/inspiration-hub.md 规则 1）：抓取配置、间隔、默认值、启停、调度与最近错误摘要。';
COMMENT ON COLUMN "inspiration_sources"."id" IS '来源 id（src_ + 随机串），创建后不可变。';
COMMENT ON COLUMN "inspiration_sources"."name" IS '来源名称（1–60 字符，不要求唯一；展示时转义）。';
COMMENT ON COLUMN "inspiration_sources"."kind" IS '适配器类型：seedance_cases | json_feed | rss_atom。';
COMMENT ON COLUMN "inspiration_sources"."config" IS '抓取地址配置 JSON（casesUrl / taxonomyUrl / feedUrl）。';
COMMENT ON COLUMN "inspiration_sources"."enabled" IS '是否启用；停用立即隐藏前台条目并取消待执行调度。';
COMMENT ON COLUMN "inspiration_sources"."interval_minutes" IS '同步间隔分钟数（白名单 60 / 360 / 720 / 1440，默认 360）。';
COMMENT ON COLUMN "inspiration_sources"."defaults" IS '默认值 JSON（{ mode, category, tags, credit, license }）。';
COMMENT ON COLUMN "inspiration_sources"."last_attempt_at" IS '最近一次同步尝试时间（成功或失败）。';
COMMENT ON COLUMN "inspiration_sources"."last_success_at" IS '最近一次同步成功时间。';
COMMENT ON COLUMN "inspiration_sources"."next_sync_at" IS '下一次计划同步时间；NULL 表示不调度（停用 / 新建未启用）。';
COMMENT ON COLUMN "inspiration_sources"."last_error" IS '当前错误结构化摘要 JSON（{ code, message, at }，最多一条）；成功后清空。';
COMMENT ON COLUMN "inspiration_sources"."created_at" IS '创建时间。';
COMMENT ON COLUMN "inspiration_sources"."updated_at" IS '最近更新时间。';

COMMENT ON TABLE "inspiration_entries" IS '归一化灵感条目（specs/platform/inspiration-hub.md 规则 2 / 4）：提示词、标题、描述、分类、标签、署名、来源链接与封面状态。';
COMMENT ON COLUMN "inspiration_entries"."id" IS '条目 id（ent_ + 随机串）。';
COMMENT ON COLUMN "inspiration_entries"."source_id" IS '所属来源 id；来源删除时级联删除。';
COMMENT ON COLUMN "inspiration_entries"."external_id" IS '来源内稳定外部标识；与 source_id 联合唯一。';
COMMENT ON COLUMN "inspiration_entries"."mode" IS '内容类型：image | video | text。';
COMMENT ON COLUMN "inspiration_entries"."title" IS '清洗后的标题（≤ 200 字符）。';
COMMENT ON COLUMN "inspiration_entries"."description" IS '清洗后的描述（≤ 1000 字符）。';
COMMENT ON COLUMN "inspiration_entries"."prompt" IS '清洗后的提示词全文（≤ 20000 字符，保留换行）。';
COMMENT ON COLUMN "inspiration_entries"."original_image_url" IS '上游封面地址（仅记录与诊断，不下发前台；封面经自有存储镜像）。';
COMMENT ON COLUMN "inspiration_entries"."cover_key" IS '自有存储封面对象 key（仅 cover_status = ready 时有效），位于 inspirations/covers/{sourceId}/。';
COMMENT ON COLUMN "inspiration_entries"."cover_status" IS '封面状态：none | pending | ready | failed。';
COMMENT ON COLUMN "inspiration_entries"."cover_attempts" IS '目标封面连续失败次数；达到 3 后暂停自动重试。';
COMMENT ON COLUMN "inspiration_entries"."category" IS '分类中文标签（缺省取来源默认值，空则「未分类」）。';
COMMENT ON COLUMN "inspiration_entries"."tags" IS '标签 JSON（string[]，去重且 ≤ 6 项）。';
COMMENT ON COLUMN "inspiration_entries"."ratio" IS '由提示词或元数据推断的宽高比（仅展示，可为 NULL）。';
COMMENT ON COLUMN "inspiration_entries"."credit" IS '署名（缺省取来源默认值，可为 NULL）。';
COMMENT ON COLUMN "inspiration_entries"."license" IS '许可说明（缺省取来源默认值，可为 NULL）。';
COMMENT ON COLUMN "inspiration_entries"."source_url" IS '原帖链接（仅 http / https，无效为 NULL）。';
COMMENT ON COLUMN "inspiration_entries"."published_at" IS '上游发布时间（ISO 8601 解析成功时写入，可为 NULL）。';
COMMENT ON COLUMN "inspiration_entries"."first_seen_at" IS '首次收录时间。';
COMMENT ON COLUMN "inspiration_entries"."last_seen_at" IS '最近一次在上游出现的时间。';
COMMENT ON COLUMN "inspiration_entries"."content_hash" IS '规范化 title + prompt + originalImageUrl 的 SHA-256 前 16 位，仅用于判断内容变化。';
COMMENT ON COLUMN "inspiration_entries"."created_at" IS '创建时间。';
COMMENT ON COLUMN "inspiration_entries"."updated_at" IS '最近更新时间。';

COMMENT ON TABLE "inspiration_sync_runs" IS '灵感来源同步运行记录（specs/platform/inspiration-hub.md 规则 3）：触发方式、状态、计数、耗时与脱敏错误摘要。';
COMMENT ON COLUMN "inspiration_sync_runs"."id" IS '运行 id（run_ + 随机串）。';
COMMENT ON COLUMN "inspiration_sync_runs"."source_id" IS '所属来源 id；来源删除时级联删除。';
COMMENT ON COLUMN "inspiration_sync_runs"."trigger" IS '触发方式：schedule | manual | create。';
COMMENT ON COLUMN "inspiration_sync_runs"."status" IS '状态：queued | running | success | failed | skipped。';
COMMENT ON COLUMN "inspiration_sync_runs"."started_at" IS '开始执行时间（CAS queued→running 时写入）。';
COMMENT ON COLUMN "inspiration_sync_runs"."finished_at" IS '结束时间。';
COMMENT ON COLUMN "inspiration_sync_runs"."duration_ms" IS '执行耗时（毫秒）。';
COMMENT ON COLUMN "inspiration_sync_runs"."created" IS '本次新建条目数。';
COMMENT ON COLUMN "inspiration_sync_runs"."updated" IS '本次内容变化更新条目数。';
COMMENT ON COLUMN "inspiration_sync_runs"."skipped" IS '本次跳过条数（缺字段、重复、超限截断等）。';
COMMENT ON COLUMN "inspiration_sync_runs"."absent" IS '本次上游未出现的既有条目数（保留展示）。';
COMMENT ON COLUMN "inspiration_sync_runs"."error_code" IS '失败或跳过的结构化错误码（脱敏）。';
COMMENT ON COLUMN "inspiration_sync_runs"."error_message" IS '失败或跳过的脱敏错误摘要。';
COMMENT ON COLUMN "inspiration_sync_runs"."created_at" IS '创建时间。';
