/**
 * 实体级历史补丁纯函数测试（specs/canvas/canvas-entity-patch-history.md）。
 */
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import {
  applyHistoryPatch,
  applyJsonTransition,
  diffHistoryStates,
  isHistoryPatchEmpty,
} from "@/features/canvas/stores/history-patch";
import type { AnyNode } from "@/features/canvas/types";

function node(id: string, extra: Record<string, unknown> = {}): AnyNode {
  return { id, type: "text-node", position: { x: 0, y: 0 }, data: { label: id }, ...extra } as unknown as AnyNode;
}

function edge(id: string, source: string, target: string): Edge {
  return { id, source, target } as Edge;
}

describe("history-patch diff / apply", () => {
  it("生成新增 / 删除 / 修改实体与顺序补丁；正反应用精确复原且未涉及实体引用不变", () => {
    const keep = node("keep", { position: { x: 50, y: 50 } });
    const change = node("change", { data: { label: "before" } });
    const removed = node("removed");
    const before = { nodes: [keep, change, removed], edges: [edge("e1", "keep", "change")] };

    const changeAfter = { ...change, data: { label: "after" } } as AnyNode;
    const added = node("added");
    const after = { nodes: [added, keep, changeAfter], edges: [] as Edge[] };

    const patch = diffHistoryStates(before, after);
    const byId = Object.fromEntries((patch.nodes?.changes ?? []).map((change) => [change.id, change]));
    expect(byId.added?.before).toBeUndefined();
    expect(byId.added?.after).toBeDefined();
    expect(byId.removed?.after).toBeUndefined();
    expect(byId.change?.before).toBeDefined();
    expect(byId.change?.after).toBeDefined();
    expect(patch.nodes?.beforeOrder).toEqual(["keep", "change", "removed"]);
    expect(patch.nodes?.afterOrder).toEqual(["added", "keep", "change"]);
    expect(patch.edges?.changes[0]?.id).toBe("e1");
    expect(patch.edges?.changes[0]?.before).toBeDefined();
    expect(patch.edges?.changes[0]?.after).toBeUndefined();

    const undoResult = applyHistoryPatch(after, patch, "undo");
    expect(undoResult.nodes.map((n) => n.id)).toEqual(["keep", "change", "removed"]);
    expect(undoResult.nodes[0]).toBe(keep);
    expect((undoResult.nodes[1]!.data as { label: string }).label).toBe("before");
    expect(undoResult.edges.map((e) => e.id)).toEqual(["e1"]);

    const redoResult = applyHistoryPatch({ nodes: undoResult.nodes, edges: undoResult.edges }, patch, "redo");
    expect(redoResult.nodes.map((n) => n.id)).toEqual(["added", "keep", "change"]);
    expect(redoResult.nodes[1]).toBe(keep);
    expect((redoResult.nodes[2]!.data as { label: string }).label).toBe("after");
    expect(redoResult.edges).toEqual([]);
  });

  it("data 浅层等价的对象重建不产生历史补丁", () => {
    const before = node("a", { data: { label: "a" } });
    const after = node("a", { data: { label: "a" } });
    expect(isHistoryPatchEmpty(diffHistoryStates({ nodes: [before], edges: [] }, { nodes: [after], edges: [] }))).toBe(true);
  });

  it("顺序未变的修改不生成 beforeOrder / afterOrder", () => {
    const a = node("a");
    const b = node("b", { data: { label: "old" } });
    const patch = diffHistoryStates(
      { nodes: [a, b], edges: [] },
      { nodes: [a, { ...b, data: { label: "new" } } as unknown as AnyNode], edges: [] },
    );
    expect(patch.nodes?.beforeOrder).toBeUndefined();
    expect(patch.nodes?.afterOrder).toBeUndefined();
  });

  it("嵌套转换只删除字段时，缺失目标不得写出 undefined own key", () => {
    const result = applyJsonTransition({}, { a: { x: 1 } }, { a: {} }) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(result, "a")).toBe(false);
    expect(result).toEqual({});
  });

  it("相同文档状态返回空补丁", () => {
    const nodes = [node("a"), node("b")];
    expect(isHistoryPatchEmpty(diffHistoryStates({ nodes, edges: [] }, { nodes: [...nodes], edges: [] }))).toBe(true);
  });
});
