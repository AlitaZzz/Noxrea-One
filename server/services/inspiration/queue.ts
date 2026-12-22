/**
 * 灵感同步独立队列 `inspiration-sync`（specs/platform/inspiration-hub.md 规则 3）。
 * 沿用 `leosa:queue:` 前缀；jobId = runId；attempts 固定 1（DB 运行状态机是唯一真源，
 * 业务失败写 DB failed 终态并正常完成 job）。入队失败不回滚 DB 运行记录，由对账清扫重入队。
 */
import { Queue } from "bullmq";

import { logEvent, errText } from "@server/core/logger/utils";
import {
  TASK_QUEUE_PREFIX,
  getQueueConnection,
  reactivateJobOnQueue,
  type ReactivationResult,
} from "@server/services/worker/queue";

export const INSPIRATION_QUEUE_NAME = "inspiration-sync";
export const INSPIRATION_QUEUE_PREFIX = TASK_QUEUE_PREFIX;

export interface InspirationSyncJobData {
  runId: string;
}

let queue: Queue<InspirationSyncJobData> | null = null;

function getInspirationQueue(): Queue<InspirationSyncJobData> {
  if (!queue) {
    queue = new Queue<InspirationSyncJobData>(INSPIRATION_QUEUE_NAME, {
      connection: getQueueConnection(),
      prefix: INSPIRATION_QUEUE_PREFIX,
      defaultJobOptions: {
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 86400, count: 1000 },
        attempts: 1,
      },
    });
  }
  return queue;
}

/** 重激活运行任务；等待 / 延迟 / 运行中跳过，终态残留先移除再添加 */
async function ensureInspirationSyncJob(runId: string): Promise<ReactivationResult> {
  return reactivateJobOnQueue(getInspirationQueue(), "sync", runId, { runId });
}

/** 尽力入队：失败只记日志，DB 运行记录保持 queued，由清扫器自愈 */
export async function ensureInspirationSyncJobBestEffort(
  runId: string,
): Promise<ReactivationResult | null> {
  try {
    return await ensureInspirationSyncJob(runId);
  } catch (err: unknown) {
    logEvent("inspiration", {
      level: "warn",
      stage: "sync_enqueue_failed",
      runId,
      error: errText(err),
    });
    return null;
  }
}

export async function closeInspirationQueue(): Promise<void> {
  if (!queue) return;
  const q = queue;
  queue = null;
  await q.close();
}
