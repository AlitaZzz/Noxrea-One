/**
 * 画布 Agent API 请求构造回归测试：
 * 空白模型名不得上送 `model` 查询参数（由服务端回退默认模型），
 * 非空模型名去除首尾空白，providerId 与其他请求字段保持原样。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  apiStream: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  api: mocks.api,
  apiStream: mocks.apiStream,
}));

import { streamAgent, submitToolResults } from "@/features/canvas/agent/api";

const response = { ok: true } as unknown as Response;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiStream.mockResolvedValue(response);
});

describe("agent stream 查询参数", () => {
  it("streamAgent：去掉模型名首尾空白并携带 providerId", async () => {
    const signal = new AbortController().signal;
    await streamAgent({
      sessionId: 7,
      projectId: "p1",
      modelId: "  text-model  ",
      providerId: "provider-1",
      content: "你好",
      refImages: ["ref-1"],
      canvasState: { nodes: [] },
      userActions: [{ type: "add" }],
      signal,
    });

    expect(mocks.apiStream).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.apiStream.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/agent/sessions/7/stream?model=text-model&providerId=provider-1");
    expect(init.method).toBe("POST");
    expect(init.signal).toBe(signal);
    expect(JSON.parse(String(init.body))).toEqual({
      content: "你好",
      projectId: "p1",
      refImages: ["ref-1"],
      canvasState: { nodes: [] },
      userActions: [{ type: "add" }],
    });
  });

  it("streamAgent：空白模型名省略 model，仅保留非空查询参数", async () => {
    await streamAgent({ sessionId: 8, modelId: "   ", content: "hi" });

    expect(mocks.apiStream.mock.calls[0]![0]).toBe("/api/agent/sessions/8/stream");
    expect(JSON.parse(String((mocks.apiStream.mock.calls[0]![1] as RequestInit).body))).toEqual({
      content: "hi",
    });
  });

  it("streamAgent：空白模型名但存在 providerId 时仍上送 providerId", async () => {
    await streamAgent({ sessionId: 9, modelId: "", providerId: "provider-2", content: "hi" });

    expect(mocks.apiStream.mock.calls[0]![0]).toBe(
      "/api/agent/sessions/9/stream?providerId=provider-2",
    );
  });

  it("submitToolResults：空白模型名省略 model，非空时 trim 并保留结果字段", async () => {
    await submitToolResults({
      sessionId: 10,
      modelId: "",
      providerId: "provider-3",
      results: [{ toolCallId: "c1", result: "ok" }],
      canvasState: null,
      userActions: undefined,
    });
    expect(mocks.apiStream.mock.calls[0]![0]).toBe(
      "/api/agent/sessions/10/tool-result?providerId=provider-3",
    );
    expect(JSON.parse(String((mocks.apiStream.mock.calls[0]![1] as RequestInit).body))).toEqual({
      results: [{ toolCallId: "c1", result: "ok" }],
      canvasState: null,
    });

    mocks.apiStream.mockClear();
    await submitToolResults({
      sessionId: 11,
      modelId: "  text-model ",
      results: [],
    });
    expect(mocks.apiStream.mock.calls[0]![0]).toBe(
      "/api/agent/sessions/11/tool-result?model=text-model",
    );
  });
});
