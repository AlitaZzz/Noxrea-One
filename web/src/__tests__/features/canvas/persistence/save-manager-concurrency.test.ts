// @vitest-environment jsdom
/**
 * 并发与归属（specs/canvas/canvas-save-operations-sync.md 规则 1、3、7）：
 * 写通道单飞、项目切换 / 同项目重进的代际归属过滤、排队请求的发送前代际校验。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  saveProjectOperationsRaw: vi.fn(),
  revision: 7 as number | null,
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

import { clearCanvasLease, setCanvasLease } from "@/features/canvas/persistence/canvas-lease";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { useSessionExpiredStore } from "@/features/canvas/session/session-expired-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { AnyEdge, AnyNode } from "@/features/canvas/types";
import { changeSession } from "@/lib/session-lifecycle";

import * as journal from "./journal-mock";

function okResponse(revision: number, mutationId: string): Response {
  return new Response(JSON.stringify({ code: 0, data: { revision, mutationId } }), { status: 200 });
}

function mutationIdOf(raw: unknown): string {
  return (JSON.parse(String(raw)) as { mutationId: string }).mutationId;
}

function errorResponse(status: number, error: string, ctx?: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ code: status, error, ...(ctx ? { ctx } : {}) }), { status });
}

function textNode(id: string, label = id): AnyNode {
  return { id, type: "text-node", position: { x: 0, y: 0 }, data: { label } } as unknown as AnyNode;
}

const EMPTY_DOC = {
  nodes: [] as AnyNode[],
  edges: [] as AnyEdge[],
  viewport: { x: 0, y: 0, zoom: 1 },
  minimapVisible: true,
  snapEnabled: false,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
}

async function adopt(projectId = "p1", lease = 42, nodes: AnyNode[] = []): Promise<void> {
  useCanvasStore.getState().restoreFromProject(projectId, { ...EMPTY_DOC, nodes });
  setCanvasLease(projectId, lease);
  saveManager.setBaselineFromCurrent(projectId);
  await flush();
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
  saveManager.resetForProjectSwitch();
});

afterEach(() => {
  saveManager.resetForProjectSwitch();
  clearCanvasLease("p1");
  clearCanvasLease("p2");
  changeSession(null);
  vi.useRealTimers();
});

describe("写通道单飞", () => {
  it("在途期间不并发第二个请求；完成后对新编辑补存（基于新基线）", async () => {
    await adopt("p1", 42, [textNode("n1")]);
    const pending = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pending.promise);

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("saving");

    // 在途期间的新编辑：不发第二个请求
    useCanvasStore.setState({ nodes: [textNode("n1", "y")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(500);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    pending.resolve(okResponse(8, mutationIdOf(mocks.saveProjectOperationsRaw.mock.calls.at(-1)![1])));
    await flush();
    expect(saveManager.getSavePhase()).toBe("unsaved");

    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    const second = JSON.parse(mocks.saveProjectOperationsRaw.mock.calls[1]![1] as string) as {
      operations: unknown[];
    };
    expect(second.operations).toEqual([
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "x", value: "y" }] },
    ]);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("flushAndWait 等待在途请求并收敛到 saved", async () => {
    await adopt("p1", 42, [textNode("n1")]);
    const pending = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pending.promise);

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    const flushing = saveManager.flushAndWait();
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    pending.resolve(okResponse(8, mutationIdOf(mocks.saveProjectOperationsRaw.mock.calls.at(-1)![1])));
    await flushing;
    await flush();
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("保存请求超时中止并按退避重试，重试沿用同一 mutationId", async () => {
    await adopt("p1", 42, [textNode("n1")]);
    mocks.saveProjectOperationsRaw.mockImplementationOnce(
      (_id: unknown, _body: unknown, signal?: AbortSignal) =>
        new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("saving");

    // 30s 超时中止请求 → 可重试失败，保留待同步批次并进入退避
    await vi.advanceTimersByTimeAsync(30_000);
    await flush();
    expect(saveManager.getSavePhase()).toBe("unsaved");

    // 退避到期后以同一 mutationId 重放，成功推进基线
    await vi.advanceTimersByTimeAsync(3_000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    const first = JSON.parse(mocks.saveProjectOperationsRaw.mock.calls[0]![1] as string) as { mutationId: string };
    const second = JSON.parse(mocks.saveProjectOperationsRaw.mock.calls[1]![1] as string) as { mutationId: string };
    expect(second.mutationId).toBe(first.mutationId);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("切换项目时中止旧项目在途请求，新项目保存不被旧请求阻塞", async () => {
    await adopt("p1", 42, [textNode("a")]);
    let aborted = false;
    mocks.saveProjectOperationsRaw.mockImplementationOnce(
      (_id: unknown, _body: unknown, signal?: AbortSignal) =>
        new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        }),
    );

    useCanvasStore.setState({ nodes: [textNode("a", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    mocks.revision = 20;
    await adopt("p2", 43, [textNode("b")]);
    await flush();
    expect(aborted).toBe(true);

    useCanvasStore.setState({ nodes: [textNode("b", "y")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    expect(saveManager.getSavePhase()).toBe("saved");
  });
});

describe("项目切换的代际归属", () => {
  it("A 的迟到成功响应不改变 B 的相位与 revision", async () => {
    await adopt("p1", 42, [textNode("a")]);
    const pendingA = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pendingA.promise);

    useCanvasStore.setState({ nodes: [textNode("a", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    mocks.revision = 20;
    await adopt("p2", 43, [textNode("b")]);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(mocks.revision).toBe(20);

    pendingA.resolve(okResponse(500, mutationIdOf(mocks.saveProjectOperationsRaw.mock.calls[0]![1])));
    await flush();
    expect(mocks.revision).toBe(20);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("A 的迟到 409 editor_lease_lost 不把 B 置为过期", async () => {
    await adopt("p1", 42, [textNode("a")]);
    const pendingA = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pendingA.promise);

    useCanvasStore.setState({ nodes: [textNode("a", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);

    mocks.revision = 20;
    await adopt("p2", 43, [textNode("b")]);

    pendingA.resolve(errorResponse(409, "canvas.editor_lease_lost", { revision: 500 }));
    await flush();
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(useSessionExpiredStore.getState().expired).toBe(false);
  });

  it("A 的迟到 401 不阻塞 B", async () => {
    await adopt("p1", 42, [textNode("a")]);
    const pendingA = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pendingA.promise);

    useCanvasStore.setState({ nodes: [textNode("a", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);

    mocks.revision = 20;
    await adopt("p2", 43, [textNode("b")]);

    pendingA.resolve(errorResponse(401, "common.unauthorized"));
    await flush();
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("同项目重进（A→B→A）：上一会话迟到的成功与冲突不污染新会话", async () => {
    await adopt("p1", 42, [textNode("a")]);
    const pendingA = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pendingA.promise);

    useCanvasStore.setState({ nodes: [textNode("a", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);

    await adopt("p2", 43, []);
    mocks.revision = 30;
    await adopt("p1", 44, [textNode("a", "server")]);
    // 本地记录待重放：旧会话在途请求单飞占用期间，新会话重放等待其收尾
    expect(saveManager.getSavePhase()).toBe("unsaved");

    pendingA.resolve(errorResponse(409, "canvas.editor_lease_lost", { revision: 999 }));
    await flush();
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    // 旧会话迟到的租约失效不得把新会话置为过期；重放以当前会话租约完成（revision 推进到 31）
    expect(useSessionExpiredStore.getState().expired).toBe(false);
    expect(mocks.revision).toBe(31);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("发送前等待本地记录落盘期间切换项目：旧快照不得带新会话租约发出", async () => {
    await adopt("p1", 42, [textNode("a")]);
    const journalGate = deferred<boolean>();
    journal.writeCanvasSaveRecord.mockImplementationOnce(() => journalGate.promise);

    useCanvasStore.setState({ nodes: [textNode("a", "x")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();

    mocks.revision = 20;
    await adopt("p2", 43, [textNode("b")]);

    journalGate.resolve(true);
    await flush();
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(saveManager.getSavePhase()).toBe("saved");
  });
});
