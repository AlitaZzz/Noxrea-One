/**
 * SSE 握手下发项目快照的解析。
 *
 * 画布文档归 canvas：解析与默认值都在这里，`entities/project` 只接收
 * 投影后的 `ProjectSummary`（投影实现归 entity），不接触 `nodes` / `edges` / `viewport`。
 * 载荷不合法返回 null，调用方按协议错误收敛且不写任何状态。
 */
import { firstImageSrc } from "@leosa/shared/canvas-summary";
import { isFiniteNumber, isNonEmptyString, isRecord } from "@leosa/shared/object";
import { toTimestamp } from "@leosa/shared/time";

import { DEFAULT_SNAP_ENABLED, DEFAULT_VIEWPORT } from "@/lib/constants";
import type { ViewportState } from "@/lib/types/canvas";

import type { AnyEdge, AnyNode, CanvasProject } from "../types";

/**
 * 握手是画布内容的信任边界：服务端 canvasData 是未验证 JSON，
 * 这里的校验必须覆盖下游 `restoreFromProject` 与 React Flow 的硬前置
 * （节点/边的对象形态、唯一 id、视口数值），否则非法快照会在写摘要之后
 * 才抛错，页面停在重连态且无法自愈。
 */
/** 节点最小结构契约：id/type/position/data 是 store 与 React Flow 的硬前置 */
function isCanvasNode(value: unknown): value is AnyNode {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.id) || !isNonEmptyString(value.type)) return false;
  if (!isRecord(value.data) || !isRecord(value.position)) return false;
  if (!isFiniteNumber(value.position.x) || !isFiniteNumber(value.position.y)) return false;
  return value.parentId === undefined || typeof value.parentId === "string";
}

/** 边最小结构契约：React Flow 以 id 关联，source/target 决定渲染端点 */
function isCanvasEdge(value: unknown): value is AnyEdge {
  if (!isRecord(value)) return false;
  return isNonEmptyString(value.id) && isNonEmptyString(value.source) && isNonEmptyString(value.target);
}

/** 数组缺省视为空集合；成员不合法或节点 id 重复返回 null（不在此处预留 id） */
function parseNodes(value: unknown): AnyNode[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  const nodes: AnyNode[] = [];
  for (const item of value) {
    if (!isCanvasNode(item) || ids.has(item.id)) return null;
    ids.add(item.id);
    nodes.push(item);
  }
  return nodes;
}

function parseEdges(value: unknown): AnyEdge[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  const edges: AnyEdge[] = [];
  for (const item of value) {
    if (!isCanvasEdge(item) || ids.has(item.id)) return null;
    ids.add(item.id);
    edges.push(item);
  }
  return edges;
}

/** 解析并校验后的画布文档（握手快照与本地保存记录共用的文档结构）。 */
export interface ParsedCanvasDocument {
  nodes: AnyNode[];
  edges: AnyEdge[];
  viewport: ViewportState;
  minimapVisible: boolean;
  snapEnabled: boolean;
  agentModel?: string;
}

/**
 * 校验并映射画布文档（画布内容的信任边界：服务端 canvasData 与本地保存记录的 document
 * 都是未验证 JSON）。节点/边最小结构或视口数值非法返回 null。
 */
export function parseCanvasDocument(value: unknown): ParsedCanvasDocument | null {
  if (!isRecord(value)) return null;
  const nodes = parseNodes(value.nodes);
  const edges = parseEdges(value.edges);
  if (nodes === null || edges === null) return null;

  let viewport: ViewportState = DEFAULT_VIEWPORT;
  if (value.viewport !== undefined) {
    const raw = value.viewport;
    if (!isRecord(raw)) return null;
    const { x, y, zoom } = raw;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(zoom) || zoom <= 0) return null;
    viewport = { x, y, zoom };
  }

  let minimapVisible = true;
  if (value.minimapVisible !== undefined) {
    if (typeof value.minimapVisible !== "boolean") return null;
    minimapVisible = value.minimapVisible;
  }
  let snapEnabled = DEFAULT_SNAP_ENABLED;
  if (value.snapEnabled !== undefined) {
    if (typeof value.snapEnabled !== "boolean") return null;
    snapEnabled = value.snapEnabled;
  }
  // 保存文档允许用 null 清除 agentModel（见 canvas.save-operations-sync 规则 4）
  let agentModel: string | undefined;
  if (value.agentModel !== undefined && value.agentModel !== null) {
    if (typeof value.agentModel !== "string") return null;
    agentModel = value.agentModel;
  }

  return { nodes, edges, viewport, minimapVisible, snapEnabled, agentModel };
}

/**
 * 校验并映射握手项目快照。非法载荷返回 null（调用方按协议错误处理）。
 * `revision` 缺省折算为 1；类型或取值错误视为非法，避免把脏值写进 revision 账本。
 */
export function parseCanvasProject(payload: unknown): CanvasProject | null {
  if (!isRecord(payload)) return null;
  if (!isNonEmptyString(payload.id) || typeof payload.name !== "string") return null;
  if (typeof payload.updatedAt !== "string") return null;

  let revision = 1;
  if (payload.revision !== undefined) {
    const value = payload.revision;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return null;
    revision = value;
  }
  const coverKey = payload.coverKey;
  if (coverKey !== undefined && coverKey !== null && typeof coverKey !== "string") return null;
  const canvasData = payload.canvasData;
  if (canvasData !== undefined && !isRecord(canvasData)) return null;
  const doc = parseCanvasDocument(canvasData ?? {});
  if (doc === null) return null;

  return {
    id: payload.id,
    name: payload.name,
    revision,
    updatedAt: toTimestamp(payload.updatedAt, Date.now()),
    thumbnail: coverKey ?? firstImageSrc(doc.nodes),
    coverKey: coverKey ?? undefined,
    nodeCount: doc.nodes.length,
    viewport: doc.viewport,
    minimapVisible: doc.minimapVisible,
    snapEnabled: doc.snapEnabled,
    agentModel: doc.agentModel,
    nodes: doc.nodes,
    edges: doc.edges,
  };
}
