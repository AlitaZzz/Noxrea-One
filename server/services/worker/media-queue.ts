/**
 * 媒体渲染队列（specs/media/media-rendition-pipeline.md 3.1 / 3.2）。
 *
 * 独立队列 `media-renditions`，沿用 `noxrea:queue:` 前缀；jobId = bundleId，
 * BullMQ attempts 固定 1（业务重试由 DB notBefore + 清扫器驱动，避免叠加重试）。
 * DB 是状态真源：入队失败只记日志，行保持 pending，由清扫器重激活。
 */
import { Queue } from "bullmq";

import { logEvent, errText } from "@server/core/logger/utils";
import { metrics } from "@server/core/metrics";
import type { MediaRendition } from "@server/core/database/generated/client";
import {
  QueueHealthReader,
  TASK_QUEUE_PREFIX,
  getQueueConnection,
  reactivateJobOnQueue,
  type QueueHealth,
  type ReactivationResult,
} from "./queue";

export const MEDIA_QUEUE_NAME = "media-renditions";
export const MEDIA_QUEUE_PREFIX = TASK_QUEUE_PREFIX;

const REMOVE_ON_COMPLETE = { age: 3600, count: 1000 } as const;
const REMOVE_ON_FAIL = { age: 86400, count: 1000 } as const;

export interface MediaRenditionJobData {
  bundleId: string;
  sourceKey: string;
  proxyRenditionId: string;
  /** 派发时的待渲染雪碧图快照；worker 以 bundleId 重新读取，不信任过期载荷。 */
  spriteRenditionIds: string[];
}

let queue: Queue<MediaRenditionJobData> | null = null;

export function getMediaQueue(): Queue<MediaRenditionJobData> {
  if (!queue) {
    queue = new Queue<MediaRenditionJobData>(MEDIA_QUEUE_NAME, {
      connection: getQueueConnection(),
      prefix: MEDIA_QUEUE_PREFIX,
      defaultJobOptions: {
        removeOnComplete: REMOVE_ON_COMPLETE,
        removeOnFail: REMOVE_ON_FAIL,
        attempts: 1,
      },
    });
  }
  return queue;
}

export function jobDataOfBundle(
  bundleId: string,
  proxy: MediaRendition,
  sprites: readonly MediaRendition[],
): MediaRenditionJobData {
  return {
    bundleId,
    sourceKey: proxy.sourceKey,
    proxyRenditionId: proxy.id,
    spriteRenditionIds: sprites.filter((row) => row.status === "pending").map((row) => row.id),
  };
}

/** 重激活 Bundle 任务；等待/延迟/运行中则跳过，终态残留先移除再添加。 */
export async function ensureMediaRenditionJob(data: MediaRenditionJobData): Promise<ReactivationResult> {
  return reactivateJobOnQueue(getMediaQueue(), "render", data.bundleId, data);
}

/** 尽力入队：失败只记日志，DB 行保持 pending，由清扫器自愈。 */
export async function ensureMediaRenditionJobBestEffort(
  data: MediaRenditionJobData,
): Promise<ReactivationResult | null> {
  try {
    const result = await ensureMediaRenditionJob(data);
    if (result === "added") {
      metrics.mediaRendition("enqueued");
      logEvent("media", {
        stage: "rendition_enqueued",
        bundleId: data.bundleId,
        source: data.sourceKey,
        sprites: data.spriteRenditionIds.length,
      });
    }
    return result;
  } catch (err: unknown) {
    logEvent("media", {
      level: "warn",
      stage: "rendition_enqueue_failed",
      bundleId: data.bundleId,
      source: data.sourceKey,
      error: errText(err),
    });
    return null;
  }
}

const mediaQueueHealth = new QueueHealthReader(getMediaQueue);

/** 健康读数：与 task 队列同一口径（waiting + delayed + active；Redis 不可达为 null）。 */
export function getMediaQueueHealth(): Promise<QueueHealth> {
  return mediaQueueHealth.get();
}

export async function closeMediaQueue(): Promise<void> {
  if (!queue) return;
  const q = queue;
  queue = null;
  await q.close();
}
