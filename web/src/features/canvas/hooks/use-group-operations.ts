/**
 * 节点编组 / 取消编组直接动作与归属变换纯函数。
 *
 * - 编组：计算包围盒建组节点，选中节点经 attachNodesToGroup 挂入（parentId +
 *   组内相对坐标），旧组因此变空的按「空组即删」清理；
 * - 解组：detachGroupMembers 把成员还原为顶层绝对坐标并剥离 parentId，清理组
 *   的连线（组不可连），并保留原本选中的非组节点；
 * - 组内布局（宫格/水平/垂直/智能）：成员在组内相对空间重排，组框按内容收缩
 *   到最小包围（布局是唯一允许组框收缩的路径）；算法在 shared/group-layout。
 */
"use client";

import { createGroupNode } from "@/features/canvas/node-defaults";
import {
  buildNodeIndex,
  groupRectFromContent,
  nodeAbsolutePosition,
} from "@/features/canvas/shared/group-bounds";
import { arrangeGroup } from "@/features/canvas/shared/group-layout";
import { groupMembers, isGroupMember, isGroupNode, pruneEmptyGroups } from "@/features/canvas/shared/group-membership";
import type { CanvasLayoutMode } from "@/features/canvas/shared/layout-modes";
import { measureNode } from "@/features/canvas/shared/node-size";
import { setNodeSelection } from "@/features/canvas/shared/selection";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { markDirtyImmediate, useCanvasStore, withHistoryBatch } from "@/features/canvas/stores/canvas-store";
import type { AnyNode } from "@/features/canvas/types";

// ============================================================
// 归属变换纯函数（导出供单测）
// ============================================================

/**
 * 给选中节点挂到新组：parentId 指向组节点，绝对坐标换算为组内相对坐标，
 * 成员取消选中（组整体接管选中态）。选中节点可能原属另一组（position 是
 * 旧组的相对坐标），绝对坐标经 nodeById 统一换算。
 */
export function attachNodesToGroup(
  nodes: AnyNode[],
  selectedIds: Set<string>,
  group: { id: string; position: { x: number; y: number } },
  nodeById: Map<string, AnyNode>,
): AnyNode[] {
  return nodes.map((n) => {
    if (!selectedIds.has(n.id)) return n;
    const abs = nodeAbsolutePosition(n, nodeById);
    return {
      ...n,
      parentId: group.id,
      position: {
        x: abs.x - group.position.x,
        y: abs.y - group.position.y,
      },
    } as AnyNode;
  });
}

/**
 * 把组的成员解出到顶层：绝对坐标 = 组.position + 相对坐标，剥离 parentId，
 * 成员保持选中以便继续操作。归属关系只有 parentId 一处，无需清理 data。
 */
export function detachGroupMembers(
  nodes: AnyNode[],
  group: { id: string; position: { x: number; y: number } },
): AnyNode[] {
  return nodes.map((n) => {
    if (!isGroupMember(n, group.id)) return n;
    return {
      ...n,
      parentId: undefined,
      position: {
        x: n.position.x + group.position.x,
        y: n.position.y + group.position.y,
      },
    } as AnyNode;
  });
}

// ============================================================
// 直接动作（替代旧 window CustomEvent 事件桥）
// ============================================================

/** 编组当前选中节点（≥2 个非组节点）。 */
export function groupSelectedNodes(): void {
  const allNodes = useCanvasStore.getState().nodes;
  const selectedIds = useCanvasRuntimeStore.getState().selectedNodeIds;
  const selected = allNodes.filter((n) => selectedIds.has(n.id) && !isGroupNode(n));
  if (selected.length < 2) return;

  const nodeById = buildNodeIndex(allNodes);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of selected) {
    const { width: w, height: h } = measureNode(n);
    const abs = nodeAbsolutePosition(n, nodeById);
    minX = Math.min(minX, abs.x);
    minY = Math.min(minY, abs.y);
    maxX = Math.max(maxX, abs.x + w);
    maxY = Math.max(maxY, abs.y + h);
  }

  const groupRect = groupRectFromContent({
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  });

  const groupNode = createGroupNode(
    { x: groupRect.x, y: groupRect.y },
    { width: groupRect.width, height: groupRect.height },
  );

  const store = useCanvasStore.getState();
  const updatedNodes = attachNodesToGroup(
    store.nodes,
    new Set(selected.map((n) => n.id)),
    groupNode,
    nodeById,
  );

  store.setNodes(pruneEmptyGroups([groupNode, ...updatedNodes]), {
    history: { kind: "step" },
  });
  setNodeSelection([groupNode.id]);
  markDirtyImmediate();
}

/** 解组当前选中的组节点。 */
export function ungroupSelectedNodes(): void {
  const allNodes = useCanvasStore.getState().nodes;
  const selectedIds = useCanvasRuntimeStore.getState().selectedNodeIds;
  const selectedGroup = allNodes.filter((n) => selectedIds.has(n.id) && isGroupNode(n));
  if (selectedGroup.length === 0) return;
  const detachedMemberIds = selectedGroup.flatMap((group) =>
    groupMembers(allNodes, group.id).map((member) => member.id),
  );

  const removedIds = new Set(selectedGroup.map((g) => g.id));
  withHistoryBatch((history) => {
    const store = useCanvasStore.getState();
    let newNodes = [...store.nodes];

    for (const group of selectedGroup) {
      newNodes = detachGroupMembers(newNodes, group);
      newNodes = newNodes.filter((n) => n.id !== group.id);
    }

    const newEdges = store.edges.filter(
      (e) => !removedIds.has(e.source) && !removedIds.has(e.target),
    );

    store.setNodes(newNodes, { history });
    store.setEdges(newEdges, { history });
  });
  // 解组只替换被解组的组：原本选中的非组节点保持选中，成员加入选区
  const nextSelection = new Set(selectedIds);
  for (const id of removedIds) nextSelection.delete(id);
  for (const id of detachedMemberIds) nextSelection.add(id);
  setNodeSelection(nextSelection);
  markDirtyImmediate();
}

/** 组内布局（宫格 / 水平 / 垂直 / 智能），组框按内容收缩到最小包围。 */
export function arrangeGroupLayout(nodeId: string, mode?: CanvasLayoutMode): void {
  const store = useCanvasStore.getState();
  const group = store.nodes.find((n) => n.id === nodeId);
  if (!group || !isGroupNode(group)) return;

  const members = groupMembers(store.nodes, group.id);
  if (members.length === 0) return;

  const { positions, width, height } = arrangeGroup(members, store.edges, mode);

  const newNodes = store.nodes.map((n) => {
    if (n.id === group.id) {
      return { ...n, style: { ...n.style, width, height } };
    }
    const pos = positions.get(n.id);
    if (pos) return { ...n, position: pos };
    return n;
  });

  store.setNodes(newNodes, { history: { kind: "step" } });
  markDirtyImmediate();
}
