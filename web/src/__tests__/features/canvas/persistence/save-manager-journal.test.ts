// @vitest-environment jsdom
/**
 * 会话开始时的本地记录重放与恢复流程（specs/canvas/canvas-save-operations-sync.md 规则 7）。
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
import type { CanvasSaveRecord } from "@/features/canvas/persistence/save-journal";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { useSaveRecoveryStore } from "@/features/canvas/session/save-recovery-store";
import { useSessionExpiredStore } from "@/features/canvas/session/session-expired-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { AnyEdge, AnyNode, CanvasData } from "@/features/canvas/types";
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

function doc(nodes: AnyNode[]): CanvasData {
  return {
    nodes,
    edges: [] as AnyEdge[],
    viewport: { x: 0, y: 0, zoom: 1 },
    minimapVisible: true,
    snapEnabled: false,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
}

async function adoptWithServerDoc(serverNodes: AnyNode[]): Promise<void> {
  useCanvasStore.getState().restoreFromProject("p1", doc(serverNodes));
  setCanvasLease("p1", 42);
  saveManager.setBaselineFromCurrent("p1");
  await flush();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function seedRecord(record: CanvasSaveRecord): void {
  journal.journalRecords.set(`${record.userId}:${record.projectId}`, structuredClone(record));
}

function localDocWithLabel(label: string): CanvasData {
  return doc([textNode("n1", label)]);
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
  saveManager.resetForProjectSwitch();
});

afterEach(() => {
  saveManager.resetForProjectSwitch();
  clearCanvasLease("p1");
  changeSession(null);
  vi.useRealTimers();
});

describe("本地记录维护", () => {
  it("握手 404 终态：清除该项目的本地记录（不依赖所有者）", async () => {
    journal.journalRecords.set("user-1:p1", {
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("local"),
      pending: null,
      updatedAt: Date.now(),
    });
    saveManager.clearJournalForMissingProject("p1");
    await flush();
    expect(journal.journalRecords.size).toBe(0);
  });
});

describe("会话开始重放", () => {
  it("无本地记录：以握手快照为基线进入 saved，不发请求", async () => {
    await adoptWithServerDoc([textNode("n1")]);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
  });

  it("无 pending 但本地文档与握手基线不同：恢复本地文档并按握手基线提交 diff", async () => {
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("local"),
      pending: null,
      updatedAt: Date.now(),
    });

    await adoptWithServerDoc([textNode("n1", "server")]);

    expect(saveManager.getSavePhase()).toBe("unsaved");
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "local" } });
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(100);
    await flush();

    const body = lastBody() as {
      mutationId: string;
      baseRevision: number;
      snapshotHash: string;
      operations: unknown[];
    };
    expect(body.mutationId.length).toBeGreaterThanOrEqual(8);
    expect(body.baseRevision).toBe(7);
    expect(body.snapshotHash).toMatch(/^[0-9a-f]{8}$/);
    expect(body.operations).toEqual([
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "local" }] },
    ]);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.size).toBe(0);
  });

  it("存在有效 pending：以原 mutationId / operations 重放，成功后推进基线", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });

    useCanvasStore.getState().restoreFromProject("p1", doc([textNode("n1", "server")]));
    setCanvasLease("p1", 42);
    saveManager.setBaselineFromCurrent("p1");
    await flush();

    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    const body = lastBody() as { mutationId: string; baseRevision: number; snapshotHash: string; operations: unknown[] };
    expect(body.mutationId).toBe("m-12345678");
    expect(body.baseRevision).toBe(1);
    expect(body.snapshotHash).toBe("pending-snapshot-hash");
    expect(body.operations).toEqual([
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] },
    ]);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(mocks.revision).toBe(8);
    expect(journal.journalRecords.size).toBe(0);
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "pending" } });
  });

  it("缺少 version 的旧 pending 视为无效：不重放旧批次，按本地文档重新 diff", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        // 旧协议待同步批次（缺 version）
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      } as never,
      updatedAt: Date.now(),
    });

    await adoptWithServerDoc([textNode("n1", "server")]);

    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    const body = lastBody() as { mutationId: string; operations: unknown[] };
    expect(body.mutationId).not.toBe("m-12345678");
    expect(body.operations).toEqual([
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] },
    ]);
  });

  it("重放确认后本地文档仍有更新：以新批次继续提交剩余差异", async () => {
    const snapshot = localDocWithLabel("pending");
    const ahead = doc([textNode("n1", "pending"), textNode("n2")]);
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: ahead,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });

    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("unsaved");

    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    const body = lastBody() as { mutationId: string; operations: unknown[] };
    expect(body.mutationId).not.toBe("m-12345678");
    expect(body.operations).toEqual([
      { type: "create_node", node: { id: "n2", type: "text-node", position: { x: 0, y: 0 }, data: { label: "n2" } } },
    ]);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("记录超过 7 天（即使没有 pending）：不自动恢复，进入恢复提示并保留本地文档与记录", async () => {
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("local"),
      pending: null,
      updatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
    });

    await adoptWithServerDoc([textNode("n1", "server")]);

    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "restore" });
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "local" } });
    expect(journal.journalRecords.size).toBe(1);
  });

  it("记录超过 7 天但无 pending 且本地文档与基线一致：直接清理记录并保持 saved", async () => {
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("server"),
      pending: null,
      updatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
    });

    await adoptWithServerDoc([textNode("n1", "server")]);

    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(useSaveRecoveryStore.getState().open).toBe(false);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.size).toBe(0);
  });

  it("waitForHydration 只在本地记录检查完成后 resolve，不等待重放网络请求", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    const pendingResponse = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pendingResponse.promise);

    useCanvasStore.getState().restoreFromProject("p1", doc([textNode("n1", "server")]));
    setCanvasLease("p1", 42);
    saveManager.setBaselineFromCurrent("p1");
    await saveManager.waitForHydration("p1");

    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "pending" } });
    expect(saveManager.getSavePhase()).not.toBe("saved");

    pendingResponse.resolve(okResponse(8, "m-12345678"));
    await flush();
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("恢复本地修改再次被拒：重新显示 restore 提示且不自动循环", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-old-0001",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(409, "canvas.field_conflict", { revision: 9 }),
    );
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(409, "canvas.field_conflict", { revision: 9 }),
    );

    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "restore" });

    await saveManager.resolveSaveRecovery("restore");
    await flush();
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "restore" });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
  });

  it("重放被明确拒绝：保留本地文档与记录，打开恢复提示（restore）；恢复本地修改用新 mutationId 与握手基线重新提交", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-old-0001",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(409, "canvas.field_conflict", { revision: 9 }),
    );

    await adoptWithServerDoc([textNode("n1", "server")]);

    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "restore" });
    expect(saveManager.getSavePhase()).toBe("unsaved");
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "pending" } });
    expect(journal.journalRecords.get("user-1:p1")?.pending?.mutationId).toBe("m-old-0001");

    // 自动循环不发生
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    await saveManager.resolveSaveRecovery("restore");
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    const body = lastBody() as { mutationId: string; operations: unknown[] };
    expect(body.mutationId).not.toBe("m-old-0001");
    expect(body.operations).toEqual([
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] },
    ]);
    expect(useSaveRecoveryStore.getState().open).toBe(false);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.size).toBe(0);
  });

  it("放弃本地修改：删除记录并用服务端握手快照替换当前画布文档", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-old-0001",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(409, "canvas.object_missing"),
    );

    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(useSaveRecoveryStore.getState().open).toBe(true);

    await saveManager.resolveSaveRecovery("discard");
    await flush();

    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "server" } });
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.size).toBe(0);
    expect(useSaveRecoveryStore.getState().open).toBe(false);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("pending 超过 7 天：不自动重放，进入恢复提示", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-old-0001",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
      },
      updatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
    });

    await adoptWithServerDoc([textNode("n1", "server")]);

    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "restore" });
    expect(journal.journalRecords.size).toBe(1);
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "pending" } });
  });

  it("重放遇网络失败：保留记录并按退避重试同一请求（同 mutationId）", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.saveProjectOperationsRaw.mockRejectedValueOnce(new TypeError("network"));

    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("unsaved");
    expect(journal.journalRecords.get("user-1:p1")?.pending?.mutationId).toBe("m-12345678");

    await vi.advanceTimersByTimeAsync(2500);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    expect((lastBody() as { mutationId: string }).mutationId).toBe("m-12345678");
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.size).toBe(0);
  });

  it("重放遇租约失效：进入 expired", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(
      errorResponse(409, "canvas.editor_lease_lost", { revision: 9 }),
    );

    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(saveManager.getSavePhase()).toBe("expired");
    expect(useSessionExpiredStore.getState().expired).toBe(true);
  });

  it("损坏的本地记录（文档归一化失败）：删除记录、保留服务端快照并进入 saved", async () => {
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      // 节点 id 重复：normalizeDocumentPayload 的 assertUniqueNodeIds 抛错
      document: doc([textNode("dup"), textNode("dup")]),
      pending: null,
      updatedAt: Date.now(),
    });

    await adoptWithServerDoc([textNode("n1", "server")]);
    await flush();

    expect(saveManager.getSavePhase()).toBe("saved");
    expect(useCanvasStore.getState().nodes.map((node) => node.id)).toEqual(["n1"]);
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(journal.journalRecords.size).toBe(0);
  });
});

describe("本地记录边界与降级", () => {
  it("本地记录读取失败：停用本页本地记录读写（不覆盖已有记录），在线保存照常；新会话重置", async () => {
    journal.readCanvasSaveRecord.mockRejectedValueOnce(new Error("idb blocked"));

    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(useSaveRecoveryStore.getState().open).toBe(false);

    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.writeCanvasSaveRecord).not.toHaveBeenCalled();
    expect(journal.deleteCanvasSaveRecord).not.toHaveBeenCalled();

    // 卸载 flush 同样不得写入（本页已停用记录读写）
    saveManager.flushOnUnload();
    await flush();
    expect(journal.writeCanvasSaveRecord).not.toHaveBeenCalled();

    // 下一次会话重新检查成功：恢复正常记录写入
    useCanvasStore.getState().restoreFromProject("p1", doc([textNode("n1", "server")]));
    setCanvasLease("p1", 42);
    saveManager.setBaselineFromCurrent("p1");
    await flush();
    useCanvasStore.setState({ nodes: [textNode("n1", "again")] });
    saveManager.markDirty();
    saveManager.flushOnUnload();
    await flush();
    expect(journal.writeCanvasSaveRecord).toHaveBeenCalledTimes(1);
  });

  it("pending 形状非法（mutationId / operations / snapshot）：按无 pending 处理，保留本地文档并重 diff 保存", async () => {
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("local"),
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "short",
        operations: [],
        snapshot: doc([textNode("dup"), textNode("dup")]),
        createdAt: Date.now(),
      } as unknown as CanvasSaveRecord["pending"],
      updatedAt: Date.now(),
    });

    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "local" } });
    expect(saveManager.getSavePhase()).toBe("unsaved");

    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    const body = lastBody() as { mutationId: string; operations: unknown[] };
    expect(body.mutationId).not.toBe("short");
    expect(body.mutationId.length).toBeGreaterThanOrEqual(8);
    expect(body.operations).toEqual([
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "local" }] },
    ]);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.size).toBe(0);
  });

  it("恢复提示待决策 / 关闭后：冻结本地记录（卸载 / flush / 新编辑不覆盖），下次进入仍提示", async () => {
    const staleUpdatedAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("local"),
      pending: null,
      updatedAt: staleUpdatedAt,
    });

    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "restore" });

    saveManager.dismissSaveRecovery();
    useCanvasStore.setState({ nodes: [textNode("n1", "edited")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(30_000);
    saveManager.flushOnUnload();
    await saveManager.flushAndWait();
    await flush();

    expect(journal.writeCanvasSaveRecord).not.toHaveBeenCalled();
    expect(journal.deleteCanvasSaveRecord).not.toHaveBeenCalled();
    const kept = journal.journalRecords.get("user-1:p1");
    expect(kept?.updatedAt).toBe(staleUpdatedAt);
    expect(kept?.document.nodes[0]).toMatchObject({ data: { label: "local" } });

    // 下次进入：仍按原记录再次进入恢复提示并恢复原本地文档
    await adoptWithServerDoc([textNode("n1", "server")]);
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "restore" });
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "local" } });
    expect(journal.journalRecords.size).toBe(1);
  });

  it("握手 404 清除记录并终止本页保存会话：已排的节流 / 卸载写入不会在删除后复活记录", async () => {
    await adoptWithServerDoc([textNode("n1", "server")]);
    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirty(); // 排入 400ms 本地写入与 2s 保存定时

    saveManager.clearJournalForMissingProject("p1");
    await flush();
    expect(journal.journalRecords.size).toBe(0);

    saveManager.markDirtyImmediate();
    saveManager.flushOnUnload();
    await vi.advanceTimersByTimeAsync(5000);
    await flush();

    expect(journal.journalRecords.size).toBe(0);
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(journal.journalRecords.has("user-1:p1")).toBe(false);
  });

  it("回执 revision 低于当前握手 revision：本地无额外修改时采纳服务端基线，不覆盖更新内容", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: snapshot,
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.revision = 10;
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(okResponse(8, "m-12345678"));

    await adoptWithServerDoc([textNode("n1", "server")]);

    // 旧批次命中较早回执（rev 8）：基线保持握手 rev 10，本地快照已被服务端历史包含，不得回写覆盖
    expect(mocks.revision).toBe(10);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "server" } });
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.has("user-1:p1")).toBe(false);

    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("回执 revision 低于当前握手 revision 且本地文档已与基线一致：不提示恢复，清除 pending 与记录", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("server"),
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.revision = 10;
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(okResponse(8, "m-12345678"));

    await adoptWithServerDoc([textNode("n1", "server")]);

    expect(useSaveRecoveryStore.getState().open).toBe(false);
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(journal.journalRecords.has("user-1:p1")).toBe(false);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("回执 revision 低于当前握手 revision 且本地有额外修改：不自动覆盖服务端，进入恢复提示", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("local-extra"),
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.revision = 10;
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(okResponse(8, "m-12345678"));

    await adoptWithServerDoc([textNode("n1", "server")]);

    expect(mocks.revision).toBe(10);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "local-extra" } });
    expect(useSaveRecoveryStore.getState().open).toBe(true);
    expect(useSaveRecoveryStore.getState().mode).toBe("restore");
    expect(saveManager.getSavePhase()).toBe("unsaved");

    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("提交被拒进入恢复提示前把当前文档与 pending 落盘，提示期间刷新不丢最后编辑", async () => {
    await adoptWithServerDoc([textNode("n1", "server")]);
    const pending = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pending.promise);

    useCanvasStore.setState({ nodes: [textNode("n1", "first")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    // 在途期间继续编辑（尚未到 400ms 本地文档节流窗口）
    useCanvasStore.setState({ nodes: [textNode("n1", "second")] });
    saveManager.markDirtyImmediate();

    pending.resolve(errorResponse(409, "canvas.field_conflict", { revision: 8 }));
    await flush();

    const record = journal.journalRecords.get("user-1:p1");
    expect(useSaveRecoveryStore.getState()).toMatchObject({ open: true, mode: "refresh" });
    expect(record?.document.nodes[0]).toMatchObject({ data: { label: "second" } });
    expect(record?.pending?.mutationId).toBe(
      (lastBody() as { mutationId: string }).mutationId,
    );
  });

  it("切换项目前把旧项目未落盘的本地文档写入旧项目记录", async () => {
    await adoptWithServerDoc([textNode("n1", "server")]);
    useCanvasStore.setState({ nodes: [textNode("n1", "local-edit")] });
    saveManager.markDirty(); // 尚未到 400ms 节流写入

    useCanvasStore.getState().restoreFromProject("p2", doc([textNode("b0")]));
    setCanvasLease("p2", 43);
    saveManager.setBaselineFromCurrent("p2");
    await flush();

    const record = journal.journalRecords.get("user-1:p1");
    expect(record?.document.nodes[0]).toMatchObject({ data: { label: "local-edit" } });
    expect(record?.pending).toBeNull();
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("切换项目时即使内存已干净也清理旧项目的残留本地记录", async () => {
    await adoptWithServerDoc([textNode("n1", "server")]);
    // 模拟旧项目残留记录（例如此前排队的删除任务因代际递增被跳过）
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("stale"),
      pending: null,
      updatedAt: Date.now(),
    });

    useCanvasStore.getState().restoreFromProject("p2", doc([textNode("b0")]));
    setCanvasLease("p2", 43);
    saveManager.setBaselineFromCurrent("p2");
    await flush();

    expect(journal.journalRecords.has("user-1:p1")).toBe(false);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("同项目重新进入且租约已清空时，重置前仍把旧内存文档写入本地记录", async () => {
    await adoptWithServerDoc([textNode("n1", "server")]);
    useCanvasStore.setState({ nodes: [textNode("n1", "local-edit")] });
    saveManager.markDirty(); // 尚未到 400ms 节流写入
    clearCanvasLease("p1"); // useCanvasSession 新会话开始先清空本地租约

    // 握手采纳路径：restoreFromProject 先派发 project-restored（此时内存仍是旧文档）
    useCanvasStore.getState().restoreFromProject("p1", doc([textNode("n1", "server-new")]));
    setCanvasLease("p1", 43);
    saveManager.setBaselineFromCurrent("p1");
    await flush();

    // 重置前快照已入队，hydration 读取该记录并恢复旧内存编辑
    expect(journal.journalRecords.get("user-1:p1")?.document.nodes[0]).toMatchObject({
      data: { label: "local-edit" },
    });
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "local-edit" } });
  });
});


describe("同版本 no-op 回执", () => {
  it("批次快照等于当前服务端基线且本地有额外编辑：清除 pending 继续 diff，不进入恢复提示", async () => {
    const snapshot = localDocWithLabel("pending");
    seedRecord({
      userId: "user-1",
      projectId: "p1",
      document: localDocWithLabel("extra"),
      pending: {
        version: 3,
        baseRevision: 1,
        snapshotHash: "pending-snapshot-hash",
        mutationId: "m-12345678",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "server", value: "pending" }] }],
        snapshot,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
    mocks.revision = 10;
    mocks.saveProjectOperationsRaw.mockResolvedValueOnce(okResponse(10, "m-12345678"));

    await adoptWithServerDoc([textNode("n1", "pending")]);

    expect(useSaveRecoveryStore.getState().open).toBe(false);
    expect(saveManager.getSavePhase()).toBe("unsaved");
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(2);
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({ data: { label: "extra" } });
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(mocks.revision).toBe(11);
    expect(journal.journalRecords.size).toBe(0);
  });
});
