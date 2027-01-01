/**
 * 平台 live 协议运行时（specs/platform/admin-channels-models.md 规则 15）：
 * 请求构建与端点选择（edits/generations、content[]、视频模式包装）、轮询地址、
 * 上游任务 ID 提取、同步 / 轮询响应解析（失败证据优先）、openai-chat 文本 / SSE /
 * tool_calls 解析、跨副本响应读取。
 */
import { describe, expect, it } from "vitest";

import {
  buildExecutionTemplate,
  type ChannelCapability,
  defaultChannelSchema,
  defaultTextCapabilities,
  type ExecutionConfig,
  materializeParamSchema,
} from "@leosa/shared/channels";

import { GenerationFailureError } from "@server/services/tasks/failure";
import {
  buildTaskUpstreamRequest,
  extractB64Fields,
  extractChatCompletionText,
  extractChatToolCalls,
  extractChatCompletionReasoning,
  extractSseDelta,
  extractSseReasoning,
  extractUpstreamTaskId,
  isLiveProtocolForCapability,
  parsePollResult,
  parseSyncResult,
  readChatTaskResponse,
  resolveSnapshotPollUrl,
  scanUrls,
  ToolCallAccumulator,
} from "@server/services/platform/protocols";
import type { ExecutionSnapshot } from "@server/services/platform/snapshot";

function config(protocol: string, capability: ChannelCapability, key: string): ExecutionConfig {
  return buildExecutionTemplate(protocol, capability, key);
}

function snapshot(overrides: {
  capability?: ChannelCapability;
  protocol?: string;
  upstreamModelKey?: string;
  videoMode?: string | null;
  executionConfig?: ExecutionConfig;
  baseUrl?: string;
} = {}): ExecutionSnapshot {
  const capability = overrides.capability ?? "image";
  const protocol = overrides.protocol ?? "openai-image";
  const key = overrides.upstreamModelKey ?? "img-model";
  return {
    version: 1,
    publicModel: { id: "pm-1", code: "public-code", name: "对外模型" },
    option: { id: "opt-1", name: "标准" },
    capability,
    protocol,
    upstreamModelKey: key,
    paramSchema: materializeParamSchema(capability, defaultChannelSchema(capability, key)),
    videoMode: overrides.videoMode ?? null,
    textCapabilities: capability === "text" ? defaultTextCapabilities() : null,
    executionConfig: overrides.executionConfig ?? config(protocol, capability, key),
    route: { id: "route-1", priority: 1, weight: 1 },
    channelModelId: "cm-1",
    channelId: "ch-1",
    channel: { baseUrl: overrides.baseUrl ?? "https://api.test/v1", apiKey: "sk-secret", headers: [], proxyUrl: "" },
    refDelivery: { image: "url", video: "url", audio: "url" },
    attempts: [{ index: 0, routeId: "route-1", channelModelId: "cm-1", channelId: "ch-1", outcome: "pending" }],
  };
}

const EMPTY_REFS = { images: [], videos: [], audios: [] };

describe("isLiveProtocolForCapability", () => {
  it("仅 live 协议且能力一致时为真", () => {
    expect(isLiveProtocolForCapability("openai-image", "image")).toBe(true);
    expect(isLiveProtocolForCapability("openai-image", "video")).toBe(false);
    expect(isLiveProtocolForCapability("openai-video", "video")).toBe(true);
    expect(isLiveProtocolForCapability("openai-chat", "text")).toBe(true);
    expect(isLiveProtocolForCapability("ark-image", "image")).toBe(false);
    expect(isLiveProtocolForCapability("ark-video", "video")).toBe(false);
    expect(isLiveProtocolForCapability("unknown", "image")).toBe(false);
  });
});

describe("buildTaskUpstreamRequest", () => {
  it("image 无参考图使用 image.generations 并按映射写入参数", () => {
    const req = buildTaskUpstreamRequest(snapshot(), {
      prompt: "a cat",
      config: { quality: "high", resolution: "2k", ratio: "16:9", n: 1 },
      refs: EMPTY_REFS,
    });
    expect(req).toEqual({
      url: "https://api.test/v1/images/generations",
      endpointKey: "image.generations",
      capability: "image",
      format: "json",
      parts: [],
      body: {
        model: "img-model",
        prompt: "a cat",
        quality: "high",
        resolution: "2k",
        size: "16:9",
        n: 1,
      },
    });
  });

  it("image 带参考图且有 image.edits 时改用 edits 并写入参考图", () => {
    const req = buildTaskUpstreamRequest(snapshot(), {
      prompt: "edit",
      config: { quality: "auto", resolution: "1k", ratio: "1:1", n: 1 },
      refs: { images: ["https://cdn.test/ref.png"], videos: [], audios: [] },
    });
    expect(req.endpointKey).toBe("image.edits");
    expect(req.url).toBe("https://api.test/v1/images/edits");
    expect(req.body.image_urls).toEqual(["https://cdn.test/ref.png"]);
  });

  it("image.edits 为空时回退 image.generations", () => {
    const base = config("openai-image", "image", "img-model");
    const req = buildTaskUpstreamRequest(
      snapshot({ executionConfig: { ...base, endpoints: { ...base.endpoints, "image.edits": "" } } }),
      {
        prompt: "edit",
        config: { quality: "auto", resolution: "1k", ratio: "1:1", n: 1 },
        refs: { images: ["https://cdn.test/ref.png"], videos: [], audios: [] },
      },
    );
    expect(req.endpointKey).toBe("image.generations");
    expect(req.url).toBe("https://api.test/v1/images/generations");
  });

  it("video 包装单模式 videoModes 并按模式分派素材", () => {
    const req = buildTaskUpstreamRequest(
      snapshot({ capability: "video", protocol: "openai-video", upstreamModelKey: "sora-2", videoMode: "image_to_video" }),
      {
        prompt: "animate",
        config: { ratio: "16:9", resolution: "720p", seconds: 5, generateAudio: false },
        refs: { images: ["https://cdn.test/f.png"], videos: [], audios: [] },
      },
    );
    expect(req.endpointKey).toBe("video.generations");
    expect(req.url).toBe("https://api.test/v1/videos/generations");
    expect(req.body).toEqual({
      model: "sora-2",
      prompt: "animate",
      size: "16:9",
      resolution: "720p",
      duration: 5,
      generate_audio: false,
      mode: "image_to_video",
      first_frame_image: "https://cdn.test/f.png",
    });
  });

  it("text 写入 messages，带参考图时使用 image_url 内容段", () => {
    const withImage = buildTaskUpstreamRequest(
      snapshot({ capability: "text", protocol: "openai-chat", upstreamModelKey: "gpt-4o" }),
      {
        prompt: "看图说话",
        config: { temperature: 0.3, maxTokens: 1024, stream: true },
        refs: { images: ["https://cdn.test/a.png"], videos: [], audios: [] },
      },
    );
    expect(withImage.url).toBe("https://api.test/v1/chat/completions");
    expect(withImage.endpointKey).toBe("text.completions");
    expect(withImage.body.model).toBe("gpt-4o");
    expect(withImage.body.temperature).toBeUndefined();
    expect(withImage.body.max_tokens).toBe(16384);
    expect(withImage.body.stream).toBeUndefined();
    expect(withImage.body.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "看图说话" },
          { type: "image_url", image_url: { url: "https://cdn.test/a.png" } },
        ],
      },
    ]);

    const plain = buildTaskUpstreamRequest(
      snapshot({ capability: "text", protocol: "openai-chat", upstreamModelKey: "gpt-4o" }),
      { prompt: "hi", config: {}, refs: EMPTY_REFS },
    );
    expect(plain.body.messages).toEqual([{ role: "user", content: "hi" }]);
  });

  it("生成端点缺失时抛出 generation.endpoint_missing", () => {
    const base = config("openai-video", "video", "sora-2");
    const snap = snapshot({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoMode: "text_to_video",
      executionConfig: { ...base, endpoints: {} },
    });
    let caught: unknown;
    try {
      buildTaskUpstreamRequest(snap, { prompt: "", config: {}, refs: EMPTY_REFS });
    } catch (err: unknown) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(GenerationFailureError);
    expect((caught as GenerationFailureError).errorCode).toBe("generation.endpoint_missing");
  });
});

describe("resolveSnapshotPollUrl", () => {
  it("使用 <capability>.poll，配置缺失回落协议默认（不读取通用 poll 键）", () => {
    const base = config("openai-video", "video", "sora-2");
    const withVideoPoll = snapshot({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      executionConfig: {
        ...base,
        endpoints: { "video.poll": "/videos/{task_id}" },
      },
    });
    expect(resolveSnapshotPollUrl(withVideoPoll, "t-1")).toBe("https://api.test/v1/videos/t-1");

    const fallback = snapshot({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      executionConfig: { ...base, endpoints: {} },
    });
    expect(resolveSnapshotPollUrl(fallback, "t-3")).toBe("https://api.test/v1/tasks/t-3");
  });

  it("空串或空白轮询端点视为未配置并回落协议默认", () => {
    const base = config("openai-video", "video", "sora-2");
    const blankSpecific = snapshot({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      executionConfig: {
        ...base,
        endpoints: { "video.poll": "  " },
      },
    });
    expect(resolveSnapshotPollUrl(blankSpecific, "t-4")).toBe("https://api.test/v1/tasks/t-4");
  });
});

describe("extractUpstreamTaskId", () => {
  const imageSnap = snapshot();

  it("text 能力不提取异步任务 ID", () => {
    expect(
      extractUpstreamTaskId(snapshot({ capability: "text", protocol: "openai-chat", upstreamModelKey: "gpt-4o" }), {
        task_id: "t-1",
      }),
    ).toBeNull();
  });

  it("优先按 poll 端点占位符字段名提取，支持顶层与 data 嵌套（对象 / 数组）", () => {
    const jobSnap = snapshot({
      executionConfig: {
        ...config("openai-image", "image", "img-model"),
        endpoints: { "image.poll": "/jobs/{jobId}" },
      },
    });
    expect(extractUpstreamTaskId(jobSnap, { jobId: "job-1" })).toBe("job-1");
    expect(extractUpstreamTaskId(jobSnap, { data: { jobId: "job-2" } })).toBe("job-2");
    expect(extractUpstreamTaskId(jobSnap, { data: [{ jobId: "job-3" }] })).toBe("job-3");
    expect(extractUpstreamTaskId(jobSnap, { jobId: 42 })).toBe("42");
  });

  it("空白 poll 端点占位符不参与字段提取", () => {
    const blankPoll = snapshot({
      executionConfig: {
        ...config("openai-image", "image", "img-model"),
        endpoints: { "image.poll": "   " },
      },
    });
    expect(extractUpstreamTaskId(blankPoll, { jobId: "job-1", task_id: "t-9" })).toBe("t-9");
  });

  it("其次提取 task_id，最后仅当状态为 pending 时使用顶层 id", () => {
    expect(extractUpstreamTaskId(imageSnap, { task_id: "t-1" })).toBe("t-1");
    expect(extractUpstreamTaskId(imageSnap, { data: { task_id: "t-2" } })).toBe("t-2");
    expect(extractUpstreamTaskId(imageSnap, { id: "id-1", status: "queued" })).toBe("id-1");
    expect(extractUpstreamTaskId(imageSnap, { id: "id-1", status: "PENDING" })).toBe("id-1");
    expect(extractUpstreamTaskId(imageSnap, { id: "id-1", status: "succeeded" })).toBeNull();
    expect(extractUpstreamTaskId(imageSnap, { id: "id-1" })).toBeNull();
    expect(extractUpstreamTaskId(imageSnap, { task_id: "t-1", id: "id-1", status: "pending" })).toBe("t-1");
  });

  it("非对象数据返回 null", () => {
    expect(extractUpstreamTaskId(imageSnap, null)).toBeNull();
    expect(extractUpstreamTaskId(imageSnap, "text")).toBeNull();
    expect(extractUpstreamTaskId(imageSnap, [])).toBeNull();
    expect(extractUpstreamTaskId(imageSnap, {})).toBeNull();
  });
});

describe("scanUrls / extractB64Fields / parseSyncResult", () => {
  it("扫描整树 URL 与 data URL，去重并跳过用户输入回显键", () => {
    expect(
      scanUrls({
        prompt: "参考 https://echo.test/x.png",
        data: [
          { url: "https://cdn.test/a.png" },
          { url: "https://cdn.test/a.png" },
          { nested: "见 https://cdn.test/b.png, 完毕" },
          { image: "data:image/png;base64,QUJD" },
        ],
      }),
    ).toEqual(["https://cdn.test/a.png", "https://cdn.test/b.png", "data:image/png;base64,QUJD"]);
    expect(scanUrls({ url: "https://" })).toEqual([]);
    expect(scanUrls({ url: "data:text/plain," })).toEqual([]);
  });

  it("extractB64Fields 识别 b64_json / b64 并按能力补前缀", () => {
    expect(extractB64Fields({ data: [{ b64_json: "QUJD" }, { b64: "REVG" }, { b64_json: "" }] }, "data:image/png;base64,")).toEqual([
      "data:image/png;base64,QUJD",
      "data:image/png;base64,REVG",
    ]);
    expect(extractB64Fields({ b64_json: "data:image/jpeg;base64,QUJD" }, "data:image/png;base64,")).toEqual([
      "data:image/jpeg;base64,QUJD",
    ]);
    expect(extractB64Fields({ b64_json: "QQ==" }, "data:;base64,")).toEqual(["data:;base64,QQ=="]);
  });

  it("parseSyncResult 合并 URL 扫描与 base64 字段（视频使用通用 data 前缀）", () => {
    const imageResult = parseSyncResult(snapshot(), {
      data: [{ url: "https://cdn.test/a.png" }, { b64_json: "QUJD" }],
    });
    expect(imageResult.urls).toEqual(["https://cdn.test/a.png", "data:image/png;base64,QUJD"]);

    const videoResult = parseSyncResult(
      snapshot({ capability: "video", protocol: "openai-video", upstreamModelKey: "sora-2" }),
      { b64_json: "QUJD" },
    );
    expect(videoResult.urls).toEqual(["data:;base64,QUJD"]);
  });
});

describe("parsePollResult", () => {
  const imageSnap = snapshot();

  it("失败证据优先于产物扫描", () => {
    expect(parsePollResult(imageSnap, { status: "failed" })).toEqual({
      status: "failed",
      urls: [],
      error: "Upstream task failed",
    });
    expect(parsePollResult(imageSnap, { status: "processing", error: { message: "额度不足" } })).toEqual({
      status: "failed",
      urls: [],
      error: "额度不足",
    });
    expect(parsePollResult(imageSnap, { status: "failed", url: "https://cdn.test/x.png" })).toEqual({
      status: "failed",
      urls: [],
      error: "Upstream task failed",
    });
  });

  it("有产物 URL 或 base64 字段视为完成", () => {
    expect(
      parsePollResult(imageSnap, { status: "succeeded", data: [{ url: "https://cdn.test/out.png" }] }),
    ).toEqual({ status: "completed", urls: ["https://cdn.test/out.png"] });
    expect(parsePollResult(imageSnap, { b64_json: "QUJD" })).toEqual({
      status: "completed",
      urls: ["data:image/png;base64,QUJD"],
    });
  });

  it("无失败证据且无产物视为 pending；非对象数据视为 pending", () => {
    expect(parsePollResult(imageSnap, { status: "processing", progress: 50 })).toEqual({ status: "pending", urls: [] });
    expect(parsePollResult(imageSnap, { message: "still running" })).toEqual({ status: "pending", urls: [] });
    expect(parsePollResult(imageSnap, null)).toEqual({ status: "pending", urls: [] });
    expect(parsePollResult(imageSnap, "text")).toEqual({ status: "pending", urls: [] });
  });
});

describe("openai-chat 响应解析", () => {
  it("extractChatCompletionText 提取 message.content 与旧式 text", () => {
    expect(
      extractChatCompletionText({
        choices: [{ message: { content: "第一段" } }, { text: "第二段" }, { message: { content: "" }, text: "第三段" }, null],
      }),
    ).toBe("第一段\n第二段\n第三段");
    expect(extractChatCompletionText({ choices: "x" })).toBe("");
    expect(extractChatCompletionText(null)).toBe("");
  });

  it("extractSseDelta 提取 delta.content 或 choices[0].text", () => {
    expect(extractSseDelta(JSON.stringify({ choices: [{ delta: { content: "你" } }] }))).toBe("你");
    expect(extractSseDelta(JSON.stringify({ choices: [{ text: "好" }] }))).toBe("好");
    expect(extractSseDelta(JSON.stringify({ choices: [{ delta: { content: null }, text: "旧" }] }))).toBe("旧");
    expect(extractSseDelta("not json")).toBe("");
    expect(extractSseDelta(JSON.stringify({ choices: [] }))).toBe("");
  });

  it("extractSseReasoning / extractChatCompletionReasoning 提取思维链增量", () => {
    expect(extractSseReasoning(JSON.stringify({ choices: [{ delta: { reasoning_content: "想" } }] }))).toBe("想");
    expect(extractSseReasoning(JSON.stringify({ choices: [{ delta: { reasoning: "思考" } }] }))).toBe("思考");
    expect(extractSseReasoning(JSON.stringify({ choices: [{ delta: { content: "正文" } }] }))).toBe("");
    expect(extractChatCompletionReasoning({ choices: [{ message: { reasoning_content: "完整思维" } }] })).toBe("完整思维");
    expect(extractChatCompletionReasoning({ choices: [{ message: { content: "正文" } }] })).toBe("");
  });

  it("ToolCallAccumulator 按 index 累积分片参数并解析 JSON", () => {
    const acc = new ToolCallAccumulator();
    acc.feed(
      JSON.stringify({
        choices: [
          { delta: { tool_calls: [{ index: 1, id: "call_b", function: { name: "second", arguments: "{\"y\":2}" } }] } },
        ],
      }),
    );
    acc.feed(
      JSON.stringify({
        choices: [
          { delta: { tool_calls: [{ index: 0, id: "call_a", function: { name: "gen", arguments: "{\"x\":" } }] } },
        ],
      }),
    );
    acc.feed("not json");
    acc.feed(JSON.stringify({ choices: [{ delta: { content: "text" } }] }));
    acc.feed(JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "1}" } }] } }] }));
    acc.feed(JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 2, function: { name: "broken", arguments: "{oops" } }] } }] }));
    acc.feed(JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 3, arguments: "{}" }] } }] }));

    const calls = acc.finish();
    expect(calls.map((c) => ({ id: c.id, name: c.name, args: c.args }))).toEqual([
      { id: "call_a", name: "gen", args: { x: 1 } },
      { id: "call_b", name: "second", args: { y: 2 } },
      { id: calls[2]!.id, name: "broken", args: {} },
    ]);
    expect(calls[2]!.id).toMatch(/^call_broken_2_/);
    expect(calls).toHaveLength(3);
  });

  it("ToolCallAccumulator 跳过非对象 tool_calls 元素与空 function，不抛错", () => {
    const acc = new ToolCallAccumulator();
    acc.feed(
      JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                null,
                "bad",
                5,
                { index: 0, function: null },
                { index: 1, id: "call_ok", function: { name: "good", arguments: "{\"v\":1}" } },
              ],
            },
          },
        ],
      }),
    );
    expect(acc.finish()).toEqual([{ id: "call_ok", name: "good", args: { v: 1 } }]);
  });

  it("extractChatToolCalls 跳过非对象元素与空 function", () => {
    const calls = extractChatToolCalls({
      choices: [
        {
          message: {
            tool_calls: [null, "bad", 1, { id: "call_empty", function: null }, { id: "call_ok", function: { name: "good", arguments: "{\"v\":1}" } }],
          },
        },
      ],
    });
    expect(calls).toEqual([{ id: "call_ok", name: "good", args: { v: 1 } }]);
  });

  it("extractChatToolCalls 解析非流式响应中的 tool_calls", () => {
    const calls = extractChatToolCalls({
      choices: [
        {
          message: {
            tool_calls: [
              { id: "call_1", function: { name: "gen", arguments: "{\"a\":1}" } },
              { function: { name: "obj", arguments: { b: 2 } } },
              { id: "call_3", function: { name: "bad", arguments: "{oops" } },
              { id: "call_4", function: { arguments: "{}" } },
            ],
          },
        },
      ],
    });
    expect(calls).toEqual([
      { id: "call_1", name: "gen", args: { a: 1 } },
      { id: calls[1]!.id, name: "obj", args: { b: 2 } },
      { id: "call_3", name: "bad", args: {} },
    ]);
    expect(calls[1]!.id).toMatch(/^call_obj_/);
    expect(extractChatToolCalls(null)).toEqual([]);
    expect(extractChatToolCalls({ choices: {} })).toEqual([]);
  });

});

describe("readChatTaskResponse", () => {
  it("解析非流式 JSON 响应", async () => {
    const response = new Response(JSON.stringify({ choices: [{ message: { content: "你好" } }] }));
    const parsed = await readChatTaskResponse(response);
    expect(parsed.text).toBe("你好");
    expect(parsed.data).toEqual({ choices: [{ message: { content: "你好" } }] });
  });

  it("按 SSE 行累积增量文本并忽略 [DONE] 与非法行", async () => {
    const body = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}',
      "",
      "data: not-json",
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      "data: [DONE]",
      "",
    ].join("\n");
    const parsed = await readChatTaskResponse(new Response(body));
    expect(parsed.text).toBe("Hello");
    expect(parsed.data).toEqual({ choices: [{ delta: { content: "lo" } }] });
  });

  it("无有效文本时返回空文本与原始数据", async () => {
    const parsed = await readChatTaskResponse(new Response('data: {"choices":[{"delta":{}}]}\n'));
    expect(parsed.text).toBe("");
    expect(parsed.data).toEqual({ choices: [{ delta: {} }] });
  });

  it("SSE 遇 [DONE] 立即停止并取消上游流，不等待连接关闭", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(
          'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n',
        ));
      },
      cancel() {
        cancelled = true;
      },
    });
    const parsed = await readChatTaskResponse(new Response(stream, { status: 200 }));
    expect(parsed.text).toBe("hi");
    expect(parsed.data).toEqual({ choices: [{ delta: { content: "hi" } }] });
    expect(cancelled).toBe(true);
  });
});
