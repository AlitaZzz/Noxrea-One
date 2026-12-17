-- DropIndex
DROP INDEX "generation_tasks_status_idx";

-- CreateIndex
CREATE INDEX "generation_tasks_status_created_at_idx" ON "generation_tasks"("status", "created_at");

