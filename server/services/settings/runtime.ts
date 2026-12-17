/**
 * 设置运行期刷新编排（specs/platform/system-settings-db.md 规则 8）：
 * - 刷新通知：Redis Pub/Sub 频道只广播刷新信号（不含配置值），各进程收到后 reloadSettings()
 * - 兜底对账：低频周期比对 system_settings 最新 updatedAt，不一致才刷新；Redis 不可用时退化到此路径
 * - 消费方适配：快照替换后按新值重配 worker 并发 / 媒体池容量 / GC 与清扫定时器
 *
 * 设计值：通知频道 `leosa:settings:refresh`；兜底对账周期 30s（SETTINGS_RECONCILE_INTERVAL_MS）。
 */
import IORedis, { type Redis } from "ioredis";

import { getConfig } from "@server/core/config";
import { logger } from "@server/core/logger";
import { errText, logEvent } from "@server/core/logger/utils";
import { createFailureLogThrottle } from "@server/core/redis/log-throttle";
import { getRequestPathRedis } from "@server/core/redis/client";
import { reconcileSettings, reloadSettings } from "@server/core/settings";
import { rescheduleStorageGc } from "@server/services/storage/gc";
import { applyMediaPoolSettings } from "@server/services/storage/media-pool";
import { applyTaskWorkerConcurrency } from "@server/services/worker/worker";
import { applyMediaRenderWorkerConcurrency } from "@server/services/worker/media-render-worker";
import { rescheduleReconcileSweep } from "@server/services/worker/reconcile";

export const SETTINGS_REFRESH_CHANNEL = "leosa:settings:refresh";
/** 兜底对账周期（设计值，30s）：覆盖 Pub/Sub 断线 / 丢消息与应用外直接改库 */
export const SETTINGS_RECONCILE_INTERVAL_MS = 30_000;
/** 通知消息只作信号，不携带任何配置值 */
const REFRESH_SIGNAL = "refresh";

let subscriber: Redis | null = null;
let reconcileTimer: ReturnType<typeof setInterval> | null = null;
let syncing = false;
/** 消费方适配链：串行执行，避免并发刷新时 worker 调容的 pause/resume 交错 */
let applyChain: Promise<void> = Promise.resolve();

function applyConsumerSettings(): Promise<void> {
  const run = applyChain
    .then(async () => {
      applyMediaPoolSettings();
      rescheduleStorageGc();
      rescheduleReconcileSweep();
      await applyTaskWorkerConcurrency();
      await applyMediaRenderWorkerConcurrency();
    })
    .catch((err: unknown) => {
      logEvent("settings", { level: "error", stage: "apply_failed", error: errText(err) });
    });
  applyChain = run;
  return run;
}

async function reloadAndApply(): Promise<boolean> {
  const reloaded = await reloadSettings();
  if (reloaded) await applyConsumerSettings();
  return reloaded;
}

async function reconcileOnce(): Promise<void> {
  try {
    const reloaded = await reconcileSettings();
    if (reloaded) await applyConsumerSettings();
  } catch (err) {
    logEvent("settings", { level: "warn", stage: "reconcile_failed", error: errText(err) });
  }
}

/**
 * 管理端保存事务提交后调用：本进程先刷新快照并调容（保存响应返回时本实例已生效），
 * 再尽力发布跨进程刷新通知。发布失败只记错误日志，不回滚已提交的写入，
 * 其他实例由兜底对账收敛。
 */
export async function notifySettingsChanged(): Promise<void> {
  await reloadAndApply();
  const redis = getRequestPathRedis();
  if (!redis) {
    logEvent("settings", {
      level: "warn",
      stage: "refresh_notify_skipped",
      reason: "redis_unavailable",
    });
    return;
  }
  try {
    await redis.publish(SETTINGS_REFRESH_CHANNEL, REFRESH_SIGNAL);
  } catch (err) {
    logEvent("settings", {
      level: "error",
      stage: "refresh_notify_failed",
      error: errText(err),
    });
  }
}

/**
 * 启动刷新同步（幂等）：独立订阅连接 + 兜底对账周期定时器。
 * Redis 暂不可用不阻塞启动：订阅连接后台重连，ready 时补订阅并对账一次，
 * 期间由兜底周期收敛（规则 8「Redis 不可用时退化到兜底周期」）。
 */
export function startSettingsSync(): void {
  if (subscriber || reconcileTimer) return;
  syncing = true;

  const conn = new IORedis(getConfig().REDIS_URL, { maxRetriesPerRequest: null });
  const shouldLogConnectionError = createFailureLogThrottle();
  conn.on("error", (err) => {
    if (!shouldLogConnectionError()) return;
    logger.warn({ err: errText(err) }, "settings refresh subscriber error");
  });
  conn.on("ready", () => {
    // 每次就绪（含断线重连）都确保订阅存在并补一次对账：断线期间的通知不会重放
    void conn.subscribe(SETTINGS_REFRESH_CHANNEL).catch((err: unknown) => {
      logEvent("settings", {
        level: "error",
        stage: "refresh_subscribe_failed",
        error: errText(err),
      });
    });
    if (syncing) void reconcileOnce();
  });
  conn.on("message", (channel) => {
    if (channel === SETTINGS_REFRESH_CHANNEL) void reloadAndApply();
  });
  subscriber = conn;

  reconcileTimer = setInterval(() => void reconcileOnce(), SETTINGS_RECONCILE_INTERVAL_MS);
  reconcileTimer.unref?.();
  logEvent("settings", {
    stage: "sync_started",
    channel: SETTINGS_REFRESH_CHANNEL,
    reconcileIntervalMs: SETTINGS_RECONCILE_INTERVAL_MS,
  });
}

/** 停机：停止对账定时器、断开订阅连接，并等待进行中的消费方适配收尾 */
export async function stopSettingsSync(): Promise<void> {
  syncing = false;
  if (reconcileTimer) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }
  const conn = subscriber;
  subscriber = null;
  if (conn) {
    try {
      await conn.quit();
    } catch {
      conn.disconnect();
    }
  }
  await applyChain.catch(() => {});
}
