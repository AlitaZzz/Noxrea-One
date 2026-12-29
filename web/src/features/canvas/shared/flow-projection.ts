/**
 * 文档实体 → React Flow 渲染投影（specs/canvas/canvas-entity-patch-history.md 边界）。
 *
 * 文档 store 只保存规范节点/连线；选中与实测尺寸由运行态仓库持有。
 * 投影只克隆真正携带运行态字段的实体，其余保持文档实体原引用，
 * 使 React Flow 的受控比较（adoptUserNodes）仍能复用未变化的节点实例。
 */
import type { AnyEdge, AnyNode, FlowEdge, FlowNode } from "@/features/canvas/types";

import type { NodeMeasuredSize } from "../stores/canvas-runtime-store";

export function projectFlowNodes(
  nodes: readonly AnyNode[],
  selectedNodeIds: ReadonlySet<string>,
  measuredByNodeId: ReadonlyMap<string, NodeMeasuredSize>,
): FlowNode[] {
  return nodes.map((node) => {
    const selected = selectedNodeIds.has(node.id);
    const measured = measuredByNodeId.get(node.id);
    if (!selected && !measured) return node as FlowNode;
    return {
      ...node,
      ...(selected ? { selected: true } : {}),
      ...(measured ? { measured } : {}),
    } as FlowNode;
  });
}

export function projectFlowEdges(
  edges: readonly AnyEdge[],
  selectedEdgeIds: ReadonlySet<string>,
): FlowEdge[] {
  return edges.map((edge) =>
    selectedEdgeIds.has(edge.id) ? ({ ...edge, selected: true } as FlowEdge) : (edge as FlowEdge),
  );
}
