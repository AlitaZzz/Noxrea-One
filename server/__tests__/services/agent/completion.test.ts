/**
 * Agent 上游调用层回归测试（specs/platform/admin-channels-models.md 规则 12/15/16）：
 * 统一平台运行时：resolveSubmitTarget 失败 → agent.model_unavailable；
 * 选项内调度、冷却切路（401/403/404/429 记冷却并换路）、非冷却错误与 2xx 后中断不换路；
 * 每次尝试按快照渠道连接与协议配置发送（只查一次目录解析结果、请求结束关闭 dispatcher）；
 * Agent 工具注入、消息形状回填（tool / assistant.tool_calls / 参考图按 refDelivery 解析）、
 * 流式文本与 tool_calls 分片累积、错误不泄露上游原始文案。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  defaultTextCapabilities,
  publicTextCapabilitiesOf,
  textInputBudget,
  type ChannelModelRecord,
  type ChannelRecord,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type PublicModelRecord,
} from "@leosa/shared/channels";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";

const mocks = vi.hoisted(() => ({
  resolveSubmitTarget: vi.fn(),
  recordRouteCooldown: vi.fn(),
  isRouteCooling: vi.fn(),
  validateChannelTarget: vi.fn(),
  createChannelDispatcher: vi.fn(),
  fetchChannel: vi.fn(),
  resolveRefImages: vi.fn(),
  resolveRefVideo: vi.fn(),
  resolveRefAudio: vi.fn(),
  resolveRefAudioInput: vi.fn(),
  getSetting: vi.fn(),
  dispatchers: [] as Array<{ proxyUrl: string; close: ReturnType<typeof vi.fn> }>,
  systemRefDelivery: "signed-url",
}));

vi.mock("@server/services/platform/catalog", () => ({
  resolveSubmitTarget: mocks.resolveSubmitTarget,
}));
vi.mock("@server/services/platform/cooldown", () => ({
  isRouteCooling: mocks.isRouteCooling,
  recordRouteCooldown: mocks.recordRouteCooldown,
  isCooldownStatus: (status: number) => status === 401 || status === 403 || status === 404 || status === 429,
}));
vi.mock("@server/services/platform/outbound", () => ({
  validateChannelTarget: mocks.validateChannelTarget,
  createChannelDispatcher: mocks.createChannelDispatcher,
  fetchChannel: mocks.fetchChannel,
  buildChannelRequestHeaders: (channel: { apiKey?: string; headers?: Array<{ name: string; value: string }> }) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (channel.apiKey) headers.Authorization = `Bearer ${channel.apiKey}`;
    for (const header of channel.headers ?? []) headers[header.name] = header.value;
    return headers;
  },
}));
vi.mock("@server/core/http-client", () => ({
  getWorkerApiTimeout: () => 5000,
}));
vi.mock("@server/services/resolvers/reference", () => ({
  resolveRefImages: mocks.resolveRefImages,
  resolveRefVideo: mocks.resolveRefVideo,
  resolveRefAudio: mocks.resolveRefAudio,
  resolveRefAudioInput: mocks.resolveRefAudioInput,
}));
vi.mock("@server/core/settings", () => ({
  getSetting: mocks.getSetting,
}));

import { runCompletionStream } from "@server/services/agent/completion";
import { agentToolRegistry } from "@server/services/agent/tools/registry";
import "@server/services/agent/tools/definitions/index";

const CHANNEL_1: ChannelRecord = {
  id: "ch-1",
  name: "渠道一",
  baseUrl: "https://api1.test/v1",
  apiKeyMask: "key-***",
  hasApiKey: true,
  enabled: true,
  proxyUrl: "",
  headers: [],
  catalog: [],
  catalogSyncedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const CHANNEL_2: ChannelRecord = {
  ...CHANNEL_1,
  id: "ch-2",
  name: "渠道二",
  baseUrl: "https://api2.test/v1",
  proxyUrl: "http://proxy.test:8080",
};

function capsWithImages(maxImages = 4, maxImageBytes = 10 * 1024 * 1024) {
  const caps = defaultTextCapabilities();
  caps.input.images = { maxImages, maxImageBytes: maxImages > 0 ? maxImageBytes : 0 };
  return caps;
}

function channelModel(
  id: string,
  channelId: string,
  upstreamModelKey: string,
  endpoints: Record<string, string> = { "text.completions": "/chat/completions" },
): ChannelModelRecord {
  return {
    id,
    channelId,
    upstreamModelKey,
    capability: "text",
    protocol: "openai-chat",
    enabled: true,
    paramSchema: { version: 1, fields: [] },
    videoModes: null,
    textCapabilities: capsWithImages(),
    executionConfig: {
      version: 1,
      endpoints,
      mappings: [],
      constants: {},
      refDelivery: { image: "inherit", video: "inherit", audio: "inherit" },
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function route(id: string, channelModelId: string, priority: number): ExecutionRouteRecord {
  return { id, channelModelId, priority, weight: 1, enabled: true };
}

function optionWith(routes: ExecutionRouteRecord[]): ModelOptionRecord {
  return {
    id: "opt-1",
    name: "标准",
    description: "通用对话",
    tags: [],
    sortOrder: 1,
    enabled: true,
    routes,
  };
}

function makeTarget(overrides: {
  routes?: ExecutionRouteRecord[];
  channelModels?: ChannelModelRecord[];
  connections?: RuntimeCatalogGraph["connections"];
} = {}) {
  const routes = overrides.routes ?? [
    route("route-1", "cm-1", 10),
    route("route-2", "cm-2", 5),
  ];
  const graph: RuntimeCatalogGraph = {
    channels: [CHANNEL_1, CHANNEL_2],
    channelModels: overrides.channelModels ?? [
      channelModel("cm-1", "ch-1", "upstream-1"),
      channelModel("cm-2", "ch-2", "upstream-2"),
    ],
    models: [],
    connections: overrides.connections ?? {
      "ch-1": { id: "ch-1", baseUrl: "https://api1.test/v1", apiKey: "key-1", headers: [], proxyUrl: "" },
      "ch-2": {
        id: "ch-2",
        baseUrl: "https://api2.test/v1",
        apiKey: "key-2",
        headers: [{ name: "X-Custom", value: "v2" }],
        proxyUrl: "http://proxy.test:8080",
      },
    },
  };
  const model: PublicModelRecord = {
    id: "pm-1",
    code: "text-public",
    name: "文本模型",
    capability: "text",
    enabled: true,
    sortOrder: 1,
    description: "",
    options: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const option = optionWith(routes);
  return {
    model,
    option,
    capability: "text" as const,
    graph,
    summary: {
      routes,
      schema: { version: 1 as const, fields: [] },
      videoModes: null,
      textCapabilities: publicTextCapabilitiesOf(capsWithImages()),
      minInputBudget: textInputBudget(capsWithImages().limits),
    },
  };
}

const dataFrame = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;

function sseResponse(frames: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(new TextEncoder().encode(frame));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function jsonResponse(payload: unknown, contentType = "application/json"): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": contentType },
  });
}

function hangingSseResponse(frames: string[]): { response: Response; wasCancelled: () => boolean } {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(new TextEncoder().encode(frame));
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    response: new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }),
    wasCancelled: () => cancelled,
  };
}

function args(overrides: Record<string, unknown> = {}) {
  return {
    messages: [{ role: "user" as const, content: "hi" }],
    model: "text-public",
    optionId: "opt-1",
    onDelta: () => {},
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.dispatchers = [];
  mocks.systemRefDelivery = "signed-url";
  mocks.resolveSubmitTarget.mockResolvedValue(makeTarget());
  mocks.getSetting.mockImplementation((key: string) =>
    key === "storage.upstream_ref_delivery" ? mocks.systemRefDelivery : "");
  mocks.isRouteCooling.mockResolvedValue(false);
  mocks.recordRouteCooldown.mockResolvedValue(undefined);
  mocks.validateChannelTarget.mockResolvedValue(undefined);
  mocks.createChannelDispatcher.mockImplementation((proxyUrl: string) => {
    const close = vi.fn(async () => {});
    const dispatcher = { proxyUrl, close };
    mocks.dispatchers.push(dispatcher);
    return { dispatcher: { proxyUrl }, close };
  });
  mocks.fetchChannel.mockResolvedValue(sseResponse([
    dataFrame({ choices: [{ delta: { content: "ok" } }] }),
    "data: [DONE]\n\n",
  ]));
  mocks.resolveRefImages.mockImplementation(async (images: string[], delivery: string) =>
    images.map((image) => `${delivery}:${image}`));
  mocks.resolveRefVideo.mockResolvedValue([]);
  mocks.resolveRefAudio.mockResolvedValue([]);
  mocks.resolveRefAudioInput.mockResolvedValue([]);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("runCompletionStream", () => {
  it("无可用目录文本选项 → agent.model_unavailable，不发起任何上游请求", async () => {
    mocks.resolveSubmitTarget.mockResolvedValueOnce(null);
    const result = await runCompletionStream(args());
    expect(result).toEqual({
      ok: false,
      error: "agent.model_unavailable",
      errorCode: "agent.model_unavailable",
    });
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
    expect(mocks.createChannelDispatcher).not.toHaveBeenCalled();
    expect(mocks.resolveSubmitTarget).toHaveBeenCalledWith({
      type: "llm",
      model: "text-public",
      optionId: "opt-1",
    });
  });

  it("初始无可用线路 → agent.model_unavailable", async () => {
    mocks.resolveSubmitTarget.mockResolvedValueOnce(makeTarget({ routes: [] }));
    const result = await runCompletionStream(args());
    expect(result).toMatchObject({ ok: false, errorCode: "agent.model_unavailable" });
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("SSE 文本增量累积 + onDelta 逐片推送，请求使用快照渠道连接并关闭 dispatcher", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      sseResponse([
        dataFrame({ choices: [{ delta: { content: "he" } }] }),
        dataFrame({ choices: [{ delta: { content: "llo" } }] }),
        "data: [DONE]\n\n",
      ]),
    );
    const deltas: string[] = [];
    const result = await runCompletionStream(args({ onDelta: (d: string) => deltas.push(d) }));

    expect(result).toMatchObject({ ok: true, text: "hello" });
    expect(deltas).toEqual(["he", "llo"]);
    expect(mocks.validateChannelTarget).toHaveBeenCalledWith("https://api1.test/v1/chat/completions");
    expect(mocks.fetchChannel).toHaveBeenCalledWith(expect.objectContaining({
      url: "https://api1.test/v1/chat/completions",
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer key-1" },
      dispatcher: { proxyUrl: "" },
      timeoutMs: 5000,
    }));
    expect(mocks.fetchChannel.mock.calls[0]![0].body).toMatchObject({
      model: "upstream-1",
      stream: true,
      messages: [{ role: "user", content: "hi" }],
    });
    expect(mocks.fetchChannel.mock.calls[0]![0].body.tools).toBeUndefined();
    expect(mocks.dispatchers).toHaveLength(1);
    expect(mocks.dispatchers[0]!.close).toHaveBeenCalledTimes(1);
  });

  it("非 2xx 冷却状态：记录冷却并换下一线路，第二次成功后关闭两个 dispatcher", async () => {
    mocks.fetchChannel
      .mockResolvedValueOnce(new Response("denied", { status: 401, headers: { "retry-after": "120" } }))
      .mockResolvedValueOnce(sseResponse([
        dataFrame({ choices: [{ delta: { content: "ok-2" } }] }),
        "data: [DONE]\n\n",
      ]));

    const result = await runCompletionStream(args());

    expect(result).toMatchObject({ ok: true, text: "ok-2" });
    expect(mocks.recordRouteCooldown).toHaveBeenCalledTimes(1);
    expect(mocks.recordRouteCooldown).toHaveBeenCalledWith({
      status: 401,
      channelId: "ch-1",
      channelModelId: "cm-1",
      retryAfter: "120",
    });
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(2);
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://api1.test/v1/chat/completions");
    expect(mocks.fetchChannel.mock.calls[0]![0].body.model).toBe("upstream-1");
    expect(mocks.fetchChannel.mock.calls[1]![0].url).toBe("https://api2.test/v1/chat/completions");
    expect(mocks.fetchChannel.mock.calls[1]![0].body.model).toBe("upstream-2");
    expect(mocks.fetchChannel.mock.calls[1]![0].headers).toMatchObject({
      Authorization: "Bearer key-2",
      "X-Custom": "v2",
    });
    expect(mocks.dispatchers.map((d) => d.proxyUrl)).toEqual(["", "http://proxy.test:8080"]);
    expect(mocks.dispatchers.every((d) => d.close.mock.calls.length === 1)).toBe(true);
    expect(mocks.resolveSubmitTarget).toHaveBeenCalledTimes(2);
  });

  it("冷却后无剩余线路 → agent.upstream_failed（不重发已尝试线路）", async () => {
    mocks.resolveSubmitTarget.mockResolvedValue(
      makeTarget({ routes: [route("route-1", "cm-1", 10)] }),
    );
    mocks.fetchChannel.mockResolvedValueOnce(new Response("denied", { status: 403 }));

    const result = await runCompletionStream(args());

    expect(result).toMatchObject({ ok: false, errorCode: "agent.upstream_failed" });
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
    expect(mocks.recordRouteCooldown).toHaveBeenCalledWith(expect.objectContaining({
      status: 403,
      channelId: "ch-1",
      channelModelId: "cm-1",
      retryAfter: null,
    }));
  });

  it("非冷却的明确拒绝（500）→ agent.upstream_failed，不冷却不换路，不回传上游原始文案", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(new Response("boom, quota exceeded", { status: 500 }));

    const result = await runCompletionStream(args());

    expect(result).toMatchObject({ ok: false, errorCode: "agent.upstream_failed" });
    if (!result.ok) {
      expect(result.error).toBe("agent.upstream_failed");
      expect(result.error).not.toContain("quota exceeded");
    }
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
    expect(mocks.recordRouteCooldown).not.toHaveBeenCalled();
    expect(mocks.dispatchers[0]!.close).toHaveBeenCalledTimes(1);
  });

  it("fetch 抛错（网络 / 超时）→ agent.upstream_failed，不切换线路", async () => {
    mocks.fetchChannel.mockRejectedValueOnce(new Error("timeout"));

    const result = await runCompletionStream(args());

    expect(result).toMatchObject({ ok: false, errorCode: "agent.upstream_failed" });
    if (!result.ok) expect(result.error).not.toContain("timeout");
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
    expect(mocks.recordRouteCooldown).not.toHaveBeenCalled();
    expect(mocks.dispatchers[0]!.close).toHaveBeenCalledTimes(1);
  });

  it("已收到 2xx 后流中断不切换线路，不重发", async () => {
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(new TextEncoder().encode(dataFrame({ choices: [{ delta: { content: "he" } }] })));
          return;
        }
        controller.error(new Error("connection reset"));
      },
    });
    mocks.fetchChannel.mockResolvedValueOnce(new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    }));
    const deltas: string[] = [];

    const result = await runCompletionStream(args({ onDelta: (d: string) => deltas.push(d) }));

    expect(result).toMatchObject({ ok: false, errorCode: "agent.upstream_failed" });
    expect(deltas).toContain("he");
    expect(mocks.fetchChannel).toHaveBeenCalledTimes(1);
    expect(mocks.recordRouteCooldown).not.toHaveBeenCalled();
  });

  it("agent 模式注入工具并累积 tool_calls 分片（args 拼接解析）", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      sseResponse([
        dataFrame({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_9", function: { name: "create_node", arguments: '{"kind"' } }] } }] }),
        dataFrame({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':"text"}' } }] } }] }),
        dataFrame({ choices: [{ delta: { content: "x" } }] }),
        "data: [DONE]\n\n",
      ]),
    );

    const result = await runCompletionStream(args({ agent: true }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe("x");
    expect(result.toolCalls).toEqual([
      { id: "call_9", name: "create_node", args: { kind: "text" } },
    ]);
    const body = mocks.fetchChannel.mock.calls[0]![0].body;
    expect(body.tools).toEqual(agentToolRegistry.getOpenAiTools());
    expect(body.tool_choice).toBe("auto");
    expect(body.parallel_tool_calls).toBe(false);
  });

  it("非 agent 时 tool_calls 分片不进结果，也不注入工具", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      sseResponse([
        dataFrame({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c", function: { name: "t", arguments: "{}" } }] } }] }),
        dataFrame({ choices: [{ delta: { content: "hi" } }] }),
        "data: [DONE]\n\n",
      ]),
    );

    const result = await runCompletionStream(args({ agent: false }));

    expect(result).toMatchObject({ ok: true, text: "hi" });
    expect((result as { toolCalls?: unknown }).toolCalls).toBeUndefined();
    const body = mocks.fetchChannel.mock.calls[0]![0].body;
    expect(body.tools).toBeUndefined();
    expect(body.tool_choice).toBeUndefined();
  });

  it("按响应内容识别 JSON / SSE，不依赖 Content-Type", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      jsonResponse({ choices: [{ message: { content: "plain-json" } }] }, "text/plain; charset=utf-8"),
    );
    const jsonResult = await runCompletionStream(args());
    expect(jsonResult).toMatchObject({ ok: true, text: "plain-json" });

    mocks.fetchChannel.mockResolvedValueOnce(
      new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(dataFrame({ choices: [{ delta: { content: "sse-json-header" } }] })));
          controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
          controller.close();
        },
      }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const sseResult = await runCompletionStream(args());
    expect(sseResult).toMatchObject({ ok: true, text: "sse-json-header" });
  });

  it("SSE 遇 [DONE] 立即结束并取消上游流，不等待连接关闭", async () => {
    const hanging = hangingSseResponse([
      dataFrame({ choices: [{ delta: { content: "done-fast" } }] }),
      "data: [DONE]\n\n",
    ]);
    mocks.fetchChannel.mockResolvedValueOnce(hanging.response);

    const result = await runCompletionStream(args());

    expect(result).toMatchObject({ ok: true, text: "done-fast" });
    expect(hanging.wasCancelled()).toBe(true);
    expect(mocks.dispatchers[0]!.close).toHaveBeenCalledTimes(1);
  });

  it("SSE 流无文本且无 tool_calls 时失败 agent.upstream_failed", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(sseResponse(["data: [DONE]\n\n"]));
    const result = await runCompletionStream(args());
    expect(result).toEqual({ ok: false, error: "agent.upstream_failed", errorCode: "agent.upstream_failed" });
  });

  it("非流式 JSON 无文本且无 tool_calls 时失败 agent.upstream_failed", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      jsonResponse({ choices: [{ message: { content: "" } }] }),
    );
    const result = await runCompletionStream(args());
    expect(result).toEqual({ ok: false, error: "agent.upstream_failed", errorCode: "agent.upstream_failed" });
  });

  it("agent 模式仅有 tool_calls 无文本（SSE 与 JSON）仍成功返回", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      sseResponse([
        dataFrame({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "create_node", arguments: "{}" } }] } }] }),
        "data: [DONE]\n\n",
      ]),
    );
    const sseResult = await runCompletionStream(args({ agent: true }));
    expect(sseResult).toEqual({
      ok: true,
      text: "",
      toolCalls: [{ id: "c1", name: "create_node", args: {} }],
    });

    mocks.fetchChannel.mockResolvedValueOnce(
      jsonResponse({
        choices: [{
          message: {
            content: "",
            tool_calls: [{ id: "c2", function: { name: "create_node", arguments: "{}" } }],
          },
        }],
      }),
    );
    const jsonResult = await runCompletionStream(args({ agent: true }));
    expect(jsonResult).toEqual({
      ok: true,
      text: "",
      toolCalls: [{ id: "c2", name: "create_node", args: {} }],
    });
  });

  it("非 agent 模式仅 tool_calls 无文本（非流式 JSON）时失败 agent.upstream_failed", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      jsonResponse({
        choices: [{
          message: {
            content: "",
            tool_calls: [{ id: "c3", function: { name: "create_node", arguments: "{}" } }],
          },
        }],
      }),
    );
    const result = await runCompletionStream(args({ agent: false }));
    expect(result).toMatchObject({ ok: false, errorCode: "agent.upstream_failed" });
  });

  it("坏 JSON args 解析失败降级为空对象，不炸流", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      sseResponse([
        dataFrame({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c", function: { name: "t", arguments: "{oops" } }] } }] }),
        "data: [DONE]\n\n",
      ]),
    );

    const result = await runCompletionStream(args({ agent: true }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.toolCalls).toEqual([{ id: "c", name: "t", args: {} }]);
  });

  it("非流式 JSON 响应：提取文本与 tool_calls，onDelta 推送一次完整文本", async () => {
    mocks.fetchChannel.mockResolvedValueOnce(
      jsonResponse({
        choices: [{
          message: {
            content: "hello",
            tool_calls: [{ id: "call_j", function: { name: "create_node", arguments: '{"kind":"text"}' } }],
          },
        }],
      }),
    );
    const deltas: string[] = [];

    const result = await runCompletionStream(args({ agent: true, onDelta: (d: string) => deltas.push(d) }));

    expect(result).toEqual({
      ok: true,
      text: "hello",
      toolCalls: [{ id: "call_j", name: "create_node", args: { kind: "text" } }],
    });
    expect(deltas).toEqual(["hello"]);
  });

  it("消息形状：tool 映射 tool_call_id，assistant.toolCalls 回填 tool_calls，参考图按快照 refDelivery 解析", async () => {
    const result = await runCompletionStream(args({
      agent: true,
      messages: [
        { role: "assistant", content: "", toolCalls: [{ id: "call_1", name: "create_node", args: { kind: "text" } }] },
        { role: "tool", toolCallId: "call_1", content: "done" },
        { role: "user", content: "看图", images: ["store-key-1"] },
      ],
    }));

    expect(result.ok).toBe(true);
    expect(mocks.resolveRefImages).toHaveBeenCalledWith(["store-key-1"], "url", 10 * 1024 * 1024);
    const messages = mocks.fetchChannel.mock.calls[0]![0].body.messages as Array<Record<string, unknown>>;
    expect(messages[0]).toEqual({
      role: "assistant",
      content: null,
      tool_calls: [{ id: "call_1", type: "function", function: { name: "create_node", arguments: '{"kind":"text"}' } }],
    });
    expect(messages[1]).toEqual({ role: "tool", tool_call_id: "call_1", content: "done" });
    expect(messages[2]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "看图" },
        { type: "image_url", image_url: { url: "url:store-key-1" } },
      ],
    });
  });

  it("参考图交付方式随系统设置解析为 base64 时传入 resolver", async () => {
    mocks.systemRefDelivery = "base64";
    const result = await runCompletionStream(args({
      messages: [{ role: "user", content: "看图", images: ["store-key-1"] }],
    }));

    expect(result.ok).toBe(true);
    expect(mocks.resolveRefImages).toHaveBeenCalledWith(["store-key-1"], "base64", 10 * 1024 * 1024);
    const messages = mocks.fetchChannel.mock.calls[0]![0].body.messages as Array<Record<string, unknown>>;
    expect(messages[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "看图" },
        { type: "image_url", image_url: { url: "base64:store-key-1" } },
      ],
    });
  });

  it("参考素材解析失败 → agent.upstream_failed，不发请求", async () => {
    mocks.resolveRefImages.mockRejectedValueOnce(new Error("reference unavailable"));
    const result = await runCompletionStream(args({
      messages: [{ role: "user", content: "看图", images: ["bad-key"] }],
    }));
    expect(result).toMatchObject({ ok: false, errorCode: "agent.upstream_failed" });
    expect(mocks.validateChannelTarget).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("选项输入能力未开启 → agent.input_unavailable，不发起上游请求", async () => {
    const target = makeTarget();
    target.summary.textCapabilities = publicTextCapabilitiesOf(capsWithImages(0));
    mocks.resolveSubmitTarget.mockResolvedValueOnce(target);
    const result = await runCompletionStream(args({
      messages: [{ role: "user", content: "看图", images: ["store-key-1"] }],
    }));
    expect(result).toMatchObject({ ok: false, errorCode: "agent.input_unavailable" });
    expect(mocks.resolveRefImages).not.toHaveBeenCalled();
    expect(mocks.validateChannelTarget).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("带图片选路时跳过未开启图片能力的线路，选择满足能力的线路", async () => {
    const disabled = { ...channelModel("cm-1", "ch-1", "upstream-1"), textCapabilities: capsWithImages(0) };
    const enabled = { ...channelModel("cm-2", "ch-2", "upstream-2"), textCapabilities: capsWithImages(2) };
    mocks.resolveSubmitTarget.mockResolvedValueOnce(makeTarget({
      routes: [route("route-1", "cm-1", 10), route("route-2", "cm-2", 5)],
      channelModels: [disabled, enabled],
    }));
    const result = await runCompletionStream(args({
      messages: [{ role: "user", content: "看图", images: ["store-key-1"] }],
    }));
    expect(result.ok).toBe(true);
    expect(mocks.fetchChannel.mock.calls[0]![0].url).toBe("https://api2.test/v1/chat/completions");
  });

  it("上下文预算：按快照裁剪最老旧回合并插入说明；当前轮仍超预算返回 agent.context_exceeded", async () => {
    const tight = defaultTextCapabilities();
    tight.limits = { contextWindowTokens: 4096, maxOutputTokens: 2048 };
    const cm = { ...channelModel("cm-1", "ch-1", "upstream-1"), textCapabilities: tight };
    const target = makeTarget({ routes: [route("route-1", "cm-1", 10)], channelModels: [cm] });
    target.summary = {
      routes: target.summary.routes,
      schema: { version: 1, fields: [] },
      videoModes: null,
      textCapabilities: publicTextCapabilitiesOf(tight),
      minInputBudget: textInputBudget(tight.limits),
    };
    mocks.resolveSubmitTarget.mockResolvedValue(target);

    const result = await runCompletionStream(args({
      messages: [
        { role: "user", content: "旧".repeat(400) },
        { role: "assistant", content: "旧答".repeat(10) },
        { role: "user", content: "新".repeat(400) },
        { role: "assistant", content: "答" },
        { role: "user", content: "hi" },
      ],
    }));
    expect(result.ok).toBe(true);
    const messages = mocks.fetchChannel.mock.calls[0]![0].body.messages as Array<Record<string, unknown>>;
    expect(messages[0]).toMatchObject({ role: "system" });
    expect(String(messages[0]!.content)).toContain("较早 1 组");
    expect(messages.some((message) => message.content === "旧".repeat(400))).toBe(false);
    expect(messages.some((message) => message.content === "新".repeat(400))).toBe(true);
    expect(messages[messages.length - 1]).toEqual({ role: "user", content: "hi" });

    mocks.fetchChannel.mockClear();
    const tooBig = await runCompletionStream(args({
      messages: [{ role: "user", content: "字".repeat(1000) }],
    }));
    expect(tooBig).toMatchObject({ ok: false, errorCode: "agent.context_exceeded" });
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });

  it("渠道模型未配置文本端点 → agent.upstream_failed，不发请求", async () => {
    mocks.resolveSubmitTarget.mockResolvedValueOnce(makeTarget({
      routes: [route("route-1", "cm-1", 10)],
      channelModels: [channelModel("cm-1", "ch-1", "upstream-1", { "text.completions": "" })],
    }));
    const result = await runCompletionStream(args());
    expect(result).toMatchObject({ ok: false, errorCode: "agent.upstream_failed" });
    expect(mocks.validateChannelTarget).not.toHaveBeenCalled();
    expect(mocks.fetchChannel).not.toHaveBeenCalled();
  });
});
