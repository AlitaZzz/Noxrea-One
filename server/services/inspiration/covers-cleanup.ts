/**
 * 孤立封面清理与 ready 缺失兜底（specs/platform/inspiration-hub.md 规则 5）。
 * - 只扫描 `inspirations/covers/` 独立前缀，不触碰用户文件 key；
 * - 无引用且 lastModifiedMs 超过 24h 宽限期的对象删除；
 * - cover_status = ready 但对象缺失的记录置回 failed（保持 attempts，按重试策略处理）；
 * - 仅记录日志，无系统设置键与指标。
 */
import { INSPIRATION_COVER_PREFIX } from "@leosa/shared/inspirations";

import { prisma } from "@server/core/database/client";
import { logger } from "@server/core/logger";
import { logEvent } from "@server/core/logger/utils";
import { getStorageBackend } from "@server/services/storage/service";

import { INSPIRATION_COVER_CLEANUP_GRACE_MS } from "./constants";

export interface OrphanCoverCleanupOutcome {
  scanned: number;
  deleted: number;
  missingReady: number;
}

export async function cleanupOrphanedInspirationCovers(
  now: Date = new Date(),
): Promise<OrphanCoverCleanupOutcome> {
  const backend = getStorageBackend();
  const objects = await backend.list(INSPIRATION_COVER_PREFIX);
  const objectKeys = new Set(objects.map((object) => object.key));

  const rows = await prisma.inspirationEntry.findMany({
    where: { coverKey: { not: null } },
    select: { id: true, coverKey: true, coverStatus: true },
  });
  const referenced = new Set<string>();
  for (const row of rows) {
    if (row.coverKey) referenced.add(row.coverKey);
  }

  // 1) ready 但对象缺失：置回 failed 并解除 cover_key（attempts 保留，按策略重试）
  let missingReady = 0;
  for (const row of rows) {
    if (row.coverStatus !== "ready" || !row.coverKey) continue;
    if (objectKeys.has(row.coverKey)) continue;
    let exists = false;
    try {
      exists = (await backend.stat(row.coverKey)) !== null;
    } catch {
      // stat 出错保守视为存在，交给下一轮清理
      exists = true;
    }
    if (exists) continue;
    const updated = await prisma.inspirationEntry.updateMany({
      where: { id: row.id, coverKey: row.coverKey, coverStatus: "ready" },
      data: { coverKey: null, coverStatus: "failed", coverWidth: null, coverHeight: null },
    });
    if (updated.count > 0) {
      missingReady += 1;
      referenced.delete(row.coverKey);
    }
  }

  // 2) 无引用且超过宽限期的对象删除
  const graceCutoffMs = now.getTime() - INSPIRATION_COVER_CLEANUP_GRACE_MS;
  let deleted = 0;
  for (const object of objects) {
    if (referenced.has(object.key)) continue;
    if (object.lastModifiedMs > graceCutoffMs) continue;
    try {
      await backend.delete(object.key);
      deleted += 1;
    } catch (err: unknown) {
      logger.warn(
        {
          coverKey: object.key,
          reason: err instanceof Error ? err.name : "unknown",
        },
        "inspiration orphan cover deletion failed",
      );
    }
  }

  logEvent("inspiration", {
    stage: "cover_cleanup",
    scanned: objects.length,
    deleted,
    missingReady,
  });
  return { scanned: objects.length, deleted, missingReady };
}
