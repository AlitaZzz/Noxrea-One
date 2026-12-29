import { beforeEach, describe, expect, it } from "vitest";

import {
  applyNodeSelection,
  clearSelectionState,
  setNodeSelection,
} from "@/features/canvas/shared/selection";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";

beforeEach(() => {
  useCanvasRuntimeStore.getState().resetRuntime();
});

describe("selection runtime store", () => {
  it("选区未变时不写状态", () => {
    setNodeSelection(["a"]);
    const before = useCanvasRuntimeStore.getState().selectedNodeIds;
    expect(applyNodeSelection(["a", "b"], (id) => id === "a")).toBe(false);
    expect(useCanvasRuntimeStore.getState().selectedNodeIds).toBe(before);
  });

  it("applyNodeSelection 按节点表重建选区并返回是否变化", () => {
    setNodeSelection(["b"]);
    expect(applyNodeSelection(["a", "b"], (id) => id === "a")).toBe(true);
    expect([...useCanvasRuntimeStore.getState().selectedNodeIds]).toEqual(["a"]);
  });

  it("clearSelectionState 同时清空节点与连线选区", () => {
    setNodeSelection(["a"]);
    useCanvasRuntimeStore.getState().setSelectedEdgeIds(["e1"]);
    clearSelectionState();
    expect(useCanvasRuntimeStore.getState().selectedNodeIds.size).toBe(0);
    expect(useCanvasRuntimeStore.getState().selectedEdgeIds.size).toBe(0);
  });

  it("pruneEntities 清理已删除节点与连线的运行态", () => {
    setNodeSelection(["a", "b"]);
    useCanvasRuntimeStore.getState().setSelectedEdgeIds(["e1", "e2"]);
    useCanvasRuntimeStore.getState().setMeasured("a", { width: 10, height: 10 });
    useCanvasRuntimeStore.getState().setMeasured("b", { width: 10, height: 10 });
    useCanvasRuntimeStore.getState().pruneEntities(new Set(["a"]), new Set(["e1"]));
    const state = useCanvasRuntimeStore.getState();
    expect([...state.selectedNodeIds]).toEqual(["a"]);
    expect([...state.selectedEdgeIds]).toEqual(["e1"]);
    expect([...state.measuredByNodeId.keys()]).toEqual(["a"]);
  });
});
