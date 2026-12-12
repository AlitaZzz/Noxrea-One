-- CreateTable
CREATE TABLE "media_profiles" (
    "id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "params" TEXT NOT NULL,
    "runtime" TEXT NOT NULL,
    "note" TEXT,
    "created_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_profiles_pkey" PRIMARY KEY ("id","revision")
);

-- CreateTable
CREATE TABLE "media_renditions" (
    "id" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "source_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "profile_id" TEXT NOT NULL,
    "profile_revision" INTEGER NOT NULL,
    "renderer_version" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "bundle_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "storage_key" TEXT,
    "metadata" TEXT,
    "error_code" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "not_before" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "heartbeat_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "last_accessed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_renditions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_renditions_storage_key_key" ON "media_renditions"("storage_key");

-- CreateIndex
CREATE INDEX "media_renditions_status_not_before_idx" ON "media_renditions"("status", "not_before");

-- CreateIndex
CREATE INDEX "media_renditions_user_id_status_idx" ON "media_renditions"("user_id", "status");

-- CreateIndex
CREATE INDEX "media_renditions_bundle_id_idx" ON "media_renditions"("bundle_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_renditions_source_key_kind_digest_key" ON "media_renditions"("source_key", "kind", "digest");

-- AddForeignKey
ALTER TABLE "media_renditions" ADD CONSTRAINT "media_renditions_profile_id_profile_revision_fkey" FOREIGN KEY ("profile_id", "profile_revision") REFERENCES "media_profiles"("id", "revision") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 表与列注释：表结构是媒体代理 / 雪碧图产物的权威真相，注释随迁移进入所有环境。
COMMENT ON TABLE "media_profiles" IS '媒体渲染配方（版本化）。每行是一次不可变修订；同一 id 下 revision 最大的行为活跃修订，不设 active 布尔列。params 是影响输出的参数（参与 digest），runtime 是超时等执行限制（不参与 digest）。由系统播种或管理端新增修订，禁止就地修改历史行。';
COMMENT ON COLUMN "media_profiles"."id" IS '配方稳定标识，格式 <kind>.<name>，如 proxy.scrub、sprite.storyboard；复合主键之一，废弃后不得复用。';
COMMENT ON COLUMN "media_profiles"."revision" IS '同一 id 下从 1 开始单调递增的修订号；复合主键之一；活跃修订 = max(revision)；行不可变。';
COMMENT ON COLUMN "media_profiles"."kind" IS '产物种类：proxy（拖动代理视频）或 sprite（时间线雪碧图）；同一 id 的所有修订必须同 kind。';
COMMENT ON COLUMN "media_profiles"."params" IS '影响输出的参数 JSON 文本（参与 digest），按 kind 的 zod schema 校验；不得含凭据、URL 或用户数据。';
COMMENT ON COLUMN "media_profiles"."runtime" IS '运行参数 JSON 文本（如 timeoutSeconds），不参与 digest；按 kind 的 zod schema 校验。';
COMMENT ON COLUMN "media_profiles"."note" IS '人类可读的修订说明（播种或管理端备注）；不参与 digest。';
COMMENT ON COLUMN "media_profiles"."created_by" IS '发起修订的管理员 userId；NULL 表示系统播种。';
COMMENT ON COLUMN "media_profiles"."created_at" IS '修订创建时间。';

COMMENT ON TABLE "media_renditions" IS '媒体渲染产物登记与工作项状态。一行一件产物，是「是否已生成、对象键、输出几何、失败原因」的唯一真相；BullMQ 只派发任务，不承担状态。状态机为 pending → running → ready/failed，可重试失败回退 pending；代理与雪碧图同源快照共享 bundle_id。';
COMMENT ON COLUMN "media_renditions"."id" IS '行 id（cuid）；日志与任务载荷使用；跨重试稳定。';
COMMENT ON COLUMN "media_renditions"."user_id" IS '源对象归属用户；创建时由源键解析，必须等于源键首段，用于租约与权限过滤。';
COMMENT ON COLUMN "media_renditions"."source_key" IS '源内容对象存储键（内容寻址）；不接受 URL、staging 或派生键；源对象删除时由编排服务同步删除本行与产物对象。';
COMMENT ON COLUMN "media_renditions"."kind" IS '产物种类：proxy（代理视频）或 sprite（雪碧图）；与 source_key、digest 共同唯一。';
COMMENT ON COLUMN "media_renditions"."profile_id" IS '创建时采用的配方 id；与 profile_revision 组成外键，指向不可变的配方修订。';
COMMENT ON COLUMN "media_renditions"."profile_revision" IS '创建时采用的配方修订号；外键指向 media_profiles(id, revision)。';
COMMENT ON COLUMN "media_renditions"."renderer_version" IS '创建时采用的渲染器代码版本；参与 digest；worker 执行前与当前代码常量比对，不一致则失败为 renderer_changed。';
COMMENT ON COLUMN "media_renditions"."digest" IS '创建时的配方摘要（含 renderer_version；雪碧图摘要包含代理摘要）；与 source_key、kind 共同唯一；不是对象键，对象键由 digest 前 16 位构造。';
COMMENT ON COLUMN "media_renditions"."bundle_id" IS 'Bundle 标识：同一次代理 + 雪碧图快照的两行共享；等于媒体队列 jobId，供 worker 与清扫器按 bundle 成对装载。';
COMMENT ON COLUMN "media_renditions"."status" IS '状态：pending（待生成）/ running（生成中）/ ready（产物可用）/ failed（终态失败）；不设取消态，删除即移除行。';
COMMENT ON COLUMN "media_renditions"."storage_key" IS '产物对象键；进入 running 前先写入意图；ready 时对象须经 stat 复核存在；唯一索引允许多个 NULL。';
COMMENT ON COLUMN "media_renditions"."metadata" IS '产物元数据 JSON 文本；ready 时必填。代理含 width/height/fps/duration/size；雪碧图含 count/cell_width/duration/fps/truncated/declared_duration/size。';
COMMENT ON COLUMN "media_renditions"."error_code" IS '最近一次失败错误码（video_previews.*）；failed 时必填；pending 可保留上次可重试失败的码。';
COMMENT ON COLUMN "media_renditions"."attempts" IS '已开始的渲染次数；进入 running 时 +1；不因手动重试清零，保留审计并限制自动重试上限。';
COMMENT ON COLUMN "media_renditions"."not_before" IS '下一次允许尝试的时间；自动退避与手动重试使用；pending 且已到期才允许入队。';
COMMENT ON COLUMN "media_renditions"."started_at" IS '最近一次开始渲染的时间；不随心跳更新。';
COMMENT ON COLUMN "media_renditions"."heartbeat_at" IS 'worker 最近心跳；渲染期间每 30 秒更新；停滞清扫依据；非 running 时为 NULL。';
COMMENT ON COLUMN "media_renditions"."finished_at" IS '最近一次渲染尝试结束的时间（进入 ready、failed 或可重试失败回退 pending）。';
COMMENT ON COLUMN "media_renditions"."last_accessed_at" IS '最近一次被 API 返回给客户端的时间；仅作将来 LRU 参考，不参与当前删除规则。';
COMMENT ON COLUMN "media_renditions"."created_at" IS '行创建时间。';
COMMENT ON COLUMN "media_renditions"."updated_at" IS '最近状态变化时间；不用于停滞检测（以 heartbeat_at 为准）。';

