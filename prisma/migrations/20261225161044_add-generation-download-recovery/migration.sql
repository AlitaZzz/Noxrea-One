-- AlterTable
ALTER TABLE "generation_tasks" ADD COLUMN     "download_retry_pending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "upstream_result_urls" TEXT;

-- CreateTable
CREATE TABLE "generation_task_upstream_responses" (
    "task_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "attempt_index" INTEGER NOT NULL,
    "status_code" INTEGER NOT NULL,
    "body" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generation_task_upstream_responses_pkey" PRIMARY KEY ("task_id","kind","attempt_index")
);

-- AddForeignKey
ALTER TABLE "generation_task_upstream_responses" ADD CONSTRAINT "generation_task_upstream_responses_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "generation_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMENT ON COLUMN "generation_tasks"."upstream_result_urls" IS '上游返回的结果下载链接 JSON 字符串数组（仅 http(s) URL，原样保留签名参数）；仅管理员任务详情可见，用于展示下载与下载重试。';
COMMENT ON COLUMN "generation_tasks"."download_retry_pending" IS '重试下载标记：true 表示任务处于仅下载重试路径，worker 用 upstream_result_urls 重新下载、不轮询上游；终态写入清零。';

COMMENT ON TABLE "generation_task_upstream_responses" IS '生成任务上游响应记录：提交返回与最终轮询返回的脱敏截断 JSON；仅管理员只读诊断使用（specs/platform/generation-download-recovery.md）。';
COMMENT ON COLUMN "generation_task_upstream_responses"."task_id" IS '所属生成任务 id；任务删除时级联删除。';
COMMENT ON COLUMN "generation_task_upstream_responses"."kind" IS '响应类别：submit = 提交任务返回；poll = 最终轮询返回（completed / failed）。';
COMMENT ON COLUMN "generation_task_upstream_responses"."attempt_index" IS '对应执行快照的尝试序号（从 0 起）；与 task_id、kind 组成复合主键。';
COMMENT ON COLUMN "generation_task_upstream_responses"."status_code" IS '上游返回的 HTTP 状态码。';
COMMENT ON COLUMN "generation_task_upstream_responses"."body" IS '经脱敏与截断后的上游响应 JSON（非 JSON 正文为 { "raw": "..." }；结果下载链接原样保留）。';
COMMENT ON COLUMN "generation_task_upstream_responses"."created_at" IS '记录入库时间。';

