/**
 * 画布内容 LOD / 渲染预算 / 连线投影纯模型
 * （specs/canvas/canvas-progressive-node-mounting.md 规则 2、3、5）。
 */
import type { Edge } from "@xyflow/react";

import { getNodeRenderProfile } from "@/features/canvas/registry/node-registry";
import { buildNodeIndex, nodeAbsolutePosition } from "@/features/canvas/shared/group-bounds";
import { measureNode } from "@/features/canvas/shared/node-size";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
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
  /** 手势期关闭保留区预热：保留区节点只落 shell（不能 shell 的类型保持 full） */
  allowRetainPreview?: boolean;
  /** 手势期预览分配：已 full 节点保持 full 且不占用 previewBudget，只给 shell→preview 分配 */
  gesturePreviewOnly?: boolean;
}

export interface RenderNodeMeta {
  distance: number;
  insideViewport: boolean;
  prevRank: number;
}

export interface RenderPlan {
  levels: Map<string, NodeRenderLevel>;
  /** 每个节点的几何排序元数据（升级 / 降级队列共用） */
  meta: Map<string, RenderNodeMeta>;
}

export function nextOverviewState(previous: boolean, zoom: number): boolean {
  if (zoom < OVERVIEW_ENTER_ZOOM) return true;
  if (zoom > OVERVIEW_EXIT_ZOOM) return false;
  return previous;
}

const geometryCacheByNodes = new WeakMap<
  readonly AnyNode[],
  {
    measured: ReadonlyMap<string, { width: number; height: number }>;
    uploads: ReadonlyMap<string, { uploading: boolean; previewSize?: { width: number; height: number } }>;
    map: Map<string, NodeGeometry>;
  }
>();

/**
 * 节点几何索引按文档 nodes 引用 + 运行态实测表引用缓存：视口平移 / 缩放帧复用同一份
 * 索引，避免每帧重建 buildNodeIndex 与逐节点读取 store；WeakMap 随 nodes 数组释放，
 * 不长期持有已离开的画布文档。
 */
function getNodeGeometries(nodes: readonly AnyNode[]): Map<string, NodeGeometry> {
  const runtime = useCanvasRuntimeStore.getState();
  const measured = runtime.measuredByNodeId;
  const uploads = runtime.uploadsByNodeId;
  const cached = geometryCacheByNodes.get(nodes);
  if (cached && cached.measured === measured && cached.uploads === uploads) return cached.map;
  const map = new Map<string, NodeGeometry>();
  const index = buildNodeIndex(nodes as AnyNode[]);
  for (const node of nodes) {
    const abs = nodeAbsolutePosition(node, index);
    const upload = uploads.get(node.id);
    // 上传预览尺寸与 React Flow 投影同口径：预览期几何 / 边投影 / 视口裁剪均以预览尺寸为准
    const previewSize = upload?.uploading ? upload.previewSize : undefined;
    const size = previewSize ?? measureNode(node, measured);
    map.set(node.id, {
      id: node.id,
      type: node.type ?? "",
      x: abs.x,
      y: abs.y,
      width: size.width,
      height: size.height,
    });
  }
  geometryCacheByNodes.set(nodes, { measured, uploads, map });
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
  const meta = new Map<string, RenderNodeMeta>();
  const { nodes, viewport, viewportWidth, viewportHeight, forcedIds, prevLevels, overview } = input;
  const budget = input.budget ?? DEFAULT_BUDGET;

  // 视口尺寸未就绪（首帧 / jsdom）时不降级：全部按完整内容渲染
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    for (const node of nodes) levels.set(node.id, "full");
    return { levels, meta };
  }

  const geometries = getNodeGeometries(nodes);
  const upgrade: {
    geometry: NodeGeometry;
    distance: number;
    insideViewport: boolean;
    prevRank: number;
  }[] = [];
  const retain: { geometry: NodeGeometry; distance: number }[] = [];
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
    const insideViewport = intersectsZone(rect, viewportWidth, viewportHeight, 0);
    const prev = prevLevels?.get(node.id);
    // 视口内优先、保留已有非 shell 层级优先，减少预算边界处反复卸载重挂
    const prevRank = prev === "full" ? 0 : prev === "preview" ? 1 : 2;
    meta.set(node.id, { distance, insideViewport, prevRank });

    if (forced || alwaysFull) {
      levels.set(node.id, "full");
      continue;
    }
    if (!intersectsZone(rect, viewportWidth, viewportHeight, RETAIN_MARGIN_PX)) {
      levels.set(node.id, "shell");
      continue;
    }
    if (intersectsZone(rect, viewportWidth, viewportHeight, UPGRADE_MARGIN_PX)) {
      upgrade.push({ geometry, distance, insideViewport, prevRank });
    } else {
      retain.push({ geometry, distance });
    }
  }
  upgrade.sort(
    (a, b) =>
      Number(b.insideViewport) - Number(a.insideViewport) ||
      a.distance - b.distance ||
      a.prevRank - b.prevRank ||
      a.geometry.id.localeCompare(b.geometry.id),
  );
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
    // 手势预览分配：已 full 节点保持 full 且不占 previewBudget，避免满屏 full 挤掉新 preview
    if (input.gesturePreviewOnly && prev === "full") {
      levels.set(geometry.id, "full");
      continue;
    }
    if (!overview && fullUnits + fullCost <= budget.fullBudget) {
      levels.set(geometry.id, "full");
      fullUnits += fullCost;
      continue;
    }
    if (supportsPreview && previewUnits + previewCost <= budget.previewBudget) {
      levels.set(geometry.id, "preview");
      previewUnits += previewCost;
      continue;
    }
    levels.set(geometry.id, supportsShell ? "shell" : "full");
  }

  // 视口外保留区：预算约束与视口内共用同一份总量；保留区只允许 preview（不保持 / 升级 full）
  retain.sort((a, b) => a.distance - b.distance || a.geometry.id.localeCompare(b.geometry.id));
  for (const item of retain) {
    const { geometry } = item;
    const profile = getNodeRenderProfile(geometry.type);
    const supportsPreview = Boolean(profile?.previewKey);
    const supportsShell = profile?.supportsShell ?? true;
    const previewCost = previewWeight(geometry.type);
    if (input.allowRetainPreview !== false && supportsPreview && previewUnits + previewCost <= budget.previewBudget) {
      levels.set(geometry.id, "preview");
      previewUnits += previewCost;
      continue;
    }
    levels.set(geometry.id, supportsShell ? "shell" : "full");
  }

  return { levels, meta };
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

  const geometries = getNodeGeometries(nodes);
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
    const insideViewport = right >= 0 && left <= viewportWidth && bottom >= 0 && top <= viewportHeight;
    candidates.push({
      edge,
      priority: selected ? 0 : endpointForced ? 1 : insideViewport ? 2 : 3,
      distance: Math.hypot((left + right) / 2 - centerX, (top + bottom) / 2 - centerY),
    });
  }
  candidates.sort((a, b) => a.priority - b.priority || a.distance - b.distance);
  const kept = new Set<string>();
  for (const item of candidates.slice(0, edgeBudget)) kept.add(item.edge.id);
  return edges.filter((edge) => kept.has(edge.id));
}
