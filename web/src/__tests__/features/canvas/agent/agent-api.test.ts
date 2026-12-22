/**
 * 画布 Agent API 请求构造回归测试：
 * model（对外模型 code）与 optionId 必须同时提供或同时省略；
 * 同时非空时去掉首尾空白后成对上送，仅提供其一不完整、不上送。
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
  it("streamAgent：成对 trim 上送 model 与 optionId，请求体不含 providerId", async () => {
    const signal = new AbortController().signal;
    await streamAgent({
      sessionId: 7,
      projectId: "p1",
      model: "  text-model  ",
      optionId: "  opt-1  ",
      content: "你好",
      refImages: ["ref-1"],
      canvasState: { nodes: [] },
      userActions: [{ type: "add" }],
      signal,
    });

    expect(mocks.apiStream).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.apiStream.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/agent/sessions/7/stream?model=text-model&optionId=opt-1");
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

  it("streamAgent：两者均为空时省略查询参数", async () => {
    await streamAgent({ sessionId: 8, model: "   ", optionId: "", content: "hi" });

    expect(mocks.apiStream.mock.calls[0]![0]).toBe("/api/agent/sessions/8/stream");
    expect(JSON.parse(String((mocks.apiStream.mock.calls[0]![1] as RequestInit).body))).toEqual({
      content: "hi",
    });
  });

  it.each([
    { model: "", optionId: "opt-2" },
    { model: "text-model", optionId: "  " },
  ])("streamAgent：只提供一项时不完整上送（$model / $optionId）", async ({ model, optionId }) => {
    await streamAgent({ sessionId: 9, model, optionId, content: "hi" });
    expect(mocks.apiStream.mock.calls[0]![0]).toBe("/api/agent/sessions/9/stream");
  });

  it("submitToolResults：同时提供时 trim 上送并保留结果字段", async () => {
    await submitToolResults({
      sessionId: 10,
      model: "  text-model ",
      optionId: " opt-3 ",
      results: [{ toolCallId: "c1", result: "ok" }],
      canvasState: null,
      userActions: undefined,
    });
    expect(mocks.apiStream.mock.calls[0]![0]).toBe(
      "/api/agent/sessions/10/tool-result?model=text-model&optionId=opt-3",
    );
    expect(JSON.parse(String((mocks.apiStream.mock.calls[0]![1] as RequestInit).body))).toEqual({
      results: [{ toolCallId: "c1", result: "ok" }],
      canvasState: null,
    });
  });

  it("submitToolResults：仅一项时不带查询参数", async () => {
    await submitToolResults({
      sessionId: 11,
      model: "text-model",
      optionId: "",
      results: [],
    });
    expect(mocks.apiStream.mock.calls[0]![0]).toBe("/api/agent/sessions/11/tool-result");
  });
});
