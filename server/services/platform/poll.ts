/**
 * 平台任务轮询段（specs/platform/admin-channels-models.md 规则 12/14/15）。
 * 已受理（有 upstreamTaskId）任务的单次 tick：只读任务执行快照中的渠道连接与协议配置，
 * 不读取当前渠道/渠道模型/对外模型配置。轮询节拍、预算与守卫沿用既有 tick 化语义。
 */
import { secondsToMs } from "@server/core/duration";
import { logEvent, errText } from "@server/core/logger/utils";
import { getSetting } from "@server/core/settings";
import { deferPollTick, requeueProcessingAsyncTask, type HydratedGenerationTask } from "@server/crud/task";
import { extractUpstreamMessage } from "@server/services/tasks/failure";
import { safeFailTask } from "@server/services/tasks/terminal";
import { deferActiveTickOrThrow, type TickDeferContext } from "@server/services/worker/queue";
import { finalizeGeneratedResult } from "@server/services/worker/download-results";
import {
  buildChannelRequestHeaders,
  createChannelDispatcher,
  fetchChannel,
  validateChannelTarget,
  OutboundError,
} from "./outbound";
import { parsePollResult, resolveSnapshotPollUrl } from "./protocols";
import { parseExecutionSnapshotResult, SNAPSHOT_INVALID_POLL_MESSAGE, type ExecutionSnapshot } from "./snapshot";
import { failLegacyTask } from "./execution";
import {
  currentAttemptIndexFromSnapshot,
  parseRawResponseText,
  recordTaskUpstreamResponse,
  beginTaskDownloadBestEffort,
} from "./upstream-response";

/** 长轮询尾部降频阈值：达到该尝试次数后轮询间隔翻倍 */
const POLL_BACKOFF_TRIGGER_ATTEMPT = 60;

type PollOutcome =
  | { kind: "completed"; urls: string[]; text?: string }
  | { kind: "failed"; error: string; errorCode?: string }
  | { kind: "pending" }
  | { kind: "error"; error: string };

async function pollUpstreamOncePlatform(
  task: HydratedGenerationTask,
  snapshot: ExecutionSnapshot,
  upstreamTaskId: string,
  signal: AbortSignal,
): Promise<PollOutcome> {
  const taskId = task.id;
  const logChannel = "poll_tick";
  const attemptIndex = currentAttemptIndexFromSnapshot(snapshot);

  let pollUrl: string;
  try {
    pollUrl = resolveSnapshotPollUrl(snapshot, upstreamTaskId);
    await validateChannelTarget(pollUrl);
  } catch (err: unknown) {
    if (err instanceof OutboundError && err.code === "ssrf_blocked") {
      return { kind: "failed", error: "上游轮询地址被 SSRF 防护拦截", errorCode: "generation.ssrf_blocked" };
    }
    return { kind: "failed", error: "上游轮询地址无效", errorCode: "generation.endpoint_missing" };
  }

  let dispatcher: ReturnType<typeof createChannelDispatcher>;
  try {
    dispatcher = createChannelDispatcher(snapshot.channel.proxyUrl);
  } catch {
    return { kind: "failed", error: "渠道连接配置无效", errorCode: "generation.network_error" };
  }

  try {
    logEvent(logChannel, { level: "debug", stage: "poll_attempt", taskId });
    const pollResp = await fetchChannel({
      url: pollUrl,
      method: "GET",
      headers: buildChannelRequestHeaders(snapshot.channel),
      scene: "poll",
      signal,
      dispatcher: dispatcher.dispatcher,
    });
    logEvent(logChannel, { level: "debug", stage: "poll_response", taskId, status: pollResp.status });

    if (!pollResp.ok) {
      // 永久性 4xx（除 408/425/429 外）：重试无意义，直接失败
      const permanent =
        pollResp.status >= 400 && pollResp.status < 500 && ![408, 425, 429].includes(pollResp.status);
      if (permanent) {
        logEvent(logChannel, { level: "warn", stage: "poll_permanent_error", taskId, status: pollResp.status });
        const rawErrText = await pollResp.text().catch(() => "");
        await recordTaskUpstreamResponse({
          taskId,
          kind: "poll",
          attemptIndex,
          statusCode: pollResp.status,
          body: parseRawResponseText(rawErrText),
        });
        const upstreamMsg = extractUpstreamMessage(rawErrText);
        return {
          kind: "failed",
          error: upstreamMsg
            ? `${upstreamMsg}（HTTP ${pollResp.status}）`
            : `轮询失败（HTTP ${pollResp.status}），upstream_task_id=${upstreamTaskId}`,
        };
      }
      logEvent(logChannel, { level: "warn", stage: "poll_bad_status", taskId, status: pollResp.status });
      await pollResp.body?.cancel().catch(() => {});
      return { kind: "pending" };
    }

    let pollData: unknown;
    try {
      pollData = await pollResp.json();
    } catch (err: unknown) {
      logEvent(logChannel, { level: "warn", stage: "poll_body_parse_error", taskId, error: errText(err) });
      return { kind: "error", error: "轮询响应解析失败" };
    }
    const parsed = parsePollResult(snapshot, pollData);
    logEvent(logChannel, {
      level: "debug",
      stage: "poll_parsed",
      taskId,
      status: parsed.status,
      urls: parsed.urls.length,
    });
    if (parsed.status === "completed") {
      await recordTaskUpstreamResponse({
        taskId,
        kind: "poll",
        attemptIndex,
        statusCode: pollResp.status,
        body: pollData,
      });
      return { kind: "completed", urls: parsed.urls, text: parsed.text };
    }
    if (parsed.status === "failed") {
      logEvent(logChannel, { level: "warn", stage: "poll_upstream_failed", taskId, error: parsed.error });
      await recordTaskUpstreamResponse({
        taskId,
        kind: "poll",
        attemptIndex,
        statusCode: pollResp.status,
        body: pollData,
      });
      return { kind: "failed", error: parsed.error ?? "Upstream task failed" };
    }
    return { kind: "pending" };
  } catch (err: unknown) {
    // 重定向阶段由 outbound 抛出的出站拒绝属于确定失败，与初始校验失败口径一致，不按瞬时错误重试
    if (err instanceof OutboundError) {
      if (err.code === "ssrf_blocked") {
        return { kind: "failed", error: "上游轮询地址被 SSRF 防护拦截", errorCode: "generation.ssrf_blocked" };
      }
      if (err.code === "invalid_url") {
        return { kind: "failed", error: "上游轮询地址无效", errorCode: "generation.endpoint_missing" };
      }
      if (err.code === "too_many_redirects") {
        return { kind: "failed", error: "上游轮询重定向次数过多", errorCode: "generation.network_error" };
      }
    }
    // 停机中止不按网络错误计：调用方以 signal.aborted 区分
    const name = err instanceof Error ? err.name : "unknown";
    logEvent(logChannel, { level: "warn", stage: "poll_error", taskId, errorName: name });
    return { kind: "error", error: `轮询请求失败（${name}）` };
  } finally {
    await dispatcher.close();
  }
}

export async function runPlatformPollAttempt(
  task: HydratedGenerationTask,
  signal: AbortSignal,
  deferCtx: TickDeferContext,
): Promise<void> {
  const taskId = task.id;
  const upstreamTaskId = task.upstreamTaskId!;

  if (!task.optionId) {
    await failLegacyTask(task);
    return;
  }
  const parsed = parseExecutionSnapshotResult(task.executionSnapshot);
  if (!parsed.ok) {
    if (parsed.reason === "legacy_missing_param_schema") {
      await failLegacyTask(task);
      return;
    }
    logEvent("poll_tick", { level: "warn", stage: "snapshot_invalid", taskId });
    await safeFailTask(taskId, { error: SNAPSHOT_INVALID_POLL_MESSAGE }, task.startedAt);
    return;
  }
  const snapshot = parsed.snapshot;

  // 停机中止（drain 超时）：不轮询也不调度，重启后由清扫收口
  if (signal.aborted) {
    logEvent("poll_tick", { stage: "aborted_before_poll", taskId });
    return;
  }

  const outcome = await pollUpstreamOncePlatform(task, snapshot, upstreamTaskId, signal);

  if (outcome.kind === "completed") {
    logEvent("poll_tick", { stage: "completed", taskId, urls: outcome.urls.length });
    await beginTaskDownloadBestEffort(taskId, task.startedAt, outcome.urls);
    await finalizeGeneratedResult({
      taskId,
      userId: task.userId,
      startedAt: task.startedAt,
      urls: outcome.urls,
      text: outcome.text,
      logLabel: "Poll download failed",
      logChannel: "poll_tick",
      signal,
    });
    return;
  }

  if (outcome.kind === "failed") {
    await safeFailTask(
      taskId,
      { error: outcome.error, errorCode: outcome.errorCode },
      task.startedAt,
    );
    return;
  }

  if (signal.aborted) {
    logEvent("poll_tick", { stage: "aborted_after_poll", taskId });
    return;
  }

  const attempt = task.asyncPollAttempts + 1;
  const maxAttempts = getSetting("worker.async_poll_max_attempts");

  if (attempt >= maxAttempts) {
    const lastError = outcome.kind === "error" ? outcome.error : undefined;
    const requeued = await requeueProcessingAsyncTask(
      taskId,
      task.startedAt,
      getSetting("worker.max_retries"),
    );
    if (requeued) {
      logEvent("poll_tick", { stage: "poll_exhausted_requeued", taskId, upstreamTaskId });
      await deferActiveTickOrThrow(deferCtx, taskId, new Date());
      return;
    }
    await safeFailTask(
      taskId,
      {
        error: lastError ?? `异步轮询超时（upstream_task_id=${upstreamTaskId}）`,
        errorCode: lastError ? undefined : "generation.poll_timeout",
      },
      task.startedAt,
    );
    return;
  }

  const interval = getSetting("worker.async_poll_interval_seconds");
  const delaySeconds = attempt >= POLL_BACKOFF_TRIGGER_ATTEMPT ? interval * 2 : interval;
  const nextPollAt = new Date(Date.now() + secondsToMs(delaySeconds));
  const deferred = await deferPollTick(taskId, task.startedAt, nextPollAt, attempt);
  if (!deferred) {
    logEvent("poll_tick", { stage: "defer_ownership_lost", taskId });
    return;
  }
  await deferActiveTickOrThrow(deferCtx, taskId, nextPollAt);
}
