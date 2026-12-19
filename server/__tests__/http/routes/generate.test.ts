import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  createTask: vi.fn(),
  getTask: vi.fn(),
  cancelTask: vi.fn(),
  getTaskTerminalByIds: vi.fn(),
  getProvider: vi.fn(),
  getAllowedFields: vi.fn(),
  toTerminalState: vi.fn(),
  stat: vi.fn(),
  taskWatcher: {},
  quotaGate: vi.fn(),
  checkGenerateRateLimit: vi.fn(),
  reactivateBestEffort: vi.fn(),
  cancelQueuedTask: vi.fn(),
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
vi.mock("@server/crud/model-config", () => ({
  getProvider: mocks.getProvider,
}));
vi.mock("@server/services/model-config", () => ({
  getAllowedFields: mocks.getAllowedFields,
  hostFromBaseUrl: vi.fn(() => "example.com"),
  resolveMatchedHost: vi.fn(() => "_default"),
}));
vi.mock("@server/services/tasks/watcher", () => ({
  taskWatcher: mocks.taskWatcher,
}));
vi.mock("@server/http/sse", () => ({
  createSseResponse: vi.fn(),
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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stat.mockReset();
  mocks.stat.mockResolvedValue(null);
  mocks.toTerminalState.mockReset();
  mocks.checkGenerateRateLimit.mockResolvedValue({ allowed: true });
  mocks.reactivateBestEffort.mockResolvedValue("added");
  mocks.cancelQueuedTask.mockResolvedValue(undefined);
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

describe("创建任务入参校验", () => {
  beforeEach(() => {
    mocks.authenticateRequest.mockResolvedValue({ user: { id: 1 } });
    mocks.getProvider.mockResolvedValue({
      id: 7,
      protocol: "openai",
      baseUrl: "http://upstream.test",
    });
    mocks.getAllowedFields.mockReturnValue([]);
    mocks.createTask.mockResolvedValue({ id: "task-1" });
    mocks.quotaGate.mockResolvedValue(null);
  });

  it("type 非枚举值（audio 生成未开放）被 zod 拒绝", async () => {
    const response = await app.request("/api/generate/task", {
      method: "POST",
      body: JSON.stringify({ type: "audio", providerId: 7 }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "common.invalid_request" });
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("客户端传 protocol 被忽略，任务协议恒取 provider.protocol（A5 回归）", async () => {
    const response = await app.request("/api/generate/task", {
      method: "POST",
      body: JSON.stringify({ type: "image", providerId: 7, protocol: "ark", model: "m" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    expect(mocks.createTask).toHaveBeenCalledWith(
      expect.objectContaining({ protocol: "openai" })
    );
    const config = mocks.createTask.mock.calls[0][0].config as Record<string, unknown>;
    expect(config).not.toHaveProperty("protocol");
  });

  it("创建成功后经重激活原语派发（规则 7）", async () => {
    const response = await app.request("/api/generate/task", {
      method: "POST",
      body: JSON.stringify({ type: "image", providerId: 7 }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    expect(mocks.reactivateBestEffort).toHaveBeenCalledWith("task-1", {
      channel: "http.generate",
      stage: "enqueue_failed",
    });
  });

  it("入队失败不回滚不 503：任务创建成功返回，派发交对账清扫自愈（规则 7）", async () => {
    mocks.reactivateBestEffort.mockResolvedValue(null); // 自愈语义单源：失败返回 null 不抛

    const response = await app.request("/api/generate/task", {
      method: "POST",
      body: JSON.stringify({ type: "image", providerId: 7 }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: "task-1" } });
  });

  it("创建成功响应只返回任务 ID，不泄露内部队列字段", async () => {
    mocks.createTask.mockResolvedValueOnce({
      id: "task-projected",
      userId: 1,
      nodeId: "node-1",
      type: "image",
      status: "pending",
      prompt: "secret prompt",
      config: { providerId: 7 },
      submissionState: "not_sent",
      nextPollAt: null,
      asyncPollAttempts: 0,
      startedAt: null,
    });

    const response = await app.request("/api/generate/task", {
      method: "POST",
      body: JSON.stringify({ type: "image", providerId: 7 }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, unknown> };
    expect(body).toMatchObject({ data: { id: "task-projected" } });
    expect(Object.keys(body.data)).toEqual(["id"]);
  });
});

describe("config 透传白名单与字段校验", () => {
  beforeEach(() => {
    mocks.authenticateRequest.mockResolvedValue({ user: { id: 1 } });
    mocks.getProvider.mockResolvedValue({
      id: 7,
      protocol: "openai",
      baseUrl: "http://upstream.test",
    });
    mocks.createTask.mockResolvedValue({ id: "task-1" });
    mocks.quotaGate.mockResolvedValue(null);
  });

  const post = (body: unknown) =>
    app.request("/api/generate/task", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });

  it("config 内 n 为字符串/小数/越界时按字段 schema 拒绝，不创建任务", async () => {
    mocks.getAllowedFields.mockReturnValue(["n"]);

    for (const n of ["2", 2.5, 0, 5]) {
      const response = await post({ type: "image", providerId: 7, config: { n } });
      expect(response.status, JSON.stringify(n)).toBe(422);
      expect(await response.json()).toMatchObject({ error: "common.invalid_request" });
    }
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("顶层已校验字段优先且不被 config 覆盖；config 仅补齐缺失业务字段", async () => {
    mocks.getAllowedFields.mockReturnValue(["n", "ratio", "messages"]);

    const response = await post({
      type: "image",
      providerId: 7,
      n: 2,
      config: {
        n: 3,
        ratio: "16:9",
        messages: [{ role: "user", content: "hi" }],
        seed: 123,
      },
    });

    expect(response.status).toBe(200);
    const config = mocks.createTask.mock.calls[0][0].config as Record<string, unknown>;
    expect(config).toEqual({
      providerId: 7,
      n: 2,
      ratio: "16:9",
      messages: [{ role: "user", content: "hi" }],
    });
  });

  it("纯 config 业务字段校验通过后写入，白名单外字段静默丢弃", async () => {
    mocks.getAllowedFields.mockReturnValue(["n", "generateAudio"]);

    const response = await post({
      type: "video",
      providerId: 7,
      config: { n: 3, generateAudio: true, ratio: "16:9" },
    });

    expect(response.status).toBe(200);
    const config = mocks.createTask.mock.calls[0][0].config as Record<string, unknown>;
    expect(config).toEqual({ providerId: 7, n: 3, generateAudio: true });
  });

  it("config 不能覆盖内部 providerId/model，也不能注入独立列字段", async () => {
    mocks.getAllowedFields.mockReturnValue(["providerId", "model", "type", "refImages", "ratio"]);

    const response = await post({
      type: "image",
      providerId: 7,
      model: "m-1",
      refImages: ["https://example.com/a.png"],
      config: {
        providerId: 99,
        model: "hijack",
        type: "video",
        refImages: ["https://example.com/b.png"],
        ratio: "1:1",
      },
    });

    expect(response.status).toBe(200);
    const created = mocks.createTask.mock.calls[0][0];
    expect(created.type).toBe("image");
    expect(created.model).toBe("m-1");
    expect(created.refImages).toEqual(["https://example.com/a.png"]);
    expect(created.config).toEqual({ providerId: 7, model: "m-1", ratio: "1:1" });
  });

  it("prompt 在 allowedFields 时校验 config.prompt 类型；顶层 prompt 优先", async () => {
    mocks.getAllowedFields.mockReturnValue(["prompt"]);

    const invalid = await post({ type: "llm", providerId: 7, config: { prompt: 123 } });
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({ error: "common.invalid_request" });
    expect(mocks.createTask).not.toHaveBeenCalled();

    const topLevel = await post({
      type: "llm",
      providerId: 7,
      prompt: "top",
      config: { prompt: "cfg" },
    });
    expect(topLevel.status).toBe(200);
    expect(mocks.createTask.mock.calls[0][0]).toMatchObject({
      prompt: "top",
      config: { providerId: 7, prompt: "top" },
    });

    const fallback = await post({ type: "llm", providerId: 7, config: { prompt: "cfg" } });
    expect(fallback.status).toBe(200);
    expect(mocks.createTask.mock.calls[1][0]).toMatchObject({
      prompt: "cfg",
      config: { providerId: 7, prompt: "cfg" },
    });
  });
});

describe("存储配额二元门槛（specs/storage/storage-user-quota.md 规则 3）", () => {
  beforeEach(() => {
    mocks.authenticateRequest.mockResolvedValue({ user: { id: 1 } });
    mocks.getProvider.mockResolvedValue({
      id: 7,
      protocol: "openai",
      baseUrl: "http://upstream.test",
    });
    mocks.getAllowedFields.mockReturnValue([]);
    mocks.createTask.mockResolvedValue({ id: "task-1" });
  });

  const post = () =>
    app.request("/api/generate/task", {
      method: "POST",
      body: JSON.stringify({ type: "image", providerId: 7 }),
      headers: { "Content-Type": "application/json" },
    });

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

describe("POST /api/generate/tasks/batch-status 请求体校验", () => {
  beforeEach(() => {
    mocks.authenticateRequest.mockResolvedValue({ user: { id: 1 } });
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
    expect(mocks.getTaskTerminalByIds).toHaveBeenCalledWith(ids, { userId: 1 });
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
      resultUrls: ["1/aa/a.png", "1/bb/b.png"],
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
});
