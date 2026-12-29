/**
 * 画布选中态写入（运行态仓库）。
 *
 * 选中态不属于项目文档：文档 store 只保存规范节点/连线，选中集合由
 * canvas-runtime-store 持有，并在 CanvasSurface 投影为 React Flow 节点的
 * `selected` 字段。所有选中入口统一经本模块，无变化时不写状态。
 */
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";

export function setNodeSelection(ids: Iterable<string>): void {
  useCanvasRuntimeStore.getState().setSelectedNodeIds(ids);
}

export function applyNodeSelection(
  nodeIds: readonly string[],
  isSelected: (id: string) => boolean,
): boolean {
  return useCanvasRuntimeStore.getState().applyNodeSelection(nodeIds, isSelected);
}

export function clearSelectionState(): void {
  useCanvasRuntimeStore.getState().clearSelection();
}
