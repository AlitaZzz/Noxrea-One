/**
 * 自定义工具栏的上下文分区（specs/canvas/canvas-node-tool-registry.md 规则 3.4）。
 *
 * 节点工具条按节点类型分区（每个类型独立偏好）；多选工具条按主按钮 / 更多分区；
 * 右键菜单按画布 / 节点分区；画布控制条单分区。只返回可自定义 placement。
 */
import {
  type CanvasSurface,
  type CanvasToolPlacement,
  placementPartition,
  toolbarScope,
} from "./command-definition";
import { getNodeLabelKey, listNodeDefinitions } from "./node-registry";
import { getPlacementsForSurface } from "./tool-registry";

export interface CustomizerContext {
  id: string;
  label: string;
  scope: string;
  placements: CanvasToolPlacement[];
}

type Translate = (key: string) => string;

function customizablePlacements(surface: CanvasSurface): CanvasToolPlacement[] {
  return getPlacementsForSurface(surface).filter((placement) => placement.customizable !== false);
}

export function getCustomizerContexts(surface: CanvasSurface, t: Translate): CustomizerContext[] {
  const all = customizablePlacements(surface);
  switch (surface) {
    case "node-toolbar": {
      const present = new Set(all.map((placement) => placement.nodeType));
      const order = listNodeDefinitions()
        .map((definition) => definition.type)
        .filter((type) => present.has(type));
      return order.map((nodeType) => ({
        id: nodeType,
        label: t(getNodeLabelKey(nodeType) || nodeType),
        scope: toolbarScope(surface, nodeType),
        placements: all.filter((placement) => placement.nodeType === nodeType),
      }));
    }
    case "selection-toolbar":
      return (["primary", "more"] as const)
        .map((partition) => ({
          id: partition,
          label: t(`canvas.toolbar.partition.${partition}`),
          scope: toolbarScope(surface, partition),
          placements: all.filter((placement) => placementPartition(surface, placement) === partition),
        }))
        .filter((context) => context.placements.length > 0);
    case "context-menu":
      return (["canvas", "node"] as const)
        .map((partition) => ({
          id: partition,
          label: t(`canvas.toolbar.partition.${partition}`),
          scope: toolbarScope(surface, partition),
          placements: all.filter((placement) => placement.scope === partition),
        }))
        .filter((context) => context.placements.length > 0);
    case "canvas-controls":
      return [
        {
          id: "all",
          label: "",
          scope: toolbarScope(surface, "all"),
          placements: all,
        },
      ];
  }
}
