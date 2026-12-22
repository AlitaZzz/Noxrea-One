-- CreateTable
CREATE TABLE "generation_task_upstream_requests" (
    "task_id" TEXT NOT NULL,
    "attempt_index" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "body" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generation_task_upstream_requests_pkey" PRIMARY KEY ("task_id","attempt_index")
);

-- AddForeignKey
ALTER TABLE "generation_task_upstream_requests" ADD CONSTRAINT "generation_task_upstream_requests_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "generation_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

