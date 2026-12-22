/**
 * 灵感同步 Worker（specs/platform/inspiration-hub.md 规则 3）。
 * 独立队列 `inspiration-sync`，自持专用 Redis 连接，并发固定 2（不读现有 Worker 并发设置）。
 * 停机：停止接新 job → drain 窗口 → 超时用 AbortController 中止在途抓取 / 转码 → 有界等待 → 断开连接。
 */
import { Worker } from "bullmq";
import type { Redis } from "ioredis";

import { secondsToMs } from "@server/core/duration";
import { logger } from "@server/core/logger";
import { errText, logEvent } from "@server/core/logger/utils";
import { getSetting } from "@server/core/settings";
import { createQueueConnection } from "@server/services/worker/queue";

import { INSPIRATION_SYNC_CONCURRENCY } from "./constants";
import {
  INSPIRATION_QUEUE_NAME,
  INSPIRATION_QUEUE_PREFIX,
  type InspirationSyncJobData,
} from "./queue";
import { executeInspirationRun } from "./sync";

const LOCK_DURATION_MS = 30_000;
const STALLED_INTERVAL_MS = 30_000;
const MAX_STALLED_COUNT = 2;

let worker: Worker<InspirationSyncJobData> | null = null;
let workerConnection: Redis | null = null;
let stopping = false;
const controllers = new Map<string, AbortController>();

export function startInspirationWorker(): void {
  if (worker || stopping) return;
  stopping = false;
  workerConnection = createQueueConnection();

  worker = new Worker<InspirationSyncJobData>(
    INSPIRATION_QUEUE_NAME,
    async (job) => {
      const data = job.data;
      const runId = data && typeof data.runId === "string" ? data.runId : "";
      if (!runId) {
        logEvent("inspiration", {
          level: "warn",
          stage: "malformed_sync_job",
          jobId: job.id,
        });
        return;
      }
      const controller = new AbortController();
      controllers.set(runId, controller);
      try {
        await executeInspirationRun(runId, controller.signal);
      } catch (err: unknown) {
        logger.error(
          { err: errText(err), runId },
          "inspiration sync job failed outside run handling",
        );
      } finally {
        controllers.delete(runId);
      }
    },
    {
      connection: workerConnection,
      prefix: INSPIRATION_QUEUE_PREFIX,
      concurrency: INSPIRATION_SYNC_CONCURRENCY,
      lockDuration: LOCK_DURATION_MS,
      stalledInterval: STALLED_INTERVAL_MS,
      maxStalledCount: MAX_STALLED_COUNT,
    },
  );

  worker.on("failed", (job, err) => {
    logger.error(
      { err: errText(err), jobId: job?.id },
      "inspiration sync job failed after BullMQ attempts",
    );
  });
  worker.on("error", (err) => {
    logger.error({ err: errText(err) }, "inspiration sync worker error");
  });
  worker.on("stalled", (jobId) => {
    logEvent("inspiration", {
      level: "warn",
      stage: "sync_job_stalled",
      jobId,
    });
  });

  logEvent("inspiration", {
    stage: "worker_started",
    concurrency: INSPIRATION_SYNC_CONCURRENCY,
  });
}

export async function stopInspirationWorker(): Promise<void> {
  const w = worker;
  if (!w) return;
  worker = null;
  stopping = true;
  const drainMs = secondsToMs(getSetting("worker.drain_timeout_seconds"));

  let closed = false;
  const closing = w
    .close()
    .then(() => {
      closed = true;
    })
    .catch((err: unknown) => {
      logger.error({ err: errText(err) }, "inspiration sync worker close error");
    });

  await Promise.race([closing, sleep(drainMs)]);
  if (!closed) {
    logEvent("inspiration", {
      level: "warn",
      stage: "worker_drain_timeout_abort",
      active: controllers.size,
    });
    for (const controller of controllers.values()) controller.abort();
    await Promise.race([closing, sleep(drainMs)]);
  }

  if (!closed) {
    logEvent("inspiration", {
      level: "warn",
      stage: "worker_close_abandoned",
      note: "residual runs recover via stale sweep in next process",
    });
  }
  stopping = false;
  workerConnection?.disconnect();
  workerConnection = null;
  logEvent("inspiration", { stage: "worker_stopped" });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
