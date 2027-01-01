/**
 * 生成任务路由（specs/platform/admin-channels-models.md 规则 13/14/15）。
 * 创建任务校验基础字段 → 目录提交目标与参数/视频模式/素材；查询、取消、batch-status
 * 与 SSE 对用户保持既有字段形状，config 仅返回用户参数（不含快照/渠道/凭据）。
 */
import { Hono } from "hono";
import { z } from "zod";
import { INVALID_JSON, readJsonBody } from "@server/http/json-body";
import { authenticateRequest } from "@server/http/middleware/auth";
import { generateTaskSchema } from "@server/schemas/generate-task";
import { createTask, getTask, getTaskTerminalByIds } from "@server/crud/task";
import {
  TASK_STATUS_BATCH_LIMIT,
  isTerminalTaskStatus,
} from "@leosa/shared";
import { isGenerationDownloadRetryErrorCode } from "@leosa/shared/admin";
import { cancelTask, toTerminalState } from "@server/services/tasks/terminal";
import { retryDownloadTask } from "@server/services/tasks/download-retry";
import type { TerminalTaskState } from "@server/services/tasks/terminal-state";
import { validateGenerateSubmission } from "@server/services/platform/submission";
import { publicTaskConfig } from "@server/utils/task-config";
import { taskWatcher } from "@server/services/tasks/watcher";
import { cancelUpstreamTask } from "@server/services/tasks/upstream-cancel";
import { reactivateBestEffort, cancelQueuedTask } from "@server/services/worker/queue";
import { createSseResponse } from "@server/http/sse";
import { logEvent } from "@server/core/logger/utils";
import { ok, failCode } from "@server/core/response";
import { failRateLimited } from "@server/http/rate-limited";
import { buildFileUrl, getStorageBackend } from "@server/services/storage/service";
import { findQuotaGateViolation } from "@server/services/storage/quota";
import { checkGenerateRateLimit } from "@server/core/ratelimit";

const router = new Hono();

/**
 * 终态回填 payload 的统一映射：SSE 快照、SSE 推送与 batch-status 对账三处共用，
 * 保证同一任务的字段形状不会随入口漂移。config 只暴露用户参数。
 */
async function toTaskPayload(state: TerminalTaskState) {
  const resultSizes = state.resultUrls
    ? await Promise.all(
        state.resultUrls.map(async (key) => {
          try {
            return (await getStorageBackend().stat(key))?.size ?? null;
          } catch {
            // 单个产物 stat 失败（对象丢失/存储瞬时故障）不拖垮整批对账与 SSE
            return null;
          }
        }),
      )
    : undefined;
  return {
    taskId: state.taskId,
    status: state.status,
    resultKeys: state.resultUrls,
    resultUrls: state.resultUrls?.map(buildFileUrl),
    resultSizes,
    resultText: state.resultText,
    error: state.error,
    errorCode: state.errorCode,
    canRetryDownload: state.canRetryDownload === true,
    prompt: state.prompt,
    config: publicTaskConfig(state.config) ?? {},
  };
}

router.post("/api/generate/task", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  // 按用户限流：每个任务都占用 worker 与上游配额，默认单用户 20 次/分钟（rate_limit.*）
  const generateCheck = await checkGenerateRateLimit(auth.user.id);
  if (!generateCheck.allowed) {
    return failRateLimited("common.rate_limited", generateCheck.retryAfterSeconds);
  }

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");

  const parsed = generateTaskSchema.safeParse(body);
  if (!parsed.success) {
    return failCode(422, "common.invalid_request");
  }
  const data = parsed.data;

  logEvent("http.generate", {
    banner: true,
    bannerTitle: "收到生成请求",
    stage: "received",
    type: data.type,
    model: data.model,
    optionId: data.optionId,
    paramKeys: Object.keys(data.params ?? {}),
    refImageCount: data.refImages?.length ?? 0,
    refAudioCount: data.refAudios?.length ?? 0,
    refVideoCount: data.refVideos?.length ?? 0,
  });

  const validated = await validateGenerateSubmission(data);
  if (!validated.ok) {
    logEvent("http.generate", {
      level: "warn",
      stage: "rejected",
      errorCode: validated.errorCode,
      model: data.model,
      optionId: data.optionId,
      type: data.type,
    });
    return failCode(validated.status, validated.errorCode);
  }

  // 存储配额二元门槛（specs/storage/storage-user-quota.md 规则 3）：生成结果产出大小不可预知，
  // 提交时按「配额启用且已无余量」拒绝；不限量配置下永不触发
  const quotaGate = await findQuotaGateViolation(auth.user.id);
  if (quotaGate) return failCode(409, "generate.quota_exceeded", quotaGate);

  const task = await createTask({
    userId: auth.user.id,
    type: data.type,
    model: validated.modelCode,
    optionId: validated.optionId,
    prompt: validated.prompt,
    config: validated.config,
    thinkingLevel: validated.thinkingLevel,
    refImages: data.refImages,
    refAudios: data.refAudios,
    refVideos: data.refVideos,
    nodeId: data.nodeId ?? "",
  });

  // 派发最终一致（规则 7）：入队失败不回滚不 503——行留 DB（pending），
  // 由对账清扫按心跳逾期重激活自愈。用户侧任务始终创建成功
  await reactivateBestEffort(task.id, { channel: "http.generate", stage: "enqueue_failed" });

  // 对外契约只暴露任务 ID；内部队列字段不是客户端契约，不得随整行响应泄露
  return c.json(ok({ id: task.id }));
});

// POST|DELETE /api/generate/task/:id/cancel
router.on(["POST", "DELETE"], "/api/generate/task/:id/cancel", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const taskId = c.req.param("id");

  const task = await getTask(taskId);
  if (!task) return failCode(404, "generate.task_not_found");
  if (task.userId !== auth.user.id) return failCode(403, "common.forbidden");

  if (isTerminalTaskStatus(task.status)) {
    return failCode(400, "generate.task_already_finished");
  }

  // 守卫拒绝 = 检查与写入之间任务已终态（如恰好完成），不能谎报 cancelled
  const cancelled = await cancelTask(taskId);
  if (!cancelled) return failCode(400, "generate.task_already_finished");

  // 本地终态已落库：best-effort 取消上游（当前 live 协议均无取消能力，仅记录跳过原因）
  await cancelUpstreamTask({
    taskId: task.id,
    upstreamTaskId: task.upstreamTaskId,
  });

  // 队列侧：waiting/delayed job 尽力移除（规则 6）；active 不动，handler 读到
  // 终态 no-op 兜底。内部自带 try/catch，失败仅记日志
  await cancelQueuedTask(taskId);

  return c.json(ok(null));
});

// POST /api/generate/task/:id/retry-download
// 下载失败任务重试：仅重新下载已保存的上游结果链接，不重新提交上游（specs/platform/generation-download-recovery.md 规则 5）
router.post("/api/generate/task/:id/retry-download", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const taskId = c.req.param("id");

  const task = await getTask(taskId);
  if (!task) return failCode(404, "generate.task_not_found");
  if (task.userId !== auth.user.id) return failCode(403, "common.forbidden");

  if (
    task.status !== "failed" ||
    !isGenerationDownloadRetryErrorCode(task.errorCode) ||
    task.upstreamResultUrls.length === 0
  ) {
    return failCode(400, "generate.task_not_retryable");
  }

  const retried = await retryDownloadTask(taskId);
  if (!retried) return failCode(400, "generate.task_not_retryable");

  logEvent("http.generate", { stage: "retry_download", taskId: task.id });

  return c.json(ok(null));
});

const batchStatusBodySchema = z.object({
  ids: z.array(z.string().min(1)).max(TASK_STATUS_BATCH_LIMIT),
});

// POST /api/generate/tasks/batch-status
// 前端对账兜底：SSE 推送丢失（连接死亡 / token 过期）时，
// 页面重新可见或网络恢复时批量查询生成中任务的真实状态
router.post("/api/generate/tasks/batch-status", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");

  const parsed = batchStatusBodySchema.safeParse(body);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  const ids = parsed.data.ids;
  if (ids.length === 0) return c.json(ok([]));

  // 归属过滤下推 SQL：只查当前用户的终态行，非本人/非终态行不再拉取+反序列化后丢弃
  const tasks = await getTaskTerminalByIds(ids, { userId: auth.user.id });

  return c.json(ok(await Promise.all(tasks.map((t) => toTaskPayload(toTerminalState(t))))));
});

// GET /api/generate/task/:id/stream (SSE)
router.get("/api/generate/task/:id/stream", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const taskId = c.req.param("id");

  // 校验任务存在且归属
  const task = await getTask(taskId);
  if (!task) return failCode(404, "generate.task_not_found");
  if (task.userId !== auth.user.id) return failCode(403, "common.forbidden");

  // 如果已经是终态，直接返回一次性快照（走 createSseResponse 保证响应头一致）
  if (isTerminalTaskStatus(task.status)) {
    const snapshot = { type: "status", ...(await toTaskPayload(toTerminalState(task))) };
    return createSseResponse(request, async ({ emit }) => {
      emit("status", snapshot);
    });
  }

  return createSseResponse(request, async ({ emit, signal }) => {
    // watch() 只在请求中止或 watcher 被 dispose 时 resolve null，而 dispose 不中止
    // signal——不加计数的话，立即重订阅会构成零退避忙循环把 CPU 打满
    let nullResolves = 0;
    while (!signal.aborted) {
      const state = await taskWatcher.watch(taskId, signal);
      if (signal.aborted) return;
      if (!state) {
        if (++nullResolves >= 3) return;
        continue;
      }
      nullResolves = 0;

      const payload = { type: "status", ...(await toTaskPayload(state)) };
      emit("status", payload);

      // 终态：推完即关流
      if (isTerminalTaskStatus(payload.status)) return;
    }
  });
});

export { router };
