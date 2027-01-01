/**
 * 画布文档补丁操作同步契约（specs/canvas/canvas-agent-architecture.md 规则 4.6 / 4.7）。
 *
 * 前后端共用：目标值文档补丁操作、顶层字段白名单、请求上限、回执保留期与
 * 幂等应用语义；旧 shared/canvas-operations.ts 已被本文件取代。
 */
import { CANVAS_NODE_TYPES, materializeCanvasDocumentDefaults } from "./canvas-document";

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
  /** 基线值：字段省略表示基线不存在该路径，显式 `null` 表示基线值为 `null`。 */
  before?: CanvasJsonValue;
  value: CanvasJsonValue;
}

export interface CanvasPatchUnsetEntry {
  path: string[];
  /** 基线值：字段省略表示基线不存在该路径，显式 `null` 表示基线值为 `null`。 */
  before?: CanvasJsonValue;
}

export type CanvasOperation =
  | { type: "create_node"; node: Record<string, unknown> }
  | { type: "patch_node"; id: string; set?: CanvasPatchSetEntry[]; unset?: CanvasPatchUnsetEntry[] }
  | { type: "remove_node"; id: string; expected: Record<string, unknown> }
  | { type: "create_edge"; edge: Record<string, unknown> }
  | { type: "replace_edge"; id: string; edge: Record<string, unknown>; expected: Record<string, unknown> }
  | { type: "remove_edge"; id: string; expected: Record<string, unknown> }
  | { type: "set_field"; field: CanvasSetField; value: CanvasJsonValue; before?: CanvasJsonValue };

export interface CanvasOperationsRequest {
  mutationId: string;
  /** 编辑权租约令牌（SSE 握手签发；重放时使用当前会话租约）。 */
  lease: number;
  /** 文档基线 revision（服务端保存 / 并发校验）。 */
  baseRevision: number;
  /** 客户端基线快照哈希（Agent 读写与保存共用的快照令牌）。 */
  snapshotHash: string;
  operations: CanvasOperation[];
}

export interface CanvasOperationsResponse {
  revision: number;
  mutationId: string;
}

export interface CanvasApplyResult {
  document: Record<string, unknown>;
  /**
   * operations 是否实际改写了文档（以补齐规范默认值后的文档为基线；仅规范化默认补齐
   * 不计入 changed；全部操作已满足时为 false）。
   */
  changed: boolean;
}

function isCanvasSetField(value: string): value is CanvasSetField {
  return (CANVAS_SET_FIELDS as readonly string[]).includes(value);
}

// ==================== 规范 JSON 比较 ====================

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 规范 JSON 值相等：对象键序无关、数组有序、标量严格相等。 */
export function canvasJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if (!canvasJsonEqual(a[index], b[index])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a);
    if (aKeys.length !== Object.keys(b).length) return false;
    for (const key of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!canvasJsonEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

// ==================== 操作应用（前后端共用同一语义） ====================

export type CanvasOperationRejectionReason =
  | "canvas.object_missing"
  | "canvas.object_conflict"
  | "canvas.field_conflict"
  | "canvas.invalid_operation";

export interface CanvasFieldConflictDetail {
  id?: string;
  path?: string[];
  field?: CanvasSetField;
}

export class CanvasOperationRejectedError extends Error {
  constructor(
    readonly reason: CanvasOperationRejectionReason,
    message: string,
    readonly detail?: CanvasFieldConflictDetail,
  ) {
    super(message);
    this.name = "CanvasOperationRejectedError";
  }
}

/** 路径段黑名单：禁止通过字段路径触碰对象原型链 */
const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const hasOwn = (record: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

function invalid(message: string): CanvasOperationRejectedError {
  return new CanvasOperationRejectedError("canvas.invalid_operation", message);
}

function objectMissing(message: string): CanvasOperationRejectedError {
  return new CanvasOperationRejectedError("canvas.object_missing", message);
}

function objectConflict(message: string): CanvasOperationRejectedError {
  return new CanvasOperationRejectedError("canvas.object_conflict", message);
}

function fieldConflict(message: string, detail: CanvasFieldConflictDetail): CanvasOperationRejectedError {
  return new CanvasOperationRejectedError("canvas.field_conflict", message, detail);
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

function assertExpectedObject(value: unknown, opName: string): asserts value is Record<string, unknown> {
  if (!isPlainObject(value)) throw invalid(`${opName} 的 expected 必须为对象`);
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

function isAncestorPath(ancestor: string[], descendant: string[]): boolean {
  if (ancestor.length >= descendant.length) return false;
  for (let index = 0; index < ancestor.length; index += 1) {
    if (ancestor[index] !== descendant[index]) return false;
  }
  return true;
}

interface PathReadResult {
  exists: boolean;
  value?: unknown;
}

/** 沿节点路径读取；中间层不是普通对象时按非法路径拒绝（与写入穿越规则一致）。 */
function readNodePath(node: Record<string, unknown>, path: string[]): PathReadResult {
  let current: Record<string, unknown> = node;
  for (let index = 0; index < path.length - 1; index += 1) {
    const segment = path[index]!;
    if (!hasOwn(current, segment)) return { exists: false };
    const next = current[segment];
    if (!isPlainObject(next)) {
      throw invalid(`patch_node 路径 ${path.join(".")} 穿过非对象值`);
    }
    current = next;
  }
  const last = path[path.length - 1]!;
  return hasOwn(current, last) ? { exists: true, value: current[last] } : { exists: false };
}

function matchesBefore(read: PathReadResult, hasBefore: boolean, before: unknown): boolean {
  if (!hasBefore) return !read.exists;
  return read.exists && canvasJsonEqual(read.value, before);
}

function writeNodePath(node: Record<string, unknown>, path: string[], value: unknown): void {
  let current = node;
  for (let index = 0; index < path.length - 1; index += 1) {
    const segment = path[index]!;
    const next = current[segment];
    if (next === undefined || !hasOwn(current, segment)) {
      current[segment] = {};
    } else if (!isPlainObject(next)) {
      throw invalid(`patch_node.set 路径 ${path.join(".")} 穿过非对象值`);
    }
    current = current[segment] as Record<string, unknown>;
  }
  current[path[path.length - 1]!] = value;
}

function unsetNodePath(node: Record<string, unknown>, path: string[]): void {
  let current = node;
  for (let index = 0; index < path.length - 1; index += 1) {
    const segment = path[index]!;
    if (!hasOwn(current, segment)) return;
    const next = current[segment];
    if (!isPlainObject(next)) {
      throw invalid(`patch_node.unset 路径 ${path.join(".")} 穿过非对象值`);
    }
    current = next;
  }
  delete current[path[path.length - 1]!];
}

/** 应用 patch_node（净变化由 applyCanvasOperations 统一比较最终文档判定）。 */
function applyNodePatch(
  node: Record<string, unknown>,
  op: Extract<CanvasOperation, { type: "patch_node" }>,
): void {
  const setEntries = op.set ?? [];
  const unsetEntries = op.unset ?? [];
  if (!Array.isArray(setEntries) || !Array.isArray(unsetEntries)) {
    throw invalid("patch_node 的 set / unset 必须为数组");
  }
  if (setEntries.length === 0 && unsetEntries.length === 0) {
    throw invalid("patch_node 必须至少包含一个 set 或 unset 条目");
  }

  // 先做全量结构校验与路径重叠检查，避免只应用一半才发现非法
  const allPaths: string[][] = [];
  for (const entry of setEntries) {
    if (!isPlainObject(entry)) throw invalid("patch_node.set 条目必须为对象");
    assertFieldPath(entry.path, "patch_node.set");
    if (!hasOwn(entry, "value") || entry.value === undefined) {
      throw invalid("patch_node.set 条目必须包含 value 字段");
    }
    allPaths.push(entry.path);
  }
  for (const entry of unsetEntries) {
    if (!isPlainObject(entry)) throw invalid("patch_node.unset 条目必须为对象");
    assertFieldPath(entry.path, "patch_node.unset");
    allPaths.push(entry.path);
  }
  for (let i = 0; i < allPaths.length; i += 1) {
    for (let j = i + 1; j < allPaths.length; j += 1) {
      const a = allPaths[i]!;
      const b = allPaths[j]!;
      const equal = a.length === b.length && a.every((segment, index) => segment === b[index]);
      if (equal || isAncestorPath(a, b) || isAncestorPath(b, a)) {
        throw invalid(`patch_node 的 path 不得重复或互为祖先 / 后代：${a.join(".")} / ${b.join(".")}`);
      }
    }
  }

  for (const entry of setEntries) {
    const beforeSentinel = hasOwn(entry, "before");
    const before = entry.before;
    const read = readNodePath(node, entry.path);
    if (read.exists && canvasJsonEqual(read.value, entry.value)) continue; // 目标已满足
    if (matchesBefore(read, beforeSentinel, before)) {
      writeNodePath(node, entry.path, entry.value);
      continue;
    }
    throw fieldConflict(`节点字段 ${entry.path.join(".")} 已变化`, { path: entry.path });
  }
  for (const entry of unsetEntries) {
    const beforeSentinel = hasOwn(entry, "before");
    const before = entry.before;
    const read = readNodePath(node, entry.path);
    if (!read.exists) continue; // 目标（不存在）已满足
    if (matchesBefore(read, beforeSentinel, before)) {
      unsetNodePath(node, entry.path);
      continue;
    }
    throw fieldConflict(`节点字段 ${entry.path.join(".")} 已变化`, { path: entry.path });
  }
}

function assertSetFieldValue(field: CanvasSetField, value: unknown): void {
  switch (field) {
    case "viewport": {
      if (!isPlainObject(value)) throw invalid("viewport 必须为对象");
      if (
        Object.keys(value).length !== 3 ||
        !hasOwn(value, "x") ||
        !hasOwn(value, "y") ||
        !hasOwn(value, "zoom")
      ) {
        throw invalid("viewport 仅允许 x / y / zoom");
      }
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

function assertBatchEdgeEndpoints(nodes: unknown[], edges: unknown[], touchedEdgeIds: Set<string>): void {
  if (touchedEdgeIds.size === 0) return;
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

/**
 * 按数组顺序把 operations 应用到画布文档（原地修改，调用方负责克隆 / 事务回滚）。
 * 语义：当前值已是目标值 → no-op；当前值符合 before / expected 基线 → 应用；否则字段冲突。
 * 失败抛 `CanvasOperationRejectedError`（reason 含 field_conflict，detail 携带 id / path / field）。
 * 服务端写事务与客户端「已确认基线 + operations → 快照」共用这一实现。
 */
export function applyCanvasOperations(
  document: Record<string, unknown>,
  operations: readonly CanvasOperation[],
): CanvasApplyResult {
  const nodes = ensureArrayField(document, "nodes");
  const edges = ensureArrayField(document, "edges");
  // 顶层字段统一补齐规范化默认值：服务端历史文档可能缺少这些键（如新建项目 `{}`），
  // 客户端基线按默认值生成 before；不补齐会把「缺失」与「默认值」误判为第三值冲突。
  // 同时保留「原始文档是否缺失该键」，供 set_field 的 before 省略语义判定。
  const missingTopFields = new Set(CANVAS_SET_FIELDS.filter((field) => document[field] === undefined));
  materializeCanvasDocumentDefaults(document);
  const original = structuredClone(document);
  /** 本批新增或被替换（含目标已相等的幂等 create / replace）的边：应用后必须满足端点存在 */
  const touchedEdgeIds = new Set<string>();
  /** 因 remove_node 失去成员的组：批次结束时仍为空则按空组即删清理（延迟到批末，
   * 保证同批显式 remove_node 组仍能校验 expected，且后续新建成员可重新填满该组） */
  const groupsEmptiedByRemoval = new Set<string>();

  for (const op of operations) {
    if (!isPlainObject(op)) throw invalid("operation 必须为对象");
    switch (op.type) {
      case "create_node": {
        const id = assertObjectId(op.node, "节点");
        const existingIndex = findIndexById(nodes, id);
        if (existingIndex !== -1) {
          if (canvasJsonEqual(nodes[existingIndex], op.node)) break; // 已满足
          throw objectConflict(`节点 ${id} 已存在且内容不同`);
        }
        nodes.push(op.node);
        break;
      }
      case "patch_node": {
        const index = findIndexById(nodes, op.id);
        if (index === -1) throw objectMissing(`节点 ${op.id} 不存在`);
        const node = nodes[index];
        if (!isPlainObject(node)) throw invalid(`节点 ${op.id} 不是对象`);
        try {
          applyNodePatch(node, op);
        } catch (error) {
          if (error instanceof CanvasOperationRejectedError && error.reason === "canvas.field_conflict") {
            throw new CanvasOperationRejectedError(error.reason, error.message, { id: op.id, ...error.detail });
          }
          throw error;
        }
        break;
      }
      case "remove_node": {
        assertExpectedObject(op.expected, "remove_node");
        const index = findIndexById(nodes, op.id);
        if (index === -1) break; // 已满足：目标不存在
        if (!canvasJsonEqual(nodes[index], op.expected)) {
          throw fieldConflict(`节点 ${op.id} 已变化，拒绝删除`, { id: op.id });
        }
        const target = nodes[index];
        const toRemove = new Set<string>([op.id]);
        // 容器语义与文档 store 的 removeNodes 一致：删组连带成员（组不嵌套组）
        if (isPlainObject(target) && target.type === CANVAS_NODE_TYPES.GROUP) {
          let added = true;
          while (added) {
            added = false;
            for (const node of nodes) {
              if (!isPlainObject(node) || node.type === CANVAS_NODE_TYPES.GROUP) continue;
              if (typeof node.id !== "string" || toRemove.has(node.id)) continue;
              if (typeof node.parentId === "string" && toRemove.has(node.parentId)) {
                toRemove.add(node.id);
                added = true;
              }
            }
          }
        }
        // 记录本次删除影响到的组（被删成员所属组 / 被删节点自身的父组）；空组清理
        // 延迟到整批结束，保证同批显式 remove_node 组仍参与 expected 冲突校验
        if (isPlainObject(target) && typeof target.parentId === "string" && target.parentId.length > 0) {
          groupsEmptiedByRemoval.add(target.parentId);
        }
        for (const node of nodes) {
          if (!isPlainObject(node) || typeof node.id !== "string" || !toRemove.has(node.id)) continue;
          if (typeof node.parentId === "string" && node.parentId.length > 0) {
            groupsEmptiedByRemoval.add(node.parentId);
          }
        }
        for (let nodeIndex = nodes.length - 1; nodeIndex >= 0; nodeIndex -= 1) {
          const node = nodes[nodeIndex];
          if (isPlainObject(node) && typeof node.id === "string" && toRemove.has(node.id)) {
            nodes.splice(nodeIndex, 1);
          }
        }
        // 级联删除所有以被移除节点为端点的边
        for (let edgeIndex = edges.length - 1; edgeIndex >= 0; edgeIndex -= 1) {
          const edge = edges[edgeIndex];
          if (!isPlainObject(edge)) continue;
          if (
            (typeof edge.source === "string" && toRemove.has(edge.source)) ||
            (typeof edge.target === "string" && toRemove.has(edge.target))
          ) {
            edges.splice(edgeIndex, 1);
            touchedEdgeIds.delete(String(edge.id));
          }
        }
        break;
      }
      case "create_edge": {
        const id = assertObjectId(op.edge, "连线");
        const existingIndex = findIndexById(edges, id);
        if (existingIndex !== -1) {
          if (!canvasJsonEqual(edges[existingIndex], op.edge)) {
            throw objectConflict(`连线 ${id} 已存在且内容不同`);
          }
          touchedEdgeIds.add(id);
          break; // 已满足（仍校验端点）
        }
        edges.push(op.edge);
        touchedEdgeIds.add(id);
        break;
      }
      case "replace_edge": {
        assertExpectedObject(op.expected, "replace_edge");
        const index = findIndexById(edges, op.id);
        if (index === -1) throw objectMissing(`连线 ${op.id} 不存在`);
        const edgeId = assertObjectId(op.edge, "连线");
        if (edgeId !== op.id) throw invalid("replace_edge 的 edge.id 必须等于 id");
        if (canvasJsonEqual(edges[index], op.edge)) {
          touchedEdgeIds.add(op.id);
          break; // 目标已满足（仍校验端点）
        }
        if (!canvasJsonEqual(edges[index], op.expected)) {
          throw fieldConflict(`连线 ${op.id} 已变化`, { id: op.id });
        }
        edges[index] = op.edge;
        touchedEdgeIds.add(op.id);
        break;
      }
      case "remove_edge": {
        assertExpectedObject(op.expected, "remove_edge");
        const index = findIndexById(edges, op.id);
        if (index === -1) break; // 已满足
        if (!canvasJsonEqual(edges[index], op.expected)) {
          throw fieldConflict(`连线 ${op.id} 已变化，拒绝删除`, { id: op.id });
        }
        edges.splice(index, 1);
        break;
      }
      case "set_field": {
        if (typeof op.field !== "string" || !isCanvasSetField(op.field)) {
          throw invalid(`未知顶层字段 ${String(op.field)}`);
        }
        assertSetFieldValue(op.field, op.value);
        // 顶层字段已在入口补齐规范默认值；agentModel 缺失与 null 等价
        const currentValue = op.field === "agentModel"
          ? document[op.field] ?? null
          : document[op.field];
        if (canvasJsonEqual(currentValue, op.value)) break; // 目标已满足
        const beforeSentinel = hasOwn(op, "before");
        let baselineMatched: boolean;
        if (op.field === "agentModel") {
          // agentModel：缺失与 null 等价；before 省略按规范 null 处理
          const beforeValue = beforeSentinel ? op.before : null;
          baselineMatched = canvasJsonEqual(currentValue, beforeValue);
        } else if (!beforeSentinel) {
          // 其余顶层字段：before 省略表示基线文档不存在该路径；默认值补齐不得吞掉该语义
          baselineMatched = missingTopFields.has(op.field);
        } else {
          baselineMatched = canvasJsonEqual(currentValue, op.before);
        }
        if (!baselineMatched) {
          throw fieldConflict(`顶层字段 ${op.field} 已变化`, { field: op.field });
        }
        document[op.field] = op.value;
        // 本批已实际写入该字段：后续同批 set_field 的省略 before 不得再按「原始缺失」覆盖
        missingTopFields.delete(op.field);
        break;
      }
      default:
        throw invalid("未知操作类型");
    }
  }

  // 批末空组即删：只清理因本批 remove_node 失去成员的组（同批新建空组仍按非法实体拒绝）
  if (groupsEmptiedByRemoval.size > 0) {
    const membered = new Set<string>();
    for (const node of nodes) {
      if (!isPlainObject(node) || node.type === CANVAS_NODE_TYPES.GROUP) continue;
      if (typeof node.parentId === "string" && node.parentId.length > 0) {
        membered.add(node.parentId);
      }
    }
    const emptied = new Set<string>();
    for (const node of nodes) {
      if (!isPlainObject(node) || node.type !== CANVAS_NODE_TYPES.GROUP) continue;
      if (typeof node.id !== "string" || !groupsEmptiedByRemoval.has(node.id)) continue;
      if (!membered.has(node.id)) emptied.add(node.id);
    }
    if (emptied.size > 0) {
      for (let nodeIndex = nodes.length - 1; nodeIndex >= 0; nodeIndex -= 1) {
        const node = nodes[nodeIndex];
        if (isPlainObject(node) && typeof node.id === "string" && emptied.has(node.id)) {
          nodes.splice(nodeIndex, 1);
        }
      }
      for (let edgeIndex = edges.length - 1; edgeIndex >= 0; edgeIndex -= 1) {
        const edge = edges[edgeIndex];
        if (!isPlainObject(edge)) continue;
        if (
          (typeof edge.source === "string" && emptied.has(edge.source)) ||
          (typeof edge.target === "string" && emptied.has(edge.target))
        ) {
          edges.splice(edgeIndex, 1);
          touchedEdgeIds.delete(String(edge.id));
        }
      }
    }
  }

  assertBatchEdgeEndpoints(nodes, edges, touchedEdgeIds);
  // changed 必须反映最终文档差异（而非是否执行过写操作）：同批内抵消的写入
  // （如 create_edge 后 remove_edge）不得递增 revision / 写项目行。
  return { document, changed: !canvasJsonEqual(original, document) };
}
