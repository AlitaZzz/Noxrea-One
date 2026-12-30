/**
 * history-store 实体补丁双栈 API 测试（token / version / 空条目取消）。
 */
import { beforeEach, describe, expect, it } from "vitest";

import type { CanvasHistoryPatch, HistoryEntry } from "@/features/canvas/stores/history-patch";
import { useHistoryStore } from "@/features/canvas/stores/history-store";

function patchWithNode(id = "n1"): CanvasHistoryPatch {
  const node = { id, type: "text-node", position: { x: 0, y: 0 }, data: {} } as never;
  return { nodes: { changes: [{ id, after: node }] } };
}

function makeEntry(label = "a", patch: CanvasHistoryPatch = patchWithNode(label)): HistoryEntry {
  return { token: {}, patch };
}

describe("useHistoryStore 实体补丁双栈", () => {
  beforeEach(() => {
    useHistoryStore.getState().clear();
  });

  it("pushEntry / undo / redo 各递增 version，并在双栈间移动同一条目", () => {
    const v0 = useHistoryStore.getState().version;
    const entry = makeEntry();
    useHistoryStore.getState().pushEntry(entry);
    expect(useHistoryStore.getState().version).toBe(v0 + 1);
    expect(useHistoryStore.getState().undoStack[0]).toBe(entry);

    const undone = useHistoryStore.getState().undo();
    expect(undone).toBe(entry);
    expect(useHistoryStore.getState().undoStack).toHaveLength(0);
    expect(useHistoryStore.getState().redoStack[0]).toBe(entry);
    expect(useHistoryStore.getState().version).toBe(v0 + 2);

    const redone = useHistoryStore.getState().redo();
    expect(redone).toBe(entry);
    expect(useHistoryStore.getState().undoStack[0]).toBe(entry);
    expect(useHistoryStore.getState().version).toBe(v0 + 3);
  });

  it("活动事务空占位不可被 undo / redo 弹出", () => {
    const token = {};
    useHistoryStore.getState().reserveEntry(token);
    const v = useHistoryStore.getState().version;
    expect(useHistoryStore.getState().undo()).toBeNull();
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
    expect(useHistoryStore.getState().redoStack).toHaveLength(0);
    expect(useHistoryStore.getState().version).toBe(v);

    useHistoryStore.getState().updateEntryPatch(token, patchWithNode("n1"));
    // 尚未定稿仍不可撤销
    expect(useHistoryStore.getState().undo()).toBeNull();
    useHistoryStore.getState().commitEntry(token, patchWithNode("n1"));
    expect(useHistoryStore.getState().undo()).not.toBeNull();
    expect(useHistoryStore.getState().redo()).not.toBeNull();
  });

  it("空栈 undo / redo 返回 null 且不改动栈", () => {
    expect(useHistoryStore.getState().undo()).toBeNull();
    expect(useHistoryStore.getState().redo()).toBeNull();
    expect(useHistoryStore.getState().undoStack).toHaveLength(0);
    expect(useHistoryStore.getState().redoStack).toHaveLength(0);
  });

  it("新条目清空 redoStack；空补丁 pushEntry 被忽略", () => {
    useHistoryStore.getState().pushEntry(makeEntry("a"));
    useHistoryStore.getState().undo();
    expect(useHistoryStore.getState().redoStack).toHaveLength(1);
    useHistoryStore.getState().pushEntry(makeEntry("b"));
    expect(useHistoryStore.getState().redoStack).toHaveLength(0);

    const v = useHistoryStore.getState().version;
    useHistoryStore.getState().pushEntry({ token: {}, patch: {} });
    expect(useHistoryStore.getState().version).toBe(v);
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
  });

  it("reserveEntry 立即占位并可更新补丁；updateEntryPatch 不递增 version", () => {
    const v0 = useHistoryStore.getState().version;
    const token = {};
    useHistoryStore.getState().reserveEntry(token);
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
    expect(useHistoryStore.getState().version).toBe(v0 + 1);
    const patch = patchWithNode("n1");
    useHistoryStore.getState().updateEntryPatch(token, patch);
    expect(useHistoryStore.getState().undoStack[0]?.patch).toBe(patch);
    expect(useHistoryStore.getState().version).toBe(v0 + 1);
  });

  it("cancelEntry 仅移除无净变化的任意栈位条目；非空条目拒绝取消", () => {
    const tokenA = {};
    const tokenB = {};
    useHistoryStore.getState().reserveEntry(tokenA);
    useHistoryStore.getState().pushEntry(makeEntry("b"));
    useHistoryStore.getState().reserveEntry(tokenB);
    const v = useHistoryStore.getState().version;

    expect(useHistoryStore.getState().cancelEntry({})).toBe(false);
    expect(useHistoryStore.getState().cancelEntry(tokenA)).toBe(true);
    expect(useHistoryStore.getState().undoStack.map((entry) => entry.token)).not.toContain(tokenA);
    expect(useHistoryStore.getState().undoStack).toHaveLength(2);
    expect(useHistoryStore.getState().version).toBe(v + 1);

    // tokenB 已有补丁 → 拒绝取消
    useHistoryStore.getState().updateEntryPatch(tokenB, patchWithNode("n2"));
    expect(useHistoryStore.getState().cancelEntry(tokenB)).toBe(false);
    expect(useHistoryStore.getState().undoStack).toHaveLength(2);
  });

  it("边快照按 sinceToken 同步/移除，不影响更早条目", () => {
    const edge = (data: Record<string, unknown>) =>
      ({ id: "e1", source: "n1", target: "n2", data }) as never;
    const olderToken = {};
    const token = {};
    useHistoryStore.getState().pushEntry({
      token: olderToken,
      patch: {
        edges: { changes: [{ id: "e1", before: edge({ v: 1 }), after: edge({ v: 2 }) }] },
      },
    });
    useHistoryStore.getState().pushEntry({
      token,
      patch: {
        edges: { changes: [{ id: "e1", before: edge({ v: 2 }), after: edge({ v: 3 }) }] },
      },
    });

    useHistoryStore.getState().transformEdgeSnapshots(
      "e1",
      (item) => ({ ...item, data: { ...(item.data as object), synced: true } }) as never,
      token,
    );
    const older = useHistoryStore.getState().undoStack[0]!.patch.edges!.changes[0]!;
    const newer = useHistoryStore.getState().undoStack[1]!.patch.edges!.changes[0]!;
    expect((older.after as { data: Record<string, unknown> }).data).toEqual({ v: 2 });
    expect((newer.before as { data: Record<string, unknown> }).data).toEqual({ v: 2, synced: true });
    expect((newer.after as { data: Record<string, unknown> }).data).toEqual({ v: 3, synced: true });

    useHistoryStore.getState().removeEdgeSnapshots(new Set(["e1"]), token);
    expect(useHistoryStore.getState().undoStack).toHaveLength(1);
    expect(useHistoryStore.getState().undoStack[0]?.token).toBe(olderToken);
  });

  it("快照变换使 before/after 等价时移除空变化与空条目", () => {
    const node = (label: string) => ({ id: "n1", type: "text-node", position: { x: 0, y: 0 }, data: { label } }) as never;
    useHistoryStore.getState().pushEntry({
      token: {},
      patch: { nodes: { changes: [{ id: "n1", before: node("a"), after: node("b") }] } },
    });
    const beforeVersion = useHistoryStore.getState().version;
    useHistoryStore.getState().transformNodeSnapshots("n1", () => node("same"));
    expect(useHistoryStore.getState().undoStack).toHaveLength(0);
    expect(useHistoryStore.getState().version).toBe(beforeVersion + 1);
  });

  it("栈深上限不淘汰活动事务的 pending 占位，提交仍能命中栈位", () => {
    const token = {};
    useHistoryStore.getState().reserveEntry(token);
    for (let i = 0; i < 55; i += 1) {
      useHistoryStore.getState().pushEntry(makeEntry(`n${i}`));
    }
    expect(useHistoryStore.getState().undoStack).toHaveLength(50);
    expect(useHistoryStore.getState().undoStack.some((entry) => entry.token === token)).toBe(true);
    useHistoryStore.getState().commitEntry(token, patchWithNode("pending-node"));
    const committed = useHistoryStore.getState().undoStack.find((entry) => entry.token === token);
    expect(committed?.pending).toBeFalsy();
    expect(committed?.patch.nodes?.changes[0]?.id).toBe("pending-node");
  });

  it("50 条上限淘汰最旧条目；clear 递增 version", () => {
    for (let i = 0; i < 55; i += 1) {
      useHistoryStore.getState().pushEntry(makeEntry(`n${i}`));
    }
    expect(useHistoryStore.getState().undoStack).toHaveLength(50);
    expect(useHistoryStore.getState().undoStack[0]?.patch.nodes?.changes[0]?.id).toBe("n5");
    const before = useHistoryStore.getState().version;
    useHistoryStore.getState().clear();
    expect(useHistoryStore.getState().undoStack).toHaveLength(0);
    expect(useHistoryStore.getState().version).toBe(before + 1);
  });
});
