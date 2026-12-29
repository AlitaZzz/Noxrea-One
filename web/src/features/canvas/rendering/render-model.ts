/**
 * 画布内容 LOD / 渲染预算 / 连线投影纯模型
 * （specs/canvas/canvas-progressive-node-mounting.md 规则 2、3、5）。
 */
import type { Edge } from "@xyflow/react";

import { getNodeRenderProfile } from "@/features/canvas/registry/node-registry";
import { buildNodeIndex, nodeAbsolutePosition } from "@/features/canvas/shared/group-bounds";
import { measureNode } from "@/features/canvas/shared/node-size";
import type { AnyNode } from "@/features/canvas/types";

export type NodeRenderLevel = "full" | "preview" | "shell";

export interface ViewportLike {
  x: number;
  y: number;
  zoom: number;
}

export interface RenderBudget {
  previewBudget: number;
  fullBudget: number;
}

export const OVERVIEW_ENTER_ZOOM = 0.23;
export const OVERVIEW_EXIT_ZOOM = 0.27;
export const UPGRADE_MARGIN_PX = 192;
export const RETAIN_MARGIN_PX = 384;
export const EDGE_MARGIN_PX = 128;
export const EDGE_BUDGET = 5000;
export const DEFAULT_BUDGET: RenderBudget = { previewBudget: 420, fullBudget: 720 };

export interface NodeGeometry {
  id: string;
  type: string;
  /** 绝对世界坐标（成员节点已换算父组原点） */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NodeScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface RenderPlanInput {
  nodes: readonly AnyNode[];
  viewport: ViewportLike;
  viewportWidth: number;
  viewportHeight: number;
  forcedIds: ReadonlySet<string>;
  prevLevels?: ReadonlyMap<string, NodeRenderLevel>;
  overview: boolean;
  budget?: RenderBudget;
}

export interface RenderPriorityItem {
  id: string;
  level: Exclude<NodeRenderLevel, "shell">;
  cost: number;
  distance: number;
}

export interface RenderPlan {
  levels: Map<string, NodeRenderLevel>;
  /** 待渐进升级项（非强制、距视口中心由近到远） */
  priorities: RenderPriorityItem[];
}

export function nextOverviewState(previous: boolean, zoom: number): boolean {
  if (zoom < OVERVIEW_ENTER_ZOOM) return true;
  if (zoom > OVERVIEW_EXIT_ZOOM) return false;
  return previous;
}

export function computeNodeGeometries(nodes: readonly AnyNode[]): Map<string, NodeGeometry> {
  const map = new Map<string, NodeGeometry>();
  const index = buildNodeIndex(nodes as AnyNode[]);
  for (const node of nodes) {
    const abs = nodeAbsolutePosition(node, index);
    const size = measureNode(node);
    map.set(node.id, {
      id: node.id,
      type: node.type ?? "",
      x: abs.x,
      y: abs.y,
      width: size.width,
      height: size.height,
    });
  }
  return map;
}

function screenRectOf(node: NodeGeometry, viewport: ViewportLike): NodeScreenRect {
  return {
    left: node.x * viewport.zoom + viewport.x,
    top: node.y * viewport.zoom + viewport.y,
    right: (node.x + node.width) * viewport.zoom + viewport.x,
    bottom: (node.y + node.height) * viewport.zoom + viewport.y,
  };
}

function intersectsZone(
  rect: NodeScreenRect,
  viewportWidth: number,
  viewportHeight: number,
  margin: number,
): boolean {
  return (
    rect.right > -margin &&
    rect.bottom > -margin &&
    rect.left < viewportWidth + margin &&
    rect.top < viewportHeight + margin
  );
}

function distanceToViewportCenter(
  rect: NodeScreenRect,
  viewportWidth: number,
  viewportHeight: number,
): number {
  const cx = (rect.left + rect.right) / 2;
  const cy = (rect.top + rect.bottom) / 2;
  return Math.hypot(cx - viewportWidth / 2, cy - viewportHeight / 2);
}

/** 仅按成本权重估算单节点（供调度器计算批成本）。 */
export function nodeLevelCost(type: string, level: Exclude<NodeRenderLevel, "shell">): number {
  const profile = getNodeRenderProfile(type);
  if (!profile) return 1;
  return level === "full" ? profile.fullWeight : profile.previewWeight;
}

export function computeRenderPlan(input: RenderPlanInput): RenderPlan {
  const levels = new Map<string, NodeRenderLevel>();
  const priorities: RenderPriorityItem[] = [];
  const { nodes, viewport, viewportWidth, viewportHeight, forcedIds, prevLevels, overview } = input;
  const budget = input.budget ?? DEFAULT_BUDGET;

  // 视口尺寸未就绪（首帧 / jsdom）时不降级：全部按完整内容渲染
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    for (const node of nodes) levels.set(node.id, "full");
    return { levels, priorities };
  }

  const geometries = computeNodeGeometries(nodes);
  const upgrade: { geometry: NodeGeometry; rect: NodeScreenRect; distance: number }[] = [];
  const retain: { geometry: NodeGeometry; rect: NodeScreenRect; distance: number }[] = [];
  let previewUnits = 0;
  let fullUnits = 0;

  for (const node of nodes) {
    const geometry = geometries.get(node.id);
    if (!geometry) continue;
    const profile = getNodeRenderProfile(geometry.type);
    const forced = forcedIds.has(node.id);
    const alwaysFull = Boolean(profile && profile.previewKey === null && !profile.supportsShell);
    const rect = screenRectOf(geometry, viewport);
    const distance = distanceToViewportCenter(rect, viewportWidth, viewportHeight);

    if (forced || alwaysFull) {
      levels.set(node.id, "full");
      continue;
    }
    if (!intersectsZone(rect, viewportWidth, viewportHeight, RETAIN_MARGIN_PX)) {
      levels.set(node.id, "shell");
      continue;
    }
    if (intersectsZone(rect, viewportWidth, viewportHeight, UPGRADE_MARGIN_PX)) {
      upgrade.push({ geometry, rect, distance });
    } else {
      retain.push({ geometry, rect, distance });
    }
  }

  upgrade.sort((a, b) => a.distance - b.distance || a.geometry.id.localeCompare(b.geometry.id));
  const previewWeight = (type: string) => nodeLevelCost(type, "preview");
  const fullWeight = (type: string) => nodeLevelCost(type, "full");

  for (const item of upgrade) {
    const { geometry } = item;
    const profile = getNodeRenderProfile(geometry.type);
    const prev = prevLevels?.get(geometry.id);
    const supportsPreview = Boolean(profile?.previewKey);
    const supportsShell = profile?.supportsShell ?? true;

    const fullCost = fullWeight(geometry.type);
    const previewCost = previewWeight(geometry.type);
    if (!overview && fullUnits + fullCost <= budget.fullBudget) {
      levels.set(geometry.id, "full");
      fullUnits += fullCost;
      if (prev !== "full") {
        priorities.push({ id: geometry.id, level: "full", cost: fullCost, distance: item.distance });
      }
      continue;
    }
    if (supportsPreview && previewUnits + previewCost <= budget.previewBudget) {
      levels.set(geometry.id, "preview");
      previewUnits += previewCost;
      if (prev !== "preview" && prev !== "full") {
        priorities.push({ id: geometry.id, level: "preview", cost: previewCost, distance: item.distance });
      }
      continue;
    }
    levels.set(geometry.id, supportsShell ? "shell" : "full");
  }

  // 视口外保留区：维持上一帧非 shell 层级；之前为 shell 的按 preview 预算预热
  retain.sort((a, b) => a.distance - b.distance || a.geometry.id.localeCompare(b.geometry.id));
  for (const item of retain) {
    const { geometry } = item;
    const profile = getNodeRenderProfile(geometry.type);
    const prev = prevLevels?.get(geometry.id);
    if (prev && prev !== "shell") {
      levels.set(geometry.id, prev);
      continue;
    }
    const previewCost = previewWeight(geometry.type);
    if (profile?.previewKey && previewUnits + previewCost <= budget.previewBudget) {
      levels.set(geometry.id, "preview");
      previewUnits += previewCost;
      priorities.push({ id: geometry.id, level: "preview", cost: previewCost, distance: item.distance });
    } else {
      levels.set(geometry.id, profile?.supportsShell === false ? "full" : "shell");
    }
  }

  return { levels, priorities };
}

export interface EdgeProjectionInput {
  edges: readonly Edge[];
  nodes: readonly AnyNode[];
  viewport: ViewportLike;
  viewportWidth: number;
  viewportHeight: number;
  forcedNodeIds?: ReadonlySet<string>;
  selectedEdgeIds?: ReadonlySet<string>;
  edgeMargin?: number;
  edgeBudget?: number;
}

/**
 * 连线视口 + 预算投影：仅返回视口外扩边距内相交、或端点属于强制集的边；
 * 超出预算时优先保留选中 / 近视口中心边。保持原 edges 顺序。
 */
export function projectVisibleEdges(input: EdgeProjectionInput): Edge[] {
  const {
    edges,
    nodes,
    viewport,
    viewportWidth,
    viewportHeight,
    forcedNodeIds,
    selectedEdgeIds,
    edgeMargin = EDGE_MARGIN_PX,
    edgeBudget = EDGE_BUDGET,
  } = input;
  if (viewportWidth <= 0 || viewportHeight <= 0) return [...edges];

  const geometries = computeNodeGeometries(nodes);
  const vLeft = -edgeMargin;
  const vTop = -edgeMargin;
  const vRight = viewportWidth + edgeMargin;
  const vBottom = viewportHeight + edgeMargin;
  const centerX = viewportWidth / 2;
  const centerY = viewportHeight / 2;

  const candidates: { edge: Edge; distance: number; priority: number }[] = [];
  for (const edge of edges) {
    const source = geometries.get(edge.source);
    const target = geometries.get(edge.target);
    if (!source && !target) continue;
    const rects: NodeScreenRect[] = [];
    for (const node of [source, target]) {
      if (node) rects.push(screenRectOf(node, viewport));
    }
    const left = Math.min(...rects.map((rect) => rect.left));
    const top = Math.min(...rects.map((rect) => rect.top));
    const right = Math.max(...rects.map((rect) => rect.right));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    const intersects = right >= vLeft && left <= vRight && bottom >= vTop && top <= vBottom;
    const endpointForced =
      Boolean(forcedNodeIds?.has(edge.source)) || Boolean(forcedNodeIds?.has(edge.target));
    const selected = Boolean(selectedEdgeIds?.has(edge.id));
    if (!intersects && !endpointForced && !selected) continue;
    candidates.push({
      edge,
      priority: selected ? 0 : endpointForced ? 1 : 2,
      distance: Math.hypot((left + right) / 2 - centerX, (top + bottom) / 2 - centerY),
    });
  }
  candidates.sort((a, b) => a.priority - b.priority || a.distance - b.distance);
  const kept = new Set<string>();
  for (const item of candidates.slice(0, edgeBudget)) kept.add(item.edge.id);
  return edges.filter((edge) => kept.has(edge.id));
}
