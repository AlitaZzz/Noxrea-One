/**
 * 就绪检查读数（specs/platform/observability-baseline.md 规则 1）。
 * `/api/health/ready` 与管理后台概览共用同一实现，口径不重复维护：
 * 致命项为数据库 / Redis / 存储探测，两个 worker 仅报告不参与就绪判定。
 */
import { prisma } from "@server/core/database/client";
import { getRequestPathRedis } from "@server/core/redis/client";
import { storageReady } from "@server/services/storage/service";
import { getQueueHealth, type QueueCounts } from "@server/services/worker/queue";
import { isTaskWorkerRunning } from "@server/services/worker/worker";
import { getMediaQueueHealth } from "@server/services/worker/media-queue";
import { isMediaRenderWorkerRunning } from "@server/services/worker/media-render-worker";

/** 依赖检查超时（规则 1.2）：就绪探针自身不得成为慢请求 */
const DATABASE_TIMEOUT_MS = 2_000;
const REDIS_TIMEOUT_MS = 1_000;

export interface ReadyChecks {
  database: boolean;
  redis: boolean;
  /** worker 只在部分部署中运行（纯 Web 实例）：报告但不参与就绪判定 */
  worker: boolean;
  /** waiting + delayed + active；Redis 不可达时为 null（不用 0 冒充「无积压」） */
  queueDepth: number | null;
  /** 媒体产物渲染 worker 在线（纯 Web / 只跑生成任务的部署可为 false，不参与就绪判定） */
  mediaWorker: boolean;
  /** media-renditions 队列深度；口径同 queueDepth */
  mediaQueueDepth: number | null;
  /** s3 后端：启动探测能力摘要存在；local 后端无此项，恒为 true */
  storage: boolean;
}

interface ProbeOutcome {
  ok: boolean;
  elapsedMs: number;
}

/** 带超时的探测：记录本次耗时；超时与异常一律视为该项不可用 */
async function probeWithin(run: () => Promise<unknown>, ms: number): Promise<ProbeOutcome> {
  const startedAt = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      run(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), ms);
      }),
    ]);
    return { ok: true, elapsedMs: Math.round(performance.now() - startedAt) };
  } catch {
    return { ok: false, elapsedMs: Math.round(performance.now() - startedAt) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ReadinessLatencies {
  databaseMs: number;
  redisMs: number;
}

export interface ReadinessQueues {
  task: QueueCounts | null;
  media: QueueCounts | null;
}

export interface Readiness {
  ready: boolean;
  checks: ReadyChecks;
  /** 本次就绪探测耗时（毫秒）；失败项记录从发起到失败 / 超时的耗时 */
  latencies: ReadinessLatencies;
  /** 队列状态分解（管理健康页展示）；Redis 不可达时两项均为 null */
  queues: ReadinessQueues;
}

export async function readReadiness(): Promise<Readiness> {
  const [databaseProbe, redisProbe] = await Promise.all([
    probeWithin(() => prisma.$queryRaw`SELECT 1`, DATABASE_TIMEOUT_MS),
    probeWithin(() => {
      const client = getRequestPathRedis();
      // 未初始化即不可用：就绪检查不会替引导流程兜底
      return client ? client.ping() : Promise.reject(new Error("redis not initialized"));
    }, REDIS_TIMEOUT_MS),
  ]);

  const [queue, mediaQueue] = await Promise.all([getQueueHealth(), getMediaQueueHealth()]);
  const checks: ReadyChecks = {
    database: databaseProbe.ok,
    redis: redisProbe.ok,
    worker: isTaskWorkerRunning(),
    // 队列读数与就绪口径同源：Redis 不可达时两者都是不可用
    queueDepth: queue.queueDepth,
    mediaWorker: isMediaRenderWorkerRunning(),
    mediaQueueDepth: mediaQueue.queueDepth,
    storage: storageReady(),
  };

  // 致命项：数据库 / Redis / 存储探测。两个 worker 均不参与（纯 Web 部署合法，
  // 且 worker 停摆只影响异步任务，队列深度指标另有告警口径）
  const ready = checks.database && checks.redis && checks.storage;
  return {
    ready,
    checks,
    latencies: {
      databaseMs: databaseProbe.elapsedMs,
      redisMs: redisProbe.elapsedMs,
    },
    queues: { task: queue.counts, media: mediaQueue.counts },
  };
}
