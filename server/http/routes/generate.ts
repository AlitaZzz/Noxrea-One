/**
 * 生成任务路由。
 * 处理生成任务的创建、查询、取消与结果回传等接口。
 */
import { Hono } from "hono";
import { z } from "zod";
import { INVALID_JSON, readJsonBody } from "@server/http/json-body";
import { authenticateRequest } from "@server/http/middleware/auth";
import { taskCreateSchema } from "@server/schemas/task";
import { createTask, getTask, getTaskTerminalByIds } from "@server/crud/task";
import {
  TASK_STATUS_BATCH_LIMIT,
  isTerminalTaskStatus,
} from "@leosa/shared";
import { cancelTask, toTerminalState } from "@server/services/tasks/terminal";
import type { TerminalTaskState } from "@server/services/tasks/terminal-state";
import { getProvider } from "@server/crud/model-config";
import { normalizeCapability } from "@leosa/shared/model-config";
import { getAllowedFields, hostFromBaseUrl, resolveMatchedHost } from "@server/services/model-config";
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

/** 生成任务业务参数字段的统一校验器（与顶层 taskCreateSchema 同源，config 不得绕过） */
const taskFieldSchemas = new Map<string, z.ZodTypeAny>(
  Object.entries(taskCreateSchema.shape),
);
/** 不属于业务参数 config 的内部/独立列字段：禁止 config 透传覆盖 */
const NON_CONFIG_FIELDS = new Set([
  "type",
  "model",
  "providerId",
  "config",
  "nodeId",
  "refImages",
  "refAudios",
  "refVideos",
]);

/**
 * 终态回填 payload 的统一映射：SSE 快照、SSE 推送与 batch-status 对账三处共用，
 * 保证同一任务的字段形状不会随入口漂移。
 * resultUrls 为 key 派生的访问 URL（渲染用）；resultKeys 为存储 key 原值，
 * 前端节点 data.src 等持久化字段写 key（specs/storage/storage-reference-key-unification.md）。
 * 产物大小由服务端 stat 落盘文件直接给出（与 key 逐位对齐，缺失/探测失败为 null），
 * 前端据此回填节点 data.fileSize，无需二次探测。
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
    prompt: state.prompt,
    config: state.config || undefined,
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

  const parsed = taskCreateSchema.safeParse(body);
  if (!parsed.success) {
    return failCode(422, "common.invalid_request");
  }

  const data = parsed.data;

  // 入口阶段日志：收到生成请求（对标外部服务的"收到直连参数转译请求"）
  // 原样回显前端传来的全部字段与值，便于核对请求入参
  logEvent("http.generate", {
    banner: true,
    bannerTitle: "收到生成请求",
    stage: "received",
    payload: data,
  });

  // 模态：以 type 为准，并归一化 text → llm
  const capability = normalizeCapability(data.type ?? "image");
  const model = data.model ?? "";

  if (!data.providerId) {
    return failCode(400, "generate.provider_id_required");
  }
  const provider = await getProvider(data.providerId, auth.user.id);
  if (!provider) {
    return failCode(400, "generate.provider_not_found");
  }
  if (!provider.protocol) {
    return failCode(400, "generate.provider_protocol_missing");
  }
  const providerProtocol = provider.protocol;

  const resolvedHost = resolveMatchedHost(provider.baseUrl);
  logEvent("http.generate", {
    stage: "vendor-resolve",
    providerId: provider.id,
    protocol: providerProtocol,
    baseUrl: provider.baseUrl,
    resolvedHost,
    matchedVendor: resolvedHost !== "_default",
  });
  const allowedFields = getAllowedFields(hostFromBaseUrl(provider.baseUrl), model, capability);

  // config 白名单构建：内部字段固定注入，业务字段仅放行 allowedFields 内的键。
  // 顶层业务字段与 data.config 同名字段统一按 taskCreateSchema 对应字段校验器校验：
  // 顶层已校验值优先，config 仅补齐缺失字段，不能绕过类型/范围或覆盖内部字段。
  const config: Record<string, unknown> = {};
  if (data.providerId) config.providerId = data.providerId;
  if (data.model) config.model = data.model;

  const allowedSet = new Set(allowedFields);
  const topLevel = data as Record<string, unknown>;
  const rawConfig = data.config ?? {};
  for (const key of allowedSet) {
    if (NON_CONFIG_FIELDS.has(key)) continue;
    const fieldSchema = taskFieldSchemas.get(key);
    if (!fieldSchema) continue;

    const candidate = topLevel[key] !== undefined ? topLevel[key] : rawConfig[key];
    if (candidate === undefined || candidate === null) continue;
    const fieldParsed = fieldSchema.safeParse(candidate);
    if (!fieldParsed.success) {
      return failCode(422, "common.invalid_request");
    }
    config[key] = fieldParsed.data;
  }

  const prompt = data.prompt ?? (typeof config.prompt === "string" ? config.prompt : "");

  // 存储配额二元门槛（specs/storage/storage-user-quota.md 规则 3）：生成结果产出大小不可预知，
  // 提交时按「配额启用且已无余量」拒绝；不限量配置下永不触发
  const quotaGate = await findQuotaGateViolation(auth.user.id);
  if (quotaGate) return failCode(409, "generate.quota_exceeded", quotaGate);

  const task = await createTask({
    userId: auth.user.id,
    type: capability,
    // 协议单源：恒取 provider.protocol，客户端不再可覆写（堵请求形态漂移）
    protocol: providerProtocol ?? undefined,
    model: data.model ?? undefined,
    prompt,
    config,
    refImages: data.refImages,
    refAudios: data.refAudios,
    refVideos: data.refVideos,
    nodeId: data.nodeId ?? "",
  });

  // 派发最终一致（规则 7）：入队失败不回滚不 503——行留 DB（pending），
  // 由对账清扫按心跳逾期重激活自愈。用户侧任务始终创建成功
  await reactivateBestEffort(task.id, { channel: "http.generate", stage: "enqueue_failed" });

  // 对外契约只暴露任务 ID；内部队列字段（submissionState / startedAt / nextPollAt /
  // asyncPollAttempts 等）不是客户端契约，不得随整行响应泄露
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

  // 本地终态已落库：best-effort 取消上游（协议未声明取消能力或失败只记日志）
  await cancelUpstreamTask({
    taskId: task.id,
    userId: task.userId,
    upstreamTaskId: task.upstreamTaskId,
    protocol: task.protocol,
    capability: task.type,
    model: task.model,
    providerId: (task.config as Record<string, unknown> | null)?.providerId,
  });

  // 队列侧：waiting/delayed job 尽力移除（规则 6）；active 不动，handler 读到
  // 终态 no-op 兜底。内部自带 try/catch，失败仅记日志
  await cancelQueuedTask(taskId);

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
