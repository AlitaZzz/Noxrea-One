/**
 * 平台任务执行：提交段（specs/platform/admin-channels-models.md 规则 12–15）。
 *
 * 流程：校验任务目标仍可用 → 选择未冷却线路并固化快照 → 解析参考素材（按线路
 * refDelivery）→ 构建上游请求 → SSRF 校验 → 提交闸门（所有权 + not_sent→in_flight）
 * → 发送请求 → 同步结果 / 异步受理 / 明确拒绝换路 / 结果不确定失败。
 */
import { randomBytes } from "node:crypto";

import {
  channelById,
  channelModelById,
  defaultTextCapabilities,
  estimateTextRequestBodyTokens,
  textCapabilitiesSatisfyInput,
  textInputBudget,
  userAvailableRoutesOfOption,
  multipartFileSources,
  type ChannelCapability,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type PublicModelRecord,
  type RefSourceKey,
  type TextMediaCounts,
} from "@leosa/shared/channels";
import { getSetting } from "@server/core/settings";
import { secondsToMs } from "@server/core/duration";
import { logEvent, errText } from "@server/core/logger/utils";

import {
  acceptUpstreamTask,
  advanceTaskRoute,
  isTaskCancelled,
  releaseUnsentSubmission,
  stageTaskSnapshot,
  takeSubmissionGate,
  type HydratedGenerationTask,
} from "@server/crud/task";
import {
  loadRuntimeCatalogGraph,
  type RuntimeCatalogGraph,
} from "@server/crud/platform-config";
import { resolveRefAudio, resolveRefAudioInput, resolveRefImages, resolveRefVideo } from "@server/services/resolvers/reference";
import {
  GenerationFailureError,
  extractUpstreamMessage,
  httpUpstreamFailure,
  noUpstreamResult,
} from "@server/services/tasks/failure";
import { safeCompleteTask, safeFailTask } from "@server/services/tasks/terminal";
import { finalizeGeneratedResult } from "@server/services/worker/download-results";
import { deferActiveTickOrThrow, type TickDeferContext } from "@server/services/worker/queue";
import {
  buildChannelRequestHeaders,
  createChannelDispatcher,
  fetchChannel,
  validateChannelTarget,
  OutboundError,
} from "./outbound";
import {
  buildTaskUpstreamRequest,
  extractUpstreamTaskId,
  isLiveProtocolForCapability,
  parseSyncResult,
  readChatTaskResponse,
  type ResolvedTaskReferences,
} from "./protocols";
import { createMultipartRequestBody, openMultipartFileHandle, type MultipartFileHandle } from "./multipart";
import { recordRouteCooldown, isRouteCooling, isCooldownStatus } from "./cooldown";
import { selectRouteForOption } from "./scheduler";
import {
  buildExecutionSnapshot,
  parseExecutionSnapshotResult,
  serializeExecutionSnapshot,
  withAttemptOutcome,
  SNAPSHOT_INVALID_MESSAGE,
  type ExecutionSnapshot,
  type SnapshotAttempt,
} from "./snapshot";
import { getWorkerApiTimeout } from "@server/core/http-client";
import {
  buildFallbackUpstreamRequestRecord,
  buildTaskUpstreamRequestRecord,
  type CapturedUpstreamRequestRecord,
} from "./upstream-request";
import {
  currentAttemptIndexFromSnapshot,
  parseRawResponseText,
  recordTaskUpstreamResponse,
  beginTaskDownloadBestEffort,
} from "./upstream-response";

const LEGACY_TASK_MESSAGE = "旧格式任务不受支持，已停止执行";
const MODEL_UNAVAILABLE_MESSAGE = "所选模型或前台选项当前不可用";
const ROUTE_UNAVAILABLE_MESSAGE = "当前选项没有可用线路";
const UPSTREAM_SUBMIT_METHOD = "POST";

function taskCapability(task: Pick<HydratedGenerationTask, "type">): ChannelCapability | null {
  if (task.type === "image") return "image";
  if (task.type === "video") return "video";
  if (task.type === "llm") return "text";
  return null;
}

function requiredMediaCountsOfTask(
  task: Pick<HydratedGenerationTask, "refImages" | "refVideos" | "refAudios">,
  capability: ChannelCapability,
): Partial<TextMediaCounts> | undefined {
  if (capability !== "text") return undefined;
  return {
    images: task.refImages.length,
    videos: task.refVideos.length,
    audios: task.refAudios.length,
  };
}

async function failTask(
  task: HydratedGenerationTask,
  message: string,
  errorCode?: string,
  stage = "failed",
): Promise<void> {
  logEvent("executor", { stage, taskId: task.id, errorCode: errorCode ?? null });
  await safeFailTask(task.id, { error: message, errorCode }, task.startedAt);
}

interface OnlineTarget {
  model: PublicModelRecord;
  option: ModelOptionRecord;
  capability: ChannelCapability;
}

/** 校验对外模型 / 前台选项仍启用且能力匹配（规则 13/14） */
function findOnlineTarget(graph: RuntimeCatalogGraph, task: HydratedGenerationTask): OnlineTarget | null {
  const capability = taskCapability(task);
  if (!capability || !task.model || !task.optionId) return null;
  const model = graph.models.find((item) => item.code === task.model && item.enabled);
  if (!model || model.capability !== capability) return null;
  const option = model.options.find((item) => item.id === task.optionId && item.enabled);
  if (!option) return null;
  return { model, option, capability };
}

function validateResumedSnapshot(
  graph: RuntimeCatalogGraph,
  task: HydratedGenerationTask,
  snapshot: ExecutionSnapshot,
): boolean {
  const target = findOnlineTarget(graph, task);
  if (!target) return false;
  if (!isLiveProtocolForCapability(snapshot.protocol, target.capability)) return false;
  if (snapshot.capability !== target.capability) return false;
  if (snapshot.publicModel.code !== task.model || snapshot.option.id !== task.optionId) return false;
  const cm = channelModelById(graph, snapshot.channelModelId);
  const channel = channelById(graph, snapshot.channelId);
  if (!cm || !cm.enabled || cm.capability !== target.capability || cm.channelId !== snapshot.channelId) {
    return false;
  }
  if (!channel || !channel.enabled) return false;
  return true;
}

function videoModeOfTask(task: HydratedGenerationTask, capability: ChannelCapability): string | null {
  if (capability !== "video") return null;
  const value = task.config.videoMode;
  return typeof value === "string" && value ? value : null;
}

/**
 * 准备首次提交快照（无快照时）：校验目标、筛选未冷却候选、固化快照。
 * 返回 null 表示已失败收口、失权或需等待恢复扫描。
 */
async function prepareFreshSnapshot(task: HydratedGenerationTask): Promise<ExecutionSnapshot | null> {
  let graph: RuntimeCatalogGraph;
  try {
    graph = await loadRuntimeCatalogGraph();
  } catch (err: unknown) {
    logEvent("executor", { level: "warn", stage: "catalog_load_failed", taskId: task.id, error: errText(err) });
    return null;
  }
  const target = findOnlineTarget(graph, task);
  if (!target) {
    await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    return null;
  }
  const selection = await selectRouteForOption({
    graph,
    option: target.option,
    capability: target.capability,
    requiredMediaCounts: requiredMediaCountsOfTask(task, target.capability),
  });
  if (!selection.route) {
    if (selection.hadCandidates) {
      await failTask(task, ROUTE_UNAVAILABLE_MESSAGE, "generation.route_unavailable", "route_unavailable");
    } else {
      await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    }
    return null;
  }
  const route = selection.route;
  const cm = channelModelById(graph, route.channelModelId);
  if (!cm) {
    await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    return null;
  }
  const attempt: SnapshotAttempt = {
    index: 0,
    routeId: route.id,
    channelModelId: cm.id,
    channelId: cm.channelId,
    outcome: "pending",
  };
  const snapshot = buildExecutionSnapshot({
    graph,
    model: target.model,
    option: target.option,
    route,
    capability: target.capability,
    videoMode: videoModeOfTask(task, target.capability),
    attempts: [attempt],
  });
  if (!snapshot) {
    await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    return null;
  }
  const staged = await stageTaskSnapshot(
    task.id,
    task.startedAt,
    serializeExecutionSnapshot(snapshot),
    snapshot.protocol,
  );
  if (!staged) {
    logEvent("executor", { stage: "snapshot_stage_lost", taskId: task.id });
    return null;
  }
  logEvent("executor", {
    stage: "snapshot_staged",
    taskId: task.id,
    protocol: snapshot.protocol,
    channelModelId: snapshot.channelModelId,
    routeId: snapshot.route.id,
  });
  return snapshot;
}

/**
 * 恢复已有快照（提交前中断后的接管）：校验仍可用；若冻结线路已进入冷却期，
 * 按规则重新选择未尝试线路并固化新快照。
 */
async function resumeSnapshot(
  task: HydratedGenerationTask,
  existing: ExecutionSnapshot,
): Promise<ExecutionSnapshot | null> {
  let graph: RuntimeCatalogGraph;
  try {
    graph = await loadRuntimeCatalogGraph();
  } catch (err: unknown) {
    logEvent("executor", { level: "warn", stage: "catalog_load_failed", taskId: task.id, error: errText(err) });
    return null;
  }
  if (!validateResumedSnapshot(graph, task, existing)) {
    await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    return null;
  }
  const target = findOnlineTarget(graph, task)!;
  if (userAvailableRoutesOfOption(target.option, target.capability, graph).length === 0) {
    await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    return null;
  }
  const frozenRoute = target.option.routes.find((route) => route.id === existing.route.id);
  const frozenUsable = Boolean(
    frozenRoute && frozenRoute.enabled && frozenRoute.channelModelId === existing.channelModelId,
  );
  if (frozenUsable && !(await isRouteCooling(existing.channelId, existing.channelModelId))) {
    return existing;
  }

  const excluded = new Set(existing.attempts.map((attempt) => attempt.routeId));
  const selection = await selectRouteForOption({
    graph,
    option: target.option,
    capability: target.capability,
    excludedRouteIds: excluded,
    requiredMediaCounts: requiredMediaCountsOfTask(task, target.capability),
  });
  if (!selection.route) {
    await failTask(task, ROUTE_UNAVAILABLE_MESSAGE, "generation.route_unavailable", "route_unavailable");
    return null;
  }
  const route = selection.route;
  const cm = channelModelById(graph, route.channelModelId);
  if (!cm) {
    await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    return null;
  }
  const marked = markPendingAttemptSkipped(existing);
  const nextAttempt: SnapshotAttempt = {
    index: marked.attempts.length,
    routeId: route.id,
    channelModelId: cm.id,
    channelId: cm.channelId,
    outcome: "pending",
  };
  const next = buildExecutionSnapshot({
    graph,
    model: target.model,
    option: target.option,
    route,
    capability: target.capability,
    videoMode: existing.videoMode,
    attempts: [...marked.attempts, nextAttempt],
  });
  if (!next) {
    await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    return null;
  }
  const staged = await stageTaskSnapshot(task.id, task.startedAt, serializeExecutionSnapshot(next), next.protocol);
  if (!staged) {
    logEvent("executor", { stage: "snapshot_stage_lost", taskId: task.id });
    return null;
  }
  return next;
}

function markPendingAttemptSkipped(snapshot: ExecutionSnapshot): ExecutionSnapshot {
  const last = snapshot.attempts[snapshot.attempts.length - 1];
  if (!last || last.outcome !== "pending") return snapshot;
  return withAttemptOutcome(snapshot, last.index, "failed");
}

const MULTIPART_BOUNDARY_BYTES = 24;

function newMultipartBoundary(): string {
  return `----Noxrea${randomBytes(MULTIPART_BOUNDARY_BYTES).toString("hex")}`;
}

async function disposeMultipartHandles(handles: ReadonlyMap<string, MultipartFileHandle>): Promise<void> {
  if (handles.size === 0) return;
  await Promise.all([...handles.values()].map((handle) => handle.dispose()));
}

async function resolveSnapshotReferences(
  snapshot: ExecutionSnapshot,
  task: HydratedGenerationTask,
  rawRefs?: Record<RefSourceKey, readonly string[]>,
): Promise<ResolvedTaskReferences> {
  const imagesInput = rawRefs?.refImages ? [...rawRefs.refImages] : task.refImages;
  const videosInput = rawRefs?.refVideos ? [...rawRefs.refVideos] : task.refVideos;
  const audiosInput = rawRefs?.refAudios ? [...rawRefs.refAudios] : task.refAudios;
  const caps = snapshot.capability === "text" ? snapshot.textCapabilities ?? defaultTextCapabilities() : null;
  if (
    caps &&
    !textCapabilitiesSatisfyInput(caps, {
      images: imagesInput.length,
      videos: videosInput.length,
      audios: audiosInput.length,
    })
  ) {
    throw new GenerationFailureError(
      "当前文本模型未开启对应输入能力或素材数量超出限制",
      "generation.model_unavailable",
    );
  }
  try {
    const images = caps
      ? await resolveRefImages(imagesInput, snapshot.refDelivery.image, caps.input.images.maxImageBytes)
      : await resolveRefImages(imagesInput, snapshot.refDelivery.image);
    const videos = caps
      ? await resolveRefVideo(videosInput, snapshot.refDelivery.video, caps.input.videos.maxVideoBytes)
      : await resolveRefVideo(videosInput, snapshot.refDelivery.video);
    const audios = caps
      ? caps.request.audioInput === "input_audio"
        ? await resolveRefAudioInput(audiosInput, caps.input.audios.maxAudioBytes)
        : await resolveRefAudio(audiosInput, snapshot.refDelivery.audio, caps.input.audios.maxAudioBytes)
      : await resolveRefAudio(audiosInput, snapshot.refDelivery.audio);
    return { images, videos, audios };
  } catch (err: unknown) {
    if (err instanceof GenerationFailureError) throw err;
    throw new GenerationFailureError("参考素材读取失败", "generation.reference_unavailable");
  }
}

type AttemptAction =
  | { kind: "done" }
  | { kind: "aborted" }
  | { kind: "async"; nextPollAt: Date }
  | { kind: "switch"; snapshot: ExecutionSnapshot };

function abortAttempt(task: HydratedGenerationTask, stage: string): AttemptAction {
  logEvent("executor", { stage, taskId: task.id });
  return { kind: "aborted" };
}

async function failSubmissionUncertain(task: HydratedGenerationTask, message: string): Promise<AttemptAction> {
  logEvent("executor", {
    level: "warn",
    stage: "submission_uncertain",
    taskId: task.id,
  });
  await safeFailTask(
    task.id,
    { error: message, errorCode: "generation.submission_uncertain" },
    task.startedAt,
  );
  return { kind: "done" };
}

async function acceptAsyncAction(
  task: HydratedGenerationTask,
  upstreamTaskId: string,
): Promise<AttemptAction> {
  if (await isTaskCancelled(task.id)) {
    logEvent("executor", { stage: "accept_skipped_cancelled", taskId: task.id });
    return { kind: "done" };
  }
  const nextPollAt = new Date(
    Date.now() + secondsToMs(getSetting("worker.async_poll_initial_delay_seconds")),
  );
  let persisted = false;
  for (let attempt = 1; attempt <= 3 && !persisted; attempt += 1) {
    let threw = false;
    try {
      persisted = await acceptUpstreamTask(task.id, upstreamTaskId, task.startedAt, nextPollAt);
    } catch (err: unknown) {
      threw = true;
      logEvent("executor", {
        level: "warn",
        stage: "accept_write_failed",
        taskId: task.id,
        attempt,
        error: errText(err),
      });
    }
    if (persisted) break;
    if (!threw) {
      logEvent("executor", { stage: "skipped_accept_write", taskId: task.id });
      return { kind: "done" };
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
  }
  if (!persisted) {
    logEvent("executor", { level: "error", stage: "accept_persist_failed", taskId: task.id });
    await safeFailTask(
      task.id,
      {
        error: "生成已提交上游，但任务状态落库失败，无法继续查询进度；请稍后重试",
        errorCode: "generation.submission_uncertain",
      },
      task.startedAt,
    );
    return { kind: "done" };
  }
  logEvent("executor", {
    stage: "async_accepted",
    taskId: task.id,
    upstreamTaskId,
    nextPollAt: nextPollAt.toISOString(),
  });
  return { kind: "async", nextPollAt };
}

async function switchRouteAfterRejection(
  task: HydratedGenerationTask,
  snapshot: ExecutionSnapshot,
  capability: ChannelCapability,
  lastFailure: { error: string; errorCode?: string },
): Promise<AttemptAction> {
  const last = snapshot.attempts[snapshot.attempts.length - 1];
  const marked = last ? withAttemptOutcome(snapshot, last.index, "rejected") : snapshot;
  const excluded = new Set(marked.attempts.map((attempt) => attempt.routeId));

  let graph: RuntimeCatalogGraph;
  try {
    graph = await loadRuntimeCatalogGraph();
  } catch (err: unknown) {
    // 上游已明确拒绝，不存在重复提交风险；读取最新配置失败时按最后一次明确拒绝收口
    logEvent("executor", {
      level: "warn",
      stage: "fallback_catalog_load_failed",
      taskId: task.id,
      error: errText(err),
    });
    await safeFailTask(
      task.id,
      { error: lastFailure.error, errorCode: lastFailure.errorCode },
      task.startedAt,
    );
    return { kind: "done" };
  }
  const target = findOnlineTarget(graph, task);
  if (!target) {
    await failTask(task, MODEL_UNAVAILABLE_MESSAGE, "generation.model_unavailable", "model_unavailable");
    return { kind: "done" };
  }
  const selection = await selectRouteForOption({
    graph,
    option: target.option,
    capability,
    excludedRouteIds: excluded,
    requiredMediaCounts: requiredMediaCountsOfTask(task, capability),
  });
  if (!selection.route) {
    logEvent("executor", { stage: "fallback_exhausted", taskId: task.id });
    await safeFailTask(
      task.id,
      { error: lastFailure.error, errorCode: lastFailure.errorCode },
      task.startedAt,
    );
    return { kind: "done" };
  }
  const route: ExecutionRouteRecord = selection.route;
  const cm = channelModelById(graph, route.channelModelId);
  if (!cm) {
    await safeFailTask(
      task.id,
      { error: lastFailure.error, errorCode: lastFailure.errorCode },
      task.startedAt,
    );
    return { kind: "done" };
  }
  const nextAttempt: SnapshotAttempt = {
    index: marked.attempts.length,
    routeId: route.id,
    channelModelId: cm.id,
    channelId: cm.channelId,
    outcome: "pending",
  };
  const next = buildExecutionSnapshot({
    graph,
    model: target.model,
    option: target.option,
    route,
    capability,
    videoMode: snapshot.videoMode,
    attempts: [...marked.attempts, nextAttempt],
  });
  if (!next) {
    await safeFailTask(
      task.id,
      { error: lastFailure.error, errorCode: lastFailure.errorCode },
      task.startedAt,
    );
    return { kind: "done" };
  }
  const advanced = await advanceTaskRoute(
    task.id,
    task.startedAt,
    serializeExecutionSnapshot(next),
    next.protocol,
  );
  if (!advanced) {
    logEvent("executor", { stage: "advance_route_lost", taskId: task.id });
    return { kind: "done" };
  }
  logEvent("executor", {
    stage: "route_switched",
    taskId: task.id,
    protocol: next.protocol,
    channelModelId: next.channelModelId,
    routeId: next.route.id,
    attemptIndex: nextAttempt.index,
  });
  return { kind: "switch", snapshot: next };
}

async function interpretResponse(
  task: HydratedGenerationTask,
  snapshot: ExecutionSnapshot,
  response: Response,
  signal: AbortSignal,
): Promise<AttemptAction> {
  const capability = snapshot.capability;
  const attemptIndex = currentAttemptIndexFromSnapshot(snapshot);

  if (!response.ok) {
    const rawErrText = await response.text().catch(() => "");
    const status = response.status;
    const explicitReject = status >= 400 && status < 500 && status !== 408 && status !== 425;
    logEvent("executor", {
      level: "warn",
      stage: "upstream_http_error",
      taskId: task.id,
      status,
      // 上游错误正文可能回显签名 URL 或用户输入，只记录长度，不写入日志
      bodyLength: rawErrText.length,
    });
    if (capability === "text") {
      // LLM 仅记录 JSON 响应（非流式）；非 JSON 错误正文（如 HTML 页）不记录
      let parsedErr: unknown;
      let isJson = true;
      try {
        parsedErr = JSON.parse(rawErrText);
      } catch {
        isJson = false;
      }
      if (isJson) {
        await recordTaskUpstreamResponse({
          taskId: task.id,
          kind: "submit",
          attemptIndex,
          statusCode: status,
          body: parsedErr,
        });
      }
    } else {
      await recordTaskUpstreamResponse({
        taskId: task.id,
        kind: "submit",
        attemptIndex,
        statusCode: status,
        body: parseRawResponseText(rawErrText),
      });
    }
    if (!explicitReject) {
      return failSubmissionUncertain(
        task,
        `上游提交结果不确定（HTTP ${status}），为避免重复提交已放弃重试`,
      );
    }
    const lastFailure = httpUpstreamFailure(status, rawErrText);
    if (isCooldownStatus(status)) {
      await recordRouteCooldown({
        status,
        channelId: snapshot.channelId,
        channelModelId: snapshot.channelModelId,
        retryAfter: response.headers.get("retry-after"),
      });
      return switchRouteAfterRejection(task, snapshot, capability, lastFailure);
    }
    // 其他明确拒绝 4xx（400 / 422 等）：不冷却、不切换，按上游拒绝失败
    await safeFailTask(
      task.id,
      { error: lastFailure.error, errorCode: lastFailure.errorCode },
      task.startedAt,
    );
    return { kind: "done" };
  }

  if (capability === "text") {
    let parsed: Awaited<ReturnType<typeof readChatTaskResponse>>;
    try {
      parsed = await readChatTaskResponse(response);
    } catch {
      return failSubmissionUncertain(task, "上游响应读取失败，提交结果不确定，已放弃重试");
    }
    // 仅完整 JSON（非流式）响应记录正文；SSE 流式 / 非 JSON 文本不捕获
    if (parsed.format === "json") {
      await recordTaskUpstreamResponse({
        taskId: task.id,
        kind: "submit",
        attemptIndex,
        statusCode: response.status,
        body: parsed.data,
      });
    }
    if (parsed.text) {
      const finalized = await safeCompleteTask(
        task.id,
        { resultText: parsed.text },
        task.startedAt,
      );
      if (!finalized) return { kind: "done" };
      logEvent("executor", {
        banner: true,
        bannerAtEnd: true,
        bannerTitle: "生成结束，任务已完成",
        stage: "completed",
        taskId: task.id,
        textLen: parsed.text.length,
      });
      return { kind: "done" };
    }
    const failure = noUpstreamResult(parsed.data, "Upstream returned no text");
    await safeFailTask(
      task.id,
      { error: failure.error, errorCode: failure.errorCode },
      task.startedAt,
    );
    return { kind: "done" };
  }

  let data: unknown;
  let rawText: string;
  try {
    rawText = await response.text();
  } catch {
    return failSubmissionUncertain(task, "上游响应解析失败，提交结果不确定，已放弃重试");
  }
  try {
    data = JSON.parse(rawText);
  } catch {
    await recordTaskUpstreamResponse({
      taskId: task.id,
      kind: "submit",
      attemptIndex,
      statusCode: response.status,
      body: parseRawResponseText(rawText),
    });
    return failSubmissionUncertain(task, "上游响应解析失败，提交结果不确定，已放弃重试");
  }
  await recordTaskUpstreamResponse({
    taskId: task.id,
    kind: "submit",
    attemptIndex,
    statusCode: response.status,
    body: data,
  });
  const sync = parseSyncResult(snapshot, data);
  if (sync.urls.length > 0) {
    logEvent("executor", {
      banner: true,
      bannerTitle: "已获取生成结果",
      stage: "sync_completed",
      taskId: task.id,
      urls: sync.urls.length,
    });
    await beginTaskDownloadBestEffort(task.id, task.startedAt, sync.urls);
    await finalizeGeneratedResult({
      taskId: task.id,
      userId: task.userId,
      startedAt: task.startedAt,
      urls: sync.urls,
      logLabel: "Failed to download result",
      logChannel: "executor",
      signal,
    });
    return { kind: "done" };
  }
  const upstreamTaskId = extractUpstreamTaskId(snapshot, data);
  if (upstreamTaskId) return acceptAsyncAction(task, upstreamTaskId);

  const failure = noUpstreamResult(data, "Upstream returned neither result nor task_id");
  logEvent("executor", {
    level: "warn",
    stage: "upstream_no_result",
    taskId: task.id,
    upstreamMessage: extractUpstreamMessage(data).slice(0, 200),
  });
  await safeFailTask(
    task.id,
    { error: failure.error, errorCode: failure.errorCode },
    task.startedAt,
  );
  return { kind: "done" };
}

async function runAttempt(
  task: HydratedGenerationTask,
  snapshot: ExecutionSnapshot,
  signal: AbortSignal,
): Promise<AttemptAction> {
  if (signal.aborted) return abortAttempt(task, "attempt_aborted");

  const hasRefImages = task.refImages.length > 0;
  const fileSources = multipartFileSources(
    snapshot.protocol,
    snapshot.capability,
    snapshot.executionConfig,
    hasRefImages,
    snapshot.videoMode,
  );
  const fileRefs: Record<RefSourceKey, readonly string[]> = {
    refImages: task.refImages,
    refVideos: task.refVideos,
    refAudios: task.refAudios,
  };

  // 1. 解析参考素材（文件类不按 refDelivery 解析；失败不切换后备）
  let refs: ResolvedTaskReferences;
  try {
    if (fileSources.size > 0) {
      const textRefs: Record<RefSourceKey, readonly string[]> = {
        refImages: fileSources.has("refImages") ? [] : task.refImages,
        refVideos: fileSources.has("refVideos") ? [] : task.refVideos,
        refAudios: fileSources.has("refAudios") ? [] : task.refAudios,
      };
      refs = await resolveSnapshotReferences(snapshot, task, textRefs);
      // 文件类素材在源数组中保留原始长度与下标占位，Part 计划索引直接对应原始素材
      const targetKey = { refImages: "images", refVideos: "videos", refAudios: "audios" } as const;
      for (const source of fileSources) {
        refs[targetKey[source]] = fileRefs[source].map(() => "");
      }
    } else {
      refs = await resolveSnapshotReferences(snapshot, task);
    }
  } catch (err: unknown) {
    if (signal.aborted) return abortAttempt(task, "reference_aborted");
    if (err instanceof GenerationFailureError) {
      await failTask(task, err.message, err.errorCode, "reference_unavailable");
    } else {
      await failTask(task, "参考素材读取失败", "generation.reference_unavailable", "reference_unavailable");
    }
    return { kind: "done" };
  }
  if (signal.aborted) return abortAttempt(task, "reference_aborted");

  // 2. 构建上游请求体与生成端点
  let request: ReturnType<typeof buildTaskUpstreamRequest>;
  try {
    request = buildTaskUpstreamRequest(snapshot, {
      prompt: task.prompt,
      config: task.config,
      refs,
      thinkingLevel: task.thinkingLevel,
    });
  } catch (err: unknown) {
    if (err instanceof GenerationFailureError) {
      await failTask(task, err.message, err.errorCode, err.errorCode ?? "request_build_failed");
    } else {
      logEvent("executor", { level: "warn", stage: "request_build_failed", taskId: task.id });
      await failTask(task, "上游请求构建失败", "generation.endpoint_missing", "request_build_failed");
    }
    return { kind: "done" };
  }
  if (signal.aborted) return abortAttempt(task, "request_build_aborted");

  if (snapshot.capability === "text") {
    const caps = snapshot.textCapabilities ?? defaultTextCapabilities();
    const estimatedInput = estimateTextRequestBodyTokens(request.body, caps);
    if (estimatedInput > textInputBudget(caps.limits)) {
      await failTask(task, "文本输入超出模型上下文预算", "generation.context_exceeded", "context_exceeded");
      return { kind: "done" };
    }
  }

  // 端点有效格式为 multipart 即走 multipart，即使没有文件类映射（文本类映射按文本 Part 发送）
  const multipart = request.format === "multipart";

  // 3. 按实际 Part 计划在提交闸门前按顺序打开文件类引用（未进入计划的素材不预检、不打开）
  const fileHandles = new Map<string, MultipartFileHandle>();
  if (multipart) {
    try {
      for (const part of request.parts) {
        if (part.type !== "file") continue;
        const key = `${part.source}:${part.index}`;
        if (fileHandles.has(key)) continue;
        if (signal.aborted) break;
        const rawValue: unknown = fileRefs[part.source][part.index];
        if (typeof rawValue !== "string") throw new Error("Missing multipart file reference");
        const handle = await openMultipartFileHandle(part.source, part.index, rawValue, { signal });
        fileHandles.set(key, handle);
      }
    } catch (err: unknown) {
      await disposeMultipartHandles(fileHandles);
      if (signal.aborted) return abortAttempt(task, "reference_aborted");
      if (err instanceof GenerationFailureError) {
        await failTask(task, err.message, err.errorCode, "reference_unavailable");
      } else {
        await failTask(task, "参考素材读取失败", "generation.reference_unavailable", "reference_unavailable");
      }
      return { kind: "done" };
    }
    if (signal.aborted) {
      await disposeMultipartHandles(fileHandles);
      return abortAttempt(task, "reference_aborted");
    }
  }

  // 4. 出站准备（SSRF 校验与代理 dispatcher 均在闸门前完成）
  const contentType = multipart
    ? `multipart/form-data; boundary=${newMultipartBoundary()}`
    : "application/json";
  const headers = buildChannelRequestHeaders(snapshot.channel, { extra: { "Content-Type": contentType } });
  let dispatcher: ReturnType<typeof createChannelDispatcher>;
  try {
    await validateChannelTarget(request.url);
    if (signal.aborted) {
      await disposeMultipartHandles(fileHandles);
      return abortAttempt(task, "outbound_validate_aborted");
    }
    dispatcher = createChannelDispatcher(snapshot.channel.proxyUrl);
  } catch (err: unknown) {
    await disposeMultipartHandles(fileHandles);
    if (signal.aborted) return abortAttempt(task, "outbound_validate_aborted");
    if (err instanceof OutboundError && err.code === "ssrf_blocked") {
      await failTask(task, "上游地址被 SSRF 防护拦截", "generation.ssrf_blocked", "ssrf_blocked");
    } else {
      await failTask(task, "渠道连接配置无效", "generation.network_error", "outbound_invalid");
    }
    return { kind: "done" };
  }
  if (signal.aborted) {
    await disposeMultipartHandles(fileHandles);
    await dispatcher.close();
    return abortAttempt(task, "outbound_prepare_aborted");
  }

  // 5. 提交闸门：紧贴 fetch 之前，之后不再有异步前置调用。
  // 请求记录在事务前构造（脱敏纯函数不抛错），并与闸门更新同事务写入。
  const attemptIndex = snapshot.attempts[snapshot.attempts.length - 1]?.index ?? 0;
  const logCaptureError = (error: unknown): void => {
    logEvent("executor", {
      level: "warn",
      stage: "upstream_request_capture_failed",
      taskId: task.id,
      attemptIndex,
      errorName: error instanceof Error ? error.name : "unknown",
    });
  };
  let upstreamRequest: CapturedUpstreamRequestRecord;
  try {
    upstreamRequest = buildTaskUpstreamRequestRecord({
      attemptIndex,
      method: UPSTREAM_SUBMIT_METHOD,
      url: request.url,
      body: multipart ? request.parts : request.body,
      taskRefs: {
        images: task.refImages,
        videos: task.refVideos,
        audios: task.refAudios,
      },
      resolvedRefs: {
        images: refs.images,
        videos: refs.videos,
        audios: refs.audios.map((item) =>
          typeof item === "string" ? item : `data:audio/${item.format};base64,${item.data}`,
        ),
      },
      refDelivery: snapshot.refDelivery,
      ...(multipart
        ? {
          multipartFileParts: request.parts
            .filter((part) => part.type === "file")
            .map((part) => {
              const handle = fileHandles.get(`${part.source}:${part.index}`);
              return {
                name: part.name,
                filename: handle?.filename ?? "",
                contentType: handle?.contentType ?? "application/octet-stream",
                source: handle?.captureSource ?? "[data-url omitted]",
              };
            }),
        }
        : {}),
      onCaptureError: logCaptureError,
    });
  } catch (error: unknown) {
    // 脱敏模块自身已保证不抛错；此处兜底任何未预期异常，绝不阻断提交链路
    logCaptureError(error);
    upstreamRequest = buildFallbackUpstreamRequestRecord({
      attemptIndex,
      method: UPSTREAM_SUBMIT_METHOD,
      url: request.url,
    });
  }
  if (signal.aborted) {
    await disposeMultipartHandles(fileHandles);
    await dispatcher.close();
    return abortAttempt(task, "submission_aborted");
  }
  let gated: boolean;
  try {
    gated = await takeSubmissionGate(task.id, task.startedAt, upstreamRequest);
  } catch (err: unknown) {
    await disposeMultipartHandles(fileHandles);
    await dispatcher.close();
    throw err;
  }
  if (!gated) {
    await disposeMultipartHandles(fileHandles);
    await dispatcher.close();
    logEvent("executor", { stage: "submission_gate_rejected", taskId: task.id });
    return { kind: "done" };
  }
  if (signal.aborted) {
    // 闸门已占但 fetch 尚未发起：上游确定未收到请求，回退闸门保持可重提。
    let released = false;
    try {
      released = await releaseUnsentSubmission(task.id, task.startedAt, attemptIndex);
    } catch (err: unknown) {
      logEvent("executor", {
        level: "error",
        stage: "submission_release_failed",
        taskId: task.id,
        errorName: err instanceof Error ? err.name : "unknown",
      });
    }
    await disposeMultipartHandles(fileHandles);
    await dispatcher.close();
    return abortAttempt(task, released ? "submission_aborted_unsent" : "submission_abort_release_lost");
  }

  let requestBody: ReturnType<typeof createMultipartRequestBody> | null = null;
  try {
    if (multipart) requestBody = createMultipartRequestBody(request.parts, fileHandles, contentType);
    let response: Response;
    try {
      response = await fetchChannel({
        url: request.url,
        method: UPSTREAM_SUBMIT_METHOD,
        headers,
        ...(requestBody ? { requestBody } : { body: request.body }),
        dispatcher: dispatcher.dispatcher,
        timeoutMs: getWorkerApiTimeout(),
        signal,
      });
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : "unknown";
      logEvent("executor", {
        level: "warn",
        stage: "submit_fetch_failed",
        taskId: task.id,
        errorName: name,
      });
      return failSubmissionUncertain(
        task,
        "上游提交结果不确定（网络异常或超时），为避免重复提交已放弃重试",
      );
    }

    try {
      return await interpretResponse(task, snapshot, response, signal);
    } catch (err: unknown) {
      // 响应处理期间出现意外错误：请求可能已在上游受理，按结果不确定收口
      logEvent("executor", {
        level: "error",
        stage: "response_interpret_failed",
        taskId: task.id,
        errorName: err instanceof Error ? err.name : "unknown",
      });
      return failSubmissionUncertain(task, "上游提交结果不确定，为避免重复提交已放弃重试");
    }
  } finally {
    try {
      if (requestBody) await requestBody.dispose();
      else await disposeMultipartHandles(fileHandles);
    } finally {
      await dispatcher.close();
    }
  }
}

export async function executePlatformSubmission(
  task: HydratedGenerationTask,
  signal: AbortSignal,
  deferCtx: TickDeferContext,
): Promise<void> {
  if (!task.optionId) {
    await failTask(task, LEGACY_TASK_MESSAGE, "generation.legacy_task_unsupported", "legacy_task_unsupported");
    return;
  }
  if (signal.aborted) return;

  const parsed = parseExecutionSnapshotResult(task.executionSnapshot);
  let current: ExecutionSnapshot | null;
  if (task.executionSnapshot && !parsed.ok) {
    if (parsed.reason === "legacy_missing_param_schema") {
      await failTask(task, LEGACY_TASK_MESSAGE, "generation.legacy_task_unsupported", "legacy_task_unsupported");
    } else {
      await failTask(task, SNAPSHOT_INVALID_MESSAGE);
    }
    return;
  }
  if (parsed.ok) {
    current = await resumeSnapshot(task, parsed.snapshot);
  } else {
    current = await prepareFreshSnapshot(task);
  }
  if (!current || signal.aborted) return;

  for (;;) {
    const action = await runAttempt(task, current, signal);
    if (action.kind === "done" || action.kind === "aborted") return;
    if (action.kind === "switch") {
      current = action.snapshot;
      continue;
    }
    // 异步受理：原位延迟调度首 tick（DelayedError 由处理器传播）
    await deferActiveTickOrThrow(deferCtx, task.id, action.nextPollAt);
    return;
  }
}

/** 供旧任务在 handler 直接收口时复用（避免重复文案） */
export async function failLegacyTask(task: HydratedGenerationTask): Promise<void> {
  await failTask(task, LEGACY_TASK_MESSAGE, "generation.legacy_task_unsupported", "legacy_task_unsupported");
}
