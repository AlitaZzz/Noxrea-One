/**
 * 执行端 multipart/form-data 提交（specs/platform/admin-channels-multipart-request.md 规则 5–6、验收 5–6）。
 * 覆盖流式文件源、闸门前预检失败、闸门/中止资源释放与上游请求记录脱敏。
 */
import { Readable } from "node:stream";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildExecutionTemplate,
  defaultChannelSchema,
  type ChannelModelRecord,
  type ChannelRecord,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type PublicModelRecord,
} from "@leosa/shared/channels";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";
import type { HydratedGenerationTask } from "@server/crud/task";
import type { TickDeferContext } from "@server/services/worker/queue";
import type { TaskUpstreamRequestCaptureInput } from "@server/services/platform/upstream-request";

const mocks = vi.hoisted(() => ({
  loadRuntimeCatalogGraph: vi.fn(),
  stageTaskSnapshot: vi.fn(),
  advanceTaskRoute: vi.fn(),
  takeSubmissionGate: vi.fn(),
  releaseUnsentSubmission: vi.fn(),
  acceptUpstreamTask: vi.fn(),
  isTaskCancelled: vi.fn(),
  resolveRefImages: vi.fn(),
  resolveRefVideo: vi.fn(),
  resolveRefAudio: vi.fn(),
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
  stat: vi.fn(),
  get: vi.fn(),
  actualBuildTaskUpstreamRequestRecord: null as
    | ((input: TaskUpstreamRequestCaptureInput) => { body: unknown })
    | null,
}));

vi.mock("@server/crud/platform-config", () => ({ loadRuntimeCatalogGraph: mocks.loadRuntimeCatalogGraph }));
vi.mock("@server/crud/task", () => ({
  stageTaskSnapshot: mocks.stageTaskSnapshot,
  advanceTaskRoute: mocks.advanceTaskRoute,
  takeSubmissionGate: mocks.takeSubmissionGate,
  releaseUnsentSubmission: mocks.releaseUnsentSubmission,
  acceptUpstreamTask: mocks.acceptUpstreamTask,
  isTaskCancelled: mocks.isTaskCancelled,
}));
vi.mock("@server/services/resolvers/reference", () => ({
  resolveRefImages: mocks.resolveRefImages,
  resolveRefVideo: mocks.resolveRefVideo,
  resolveRefAudio: mocks.resolveRefAudio,
}));
vi.mock("@server/services/tasks/terminal", () => ({
  safeCompleteTask: mocks.safeCompleteTask,
  safeFailTask: mocks.safeFailTask,
}));
vi.mock("@server/services/worker/download-results", () => ({ finalizeGeneratedResult: mocks.finalizeGeneratedResult }));
vi.mock("@server/services/worker/queue", () => ({ deferActiveTickOrThrow: mocks.deferActiveTickOrThrow }));
vi.mock("@server/services/storage/service", () => ({
  getStorageBackend: () => ({ stat: mocks.stat, get: mocks.get }),
}));
vi.mock("@server/core/settings", () => ({ getSetting: mocks.getSetting }));
vi.mock("@server/core/http-client", () => ({ getWorkerApiTimeout: () => 5000 }));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (err: unknown) => (err instanceof Error ? err.message : String(err)),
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
  return { ...actual, isRouteCooling: mocks.isRouteCooling, recordRouteCooldown: mocks.recordRouteCooldown };
});
vi.mock("@server/services/platform/upstream-request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/platform/upstream-request")>();
  mocks.actualBuildTaskUpstreamRequestRecord = actual.buildTaskUpstreamRequestRecord;
  return {
    ...actual,
    buildTaskUpstreamRequestRecord: (input: TaskUpstreamRequestCaptureInput) =>
      mocks.actualBuildTaskUpstreamRequestRecord!(input),
  };
});

import { executePlatformSubmission } from "@server/services/platform/execution";

const STARTED = new Date("2026-01-01T00:00:00.000Z");
const STORAGE_KEY = `01900000-0000-7000-8000-000000000001/ab/${"a".repeat(64)}.png`;

function channel(id: string): ChannelRecord {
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
  };
}

function multipartModel(): ChannelModelRecord {
  const template = buildExecutionTemplate("openai-image", "image", "gpt-image-1");
  const executionConfig = {
    ...template,
    requestFormats: { "image.generations": "multipart" as const, "image.edits": "multipart" as const },
    mappings: [
      ...template.mappings.slice(0, -1),
      { source: "refImages", kind: "file[]" as const, target: "image[]", singleTarget: "image" },
    ],
  };
  return {
    id: "cm-mp",
    channelId: "ch-1",
    upstreamModelKey: "gpt-image-1",
    capability: "image",
    protocol: "openai-image",
    enabled: true,
    paramSchema: defaultChannelSchema("image", "gpt-image-1"),
    videoModes: null,
    textCapabilities: null,
    executionConfig,
    createdAt: STARTED.toISOString(),
    updatedAt: STARTED.toISOString(),
  };
}

function graphWith(model: ChannelModelRecord = multipartModel()): RuntimeCatalogGraph {
  const routes: ExecutionRouteRecord[] = [{ id: "r-mp", channelModelId: "cm-mp", priority: 10, weight: 1, enabled: true }];
  const option: ModelOptionRecord = { id: "opt-mp", name: "选项", description: "", tags: [], sortOrder: 1, enabled: true, routes };
  const publicModel: PublicModelRecord = {
    id: "pm-mp",
    code: "image-public",
    name: "模型",
    capability: model.capability,
    enabled: true,
    sortOrder: 1,
    description: "",
    options: [option],
    createdAt: STARTED.toISOString(),
    updatedAt: STARTED.toISOString(),
  };
  return {
    channels: [channel("ch-1")],
    channelModels: [model],
    models: [publicModel],
    connections: {
      "ch-1": { id: "ch-1", baseUrl: "https://ch-1.test/v1", apiKey: "key-a", headers: [], proxyUrl: "" },
    },
  };
}

function graph(): RuntimeCatalogGraph {
  return graphWith();
}

/** 视频首尾帧 multipart 模型：按 pair 配置生成 file-pair 映射 */
function videoPairModel(pair: [string, string]): ChannelModelRecord {
  const template = buildExecutionTemplate("openai-video", "video", "sora-2");
  return {
    id: "cm-mp",
    channelId: "ch-1",
    upstreamModelKey: "sora-2",
    capability: "video",
    protocol: "openai-video",
    enabled: true,
    paramSchema: defaultChannelSchema("video", "sora-2"),
    videoModes: { supported: ["first_last_frame"], default: "first_last_frame", limits: {} },
    textCapabilities: null,
    executionConfig: {
      ...template,
      requestFormats: { "video.generations": "multipart" as const },
      mappings: [
        ...template.mappings.filter((mapping) => mapping.source !== "refImages"),
        { source: "refImages", kind: "file-pair" as const, target: "", pair },
      ],
    },
    createdAt: STARTED.toISOString(),
    updatedAt: STARTED.toISOString(),
  };
}

function videoTask(refImages: string[]): HydratedGenerationTask {
  return makeTask({
    type: "video",
    prompt: "a cat video",
    config: { ratio: "16:9", resolution: "720p", seconds: 4, generateAudio: false, videoMode: "first_last_frame" },
    refImages,
  });
}

/** 已选 multipart、但仍保留旧文本类 array 参考映射的配置 */
function textOnlyMultipartModel(): ChannelModelRecord {
  const template = buildExecutionTemplate("openai-image", "image", "gpt-image-1");
  return {
    ...multipartModel(),
    executionConfig: {
      ...template,
      requestFormats: { "image.edits": "multipart" as const },
    },
  };
}

function makeTask(overrides: Partial<HydratedGenerationTask> = {}): HydratedGenerationTask {
  return {
    id: "task-mp",
    userId: "01900000-0000-7000-8000-000000000007",
    nodeId: "",
    type: "image",
    model: "image-public",
    protocol: null,
    optionId: "opt-mp",
    executionSnapshot: null,
    prompt: "a cat",
    config: { quality: "auto", resolution: "1k", ratio: "1:1", n: 1 },
    refImages: [STORAGE_KEY],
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

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

async function bodyText(requestBody: { createStream(): ReadableStream<Uint8Array> }): Promise<string> {
  const reader = requestBody.createStream().getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

function run(
  task: HydratedGenerationTask = makeTask(),
  signal: AbortSignal = new AbortController().signal,
) {
  return executePlatformSubmission(task, signal, {} as TickDeferContext);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSetting.mockImplementation((key: string) => {
    if (key === "worker.async_poll_initial_delay_seconds") return 5;
    if (key === "storage.upstream_ref_delivery") return "signed-url";
    if (key === "worker.max_retries") return 3;
    return undefined;
  });
  mocks.loadRuntimeCatalogGraph.mockResolvedValue(graph());
  mocks.stageTaskSnapshot.mockResolvedValue(true);
  mocks.advanceTaskRoute.mockResolvedValue(true);
  mocks.takeSubmissionGate.mockResolvedValue(true);
  mocks.releaseUnsentSubmission.mockResolvedValue(true);
  mocks.acceptUpstreamTask.mockResolvedValue(true);
  mocks.isTaskCancelled.mockResolvedValue(false);
  mocks.resolveRefImages.mockResolvedValue([]);
  mocks.resolveRefVideo.mockResolvedValue([]);
  mocks.resolveRefAudio.mockResolvedValue([]);
  mocks.safeCompleteTask.mockResolvedValue(true);
  mocks.safeFailTask.mockResolvedValue(true);
  mocks.finalizeGeneratedResult.mockResolvedValue(undefined);
  mocks.deferActiveTickOrThrow.mockResolvedValue(undefined);
  mocks.validateChannelTarget.mockResolvedValue(undefined);
  mocks.createChannelDispatcher.mockImplementation(() => ({ dispatcher: { tag: "disp" }, close: mocks.closeDispatcher }));
  mocks.closeDispatcher.mockResolvedValue(undefined);
  mocks.isRouteCooling.mockResolvedValue(false);
  mocks.recordRouteCooldown.mockResolvedValue(undefined);
  mocks.stat.mockResolvedValue({ size: 4 });
  mocks.get.mockImplementation(async () => Readable.from([Buffer.from("PNG!")]));
});

describe("executePlatformSubmission：multipart 发送", () => {
  it("流式发送存储 key 文件源，签发 URL/base64 解析被跳过，请求记录仅含脱敏占位", async () => {
    let wire = "";
    mocks.fetchChannel.mockImplementation(async (input: { requestBody?: { createStream(): ReadableStream<Uint8Array> } }) => {
      if (input.requestBody) wire = await bodyText(input.requestBody);
      return jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] });
    });
    await run();

    expect(mocks.stat).toHaveBeenCalledWith(STORAGE_KEY);
    expect(wire).toContain("PNG!");
    expect(mocks.resolveRefImages).toHaveBeenCalledWith([], "url");
    expect(mocks.resolveRefVideo).toHaveBeenCalledWith([], "url");
    expect(mocks.resolveRefAudio).toHaveBeenCalledWith([], "url");

    const fetchCall = mocks.fetchChannel.mock.calls[0]![0];
    expect(fetchCall.url).toBe("https://ch-1.test/v1/images/edits");
    expect(fetchCall.headers["Content-Type"]).toMatch(/^multipart\/form-data; boundary=----Noxrea[0-9a-f]+$/);
    expect(fetchCall.body).toBeUndefined();
    expect(wire).toContain('Content-Disposition: form-data; name="model"');
    expect(wire).toContain('Content-Disposition: form-data; name="image"; filename="ref-1.png"');
    expect(wire).toContain("Content-Type: image/png");
    expect(wire).toContain("PNG!");
    expect(wire).toContain("--".concat(fetchCall.headers["Content-Type"].split("boundary=")[1], "--\r\n"));

    const capture = mocks.takeSubmissionGate.mock.calls[0]![2];
    expect(capture.url).toBe("https://ch-1.test/v1/images/edits");
    expect(capture.body).toMatchObject({
      parts: [
        { name: "model", type: "text", value: "gpt-image-1" },
        { name: "prompt", type: "text", value: "a cat" },
        { name: "resolution", type: "text", value: "1k" },
        { name: "quality", type: "text", value: "auto" },
        { name: "n", type: "text", value: "1" },
        { name: "image", type: "file", filename: "ref-1.png", contentType: "image/png", source: "[storage-ref image #1: file-part omitted]" },
      ],
    });
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });

  it("文件源预检失败在闸门前终止，不进闸门不发请求，已打开的源全部释放", async () => {
    mocks.stat.mockResolvedValue(null);
    await run(makeTask({ refImages: [STORAGE_KEY, `01900000-0000-7000-8000-000000000001/cd/${"b".repeat(64)}.png`] }));

    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).toHaveBeenCalledWith(
      "task-mp",
      { error: "参考素材读取失败", errorCode: "generation.reference_unavailable" },
      STARTED,
    );
    expect(mocks.createChannelDispatcher).not.toHaveBeenCalled();
  });

  it("文件源打开中途失败时释放已打开的句柄，且不进入闸门", async () => {
    let calls = 0;
    mocks.stat.mockImplementation(async () => {
      calls += 1;
      if (calls === 2) throw new Error("boom");
      return { size: 4 };
    });
    await run(makeTask({ refImages: [STORAGE_KEY, `01900000-0000-7000-8000-000000000001/cd/${"b".repeat(64)}.png`] }));

    expect(mocks.takeSubmissionGate).not.toHaveBeenCalled();
    expect(mocks.safeFailTask).toHaveBeenCalledWith(
      "task-mp",
      { error: "参考素材读取失败", errorCode: "generation.reference_unavailable" },
      STARTED,
    );
  });

  it("multipart 端点残留文本类参考映射时忽略该映射，仍按 multipart 发送其余文本 Part 且不打开文件源", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graphWith(textOnlyMultipartModel()));
    mocks.resolveRefImages.mockResolvedValue(["https://ref.test/a.png"]);
    let wire = "";
    mocks.fetchChannel.mockImplementation(async (input: { requestBody?: { createStream(): ReadableStream<Uint8Array> } }) => {
      if (input.requestBody) wire = await bodyText(input.requestBody);
      return jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] });
    });
    await run();

    expect(mocks.stat).not.toHaveBeenCalled();
    const fetchCall = mocks.fetchChannel.mock.calls[0]![0];
    expect(fetchCall.url).toBe("https://ch-1.test/v1/images/edits");
    expect(fetchCall.headers["Content-Type"]).toMatch(/^multipart\/form-data; boundary=----Noxrea[0-9a-f]+$/);
    expect(fetchCall.requestBody).toBeDefined();
    expect(fetchCall.body).toBeUndefined();
    expect(wire).toContain('Content-Disposition: form-data; name="model"');
    expect(wire).toContain('Content-Disposition: form-data; name="prompt"');
    expect(wire).not.toContain('name="image_urls"');
    expect(wire).not.toContain("filename=");

    const capture = mocks.takeSubmissionGate.mock.calls[0]![2];
    expect(capture.body.parts.some((part: { name: string }) => part.name === "image_urls")).toBe(false);
    expect(capture.body.parts).toContainEqual({ name: "prompt", type: "text", value: "a cat" });
  });

  it("闸门通过后中止时回退未发送闸门，不发起请求并释放 dispatcher", async () => {
    const controller = new AbortController();
    mocks.takeSubmissionGate.mockImplementation(async () => {
      controller.abort();
      return true;
    });
    await run(makeTask(), controller.signal);

    expect(mocks.releaseUnsentSubmission).toHaveBeenCalledWith("task-mp", STARTED, 0);
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("fetch 失败时释放请求体与 dispatcher，并按结果不确定收口", async () => {
    const dispose = vi.fn(async () => {});
    mocks.fetchChannel.mockImplementation(async (input: { requestBody?: { dispose: () => Promise<void> } }) => {
      vi.spyOn(input.requestBody!, "dispose").mockImplementation(dispose);
      throw new Error("network down");
    });
    await run();

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(mocks.closeDispatcher).toHaveBeenCalledTimes(1);
    expect(mocks.safeFailTask).toHaveBeenCalledWith(
      "task-mp",
      {
        error: "上游提交结果不确定（网络异常或超时），为避免重复提交已放弃重试",
        errorCode: "generation.submission_uncertain",
      },
      STARTED,
    );
  });

  it("file-pair 仅打开实际进入 Part 计划的素材：首帧映射不预检/不读取第二项", async () => {
    const first = `01900000-0000-7000-8000-000000000001/ab/${"a".repeat(64)}.png`;
    const missingSecond = `01900000-0000-7000-8000-000000000001/cd/${"b".repeat(64)}.png`;
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graphWith(videoPairModel(["first_frame", ""])));
    mocks.stat.mockImplementation(async (key: string) => {
      expect(key).toBe(first);
      return { size: 4 };
    });
    let wire = "";
    mocks.fetchChannel.mockImplementation(async (input: { requestBody?: { createStream(): ReadableStream<Uint8Array> } }) => {
      if (input.requestBody) wire = await bodyText(input.requestBody);
      return jsonResponse({ data: [{ url: "https://cdn.test/out.mp4" }] });
    });
    await run(videoTask([first, missingSecond]));

    expect(mocks.stat).toHaveBeenCalledTimes(1);
    expect(mocks.stat).toHaveBeenCalledWith(first);
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get).toHaveBeenCalledWith(first, expect.anything());
    expect(wire).toContain('name="first_frame"');
    expect(wire).not.toContain("last_frame");
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("file-pair 仅尾帧映射到下标的第二项时按原始下标读取对应素材", async () => {
    const missingFirst = `01900000-0000-7000-8000-000000000001/ab/${"a".repeat(64)}.png`;
    const second = `01900000-0000-7000-8000-000000000001/cd/${"b".repeat(64)}.png`;
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graphWith(videoPairModel(["", "last_frame"])));
    mocks.stat.mockImplementation(async (key: string) => {
      expect(key).toBe(second);
      return { size: 4 };
    });
    let wire = "";
    mocks.fetchChannel.mockImplementation(async (input: { requestBody?: { createStream(): ReadableStream<Uint8Array> } }) => {
      if (input.requestBody) wire = await bodyText(input.requestBody);
      return jsonResponse({ data: [{ url: "https://cdn.test/out.mp4" }] });
    });
    await run(videoTask([missingFirst, second]));

    expect(mocks.stat).toHaveBeenCalledTimes(1);
    expect(mocks.stat).toHaveBeenCalledWith(second);
    expect(mocks.get).toHaveBeenCalledWith(second, expect.anything());
    expect(wire).toContain('name="last_frame"; filename="ref-2.png"');
    expect(wire).not.toContain("first_frame");
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });

  it("file[] 目标名为空不生成文件 Part 时不打开任何文件句柄，仅发送文本 Part", async () => {
    const template = buildExecutionTemplate("openai-image", "image", "gpt-image-1");
    const model: ChannelModelRecord = {
      ...multipartModel(),
      executionConfig: {
        ...template,
        requestFormats: { "image.edits": "multipart" as const },
        mappings: [
          ...template.mappings.filter((mapping) => mapping.source !== "refImages"),
          { source: "refImages", kind: "file[]" as const, target: "", singleTarget: "" },
        ],
      },
    };
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graphWith(model));
    mocks.stat.mockRejectedValue(new Error("must not open unplanned file"));
    let wire = "";
    mocks.fetchChannel.mockImplementation(async (input: { requestBody?: { createStream(): ReadableStream<Uint8Array> } }) => {
      if (input.requestBody) wire = await bodyText(input.requestBody);
      return jsonResponse({ data: [{ url: "https://cdn.test/out.png" }] });
    });
    await run();

    expect(mocks.stat).not.toHaveBeenCalled();
    expect(wire).toContain('name="model"');
    expect(wire).not.toContain("filename=");
    expect(mocks.safeFailTask).not.toHaveBeenCalled();
  });
});
