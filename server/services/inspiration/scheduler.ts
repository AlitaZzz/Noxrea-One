/**
 * 灵感同步周期调度与对账清扫（specs/platform/inspiration-hub.md 规则 3 / 5）。
 *
 * 每 60s tick：
 * - 事务内 FOR UPDATE SKIP LOCKED 认领 enabled 且 next_sync_at <= now 的来源（跳过已有活跃运行的来源），
 *   创建 queued 运行并推进 next_sync_at = now + interval；提交后入队（失败不回滚 DB，由清扫重入队）；
 * - 滞留 > 10min 的 running 判 failed（error_code = stale_timeout）并写来源 last_error；
 * - 滞留 > 10min 的 queued 重新入队（等待 / 运行中 job 跳过）；
 * - 运行记录保留清理（每来源 50 条 / 30 天）；
 * - 24h 周期执行孤立封面清理（仅日志）。
 */
import { logEvent, errText } from "@server/core/logger/utils";
import { prisma } from "@server/core/database/client";
import { withTransaction } from "@server/core/database/transaction";

import {
  INSPIRATION_COVER_CLEANUP_INTERVAL_MS,
  INSPIRATION_STALE_RUN_MS,
  INSPIRATION_SWEEP_INTERVAL_MS,
} from "./constants";
import { cleanupOrphanedInspirationCovers } from "./covers-cleanup";
import { inspirationRunErrorMessageForCode } from "./errors";
import { newInspirationRunId } from "./ids";
import { ensureInspirationSyncJobBestEffort } from "./queue";
import { pruneInspirationRuns } from "./retention";

const CLAIM_BATCH_LIMIT = 100;
const STALE_SWEEP_BATCH_SIZE = 500;
const SWEEP_TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

let timer: ReturnType<typeof setInterval> | null = null;
let sweeping = false;
let lastCoverCleanupMs: number | null = null;

interface InspirationSweepOutcome {
  claimed: number;
  staleRunningFailed: number;
  staleQueuedEnqueued: number;
  runsPruned: number;
}

export function startInspirationSweep(): void {
  if (timer) return;
  timer = setInterval(() => {
    void sweepInspiration().catch((err: unknown) => {
      logEvent("inspiration", {
        level: "warn",
        stage: "sweep_error",
        error: errText(err),
      });
    });
  }, INSPIRATION_SWEEP_INTERVAL_MS);
  logEvent("inspiration", {
    stage: "sweep_started",
    intervalMs: INSPIRATION_SWEEP_INTERVAL_MS,
  });
}

export function stopInspirationSweep(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

/** 认领到期来源并创建 queued 运行，提交后入队 */
export async function claimDueInspirationSources(
  now: Date = new Date(),
): Promise<Array<{ runId: string; sourceId: string }>> {
  const claimed = await withTransaction(async (tx) => {
    const dueRows = await tx.$queryRaw<Array<{ id: string; interval_minutes: number }>>`
      SELECT s.id, s.interval_minutes
      FROM inspiration_sources s
      WHERE s.enabled = true
        AND s.next_sync_at IS NOT NULL
        AND s.next_sync_at <= ${now}
        AND NOT EXISTS (
          SELECT 1 FROM inspiration_sync_runs r
          WHERE r.source_id = s.id AND r.status IN ('queued', 'running')
        )
      ORDER BY s.next_sync_at ASC
      FOR UPDATE OF s SKIP LOCKED
      LIMIT ${CLAIM_BATCH_LIMIT}
    `;

    const created: Array<{ runId: string; sourceId: string }> = [];
    for (const row of dueRows) {
      const runId = newInspirationRunId();
      await tx.inspirationSyncRun.create({
        data: {
          id: runId,
          sourceId: row.id,
          trigger: "schedule",
          status: "queued",
        },
      });
      const nextSyncAt = new Date(now.getTime() + row.interval_minutes * 60_000);
      await tx.inspirationSource.update({
        where: { id: row.id },
        data: { nextSyncAt },
      });
      created.push({ runId, sourceId: row.id });
    }
    return created;
  }, SWEEP_TX_OPTIONS);

  await Promise.all(
    claimed.map((item) => ensureInspirationSyncJobBestEffort(item.runId)),
  );
  return claimed;
}

/** 滞留 running 判失败；滞留 queued 重新入队 */
export async function recoverStaleInspirationRuns(
  now: Date = new Date(),
): Promise<{ runningFailed: number; queuedEnqueued: number }> {
  const staleCutoff = new Date(now.getTime() - INSPIRATION_STALE_RUN_MS);

  let runningFailed = 0;
  let runningCursor = "";
  for (;;) {
    const staleRunning = await prisma.inspirationSyncRun.findMany({
      where: {
        status: "running",
        id: { gt: runningCursor },
        OR: [
          { startedAt: { lt: staleCutoff } },
          { startedAt: null, createdAt: { lt: staleCutoff } },
        ],
      },
      orderBy: { id: "asc" },
      select: { id: true, sourceId: true, startedAt: true, createdAt: true },
      take: STALE_SWEEP_BATCH_SIZE,
    });
    if (staleRunning.length === 0) break;
    runningCursor = staleRunning[staleRunning.length - 1].id;

    for (const run of staleRunning) {
      const finishedAt = new Date();
      const baseTime = (run.startedAt ?? run.createdAt).getTime();
      const message = inspirationRunErrorMessageForCode("stale_timeout") ?? "Sync run stalled";
      const lastError = JSON.stringify({
        code: "stale_timeout",
        message,
        at: finishedAt.toISOString(),
      });
      try {
        const updated = await withTransaction(async (tx) => {
          const res = await tx.inspirationSyncRun.updateMany({
            where: { id: run.id, status: "running" },
            data: {
              status: "failed",
              finishedAt,
              durationMs: Math.max(0, finishedAt.getTime() - baseTime),
              errorCode: "stale_timeout",
              errorMessage: message,
            },
          });
          if (res.count > 0) {
            await tx.inspirationSource.updateMany({
              where: { id: run.sourceId },
              data: { lastAttemptAt: run.startedAt ?? run.createdAt, lastError },
            });
          }
          return res.count;
        });
        if (updated > 0) runningFailed += 1;
      } catch (err: unknown) {
        logEvent("inspiration", {
          level: "warn",
          stage: "stale_running_fail_error",
          runId: run.id,
          error: errText(err),
        });
      }
    }
    if (staleRunning.length < STALE_SWEEP_BATCH_SIZE) break;
  }

  let queuedEnqueued = 0;
  let queuedCursor = "";
  for (;;) {
    const staleQueued = await prisma.inspirationSyncRun.findMany({
      where: {
        status: "queued",
        createdAt: { lt: staleCutoff },
        id: { gt: queuedCursor },
      },
      orderBy: { id: "asc" },
      select: { id: true },
      take: STALE_SWEEP_BATCH_SIZE,
    });
    if (staleQueued.length === 0) break;
    queuedCursor = staleQueued[staleQueued.length - 1].id;

    for (const run of staleQueued) {
      const result = await ensureInspirationSyncJobBestEffort(run.id);
      if (result === "added") queuedEnqueued += 1;
    }
    if (staleQueued.length < STALE_SWEEP_BATCH_SIZE) break;
  }

  return { runningFailed, queuedEnqueued };
}

/** 周期 tick：认领到期来源、收口滞留运行、清理运行记录、24h 孤立封面清理 */
async function sweepInspiration(
  now: Date = new Date(),
): Promise<InspirationSweepOutcome> {
  if (sweeping) {
    return { claimed: 0, staleRunningFailed: 0, staleQueuedEnqueued: 0, runsPruned: 0 };
  }
  sweeping = true;
  try {
    const claimed = await claimDueInspirationSources(now);
    const stale = await recoverStaleInspirationRuns(now);
    let runsPruned = 0;
    try {
      runsPruned = await pruneInspirationRuns(now);
    } catch (err: unknown) {
      logEvent("inspiration", {
        level: "warn",
        stage: "run_retention_error",
        error: errText(err),
      });
    }

    const nowMs = now.getTime();
    if (
      lastCoverCleanupMs === null ||
      nowMs - lastCoverCleanupMs >= INSPIRATION_COVER_CLEANUP_INTERVAL_MS
    ) {
      lastCoverCleanupMs = nowMs;
      try {
        await cleanupOrphanedInspirationCovers(now);
      } catch (err: unknown) {
        logEvent("inspiration", {
          level: "warn",
          stage: "cover_cleanup_error",
          error: errText(err),
        });
      }
    }

    if (claimed.length > 0 || stale.runningFailed > 0 || stale.queuedEnqueued > 0 || runsPruned > 0) {
      logEvent("inspiration", {
        stage: "swept",
        claimed: claimed.length,
        staleRunningFailed: stale.runningFailed,
        staleQueuedEnqueued: stale.queuedEnqueued,
        runsPruned,
      });
    }
    return {
      claimed: claimed.length,
      staleRunningFailed: stale.runningFailed,
      staleQueuedEnqueued: stale.queuedEnqueued,
      runsPruned,
    };
  } finally {
    sweeping = false;
  }
}
