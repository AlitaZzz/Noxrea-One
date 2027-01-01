/**
 * Agent 消息流 hook 回归测试（jsdom + renderHook，agentApi 全 mock）。
 * 锁定：error 事件的 errorCode 本地化（T16）、message_user 回复提升与
 * 终止轮回传（T17 结构化标志在前端的落地行为）。
 * @vitest-environment jsdom
 */
import { act,renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestFeedbackProvider } from "@/__tests__/test-utils/TestFeedbackProvider";

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(),
  listSessions: vi.fn(),
  getSessionMessages: vi.fn(),
  deleteSession: vi.fn(),
  renameSession: vi.fn(),
  streamAgent: vi.fn(),
  submitToolResults: vi.fn(),
}));

vi.mock("@/features/canvas/agent/api", () => ({
  agentApi: {
    createSession: mocks.createSession,
    listSessions: mocks.listSessions,
    getSessionMessages: mocks.getSessionMessages,
    deleteSession: mocks.deleteSession,
    renameSession: mocks.renameSession,
    streamAgent: mocks.streamAgent,
    submitToolResults: mocks.submitToolResults,
  },
}));

import { useCanvasAgentStream } from "@/features/canvas/agent/hooks/use-canvas-agent-stream";
import { getCanvasSnapshotHash } from "@/features/canvas/commands/snapshot";
import i18n from "@/lib/i18n/config";

const encoder = new TextEncoder();

function sseResponse(frames: string[]) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const f of frames) controller.enqueue(encoder.encode(f));
      controller.close();
    },
  });
  return { ok: true, body } as unknown as Response;
}

const doneFrame = (toolCalls: unknown[]) =>
  [`event: done\ndata: ${JSON.stringify({ toolCalls })}\n\n`];

const deltaFrame = (text: string) =>
  `event: delta\ndata: ${JSON.stringify({ delta: text })}\n\n`;

const errorFrame = (msg: string) =>
  `event: error\ndata: ${JSON.stringify({ error: msg })}\n\n`;

/** 手动决定 resolve 时机的 promise：测试用它精确编排「旧回合迟到」的时序 */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * 可手动控制出帧/关闭/报错的 SSE 响应。
 * mock 的 fetch 不会响应 AbortSignal，正好模拟真实世界里
 * 「abort 后旧请求的异步续体仍可能迟到」这一不受控时序。
 */
function controllableSse() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    response: { ok: true, body } as unknown as Response,
    send: (frame: string) => controller.enqueue(encoder.encode(frame)),
    close: () => controller.close(),
  };
}

/** streamAgent/submitToolResults 每次调用返回一个手动 resolve 的 deferred */
function mockDeferredStreams(mock: ReturnType<typeof vi.fn>) {
  const defs: Array<ReturnType<typeof deferred<Response>>> = [];
  mock.mockImplementation(() => {
    const d = deferred<Response>();
    defs.push(d);
    return d.promise;
  });
  return defs;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listSessions.mockResolvedValue([]);
  mocks.getSessionMessages.mockResolvedValue([]);
  mocks.renameSession.mockResolvedValue(undefined);
});

describe("useCanvasAgentStream", () => {
  it("error 事件：errorCode 走本地化文案而非上游原文（T16）", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mocks.streamAgent.mockResolvedValue(
      sseResponse([`event: error\ndata: ${JSON.stringify({ error: "raw boom", errorCode: "agent.model_unavailable" })}\n\n`]),
    );

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    await act(async () => {
      await result.current.sendChat("hi");
    });

    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    const last = result.current.messages.at(-1);
    expect(last?.role).toBe("assistant");
    expect(last?.error).toBe(true);
    expect(last?.content).toBe(`⚠ ${i18n.t("error.agent.model_unavailable")}`);
    expect(last?.content).not.toContain("raw boom");
  });

  it("服务端内部续轮后保留先前的服务端工具调用用于实时展示", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mocks.streamAgent.mockResolvedValue(
      sseResponse([
        `event: tool_call\ndata: ${JSON.stringify({ id: "s1", name: "media_get_task", args: JSON.stringify({ intent: "查看任务", taskId: "t1" }), label: "查询生成任务", execute: "server", kind: "read" })}\n\n`,
        `event: tool_result\ndata: ${JSON.stringify({ toolCallId: "s1", result: JSON.stringify({ taskId: "t1", status: "completed" }) })}\n\n`,
        `event: tool_call\ndata: ${JSON.stringify({ id: "c2", name: "message_user", args: JSON.stringify({ intent: "总结", text: "已完成" }), label: "回复用户", execute: "client", kind: "control" })}\n\n`,
        ...doneFrame([
          { id: "c2", name: "message_user", args: JSON.stringify({ intent: "总结", text: "已完成" }), label: "回复用户", execute: "client", kind: "control" },
        ]),
      ]),
    );
    mocks.submitToolResults.mockResolvedValue(sseResponse(doneFrame([])));

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    await act(async () => {
      await result.current.sendChat("查看任务");
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));

    const assistant = result.current.messages.find((m) => m.role === "assistant" && m.content === "已完成");
    expect(assistant?.toolCalls?.map((call) => call.id)).toEqual(["s1", "c2"]);
    expect(assistant?.toolCalls?.[0]).toMatchObject({ execute: "server", kind: "read" });
    expect(result.current.messages.some((m) => m.role === "tool" && m.toolCallId === "s1")).toBe(true);
  });

  it("message_user 回复提升 + 结果回传后循环终止（T17 前端落地）", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mocks.streamAgent.mockResolvedValue(
      sseResponse(doneFrame([
        { id: "c1", name: "message_user", args: JSON.stringify({ text: "你好呀" }) },
      ])),
    );
    mocks.submitToolResults.mockResolvedValue(sseResponse(doneFrame([])));

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    await act(async () => {
      await result.current.sendChat("hi");
    });

    await waitFor(() => expect(result.current.isStreaming).toBe(false));

    // 回复文本提升为 assistant content（无占位残留）
    const assistant = result.current.messages.find((m) => m.role === "assistant" && m.content);
    expect(assistant?.content).toBe("你好呀");

    // message_user 结果单独回传，且只续了一轮（第二轮无工具即终止）
    expect(mocks.submitToolResults).toHaveBeenCalledTimes(1);
    const opts = mocks.submitToolResults.mock.calls[0][0];
    const c1Result = (opts as { results: Array<{ toolCallId: string; result: string }> }).results
      .find((r) => r.toolCallId === "c1");
    expect(c1Result?.result).toBe("消息已展示给用户。");
  });

  it("工具轮次有画布变更（mutated）时触发一次保存意图：connect_nodes 只 setEdges 也能保存（规则 2.7）", async () => {
    const { useCanvasStore } = await import("@/features/canvas/stores/canvas-store");
    const { saveManager } = await import("@/features/canvas/persistence/save-manager");
    const node = (id: string) => ({
      id,
      type: "text-node",
      position: { x: 0, y: 0 },
      data: { label: id, content: "", plainText: "" },
    });
    useCanvasStore.setState({ nodes: [node("s1"), node("s2")] as never, edges: [] });
    const dirtySpy = vi.spyOn(saveManager, "markDirtyImmediate").mockImplementation(() => {});

    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mocks.streamAgent.mockResolvedValueOnce(
      sseResponse(doneFrame([
        { id: "c1", name: "canvas_apply_ops", args: JSON.stringify({ snapshotHash: getCanvasSnapshotHash(), ops: [{ op: "connect_nodes", fromNodeId: "s1", toNodeId: "s2" }] }) },
      ])),
    );
    mocks.submitToolResults.mockResolvedValueOnce(sseResponse(doneFrame([])));

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    await act(async () => {
      await result.current.sendChat("连线");
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));

    expect(useCanvasStore.getState().edges.some((e) => e.source === "s1" && e.target === "s2")).toBe(true);
    expect(dirtySpy).toHaveBeenCalledTimes(1);
    dirtySpy.mockRestore();
    useCanvasStore.setState({ nodes: [], edges: [] });
  });

});

/**
 * AGENT-06 回合世代令牌回归测试。
 * 用真实 deferred 时序锁定：被停止的旧回合，其迟到的响应 / 错误 / finally /
 * 工具续轮一律不得修改新回合的生命周期状态（isStreaming、空占位、abortRef）。
 */
describe("useCanvasAgentStream 回合世代隔离（AGENT-06）", () => {
  /** 驱动 sendChat 走到「已发起 streamAgent 且尚未返回」的状态（不 await 整个回合） */
  async function startTurnAwaitingStream(
    result: { current: ReturnType<typeof useCanvasAgentStream> },
    text: string,
  ) {
    await act(async () => {
      void result.current.sendChat(text);
    });
  }

  it("场景A：stop → send B → A 的响应与 finally 迟到，B 的流式状态与占位不被污染", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const defs = mockDeferredStreams(mocks.streamAgent);
    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    await startTurnAwaitingStream(result, "A");
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.messages.some((m) => m.role === "assistant" && !m.content)).toBe(true);

    act(() => result.current.stopStream());
    expect(result.current.isStreaming).toBe(false);

    await startTurnAwaitingStream(result, "B");
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.messages.some((m) => m.role === "user" && m.content === "B")).toBe(true);

    // A 的响应此刻才迟到送达（真实世界 abort 后仍可能发生）
    await act(async () => {
      defs[0].resolve(controllableSse().response);
    });

    // A 的 finally 已跑过：B 仍是活跃回合，B 的空占位没有被 A 的收尾清掉
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.messages.some((m) => m.role === "assistant" && !m.content)).toBe(true);

    // B 正常完成
    const b = controllableSse();
    await act(async () => {
      defs[1].resolve(b.response);
    });
    await act(async () => {
      b.send(deltaFrame("B 说你好"));
      b.close();
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    expect(result.current.messages.some((m) => m.role === "assistant" && m.content === "B 说你好")).toBe(true);
  });

  it("场景B：A 的迟到错误不得显示到 B，B 继续正常工作", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const defs = mockDeferredStreams(mocks.streamAgent);
    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    const a = controllableSse();
    await startTurnAwaitingStream(result, "A");
    await act(async () => {
      defs[0].resolve(a.response);
    });
    // A 已进入流式读取（流打开、无数据）

    act(() => result.current.stopStream());
    await startTurnAwaitingStream(result, "B");
    const bPlaceholderCount = () =>
      result.current.messages.filter((m) => m.role === "assistant" && !m.content).length;
    expect(bPlaceholderCount()).toBe(1);

    // A 的流此刻才报错：错误渲染守卫必须丢弃（catch 的世代校验）
    await act(async () => {
      a.send(errorFrame("late boom"));
    });

    expect(result.current.messages.every((m) => !m.error)).toBe(true);
    expect(result.current.messages.some((m) => m.content?.includes("⚠"))).toBe(false);
    expect(bPlaceholderCount()).toBe(1);
    expect(result.current.isStreaming).toBe(true);

    const b = controllableSse();
    await act(async () => {
      defs[1].resolve(b.response);
    });
    await act(async () => {
      b.send(deltaFrame("B 完成"));
      b.close();
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    expect(result.current.messages.some((m) => m.content === "B 完成")).toBe(true);
  });

  it("场景B'：A 的请求 promise 迟到 reject（非流内错误）同样不得显示到 B", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const defs = mockDeferredStreams(mocks.streamAgent);
    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    await startTurnAwaitingStream(result, "A");

    act(() => result.current.stopStream());
    await startTurnAwaitingStream(result, "B");

    // A 的请求此刻才以非 Abort 错误拒绝：catch 的世代校验必须丢弃
    await act(async () => {
      defs[0].reject(new Error("late rejection"));
    });

    expect(result.current.messages.every((m) => !m.error)).toBe(true);
    expect(result.current.messages.some((m) => m.content?.includes("⚠"))).toBe(false);
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.messages.some((m) => m.role === "assistant" && !m.content)).toBe(true);

    const b = controllableSse();
    await act(async () => {
      defs[1].resolve(b.response);
    });
    await act(async () => {
      b.send(deltaFrame("B 完成"));
      b.close();
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    expect(result.current.messages.some((m) => m.content === "B 完成")).toBe(true);
  });

  it("场景B''：A 失格后迟到的 tool_result 不得追加到 B 的对话", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const defs = mockDeferredStreams(mocks.streamAgent);
    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    const a = controllableSse();
    await startTurnAwaitingStream(result, "A");
    await act(async () => {
      defs[0].resolve(a.response);
    });

    act(() => result.current.stopStream());
    await startTurnAwaitingStream(result, "B");

    await act(async () => {
      a.send(`event: tool_result\ndata: ${JSON.stringify({ toolCallId: "late", result: "stale" })}\n\n`);
    });
    expect(result.current.messages.some((m) => m.role === "tool" && m.toolCallId === "late")).toBe(false);
    expect(result.current.isStreaming).toBe(true);

    const b = controllableSse();
    await act(async () => {
      defs[1].resolve(b.response);
    });
    await act(async () => {
      b.send(deltaFrame("B 完成"));
      b.close();
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    expect(result.current.messages.some((m) => m.content === "B 完成")).toBe(true);
  });

  it("场景C：B 完成后 A 的 finally 才进入，B 的最终状态零变化且无残留锁", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const defs = mockDeferredStreams(mocks.streamAgent);
    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    await startTurnAwaitingStream(result, "A");
    act(() => result.current.stopStream());
    await startTurnAwaitingStream(result, "B");

    // B 先完整跑完（自己的 finally 正常收尾）
    const b = controllableSse();
    await act(async () => {
      defs[1].resolve(b.response);
    });
    await act(async () => {
      b.send(deltaFrame("B text"));
      b.close();
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    const snapshot = result.current.messages;

    // A 的响应此刻才迟到
    await act(async () => {
      defs[0].resolve(controllableSse().response);
    });
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.messages).toEqual(snapshot);

    // 无残留锁：第三个回合可以正常发起并完成
    await startTurnAwaitingStream(result, "C");
    const c = controllableSse();
    await act(async () => {
      defs[2].resolve(c.response);
    });
    await act(async () => {
      c.send(deltaFrame("C text"));
      c.close();
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    expect(result.current.messages.some((m) => m.content === "C text")).toBe(true);
  });

  it("场景D：工具续轮中 stop → B 启动 → A 的迟到续轮不得复活，abortRef 仍归 B", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const streamDefs = mockDeferredStreams(mocks.streamAgent);
    const toolDefs = mockDeferredStreams(mocks.submitToolResults);
    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    // A round1：message_user 工具 → 回传 submitToolResults（挂起）
    await act(async () => {
      void result.current.sendChat("A");
    });
    const a = controllableSse();
    await act(async () => {
      streamDefs[0].resolve(a.response);
    });
    await act(async () => {
      a.send(doneFrame([{ id: "c1", name: "message_user", args: JSON.stringify({ text: "m" }) }])[0]);
      a.close();
    });
    await waitFor(() => expect(mocks.submitToolResults).toHaveBeenCalledTimes(1));

    act(() => result.current.stopStream());
    await startTurnAwaitingStream(result, "B");
    expect(result.current.isStreaming).toBe(true);
    const bSignal = (mocks.streamAgent.mock.calls[1][0] as { signal: AbortSignal }).signal;
    expect(bSignal.aborted).toBe(false);

    // A 的续轮响应此刻才迟到：A 必须在续轮守卫处退出——
    // 不复活（不再发起任何请求）、不覆写 abortRef、不清理 B 的占位
    await act(async () => {
      toolDefs[0].resolve(controllableSse().response);
    });
    expect(mocks.submitToolResults).toHaveBeenCalledTimes(1);
    expect(mocks.streamAgent).toHaveBeenCalledTimes(2);
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.messages.some((m) => m.role === "assistant" && !m.content)).toBe(true);
    expect(bSignal.aborted).toBe(false);

    // B 正常完成；再点停止命中的仍是 B 的控制器（abortRef 未被 A 劫持）
    const b = controllableSse();
    await act(async () => {
      streamDefs[1].resolve(b.response);
    });
    await act(async () => {
      b.send(deltaFrame("B done"));
      b.close();
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    act(() => result.current.stopStream());
    expect(bSignal.aborted).toBe(true);
  });

  it("newChat 使在途回合失格：旧回合迟到响应不得污染后续对话", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const defs = mockDeferredStreams(mocks.streamAgent);
    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    await startTurnAwaitingStream(result, "A");
    act(() => result.current.newChat());
    expect(result.current.messages).toEqual([]);
    expect(result.current.isStreaming).toBe(false);

    await startTurnAwaitingStream(result, "B");
    expect(result.current.isStreaming).toBe(true);

    await act(async () => {
      defs[0].resolve(controllableSse().response);
    });
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.messages.some((m) => m.role === "assistant" && !m.content)).toBe(true);

    const b = controllableSse();
    await act(async () => {
      defs[1].resolve(b.response);
    });
    await act(async () => {
      b.send(deltaFrame("B text"));
      b.close();
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    expect(result.current.messages.some((m) => m.content === "B text")).toBe(true);
  });

  it("重入守卫：流式进行中再次 sendChat 不开启第二个回合", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mockDeferredStreams(mocks.streamAgent);
    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    await startTurnAwaitingStream(result, "A");
    await startTurnAwaitingStream(result, "B");

    expect(result.current.messages.filter((m) => m.role === "user")).toHaveLength(1);
    expect(mocks.streamAgent).toHaveBeenCalledTimes(1);
  });

  it("组件卸载时中止在途请求并使回合失格", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const defs = mockDeferredStreams(mocks.streamAgent);
    const { result, unmount } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });

    await startTurnAwaitingStream(result, "hi");
    expect(mocks.streamAgent).toHaveBeenCalledTimes(1);
    const signal = (mocks.streamAgent.mock.calls[0]![0] as { signal?: AbortSignal }).signal;
    expect(signal?.aborted).toBe(false);

    unmount();
    expect(signal?.aborted).toBe(true);

    // 迟到的 abort 拒绝不得抛出未处理异常，也不得回写已卸载组件的状态
    await act(async () => {
      defs[0].reject(new DOMException("Aborted", "AbortError"));
    });
  });
});

describe("会话自动标题共享规则", () => {
  it("首次发送按 trim + 30 码元 + 不拆代理对派生 createSession 标题", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mocks.streamAgent.mockResolvedValue(sseResponse(doneFrame([])));

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    await act(async () => {
      await result.current.sendChat(`  ${"a".repeat(29)}😀  `);
    });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));

    expect(mocks.createSession).toHaveBeenCalledWith("a".repeat(29), undefined);
  });
});

describe("只读缓存与读取收敛", () => {
  it("同一回合重复读取相同参数返回 cacheReplay，不重复执行", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    const readCall = {
      id: "r1", name: "canvas_get_state", kind: "read",
      args: JSON.stringify({ intent: "读取画布当前状态" }),
    };
    mocks.streamAgent.mockResolvedValue(sseResponse(doneFrame([readCall])));
    mocks.submitToolResults
      .mockResolvedValueOnce(sseResponse(doneFrame([{ ...readCall, id: "r2" }])))
      .mockResolvedValueOnce(sseResponse(doneFrame([])));

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    await act(async () => { await result.current.sendChat("看看画布"); });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));

    expect(mocks.submitToolResults).toHaveBeenCalledTimes(2);
    const secondResults = (mocks.submitToolResults.mock.calls[1]![0] as {
      results: Array<{ toolCallId: string; result: string }>;
    }).results;
    expect(secondResults[0]!.toolCallId).toBe("r2");
    expect(secondResults[0]!.result).toContain("cacheReplay");
  });
});

describe("思维链流式事件", () => {
  it("reasoning 增量写入 assistant 消息并随正文保留", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mocks.streamAgent.mockResolvedValue(sseResponse([
      `event: reasoning\ndata: ${JSON.stringify({ delta: "先分析" })}\n\n`,
      `event: reasoning\ndata: ${JSON.stringify({ delta: "再回答" })}\n\n`,
      deltaFrame("答案"),
      ...doneFrame([]),
    ]));

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    await act(async () => { await result.current.sendChat("问题"); });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    const assistant = result.current.messages.find((m) => m.role === "assistant");
    expect(assistant?.reasoning).toBe("先分析再回答");
    expect(assistant?.content).toBe("答案");
  });
});

describe("思维链占位保留", () => {
  it("只有思维链没有正文时，完成后仍保留 assistant 思维链消息", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mocks.streamAgent.mockResolvedValue(sseResponse([
      `event: reasoning\ndata: ${JSON.stringify({ delta: "只有思考" })}\n\n`,
      ...doneFrame([]),
    ]));

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    await act(async () => { await result.current.sendChat("问题"); });
    await waitFor(() => expect(result.current.isStreaming).toBe(false));
    const assistant = result.current.messages.find((m) => m.role === "assistant");
    expect(assistant?.reasoning).toBe("只有思考");
    expect(assistant?.content).toBe("");
  });
});

describe("ask_user 等待期间停止", () => {
  it("停止后失格回合不再回传工具结果或继续续轮", async () => {
    mocks.createSession.mockResolvedValue({ id: 7, title: "hi" });
    mocks.streamAgent.mockResolvedValue(sseResponse(doneFrame([
      { id: "q1", name: "ask_user", kind: "control", args: JSON.stringify({ intent: "询问", question: "选哪个？", options: [{ id: "a", label: "A" }] }) },
    ])));

    const { result } = renderHook(() => useCanvasAgentStream("model-x", "opt-x"), { wrapper: TestFeedbackProvider });
    let sending!: Promise<void>;
    await act(async () => {
      sending = result.current.sendChat("问题");
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.pendingQuestion).not.toBeNull());
    act(() => result.current.stopStream());
    await act(async () => { await sending; });
    expect(mocks.submitToolResults).not.toHaveBeenCalled();
    expect(result.current.isStreaming).toBe(false);
  });
});
