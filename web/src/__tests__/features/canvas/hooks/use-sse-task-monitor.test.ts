/**
 * 生成任务监控 hook 回归测试（jsdom + renderHook，store 用真实 zustand）。
 * 锁定 T11 统一解析器接入后的行为：SSE 终态回填（图片/文本/失败）、
 * taskBinding 清除、尺寸异步二次回填、对账兜底（online 事件触发）。
 * @vitest-environment jsdom
 */
import { act,renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamGenerationTask: vi.fn(),
  fetchTasksStatus: vi.fn(),
  cancelGenerationTask: vi.fn(),
  loadMediaDimensions: vi.fn(),
}));

vi.mock("@/features/canvas/api/generation-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/canvas/api/generation-api")>();
  return {
    ...actual,
    generationApi: {
      streamGenerationTask: mocks.streamGenerationTask,
      fetchTasksStatus: mocks.fetchTasksStatus,
      cancelGenerationTask: mocks.cancelGenerationTask,
    },
  };
});
vi.mock("@/lib/utils/image-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils/image-utils")>();
  return {
    ...actual,
    loadMediaDimensions: mocks.loadMediaDimensions,
  };
});
vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: { markDirty: vi.fn(), markDirtyImmediate: vi.fn() },
}));

import type { TaskStatusEvent } from "@/features/canvas/api/generation-api";
import { useSseTaskMonitor } from "@/features/canvas/hooks/use-sse-task-monitor";
import {
  type GenerationNoticeTask,
  subscribeGenerationTaskSuccess,
} from "@/features/canvas/notifications/generation-completion-tracker";
import { registerPreGenEntry } from "@/features/canvas/panels/use-generation-submit";
import { redoAction, undoAction } from "@/features/canvas/shared/canvas-edit-actions";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import {
  beginHistoryTransaction,
  resetHistoryRecorderForTests,
} from "@/features/canvas/stores/history-recorder";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import { changeSession } from "@/lib/session-lifecycle";

const encoder = new TextEncoder();

/** 构造 SSE 响应：逐帧下发后关闭 */
function sseResponse(frames: string[]) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const f of frames) controller.enqueue(encoder.encode(f));
      controller.close();
    },
  });
  return { ok: true, body } as unknown as Response;
}

/** 永不产出数据的挂起流（模拟 SSE 连接挂死，只走对账路径） */
function stalledResponse() {
  const body = new ReadableStream<Uint8Array>({ start() {} });
  return { ok: true, body } as unknown as Response;
}

function deferredResponse() {
  let close!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      close = () => {
        controller.close();
      };
    },
  });
  return { response: { ok: true, body } as unknown as Response, close };
}

function controlledSseResponse() {
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
    },
  });
  return {
    response: { ok: true, body } as unknown as Response,
    send: (frames: string[]) => {
      for (const frame of frames) streamController.enqueue(encoder.encode(frame));
    },
    close: () => streamController.close(),
  };
}

const terminalFrame = (evt: TaskStatusEvent) =>
  [`event: status\ndata: ${JSON.stringify({ type: "status", ...evt })}\n\n`];

function addWatchedNode(nodeId: string, taskId: string, extra: Record<string, unknown> = {}) {
  useCanvasStore.setState({
    nodes: [
      {
        id: nodeId,
        type: "image-node",
        position: { x: 0, y: 0 },
        data: { taskBinding: { taskId, status: "processing" }, ...extra },
      },
    ] as never,
  });
}

const notif = { success: vi.fn(), error: vi.fn() };
let notices: GenerationNoticeTask[] = [];
let unsubscribeNotices: (() => void) | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  changeSession();
  notices = [];
  unsubscribeNotices = subscribeGenerationTaskSuccess((task) => notices.push(task));
  useCanvasStore.setState({ nodes: [], edges: [] });
  useHistoryStore.getState().clear();
  mocks.loadMediaDimensions.mockResolvedValue({ w: 100, h: 50 });
});

afterEach(() => {
  unsubscribeNotices?.();
  unsubscribeNotices = null;
  useCanvasStore.setState({ nodes: [], edges: [] });
});

describe("useSseTaskMonitor", () => {
  it.each([undefined, "Lighting", "Multi-angle", "My renamed image"])("SSE 图像终态：回填内容和尺寸，保留标题 %s", async (label) => {
    addWatchedNode("n1", "t1", { label });
    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t1", status: "completed",
        resultKeys: ["01900000-0000-7000-8000-000000000001/aa/x.png"], resultSizes: [123], prompt: "pp",
      })),
    );

    renderHook(() => useSseTaskMonitor(notif));

    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/aa/x.png");
      expect(data.taskBinding).toBeUndefined();
      expect(data.fileSize).toBe(123);
      expect(data.label).toBe(label);
    });
    // 异步尺寸回填（loadMediaDimensions mock 100x50）
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.naturalWidth).toBe(100);
      expect(data.naturalHeight).toBe(50);
      expect(data.label).toBe(label);
    });
    // 成功提醒由全局完成提醒统一发出：monitor 只登记完成事件，不再直接弹成功 toast
    await waitFor(() => expect(notices).toHaveLength(1));
    expect(notices[0]).toMatchObject({
      taskId: "t1",
      kind: "image",
      prompt: "pp",
      thumbnailKey: "01900000-0000-7000-8000-000000000001/aa/x.png",
    });
    expect(notif.success).not.toHaveBeenCalled();
    expect(notif.error).not.toHaveBeenCalled();
    // 终态回填走 skipHistory：不产生撤销历史
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
  });

  it("生成期间用户编辑节点：结果同步进中间条目，撤销编辑不回退结果且不复活进行中绑定", async () => {
    addWatchedNode("n1", "t1");
    resetHistoryRecorderForTests({
      nodes: useCanvasStore.getState().nodes,
      edges: [],
    });
    const token = beginHistoryTransaction({ reserve: true });
    registerPreGenEntry("t1", token);
    useCanvasStore.getState().updateNodeVisual("n1", {
      position: { x: 50, y: 60 },
      history: { kind: "step" },
    });
    expect(useHistoryStore.getState().undoStack).toHaveLength(2);

    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t1",
        status: "completed",
        resultKeys: ["01900000-0000-7000-8000-000000000001/aa/x.png"],
        resultSizes: [123],
      })),
    );

    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/aa/x.png");
      expect(data.naturalWidth).toBe(100);
    });

    expect(undoAction()).toBe(true);
    const undone = useCanvasStore.getState().nodes[0]!;
    expect(undone.position).toEqual({ x: 0, y: 0 });
    expect((undone.data as Record<string, unknown>).src).toBe(
      "01900000-0000-7000-8000-000000000001/aa/x.png",
    );
    expect((undone.data as Record<string, unknown>).taskBinding).toBeUndefined();

    expect(redoAction()).toBe(true);
    const redone = useCanvasStore.getState().nodes[0]!;
    expect(redone.position).toEqual({ x: 50, y: 60 });
    expect((redone.data as Record<string, unknown>).src).toBe(
      "01900000-0000-7000-8000-000000000001/aa/x.png",
    );
  });

  it("生成期间用户编辑 + 可重试下载失败：撤销编辑恢复完整失败绑定", async () => {
    addWatchedNode("n1", "t1", {
      taskBinding: { taskId: "t1", status: "processing", pendingAction: "image-generate", startedAt: 1000 },
    });
    resetHistoryRecorderForTests({
      nodes: useCanvasStore.getState().nodes,
      edges: [],
    });
    const token = beginHistoryTransaction({ reserve: true });
    registerPreGenEntry("t1", token);
    useCanvasStore.getState().updateNodeVisual("n1", {
      position: { x: 50, y: 60 },
      history: { kind: "step" },
    });

    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t1",
        status: "failed",
        error: "生成结果下载超时",
        errorCode: "generation.download_timeout",
        canRetryDownload: true,
      })),
    );
    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect((data.taskBinding as Record<string, unknown> | undefined)?.retryable).toBe(true);
    });

    expect(undoAction()).toBe(true);
    const node = useCanvasStore.getState().nodes[0]!;
    expect(node.position).toEqual({ x: 0, y: 0 });
    expect((node.data as Record<string, unknown>).taskBinding).toMatchObject({
      taskId: "t1",
      status: "failed",
      pendingAction: "image-generate",
      startedAt: 1000,
      errorCode: "generation.download_timeout",
      error: "生成结果下载超时",
      retryable: true,
    });
  });

  it("完成结果探测期间节点被删除：结果事务仍定稿，撤销删除恢复结果并可继续撤销生成", async () => {
    useCanvasStore.setState({
      nodes: [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { label: "base" } }] as never,
      edges: [],
    });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });
    const token = beginHistoryTransaction({ reserve: true });
    registerPreGenEntry("t1", token);
    useCanvasStore.getState().updateNodeData(
      "n1",
      { taskBinding: { taskId: "t1", status: "processing", startedAt: 1000 } },
      undefined,
      { history: { kind: "transaction", token } },
    );
    let resolveDims!: (dims: { w: number; h: number }) => void;
    mocks.loadMediaDimensions.mockReturnValue(new Promise((resolve) => {
      resolveDims = resolve;
    }));
    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t1",
        status: "completed",
        resultKeys: ["01900000-0000-7000-8000-000000000001/aa/probe.png"],
        resultSizes: [123],
      })),
    );
    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/aa/probe.png");
    });

    useCanvasStore.getState().removeNodes(["n1"], { history: { kind: "step" } });
    await act(async () => {
      resolveDims({ w: 100, h: 50 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => {
      expect(useHistoryStore.getState().undoStack.some((entry) => entry.pending)).toBe(false);
    });

    expect(undoAction()).toBe(true);
    const restored = useCanvasStore.getState().nodes[0]!;
    expect((restored.data as Record<string, unknown>).src).toBe(
      "01900000-0000-7000-8000-000000000001/aa/probe.png",
    );
    expect(undoAction()).toBe(true);
    const beforeGeneration = useCanvasStore.getState().nodes[0]!;
    expect((beforeGeneration.data as Record<string, unknown>).src).toBeUndefined();
    expect((beforeGeneration.data as Record<string, unknown>).taskBinding).toBeUndefined();
  });

  it("删除生成中节点期间终态到达：保留事务，撤销删除后结果仍落入历史", async () => {
    useCanvasStore.setState({
      nodes: [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { label: "base" } }] as never,
      edges: [],
    });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });
    const token = beginHistoryTransaction({ reserve: true });
    registerPreGenEntry("t1", token);
    useCanvasStore.getState().updateNodeData(
      "n1",
      { taskBinding: { taskId: "t1", status: "processing", startedAt: 1000 } },
      undefined,
      { history: { kind: "transaction", token } },
    );
    const stream = controlledSseResponse();
    mocks.streamGenerationTask.mockResolvedValue(stream.response);
    mocks.fetchTasksStatus.mockResolvedValue([
      {
        taskId: "t1",
        status: "completed",
        resultKeys: ["01900000-0000-7000-8000-000000000001/bb/revive.png"],
        resultSizes: [9],
      },
    ]);
    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(1));

    useCanvasStore.getState().removeNodes(["n1"], { history: { kind: "step" } });
    await act(async () => {
      stream.send(terminalFrame({
        taskId: "t1",
        status: "completed",
        resultKeys: ["01900000-0000-7000-8000-000000000001/bb/revive.png"],
        resultSizes: [9],
      }));
      stream.close();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(useCanvasStore.getState().nodes).toHaveLength(0);
    expect(useHistoryStore.getState().undoStack.some((entry) => entry.pending)).toBe(true);

    expect(undoAction()).toBe(true);
    expect((useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>).taskBinding).toMatchObject({
      taskId: "t1",
      status: "processing",
    });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/bb/revive.png");
    });
    await waitFor(() => {
      expect(useHistoryStore.getState().undoStack.some((entry) => entry.pending)).toBe(false);
    });
    expect(undoAction()).toBe(true);
    expect((useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>).src).toBeUndefined();
  });

  it("重试再次可重试失败：更早的首轮失败条目同步最新失败绑定", async () => {
    useCanvasStore.setState({
      nodes: [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { label: "base" } }] as never,
      edges: [],
    });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });
    const firstToken = beginHistoryTransaction({ reserve: true });
    registerPreGenEntry("t1", firstToken);
    useCanvasStore.getState().updateNodeData(
      "n1",
      { taskBinding: { taskId: "t1", status: "processing", pendingAction: "image-generate", startedAt: 1000 } },
      undefined,
      { history: { kind: "transaction", token: firstToken } },
    );
    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t1",
        status: "failed",
        error: "首次下载失败",
        errorCode: "generation.download_timeout",
        canRetryDownload: true,
      })),
    );
    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect(data.taskBinding).toMatchObject({ status: "failed", error: "首次下载失败" });
    });
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);

    const retryToken = beginHistoryTransaction({ reserve: true });
    registerPreGenEntry("t1", retryToken, { retry: true });
    useCanvasStore.getState().updateNodeData(
      "n1",
      { taskBinding: { taskId: "t1", status: "processing", pendingAction: "image-generate", startedAt: 2000 } },
      undefined,
      { history: { kind: "transaction", token: retryToken } },
    );
    mocks.fetchTasksStatus.mockResolvedValue([
      {
        taskId: "t1",
        status: "failed",
        error: "再次下载失败",
        errorCode: "generation.download_failed",
        canRetryDownload: true,
      },
    ]);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect(data.taskBinding).toMatchObject({
        status: "failed",
        startedAt: 2000,
        error: "再次下载失败",
      });
    });

    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
    const firstFailure = useHistoryStore.getState().undoStack[0]!;
    const after = firstFailure.patch.nodes?.changes.find((change) => change.id === "n1")?.after;
    expect((after?.data as Record<string, unknown> | undefined)?.taskBinding).toMatchObject({
      taskId: "t1",
      status: "failed",
      startedAt: 2000,
      error: "再次下载失败",
    });
    expect(undoAction()).toBe(true);
    expect((useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>).taskBinding).toBeUndefined();
    expect(redoAction()).toBe(true);
    expect((useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>).taskBinding).toMatchObject({
      startedAt: 2000,
      error: "再次下载失败",
    });
  });

  it("SSE 与对账重复送达可重试失败：不向更早历史快照写入失败绑定", async () => {
    useCanvasStore.setState({
      nodes: [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { label: "base" } }] as never,
      edges: [],
    });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });
    useCanvasStore.getState().updateNodeData("n1", { label: "old" }, undefined, { history: { kind: "step" } });
    const token = beginHistoryTransaction({ reserve: true });
    registerPreGenEntry("t1", token);
    useCanvasStore.getState().updateNodeData(
      "n1",
      { taskBinding: { taskId: "t1", status: "processing", pendingAction: "image-generate", startedAt: 1000 } },
      undefined,
      { history: { kind: "transaction", token } },
    );

    let resolveStatus!: (events: TaskStatusEvent[]) => void;
    mocks.fetchTasksStatus.mockReturnValue(new Promise<TaskStatusEvent[]>((resolve) => {
      resolveStatus = resolve;
    }));
    const stream = controlledSseResponse();
    mocks.streamGenerationTask.mockResolvedValue(stream.response);
    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(1));

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(mocks.fetchTasksStatus).toHaveBeenCalledTimes(1));

    const failedEvent: TaskStatusEvent = {
      taskId: "t1",
      status: "failed",
      error: "生成结果下载超时",
      errorCode: "generation.download_timeout",
      canRetryDownload: true,
    };
    await act(async () => {
      stream.send(terminalFrame(failedEvent));
      stream.close();
    });
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect((data.taskBinding as Record<string, unknown> | undefined)?.retryable).toBe(true);
    });

    await act(async () => {
      resolveStatus([failedEvent]);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const olderEntry = useHistoryStore.getState().undoStack[0]!;
    const change = olderEntry.patch.nodes?.changes.find((item) => item.id === "n1");
    expect(change?.before && (change.before.data as Record<string, unknown>).taskBinding).toBeUndefined();
    expect(change?.after && (change.after.data as Record<string, unknown>).taskBinding).toBeUndefined();
    expect(useHistoryStore.getState().undoStack).toHaveLength(2);
  });

  it("重试下载再次可重试失败：取消重试事务，不产生额外撤销步", async () => {
    addWatchedNode("n1", "t1", {
      taskBinding: {
        taskId: "t1",
        status: "failed",
        pendingAction: "image-generate",
        startedAt: 1000,
        errorCode: "generation.download_timeout",
        error: "生成结果下载超时",
        retryable: true,
      },
    });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });
    const token = beginHistoryTransaction({ reserve: true });
    registerPreGenEntry("t1", token, { retry: true });
    useCanvasStore.getState().updateNodeData(
      "n1",
      { taskBinding: { taskId: "t1", status: "processing", pendingAction: "image-generate", startedAt: 2000 } },
      undefined,
      { history: { kind: "transaction", token } },
    );
    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t1",
        status: "failed",
        error: "仍下载失败",
        errorCode: "generation.download_failed",
        canRetryDownload: true,
      })),
    );
    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect(data.taskBinding).toMatchObject({
        taskId: "t1",
        status: "failed",
        startedAt: 2000,
        retryable: true,
      });
    });
    expect(useHistoryStore.getState().undoStack).toHaveLength(0);
    expect(useHistoryStore.getState().undoStack.some((entry) => entry.pending)).toBe(false);
  });

  it("刷新后无预生成 token 的任务：结果同步进生成期间用户编辑快照", async () => {
    addWatchedNode("n1", "t1", {
      taskBinding: { taskId: "t1", status: "processing", startedAt: 1000 },
    });
    resetHistoryRecorderForTests({ nodes: useCanvasStore.getState().nodes, edges: [] });
    useCanvasStore.getState().updateNodeVisual("n1", {
      position: { x: 50, y: 60 },
      history: { kind: "step" },
    });
    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t1",
        status: "completed",
        resultKeys: ["01900000-0000-7000-8000-000000000001/aa/reload.png"],
        resultSizes: [123],
      })),
    );
    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0]!.data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/aa/reload.png");
    });
    await waitFor(() => expect(useHistoryStore.getState().undoStack.some((entry) => entry.pending)).toBe(false));

    expect(undoAction()).toBe(true);
    const undone = useCanvasStore.getState().nodes[0]!;
    expect(undone.position).toEqual({ x: 0, y: 0 });
    expect((undone.data as Record<string, unknown>).src).toBe(
      "01900000-0000-7000-8000-000000000001/aa/reload.png",
    );
    expect(redoAction()).toBe(true);
    const redone = useCanvasStore.getState().nodes[0]!;
    expect(redone.position).toEqual({ x: 50, y: 60 });
    expect((redone.data as Record<string, unknown>).src).toBe(
      "01900000-0000-7000-8000-000000000001/aa/reload.png",
    );
  });

  it("SSE 文本终态：resultText 经 textToTiptapHtml 回填 content", async () => {
    useCanvasStore.setState({
      nodes: [
        {
          id: "t-node", type: "text-node", position: { x: 0, y: 0 },
          data: { taskBinding: { taskId: "t2", status: "pending" } },
        },
      ] as never,
    });
    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t2", status: "completed", resultText: "你好\n世界",
      })),
    );

    renderHook(() => useSseTaskMonitor(notif));

    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.content).toBe("<p>你好<br>世界</p>");
      expect(data.plainText).toBe("你好\n世界");
      expect(data.taskBinding).toBeUndefined();
    });
    await waitFor(() => expect(notices).toHaveLength(1));
    expect(notices[0]).toMatchObject({ taskId: "t2", kind: "text", thumbnailKey: null });
  });

  it("SSE 失败终态：清 taskBinding 并走 error 通知", async () => {
    addWatchedNode("n2", "t3");
    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t3", status: "failed",
        error: "boom", errorCode: "generation.timeout",
      })),
    );

    renderHook(() => useSseTaskMonitor(notif));

    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.taskBinding).toBeUndefined();
    });
    await waitFor(() => expect(notif.error).toHaveBeenCalledTimes(1));
    expect(notif.success).not.toHaveBeenCalled();
    // 失败清理路径同样 skipHistory：不产生撤销历史
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
  });

  it("对账兜底：SSE 挂死时 online 事件按 DB 状态回填", async () => {
    addWatchedNode("n3", "t4");
    mocks.streamGenerationTask.mockResolvedValue(stalledResponse());
    mocks.fetchTasksStatus.mockResolvedValue([
      { type: "status", taskId: "t4", status: "completed", resultKeys: ["01900000-0000-7000-8000-000000000001/bb/y.png"] },
    ]);

    renderHook(() => useSseTaskMonitor(notif));
    // 首次扫描已建立挂起的 SSE；网络恢复触发对账
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/bb/y.png");
      expect(data.taskBinding).toBeUndefined();
    });
    expect(mocks.fetchTasksStatus).toHaveBeenCalledWith(["t4"]);
  });

  it("对照：forceHistory 写入确实产生撤销历史（证明上方断言非空转）", () => {
    useCanvasStore.setState({
      nodes: [{ id: "c1", type: "text-node", position: { x: 0, y: 0 }, data: {} }] as never,
    });
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
    useCanvasStore.getState().updateNodeData("c1", { content: "x" }, undefined, { history: { kind: "step" } });
    expect(useHistoryStore.getState().undoStack.length).toBe(1);
  });

  it("SSE 失败终态弹出预生成快照（注册表接线，Spec: canvas-undo-redo-integrity 规则 5）", async () => {
    addWatchedNode("n1", "t1");
    // 模拟提交收尾：开启预生成占位事务 + 绑定写入（skipHistory 归入事务）+ 注册表登记
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeData("n1", { probe: "bound" }, undefined, {
      history: { kind: "transaction", token },
    });
    registerPreGenEntry("t1", token);
    const depth = useHistoryStore.getState().undoStack.length;
    expect(depth).toBe(1);

    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({ taskId: "t1", status: "failed", error: "boom" })),
    );

    renderHook(() => useSseTaskMonitor(notif));

    // 失败终态：预生成快照弹出，撤销栈不留无效步；绑定清除（skipHistory）
    await waitFor(() => {
      expect(useHistoryStore.getState().undoStack.length).toBe(depth - 1);
    });
    expect((useCanvasStore.getState().nodes[0].data as Record<string, unknown>).taskBinding).toBeUndefined();
    expect(notif.error).toHaveBeenCalledTimes(1);
  });

  it("下载失败可重试时保留预生成快照，重试成功后仍可由撤销移除结果", async () => {
    addWatchedNode("n1", "t1");
    const token = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().updateNodeData("n1", { probe: "bound" }, undefined, {
      history: { kind: "transaction", token },
    });
    registerPreGenEntry("t1", token);
    const depth = useHistoryStore.getState().undoStack.length;
    expect(depth).toBe(1);

    mocks.streamGenerationTask
      .mockResolvedValueOnce(
        sseResponse(terminalFrame({
          taskId: "t1",
          status: "failed",
          error: "生成结果下载超时",
          errorCode: "generation.download_timeout",
          canRetryDownload: true,
        })),
      )
      .mockResolvedValueOnce(
        sseResponse(terminalFrame({
          taskId: "t1",
          status: "completed",
          resultKeys: ["01900000-0000-7000-8000-000000000001/ee/retry-undo.png"],
          resultSizes: [55],
        })),
      );

    renderHook(() => useSseTaskMonitor(notif));

    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect((data.taskBinding as Record<string, unknown> | undefined)?.retryable).toBe(true);
    });
    // 可重试失败不弹出预生成快照（任务仍可能成功），但条目必须定稿为非 pending，
    // 不得以活动占位永久阻塞撤销
    expect(useHistoryStore.getState().undoStack.length).toBe(depth);
    expect(useHistoryStore.getState().undoStack[0]?.pending).toBeFalsy();

    // 模拟点击重试 → 终态成功
    act(() => {
      useCanvasStore.getState().updateNodeData(
        "n1",
        { taskBinding: { taskId: "t1", status: "processing", startedAt: Date.now() } },
        undefined,
        { history: { kind: "skip" } },
      );
    });
    await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(2), { timeout: 6000 });
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/ee/retry-undo.png");
      expect(data.taskBinding).toBeUndefined();
    });
    // 快照保留在撤销栈：撤销一次可移除重试成功的结果
    expect(useHistoryStore.getState().undoStack.length).toBe(depth);
  }, 15_000);

  it("下载失败且 canRetryDownload → 保留 failed 态 taskBinding（含原因与 retryable）", async () => {
    addWatchedNode("n1", "t1");
    mocks.streamGenerationTask.mockResolvedValue(
      sseResponse(terminalFrame({
        taskId: "t1",
        status: "failed",
        error: "生成结果下载超时",
        errorCode: "generation.download_timeout",
        canRetryDownload: true,
      })),
    );

    renderHook(() => useSseTaskMonitor(notif));

    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.taskBinding).toMatchObject({
        taskId: "t1",
        status: "failed",
        errorCode: "generation.download_timeout",
        error: "生成结果下载超时",
        retryable: true,
      });
    });
    expect(notif.error).toHaveBeenCalledTimes(1);
    // 失败态不产生撤销历史
    expect(useHistoryStore.getState().undoStack.length).toBe(0);
  });

  it("对账请求在途期间已重试（startedAt 变化）→ 旧轮次终态不覆盖新绑定", async () => {
    addWatchedNode("n1", "t1", {
      taskBinding: { taskId: "t1", status: "processing", startedAt: 1000 },
    });
    mocks.streamGenerationTask.mockResolvedValue(stalledResponse());
    let resolveStatus!: (value: TaskStatusEvent[]) => void;
    mocks.fetchTasksStatus.mockReturnValue(
      new Promise<TaskStatusEvent[]>((resolve) => {
        resolveStatus = resolve;
      }),
    );

    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(1));

    // 对账请求发出（捕获旧轮次 startedAt=1000）
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(mocks.fetchTasksStatus).toHaveBeenCalledWith(["t1"]));

    // 请求在途时用户已点击重试：绑定进入新轮次（startedAt=2000）
    act(() => {
      useCanvasStore.getState().updateNodeData(
        "n1",
        { taskBinding: { taskId: "t1", status: "processing", startedAt: 2000 } },
        undefined,
        { history: { kind: "skip" } },
      );
    });

    // 旧对账响应带回旧轮次的可重试失败终态
    await act(async () => {
      resolveStatus([
        {
          taskId: "t1",
          status: "failed",
          error: "生成结果下载超时",
          errorCode: "generation.download_timeout",
          canRetryDownload: true,
        },
      ]);
    });

    const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
    expect(data.taskBinding).toMatchObject({ taskId: "t1", status: "processing", startedAt: 2000 });
    expect(notif.error).not.toHaveBeenCalled();
  });

  it("对账先送达可重试失败 → 立即断开挂起的旧 SSE，重试后重新建立订阅", async () => {
    addWatchedNode("n1", "t1");
    mocks.streamGenerationTask
      .mockResolvedValueOnce(stalledResponse())
      .mockResolvedValueOnce(
        sseResponse(terminalFrame({
          taskId: "t1",
          status: "completed",
          resultKeys: ["01900000-0000-7000-8000-000000000001/ff/reconnect.png"],
          resultSizes: [66],
        })),
      );
    mocks.fetchTasksStatus.mockResolvedValue([
      {
        taskId: "t1",
        status: "failed",
        error: "生成结果下载超时",
        errorCode: "generation.download_timeout",
        canRetryDownload: true,
      },
    ]);

    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(1));
    const firstSignal = mocks.streamGenerationTask.mock.calls[0][1] as AbortSignal;
    expect(firstSignal.aborted).toBe(false);

    // 对账送达终态：保留可重试失败绑定，同时立刻断开挂起的旧 SSE
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect((data.taskBinding as Record<string, unknown> | undefined)?.retryable).toBe(true);
    });
    expect(firstSignal.aborted).toBe(true);

    // 点击重试：新 SSE 立即建立（无需等旧流 30s 看门狗）
    act(() => {
      useCanvasStore.getState().updateNodeData(
        "n1",
        { taskBinding: { taskId: "t1", status: "processing", startedAt: Date.now() } },
        undefined,
        { history: { kind: "skip" } },
      );
    });
    await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(2), { timeout: 6000 });
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/ff/reconnect.png");
      expect(data.taskBinding).toBeUndefined();
    });
  }, 15_000);

  it("重试下载：binding 切回 processing 后重新订阅，成功回填并再次通知", async () => {
    addWatchedNode("n1", "t1");
    mocks.streamGenerationTask
      .mockResolvedValueOnce(
        sseResponse(terminalFrame({
          taskId: "t1",
          status: "failed",
          error: "生成结果下载失败",
          errorCode: "generation.download_failed",
          canRetryDownload: true,
        })),
      )
      .mockResolvedValueOnce(
        sseResponse(terminalFrame({
          taskId: "t1",
          status: "completed",
          resultKeys: ["01900000-0000-7000-8000-000000000001/dd/retry.png"],
          resultSizes: [77],
        })),
      );

    renderHook(() => useSseTaskMonitor(notif));
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect((data.taskBinding as Record<string, unknown> | undefined)?.status).toBe("failed");
    });
    expect(notif.error).toHaveBeenCalledTimes(1);

    // 模拟点击重试：taskBinding 切回 processing 并重置 startedAt（新轮次）
    act(() => {
      useCanvasStore.getState().updateNodeData(
        "n1",
        {
          taskBinding: {
            taskId: "t1",
            status: "processing",
            startedAt: Date.now(),
          },
        },
        undefined,
        { history: { kind: "skip" } },
      );
    });

    await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(2), { timeout: 6000 });
    await waitFor(() => {
      const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(data.src).toBe("01900000-0000-7000-8000-000000000001/dd/retry.png");
      expect(data.taskBinding).toBeUndefined();
    });
    await waitFor(() => expect(notices).toHaveLength(1));
    expect(notices[0]).toMatchObject({
      taskId: "t1",
      kind: "image",
      thumbnailKey: "01900000-0000-7000-8000-000000000001/dd/retry.png",
    });
    expect(notif.success).not.toHaveBeenCalled();
    expect(notif.error).toHaveBeenCalledTimes(1);
  }, 15_000);

  /**
   * GEN-02 生成任务生命周期语义锁定（2026-09 定案，语义说明见
   * use-sse-task-monitor scanAndConnect 处注释）：
   * 删除节点只断开本地 SSE 流，绝不取消任务；撤销复活后 monitor 重连续跑。
   * 此组测试防止未来按「删除即取消」的旧审计思路回归。
   */
  describe("GEN-02 语义锁定：删除节点不取消任务", () => {
    it("删除生成中节点：下一次扫描只断开本地流，绝不调用 cancelGenerationTask", async () => {
      addWatchedNode("n1", "t1");
      // 永不返回的流（连接挂起中），signal 是唯一可观测的断开信号
      mocks.streamGenerationTask.mockReturnValue(new Promise<Response>(() => {}));
      renderHook(() => useSseTaskMonitor(notif));
      await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(1));
      const firstSignal = mocks.streamGenerationTask.mock.calls[0][1] as AbortSignal;
      expect(firstSignal.aborted).toBe(false);

      // 模拟节点删除：键盘/Agent/组级联删除最终都表现为节点从 store 消失
      act(() => {
        useCanvasStore.setState({ nodes: [], edges: [] });
      });

      // 下一次扫描（3s 周期）应断开无消费者的本地流；任务本身不被取消
      await waitFor(() => expect(firstSignal.aborted).toBe(true), { timeout: 6000 });
      expect(mocks.cancelGenerationTask).not.toHaveBeenCalled();
    }, 15_000);

    it("删除后撤销复活：binding 随快照恢复，monitor 重连续跑，终态照常落地", async () => {
      addWatchedNode("n1", "t1");
      // 快照：撤销要恢复的节点（含 taskBinding）
      const revivedNode = { ...useCanvasStore.getState().nodes[0] };
      mocks.streamGenerationTask
        .mockResolvedValueOnce(stalledResponse())
        .mockResolvedValueOnce(
          sseResponse(terminalFrame({
            taskId: "t1", status: "completed",
            resultKeys: ["01900000-0000-7000-8000-000000000001/cc/z.png"], resultSizes: [9],
          })),
        );
      renderHook(() => useSseTaskMonitor(notif));
      await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(1));
      const firstSignal = mocks.streamGenerationTask.mock.calls[0][1] as AbortSignal;

      // 删除：只断流，不取消
      act(() => {
        useCanvasStore.setState({ nodes: [], edges: [] });
      });
      await waitFor(() => expect(firstSignal.aborted).toBe(true), { timeout: 6000 });
      expect(mocks.cancelGenerationTask).not.toHaveBeenCalled();

      // 撤销复活：节点与 binding 一起回来，monitor 按 taskId 重连并拿到终态
      act(() => {
        useCanvasStore.setState({ nodes: [revivedNode] });
      });
      await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(2), { timeout: 6000 });
      await waitFor(() => {
        const data = useCanvasStore.getState().nodes[0].data as Record<string, unknown>;
        expect(data.src).toBe("01900000-0000-7000-8000-000000000001/cc/z.png");
        expect(data.taskBinding).toBeUndefined();
      });
      expect(mocks.cancelGenerationTask).not.toHaveBeenCalled();
    }, 20_000);

    it("旧连接结束时不会摘掉同 taskId 的新连接", async () => {
      addWatchedNode("n1", "t1");
      const first = deferredResponse();
      const second = deferredResponse();
      mocks.streamGenerationTask
        .mockResolvedValueOnce(first.response)
        .mockResolvedValueOnce(second.response);

      renderHook(() => useSseTaskMonitor(notif));
      await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(1));
      const firstSignal = mocks.streamGenerationTask.mock.calls[0][1] as AbortSignal;

      act(() => {
        useCanvasStore.setState({ nodes: [] });
      });
      await waitFor(() => expect(firstSignal.aborted).toBe(true), { timeout: 6_000 });

      act(() => {
        addWatchedNode("n1", "t1");
      });
      await waitFor(() => expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(2), { timeout: 6_000 });

      first.close();
      await new Promise((resolve) => setTimeout(resolve, 3_200));
      expect(mocks.streamGenerationTask).toHaveBeenCalledTimes(2);
    }, 15_000);
  });
});
