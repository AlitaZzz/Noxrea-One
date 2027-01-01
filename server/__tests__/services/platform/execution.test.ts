/**
 * 平台任务提交执行（specs/platform/admin-channels-models.md 规则 12–15）：
 * 旧格式 / 目标不可用 / 无可用线路 / 快照损坏、首次快照固化与提交闸门顺序、
 * 同步媒体（URL / base64）与异步受理、text JSON / SSE / 无结果 / 读取失败、
 * 401/403/404/429 冷却并切换后备（新快照、新连接、尝试记录）、
 * 非冷却 4xx 直接失败、5xx / 408 / 425 / 3xx / 网络异常 submission_uncertain 不重发、
 * 参考素材按 snapshot refDelivery 解析与失败、端点缺失、SSRF / 代理配置、
 * 已有快照恢复（冻结线路冷却时重新选路、配置变更不影响已固化线路）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildExecutionTemplate,
  defaultChannelSchema,
  defaultTextCapabilities,
  type ChannelModelRecord,
  type ChannelRecord,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type PublicModelRecord,
} from "@leosa/shared/channels";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";
import type { HydratedGenerationTask } from "@server/crud/task";
import type { TickDeferContext } from "@server/services/worker/queue";

const mocks = vi.hoisted(() => ({
  loadRuntimeCatalogGraph: vi.fn(),
  stageTaskSnapshot: vi.fn(),
  advanceTaskRoute: vi.fn(),
  takeSubmissionGate: vi.fn(),
  releaseUnsentSubmission: vi.fn(),
  acceptUpstreamTask: vi.fn(),
  isTaskCancelled: vi.fn(),
  beginTaskDownload: vi.fn(),
  upsertTaskUpstreamResponse: vi.fn(),
  recordTaskUpstreamResponse: vi.fn(),
  beginTaskDownloadBestEffort: vi.fn(),
  resolveRefImages: vi.fn(),
  resolveRefVideo: vi.fn(),
  resolveRefAudio: vi.fn(),
  resolveRefAudioInput: vi.fn(),
  safeCompleteTask: vi.fn(),
  safeFailTask: vi.fn(),
  finalizeGeneratedResult: vi.fn(),
  deferActiveTickOrThrow: vi.fn(),
  validateChannelTarget: vi.fn(),
  createChannelDispatcher: vi.fn(),
  fetchChannel: vi.fn(),
  closeDispatcher: vi.fn(),
  getSetting: vi.fn(),
  isRouteCooling: vi.fn(),
  recordRouteCooldown: vi.fn(),
  logEvent: vi.fn(),
  buildTaskUpstreamRequestRecord: vi.fn(),
  actualBuildTaskUpstreamRequestRecord: null as
    | ((input: TaskUpstreamRequestCaptureInput) => CapturedUpstreamRequestRecord)
    | null,
}));

vi.mock("@server/crud/platform-config", () => ({
  loadRuntimeCatalogGraph: mocks.loadRuntimeCatalogGraph,
}));
vi.mock("@server/crud/task", () => ({
  stageTaskSnapshot: mocks.stageTaskSnapshot,
  advanceTaskRoute: mocks.advanceTaskRoute,
  takeSubmissionGate: mocks.takeSubmissionGate,
  releaseUnsentSubmission: mocks.releaseUnsentSubmission,
  acceptUpstreamTask: mocks.acceptUpstreamTask,
  isTaskCancelled: mocks.isTaskCancelled,
  beginTaskDownload: mocks.beginTaskDownload,
  upsertTaskUpstreamResponse: mocks.upsertTaskUpstreamResponse,
}));
vi.mock("@server/services/resolvers/reference", () => ({
  resolveRefImages: mocks.resolveRefImages,
  resolveRefVideo: mocks.resolveRefVideo,
  resolveRefAudio: mocks.resolveRefAudio,
  resolveRefAudioInput: mocks.resolveRefAudioInput,
}));
vi.mock("@server/services/tasks/terminal", () => ({
  safeCompleteTask: mocks.safeCompleteTask,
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
vi.mock("@server/services/platform/cooldown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/platform/cooldown")>();
  return {
    ...actual,
    isRouteCooling: mocks.isRouteCooling,
    recordRouteCooldown: mocks.recordRouteCooldown,
  };
});
vi.mock("@server/core/settings", () => ({
  getSetting: mocks.getSetting,
}));
vi.mock("@server/core/http-client", () => ({
  getWorkerApiTimeout: () => 5000,
}));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}));
vi.mock("@server/services/platform/upstream-request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/platform/upstream-request")>();
  mocks.actualBuildTaskUpstreamRequestRecord = actual.buildTaskUpstreamRequestRecord;
  return {
    ...actual,
    buildTaskUpstreamRequestRecord: mocks.buildTaskUpstreamRequestRecord,
  };
});
vi.mock("@server/services/platform/upstream-response", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/platform/upstream-response")>();
  return {
    ...actual,
    recordTaskUpstreamResponse: mocks.recordTaskUpstreamResponse,
    beginTaskDownloadBestEffort: mocks.beginTaskDownloadBestEffort,
  };
});

import { executePlatformSubmission } from "@server/services/platform/execution";
import { OutboundError } from "@server/services/platform/outbound";
import {
  parseExecutionSnapshot,
  SNAPSHOT_INVALID_MESSAGE,
  type ExecutionSnapshot,
} from "@server/services/platform/snapshot";
import { GenerationFailureError } from "@server/services/tasks/failure";
import type {
  CapturedUpstreamRequestRecord,
  TaskUpstreamRequestCaptureInput,
} from "@server/services/platform/upstream-request";

const STARTED = new Date("2026-01-01T00:00:00.000Z");

function channel(id: string, overrides: Partial<ChannelRecord> = {}): ChannelRecord {
  return {
    id,
    name: id,
    baseUrl: `https://${id}.test/v1`,
    apiKeyMask: "***",
    hasApiKey: true,
    enabled: true,
    proxyUrl: "",
    headers: [],
    catalog: [],
    catalogSyncedAt: null,
    createdAt: STARTED.toISOString(),
    updatedAt: STARTED.toISOString(),
    ...overrides,
  };
}

function channelModel(input: {
  id: string;
  channelId: string;
  upstreamModelKey: string;
  capability?: ChannelModelRecord["capability"];
  protocol?: string;
  endpoints?: Record<string, string>;
}): ChannelModelRecord {
  const capability = input.capability ?? "image";
  const protocol = input.protocol ?? "openai-image";
  const template = buildExecutionTemplate(protocol, capability, input.upstreamModelKey);
  return {
    id: input.id,
    channelId: input.channelId,
    upstreamModelKey: input.upstreamModelKey,
    capability,
    protocol,
    enabled: true,
    paramSchema: defaultChannelSchema(capability, input.upstreamModelKey),
    videoModes: null,
    textCapabilities: capability === "text" ? defaultTextCapabilities() : null,
    executionConfig: input.endpoints
      ? { ...template, endpoints: { ...template.endpoints, ...input.endpoints } }
      : template,
    createdAt: STARTED.toISOString(),
    updatedAt: STARTED.toISOString(),
  };
}

function route(id: string, channelModelId: string, priority: number): ExecutionRouteRecord {
  return { id, channelModelId, priority, weight: 1, enabled: true };
}

function option(id: string, routes: ExecutionRouteRecord[], enabled = true): ModelOptionRecord {
  return { id, name: `选项-${id}`, description: "", tags: [], sortOrder: 1, enabled, routes };
}

function publicModel(
  code: string,
  capability: PublicModelRecord["capability"],
  options: ModelOptionRecord[],
  enabled = true,
): PublicModelRecord {
  return {
    id: `pm-${code}`,
    code,
    name: `模型-${code}`,
    capability,
    enabled,
    sortOrder: 1,
    description: "",
    options,
    createdAt: STARTED.toISOString(),
    updatedAt: STARTED.toISOString(),
  };
}

function imageGraph(overrides: { routes?: ExecutionRouteRecord[]; cmA?: Partial<ChannelModelRecord>; modelEnabled?: boolean } = {}): RuntimeCatalogGraph {
  const routes = overrides.routes ?? [route("r-a", "cm-a", 10), route("r-b", "cm-b", 5)];
  const cmA: ChannelModelRecord = { ...channelModel({ id: "cm-a", channelId: "ch-1", upstreamModelKey: "img-a" }), ...overrides.cmA };
  return {
    channels: [channel("ch-1"), channel("ch-2")],
    channelModels: [cmA, channelModel({ id: "cm-b", channelId: "ch-2", upstreamModelKey: "img-b" })],
    models: [publicModel("image-public", "image", [option("opt-1", routes)], overrides.modelEnabled ?? true)],
    connections: {
      "ch-1": { id: "ch-1", baseUrl: "https://ch-1.test/v1", apiKey: "key-a", headers: [{ name: "X-A", value: "1" }], proxyUrl: "" },
      "ch-2": {
        id: "ch-2",
        baseUrl: "https://ch-2.test/v1",
        apiKey: "key-b",
        headers: [],
        proxyUrl: "http://proxy.test:8080",
      },
    },
  };
}

function textGraph(): RuntimeCatalogGraph {
  return {
    channels: [channel("ch-t")],
    channelModels: [
      channelModel({ id: "cm-chat", channelId: "ch-t", upstreamModelKey: "gpt-4o", capability: "text", protocol: "openai-chat" }),
    ],
    models: [publicModel("text-public", "text", [option("opt-t", [route("r-t", "cm-chat", 10)])])],
    connections: {
      "ch-t": { id: "ch-t", baseUrl: "https://chat.test/v1", apiKey: "key-t", headers: [], proxyUrl: "" },
    },
  };
}

function makeTask(overrides: Partial<HydratedGenerationTask> = {}): HydratedGenerationTask {
  return {
    id: "task-1",
    userId: "01900000-0000-7000-8000-000000000007",
    nodeId: "",
    type: "image",
    model: "image-public",
    protocol: null,
    optionId: "opt-1",
    executionSnapshot: null,
    prompt: "a cat",
    config: { quality: "auto", resolution: "1k", ratio: "1:1", n: 1 },
    refImages: [],
    refAudios: [],
    refVideos: [],
    resultUrls: [],
    resultText: null,
    status: "processing",
    error: null,
    errorCode: null,
    retryCount: 0,
    upstreamTaskId: null,
    startedAt: STARTED,
    completedAt: null,
    submissionState: "not_sent",
    nextPollAt: null,
    asyncPollAttempts: 0,
    createdAt: STARTED,
    updatedAt: STARTED,
    ...overrides,
  } as HydratedGenerationTask;
}

function makeTextTask(overrides: Partial<HydratedGenerationTask> = {}): HydratedGenerationTask {
  return makeTask({
    id: "task-t",
    type: "llm",
    model: "text-public",
    optionId: "opt-t",
    prompt: "你好",
    config: {},
    ...overrides,
  });
}

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

function stageSnapshotArg(callIndex = 0): ExecutionSnapshot {
  const call = mocks.stageTaskSnapshot.mock.calls[callIndex]!;
  const parsed = parseExecutionSnapshot(call[2] as string);
  expect(parsed).not.toBeNull();
  return parsed!;
}

function advanceSnapshotArg(callIndex = 0): ExecutionSnapshot {
  const call = mocks.advanceTaskRoute.mock.calls[callIndex]!;
  const parsed = parseExecutionSnapshot(call[2] as string);
  expect(parsed).not.toBeNull();
  return parsed!;
}

function failCall(index = 0): { error: string; errorCode?: string } {
  return mocks.safeFailTask.mock.calls[index]![1] as { error: string; errorCode?: string };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSetting.mockImplementation((key: string) => {
    if (key === "worker.async_poll_initial_delay_seconds") return 5;
    if (key === "storage.upstream_ref_delivery") return "signed-url";
    if (key === "worker.max_retries") return 3;
    return undefined;
  });
  mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph());
  mocks.stageTaskSnapshot.mockResolvedValue(true);
  mocks.advanceTaskRoute.mockResolvedValue(true);
  mocks.takeSubmissionGate.mockResolvedValue(true);
  mocks.releaseUnsentSubmission.mockResolvedValue(true);
  mocks.acceptUpstreamTask.mockResolvedValue(true);
  mocks.isTaskCancelled.mockResolvedValue(false);
  mocks.beginTaskDownload.mockResolvedValue(true);
  mocks.upsertTaskUpstreamResponse.mockResolvedValue(undefined);
  mocks.recordTaskUpstreamResponse.mockResolvedValue(true);
  mocks.beginTaskDownloadBestEffort.mockResolvedValue(undefined);
  mocks.resolveRefImages.mockImplementation(async (refs: string[]) => refs);
  mocks.resolveRefVideo.mockResolvedValue([]);
  mocks.resolveRefAudio.mockResolvedValue([]);
  mocks.resolveRefAudioInput.mockResolvedValue([]);
  mocks.safeCompleteTask.mockResolvedValue(true);
  mocks.safeFailTask.mockResolvedValue(true);
  mocks.finalizeGeneratedResult.mockResolvedValue(undefined);
  mocks.deferActiveTickOrThrow.mockResolvedValue(undefined);
  mocks.validateChannelTarget.mockResolvedValue(undefined);
  mocks.createChannelDispatcher.mockImplementation(() => ({ dispatcher: { tag: "disp" }, close: mocks.closeDispatcher }));
  mocks.closeDispatcher.mockResolvedValue(undefined);
  mocks.isRouteCooling.mockResolvedValue(false);
  mocks.recordRouteCooldown.mockResolvedValue(undefined);
  mocks.buildTaskUpstreamRequestRecord.mockImplementation(
    (input: TaskUpstreamRequestCaptureInput) => mocks.actualBuildTaskUpstreamRequestRecord!(input),
  );
});

function run(task: HydratedGenerationTask = makeTask()) {
  const signal = new AbortController().signal;
  const deferCtx = {} as TickDeferContext;
  return executePlatformSubmission(task, signal, deferCtx).then(() => ({ signal, deferCtx }));
}

describe("executePlatformSubmission：前置校验", () => {
  it("旧格式任务（option_id 为空）直接失败 generation.legacy_task_unsupported，不读目录不调上游", async () => {
    await run(makeTask({ optionId: null }));
    expect(failCall()).toEqual({ error: "旧格式任务不受支持，已停止执行", errorCode: "generation.legacy_task_unsupported" });
    expect(mocks.safeFailTask).toHaveBeenCalledWith("task-1", expect.objectContaining({ errorCode: "generation.legacy_task_unsupported" }), STARTED);
    expect(mocks.loadRuntimeCatalogGraph).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("已有 executionSnapshot 但解析失败时按快照损坏失败且无错误码", async () => {
    await run(makeTask({ executionSnapshot: "{bad json" }));
    expect(mocks.safeFailTask).toHaveBeenCalledWith("task-1", { error: SNAPSHOT_INVALID_MESSAGE, errorCode: undefined }, STARTED);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });
  it("缺少 paramSchema 的旧快照失败 generation.legacy_task_unsupported，不读目录不调上游", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(jsonResponse({ task_id: "up-x" }));
    await run();
    const snapshot = stageSnapshotArg();
    const legacy: Record<string, unknown> = { ...snapshot };
    delete legacy.paramSchema;
    vi.clearAllMocks();
    mocks.getSetting.mockImplementation((key: string) => {
      if (key === "worker.async_poll_initial_delay_seconds") return 5;
      if (key === "storage.upstream_ref_delivery") return "signed-url";
      if (key === "worker.max_retries") return 3;
      return undefined;
    });
    mocks.safeFailTask.mockResolvedValue(true);
    await run(makeTask({ executionSnapshot: JSON.stringify(legacy) }));
    expect(failCall()).toEqual({ error: "旧格式任务不受支持，已停止执行", errorCode: "generation.legacy_task_unsupported" });
    expect(mocks.loadRuntimeCatalogGraph).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("对外模型停用 / 选项停用时失败 generation.model_unavailable", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph({ modelEnabled: false }));
    await run();
    expect(failCall()).toEqual({ error: "所选模型或前台选项当前不可用", errorCode: "generation.model_unavailable" });
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();

    const graph = imageGraph();
    graph.models[0]!.options[0]!.enabled = false;
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graph);
    mocks.safeFailTask.mockClear();
    await run();
    expect(failCall().errorCode).toBe("generation.model_unavailable");
  });

  it("无任何用户可用线路时失败 generation.model_unavailable", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph({ routes: [] }));
    await run();
    expect(failCall()).toEqual({ error: "所选模型或前台选项当前不可用", errorCode: "generation.model_unavailable" });
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();
  });

  it("候选线路全部处于冷却期时失败 generation.route_unavailable", async () => {
    mocks.isRouteCooling.mockResolvedValue(true);
    await run();
    expect(failCall()).toEqual({ error: "当前选项没有可用线路", errorCode: "generation.route_unavailable" });
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("读取运行时目录异常时不写终态也不提交（等待租约恢复语义）", async () => {
    mocks.loadRuntimeCatalogGraph.mockRejectedValue(new Error("db down"));
    await run();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });
});

describe("executePlatformSubmission：首次提交", () => {
  it("固化快照 → 参考素材按 refDelivery 解析 → 闸门紧贴 fetch → 同步 URL 结果落库", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] }));
    await run();

    const snapshot = stageSnapshotArg();
    expect(snapshot).toMatchObject({
      version: 1,
      publicModel: { code: "image-public" },
      option: { id: "opt-1", name: "选项-opt-1" },
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "img-a",
      videoMode: null,
      route: { id: "r-a" },
      channelModelId: "cm-a",
      channelId: "ch-1",
      channel: { name: "ch-1", baseUrl: "https://ch-1.test/v1", apiKey: "key-a", headers: [{ name: "X-A", value: "1" }], proxyUrl: "" },
      refDelivery: { image: "url", video: "url", audio: "url" },
      attempts: [{ index: 0, routeId: "r-a", channelModelId: "cm-a", channelId: "ch-1", outcome: "pending" }],
    });
    expect(mocks.stageTaskSnapshot).toHaveBeenCalledWith("task-1", STARTED, expect.any(String), "openai-image");

    expect(mocks.resolveRefImages).toHaveBeenCalledWith([], "url");
    expect(mocks.resolveRefVideo).toHaveBeenCalledWith([], "url");
    expect(mocks.resolveRefAudio).toHaveBeenCalledWith([], "url");

    expect(mocks.validateChannelTarget).toHaveBeenCalledWith("https://ch-1.test/v1/images/generations");
    expect(mocks.createChannelDispatcher).toHaveBeenCalledWith("");
    expect(mocks.takeSubmissionGate).toHaveBeenCalledTimes(1);
    expect(mocks.takeSubmissionGate.mock.calls[0]![0]).toBe("task-1");
    expect(mocks.takeSubmissionGate.mock.calls[0]![1]).toBe(STARTED);
    expect(mocks.takeSubmissionGate.mock.calls[0]![2]).toEqual({
      attemptIndex: 0,
      method: "POST",
      url: "https://ch-1.test/v1/images/generations",
      body: { model: "img-a", prompt: "a cat", quality: "auto", resolution: "1k", size: "1:1", n: 1 },
    });
    expect(mocks.fetchChannel).toHaveBeenCalledWith({
      url: "https://ch-1.test/v1/images/generations",
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer key-a", "X-A": "1" },
      body: { model: "img-a", prompt: "a cat", quality: "auto", resolution: "1k", size: "1:1", n: 1 },
      dispatcher: { tag: "disp" },
      timeoutMs: 5000,
      signal: expect.any(AbortSignal),
    });
    // 闸门在出站准备之后、fetch 紧贴之前
    expect(mocks.takeSubmissionGate.mock.invocationCallOrder[0]!).toBeGreaterThan(
      mocks.validateChannelTarget.mock.invocationCallOrder[0]!,
    );
    expect(mocks.fetchChannel.mock.invocationCallOrder[0]!).toBeGreaterThan(
      mocks.takeSubmissionGate.mock.invocationCallOrder[0]!,
    );

    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.finalizeGeneratedResult).toHaveBeenCalledWith({
      taskId: "task-1",
      userId: "01900000-0000-7000-8000-000000000007",
      startedAt: STARTED,
      urls: ["https://cdn.test/out.png"],
      logLabel: "Failed to download result",
      logChannel: "executor",
      signal: expect.any(AbortSignal),
    });
    expect(mocks.recordTaskUpstreamResponse).toHaveBeenCalledWith({
      taskId: "task-1",
      kind: "submit",
      attemptIndex: 0,
      statusCode: 200,
      body: { data: [{ url: "https://cdn.test/out.png" }] },
    });
    expect(mocks.beginTaskDownloadBestEffort).toHaveBeenCalledWith(
      "task-1",
      STARTED,
      ["https://cdn.test/out.png"],
    );
    expect(mocks.deferActiveTickOrThrow).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("同步 base64 产物转换为 data URL", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ b64_json: "QUJD" }] }));
    await run();
    expect(mocks.finalizeGeneratedResult).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["data:image/png;base64,QUJD"] }),
    );
  });

  it("带参考图时优先 image.edits 并按解析后的 URL 写入请求体", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph());
    mocks.resolveRefImages.mockResolvedValue(["data:image/png;base64,QUFB"]);
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] }));
    await run(makeTask({ refImages: ["01900000-0000-7000-8000-000000000001/ab/abc.png"] }));
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://ch-1.test/v1/images/edits");
    expect(mocks.fetchChannel.mock.calls[0]![0].body.image_urls).toEqual(["data:image/png;base64,QUFB"]);
  });

  it("系统 refDelivery 为 base64 时 inherit 解析为 base64", async () => {
    mocks.getSetting.mockImplementation((key: string) => {
      if (key === "storage.upstream_ref_delivery") return "base64";
      if (key === "worker.async_poll_initial_delay_seconds") return 5;
      return undefined;
    });
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] }));
    await run();
    expect(stageSnapshotArg().refDelivery).toEqual({ image: "base64", video: "base64", audio: "base64" });
    expect(mocks.resolveRefImages).toHaveBeenCalledWith([], "base64");
  });

  it("异步受理写入 upstreamTaskId 并延迟首个轮询 tick", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ id: "up-1", status: "pending" }));
    const before = Date.now();
    const { deferCtx } = await run();
    expect(mocks.acceptUpstreamTask).toHaveBeenCalledTimes(1);
    const [taskId, upstreamId, startedAt, nextPollAt] = mocks.acceptUpstreamTask.mock.calls[0]!;
    expect(taskId).toBe("task-1");
    expect(upstreamId).toBe("up-1");
    expect(startedAt).toBe(STARTED);
    expect((nextPollAt as Date).getTime()).toBeGreaterThanOrEqual(before + 5000);
    expect((nextPollAt as Date).getTime()).toBeLessThanOrEqual(Date.now() + 5000);
    expect(mocks.deferActiveTickOrThrow).toHaveBeenCalledWith(deferCtx, "task-1", nextPollAt);
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });

  it("异步受理落库被守卫拒绝（失权 / 已取消）时静默结束，不失败不调度", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ task_id: "up-2" }));
    mocks.acceptUpstreamTask.mockResolvedValue(false);
    await run();
    expect(mocks.acceptUpstreamTask).toHaveBeenCalledTimes(1);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.deferActiveTickOrThrow).not.toHaveBeenCalled();
  });

  it("异步受理落库连续异常重试 3 次仍失败时按 submission_uncertain 收口", async () => {
    vi.useFakeTimers();
    try {
      mocks.fetchChannel.mockResolvedValue(jsonResponse({ task_id: "up-2b" }));
      mocks.acceptUpstreamTask.mockRejectedValue(new Error("db busy"));
      const pending = run();
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.acceptUpstreamTask).toHaveBeenCalledTimes(3);
    expect(failCall()).toMatchObject({ errorCode: "generation.submission_uncertain" });
    expect(mocks.deferActiveTickOrThrow).not.toHaveBeenCalled();
  });

  it("异步受理前任务已取消时跳过落库与调度", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ task_id: "up-3" }));
    mocks.isTaskCancelled.mockResolvedValue(true);
    await run();
    expect(mocks.acceptUpstreamTask).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.deferActiveTickOrThrow).not.toHaveBeenCalled();
  });

  it("2xx 既无产物也无任务 ID 时按上游无结果失败", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ status: "completed" }));
    await run();
    expect(failCall()).toEqual({ error: "Upstream returned neither result nor task_id", errorCode: "generation.upstream_no_result" });
  });

  it("非 2xx 错误体即使携带任务 ID 也不按异步受理，按上游拒绝失败", async () => {
    mocks.fetchChannel.mockResolvedValue(
      jsonResponse({ task_id: "up-err-body", error: { message: "bad request" } }, { status: 400 }),
    );
    await run();
    expect(mocks.acceptUpstreamTask).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
    expect(failCall()).toEqual({ error: "bad request", errorCode: undefined });
  });

  it("429 错误体携带任务 ID 时仅触发冷却换路，不按异步受理", async () => {
    mocks.fetchChannel
      .mockResolvedValueOnce(
        jsonResponse({ task_id: "up-err-429", error: { message: "rate limit" } }, { status: 429 }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: [{ url: "https://cdn.test/after-429.png" }] }));
    await run();
    expect(mocks.acceptUpstreamTask).not.toHaveBeenCalled();
    expect(mocks.recordRouteCooldown).toHaveBeenCalledTimes(1);
    expect(mocks.advanceTaskRoute).toHaveBeenCalledTimes(1);
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(2);
  });
});

describe("executePlatformSubmission：text 任务", () => {
  beforeEach(() => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(textGraph());
  });

  it("带图片时跳过未开启图片能力的线路并冻结所选线路输入能力；纯文本不受限制", async () => {
    const disabled = {
      ...channelModel({ id: "cm-no", channelId: "ch-t", upstreamModelKey: "gpt-4o", capability: "text", protocol: "openai-chat" }),
      textCapabilities: defaultTextCapabilities(),
    };
    const enabledCaps = defaultTextCapabilities();
    enabledCaps.input.images = { maxImages: 2, maxImageBytes: 5 * 1024 * 1024 };
    const enabled = {
      ...channelModel({ id: "cm-yes", channelId: "ch-t2", upstreamModelKey: "gpt-4o-vision", capability: "text", protocol: "openai-chat" }),
      textCapabilities: enabledCaps,
    };
    mocks.loadRuntimeCatalogGraph.mockResolvedValue({
      channels: [channel("ch-t"), channel("ch-t2")],
      channelModels: [disabled, enabled],
      models: [
        publicModel("text-public", "text", [
          option("opt-t", [route("r-no", "cm-no", 10), route("r-yes", "cm-yes", 5)]),
        ]),
      ],
      connections: {
        "ch-t": { id: "ch-t", baseUrl: "https://chat.test/v1", apiKey: "key-t", headers: [], proxyUrl: "" },
        "ch-t2": { id: "ch-t2", baseUrl: "https://vision.test/v1", apiKey: "key-v", headers: [], proxyUrl: "" },
      },
    });
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "ok" } }] }));

    await run(makeTextTask({ refImages: ["https://cdn.test/a.png"] }));
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://vision.test/v1/chat/completions");
    expect(stageSnapshotArg().textCapabilities).toEqual(enabledCaps);
    expect(mocks.resolveRefImages).toHaveBeenCalledWith(["https://cdn.test/a.png"], "url", 5 * 1024 * 1024);

    mocks.fetchChannel.mockClear();
    mocks.stageTaskSnapshot.mockClear();
    await run(makeTextTask());
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://chat.test/v1/chat/completions");
    expect(stageSnapshotArg().textCapabilities).toEqual(defaultTextCapabilities());
  });

  it("文本任务三类参考按快照能力解析；input_audio 走原始字节，请求体内容段顺序正确", async () => {
    const caps = defaultTextCapabilities();
    caps.input.images = { maxImages: 1, maxImageBytes: 1024 };
    caps.input.videos = { maxVideos: 1, maxVideoBytes: 2048 };
    caps.input.audios = { maxAudios: 1, maxAudioBytes: 4096 };
    const cm = {
      ...channelModel({ id: "cm-chat", channelId: "ch-t", upstreamModelKey: "gpt-4o", capability: "text", protocol: "openai-chat" }),
      textCapabilities: caps,
    };
    mocks.loadRuntimeCatalogGraph.mockResolvedValue({
      ...textGraph(),
      channelModels: [cm],
    });
    mocks.resolveRefImages.mockResolvedValueOnce(["https://cdn.test/a.png"]);
    mocks.resolveRefVideo.mockResolvedValueOnce(["https://cdn.test/v.mp4"]);
    mocks.resolveRefAudioInput.mockResolvedValueOnce([{ data: "UklGRg==", format: "wav" }]);
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "ok" } }] }));

    await run(makeTextTask({
      refImages: ["https://cdn.test/a.png"],
      refVideos: ["https://cdn.test/v.mp4"],
      refAudios: ["https://cdn.test/a.wav"],
    }));

    expect(mocks.resolveRefImages).toHaveBeenCalledWith(["https://cdn.test/a.png"], "url", 1024);
    expect(mocks.resolveRefVideo).toHaveBeenCalledWith(["https://cdn.test/v.mp4"], "url", 2048);
    expect(mocks.resolveRefAudioInput).toHaveBeenCalledWith(["https://cdn.test/a.wav"], 4096);
    expect(mocks.resolveRefAudio).not.toHaveBeenCalled();
    const body = mocks.fetchChannel.mock.calls[0]![0].body as {
      messages: Array<{ content: Array<{ type: string }> }>;
    };
    expect(body.messages[0]!.content.map((part) => part.type)).toEqual([
      "text",
      "image_url",
      "video_url",
      "input_audio",
    ]);
  });

  it("历史快照缺少 textCapabilities 且任务带图时明确失败，不发送上游", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "ok" } }] }));
    await run(makeTextTask());
    const snapshot = stageSnapshotArg();
    const legacy: Record<string, unknown> = { ...snapshot };
    delete legacy.textCapabilities;
    mocks.fetchChannel.mockClear();
    mocks.safeFailTask.mockClear();

    await run(makeTextTask({
      refImages: ["https://cdn.test/a.png"],
      executionSnapshot: JSON.stringify(legacy),
    }));
    expect(failCall()).toEqual({
      error: "当前文本模型未开启对应输入能力或素材数量超出限制",
      errorCode: "generation.model_unavailable",
    });
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("文本任务超出上下文预算时失败 generation.context_exceeded，不发送上游", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "ok" } }] }));
    await run(makeTextTask({ prompt: "字".repeat(80000) }));
    expect(failCall()).toMatchObject({ errorCode: "generation.context_exceeded" });
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("非流式 JSON 文本写入 resultText 并记录提交响应 JSON", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "你好世界" } }] }));
    await run(makeTextTask());
    expect(mocks.safeCompleteTask).toHaveBeenCalledWith("task-t", { resultText: "你好世界" }, STARTED);
    expect(mocks.recordTaskUpstreamResponse).toHaveBeenCalledWith({
      taskId: "task-t",
      kind: "submit",
      attemptIndex: 0,
      statusCode: 200,
      body: { choices: [{ message: { content: "你好世界" } }] },
    });
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://chat.test/v1/chat/completions");
    expect(mocks.fetchChannel.mock.calls[0]![0].body).toEqual({
      model: "gpt-4o",
      messages: [{ role: "user", content: "你好" }],
      max_tokens: 16384,
    });
  });

  it("非流式 JSON 文本响应缺少 application/json 头时仍按 JSON 内容记录", async () => {
    mocks.fetchChannel.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "你好世界" } }] })),
    );
    await run(makeTextTask());
    expect(mocks.recordTaskUpstreamResponse).toHaveBeenCalledWith({
      taskId: "task-t",
      kind: "submit",
      attemptIndex: 0,
      statusCode: 200,
      body: { choices: [{ message: { content: "你好世界" } }] },
    });
  });

  it("text 4xx 非 JSON 错误页不记录响应；SSE 流式响应也不记录", async () => {
    mocks.fetchChannel.mockResolvedValue(new Response("<html>bad request</html>", { status: 400 }));
    await run(makeTextTask());
    expect(mocks.recordTaskUpstreamResponse).not.toHaveBeenCalled();

    mocks.recordTaskUpstreamResponse.mockClear();
    mocks.fetchChannel.mockResolvedValue(
      new Response('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n'),
    );
    await run(makeTextTask());
    expect(mocks.recordTaskUpstreamResponse).not.toHaveBeenCalled();
  });

  it("SSE 流式响应累积增量文本", async () => {
    mocks.fetchChannel.mockResolvedValue(
      new Response(
        ['data: {"choices":[{"delta":{"content":"Hel"}}]}', 'data: {"choices":[{"delta":{"content":"lo"}}]}', "data: [DONE]", ""].join("\n"),
      ),
    );
    await run(makeTextTask());
    expect(mocks.safeCompleteTask).toHaveBeenCalledWith("task-t", { resultText: "Hello" }, STARTED);
  });

  it("无有效文本时失败 generation.upstream_no_result", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "" } }] }));
    await run(makeTextTask());
    expect(failCall()).toEqual({ error: "Upstream returned no text", errorCode: "generation.upstream_no_result" });
  });

  it("读取响应体失败时按结果不确定失败", async () => {
    mocks.fetchChannel.mockResolvedValue({
      ok: true,
      headers: new Headers(),
      text: async () => {
        throw new Error("socket closed");
      },
    } as unknown as Response);
    await run(makeTextTask());
    expect(failCall()).toEqual({
      error: "上游响应读取失败，提交结果不确定，已放弃重试",
      errorCode: "generation.submission_uncertain",
    });
  });

  it("响应处理抛出意外异常时收口为 submission_uncertain 并关闭 dispatcher", async () => {
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "ok" } }] }));
    mocks.safeCompleteTask.mockRejectedValue(new Error("db write failed"));
    await run(makeTextTask());
    expect(failCall()).toMatchObject({ errorCode: "generation.submission_uncertain" });
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });
});

describe("executePlatformSubmission：上游请求记录", () => {
  it("16:9 / 2K 像素映射时记录与 fetchChannel 实际入参一致", async () => {
    const template = buildExecutionTemplate("openai-image", "image", "img-a");
    const executionConfig = {
      ...template,
      mappings: template.mappings.map((mapping) =>
        mapping.source === "ratio"
          ? {
              ...mapping,
              sizeMode: "pixels" as const,
              sizeTable: { "2k": { "16:9": { width: 2048, height: 1152 } } },
            }
          : mapping,
      ),
    };
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph({ cmA: { executionConfig } }));
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] }));
    await run(makeTask({ config: { quality: "high", resolution: "2k", ratio: "16:9", n: 1 } }));

    const fetchArg = mocks.fetchChannel.mock.calls[0]![0];
    expect(fetchArg.body).toMatchObject({ size: "2048x1152" });
    expect(mocks.takeSubmissionGate).toHaveBeenCalledWith("task-1", STARTED, {
      attemptIndex: 0,
      method: "POST",
      url: fetchArg.url,
      body: fetchArg.body,
    });
  });

  it("首线路明确拒绝换路时两次尝试各记录一条，attemptIndex 递增且对应各自线路", async () => {
    mocks.fetchChannel
      .mockResolvedValueOnce(jsonResponse({ error: { message: "unauthorized" } }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ url: "https://cdn.test/fallback.png" }] }));
    await run();

    const records = mocks.takeSubmissionGate.mock.calls.map((call) => call[2]);
    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      attemptIndex: 0,
      method: "POST",
      url: "https://ch-1.test/v1/images/generations",
      body: mocks.fetchChannel.mock.calls[0]![0].body,
    });
    expect(records[1]).toEqual({
      attemptIndex: 1,
      method: "POST",
      url: "https://ch-2.test/v1/images/generations",
      body: mocks.fetchChannel.mock.calls[1]![0].body,
    });
  });

  it("闸门通过后 fetch 抛错时请求记录已提交，按结果不确定收口", async () => {
    mocks.fetchChannel.mockRejectedValue(new Error("fetch failed"));
    await run();

    expect(mocks.takeSubmissionGate).toHaveBeenCalledWith("task-1", STARTED, {
      attemptIndex: 0,
      method: "POST",
      url: "https://ch-1.test/v1/images/generations",
      body: expect.objectContaining({ model: "img-a", prompt: "a cat" }),
    });
    expect(mocks.takeSubmissionGate.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.fetchChannel.mock.invocationCallOrder[0]!,
    );
    expect(failCall()).toMatchObject({ errorCode: "generation.submission_uncertain" });
  });

  it("提交前出站校验失败时不构造请求记录", async () => {
    mocks.validateChannelTarget.mockRejectedValue(new OutboundError("ssrf_blocked"));
    await run();
    expect(mocks.buildTaskUpstreamRequestRecord).not.toHaveBeenCalled();
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
  });

  it("存储 key 参考素材按线路解析结果发送，记录只保存占位符", async () => {
    const storageKey = `01900000-0000-7000-8000-000000000001/aa/${"a".repeat(64)}.png`;
    mocks.resolveRefImages.mockResolvedValue(["https://bucket.test/signed?signature=secret-ref"]);
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] }));
    await run(makeTask({ refImages: [storageKey] }));

    const fetchBody = mocks.fetchChannel.mock.calls[0]![0].body;
    expect(fetchBody.image_urls).toEqual(["https://bucket.test/signed?signature=secret-ref"]);
    const record = mocks.takeSubmissionGate.mock.calls[0]![2];
    expect(record.body.image_urls).toEqual(["[storage-ref image #1: signed-url omitted]"]);
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain("secret-ref");
    expect(serialized).not.toContain("bucket.test");
  });

  it("记录脱敏内部异常时写安全占位并 warn，不阻断上游提交", async () => {
    mocks.buildTaskUpstreamRequestRecord.mockImplementation((input: TaskUpstreamRequestCaptureInput) => {
      const body: Record<string, unknown> = {};
      Object.defineProperty(body, "broken", {
        enumerable: true,
        get() {
          throw new Error("secret-boom");
        },
      });
      return mocks.actualBuildTaskUpstreamRequestRecord!({ ...input, body });
    });
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] }));
    await run();

    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
    const record = mocks.takeSubmissionGate.mock.calls[0]![2];
    expect(record).toEqual({
      attemptIndex: 0,
      method: "POST",
      url: "https://ch-1.test/v1/images/generations",
      body: { __capture_failed__: true },
    });
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "executor",
      expect.objectContaining({
        level: "warn",
        stage: "upstream_request_capture_failed",
        taskId: "task-1",
        attemptIndex: 0,
        errorName: "Error",
      }),
    );
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toContain("secret-boom");
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("记录构造自身抛出未预期异常时仍以安全占位继续提交", async () => {
    mocks.buildTaskUpstreamRequestRecord.mockImplementation(() => {
      throw new Error("unexpected-secret");
    });
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] }));
    await run();

    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
    expect(mocks.takeSubmissionGate).toHaveBeenCalledWith("task-1", STARTED, {
      attemptIndex: 0,
      method: "POST",
      url: "https://ch-1.test/v1/images/generations",
      body: { __capture_failed__: true },
    });
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "executor",
      expect.objectContaining({ level: "warn", stage: "upstream_request_capture_failed" }),
    );
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toContain("unexpected-secret");
  });
});

describe("executePlatformSubmission：明确拒绝与冷却切换", () => {
  it("401 冷却渠道并切换到后备线路，写入新快照后重新提交成功", async () => {
    mocks.fetchChannel
      .mockResolvedValueOnce(jsonResponse({ error: { message: "unauthorized" } }, { status: 401, headers: { "Retry-After": "120" } }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ url: "https://cdn.test/fallback.png" }] }));
    await run();

    expect(mocks.recordRouteCooldown).toHaveBeenCalledWith({
      status: 401,
      channelId: "ch-1",
      channelModelId: "cm-a",
      retryAfter: "120",
    });
    expect(mocks.advanceTaskRoute).toHaveBeenCalledTimes(1);
    expect(mocks.advanceTaskRoute).toHaveBeenCalledWith("task-1", STARTED, expect.any(String), "openai-image");
    const next = advanceSnapshotArg();
    expect(next.channelId).toBe("ch-2");
    expect(next.channelModelId).toBe("cm-b");
    expect(next.channel).toEqual({ name: "ch-2", baseUrl: "https://ch-2.test/v1", apiKey: "key-b", headers: [], proxyUrl: "http://proxy.test:8080" });
    expect(next.route.id).toBe("r-b");
    expect(next.attempts).toEqual([
      { index: 0, routeId: "r-a", channelModelId: "cm-a", channelId: "ch-1", outcome: "rejected" },
      { index: 1, routeId: "r-b", channelModelId: "cm-b", channelId: "ch-2", outcome: "pending" },
    ]);

    expect(mocks.createChannelDispatcher).toHaveBeenCalledTimes(2);
    expect(mocks.createChannelDispatcher).toHaveBeenNthCalledWith(2, "http://proxy.test:8080");
    expect(mocks.takeSubmissionGate).toHaveBeenCalledTimes(2);
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(2);
    expect(mocks.fetchChannel.mock.calls[1]![0]).toMatchObject({
      url: "https://ch-2.test/v1/images/generations",
      headers: { "Content-Type": "application/json", Authorization: "Bearer key-b" },
      body: { model: "img-b", prompt: "a cat", quality: "auto", resolution: "1k", size: "1:1", n: 1 },
    });
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(2);
    expect(mocks.finalizeGeneratedResult).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["https://cdn.test/fallback.png"] }),
    );
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("404 冷却渠道模型并按同选项未尝试线路切换", async () => {
    mocks.fetchChannel
      .mockResolvedValueOnce(jsonResponse({ error: { message: "model missing" } }, { status: 404 }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ url: "https://cdn.test/fallback2.png" }] }));
    await run();
    expect(mocks.recordRouteCooldown).toHaveBeenCalledWith(
      expect.objectContaining({ status: 404, channelId: "ch-1", channelModelId: "cm-a" }),
    );
    const next = advanceSnapshotArg();
    expect(next.attempts[0]!.outcome).toBe("rejected");
    expect(next.route.id).toBe("r-b");
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("429 记录冷却并传递 Retry-After 后切换", async () => {
    mocks.fetchChannel
      .mockResolvedValueOnce(jsonResponse({ error: { message: "rate limit" } }, { status: 429, headers: { "Retry-After": "60" } }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ url: "https://cdn.test/fallback3.png" }] }));
    await run();
    expect(mocks.recordRouteCooldown).toHaveBeenCalledWith(
      expect.objectContaining({ status: 429, retryAfter: "60" }),
    );
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("403 冷却渠道且无后备线路时按最后一次上游拒绝收口（保留可读上游说明）", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph({ routes: [route("r-a", "cm-a", 10)] }));
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ error: { message: "forbidden key" } }, { status: 403 }));
    await run();
    expect(mocks.recordRouteCooldown).toHaveBeenCalledWith(
      expect.objectContaining({ status: 403, channelId: "ch-1", channelModelId: "cm-a" }),
    );
    expect(mocks.advanceTaskRoute).not.toHaveBeenCalled();
    expect(failCall()).toEqual({ error: "forbidden key", errorCode: undefined });
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
  });

  it("后备线路也明确拒绝时无可用后备，按最后一次拒绝结果失败", async () => {
    mocks.fetchChannel
      .mockResolvedValueOnce(jsonResponse({ error: { message: "unauthorized" } }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse("gateway says no", { status: 403 }));
    await run();
    expect(mocks.recordRouteCooldown).toHaveBeenCalledTimes(2);
    expect(mocks.advanceTaskRoute).toHaveBeenCalledTimes(1);
    expect(mocks.safeFailTask).toHaveBeenCalledWith(
      "task-1",
      { error: "gateway says no", errorCode: undefined },
      STARTED,
    );
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(2);
  });

  it("冷却后读取最新配置失败时按最后一次明确拒绝收口，不滞留 in_flight", async () => {
    mocks.loadRuntimeCatalogGraph
      .mockResolvedValueOnce(imageGraph())
      .mockRejectedValueOnce(new Error("db down"));
    mocks.fetchChannel.mockResolvedValueOnce(
      jsonResponse({ error: { message: "unauthorized" } }, { status: 401 }),
    );
    await run();
    expect(mocks.recordRouteCooldown).toHaveBeenCalledTimes(1);
    expect(mocks.advanceTaskRoute).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).toHaveBeenCalledWith(
      "task-1",
      { error: "unauthorized", errorCode: undefined },
      STARTED,
    );
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
    expect(mocks.deferActiveTickOrThrow).not.toHaveBeenCalled();
  });

  it("400 / 422 等其他明确拒绝 4xx 不冷却、不切换，直接按上游拒绝失败", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(jsonResponse({ error: { message: "bad prompt" } }, { status: 400 }));
    await run();
    expect(mocks.recordRouteCooldown).not.toHaveBeenCalled();
    expect(mocks.advanceTaskRoute).not.toHaveBeenCalled();
    expect(failCall()).toEqual({ error: "bad prompt", errorCode: undefined });
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);

    mocks.safeFailTask.mockClear();
    mocks.fetchChannel.mockReset();
    mocks.fetchChannel.mockResolvedValueOnce(new Response("<html>bad</html>", { status: 422 }));
    await run();
    expect(failCall()).toEqual({ error: "<html>bad</html>", errorCode: undefined });

    mocks.safeFailTask.mockClear();
    mocks.fetchChannel.mockReset();
    mocks.fetchChannel.mockResolvedValueOnce(new Response("", { status: 422 }));
    await run();
    expect(failCall()).toEqual({ error: "HTTP 422", errorCode: "generation.upstream_http_error" });
  });
});

describe("executePlatformSubmission：结果不确定（不冷却、不切换、不重发）", () => {
  it("5xx 失败 generation.submission_uncertain", async () => {
    mocks.fetchChannel.mockResolvedValue(new Response("internal error", { status: 500 }));
    await run();
    expect(failCall()).toEqual({
      error: "上游提交结果不确定（HTTP 500），为避免重复提交已放弃重试",
      errorCode: "generation.submission_uncertain",
    });
    expect(mocks.recordRouteCooldown).not.toHaveBeenCalled();
    expect(mocks.advanceTaskRoute).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
  });

  it.each([408, 425, 302])("HTTP %i 视为结果不确定", async (status) => {
    mocks.fetchChannel.mockResolvedValue(new Response("", { status }));
    await run();
    expect(failCall()).toEqual({
      error: `上游提交结果不确定（HTTP ${status}），为避免重复提交已放弃重试`,
      errorCode: "generation.submission_uncertain",
    });
    expect(mocks.recordRouteCooldown).not.toHaveBeenCalled();
    expect(mocks.advanceTaskRoute).not.toHaveBeenCalled();
  });

  it("网络异常 / 超时失败 submission_uncertain 且不切换", async () => {
    mocks.fetchChannel.mockRejectedValue(new Error("fetch failed"));
    await run();
    expect(failCall()).toEqual({
      error: "上游提交结果不确定（网络异常或超时），为避免重复提交已放弃重试",
      errorCode: "generation.submission_uncertain",
    });
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.advanceTaskRoute).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
  });

  it("2xx 响应体无法解析为 JSON 时失败 submission_uncertain，并记录 raw 提交返回", async () => {
    mocks.fetchChannel.mockResolvedValue(new Response("not json", { status: 200 }));
    await run();
    expect(failCall()).toEqual({
      error: "上游响应解析失败，提交结果不确定，已放弃重试",
      errorCode: "generation.submission_uncertain",
    });
    expect(mocks.recordTaskUpstreamResponse).toHaveBeenCalledWith({
      taskId: "task-1",
      kind: "submit",
      attemptIndex: 0,
      statusCode: 200,
      body: { raw: "not json" },
    });
    expect(mocks.advanceTaskRoute).not.toHaveBeenCalled();
  });

  it("非 2xx 错误响应记录提交返回原始正文（非 JSON 存 raw）", async () => {
    mocks.fetchChannel.mockResolvedValue(new Response("<html>bad request</html>", { status: 400 }));
    await run();
    expect(mocks.recordTaskUpstreamResponse).toHaveBeenCalledWith({
      taskId: "task-1",
      kind: "submit",
      attemptIndex: 0,
      statusCode: 400,
      body: { raw: "<html>bad request</html>" },
    });
    expect(mocks.safeFailTask).toHaveBeenCalled();
  });
});

describe("executePlatformSubmission：提交前失败", () => {
  it("参考素材解析失败按 generation.reference_unavailable 失败且不切换", async () => {
    mocks.resolveRefImages.mockRejectedValue(new Error("missing file"));
    await run(makeTask({ refImages: ["01900000-0000-7000-8000-000000000001/ab/abc.png"] }));
    expect(failCall()).toEqual({ error: "参考素材读取失败", errorCode: "generation.reference_unavailable" });
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("参考素材解析抛出 GenerationFailureError 时保留其文案与错误码", async () => {
    mocks.resolveRefImages.mockRejectedValue(new GenerationFailureError("参考图签名失败", "generation.reference_unavailable"));
    await run(makeTask({ refImages: ["01900000-0000-7000-8000-000000000001/ab/abc.png"] }));
    expect(failCall()).toEqual({ error: "参考图签名失败", errorCode: "generation.reference_unavailable" });
  });

  it("生成端点未配置时失败 generation.endpoint_missing", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph({ cmA: { executionConfig: { ...buildExecutionTemplate("openai-image", "image", "img-a"), endpoints: {} } } }));
    await run();
    expect(failCall()).toEqual({
      error: "Upstream generation endpoint is not configured (image.generations)",
      errorCode: "generation.endpoint_missing",
    });
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("SSRF 拦截失败 generation.ssrf_blocked", async () => {
    mocks.validateChannelTarget.mockRejectedValue(new OutboundError("ssrf_blocked"));
    await run();
    expect(failCall()).toEqual({ error: "上游地址被 SSRF 防护拦截", errorCode: "generation.ssrf_blocked" });
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("代理配置无效等出站准备失败按 generation.network_error 失败", async () => {
    mocks.createChannelDispatcher.mockImplementation(() => {
      throw new OutboundError("invalid_proxy");
    });
    await run();
    expect(failCall()).toEqual({ error: "渠道连接配置无效", errorCode: "generation.network_error" });
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("提交闸门事务抛错时关闭 dispatcher 并向上抛出，不发送上游请求", async () => {
    mocks.takeSubmissionGate.mockRejectedValue(new Error("db down"));
    await expect(run()).rejects.toThrow("db down");
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("提交闸门拒绝（失权或已被占用）时关闭 dispatcher 且不发送、不写终态", async () => {
    mocks.takeSubmissionGate.mockResolvedValue(false);
    await run();
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.deferActiveTickOrThrow).not.toHaveBeenCalled();
  });
});

describe("executePlatformSubmission：中止（abort）", () => {
  function runWith(controller: AbortController, task: HydratedGenerationTask = makeTask()) {
    const deferCtx = {} as TickDeferContext;
    return executePlatformSubmission(task, controller.signal, deferCtx);
  }

  it("入口已中止时不读目录、不固化快照、不写终态、不发送", async () => {
    const controller = new AbortController();
    controller.abort();
    await runWith(controller);
    expect(mocks.loadRuntimeCatalogGraph).not.toHaveBeenCalled();
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("参考素材解析期间中止：不按失败收口，也不进入闸门或发送", async () => {
    const controller = new AbortController();
    mocks.resolveRefImages.mockImplementation(async () => {
      controller.abort();
      return [];
    });
    await runWith(controller);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.logEvent).toHaveBeenCalledWith("executor", expect.objectContaining({ stage: "reference_aborted", taskId: "task-1" }));
  });

  it("参考素材解析失败时已中止：按中止处理而非 reference_unavailable 失败", async () => {
    const controller = new AbortController();
    mocks.resolveRefImages.mockImplementation(async () => {
      controller.abort();
      throw new Error("missing file");
    });
    await runWith(controller);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("出站校验期间中止：不创建 dispatcher、不进闸门、不写终态", async () => {
    const controller = new AbortController();
    mocks.validateChannelTarget.mockImplementation(async () => {
      controller.abort();
    });
    await runWith(controller);
    expect(mocks.createChannelDispatcher).not.toHaveBeenCalled();
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("构造请求记录后中止：关闭 dispatcher、不进闸门、不写终态", async () => {
    const controller = new AbortController();
    mocks.buildTaskUpstreamRequestRecord.mockImplementation((input: TaskUpstreamRequestCaptureInput) => {
      controller.abort();
      return mocks.actualBuildTaskUpstreamRequestRecord!(input);
    });
    await runWith(controller);
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("闸门通过后中止：回退闸门并删除请求记录，不发送、不写终态", async () => {
    const controller = new AbortController();
    mocks.takeSubmissionGate.mockImplementation(async () => {
      controller.abort();
      return true;
    });
    await runWith(controller);
    expect(mocks.releaseUnsentSubmission).toHaveBeenCalledWith("task-1", STARTED, 0);
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "executor",
      expect.objectContaining({ stage: "submission_aborted_unsent", taskId: "task-1" }),
    );
  });

  it("闸门后中止且回退未命中 / 回退异常：仍关闭 dispatcher，不发送、不写终态", async () => {
    const controller = new AbortController();
    mocks.takeSubmissionGate.mockImplementation(async () => {
      controller.abort();
      return true;
    });
    mocks.releaseUnsentSubmission.mockResolvedValue(false);
    await runWith(controller);
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();

    vi.clearAllMocks();
    const controller2 = new AbortController();
    mocks.takeSubmissionGate.mockImplementation(async () => {
      controller2.abort();
      return true;
    });
    mocks.releaseUnsentSubmission.mockRejectedValue(new Error("db down"));
    await runWith(controller2);
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "executor",
      expect.objectContaining({ level: "error", stage: "submission_release_failed", taskId: "task-1" }),
    );
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "executor",
      expect.objectContaining({ stage: "submission_abort_release_lost", taskId: "task-1" }),
    );
  });

  it("已进入 fetch 后中止仍按结果不确定收口（不误判为未发送）", async () => {
    const controller = new AbortController();
    mocks.fetchChannel.mockImplementation(async () => {
      controller.abort();
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    await runWith(controller);
    expect(mocks.releaseUnsentSubmission).not.toHaveBeenCalled();
    expect(failCall().errorCode).toBe("generation.submission_uncertain");
  });

  it("已有快照恢复准备期间中止：不运行尝试、不写终态、不发送", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(jsonResponse({ task_id: "up-x" }));
    await run();
    const snapshot = stageSnapshotArg();
    mocks.fetchChannel.mockReset();
    vi.clearAllMocks();
    mocks.isRouteCooling.mockResolvedValue(false);
    const controller = new AbortController();
    mocks.loadRuntimeCatalogGraph.mockImplementation(async () => {
      controller.abort();
      return imageGraph();
    });
    await runWith(controller, makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });
});

describe("executePlatformSubmission：已有快照恢复", () => {
  async function snapshotFromFirstRun(): Promise<ExecutionSnapshot> {
    mocks.fetchChannel.mockResolvedValueOnce(jsonResponse({ task_id: "up-x" }));
    await run();
    return stageSnapshotArg();
  }

  it("未冷却时直接复用已有快照（不重新固化），并使用快照中的渠道连接而非当前配置", async () => {
    const snapshot = await snapshotFromFirstRun();
    snapshot.channel.baseUrl = "https://frozen.test/v1";
    mocks.stageTaskSnapshot.mockClear();
    mocks.fetchChannel.mockReset();
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/resumed.png" }] }));

    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://frozen.test/v1/images/generations");
    expect(mocks.fetchChannel.mock.calls[0]![0].headers.Authorization).toBe("Bearer key-a");
    expect(mocks.finalizeGeneratedResult).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["https://cdn.test/resumed.png"] }),
    );
  });

  it("已固化线路的后续渠道模型配置修改不影响恢复执行", async () => {
    const snapshot = await snapshotFromFirstRun();
    const graph = imageGraph();
    graph.channelModels[0] = { ...graph.channelModels[0]!, protocol: "ark-image" };
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graph);
    mocks.fetchChannel.mockReset();
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/frozen.png" }] }));

    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://ch-1.test/v1/images/generations");
    expect(mocks.fetchChannel.mock.calls[0]![0].body).toMatchObject({ model: "img-a", size: "1:1" });
    expect(mocks.finalizeGeneratedResult).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["https://cdn.test/frozen.png"] }),
    );
  });

  it("冻结线路已进入冷却期时排除已尝试线路重新选路并固化附加尝试的新快照", async () => {
    const snapshot = await snapshotFromFirstRun();
    mocks.stageTaskSnapshot.mockClear();
    mocks.isRouteCooling.mockImplementation(async (_channelId: string, channelModelId: string) => channelModelId === "cm-a");
    mocks.fetchChannel.mockReset();
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/resumed-fallback.png" }] }));

    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(mocks.stageTaskSnapshot).toHaveBeenCalledTimes(1);
    const staged = stageSnapshotArg();
    expect(staged.channelId).toBe("ch-2");
    expect(staged.attempts).toEqual([
      { index: 0, routeId: "r-a", channelModelId: "cm-a", channelId: "ch-1", outcome: "failed" },
      { index: 1, routeId: "r-b", channelModelId: "cm-b", channelId: "ch-2", outcome: "pending" },
    ]);
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://ch-2.test/v1/images/generations");
  });

  it("冻结线路冷却且其余候选也冷却时失败 generation.route_unavailable", async () => {
    const snapshot = await snapshotFromFirstRun();
    mocks.stageTaskSnapshot.mockClear();
    mocks.isRouteCooling.mockResolvedValue(true);
    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(failCall()).toEqual({ error: "当前选项没有可用线路", errorCode: "generation.route_unavailable" });
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
  });

  it("冻结线路已停用或移除但存在其他用户可用线路时重新选路并固化新快照", async () => {
    const snapshot = await snapshotFromFirstRun();
    mocks.stageTaskSnapshot.mockClear();
    const graph = imageGraph();
    graph.models[0]!.options[0]!.routes[0]!.enabled = false;
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graph);
    mocks.fetchChannel.mockReset();
    mocks.fetchChannel.mockResolvedValue(jsonResponse({ data: [{ url: "https://cdn.test/reselected.png" }] }));

    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(mocks.stageTaskSnapshot).toHaveBeenCalledTimes(1);
    const staged = stageSnapshotArg();
    expect(staged.channelId).toBe("ch-2");
    expect(staged.route.id).toBe("r-b");
    expect(staged.attempts).toEqual([
      { index: 0, routeId: "r-a", channelModelId: "cm-a", channelId: "ch-1", outcome: "failed" },
      { index: 1, routeId: "r-b", channelModelId: "cm-b", channelId: "ch-2", outcome: "pending" },
    ]);
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://ch-2.test/v1/images/generations");
  });

  it("冻结线路停用且无其他用户可用线路时失败 generation.model_unavailable", async () => {
    const snapshot = await snapshotFromFirstRun();
    mocks.stageTaskSnapshot.mockClear();
    const graph = imageGraph();
    graph.models[0]!.options[0]!.routes = [route("r-a", "cm-a", 10)];
    graph.models[0]!.options[0]!.routes[0]!.enabled = false;
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graph);
    mocks.fetchChannel.mockClear();

    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(failCall()).toEqual({ error: "所选模型或前台选项当前不可用", errorCode: "generation.model_unavailable" });
  });

  it("恢复时选项没有任何用户可用线路失败 generation.model_unavailable", async () => {
    const snapshot = await snapshotFromFirstRun();
    mocks.stageTaskSnapshot.mockClear();
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph({ routes: [] }));
    mocks.fetchChannel.mockClear();

    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(failCall()).toEqual({ error: "所选模型或前台选项当前不可用", errorCode: "generation.model_unavailable" });
  });

  it("单线路选项冻结线路冷却且已尝试时失败 generation.route_unavailable（不误报 model_unavailable）", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph({ routes: [route("r-a", "cm-a", 10)] }));
    const snapshot = await snapshotFromFirstRun();
    mocks.stageTaskSnapshot.mockClear();
    mocks.isRouteCooling.mockResolvedValue(true);
    mocks.fetchChannel.mockClear();

    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(mocks.stageTaskSnapshot).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(failCall()).toEqual({ error: "当前选项没有可用线路", errorCode: "generation.route_unavailable" });
  });

  it("恢复时目标模型 / 选项 / 渠道模型 / 渠道已停用失败 generation.model_unavailable", async () => {
    const snapshot = await snapshotFromFirstRun();
    mocks.fetchChannel.mockClear();

    mocks.loadRuntimeCatalogGraph.mockResolvedValue(imageGraph({ modelEnabled: false }));
    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(failCall().errorCode).toBe("generation.model_unavailable");

    mocks.safeFailTask.mockClear();
    const graph = imageGraph();
    graph.channelModels[0]!.enabled = false;
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graph);
    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(failCall().errorCode).toBe("generation.model_unavailable");

    mocks.safeFailTask.mockClear();
    const graph2 = imageGraph();
    graph2.channels[0]!.enabled = false;
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graph2);
    await run(makeTask({ executionSnapshot: JSON.stringify(snapshot) }));
    expect(failCall().errorCode).toBe("generation.model_unavailable");
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });
});
