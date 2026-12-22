-- AlterTable
ALTER TABLE "generation_tasks" ADD COLUMN     "execution_snapshot" TEXT,
ADD COLUMN     "option_id" TEXT;

COMMENT ON COLUMN "generation_tasks"."option_id" IS '对外模型选项 id；NULL 表示旧格式任务（admin-channels-models 规则 14/18），平台运行时不支持。';
COMMENT ON COLUMN "generation_tasks"."execution_snapshot" IS '平台执行快照 JSON 文本：线路/渠道连接/协议/executionConfig/尝试记录；仅服务端执行使用，不对外返回。';
