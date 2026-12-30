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

/**
 * 顶层字段的规范化默认值（客户端解析 / 保存基线与服务端写入共用同一口径）。
 * 服务端历史数据可能缺少这些键（如新建项目存 `{}`），写入收敛前必须补齐，
 * 否则客户端按默认值生成的 `set_field.before` 会与「键不存在」误判冲突。
 */
export const CANVAS_DOCUMENT_DEFAULTS = {
  viewport: { x: 0, y: 0, zoom: 1 },
  minimapVisible: true,
  snapEnabled: true,
  agentModel: null,
} as const;

/** 原地补齐顶层默认字段（viewport 每次写入新对象，避免共享引用被调用方修改）。 */
export function materializeCanvasDocumentDefaults(document: Record<string, unknown>): void {
  if (document.viewport === undefined) {
    document.viewport = { ...CANVAS_DOCUMENT_DEFAULTS.viewport };
  }
  if (document.minimapVisible === undefined) {
    document.minimapVisible = CANVAS_DOCUMENT_DEFAULTS.minimapVisible;
  }
  if (document.snapEnabled === undefined) {
    document.snapEnabled = CANVAS_DOCUMENT_DEFAULTS.snapEnabled;
  }
  if (document.agentModel === undefined) {
    document.agentModel = CANVAS_DOCUMENT_DEFAULTS.agentModel;
  }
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


// ==================== 节点连接能力 / 分组规范（共享唯一口径） ====================

export const CANVAS_NODE_TYPES = {
  TEXT: "text-node",
  IMAGE: "image-node",
  VIDEO: "video-node",
  AUDIO: "audio-node",
  DIRECTOR: "director-node",
  GROUP: "group-node",
  TIMELINE: "timeline-node",
} as const;

export type CanvasNodeType = (typeof CANVAS_NODE_TYPES)[keyof typeof CANVAS_NODE_TYPES];

/** 节点能否作为连线目标（与前端节点组件输入轨渲染共用同一能力口径）。 */
export function acceptsCanvasNodeInput(type: string | undefined, source: string | undefined): boolean {
  // 时间线不参与连线；导演台仅输出（无输入轨）；组不承载连线（批量轨道绕过边系统）
  if (
    type === CANVAS_NODE_TYPES.TIMELINE ||
    type === CANVAS_NODE_TYPES.DIRECTOR ||
    type === CANVAS_NODE_TYPES.GROUP
  ) {
    return false;
  }
  if (type !== CANVAS_NODE_TYPES.IMAGE && type !== CANVAS_NODE_TYPES.VIDEO) return true;
  return source !== "upload";
}

/** 节点能否作为连线起点（时间线 / 组不参与连线）。 */
export function acceptsCanvasNodeOutput(type: string | undefined): boolean {
  return type !== CANVAS_NODE_TYPES.TIMELINE && type !== CANVAS_NODE_TYPES.GROUP;
}

export function isCanvasGroupNode(node: { type?: string }): boolean {
  return node.type === CANVAS_NODE_TYPES.GROUP;
}

function canvasMemberParentId(node: { type?: string; parentId?: string }): string | undefined {
  return isCanvasGroupNode(node) ? undefined : node.parentId;
}

/** 空组即删：移除没有任何成员的组节点（无空组时原引用返回）。 */
export function pruneCanvasEmptyGroups<T extends { id: string; type?: string; parentId?: string }>(nodes: T[]): T[] {
  const membered = new Set<string>();
  for (const node of nodes) {
    const parentId = canvasMemberParentId(node);
    if (parentId) membered.add(parentId);
  }
  const isPopulated = (node: T) => !isCanvasGroupNode(node) || membered.has(node.id);
  if (nodes.every(isPopulated)) return nodes;
  return nodes.filter(isPopulated);
}

/** 组节点先于成员排序（顺序已合法时原引用返回）。 */
export function orderCanvasGroupsBeforeMembers<T extends { id: string; type?: string; parentId?: string }>(nodes: T[]): T[] {
  const indexById = new Map(nodes.map((node, index) => [node.id, index] as const));
  const ordered = nodes.every((node, index) => {
    const parentId = canvasMemberParentId(node);
    if (parentId === undefined) return true;
    const parentIndex = indexById.get(parentId);
    return parentIndex === undefined || !isCanvasGroupNode(nodes[parentIndex]!) || parentIndex < index;
  });
  if (ordered) return nodes;
  return [...nodes.filter(isCanvasGroupNode), ...nodes.filter((node) => !isCanvasGroupNode(node))];
}

/** 边能力清洗：剔除源 / 目标节点存在但对应侧不具备连接能力的边。 */
export function pruneCanvasEdgesToCapability<
  N extends { id: string; type?: string; data?: unknown },
  E extends { source: string; target: string },
>(nodes: readonly N[], edges: readonly E[]): E[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
  return edges.filter((edge) => {
    const source = nodeById.get(edge.source);
    if (source && !acceptsCanvasNodeOutput(source.type)) return false;
    const target = nodeById.get(edge.target);
    if (!target) return true;
    const sourceName = (target.data as { source?: string } | undefined)?.source;
    return acceptsCanvasNodeInput(target.type, sourceName);
  });
}

// ==================== 规范文档归一化（客户端 / 服务端唯一实现） ====================

const NODE_RUNTIME_KEYS = [
  "selected",
  "dragging",
  "resizing",
  "measured",
  "positionAbsolute",
  "className",
] as const;
const EDGE_RUNTIME_KEYS = ["selected", "style", "markerEnd", "className"] as const;

function stripKeys(raw: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  let copy: Record<string, unknown> | null = null;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    if (!copy) copy = { ...raw };
    delete copy[key];
  }
  return copy ?? raw;
}

function stripNodeRuntime(raw: Record<string, unknown>): Record<string, unknown> {
  let stripped = stripKeys(raw, NODE_RUNTIME_KEYS);
  const data = stripped.data;
  if (isRecord(data) && Object.prototype.hasOwnProperty.call(data, "upload")) {
    const { upload: _upload, ...cleanData } = data;
    stripped = { ...stripped, data: cleanData };
  }
  const style = stripped.style;
  if (isRecord(style) && Object.prototype.hasOwnProperty.call(style, "transition")) {
    const { transition: _transition, ...cleanStyle } = style;
    stripped = { ...stripped, style: cleanStyle };
  }
  return stripped;
}

function stripEdgeRuntime(raw: Record<string, unknown>): Record<string, unknown> {
  return stripKeys(raw, EDGE_RUNTIME_KEYS);
}

/**
 * 把画布文档归一化为唯一规范形态（不校验结构，调用方按需先做 isValidCanvasDocument）：
 * - 顶层字段固定为 nodes / edges / viewport / minimapVisible / snapEnabled / agentModel；
 * - 剥离节点 / 边运行态字段与 data.upload；丢弃未解决上传占位及其连线；
 * - 空组清理、组先于成员排序、边能力清洗；
 * - JSON 值语义（丢弃 undefined）。
 */
export function canonicalizeCanvasDocumentValue(value: Record<string, unknown>): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  const rawNodes = (Array.isArray(cloned.nodes) ? cloned.nodes : []).filter(isRecord);
  const rawEdges = (Array.isArray(cloned.edges) ? cloned.edges : []).filter(isRecord);

  const removedUploadIds = new Set<string>();
  for (const raw of rawNodes) {
    if (!isRecord(raw.data)) continue;
    const upload = raw.data.upload;
    const src = raw.data.src;
    const hasSrc = typeof src === "string" && src.length > 0;
    if (upload !== undefined && upload !== null && !hasSrc && typeof raw.id === "string") {
      removedUploadIds.add(raw.id);
    }
  }

  const strippedNodes = rawNodes
    .filter((raw) => !(typeof raw.id === "string" && removedUploadIds.has(raw.id)))
    .map(stripNodeRuntime);
  const groupIds = new Set(
    strippedNodes
      .filter((raw) => raw.type === CANVAS_NODE_TYPES.GROUP && typeof raw.id === "string")
      .map((raw) => raw.id as string),
  );
  const normalizedNodes = strippedNodes.map((raw) => {
    if (raw.type === CANVAS_NODE_TYPES.GROUP) {
      if (!Object.prototype.hasOwnProperty.call(raw, "parentId")) return raw;
      const { parentId: _parentId, ...rest } = raw;
      return rest;
    }
    if (typeof raw.parentId === "string" && !groupIds.has(raw.parentId)) {
      const { parentId: _parentId, ...rest } = raw;
      return rest;
    }
    return raw;
  });
  const nodeCandidates = normalizedNodes.map((raw) => ({
    id: typeof raw.id === "string" ? raw.id : "",
    type: typeof raw.type === "string" ? raw.type : undefined,
    parentId: typeof raw.parentId === "string" ? raw.parentId : undefined,
    raw,
  }));
  const prunedNodes = pruneCanvasEmptyGroups(nodeCandidates);
  const keptNodeIds = new Set(prunedNodes.map((entry) => entry.id));
  const removedNodeIds = new Set(removedUploadIds);
  for (const entry of nodeCandidates) {
    if (entry.id && !keptNodeIds.has(entry.id)) removedNodeIds.add(entry.id);
  }
  const nodes = orderCanvasGroupsBeforeMembers(prunedNodes).map((entry) => entry.raw);

  const strippedEdges = rawEdges
    .filter(
      (raw) =>
        !removedNodeIds.has(raw.source as string) && !removedNodeIds.has(raw.target as string),
    )
    .map(stripEdgeRuntime);
  const edges = pruneCanvasEdgesToCapability(
    nodes.map((raw) => ({
      id: typeof raw.id === "string" ? raw.id : "",
      type: typeof raw.type === "string" ? raw.type : undefined,
      data: raw.data,
    })),
    strippedEdges.map((raw) => ({
      source: raw.source as string,
      target: raw.target as string,
      raw,
    })),
  ).map((entry) => entry.raw);

  const rawViewport = isRecord(cloned.viewport) ? cloned.viewport : null;
  const viewport = rawViewport &&
    isFiniteNumber(rawViewport.x) &&
    isFiniteNumber(rawViewport.y) &&
    isFiniteNumber(rawViewport.zoom) &&
    rawViewport.zoom > 0
    ? { x: rawViewport.x, y: rawViewport.y, zoom: rawViewport.zoom }
    : { ...CANVAS_DOCUMENT_DEFAULTS.viewport };
  return {
    nodes,
    edges,
    viewport,
    minimapVisible: cloned.minimapVisible !== false,
    snapEnabled: typeof cloned.snapEnabled === "boolean"
      ? cloned.snapEnabled
      : CANVAS_DOCUMENT_DEFAULTS.snapEnabled,
    agentModel: typeof cloned.agentModel === "string"
      ? cloned.agentModel
      : CANVAS_DOCUMENT_DEFAULTS.agentModel,
  };
}

/** 校验并归一化画布文档；非法文档返回 null。 */
export function canonicalizeCanvasDocument(value: unknown): Record<string, unknown> | null {
  if (!isValidCanvasDocument(value)) return null;
  return canonicalizeCanvasDocumentValue(value);
}
