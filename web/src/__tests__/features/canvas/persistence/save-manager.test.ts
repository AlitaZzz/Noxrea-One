// @vitest-environment jsdom
/**
 * SaveManager 核心保存管线（specs/canvas/canvas-save-operations-sync.md 规则 2–6、9）：
 * operations diff / 分批 / 写前落盘本地记录 / 幂等重试 / 错误分流 / 恢复提示 / 退避。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  saveProjectOperationsRaw: vi.fn(),
  revision: 7 as number | null,
  notificationError: vi.fn(),
}));

vi.mock("@/features/canvas/persistence/project-transport", () => ({
  saveProjectOperationsRaw: (...args: unknown[]) => mocks.saveProjectOperationsRaw(...args),
}));
vi.mock("@/features/canvas/persistence/save-journal", async () => await import("./journal-mock"));
vi.mock("@/entities/project", () => ({
  getProjectRevision: () => mocks.revision,
  updateProjectRevision: (_id: string, revision: number) => {
    mocks.revision = revision;
  },
  runProjectWrite: <T,>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/lib/global-notification", () => ({
  showGlobalNotification: () => ({
    error: mocks.notificationError,
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

import { clearCanvasLease, setCanvasLease } from "@/features/canvas/persistence/canvas-lease";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { useSaveRecoveryStore } from "@/features/canvas/session/save-recovery-store";
import { useSessionExpiredStore } from "@/features/canvas/session/session-expired-store";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { AnyEdge, AnyNode, CanvasData } from "@/features/canvas/types";
import { changeSession } from "@/lib/session-lifecycle";

import * as journal from "./journal-mock";

const EMPTY_DOC = {
  nodes: [] as AnyNode[],
  edges: [] as AnyEdge[],
  viewport: { x: 0, y: 0, zoom: 1 },
  minimapVisible: true,
  snapEnabled: false,
};

function okResponse(revision: number, mutationId: string): Response {
  return new Response(JSON.stringify({ code: 0, data: { revision, mutationId } }), { status: 200 });
}

function mutationIdOf(raw: unknown): string {
  return (JSON.parse(String(raw)) as { mutationId: string }).mutationId;
}

function errorResponse(
  status: number,
  error: string,
  ctx?: Record<string, unknown>,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify({ code: status, error, ...(ctx ? { ctx } : {}) }), { status, headers });
}

function textNode(id: string, label = id): AnyNode {
  return { id, type: "text-node", position: { x: 0, y: 0 }, data: { label } } as unknown as AnyNode;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

async function adopt(projectId = "p1", data: Partial<CanvasData> = {}): Promise<void> {
  useCanvasStore.getState().restoreFromProject(projectId, { ...EMPTY_DOC, ...data });
  setCanvasLease(projectId, 42);
  saveManager.setBaselineFromCurrent(projectId);
  await flush();
}

function lastBody(): Record<string, unknown> {
  const call = mocks.saveProjectOperationsRaw.mock.calls.at(-1)!;
  return JSON.parse(call[1] as string) as Record<string, unknown>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  journal.resetJournalMock();
  mocks.revision = 7;
  mocks.saveProjectOperationsRaw.mockImplementation(async (_id, raw) =>
    okResponse((mocks.revision ?? 1) + 1, mutationIdOf(raw)),
  );
  changeSession("user-1");
  useCanvasRuntimeStore.getState().resetRuntime();
  saveManager.resetForProjectSwitch();
});

afterEach(() => {
  saveManager.setUnloadPromptEligible(false);
  saveManager.resetForProjectSwitch();
  clearCanvasLease("p1");
  clearCanvasLease("p2");
  changeSession(null);
  vi.useRealTimers();
});

describe("operations 增量保存", () => {
  it("编辑后按 2s 防抖发送 operations 增量并推进基线与 revision", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    expect(saveManager.getSavePhase()).toBe("saved");

    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirty();
    expect(saveManager.getSavePhase()).toBe("unsaved");

    await vi.advanceTimersByTimeAsync(1999);
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await flush();

    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    const [projectId, raw] = mocks.saveProjectOperationsRaw.mock.calls[0]!;
    expect(projectId).toBe("p1");
    const body = JSON.parse(raw as string) as {
      mutationId: string;
      lease: number;
      operations: unknown[];
    };
    expect(body.lease).toBe(42);
    expect(body.mutationId.length).toBeGreaterThanOrEqual(8);
    expect(body.operations).toEqual([
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "n1", value: "changed" }] },
    ]);
    expect(mocks.revision).toBe(8);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.size).toBe(0);
  });

  it("离散操作 100ms、撤销/重做 500ms；持续编辑由 MAX_SAVE_WAIT=10s 强制保存", async () => {
    await adopt("p1");

    useCanvasStore.setState({ nodes: [textNode("a")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    useCanvasStore.setState({ nodes: [textNode("b")] });
    saveManager.markDirtyUndo();
    await vi.advanceTimersByTimeAsync(499);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);

    // 持续编辑：每 1.5s 编辑一次，防抖不断重置；距首次改脏 10s 必须强制保存
    let time = 0;
    for (; time < 9000; time += 1500) {
      useCanvasStore.setState({ nodes: [textNode(`c${time}`)] });
      saveManager.markDirty();
      await vi.advanceTimersByTimeAsync(1500);
    }
    // 9000 时再编辑一次 → MAX_SAVE_WAIT 剩余 1000ms
    useCanvasStore.setState({ nodes: [textNode("c-final")] });
    saveManager.markDirty();
    await vi.advanceTimersByTimeAsync(999);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(3);
  });

  it("规范快照：运行态变化为空 diff；未解决上传占位不进入 operations", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });

    // 仅运行态选区变化（不进入文档快照）→ 空 diff
    useCanvasRuntimeStore.getState().setSelectedNodeIds(["n1"]);
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(saveManager.getSavePhase()).toBe("saved");

    const failed = {
      id: "failed",
      type: "image-node",
      position: { x: 0, y: 0 },
      data: { label: "failed", src: "" },
    } as unknown as AnyNode;
    const uploading = {
      id: "uploading",
      type: "video-node",
      position: { x: 0, y: 0 },
      data: { label: "uploading", src: "" },
    } as unknown as AnyNode;
    const replacing = {
      id: "replacing",
      type: "image-node",
      position: { x: 0, y: 0 },
      data: { label: "replacing", src: "u/hash/existing.png" },
    } as unknown as AnyNode;
    useCanvasStore.setState({
      nodes: [textNode("n1"), failed, uploading, replacing, textNode("n2")],
      edges: [
        { id: "e-in", source: "n1", target: "failed" },
        { id: "e-uploading", source: "n1", target: "uploading" },
        { id: "e-replacing", source: "n1", target: "replacing" },
        { id: "e-kept", source: "n1", target: "n2" },
      ],
    });
    const runtime = useCanvasRuntimeStore.getState();
    runtime.setSelectedNodeIds(["n1"]);
    runtime.setMeasured("n1", { width: 1, height: 1 });
    runtime.setUpload("failed", { uploading: false, version: 1, error: { category: "unknown", message: "x", retryable: true } });
    runtime.setUpload("uploading", { uploading: true, version: 2, previewUrl: "blob:http://localhost/preview" });
    runtime.setUpload("replacing", { uploading: true, version: 3, previewUrl: "blob:http://localhost/replace" });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    const body = lastBody() as { operations: Array<Record<string, unknown>> };
    expect(body.operations).toEqual([
      {
        type: "create_node",
        node: {
          id: "replacing",
          type: "image-node",
          position: { x: 0, y: 0 },
          data: { label: "replacing", src: "u/hash/existing.png" },
        },
      },
      { type: "create_node", node: { id: "n2", type: "text-node", position: { x: 0, y: 0 }, data: { label: "n2" } } },
      { type: "create_edge", edge: { id: "e-replacing", source: "n1", target: "replacing" } },
      { type: "create_edge", edge: { id: "e-kept", source: "n1", target: "n2" } },
    ]);
  });

  it("本地文档节流写入（≤500ms）；写入失败不阻断在线保存", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    useCanvasStore.setState({ nodes: [textNode("n1", "edited")] });
    saveManager.markDirty();
    await vi.advanceTimersByTimeAsync(399);
    expect(journal.writeCanvasSaveRecord).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(journal.writeCanvasSaveRecord).toHaveBeenCalledTimes(1);
    expect(journal.journalRecords.get("user-1:p1")?.document.nodes[0]).toMatchObject({
      data: { label: "edited" },
    });

    // 下一次本地记录写入失败（IndexedDB 不可用 / 配额不足）：不阻断在线保存
    journal.writeCanvasSaveRecord.mockResolvedValueOnce(false);
    useCanvasStore.setState({ nodes: [textNode("n1", "second")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("写前落盘（write-ahead）：请求发出时本地记录已含 pending；确认后删除记录", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    let during: Array<{ pending: { mutationId: string; operations: unknown[] } | null }> = [];
    mocks.saveProjectOperationsRaw.mockImplementation(async (_id, raw) => {
      during = [...journal.journalRecords.values()].map((record) => ({
        pending: record.pending ? { mutationId: record.pending.mutationId, operations: record.pending.operations } : null,
      }));
      return okResponse(8, mutationIdOf(raw));
    });

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    const body = lastBody() as { mutationId: string; operations: unknown[] };
    expect(during).toHaveLength(1);
    expect(during[0]!.pending).toMatchObject({ mutationId: body.mutationId, operations: body.operations });
    expect(journal.journalRecords.size).toBe(0);
  });

  it("超过 500 条 operations 拆批串行：前一批确认后才发下一批", async () => {
    await adopt("p1");
    const nodes = Array.from({ length: 501 }, (_, index) => textNode(`n${index}`));
    useCanvasStore.setState({ nodes });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    const first = lastBody() as { mutationId: string; operations: Array<{ type: string }> };
    expect(first.operations).toHaveLength(500);

    // 第一批确认后进入下一批（100ms 后）
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    const second = lastBody() as { mutationId: string; operations: Array<{ type: string }> };
    expect(second.operations).toHaveLength(1);
    expect(second.mutationId).not.toBe(first.mutationId);
    expect(saveManager.getSavePhase()).toBe("saved");
  });
});

describe("失败重试与错误分流", () => {
  it("网络失败保留同一批次（同 mutationId / 同请求体）并按退避重试", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockRejectedValueOnce(new TypeError("network"));
    const bodies: string[] = [];
    mocks.saveProjectOperationsRaw.mockImplementation(async (_id: unknown, raw: unknown) => {
      bodies.push(raw as string);
      return okResponse(8, mutationIdOf(raw));
    });

    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("unsaved");
    expect(journal.journalRecords.get("user-1:p1")?.pending).not.toBeNull();

    // 第一次退避：2s × [0.8, 1.2] → 1.6s~2.4s
    await vi.advanceTimersByTimeAsync(1500);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(bodies[0]!) as Record<string, unknown>;
    const retryCall = mocks.saveProjectOperationsRaw.mock.calls[1]!;
    const retryBody = JSON.parse(retryCall[1] as string) as Record<string, unknown>;
    expect(retryBody).toEqual(firstBody);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("5xx 同样重试；online 事件重置退避并立即重试", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(errorResponse(500, "common.internal_error"));

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("unsaved");

    window.dispatchEvent(new Event("online"));
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("401 → blocked：保留本地记录，停止自动重试；新编辑清除阻塞并重试同一批次", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(errorResponse(401, "common.unauthorized"));

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(saveManager.getSavePhase()).toBe("blocked");
    const firstBody = JSON.stringify(lastBody());
    expect(journal.journalRecords.get("user-1:p1")?.pending).not.toBeNull();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    useCanvasStore.setState({ nodes: [textNode("n1", "y")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    // 待重放批次保持原内容（不因新编辑改写已入 pending 的批次）
    expect(JSON.stringify(lastBody())).toBe(firstBody);
    // 该批确认后，阻塞期间的新编辑（y）与基线（x）的差异进入下一轮 diff
    expect(saveManager.getSavePhase()).toBe("unsaved");

    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(3);
    const followUp = lastBody() as { operations: unknown[] };
    expect(followUp.operations).toEqual([
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "x", value: "y" }] },
    ]);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("401 后同租约握手解除暂停：下一次编辑按防抖重试同一待同步批次（不自动保存）", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(errorResponse(401, "common.unauthorized"));

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(saveManager.getSavePhase()).toBe("blocked");
    const firstBody = JSON.stringify(lastBody());

    saveManager.notifySessionValid("p1");
    expect(saveManager.getSavePhase()).toBe("unsaved");
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    useCanvasStore.setState({ nodes: [textNode("n1", "y")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(lastBody())).toBe(firstBody);
  });

  it("账号退出 / 切换：先按旧账号落盘当前文档并结束旧会话，新账号不写入旧项目记录", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    useCanvasStore.setState({ nodes: [textNode("n1", "latest")] });
    saveManager.markDirty();

    // 模拟 401 全局登出 / 切换账号触发的会话变更
    changeSession(null);
    await flush();
    const oldRecord = journal.journalRecords.get("user-1:p1");
    expect(oldRecord?.document.nodes[0]?.data.label).toBe("latest");
    expect(oldRecord?.pending).toBeNull();
    expect(saveManager.getSavePhase()).toBe("unknown");

    changeSession("user-2");
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(Array.from(journal.journalRecords.keys())).toEqual(["user-1:p1"]);
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
  });

  it("在途保存遇到 401 全局登出：旧账号记录保留最新文档与 pending，迟到响应不污染新账号", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    let resolveResponse!: (response: Response) => void;
    mocks.saveProjectOperationsRaw.mockImplementationOnce(
      () => new Promise<Response>((resolve) => { resolveResponse = resolve; }),
    );
    useCanvasStore.setState({ nodes: [textNode("n1", "sent")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    // 请求在途期间又有编辑：尚未进入 pending 批次，只能靠本地记录 document 兜底
    useCanvasStore.setState({ nodes: [textNode("n1", "after")] });
    saveManager.markDirtyImmediate();
    changeSession(null);
    await flush();
    const record = journal.journalRecords.get("user-1:p1");
    expect(record?.document.nodes[0]?.data.label).toBe("after");
    expect(record?.pending).not.toBeNull();

    changeSession("user-2");
    resolveResponse(errorResponse(401, "common.unauthorized"));
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(saveManager.getSavePhase()).toBe("unknown");
    expect(Array.from(journal.journalRecords.keys())).toEqual(["user-1:p1"]);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("未列出的 4xx 明确拒绝不自动重试，进入刷新提示", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(404, "canvas.project_not_found"),
    );

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "refresh" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("恢复提示关闭后可重新打开，且保持冻结不自动提交", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(409, "canvas.object_missing"),
    );
    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "refresh" });

    saveManager.dismissSaveRecovery();
    expect(useSaveRecoveryStore.getState().open).toBe(false);
    saveManager.reopenSaveRecovery();
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "refresh" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("408 / 429 按可重试失败退避重试，429 遵守 Retry-After", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(408, "common.request_timeout"),
    );
    useCanvasStore.setState({ nodes: [textNode("n1", "timeout")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(useSaveRecoveryStore.getState().open).toBe(false);
    expect(saveManager.getSavePhase()).toBe("unsaved");
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(429, "common.rate_limited", undefined, { "Retry-After": "5" }),
    );
    await vi.advanceTimersByTimeAsync(2500);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    expect(useSaveRecoveryStore.getState().open).toBe(false);

    // Retry-After: 5s 大于普通退避（≤2.4s），4s 内不得重试，约 5s 后才重试
    await vi.advanceTimersByTimeAsync(4000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(3);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("409 editor_lease_lost → expired 过期态，停用后续保存", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(409, "canvas.editor_lease_lost", { revision: 9 }),
    );

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(saveManager.getSavePhase()).toBe("expired");
    expect(useSessionExpiredStore.getState().expired).toBe(true);
    expect(mocks.revision).toBe(9);

    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("非租约类拒绝（会话内）：不进入 expired、保留记录、停止自动提交并打开刷新提示", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(409, "canvas.field_conflict", { revision: 9 }),
    );

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(saveManager.getSavePhase()).toBe("unsaved");
    expect(useSessionExpiredStore.getState().expired).toBe(false);
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "refresh" });
    expect(journal.journalRecords.get("user-1:p1")?.pending).not.toBeNull();

    // 自动提交停止：新编辑与时间流逝都不会再发请求
    useCanvasStore.setState({ nodes: [textNode("n1", "y")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    // 关闭提示不算选择：记录保留、仍不自动提交，下次进入再提示
    saveManager.dismissSaveRecovery();
    expect(useSaveRecoveryStore.getState().open).toBe(false);
    expect(journal.journalRecords.size).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("请求体超限（413）：告知用户、停止自动提交、清 pending 并保留本地文档；新编辑按当前文档重新 diff", async () => {
    await adopt("p1");
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(413, "common.body_too_large"),
    );
    useCanvasStore.setState({ nodes: [textNode("big")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(mocks.notificationError).toHaveBeenCalledTimes(1);
    expect(useSaveRecoveryStore.getState().open).toBe(false);
    expect(journal.journalRecords.get("user-1:p1")?.pending).toBeNull();
    expect(saveManager.getSavePhase()).toBe("unsaved");

    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    // 新编辑解除暂停并重新计算 diff
    useCanvasStore.setState({ nodes: [textNode("small")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    expect(saveManager.getSavePhase()).toBe("saved");
  });
});

describe("补充回归", () => {
  it("清除 agentModel（set_field null）后可正常收敛为 saved，不产生假差异或重试", async () => {
    await adopt("p1", { nodes: [textNode("n1")], agentModel: "model-a" });

    useCanvasStore.setState({ agentModel: null });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    const body = lastBody() as { operations: unknown[] };
    expect(body.operations).toEqual([{ type: "set_field", field: "agentModel", before: "model-a", value: null }]);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.size).toBe(0);

    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("可重试失败退避序列 2/4/8/16/30/30s（±20% 抖动），online 立即重试并重置退避", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockRejectedValue(new TypeError("network"));
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      useCanvasStore.setState({ nodes: [textNode("n1", "retry")] });
      saveManager.markDirtyImmediate();
      await vi.advanceTimersByTimeAsync(100);
      await flush();
      expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

      const delays = [2000, 4000, 8000, 16000, 30000, 30000];
      for (let i = 0; i < delays.length; i += 1) {
        const delay = delays[i]!;
        await vi.advanceTimersByTimeAsync(delay - 1);
        await flush();
        expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(i + 1);
        await vi.advanceTimersByTimeAsync(1);
        await flush();
        expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(i + 2);
      }

      // online 事件重置退避并立即重试
      mocks.saveProjectOperationsRaw.mockImplementationOnce(async (_id, raw) =>
        okResponse(8, mutationIdOf(raw)),
      );
      window.dispatchEvent(new Event("online"));
      await flush();
      expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(8);
      expect(saveManager.getSavePhase()).toBe("saved");
      expect(journal.journalRecords.size).toBe(0);
    } finally {
      randomSpy.mockRestore();
    }
  });
});


describe("响应协议校验（mutationId 回显）", () => {
  it("响应 mutationId 与请求不一致：按协议异常重试，不推进基线也不清除 pending", async () => {
    await adopt("p1", { nodes: [textNode("n1")] });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(okResponse(8, "m-wrong-0000"));

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("unsaved");
    expect(mocks.revision).toBe(7);
    expect(journal.journalRecords.get("user-1:p1")?.pending).not.toBeNull();

    await vi.advanceTimersByTimeAsync(3000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(mocks.revision).toBe(8);
  });
});
