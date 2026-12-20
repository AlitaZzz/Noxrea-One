-- CreateTable
CREATE TABLE "channels" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "api_key" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "proxy_url" TEXT NOT NULL DEFAULT '',
    "headers" TEXT NOT NULL DEFAULT '[]',
    "catalog" TEXT NOT NULL DEFAULT '[]',
    "catalog_synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_models" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "upstream_model_key" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "param_schema" TEXT NOT NULL,
    "video_modes" TEXT,
    "execution_config" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public_models" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "public_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_options" (
    "id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "tags" TEXT NOT NULL DEFAULT '[]',
    "sort_order" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "model_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "execution_routes" (
    "id" TEXT NOT NULL,
    "option_id" TEXT NOT NULL,
    "channel_model_id" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "weight" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "execution_routes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "channel_models_channel_id_upstream_model_key_key" ON "channel_models"("channel_id", "upstream_model_key");

-- CreateIndex
CREATE UNIQUE INDEX "public_models_code_key" ON "public_models"("code");

-- CreateIndex
CREATE INDEX "model_options_model_id_sort_order_id_idx" ON "model_options"("model_id", "sort_order", "id");

-- CreateIndex
CREATE INDEX "execution_routes_option_id_idx" ON "execution_routes"("option_id");

-- CreateIndex
CREATE INDEX "execution_routes_channel_model_id_idx" ON "execution_routes"("channel_model_id");

-- AddForeignKey
ALTER TABLE "channel_models" ADD CONSTRAINT "channel_models_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_options" ADD CONSTRAINT "model_options_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "public_models"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_routes" ADD CONSTRAINT "execution_routes_option_id_fkey" FOREIGN KEY ("option_id") REFERENCES "model_options"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_routes" ADD CONSTRAINT "execution_routes_channel_model_id_fkey" FOREIGN KEY ("channel_model_id") REFERENCES "channel_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 函数唯一索引：同一对外模型内前台选项名大小写不敏感唯一（应用层同事务先校验，索引兜底）
CREATE UNIQUE INDEX "model_options_model_id_lower_name_key" ON "model_options" ("model_id", lower("name"));

-- Comments
COMMENT ON TABLE "channels" IS '上游渠道（管理后台渠道与模型，specs/platform/admin-channels-models.md 规则 2）：一个上游 API 提供方及其连接配置与上游目录缓存。';
COMMENT ON COLUMN "channels"."id" IS '渠道 id（ch_ + 随机串），创建后不可变。';
COMMENT ON COLUMN "channels"."name" IS '渠道名称（不做唯一约束）。';
COMMENT ON COLUMN "channels"."base_url" IS '上游 API Base URL（http/https）。';
COMMENT ON COLUMN "channels"."api_key" IS '上游 API Key（明文列，D2）；任何接口只返回 apiKeyMask 与 hasApiKey，日志、审计、错误不出现明文。';
COMMENT ON COLUMN "channels"."enabled" IS '是否启用。';
COMMENT ON COLUMN "channels"."proxy_url" IS '出站代理 URL（仅 http/https，空串为未配置）；仅管理员可读，审计只记 proxyUrlSet。';
COMMENT ON COLUMN "channels"."headers" IS '自定义请求头 JSON（{ name, value }[]，默认 []）；仅管理员可读，审计只记请求头名称。';
COMMENT ON COLUMN "channels"."catalog" IS '上游模型目录缓存 JSON（{ key, capability }[]，默认 []，最多 2000 条）。';
COMMENT ON COLUMN "channels"."catalog_synced_at" IS '最近一次上游目录刷新成功的时间；NULL 表示从未刷新。';
COMMENT ON COLUMN "channels"."created_at" IS '创建时间。';
COMMENT ON COLUMN "channels"."updated_at" IS '最近更新时间。';

COMMENT ON TABLE "channel_models" IS '渠道模型：从渠道上游目录挑选（或手动添加）的少数模型，携带能力、协议、前台能力（paramSchema 与 videoModes）与执行配置，是执行线路绑定的唯一对象。';
COMMENT ON COLUMN "channel_models"."id" IS '渠道模型 id（cm_ + 随机串）。';
COMMENT ON COLUMN "channel_models"."channel_id" IS '所属渠道 id；渠道删除时级联删除。';
COMMENT ON COLUMN "channel_models"."upstream_model_key" IS '上游模型 ID（同渠道内唯一）。';
COMMENT ON COLUMN "channel_models"."capability" IS '能力：image | video | text。';
COMMENT ON COLUMN "channel_models"."protocol" IS '内置协议目录 id（须与能力匹配）。';
COMMENT ON COLUMN "channel_models"."enabled" IS '是否启用。';
COMMENT ON COLUMN "channel_models"."param_schema" IS '前台参数 schema JSON（{ version: 1, fields }）。';
COMMENT ON COLUMN "channel_models"."video_modes" IS '视频模式 JSON（{ supported, default, limits }）；仅 capability = video 非空。';
COMMENT ON COLUMN "channel_models"."execution_config" IS '执行配置 JSON（{ version: 1, endpoints, mappings, constants, refDelivery }）。';
COMMENT ON COLUMN "channel_models"."created_at" IS '创建时间。';
COMMENT ON COLUMN "channel_models"."updated_at" IS '最近更新时间。';

COMMENT ON TABLE "public_models" IS '对外模型：用户端一级菜单分组，只决定前台展示哪些模型与走什么线路，不自带参数 schema 或视频模式。';
COMMENT ON COLUMN "public_models"."id" IS '对外模型 id（mdl_ + 随机串）。';
COMMENT ON COLUMN "public_models"."code" IS '模型编码（小写规范化后存储，全局唯一，创建后不可变）。';
COMMENT ON COLUMN "public_models"."name" IS '显示名称。';
COMMENT ON COLUMN "public_models"."capability" IS '能力：image | video | text。';
COMMENT ON COLUMN "public_models"."enabled" IS '是否启用。';
COMMENT ON COLUMN "public_models"."sort_order" IS '排序值（新建取当前最大值 + 1）。';
COMMENT ON COLUMN "public_models"."description" IS '说明。';
COMMENT ON COLUMN "public_models"."created_at" IS '创建时间。';
COMMENT ON COLUMN "public_models"."updated_at" IS '最近更新时间。';

COMMENT ON TABLE "model_options" IS '前台选项：对外模型下的用户可见二级菜单项（名称、说明、标签、排序、启停）。';
COMMENT ON COLUMN "model_options"."id" IS '前台选项 id（opt_ + 随机串）。';
COMMENT ON COLUMN "model_options"."model_id" IS '所属对外模型 id；对外模型删除时级联删除。';
COMMENT ON COLUMN "model_options"."name" IS '选项名称（同模型内大小写不敏感唯一）。';
COMMENT ON COLUMN "model_options"."description" IS '说明。';
COMMENT ON COLUMN "model_options"."tags" IS '标签 JSON（string[]）。';
COMMENT ON COLUMN "model_options"."sort_order" IS '排序值（决定前台二级菜单顺序）。';
COMMENT ON COLUMN "model_options"."enabled" IS '是否启用。';
COMMENT ON COLUMN "model_options"."created_at" IS '创建时间。';
COMMENT ON COLUMN "model_options"."updated_at" IS '最近更新时间。';

COMMENT ON TABLE "execution_routes" IS '执行线路：前台选项绑定一个已加入且同能力的渠道模型（优先级、权重、启停），用户不可见；同一渠道模型在一个对外模型内最多一条线路。';
COMMENT ON COLUMN "execution_routes"."id" IS '执行线路 id（rt_ + 随机串）。';
COMMENT ON COLUMN "execution_routes"."option_id" IS '所属前台选项 id；选项删除时级联删除。';
COMMENT ON COLUMN "execution_routes"."channel_model_id" IS '绑定的渠道模型 id；被任一路线引用时禁止删除（ON DELETE RESTRICT）。';
COMMENT ON COLUMN "execution_routes"."priority" IS '优先级（数值越大越优先）。';
COMMENT ON COLUMN "execution_routes"."weight" IS '权重（同一优先级档内按权重占比分流）。';
COMMENT ON COLUMN "execution_routes"."enabled" IS '是否启用。';
COMMENT ON COLUMN "execution_routes"."created_at" IS '创建时间。';
COMMENT ON COLUMN "execution_routes"."updated_at" IS '最近更新时间。';
