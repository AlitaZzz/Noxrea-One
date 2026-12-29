/**
 * 在画布指定锚点附近新增各类节点的 hook（specs/canvas/canvas-node-tool-registry.md 规则 1.4）。
 * 节点创建统一经 node-registry 的 createNode；本 hook 只负责落位与 addNodes。
 */
"use client";

import { useCallback } from "react";

import { createDefaultNode } from "@/features/canvas/node-defaults";
import { getNodeDefinitionByKind } from "@/features/canvas/registry/node-registry";
import { findFreePosition, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { AnyNode } from "@/features/canvas/types";

/** 支持的节点 kind（与节点定义 kind 一致） */
export type AddNodeType = "text" | "image" | "video" | "audio" | "group" | "director" | "timeline";

/**
 * 在画布中添加节点的 hook。
 * 计算锚点位置（at 指定的世界坐标）→ 创建节点 → addNodes（自动记录历史）。
 */
export function useAddNode() {
  const addNodes = useCanvasStore((s) => s.addNodes);

  const addNode = useCallback(
    (type: AddNodeType, at: { x: number; y: number }) => {
      const definition = getNodeDefinitionByKind(type);
      if (!definition) return;
      const node: AnyNode =
        type === "group"
          ? createDefaultNode(definition.type, {
              position: { x: 0, y: 0 },
              size: { width: 400, height: 200 },
            })
          : createDefaultNode(definition.type, { position: { x: 0, y: 0 } });

      const w = (node.style?.width as number) ?? 300;
      const h = (node.style?.height as number) ?? 200;
      node.position = findFreePosition({ width: w, height: h }, at);

      // 菜单 / 双击创建是离散操作：必定压栈，不受节流窗口影响
      addNodes([node], { forceHistory: true });
    },
    [addNodes],
  );

  return { addNode };
}
