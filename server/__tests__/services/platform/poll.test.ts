/**
 * 平台任务轮询段（specs/platform/admin-channels-models.md 规则 12/14/15）：
 * 旧格式任务、快照损坏、停机中止、完成 / 上游失败 / pending、轮询地址与请求头
 * 只读快照、永久 4xx 失败、瞬时状态继续、响应解析失败与网络错误调度、
 * 长轮询降频、预算耗尽重入队 / 超时失败、SSRF / 端点无效 / 代理配置失败。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildExecutionTemplate,
  type ChannelCapability,
  defaultChannelSchema,
  materializeParamSchema,
} from "@leosa/shared/channels";
import type { HydratedGenerationTask } from "@server/crud/task";
import type { TickDeferContext } from "@server/services/worker/queue";

const mocks = vi.hoisted(() => ({
  deferPollTick: vi.fn(),
  requeueProcessingAsyncTask: vi.fn(),
  beginTaskDownload: vi.fn(),
  upsertTaskUpstreamResponse: vi.fn(),
  recordTaskUpstreamResponse: vi.fn(),
  beginTaskDownloadBestEffort: vi.fn(),
  safeFailTask: vi.fn(),
  finalizeGeneratedResult: vi.fn(),
  deferActiveTickOrThrow: vi.fn(),
  validateChannelTarget: vi.fn(),
  createChannelDispatcher: vi.fn(),
  fetchChannel: vi.fn(),
  closeDispatcher: vi.fn(),
  getSetting: vi.fn(),
  failLegacyTask: vi.fn(),
}));

vi.mock("@server/crud/task", () => ({
  deferPollTick: mocks.deferPollTick,
  requeueProcessingAsyncTask: mocks.requeueProcessingAsyncTask,
  beginTaskDownload: mocks.beginTaskDownload,
  upsertTaskUpstreamResponse: mocks.upsertTaskUpstreamResponse,
}));
vi.mock("@server/services/tasks/terminal", () => ({
  safeFailTask: mocks.safeFailTask,
}));
vi.mock("@server/services/worker/download-results", () => ({
  finalizeGeneratedResult: mocks.finalizeGeneratedResult,
}));
vi.mock("@server/services/worker/queue", () => ({
  deferActiveTickOrThrow: mocks.deferActiveTickOrThrow,
}));
vi.mock("@server/services/platform/outbound", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/platform/outbound")>();
  return {
    ...actual,
    validateChannelTarget: mocks.validateChannelTarget,
    createChannelDispatcher: mocks.createChannelDispatcher,
    fetchChannel: mocks.fetchChannel,
  };
});
vi.mock("@server/services/platform/execution", () => ({
  failLegacyTask: mocks.failLegacyTask,
}));
vi.mock("@server/services/platform/upstream-response", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/platform/upstream-response")>();
  return {
    ...actual,
    recordTaskUpstreamResponse: mocks.recordTaskUpstreamResponse,
    beginTaskDownloadBestEffort: mocks.beginTaskDownloadBestEffort,
  };
});
vi.mock("@server/core/settings", () => ({
  getSetting: mocks.getSetting,
}));

import { OutboundError } from "@server/services/platform/outbound";
import { runPlatformPollAttempt } from "@server/services/platform/poll";
import { SNAPSHOT_INVALID_POLL_MESSAGE } from "@server/services/platform/snapshot";

const STARTED = new Date("2026-01-01T00:00:00.000Z");

function snapshotJson(overrides: {
  capability?: ChannelCapability;
  protocol?: string;
  upstreamModelKey?: string;
  baseUrl?: string;
  apiKey?: string;
  headers?: Array<{ name: string; value: string }>;
  proxyUrl?: string;
  endpoints?: Record<string, string>;
} = {}): string {
  const capability = overrides.capability ?? "image";
  const protocol = overrides.protocol ?? "openai-image";
  const key = overrides.upstreamModelKey ?? "img-model";
  const template = buildExecutionTemplate(protocol, capability, key);
  const executionConfig = overrides.endpoints
    ? { ...template, endpoints: { ...template.endpoints, ...overrides.endpoints } }
    : template;
  return JSON.stringify({
    version: 1,
    publicModel: { id: "pm-1", code: "image-public", name: "模型" },
    option: { id: "opt-1", name: "标准" },
    capability,
    protocol,
    upstreamModelKey: key,
    paramSchema: materializeParamSchema(capability, defaultChannelSchema(capability, key)),
    videoMode: null,
    executionConfig,
    route: { id: "r-a", priority: 10, weight: 1 },
    channelModelId: "cm-a",
    channelId: "ch-1",
    channel: {
      baseUrl: overrides.baseUrl ?? "https://ch-1.test/v1",
      apiKey: overrides.apiKey ?? "key-a",
      headers: overrides.headers ?? [{ name: "X-A", value: "1" }],
      proxyUrl: overrides.proxyUrl ?? "",
    },
    refDelivery: { image: "url", video: "url", audio: "url" },
    attempts: [{ index: 0, routeId: "r-a", channelModelId: "cm-a", channelId: "ch-1", outcome: "accepted" }],
  });
}

function makeTask(overrides: Partial<HydratedGenerationTask> = {}): HydratedGenerationTask {
  return {
    id: "task-p",
    userId: "01900000-0000-7000-8000-000000000003",
    nodeId: "",
    type: "image",
    model: "image-public",
    protocol: "openai-image",
    optionId: "opt-1",
    executionSnapshot: snapshotJson(),
    prompt: "",
    config: {},
    refImages: [],
    refAudios: [],
    refVideos: [],
    resultUrls: [],
    resultText: null,
    status: "processing",
    error: null,
    errorCode: null,
    retryCount: 0,
    upstreamTaskId: "up-1",
    startedAt: STARTED,
    completedAt: null,
    submissionState: "in_flight",
    nextPollAt: null,
    asyncPollAttempts: 0,
    createdAt: STARTED,
    updatedAt: STARTED,
    ...overrides,
  } as HydratedGenerationTask;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function failCall(index = 0): { error: string; errorCode?: string } {
  return mocks.safeFailTask.mock.calls[index]![1] as { error: string; errorCode?: string };
}

async function run(task: HydratedGenerationTask = makeTask(), signal: AbortSignal = new AbortController().signal) {
  const deferCtx = {} as TickDeferContext;
  await runPlatformPollAttempt(task, signal, deferCtx);
  return deferCtx;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSetting.mockImplementation((key: string) => {
    if (key === "worker.async_poll_max_attempts") return 5;
    if (key === "worker.async_poll_interval_seconds") return 10;
    if (key === "worker.max_retries") return 3;
    return undefined;
  });
  mocks.deferPollTick.mockResolvedValue(true);
  mocks.requeueProcessingAsyncTask.mockResolvedValue(true);
  mocks.safeFailTask.mockResolvedValue(true);
  mocks.finalizeGeneratedResult.mockResolvedValue(undefined);
  mocks.beginTaskDownload.mockResolvedValue(true);
  mocks.upsertTaskUpstreamResponse.mockResolvedValue(undefined);
  mocks.recordTaskUpstreamResponse.mockResolvedValue(true);
  mocks.beginTaskDownloadBestEffort.mockResolvedValue(undefined);
  mocks.deferActiveTickOrThrow.mockResolvedValue(undefined);
  mocks.validateChannelTarget.mockResolvedValue(undefined);
  mocks.createChannelDispatcher.mockImplementation(() => ({ dispatcher: { tag: "disp" }, close: mocks.closeDispatcher }));
  mocks.closeDispatcher.mockResolvedValue(undefined);
});

describe("runPlatformPollAttempt：前置校验与中止", () => {
  it("旧格式任务（option_id 为空）走旧任务失败收口，不轮询", async () => {
    const task = makeTask({ optionId: null });
    await run(task);
    expect(mocks.failLegacyTask).toHaveBeenCalledWith(task);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("快照缺失或损坏时失败且无错误码，不轮询", async () => {
    await run(makeTask({ executionSnapshot: "{bad" }));
    expect(mocks.safeFailTask).toHaveBeenCalledWith("task-p", { error: SNAPSHOT_INVALID_POLL_MESSAGE, errorCode: undefined }, STARTED);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.deferPollTick).not.toHaveBeenCalled();

    mocks.safeFailTask.mockClear();
    await run(makeTask({ executionSnapshot: null }));
    expect(failCall().error).toBe(SNAPSHOT_INVALID_POLL_MESSAGE);
  });

  it("缺少 paramSchema 的旧快照走 failLegacyTask，不轮询", async () => {
    const legacy = JSON.parse(snapshotJson()) as Record<string, unknown>;
    delete legacy.paramSchema;
    const task = makeTask({ executionSnapshot: JSON.stringify(legacy) });
    await run(task);
    expect(mocks.failLegacyTask).toHaveBeenCalledWith(task);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
  });

  it("停机中止时既不轮询也不调度", async () => {
    const controller = new AbortController();
    controller.abort();
    await run(makeTask(), controller.signal);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.finalizeGeneratedResult).not.toHaveBeenCalled();
  });
});

describe("runPlatformPollAttempt：完成与失败", () => {
  it("轮询完成时按快照渠道连接发 GET 请求并下载落库", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "succeeded", data: [{ url: "https://cdn.test/out.png" }] }));
    await run();

    expect(mocks.validateChannelTarget).toHaveBeenCalledWith("https://ch-1.test/v1/tasks/up-1");
    expect(mocks.createChannelDispatcher).toHaveBeenCalledWith("");
    expect(mocks.fetchChannel).toHaveBeenCalledWith({
      url: "https://ch-1.test/v1/tasks/up-1",
      method: "GET",
      headers: { "Content-Type": "application/json", Authorization: "Bearer key-a", "X-A": "1" },
      scene: "poll",
      signal: expect.any(AbortSignal),
      dispatcher: { tag: "disp" },
    });
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.finalizeGeneratedResult).toHaveBeenCalledWith({
      taskId: "task-p",
      userId: "01900000-0000-7000-8000-000000000003",
      startedAt: STARTED,
      urls: ["https://cdn.test/out.png"],
      text: undefined,
      logLabel: "Poll download failed",
      logChannel: "poll_tick",
      signal: expect.any(AbortSignal),
    });
    expect(mocks.recordTaskUpstreamResponse).toHaveBeenCalledWith({
      taskId: "task-p",
      kind: "poll",
      attemptIndex: 0,
      statusCode: 200,
      body: { status: "succeeded", data: [{ url: "https://cdn.test/out.png" }] },
    });
    expect(mocks.beginTaskDownloadBestEffort).toHaveBeenCalledWith(
      "task-p",
      STARTED,
      ["https://cdn.test/out.png"],
    );
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("轮询地址与代理只读快照配置（自定义 poll 端点与 proxyUrl）", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "succeeded", data: [{ url: "https://cdn.test/out.png" }] }));
    await run(makeTask({ executionSnapshot: snapshotJson({ endpoints: { "image.poll": "/jobs/{task_id}" }, proxyUrl: "http://proxy.test:8080" }) }));
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://ch-1.test/v1/jobs/up-1");
    expect(mocks.createChannelDispatcher).toHaveBeenCalledWith("http://proxy.test:8080");
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });

  it("轮询响应带失败证据时按上游失败原因失败", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "failed", error: { message: "内容违规" } }));
    await run();
    expect(mocks.safeFailTask).toHaveBeenCalledWith("task-p", { error: "内容违规", errorCode: undefined }, STARTED);
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });

  it("永久性 4xx 轮询响应直接失败，优先使用上游可读文案", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ error: { message: "任务不存在" } }, 404));
    await run();
    expect(failCall()).toEqual({ error: "任务不存在（HTTP 404）", errorCode: undefined });
    expect(mocks.deferPollTick).not.toHaveBeenCalled();

    mocks.safeFailTask.mockClear();
    mocks.fetchChannel.mockReset();
    mocks.fetchChannel.mockResolvedValue(new Response("denied", { status: 403 }));
    await run();
    expect(failCall()).toEqual({ error: "denied（HTTP 403）", errorCode: undefined });

    mocks.safeFailTask.mockClear();
    mocks.fetchChannel.mockReset();
    mocks.fetchChannel.mockResolvedValue(new Response("", { status: 400 }));
    await run();
    expect(failCall()).toEqual({ error: "轮询失败（HTTP 400），upstream_task_id=up-1", errorCode: undefined });
  });
});

describe("runPlatformPollAttempt：pending 与调度", () => {
  it("pending 时按轮询间隔调度下一次 tick", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "processing" }));
    const before = Date.now();
    const deferCtx = await run();
    expect(mocks.deferPollTick).toHaveBeenCalledTimes(1);
    const [taskId, startedAt, nextPollAt, attempt] = mocks.deferPollTick.mock.calls[0]!;
    expect(taskId).toBe("task-p");
    expect(startedAt).toBe(STARTED);
    expect(attempt).toBe(1);
    const delay = (nextPollAt as Date).getTime() - before;
    expect(delay).toBeGreaterThanOrEqual(10_000);
    expect(delay).toBeLessThanOrEqual(11_000);
    expect(mocks.deferActiveTickOrThrow).toHaveBeenCalledWith(deferCtx, "task-p", nextPollAt);
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("408 / 425 / 429 / 5xx 视为瞬时错误继续轮询", async () => {
    for (const status of [408, 425, 429, 500, 503]) {
      mocks.fetchChannel.mockResolvedValueOnce(new Response("", { status }));
      await run();
    }
    expect(mocks.deferPollTick).toHaveBeenCalledTimes(5);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("可重试的非 2xx 轮询响应会取消响应体释放连接", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("still pending"));
      },
      cancel() {
        cancelled = true;
      },
    });
    mocks.fetchChannel.mockResolvedValueOnce(new Response(stream, { status: 503 }));
    await run();
    expect(cancelled).toBe(true);
    expect(mocks.deferPollTick).toHaveBeenCalledTimes(1);
  });

  it("轮询尝试达到 60 次后间隔翻倍", async () => {
    mocks.getSetting.mockImplementation((key: string) => {
      if (key === "worker.async_poll_max_attempts") return 100;
      if (key === "worker.async_poll_interval_seconds") return 10;
      if (key === "worker.max_retries") return 3;
      return undefined;
    });
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "processing" }));
    const before = Date.now();
    await run(makeTask({ asyncPollAttempts: 60 }));
    expect(mocks.deferPollTick).toHaveBeenCalledTimes(1);
    const [, , nextPollAt, attempt] = mocks.deferPollTick.mock.calls[0]!;
    expect(attempt).toBe(61);
    const delay = (nextPollAt as Date).getTime() - before;
    expect(delay).toBeGreaterThanOrEqual(20_000);
    expect(delay).toBeLessThanOrEqual(21_000);
  });

  it("deferPollTick 失权（返回 false）时不调度也不失败", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "processing" }));
    mocks.deferPollTick.mockResolvedValue(false);
    await run();
    expect(mocks.deferActiveTickOrThrow).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("轮询期间收到停机中止时不调度后续 tick", async () => {
    const controller = new AbortController();
    mocks.fetchChannel.mockImplementation(async () => {
      controller.abort();
      return jsonResponse({ status: "processing" });
    });
    await run(makeTask(), controller.signal);
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("预算耗尽时重入队任务并立即调度", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "processing" }));
    const deferCtx = await run(makeTask({ asyncPollAttempts: 4 }));
    expect(mocks.requeueProcessingAsyncTask).toHaveBeenCalledWith("task-p", STARTED, 3);
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
    expect(mocks.deferActiveTickOrThrow).toHaveBeenCalledWith(deferCtx, "task-p", expect.any(Date));
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("预算耗尽且重入队被拒（失权或已达重试上限）时失败 generation.poll_timeout", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "processing" }));
    mocks.requeueProcessingAsyncTask.mockResolvedValue(false);
    await run(makeTask({ asyncPollAttempts: 4 }));
    expect(failCall()).toEqual({
      error: "异步轮询超时（upstream_task_id=up-1）",
      errorCode: "generation.poll_timeout",
    });
    expect(mocks.deferActiveTickOrThrow).not.toHaveBeenCalled();
  });

  it("轮询响应解析失败按瞬时错误继续调度；预算耗尽时以上次错误文案失败", async () => {
    mocks.fetchChannel.mockResolvedValue(new Response("not json", { status: 200 }));
    await run();
    expect(mocks.deferPollTick).toHaveBeenCalledTimes(1);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();

    mocks.requeueProcessingAsyncTask.mockResolvedValue(false);
    await run(makeTask({ asyncPollAttempts: 4 }));
    expect(failCall()).toEqual({ error: "轮询响应解析失败", errorCode: undefined });
  });

  it("轮询请求抛错按瞬时错误继续调度；预算耗尽时以上次错误文案失败", async () => {
    mocks.fetchChannel.mockRejectedValue(new Error("fetch failed"));
    await run();
    expect(mocks.deferPollTick).toHaveBeenCalledTimes(1);
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();

    mocks.requeueProcessingAsyncTask.mockResolvedValue(false);
    await run(makeTask({ asyncPollAttempts: 4 }));
    expect(failCall()).toEqual({ error: "轮询请求失败（Error）", errorCode: undefined });
  });
});

describe("runPlatformPollAttempt：出站准备失败", () => {
  it("SSRF 拦截失败 generation.ssrf_blocked", async () => {
    mocks.validateChannelTarget.mockRejectedValue(new OutboundError("ssrf_blocked"));
    await run();
    expect(failCall()).toEqual({ error: "上游轮询地址被 SSRF 防护拦截", errorCode: "generation.ssrf_blocked" });
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("轮询地址无效失败 generation.endpoint_missing", async () => {
    mocks.validateChannelTarget.mockRejectedValue(new OutboundError("invalid_url"));
    await run();
    expect(failCall()).toEqual({ error: "上游轮询地址无效", errorCode: "generation.endpoint_missing" });
    expect(mocks.createChannelDispatcher).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("代理配置无效失败 generation.network_error", async () => {
    mocks.createChannelDispatcher.mockImplementation(() => {
      throw new OutboundError("invalid_proxy");
    });
    await run();
    expect(failCall()).toEqual({ error: "渠道连接配置无效", errorCode: "generation.network_error" });
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
  });
});

describe("runPlatformPollAttempt：轮询请求阶段的出站拒绝", () => {
  it("重定向 SSRF 拦截按 generation.ssrf_blocked 失败且不重试", async () => {
    mocks.fetchChannel.mockRejectedValueOnce(new OutboundError("ssrf_blocked"));
    await run();
    expect(failCall()).toEqual({ error: "上游轮询地址被 SSRF 防护拦截", errorCode: "generation.ssrf_blocked" });
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });

  it("重定向目标 URL 非法按 generation.endpoint_missing 失败且不重试", async () => {
    mocks.fetchChannel.mockRejectedValueOnce(new OutboundError("invalid_url"));
    await run();
    expect(failCall()).toEqual({ error: "上游轮询地址无效", errorCode: "generation.endpoint_missing" });
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });

  it("重定向超过上限按 generation.network_error 失败且不重试", async () => {
    mocks.fetchChannel.mockRejectedValueOnce(new OutboundError("too_many_redirects"));
    await run();
    expect(failCall()).toEqual({ error: "上游轮询重定向次数过多", errorCode: "generation.network_error" });
    expect(mocks.deferPollTick).not.toHaveBeenCalled();
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });
});
