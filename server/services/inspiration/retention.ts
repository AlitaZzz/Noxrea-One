/**
 * 同步运行记录保留（specs/platform/inspiration-hub.md 规则 3）：
 * 每来源保留最近 50 条或 30 天（先到为准），来源同步结束后与周期任务清理超限记录。
 */
import { prisma } from "@server/core/database/client";

import {
  INSPIRATION_RUN_RETENTION_COUNT,
  INSPIRATION_RUN_RETENTION_MS,
} from "./constants";

export async function pruneInspirationRuns(
  now: Date = new Date(),
  sourceId?: string,
): Promise<number> {
  const cutoff = new Date(now.getTime() - INSPIRATION_RUN_RETENTION_MS);
  if (sourceId) {
    return prisma.$executeRaw`
      DELETE FROM inspiration_sync_runs
      WHERE source_id = ${sourceId}
        AND id IN (
          SELECT id FROM (
            SELECT id, created_at,
              row_number() OVER (PARTITION BY source_id ORDER BY created_at DESC, id DESC) AS rn
            FROM inspiration_sync_runs
            WHERE source_id = ${sourceId}
          ) ranked
          WHERE ranked.rn > ${INSPIRATION_RUN_RETENTION_COUNT}
             OR ranked.created_at < ${cutoff}
        )
    `;
  }
  return prisma.$executeRaw`
    DELETE FROM inspiration_sync_runs
    WHERE id IN (
      SELECT id FROM (
        SELECT id, created_at,
          row_number() OVER (PARTITION BY source_id ORDER BY created_at DESC, id DESC) AS rn
        FROM inspiration_sync_runs
      ) ranked
      WHERE ranked.rn > ${INSPIRATION_RUN_RETENTION_COUNT}
         OR ranked.created_at < ${cutoff}
    )
  `;
}
