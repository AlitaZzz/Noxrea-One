/**
 * 生成任务路由测试（specs/platform/admin-channels-models.md 规则 13/14/18）：
 * 请求体严格校验、提交服务结果映射（model_unavailable / invalid_params / quota_exceeded）、
 * 任务创建字段与派发、响应仅暴露任务 ID；取消透传执行快照做上游 best-effort 取消；
 * batch-status 既有契约保持；旧 provider/protocol/config 字段不再被接受。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  createTask: vi.fn(),
  getTask: vi.fn(),
  cancelTask: vi.fn(),
  retryDownloadTask: vi.fn(),
  getTaskTerminalByIds: vi.fn(),
  toTerminalState: vi.fn(),
  validateGenerateSubmission: vi.fn(),
  cancelUpstreamTask: vi.fn(),
  stat: vi.fn(),
  taskWatcher: {},
  quotaGate: vi.fn(),
  checkGenerateRateLimit: vi.fn(),
  reactivateBestEffort: vi.fn(),
  cancelQueuedTask: vi.fn(),
  createSseResponse: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@server/crud/task", () => ({
  createTask: mocks.createTask,
  getTask: mocks.getTask,
  getTaskTerminalByIds: mocks.getTaskTerminalByIds,
}));
vi.mock("@server/services/tasks/terminal", () => ({
  cancelTask: mocks.cancelTask,
  toTerminalState: mocks.toTerminalState,
}));
vi.mock("@server/services/tasks/download-retry", () => ({
  retryDownloadTask: mocks.retryDownloadTask,
}));
vi.mock("@server/services/platform/submission", () => ({
  validateGenerateSubmission: mocks.validateGenerateSubmission,
}));
vi.mock("@server/services/tasks/upstream-cancel", () => ({
  cancelUpstreamTask: mocks.cancelUpstreamTask,
}));
vi.mock("@server/services/tasks/watcher", () => ({
  taskWatcher: mocks.taskWatcher,
}));
vi.mock("@server/http/sse", () => ({
  createSseResponse: mocks.createSseResponse,
}));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: vi.fn(),
  errText: vi.fn(),
}));
vi.mock("@server/services/storage/service", () => ({
  buildFileUrl: vi.fn((key: string) => `/api/files/${key}`),
  getStorageBackend: () => ({ stat: mocks.stat }),
}));
vi.mock("@server/services/storage/quota", () => ({
  findQuotaGateViolation: mocks.quotaGate,
}));
vi.mock("@server/core/ratelimit", () => ({
  checkGenerateRateLimit: mocks.checkGenerateRateLimit,
}));
vi.mock("@server/services/worker/queue", () => ({
  reactivateBestEffort: mocks.reactivateBestEffort,
  cancelQueuedTask: mocks.cancelQueuedTask,
}));

import { router } from "@server/http/routes/generate";
import { jsonBodyLimit } from "@server/http/middleware/body-limit";
import { Hono } from "hono";

// 与 app.ts 的装配一致：生成任务走 1MB JSON 上限
const app = new Hono();
app.use("/api/generate/*", jsonBodyLimit(1024 * 1024));
app.route("/", router);

const VALIDATED = {
  ok: true as const,
  modelCode: "image-model",
  optionId: "opt-image",
  prompt: "",
  config: { quality: "auto", ratio: "9:16" },
};

const postTask = (body: unknown) =>
  app.request("/api/generate/task", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stat.mockReset();
  mocks.stat.mockResolvedValue(null);
  mocks.toTerminalState.mockReset();
  mocks.authenticateRequest.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
  mocks.checkGenerateRateLimit.mockResolvedValue({ allowed: true });
  mocks.validateGenerateSubmission.mockResolvedValue(VALIDATED);
  mocks.createTask.mockResolvedValue({ id: "task-1" });
  mocks.quotaGate.mockResolvedValue(null);
  mocks.reactivateBestEffort.mockResolvedValue("added");
  mocks.cancelQueuedTask.mockResolvedValue(undefined);
  mocks.cancelUpstreamTask.mockResolvedValue(undefined);
  mocks.retryDownloadTask.mockResolvedValue(true);
});

describe("生成任务请求体限制", () => {
  it("无 Content-Length 的流式请求按实际大小拒绝超过 1MB 的载荷", async () => {
    const response = await app.request("/api/generate/task", {
      method: "POST",
      body: "x".repeat(1024 * 1024 + 1),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: "common.body_too_large" });
    expect(mocks.authenticateRequest).not.toHaveBeenCalled();
  });
});

describe("创建任务入参校验（规则 13）", () => {
  it.each([
    ["type 非枚举值（audio 生成未开放）", { type: "audio", model: "m", optionId: "o" }],
    ["缺少 type", { model: "m", optionId: "o" }],
    ["缺少 model", { type: "image", optionId: "o" }],
    ["缺少 optionId", { type: "image", model: "m" }],
    ["空 model", { type: "image", model: "", optionId: "o" }],
    ["空 optionId", { type: "image", model: "m", optionId: "" }],
    ["model 非字符串", { type: "image", model: 1, optionId: "o" }],
    ["params 非对象", { type: "image", model: "m", optionId: "o", params: [] }],
    ["videoMode 非字符串", { type: "video", model: "m", optionId: "o", videoMode: 1 }],
    ["refImages 非数组", { type: "image", model: "m", optionId: "o", refImages: "x" }],
    ["未知顶层字段 protocol", { type: "image", model: "m", optionId: "o", protocol: "ark" }],
    ["未知顶层字段 providerId", { type: "image", model: "m", optionId: "o", providerId: 7 }],
    ["未知顶层字段 config", { type: "image", model: "m", optionId: "o", config: {} }],
  ])("%s → 422 common.invalid_request，不校验目录不创建任务", async (_label, body) => {
    const response = await postTask(body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "common.invalid_request" });
    expect(mocks.validateGenerateSubmission).not.toHaveBeenCalled();
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("非法 JSON 返回 400 common.invalid_json", async () => {
    const response = await app.request("/api/generate/task", {
      method: "POST",
      body: "{not-json",
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "common.invalid_json" });
  });

  it("提交服务返回 model_unavailable → 400，不检查配额不创建任务", async () => {
    mocks.validateGenerateSubmission.mockResolvedValueOnce({
      ok: false,
      status: 400,
      errorCode: "generate.model_unavailable",
    });

    const response = await postTask({ type: "image", model: "missing", optionId: "o" });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "generate.model_unavailable" });
    expect(mocks.quotaGate).not.toHaveBeenCalled();
    expect(mocks.createTask).not.toHaveBeenCalled();
    expect(mocks.reactivateBestEffort).not.toHaveBeenCalled();
  });

  it("提交服务返回 invalid_params → 422，不检查配额不创建任务", async () => {
    mocks.validateGenerateSubmission.mockResolvedValueOnce({
      ok: false,
      status: 422,
      errorCode: "generate.invalid_params",
    });

    const response = await postTask({ type: "video", model: "video-model", optionId: "o", videoMode: "bad" });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "generate.invalid_params" });
    expect(mocks.quotaGate).not.toHaveBeenCalled();
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("提交校验传入解析后的完整字段；创建任务写入规范化目录字段并派发", async () => {
    const body = {
      type: "video",
      model: "video-model",
      optionId: "opt-video",
      prompt: "a cat",
      params: { seconds: 5, resolution: "720p" },
      videoMode: "image_to_video",
      refImages: ["https://example.com/a.png"],
      nodeId: "node-1",
    };
    mocks.validateGenerateSubmission.mockResolvedValueOnce({
      ok: true,
      modelCode: "video-model",
      optionId: "opt-video",
      prompt: "a cat",
      config: { seconds: 5, resolution: "720p", videoMode: "image_to_video" },
    });

    const response = await postTask(body);

    expect(response.status).toBe(200);
    expect(mocks.validateGenerateSubmission).toHaveBeenCalledWith(body);
    expect(mocks.quotaGate).toHaveBeenCalledWith("01900000-0000-7000-8000-000000000001");
    expect(mocks.createTask).toHaveBeenCalledWith({
      userId: "01900000-0000-7000-8000-000000000001",
      type: "video",
      model: "video-model",
      optionId: "opt-video",
      prompt: "a cat",
      config: { seconds: 5, resolution: "720p", videoMode: "image_to_video" },
      refImages: ["https://example.com/a.png"],
      refAudios: undefined,
      refVideos: undefined,
      nodeId: "node-1",
    });
    expect(mocks.reactivateBestEffort).toHaveBeenCalledWith("task-1", {
      channel: "http.generate",
      stage: "enqueue_failed",
    });
    expect(await response.json()).toEqual({ code: 200, data: { id: "task-1" }, msg: "success" });
  });

  it("缺省 prompt 经提交服务给空串、nodeId 缺省为空串；入队失败仍返回创建成功", async () => {
    mocks.reactivateBestEffort.mockResolvedValue(null);

    const response = await postTask({ type: "image", model: "image-model", optionId: "opt-image" });

    expect(response.status).toBe(200);
    expect(mocks.createTask).toHaveBeenCalledWith(expect.objectContaining({
      prompt: "",
      nodeId: "",
      model: "image-model",
      optionId: "opt-image",
    }));
    expect(await response.json()).toMatchObject({ data: { id: "task-1" } });
  });

  it("创建成功响应只返回任务 ID，不泄露内部队列字段", async () => {
    mocks.createTask.mockResolvedValueOnce({
      id: "task-projected",
      userId: "01900000-0000-7000-8000-000000000001",
      nodeId: "node-1",
      type: "image",
      status: "pending",
      prompt: "secret prompt",
      config: {},
      optionId: "opt-image",
      executionSnapshot: null,
      submissionState: "not_sent",
      nextPollAt: null,
      asyncPollAttempts: 0,
      startedAt: null,
    });

    const response = await postTask({ type: "image", model: "image-model", optionId: "opt-image" });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, unknown> };
    expect(body).toMatchObject({ data: { id: "task-projected" } });
    expect(Object.keys(body.data)).toEqual(["id"]);
  });

  it("用户限流拒绝 → 429，不校验目录不创建任务", async () => {
    mocks.checkGenerateRateLimit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 7 });

    const response = await postTask({ type: "image", model: "image-model", optionId: "opt-image" });

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("7");
    expect(await response.json()).toMatchObject({ error: "common.rate_limited" });
    expect(mocks.validateGenerateSubmission).not.toHaveBeenCalled();
    expect(mocks.createTask).not.toHaveBeenCalled();
  });
});

describe("存储配额二元门槛（specs/storage/storage-user-quota.md 规则 3）", () => {
  const post = () => postTask({ type: "image", model: "image-model", optionId: "opt-image" });

  it("配额启用且已无余量：409 generate.quota_exceeded 携带用量上下文，不创建任务", async () => {
    mocks.quotaGate.mockResolvedValueOnce({ usedBytes: 10, quotaBytes: 5 });

    const response = await post();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "generate.quota_exceeded",
      ctx: { usedBytes: 10, quotaBytes: 5 },
    });
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("不限量（门槛返回 null）正常创建任务", async () => {
    mocks.quotaGate.mockResolvedValue(null);

    const response = await post();

    expect(response.status).toBe(200);
    expect(mocks.createTask).toHaveBeenCalledTimes(1);
  });
});

describe("取消任务（规则 14/18）", () => {
  const TASK = {
    id: "task-1",
    userId: "01900000-0000-7000-8000-000000000001",
    status: "processing",
    upstreamTaskId: "up-1",
    executionSnapshot: "{\"version\":1}",
  };

  it("取消成功：本地终态后做上游 best-effort 取消并移除排队 job", async () => {
    mocks.getTask.mockResolvedValue(TASK);
    mocks.cancelTask.mockResolvedValue(true);

    const response = await app.request("/api/generate/task/task-1/cancel", { method: "POST" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ code: 200, data: null, msg: "success" });
    expect(mocks.cancelUpstreamTask).toHaveBeenCalledWith({
      taskId: "task-1",
      upstreamTaskId: "up-1",
    });
    expect(mocks.cancelQueuedTask).toHaveBeenCalledWith("task-1");
  });

  it("任务不存在 404；非本人 403；已终态 400；守卫拒绝 400，均不调用上游取消", async () => {
    mocks.getTask.mockResolvedValueOnce(null);
    expect((await app.request("/api/generate/task/missing/cancel", { method: "POST" })).status).toBe(404);

    mocks.getTask.mockResolvedValueOnce({ ...TASK, userId: "01900000-0000-7000-8000-000000000002" });
    expect((await app.request("/api/generate/task/task-1/cancel", { method: "POST" })).status).toBe(403);

    mocks.getTask.mockResolvedValueOnce({ ...TASK, status: "completed" });
    expect((await app.request("/api/generate/task/task-1/cancel", { method: "DELETE" })).status).toBe(400);

    mocks.getTask.mockResolvedValueOnce(TASK);
    mocks.cancelTask.mockResolvedValueOnce(false);
    expect((await app.request("/api/generate/task/task-1/cancel", { method: "POST" })).status).toBe(400);

    expect(mocks.cancelUpstreamTask).not.toHaveBeenCalled();
    expect(mocks.cancelQueuedTask).not.toHaveBeenCalled();
  });
});

describe("重试下载（specs/platform/generation-download-recovery.md 规则 5）", () => {
  const TASK = {
    id: "task-1",
    userId: "01900000-0000-7000-8000-000000000001",
    status: "failed",
    errorCode: "generation.download_timeout",
    upstreamResultUrls: ["https://cdn.test/a.mp4"],
  };

  it("下载失败任务重试成功：调用重试用例并返回成功", async () => {
    mocks.getTask.mockResolvedValue(TASK);
    mocks.retryDownloadTask.mockResolvedValue(true);

    const response = await app.request("/api/generate/task/task-1/retry-download", { method: "POST" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ code: 200, data: null, msg: "success" });
    expect(mocks.retryDownloadTask).toHaveBeenCalledWith("task-1");
  });

  it("任务不存在 404；非本人 403；不可重试 / 并发失败 400", async () => {
    mocks.getTask.mockResolvedValueOnce(null);
    expect((await app.request("/api/generate/task/missing/retry-download", { method: "POST" })).status).toBe(404);

    mocks.getTask.mockResolvedValueOnce({ ...TASK, userId: "01900000-0000-7000-8000-000000000002" });
    expect((await app.request("/api/generate/task/task-1/retry-download", { method: "POST" })).status).toBe(403);

    mocks.getTask.mockResolvedValueOnce(TASK);
    mocks.retryDownloadTask.mockResolvedValueOnce(false);
    const response = await app.request("/api/generate/task/task-1/retry-download", { method: "POST" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "generate.task_not_retryable" });
  });

  it.each([
    ["已完成", { ...TASK, status: "completed" }],
    ["非下载失败错误码", { ...TASK, errorCode: "generation.poll_timeout" }],
    ["缺少上游链接", { ...TASK, upstreamResultUrls: [] }],
  ])("不可重试任务（%s）→ 400 且不调用切换", async (_label, task) => {
    mocks.getTask.mockResolvedValueOnce(task);
    const response = await app.request("/api/generate/task/task-1/retry-download", { method: "POST" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "generate.task_not_retryable" });
    expect(mocks.retryDownloadTask).not.toHaveBeenCalled();
  });
});

describe("POST /api/generate/tasks/batch-status 请求体校验", () => {
  beforeEach(() => {
    mocks.getTaskTerminalByIds.mockResolvedValue([]);
  });

  const postBatch = (body: unknown) =>
    app.request("/api/generate/tasks/batch-status", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });

  it.each([
    {},
    { ids: "not-array" },
    { ids: [1, "task-1"] },
    { ids: [""] },
    { ids: Array.from({ length: 101 }, (_, i) => `task-${i}`) },
  ])("非法载荷 %j 返回 422，不查询任务", async (body) => {
    const response = await postBatch(body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "common.invalid_request" });
    expect(mocks.getTaskTerminalByIds).not.toHaveBeenCalled();
  });

  it("空 ids 返回空数组，不查询数据库", async () => {
    const response = await postBatch({ ids: [] });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [] });
    expect(mocks.getTaskTerminalByIds).not.toHaveBeenCalled();
  });

  it("合法 ids（含上限 100 个）按当前用户过滤下推查询", async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `task-${i}`);
    const response = await postBatch({ ids });
    expect(response.status).toBe(200);
    expect(mocks.getTaskTerminalByIds).toHaveBeenCalledWith(ids, { userId: "01900000-0000-7000-8000-000000000001" });
  });

  it("请求体含非有限数（1e400）按非法 JSON 返回 400", async () => {
    const response = await postBatch('{"ids":[],"extra":1e400}');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "common.invalid_json" });
    expect(mocks.getTaskTerminalByIds).not.toHaveBeenCalled();
  });

  it("单个结果 stat 失败时该位置返回 null，批次仍 200", async () => {
    mocks.getTaskTerminalByIds.mockResolvedValue([{ id: "task-1" }]);
    mocks.toTerminalState.mockReturnValue({
      taskId: "task-1",
      status: "completed",
      resultUrls: ["01900000-0000-7000-8000-000000000001/aa/a.png", "01900000-0000-7000-8000-000000000001/bb/b.png"],
    });
    mocks.stat.mockImplementation(async (key: string) => {
      if (key.endsWith("/a.png")) throw new Error("storage unavailable");
      return { size: 42 };
    });

    const response = await postBatch({ ids: ["task-1"] });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [{ taskId: "task-1", resultSizes: [null, 42] }],
    });
  });

  it("终态 payload 的 config 仅暴露用户参数，剥离内部 providerId / model 字段", async () => {
    mocks.getTaskTerminalByIds.mockResolvedValue([{ id: "task-1" }]);
    mocks.toTerminalState.mockReturnValue({
      taskId: "task-1",
      status: "completed",
      prompt: "hi",
      config: { providerId: 7, model: "legacy", ratio: "1:1", videoMode: "text_to_video" },
    });

    const response = await postBatch({ ids: ["task-1"] });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [{ config: { ratio: "1:1", videoMode: "text_to_video" } }],
    });
  });

  it("batch-status 终态 payload 不包含上游请求记录等管理端字段", async () => {
    mocks.getTaskTerminalByIds.mockResolvedValue([{ id: "task-1" }]);
    mocks.toTerminalState.mockReturnValue({
      taskId: "task-1",
      status: "completed",
      resultUrls: [],
      resultText: null,
      error: null,
      errorCode: null,
      prompt: "hi",
      config: {},
    });

    const response = await postBatch({ ids: ["task-1"] });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    expect(Object.keys(body.data[0]).sort()).toEqual([
      "canRetryDownload",
      "config",
      "error",
      "errorCode",
      "prompt",
      "resultKeys",
      "resultSizes",
      "resultText",
      "resultUrls",
      "status",
      "taskId",
    ]);
    expect(body.data[0]).not.toHaveProperty("upstreamRequests");
  });

  it("SSE 终态快照不包含上游请求记录等管理端字段", async () => {
    mocks.getTask.mockResolvedValue({
      id: "task-1",
      userId: "01900000-0000-7000-8000-000000000001",
      status: "completed",
      upstreamRequests: [{ attemptIndex: 0, method: "POST", url: "https://up.test/v1", body: {} }],
    });
    mocks.toTerminalState.mockReturnValue({
      taskId: "task-1",
      status: "completed",
      resultUrls: [],
      resultText: null,
      error: null,
      errorCode: null,
      prompt: "hi",
      config: {},
    });
    const emitted: Array<{ event: string; data: unknown }> = [];
    mocks.createSseResponse.mockImplementation(
      async (
        _request: Request,
        run: (context: { emit: (event: string, data: unknown) => void }) => Promise<void>,
      ) => {
        await run({
          emit: (event, data) => {
            emitted.push({ event, data });
          },
        });
        return new Response("ok");
      },
    );

    const response = await app.request("/api/generate/task/task-1/stream");

    expect(response.status).toBe(200);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].event).toBe("status");
    const payload = emitted[0].data as Record<string, unknown>;
    expect(payload.type).toBe("status");
    expect(payload).not.toHaveProperty("upstreamRequests");
    expect(Object.keys(payload).sort()).toEqual([
      "canRetryDownload",
      "config",
      "error",
      "errorCode",
      "prompt",
      "resultKeys",
      "resultSizes",
      "resultText",
      "resultUrls",
      "status",
      "taskId",
      "type",
    ]);
  });

  it("canRetryDownload 透传终端态布尔值且不暴露上游链接", async () => {
    mocks.getTaskTerminalByIds.mockResolvedValue([{ id: "task-1" }]);
    mocks.toTerminalState.mockReturnValue({
      taskId: "task-1",
      status: "failed",
      error: "生成结果下载超时",
      errorCode: "generation.download_timeout",
      canRetryDownload: true,
    });

    const response = await postBatch({ ids: ["task-1"] });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    expect(body.data[0].canRetryDownload).toBe(true);
    expect(body.data[0]).not.toHaveProperty("upstreamResultUrls");
    expect(body.data[0]).not.toHaveProperty("upstreamResponses");
  });

  it("终态 payload 无用户参数时 config 返回空对象", async () => {
    mocks.getTaskTerminalByIds.mockResolvedValue([{ id: "task-1" }]);
    mocks.toTerminalState.mockReturnValue({
      taskId: "task-1",
      status: "completed",
      prompt: "hi",
      config: { providerId: 7, model: "legacy" },
    });

    const response = await postBatch({ ids: ["task-1"] });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ config: Record<string, unknown> }> };
    expect(body.data[0].config).toEqual({});
  });
});
