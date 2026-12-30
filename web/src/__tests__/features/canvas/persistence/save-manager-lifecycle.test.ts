// @vitest-environment jsdom
/**
 * 页面生命周期与网络状态（specs/canvas/canvas-save-operations-sync.md 规则 11、
 * canvas-save-status.md 规则 12）：离线暂停 / 在线补存；卸载只 flush 本地记录不发网络请求；
 * 后台用普通请求保存；离开确认条件保持不变。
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function dispatchBeforeUnload(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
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

async function flush(): Promise<void> {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
}

async function adopt(projectId = "p1", nodes: AnyNode[] = []): Promise<void> {
  useCanvasStore.getState().restoreFromProject(projectId, { ...EMPTY_DOC, nodes });
  setCanvasLease(projectId, 42);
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
  saveManager.setUnloadPromptEligible(true);
});

afterEach(() => {
  saveManager.setUnloadPromptEligible(false);
  saveManager.resetForProjectSwitch();
  clearCanvasLease("p1");
  changeSession(null);
  vi.useRealTimers();
});

describe("离线与在线", () => {
  it("离线暂停自动保存并进入 offline；online 立即补存", async () => {
    await adopt("p1", [textNode("n1")]);

    window.dispatchEvent(new Event("offline"));
    expect(saveManager.getSavePhase()).toBe("offline");

    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(30_000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("online"));
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("离线时 flushAndWait 仍先把最新本地文档写入本地记录，不发网络请求", async () => {
    await adopt("p1", [textNode("n1")]);
    window.dispatchEvent(new Event("offline"));
    useCanvasStore.setState({ nodes: [textNode("n1", "offline-edit")] });
    saveManager.markDirty();
    expect(saveManager.getSavePhase()).toBe("offline");

    await saveManager.flushAndWait();
    await flush();

    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    const record = journal.journalRecords.get("user-1:p1");
    expect(record?.document.nodes[0]).toMatchObject({ data: { label: "offline-edit" } });
    expect(record?.pending).toBeNull();
    expect(saveManager.getSavePhase()).toBe("offline");

    // 恢复在线清理全局离线态（offline 为监听器级状态，事件监听跨用例常驻）
    window.dispatchEvent(new Event("online"));
    await flush();
    expect(saveManager.getSavePhase()).toBe("saved");
  });
});

describe("页面生命周期（无 keepalive）", () => {
  it("pagehide / 卸载只 flush 本地记录到 IndexedDB，不发网络请求", async () => {
    await adopt("p1", [textNode("n1")]);
    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirty();

    saveManager.flushOnUnload();
    await flush();

    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    const record = journal.journalRecords.get("user-1:p1");
    expect(record?.document.nodes[0]).toMatchObject({ data: { label: "changed" } });
    expect(record?.pending).toBeNull();

    // 后续定时器到点仍会正常保存（页面其实还在时由重试路径接管）
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
  });

  it("visibilitychange(hidden) 走普通请求触发保存并 flush 本地记录", async () => {
    await adopt("p1", [textNode("n1")]);
    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirty();

    const original = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
      await flush();
    } finally {
      if (original) Object.defineProperty(Document.prototype, "visibilityState", original);
      else delete (document as unknown as { visibilityState?: unknown }).visibilityState;
    }

    expect(mocks.saveProjectOperationsRaw).toHaveBeenCalledTimes(1);
    expect(saveManager.getSavePhase()).toBe("saved");
  });

  it("被抢占（expired）后停止写入本地记录与提交", async () => {
    await adopt("p1", [textNode("n1")]);
    saveManager.notifyEvicted("p1");
    expect(saveManager.getSavePhase()).toBe("expired");
    const writesBefore = journal.writeCanvasSaveRecord.mock.calls.length;

    useCanvasStore.setState({ nodes: [textNode("n1", "x")] });
    saveManager.markDirty();
    saveManager.flushOnUnload();
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    await flush();

    expect(journal.writeCanvasSaveRecord.mock.calls.length).toBe(writesBefore);
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
  });

  it("beforeunload 离开确认：dirty / 在途 / 编辑器草稿时提示；saved、无路由、过期时不提示", async () => {
    await adopt("p1", [textNode("n1")]);

    // saved：不提示
    expect(dispatchBeforeUnload()).toBe(false);

    // 编辑器草稿未保存：即便已保存也提示
    saveManager.setTransientUnsaved(true);
    expect(dispatchBeforeUnload()).toBe(true);
    saveManager.setTransientUnsaved(false);

    // dirty 且最新编辑尚未写入本地记录：提示；且卸载 flush 不改写 dirty
    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirty();
    expect(dispatchBeforeUnload()).toBe(true);
    await flush();
    expect(mocks.saveProjectOperationsRaw).not.toHaveBeenCalled();
    expect(saveManager.getSavePhase()).toBe("unsaved");
    // 本地记录已被 flushOnUnload 覆盖：刷新可恢复，不再提示
    expect(dispatchBeforeUnload()).toBe(false);

    // 非画布路由不提示
    saveManager.setUnloadPromptEligible(false);
    expect(dispatchBeforeUnload()).toBe(false);
    saveManager.setUnloadPromptEligible(true);

    // 过期态不提示（过期弹窗独占语义）
    saveManager.notifyEvicted("p1");
    expect(saveManager.getSavePhase()).toBe("expired");
    expect(dispatchBeforeUnload()).toBe(false);
  });

  it("beforeunload：本地记录写入失败时仍提示", async () => {
    await adopt("p1", [textNode("n1")]);
    journal.writeCanvasSaveRecord.mockResolvedValueOnce(false);

    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirty();
    expect(dispatchBeforeUnload()).toBe(true);
    await flush();
    expect(journal.journalRecords.has("user-1:p1")).toBe(false);
    expect(dispatchBeforeUnload()).toBe(true);
    await flush();
  });

  it("beforeunload：在途保存的 pending 已 write-ahead 落盘时不提示", async () => {
    await adopt("p1", [textNode("n1")]);
    const pending = deferred<Response>();
    mocks.saveProjectOperationsRaw.mockImplementationOnce(() => pending.promise);

    useCanvasStore.setState({ nodes: [textNode("n1", "changed")] });
    saveManager.markDirtyImmediate();
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    expect(saveManager.getSavePhase()).toBe("saving");
    expect(journal.journalRecords.get("user-1:p1")?.pending).not.toBeNull();
    expect(dispatchBeforeUnload()).toBe(false);

    pending.resolve(okResponse(8, mutationIdOf(mocks.saveProjectOperationsRaw.mock.calls.at(-1)![1])));
    await flush();
    expect(saveManager.getSavePhase()).toBe("saved");
    expect(dispatchBeforeUnload()).toBe(false);
  });
});
