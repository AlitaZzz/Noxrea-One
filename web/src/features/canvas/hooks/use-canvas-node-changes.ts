/**
 * 节点变更流 hook：React Flow 的 NodeChange 在这里分流到文档与运行态仓库。
 *
 * - 位置帧：拖动过程帧交给 DragPreviewSession 预览（只写 DOM），终态帧提交；
 *   会话未激活（程序化位置变更）时直接写文档 store；
 * - 选中变更：写运行态选区（不进入文档、不进入历史）；
 * - 实测尺寸：写运行态实测尺寸；缩放会话活动节点的尺寸回传由会话消费。
 *
 * 处理器始终读取 store 实时状态：同一渲染帧内 React Flow 可能连续派发多次
 * 变更（选中 + 位置/尺寸），用渲染期闭包作基底会覆盖前一次写入。
 */
"use client";

import type { NodeChange } from "@xyflow/react";
import { useCallback } from "react";

import type { DragPreviewSession } from "@/features/canvas/drag/drag-preview-session";
import { routePositionFrames } from "@/features/canvas/drag/position-routing";
import { isTidyAnimating, useTidyAnimation } from "@/features/canvas/hooks/use-tidy-animation";
import type { ResizeSession } from "@/features/canvas/resize/resize-session";
import { selectCanvasStateChanges } from "@/features/canvas/shared/node-changes";
import {
  applyNodePositions,
  type PositionFrame,
  toPositionMap,
} from "@/features/canvas/shared/node-positions";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { markDirty, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { AnyNode } from "@/features/canvas/types";

export interface UseCanvasNodeChangesOptions {
  dragSession: DragPreviewSession;
  resizeSession: ResizeSession;
}

export function useCanvasNodeChanges({
  dragSession,
  resizeSession,
}: UseCanvasNodeChangesOptions) {
  const setNodes = useCanvasStore((s) => s.setNodes);
  // 整理动画的取消与卸载清理属于位置写入方：用户拖动一旦产生位置帧即让路
  const { cancel: cancelTidy } = useTidyAnimation();

  /** 直接写入口径：会话未激活时的位置帧兜底（无拖动开始的程序化位置变更） */
  const applyPositionFrames = useCallback(
    (frames: PositionFrame[]) => {
      const positions = toPositionMap(frames);
      const { nodes: next, changed } = applyNodePositions(
        useCanvasStore.getState().nodes,
        positions,
      );
      if (!changed) return;
      setNodes(next, { history: { kind: "coalesce" } });
      markDirty();
    },
    [setNodes],
  );

  const handleNodesChange = useCallback(
    (changes: NodeChange<AnyNode>[]) => {
      // Zustand 是受控 React Flow 的唯一真源，但拖动位置帧不写 store：
      // 预览会话按 rAF 合并后只写 DOM，松手时一次提交（drag/drag-preview-session.ts）。
      const stateChanges = selectCanvasStateChanges(changes);
      if (stateChanges.length === 0) return;

      const positionChanges = stateChanges.filter(
        (c): c is Extract<NodeChange<AnyNode>, { type: "position" }> => c.type === "position",
      );
      if (isTidyAnimating() && positionChanges.length > 0) {
        cancelTidy();
      }

      // 过程帧只进会话预览（不写 store），终态帧是提交点（规则 1.2、1.4）
      routePositionFrames(positionChanges, dragSession, applyPositionFrames);

      // 选中变更 → 运行态选区（不进入文档与历史）
      const selectChanges = stateChanges.filter(
        (c): c is Extract<NodeChange<AnyNode>, { type: "select" }> => c.type === "select",
      );
      if (selectChanges.length > 0) {
        const runtime = useCanvasRuntimeStore.getState();
        const existingNodeIds = new Set(useCanvasStore.getState().nodes.map((node) => node.id));
        const next = new Set(runtime.selectedNodeIds);
        for (const change of selectChanges) {
          if (change.selected && existingNodeIds.has(change.id)) next.add(change.id);
          else next.delete(change.id);
        }
        runtime.setSelectedNodeIds(next);
      }

      // 实测尺寸 → 运行态；缩放会话活动节点由会话消费，避免预览期重复写
      const dimensionChanges = stateChanges.filter(
        (c): c is Extract<NodeChange<AnyNode>, { type: "dimensions" }> =>
          c.type === "dimensions" && !resizeSession.isResizingNode(c.id),
      );
      if (dimensionChanges.length > 0) {
        const runtime = useCanvasRuntimeStore.getState();
        for (const change of dimensionChanges) {
          if (!change.dimensions) continue;
          // 上传预览期的尺寸由运行态 previewSize 投影覆盖，DOM 量到的预览尺寸
          // 不得写入 measured（否则上传结束后残留为旧预览尺寸）
          const upload = runtime.uploadsByNodeId.get(change.id);
          if (upload?.uploading && upload.previewSize) continue;
          runtime.setMeasured(change.id, {
            width: change.dimensions.width,
            height: change.dimensions.height,
          });
        }
      }
    },
    [applyPositionFrames, cancelTidy, dragSession, resizeSession],
  );

  return { handleNodesChange };
}
