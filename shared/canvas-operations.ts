/**
 * 画布 operations 同步契约（specs/canvas/canvas-save-operations-sync.md）。
 *
 * 前后端共用：操作类型、顶层字段白名单、请求上限与回执保留期。
 * 服务端 zod schema 与客户端 diff 都以此为准，不各自维护常量。
 */

/** 单次 operations 请求的最大操作条数（客户端按此拆分批次，服务端按此校验）。 */
export const CANVAS_OPERATIONS_MAX_PER_REQUEST = 500;

/** `mutationId` 长度范围。 */
export const CANVAS_MUTATION_ID_MIN_LENGTH = 8;
export const CANVAS_MUTATION_ID_MAX_LENGTH = 128;

/** `set_field` 允许的顶层字段白名单。 */
export const CANVAS_SET_FIELDS = ["viewport", "minimapVisible", "snapEnabled", "agentModel"] as const;
export type CanvasSetField = (typeof CANVAS_SET_FIELDS)[number];

/** 回执保留期与本地待同步批次自动重放有效期（7 天）。 */
export const CANVAS_MUTATION_RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** JSON 值（请求体中的任意 JSON 数据；`undefined` / 函数等非 JSON 值不在值域内）。 */
export type CanvasJsonValue =
  | string
  | number
  | boolean
  | null
  | CanvasJsonValue[]
  | { [key: string]: CanvasJsonValue };

export interface CanvasPatchSetEntry {
  /** 从节点对象根部开始的字段路径（逐段键名，对象逐层下钻，不进入数组；首段不得为 `id`）。 */
  path: string[];
  value: CanvasJsonValue;
}

export type CanvasOperation =
  | { type: "create_node"; node: Record<string, unknown> }
  | { type: "patch_node"; id: string; set?: CanvasPatchSetEntry[]; unset?: string[][] }
  | { type: "remove_node"; id: string }
  | { type: "create_edge"; edge: Record<string, unknown> }
  | { type: "replace_edge"; id: string; edge: Record<string, unknown> }
  | { type: "remove_edge"; id: string }
  | { type: "set_field"; field: CanvasSetField; value: CanvasJsonValue };

export interface CanvasOperationsRequest {
  mutationId: string;
  baseRevision: number;
  /** 编辑权租约令牌（SSE 握手签发；重放时使用当前会话租约）。 */
  lease: number;
  operations: CanvasOperation[];
}

export interface CanvasOperationsResponse {
  revision: number;
  mutationId: string;
}

function isCanvasSetField(value: string): value is CanvasSetField {
  return (CANVAS_SET_FIELDS as readonly string[]).includes(value);
}


// ==================== 操作应用（前后端共用同一语义） ====================

export type CanvasOperationRejectionReason =
  | "canvas.object_missing"
  | "canvas.object_conflict"
  | "canvas.invalid_operation";

export class CanvasOperationRejectedError extends Error {
  constructor(
    readonly reason: CanvasOperationRejectionReason,
    message: string,
  ) {
    super(message);
    this.name = "CanvasOperationRejectedError";
  }
}

/** 路径段黑名单：禁止通过字段路径触碰对象原型链 */
const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(message: string): CanvasOperationRejectedError {
  return new CanvasOperationRejectedError("canvas.invalid_operation", message);
}

function objectMissing(message: string): CanvasOperationRejectedError {
  return new CanvasOperationRejectedError("canvas.object_missing", message);
}

function objectConflict(message: string): CanvasOperationRejectedError {
  return new CanvasOperationRejectedError("canvas.object_conflict", message);
}

function ensureArrayField(doc: Record<string, unknown>, key: "nodes" | "edges"): unknown[] {
  const value = doc[key];
  if (value === undefined) {
    const created: unknown[] = [];
    doc[key] = created;
    return created;
  }
  if (!Array.isArray(value)) throw invalid(`${key} 不是数组`);
  return value;
}

function assertObjectId(value: unknown, kind: "节点" | "连线"): string {
  if (!isPlainObject(value)) throw invalid(`${kind}必须为 JSON 对象`);
  if (typeof value.id !== "string" || value.id.length === 0) throw invalid(`${kind}缺少非空字符串 id`);
  return value.id;
}

function findIndexById(list: unknown[], id: string): number {
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    if (isPlainObject(item) && item.id === id) return index;
  }
  return -1;
}

function assertFieldPath(path: unknown, opName: string): asserts path is string[] {
  if (!Array.isArray(path) || path.length === 0) throw invalid(`${opName} 的 path 必须为非空数组`);
  for (const segment of path) {
    if (typeof segment !== "string" || segment.length === 0) throw invalid(`${opName} 的 path 段必须为非空字符串`);
    if (FORBIDDEN_PATH_SEGMENTS.has(segment)) throw invalid(`${opName} 的 path 含保留字段名`);
  }
  // 节点 id 是对象身份，补丁不得改名或删除（否则可制造重复 / 空标识并破坏连线端点约束）
  if (path[0] === "id") throw invalid(`${opName} 不得修改节点 id`);
}

function applyNodePatch(node: Record<string, unknown>, op: Extract<CanvasOperation, { type: "patch_node" }>): void {
  const setEntries = op.set ?? [];
  const unsetPaths = op.unset ?? [];
  if (setEntries.length === 0 && unsetPaths.length === 0) {
    throw invalid("patch_node 必须至少包含一个 set 或 unset 条目");
  }
  for (const entry of setEntries) {
    if (!isPlainObject(entry)) throw invalid("patch_node.set 条目必须为对象");
    assertFieldPath(entry.path, "patch_node.set");
    if (!Object.prototype.hasOwnProperty.call(entry, "value") || entry.value === undefined) {
      throw invalid("patch_node.set 条目必须包含 value 字段");
    }
    const path = entry.path;
    let current = node;
    for (let index = 0; index < path.length - 1; index += 1) {
      const segment = path[index]!;
      if (!Object.prototype.hasOwnProperty.call(current, segment) || current[segment] === undefined) {
        current[segment] = {};
      } else if (!isPlainObject(current[segment])) {
        throw invalid(`patch_node.set 路径 ${path.join(".")} 穿过非对象值`);
      }
      current = current[segment] as Record<string, unknown>;
    }
    current[path[path.length - 1]!] = entry.value;
  }
  for (const path of unsetPaths) {
    assertFieldPath(path, "patch_node.unset");
    let current = node;
    let reachable = true;
    for (let index = 0; index < path.length - 1; index += 1) {
      const segment = path[index]!;
      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        reachable = false;
        break;
      }
      const next = current[segment];
      if (!isPlainObject(next)) {
        throw invalid(`patch_node.unset 路径 ${path.join(".")} 穿过非对象值`);
      }
      current = next;
    }
    if (reachable) delete current[path[path.length - 1]!];
  }
}

function assertSetFieldValue(field: CanvasSetField, value: unknown): void {
  switch (field) {
    case "viewport": {
      if (!isPlainObject(value)) throw invalid("viewport 必须为对象");
      const { x, y, zoom } = value;
      if (
        typeof x !== "number" ||
        !Number.isFinite(x) ||
        typeof y !== "number" ||
        !Number.isFinite(y) ||
        typeof zoom !== "number" ||
        !Number.isFinite(zoom) ||
        zoom <= 0
      ) {
        throw invalid("viewport 需要有限的 x / y 与 zoom > 0");
      }
      return;
    }
    case "minimapVisible":
    case "snapEnabled":
      if (typeof value !== "boolean") throw invalid(`${field} 必须为布尔值`);
      return;
    case "agentModel":
      if (value !== null && typeof value !== "string") throw invalid("agentModel 必须为字符串或 null");
      return;
  }
}

function validateBatchInvariants(
  nodes: unknown[],
  edges: unknown[],
  removedNodeIds: Set<string>,
  touchedEdgeIds: Set<string>,
): void {
  if (touchedEdgeIds.size > 0) {
    const nodeIds = new Set<string>();
    for (const node of nodes) {
      if (isPlainObject(node) && typeof node.id === "string") nodeIds.add(node.id);
    }
    for (const edge of edges) {
      if (!isPlainObject(edge) || typeof edge.id !== "string" || !touchedEdgeIds.has(edge.id)) continue;
      const { source, target } = edge;
      if (typeof source !== "string" || !nodeIds.has(source)) {
        throw invalid(`连线 ${edge.id} 的起点节点不存在`);
      }
      if (typeof target !== "string" || !nodeIds.has(target)) {
        throw invalid(`连线 ${edge.id} 的终点节点不存在`);
      }
    }
  }
  if (removedNodeIds.size > 0) {
    for (const edge of edges) {
      if (!isPlainObject(edge)) continue;
      const { source, target } = edge;
      if (
        (typeof source === "string" && removedNodeIds.has(source)) ||
        (typeof target === "string" && removedNodeIds.has(target))
      ) {
        throw invalid(`仍有连线引用被删除的节点（连线 ${String(edge.id)}）`);
      }
    }
  }
}

/**
 * 按数组顺序把 operations 应用到画布文档并返回同一对象（原地修改，调用方负责克隆/事务回滚）。
 * 失败（对象缺失 / 已存在 / 非法操作 / 本批引入的边约束不满足）抛 `CanvasOperationRejectedError`。
 * 服务端写事务与客户端「已确认基线 + operations → 快照」共用这一实现，保证语义一致。
 */
export function applyCanvasOperations(
  document: Record<string, unknown>,
  operations: readonly CanvasOperation[],
): Record<string, unknown> {
  const nodes = ensureArrayField(document, "nodes");
  const edges = ensureArrayField(document, "edges");
  const removedNodeIds = new Set<string>();
  /** 本批新增或被替换的边：应用后必须满足端点存在于节点集合 */
  const touchedEdgeIds = new Set<string>();

  for (const op of operations) {
    if (!isPlainObject(op)) throw invalid("operation 必须为对象");
    switch (op.type) {
      case "create_node": {
        const id = assertObjectId(op.node, "节点");
        if (findIndexById(nodes, id) !== -1) throw objectConflict(`节点 ${id} 已存在`);
        nodes.push(op.node);
        // 同一批先删后建同一 id：以最终文档为准，不再视作「已删除的节点」
        removedNodeIds.delete(id);
        break;
      }
      case "patch_node": {
        const index = findIndexById(nodes, op.id);
        if (index === -1) throw objectMissing(`节点 ${op.id} 不存在`);
        const node = nodes[index];
        if (!isPlainObject(node)) throw invalid(`节点 ${op.id} 不是对象`);
        applyNodePatch(node, op);
        break;
      }
      case "remove_node": {
        const index = findIndexById(nodes, op.id);
        if (index === -1) throw objectMissing(`节点 ${op.id} 不存在`);
        nodes.splice(index, 1);
        removedNodeIds.add(op.id);
        break;
      }
      case "create_edge": {
        const id = assertObjectId(op.edge, "连线");
        if (findIndexById(edges, id) !== -1) throw objectConflict(`连线 ${id} 已存在`);
        edges.push(op.edge);
        touchedEdgeIds.add(id);
        break;
      }
      case "replace_edge": {
        const index = findIndexById(edges, op.id);
        if (index === -1) throw objectMissing(`连线 ${op.id} 不存在`);
        const edgeId = assertObjectId(op.edge, "连线");
        if (edgeId !== op.id) throw invalid("replace_edge 的 edge.id 必须等于 id");
        edges[index] = op.edge;
        touchedEdgeIds.add(op.id);
        break;
      }
      case "remove_edge": {
        const index = findIndexById(edges, op.id);
        if (index === -1) throw objectMissing(`连线 ${op.id} 不存在`);
        edges.splice(index, 1);
        break;
      }
      case "set_field": {
        if (typeof op.field !== "string" || !isCanvasSetField(op.field)) {
          throw invalid(`未知顶层字段 ${String(op.field)}`);
        }
        assertSetFieldValue(op.field, op.value);
        document[op.field] = op.value;
        break;
      }
      default:
        throw invalid("未知操作类型");
    }
  }

  validateBatchInvariants(nodes, edges, removedNodeIds, touchedEdgeIds);
  return document;
}
