/**
 * 任务 job 处理器（specs/platform/task-queue-bullmq.md 规则 1：DB 状态分派；
 * specs/platform/admin-channels-models.md 规则 14/18：平台运行时与旧任务处置）。
 * 每次 job 执行都从 DB 重新加载任务，按行状态分派：
 *   option_id 为空（旧格式）= 直接失败 generation.legacy_task_unsupported，不重试不调上游
 *   pending → CAS 认领 → 提交段 / 轮询尝试
 *   processing + upstreamTaskId → 单次轮询尝试（tick）
 *   processing + 无 upstreamTaskId → 租约新鲜跳过 / in_flight 过期判失败 / not_sent 过期接管
 *   终态 → noop
 * Handler 不持有任何跨 job 状态；重复投递天然幂等（认领/闸门/defer 均为 CAS 守卫）。
 */

import { logEvent } from "@server/core/logger/utils";
import { getSetting } from "@server/core/settings";
import {
  getTask,
  claimPendingTask,
  takeOverInterruptedTask,
  stuckLeaseCutoff,
} from "@server/crud/task";
import { isTerminalTaskStatus } from "@leosa/shared";
import { safeFailTask } from "@server/services/tasks/terminal";
import {
  executePlatformSubmission,
  failLegacyTask,
} from "@server/services/platform/execution";
import { runPlatformPollAttempt } from "@server/services/platform/poll";
import { finalizeGeneratedResult } from "./download-results";
import type { TickDeferContext } from "./queue";

export async function processTaskJob(
  taskId: string,
  signal: AbortSignal,
  deferCtx: TickDeferContext
): Promise<void> {
  const task = await getTask(taskId);
  if (!task) {
    logEvent("worker", { stage: "task_row_missing", taskId });
    return;
  }

  // 终态（completed / failed / cancelled）：job 是迟到或重复投递，无事可做
  if (isTerminalTaskStatus(task.status)) return;

  // 前台重试下载（specs/platform/generation-download-recovery.md 规则 5）：
  // 仅下载路径，直接用保存的上游结果链接重新下载，不轮询 / 不重提上游。
  // 优先于轮询与租约 / 接管分支（同步任务无 upstreamTaskId 也走这里）。
  if (task.status === "processing" && task.downloadRetryPending) {
    if (task.upstreamResultUrls.length === 0) {
      logEvent("download_retry", { level: "warn", stage: "missing_upstream_urls", taskId });
      await safeFailTask(
        taskId,
        { error: "生成结果下载失败", errorCode: "generation.download_failed" },
        task.startedAt,
      );
      return;
    }
    logEvent("download_retry", {
      stage: "started",
      taskId,
      urls: task.upstreamResultUrls.length,
    });
    await finalizeGeneratedResult({
      taskId,
      userId: task.userId,
      startedAt: task.startedAt,
      urls: task.upstreamResultUrls,
      logLabel: "Download retry failed",
      logChannel: "download_retry",
      signal,
    });
    return;
  }

  // 旧格式任务（option_id 为 NULL）：平台运行时不再支持，直接失败，不重试、不调用上游
  if (!task.optionId) {
    if (task.status === "pending") {
      const claimed = await claimPendingTask(taskId);
      if (!claimed) {
        logEvent("worker", { stage: "claim_lost", taskId });
        return;
      }
      await failLegacyTask(claimed);
      return;
    }
    await failLegacyTask(task);
    return;
  }

  // pending：认领（CAS，输给其他实例时返回 null），按 upstreamTaskId 分派。
  // 有 upstreamTaskId 的 pending 行来自「预算耗尽重入队」的轮询恢复会话——立即执行首轮
  if (task.status === "pending") {
    const claimed = await claimPendingTask(taskId);
    if (!claimed) {
      logEvent("worker", { stage: "claim_lost", taskId });
      return;
    }
    if (claimed.upstreamTaskId) {
      await runPlatformPollAttempt(claimed, signal, deferCtx);
    } else {
      await executePlatformSubmission(claimed, signal, deferCtx);
    }
    return;
  }

  // processing + 已受理：轮询段（tick），无需认领——poll/defer 的 startedAt 令牌守卫兜底
  if (task.upstreamTaskId) {
    await runPlatformPollAttempt(task, signal, deferCtx);
    return;
  }

  // processing + 未受理：stalled 重跑 / 清扫重激活 / 他实例在途 交织的裁决段。
  // 租约新鲜（updatedAt 在 stuck 窗口内）= 某实例的执行者存活在途，跳过
  const leaseCutoff = stuckLeaseCutoff();
  if (task.updatedAt >= leaseCutoff) {
    logEvent("worker", { stage: "lease_fresh_skip", taskId });
    return;
  }

  // in_flight 且租约过期：提交已过闸门、结果未知（可能已在上游受理），
  // 绝不重发——按提交不确定判失败（规则 3 残余风险处置）
  if (task.submissionState === "in_flight") {
    logEvent("worker", { stage: "submission_uncertain_judged", taskId });
    await safeFailTask(taskId, {
      error: "任务执行中断（提交结果不确定），为避免重复提交上游已放弃重试",
      errorCode: "generation.submission_uncertain",
    }, task.startedAt);
    return;
  }

  // not_sent 且租约过期：提交从未发出（闸门前中断），可安全重提。
  // 接管 CAS：预算内（retryCount < max_retries）重置租约 + 计数，预算耗尽判失败
  const takeover = await takeOverInterruptedTask(taskId, leaseCutoff, getSetting("worker.max_retries"));
  if (takeover.kind === "taken") {
    logEvent("worker", {
      stage: "interrupted_task_taken_over",
      taskId,
      retryCount: takeover.task.retryCount,
    });
    await executePlatformSubmission(takeover.task, signal, deferCtx);
    return;
  }
  if (takeover.kind === "budget_exhausted") {
    logEvent("worker", { stage: "interrupt_budget_exhausted", taskId });
    await safeFailTask(taskId, {
      error: "任务多次执行中断，重试预算已耗尽，为避免重复提交上游已放弃重试",
      errorCode: "generation.interrupted_retry_exhausted",
    }, task.startedAt);
    return;
  }
  // lost：接管输给并发竞争（他实例已接管/已收口），本轮放弃
  logEvent("worker", { stage: "takeover_lost", taskId });
}
