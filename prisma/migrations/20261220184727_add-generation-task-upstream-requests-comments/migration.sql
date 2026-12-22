COMMENT ON TABLE "generation_task_upstream_requests" IS '生成任务上游请求记录：每次通过提交闸门的提交尝试一行，保存脱敏后的实际提交端点与请求体；仅管理员只读诊断使用（specs/platform/admin-task-upstream-request.md）。';
COMMENT ON COLUMN "generation_task_upstream_requests"."task_id" IS '所属生成任务 id；任务删除时级联删除。';
COMMENT ON COLUMN "generation_task_upstream_requests"."attempt_index" IS '本次提交尝试的执行快照序号（从 0 起）；与 task_id 组成复合主键。';
COMMENT ON COLUMN "generation_task_upstream_requests"."method" IS '实际提交使用的 HTTP 方法（当前恒为 POST）。';
COMMENT ON COLUMN "generation_task_upstream_requests"."url" IS '经脱敏后的实际请求端点 URL。';
COMMENT ON COLUMN "generation_task_upstream_requests"."body" IS '经脱敏与截断后的实际请求体 JSON（结构化 JSONB）。';
COMMENT ON COLUMN "generation_task_upstream_requests"."created_at" IS '记录入库时间。';
