/**
 * 文档实体 → React Flow 渲染投影（specs/canvas/canvas-entity-patch-history.md 边界）。
 *
 * 文档 store 只保存规范节点/连线；选中与实测尺寸由运行态仓库持有。
 * 投影只克隆真正携带运行态字段的实体，其余保持文档实体原引用，
 * 使 React Flow 的受控比较（adoptUserNodes）仍能复用未变化的节点实例。
 */
import type { AnyEdge, AnyNode, FlowEdge, FlowNode } from "@/features/canvas/types";
import type { UploadState } from "@/lib/types/canvas";

import type { NodeMeasuredSize } from "../stores/canvas-runtime-store";

interface CachedNodeProjection {
  selected: boolean;
  width: number | null;
  height: number | null;
  previewWidth: number | null;
  previewHeight: number | null;
  projected: FlowNode;
}


const nodeProjectionCache = new WeakMap<AnyNode, CachedNodeProjection>();
const edgeProjectionCache = new WeakMap<AnyEdge, FlowEdge>();

export function projectFlowNodes(
  nodes: readonly AnyNode[],
  selectedNodeIds: ReadonlySet<string>,
  measuredByNodeId: ReadonlyMap<string, NodeMeasuredSize>,
  uploadsByNodeId?: ReadonlyMap<string, UploadState>,
): FlowNode[] {
  return nodes.map((node) => {
    const selected = selectedNodeIds.has(node.id);
    const measured = measuredByNodeId.get(node.id);
    const upload = uploadsByNodeId?.get(node.id);
    const previewSize = upload?.uploading ? upload.previewSize : undefined;
    if (!selected && !measured && !previewSize) return node as FlowNode;
    const width = measured?.width ?? null;
    const height = measured?.height ?? null;
    const previewWidth = previewSize?.width ?? null;
    const previewHeight = previewSize?.height ?? null;
    // 预览尺寸必须同时覆盖投影 measured：React Flow 优先采用 measured，
    // 只改 style 会被旧实测尺寸挡住，直到 ResizeObserver 回写预览尺寸（且可能残留）
    const projectedMeasured = previewSize
      ? { width: previewSize.width, height: previewSize.height }
      : measured;
    const cached = nodeProjectionCache.get(node);
    if (
      cached &&
      cached.selected === selected &&
      cached.width === width &&
      cached.height === height &&
      cached.previewWidth === previewWidth &&
      cached.previewHeight === previewHeight
    ) {
      return cached.projected;
    }
    const projected = {
      ...node,
      ...(previewSize
        ? { style: { ...(node.style ?? {}), width: previewSize.width, height: previewSize.height } }
        : {}),
      ...(selected ? { selected: true } : {}),
      ...(projectedMeasured ? { measured: projectedMeasured } : {}),
    } as FlowNode;
    nodeProjectionCache.set(node, {
      selected,
      width,
      height,
      previewWidth,
      previewHeight,
      projected,
    });
    return projected;
  });
}

export function projectFlowEdges(
  edges: readonly AnyEdge[],
  selectedEdgeIds: ReadonlySet<string>,
): FlowEdge[] {
  return edges.map((edge) => {
    const selected = selectedEdgeIds.has(edge.id);
    if (!selected) return edge as FlowEdge;
    const cached = edgeProjectionCache.get(edge);
    if (cached) return cached;
    const projected = { ...edge, selected: true } as FlowEdge;
    edgeProjectionCache.set(edge, projected);
    return projected;
  });
}
