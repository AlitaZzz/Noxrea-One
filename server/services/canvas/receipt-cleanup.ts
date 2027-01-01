/**
 * 画布 operations 幂等回执周期清理（specs/canvas/canvas-save-operations-sync.md 规则 5.5）。
 *
 * 按创建时间分批删除超过 7 天的回执（`CANVAS_MUTATION_RECEIPT_TTL_MS`）；
 * 只清理回执表，不触碰画布内容与其他数据。
 */
import { CANVAS_MUTATION_RECEIPT_TTL_MS } from "@leosa/shared/canvas-document-ops";
import { prisma } from "@server/core/database/client";
import { logEvent } from "@server/core/logger/utils";

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 1000;

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

/** 删除创建时间早于 `now - TTL` 的回执；返回删除行数（可注入 now 供测试）。 */
export async function cleanupCanvasMutationReceipts(now = Date.now()): Promise<number> {
  const cutoff = new Date(now - CANVAS_MUTATION_RECEIPT_TTL_MS);
  let deleted = 0;
  for (;;) {
    const batch = await prisma.canvasMutationReceipt.findMany({
      where: { createdAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { createdAt: "asc" },
      take: CLEANUP_BATCH_SIZE,
    });
    if (batch.length === 0) break;
    const result = await prisma.canvasMutationReceipt.deleteMany({
      where: { id: { in: batch.map((row) => row.id) } },
    });
    deleted += result.count;
    if (batch.length < CLEANUP_BATCH_SIZE) break;
  }
  return deleted;
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const deleted = await cleanupCanvasMutationReceipts();
    if (deleted > 0) {
      logEvent("canvas", { stage: "mutation_receipts_cleaned", deleted });
    }
  } catch (error) {
    logEvent("canvas", {
      level: "warn",
      stage: "mutation_receipts_cleanup_failed",
      err: error instanceof Error ? error.message : String(error),
    });
  } finally {
    running = false;
  }
}

/** 启动回执清理循环（幂等）：每小时一次，失败只告警，进程退出由 unref 释放定时器。 */
export function startCanvasMutationReceiptCleanup(): void {
  if (timer) return;
  timer = setInterval(() => void tick(), CLEANUP_INTERVAL_MS);
  timer.unref?.();
  logEvent("canvas", { stage: "mutation_receipts_cleanup_scheduled", intervalMs: CLEANUP_INTERVAL_MS });
}
