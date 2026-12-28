-- CreateTable
CREATE TABLE "canvas_mutation_receipts" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "mutation_id" TEXT NOT NULL,
    "payload_digest" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "canvas_mutation_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "canvas_mutation_receipts_project_id_mutation_id_key" ON "canvas_mutation_receipts"("project_id", "mutation_id");

-- CreateIndex
CREATE INDEX "canvas_mutation_receipts_created_at_idx" ON "canvas_mutation_receipts"("created_at");

-- AddForeignKey
ALTER TABLE "canvas_mutation_receipts" ADD CONSTRAINT "canvas_mutation_receipts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "canvas_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMENT ON TABLE "canvas_mutation_receipts" IS '画布保存 operations 幂等回执：同一 mutationId 重放返回首次结果（specs/canvas/canvas-save-operations-sync.md 规则 5）；不保存画布正文与 operations 正文。';
COMMENT ON COLUMN "canvas_mutation_receipts"."id" IS '14 字符时间有序短 ID，应用层生成。';
COMMENT ON COLUMN "canvas_mutation_receipts"."project_id" IS '所属画布项目 id；项目删除时级联删除。';
COMMENT ON COLUMN "canvas_mutation_receipts"."mutation_id" IS '客户端生成的请求幂等身份；与 project_id 组成唯一索引。';
COMMENT ON COLUMN "canvas_mutation_receipts"."payload_digest" IS '请求 { baseRevision, operations } 规范化 JSON 的 SHA-256；同 mutationId 不同摘要返回 canvas.mutation_id_reused。';
COMMENT ON COLUMN "canvas_mutation_receipts"."revision" IS '首次提交成功后的项目 revision；重放时原样返回。';
COMMENT ON COLUMN "canvas_mutation_receipts"."created_at" IS '回执创建时间；超过 7 天由周期任务清理。';
