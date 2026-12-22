/**
 * Server 进程入口：HTTP 服务 + BullMQ Worker（同进程，specs/platform/task-queue-bullmq.md）
 *
 * 替代旧架构中 web（Next.js API）+ worker（独立进程）的双进程模型。
 * - HTTP 由 Hono 提供，监听 API_PORT（默认 9211）
 * - Worker（BullMQ）与对账清扫异步运行，不阻塞事件循环
 */
import { bootstrap } from "@server/bootstrap";
import { startTaskWorker, stopTaskWorker } from "@server/services/worker/worker";
import { startReconcileSweep, stopReconcileSweep } from "@server/services/worker/reconcile";
import { closeTaskQueue } from "@server/services/worker/queue";
import {
  startMediaRenderWorker,
  stopMediaRenderWorker,
} from "@server/services/worker/media-render-worker";
import {
  startMediaRenderSweep,
  stopMediaRenderSweep,
} from "@server/services/worker/media-render-sweeper";
import { closeMediaQueue } from "@server/services/worker/media-queue";
import {
  startInspirationWorker,
  stopInspirationWorker,
} from "@server/services/inspiration/worker";
import {
  startInspirationSweep,
  stopInspirationSweep,
} from "@server/services/inspiration/scheduler";
import { closeInspirationQueue } from "@server/services/inspiration/queue";
import { closeDatabase } from "@server/core/database/client";
import { secondsToMs } from "@server/core/duration";
import { closeRateLimit } from "@server/core/ratelimit";
import { closeRequestPathRedis } from "@server/core/redis/client";
import { taskWatcher } from "@server/services/tasks/watcher";
import { logger } from "@server/core/logger";
import { logEvent } from "@server/core/logger/utils";
import { getSetting } from "@server/core/settings";
import { startSettingsSync, stopSettingsSync } from "@server/services/settings/runtime";
import { startServer, stopServer } from "@server/http/server";

async function main(): Promise<void> {
  logEvent("server", { stage: "starting" });

  // 1. 初始化（配置、迁移、设置、Redis 探测、Gateway、存储、GC）
  await bootstrap();

  // 1b. 设置快照刷新同步：订阅刷新通知 + 兜底对账（specs/platform/system-settings-db.md 规则 8）；
  //     消费方适配在快照替换后按当前运行态调容，worker 尚未启动时为空操作
  startSettingsSync();

  // 2. 启动 HTTP 服务器
  await startServer();

  // 3. 启动 Worker 与清扫（异步，不阻塞事件循环）：生成任务、媒体产物渲染、灵感同步、各清扫
  startTaskWorker();
  startReconcileSweep();
  startMediaRenderWorker();
  startMediaRenderSweep();
  startInspirationWorker();
  startInspirationSweep();

  // 4. 优雅停机（规则 9：先 HTTP 后 Worker，再队列与数据库）
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    logEvent("server", { stage: "shutdown_requested" });

    // 4a. 停止接受新 HTTP 连接；随后停止设置刷新同步（不再处理通知 / 对账），
    //     再断开请求路径 Redis（限流与鉴权快照共用；此后不应再有 HTTP 请求）
    await stopServer();
    await stopSettingsSync();
    await closeRateLimit();
    await closeRequestPathRedis();

    // 4b. 停止清扫定时器（停机期间不再发起重激活 / 重置停滞行 / 灵感调度）
    stopReconcileSweep();
    stopMediaRenderSweep();
    stopInspirationSweep();

    // 4c. Worker 排空：停止接新 job → drain 窗口 → 超时 abort 在途 → 有界等待 → 强制关闭。
    //     两个 Worker 各自有界排空，串行执行；这里只设更大的进程退出兜底时限
    const exitBound = secondsToMs(getSetting("worker.drain_timeout_seconds")) * 3;
    await Promise.race([
      stopTaskWorker(),
      new Promise<void>((r) => setTimeout(r, exitBound)),
    ]);
    await Promise.race([
      stopMediaRenderWorker(),
      new Promise<void>((r) => setTimeout(r, exitBound)),
    ]);
    await Promise.race([
      stopInspirationWorker(),
      new Promise<void>((r) => setTimeout(r, exitBound)),
    ]);

    taskWatcher.dispose();

    // 4d. 关闭队列连接并断开数据库
    await closeTaskQueue();
    await closeMediaQueue();
    await closeInspirationQueue();
    await closeDatabase();
    logEvent("server", { stage: "shutdown_complete" });
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

main().catch((err) => {
  logger.fatal({ err }, "Server crashed");
  process.exit(1);
});
