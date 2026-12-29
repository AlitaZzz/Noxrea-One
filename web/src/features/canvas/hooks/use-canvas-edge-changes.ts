/**
 * 边变更 hook：React Flow 的 EdgeChange 只承载选中运行态。
 *
 * 边结构变更由画布业务动作提交（文档 store）；选中态写运行态仓库，
 * 不进入文档、不进入历史。以运行态实时状态为基底，避免同帧多次变更互相覆盖。
 */
"use client";

import type { Edge, EdgeChange } from "@xyflow/react";
import { useCallback } from "react";

import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";

export function useCanvasEdgeChanges() {
  const handleEdgesChange = useCallback((changes: EdgeChange<Edge>[]) => {
    const selectChanges = changes.filter(
      (change): change is Extract<EdgeChange<Edge>, { type: "select" }> =>
        change.type === "select",
    );
    if (selectChanges.length === 0) return;
    const runtime = useCanvasRuntimeStore.getState();
    const existingEdgeIds = new Set(useCanvasStore.getState().edges.map((edge) => edge.id));
    const next = new Set(runtime.selectedEdgeIds);
    for (const change of selectChanges) {
      if (change.selected && existingEdgeIds.has(change.id)) next.add(change.id);
      else next.delete(change.id);
    }
    runtime.setSelectedEdgeIds(next);
  }, []);

  return { handleEdgesChange };
}
