/**
 * 画布文档最小结构校验（客户端握手 / 本地记录解析与服务端 operations 写入共用同一信任边界）。
 *
 * 只约束前端渲染与文档加载的硬前置：节点 id/type/position/data、边 id/source/target、
 * 唯一 id、视口数值与顶层字段类型；不限制业务扩展字段，也不校验悬空边等存量语义。
 */
import { isFiniteNumber, isNonEmptyString, isRecord } from "./object";

export interface CanvasDocumentNodeShape {
  id: string;
  type: string;
  data: Record<string, unknown>;
  position: Record<string, unknown> & { x: number; y: number };
  parentId?: string;
  [key: string]: unknown;
}

export interface CanvasDocumentEdgeShape {
  id: string;
  source: string;
  target: string;
  [key: string]: unknown;
}

export interface CanvasDocumentShape {
  nodes?: CanvasDocumentNodeShape[];
  edges?: CanvasDocumentEdgeShape[];
  viewport?: Record<string, unknown> & { x: number; y: number; zoom: number };
  minimapVisible?: boolean;
  snapEnabled?: boolean;
  agentModel?: string | null;
  [key: string]: unknown;
}

function isDocumentNode(value: unknown): value is CanvasDocumentNodeShape {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.id) || !isNonEmptyString(value.type)) return false;
  if (!isRecord(value.data) || !isRecord(value.position)) return false;
  if (!isFiniteNumber(value.position.x) || !isFiniteNumber(value.position.y)) return false;
  return value.parentId === undefined || typeof value.parentId === "string";
}

function isDocumentEdge(value: unknown): value is CanvasDocumentEdgeShape {
  if (!isRecord(value)) return false;
  return isNonEmptyString(value.id) && isNonEmptyString(value.source) && isNonEmptyString(value.target);
}

function hasUniqueItems<T extends { id: string }>(items: unknown[], guard: (item: unknown) => item is T): boolean {
  const ids = new Set<string>();
  for (const item of items) {
    if (!guard(item) || ids.has(item.id)) return false;
    ids.add(item.id);
  }
  return true;
}

/**
 * 判断值是否为可被前端加载的画布文档。
 * 缺省顶层字段与缺省 nodes / edges 视为默认值（与 parseCanvasDocument 一致）。
 */
export function isValidCanvasDocument(value: unknown): value is CanvasDocumentShape {
  if (!isRecord(value)) return false;
  if (value.nodes !== undefined) {
    if (!Array.isArray(value.nodes) || !hasUniqueItems(value.nodes, isDocumentNode)) return false;
  }
  if (value.edges !== undefined) {
    if (!Array.isArray(value.edges) || !hasUniqueItems(value.edges, isDocumentEdge)) return false;
  }
  if (value.viewport !== undefined) {
    if (!isRecord(value.viewport)) return false;
    const { x, y, zoom } = value.viewport;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(zoom) || zoom <= 0) return false;
  }
  if (value.minimapVisible !== undefined && typeof value.minimapVisible !== "boolean") return false;
  if (value.snapEnabled !== undefined && typeof value.snapEnabled !== "boolean") return false;
  if (value.agentModel !== undefined && value.agentModel !== null && typeof value.agentModel !== "string") {
    return false;
  }
  return true;
}
