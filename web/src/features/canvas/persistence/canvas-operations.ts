/**
 * 客户端 operations diff 与分批（specs/canvas/canvas-save-operations-sync.md 规则 2、3）。
 *
 * 纯函数：输入两份已清洗、已按 JSON 语义规范化的画布文档，输出相对基线的最小操作集合；
 * 服务端应用语义见 `@leosa/shared/canvas-document-ops`（同一实现）。
 */
import { canonicalizeCanvasDocumentValue,CANVAS_NODE_TYPES } from "@leosa/shared/canvas-document";
import {
  CANVAS_OPERATIONS_MAX_PER_REQUEST,
  CANVAS_SET_FIELDS,
  canvasJsonEqual,
  type CanvasJsonValue,
  type CanvasOperation,
  type CanvasPatchSetEntry,
  type CanvasPatchUnsetEntry,
} from "@leosa/shared/canvas-document-ops";

import type { CanvasData } from "../types";

/** 单批请求体字节预算（低于 `/api/canvas/*` 10 MiB 上限，给信封与 `mutationId` 留余量）。 */
const CANVAS_OPERATIONS_REQUEST_BYTE_BUDGET = 9 * 1024 * 1024;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/**
 * 规范化文档为唯一规范形态（与握手 / 服务端写入共用 `canonicalizeCanvasDocumentValue`）：
 * 剥离运行态与上传瞬态、清理空组与非法归属 / 连线、补齐顶层默认字段并保持 JSON 语义。
 */
export function normalizeCanvasDocument(data: CanvasData): CanvasData {
  return canonicalizeCanvasDocumentValue(
    data as unknown as Record<string, unknown>,
  ) as unknown as CanvasData;
}

interface ObjectDiff {
  set: CanvasPatchSetEntry[];
  unset: CanvasPatchUnsetEntry[];
}

function diffObjects(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  prefix: string[],
  out: ObjectDiff,
): void {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  for (const key of keys) {
    const inBefore = hasOwn(before, key);
    const inAfter = hasOwn(after, key);
    const path = [...prefix, key];
    if (inBefore && inAfter) {
      const beforeValue = before[key];
      const afterValue = after[key];
      if (isPlainObject(beforeValue) && isPlainObject(afterValue)) {
        diffObjects(beforeValue, afterValue, path, out);
      } else if (!canvasJsonEqual(beforeValue, afterValue)) {
        out.set.push({ path, before: beforeValue as CanvasJsonValue, value: afterValue as CanvasJsonValue });
      }
    } else if (inAfter) {
      // 基线不存在该路径：省略 before（区别于 before: null）
      out.set.push({ path, value: after[key] as CanvasJsonValue });
    } else {
      out.unset.push({ path, before: before[key] as CanvasJsonValue });
    }
  }
}

function idOf(item: unknown): string | null {
  if (!isPlainObject(item)) return null;
  return typeof item.id === "string" && item.id.length > 0 ? item.id : null;
}

function indexObjectsById(items: unknown[]): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const item of items) {
    const id = idOf(item);
    if (id !== null && isPlainObject(item)) map.set(id, item);
  }
  return map;
}

function topLevelFieldValue(doc: Record<string, unknown>, field: (typeof CANVAS_SET_FIELDS)[number]): unknown {
  if (field === "agentModel") {
    const value = doc.agentModel;
    return value === undefined ? null : value;
  }
  return doc[field];
}

/**
 * 相对「已确认基线」生成最小 operations，并为每个条目附带基线（before / expected）。
 *
 * 生成顺序固定为「节点新增/修改 → 连线新增/替换 → 连线删除 → 节点删除 → 顶层字段」。
 * 被删除节点的关联边不生成 `remove_edge`（由服务端 `remove_node` 级联删除）。
 * 无差异时返回空数组（调用方不发送请求）。
 */
export function diffCanvasDocuments(before: CanvasData, after: CanvasData): CanvasOperation[] {
  const beforeDoc = before as unknown as Record<string, unknown>;
  const afterDoc = after as unknown as Record<string, unknown>;
  const beforeNodes = Array.isArray(beforeDoc.nodes) ? beforeDoc.nodes : [];
  const afterNodes = Array.isArray(afterDoc.nodes) ? afterDoc.nodes : [];
  const beforeEdges = Array.isArray(beforeDoc.edges) ? beforeDoc.edges : [];
  const afterEdges = Array.isArray(afterDoc.edges) ? afterDoc.edges : [];

  const beforeNodeById = indexObjectsById(beforeNodes);
  const afterNodeById = indexObjectsById(afterNodes);
  const beforeEdgeById = indexObjectsById(beforeEdges);
  const afterEdgeById = indexObjectsById(afterEdges);
  const removedNodeIds = new Set<string>();
  for (const node of beforeNodes) {
    const id = idOf(node);
    if (id !== null && !afterNodeById.has(id)) removedNodeIds.add(id);
  }

  const nodeUpserts: CanvasOperation[] = [];
  for (const node of afterNodes) {
    const id = idOf(node);
    if (id === null || !isPlainObject(node)) continue;
    const previous = beforeNodeById.get(id);
    if (!previous) {
      nodeUpserts.push({ type: "create_node", node });
      continue;
    }
    const diff: ObjectDiff = { set: [], unset: [] };
    diffObjects(previous, node, [], diff);
    if (diff.set.length > 0 || diff.unset.length > 0) {
      nodeUpserts.push({
        type: "patch_node",
        id,
        ...(diff.set.length > 0 ? { set: diff.set } : {}),
        ...(diff.unset.length > 0 ? { unset: diff.unset } : {}),
      });
    }
  }

  const edgeUpserts: CanvasOperation[] = [];
  for (const edge of afterEdges) {
    const id = idOf(edge);
    if (id === null || !isPlainObject(edge)) continue;
    const previous = beforeEdgeById.get(id);
    if (!previous) {
      edgeUpserts.push({ type: "create_edge", edge });
    } else if (!canvasJsonEqual(previous, edge)) {
      edgeUpserts.push({ type: "replace_edge", id, edge, expected: previous });
    }
  }

  const edgeRemovals: CanvasOperation[] = [];
  for (const edge of beforeEdges) {
    const id = idOf(edge);
    if (id === null || !isPlainObject(edge) || afterEdgeById.has(id)) continue;
    // 端点节点被删除时由 remove_node 级联；仅两端节点仍保留时显式 remove_edge
    if (
      (typeof edge.source === "string" && removedNodeIds.has(edge.source)) ||
      (typeof edge.target === "string" && removedNodeIds.has(edge.target))
    ) {
      continue;
    }
    edgeRemovals.push({ type: "remove_edge", id, expected: edge });
  }

  const nodeRemovals: CanvasOperation[] = [];
  const removedMembers: CanvasOperation[] = [];
  const removedGroups: CanvasOperation[] = [];
  for (const node of beforeNodes) {
    const id = idOf(node);
    if (id === null || !isPlainObject(node) || afterNodeById.has(id)) continue;
    const op: CanvasOperation = { type: "remove_node", id, expected: node };
    // 成员先于组删除：共享 remove_node 删组会级联成员，若组先执行会绕过成员
    // expected 冲突校验（并发编辑被静默删除）；先显式校验并删除成员，最后删组
    if (node.type === CANVAS_NODE_TYPES.GROUP) removedGroups.push(op);
    else removedMembers.push(op);
  }
  nodeRemovals.push(...removedMembers, ...removedGroups);

  const fieldOps: CanvasOperation[] = [];
  for (const field of CANVAS_SET_FIELDS) {
    const beforeValue = topLevelFieldValue(beforeDoc, field);
    const afterValue = topLevelFieldValue(afterDoc, field);
    if (!canvasJsonEqual(beforeValue, afterValue)) {
      // 输入文档已规范化，顶层字段恒存在；before 始终显式携带
      fieldOps.push({
        type: "set_field",
        field,
        value: afterValue as CanvasJsonValue,
        before: beforeValue as CanvasJsonValue,
      });
    }
  }

  return [...nodeUpserts, ...edgeUpserts, ...edgeRemovals, ...nodeRemovals, ...fieldOps];
}

function isParentIdPath(path: unknown): boolean {
  return Array.isArray(path) && path.length === 1 && path[0] === "parentId";
}

/**
 * 依赖聚类：只在批次边界会制造非法中间状态的关键操作之间建立最小依赖。
 * - 新建组与第一个成员挂入（create_node 或 patch_node 设置 parentId）必须同批，
 *   否则先到的批次出现空组被服务端规范化拒绝；后续成员可在后续批次挂入；
 * - 空组移除与最后一个成员解绑必须同批，否则解绑批次出现空组、移除批次组已不存在；
 * - 使用并查集合并传递依赖（如成员从被删组移入新建组），聚类按最早出现顺序排列，
 *   避免把整组大量成员操作强行聚成一个超过协议上限的大批次。
 */
function buildOperationClusters(operations: readonly CanvasOperation[]): CanvasOperation[][] {
  const count = operations.length;
  const parent = Array.from({ length: count }, (_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root]!;
    let current = index;
    while (parent[current] !== current) {
      const next = parent[current]!;
      parent[current] = root;
      current = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };
  const groupCreate = new Map<string, number>();
  const groupRemove = new Map<string, number>();
  operations.forEach((op, index) => {
    if (
      op.type === "create_node" &&
      isPlainObject(op.node) &&
      op.node.type === CANVAS_NODE_TYPES.GROUP &&
      typeof op.node.id === "string"
    ) {
      groupCreate.set(op.node.id, index);
    } else if (
      op.type === "remove_node" &&
      isPlainObject(op.expected) &&
      op.expected.type === CANVAS_NODE_TYPES.GROUP &&
      typeof op.id === "string"
    ) {
      groupRemove.set(op.id, index);
    }
  });
  const firstMemberOp = new Map<string, number>();
  const lastDetachOp = new Map<string, number>();
  operations.forEach((op, index) => {
    if (op.type === "create_node" && isPlainObject(op.node)) {
      if (typeof op.node.parentId === "string") {
        const groupId = op.node.parentId;
        if (groupCreate.has(groupId) && !firstMemberOp.has(groupId)) {
          firstMemberOp.set(groupId, index);
        }
      }
      return;
    }
    if (op.type === "remove_node" && isPlainObject(op.expected)) {
      if (
        op.expected.type !== CANVAS_NODE_TYPES.GROUP &&
        typeof op.expected.parentId === "string" &&
        groupRemove.has(op.expected.parentId)
      ) {
        lastDetachOp.set(op.expected.parentId, index);
      }
      return;
    }
    if (op.type !== "patch_node") return;
    for (const entry of op.set ?? []) {
      if (!isParentIdPath(entry.path)) continue;
      if (
        typeof entry.value === "string" &&
        groupCreate.has(entry.value) &&
        !firstMemberOp.has(entry.value)
      ) {
        firstMemberOp.set(entry.value, index);
      }
      if (
        typeof entry.before === "string" &&
        groupRemove.has(entry.before) &&
        entry.value !== entry.before
      ) {
        lastDetachOp.set(entry.before, index);
      }
    }
    for (const entry of op.unset ?? []) {
      if (!isParentIdPath(entry.path)) continue;
      if (typeof entry.before === "string" && groupRemove.has(entry.before)) {
        lastDetachOp.set(entry.before, index);
      }
    }
  });
  for (const [groupId, opIndex] of firstMemberOp) {
    const createIndex = groupCreate.get(groupId);
    if (createIndex !== undefined) union(createIndex, opIndex);
  }
  for (const [groupId, opIndex] of lastDetachOp) {
    const removeIndex = groupRemove.get(groupId);
    if (removeIndex !== undefined) union(removeIndex, opIndex);
  }
  const grouped = new Map<number, { firstIndex: number; ops: CanvasOperation[] }>();
  operations.forEach((op, index) => {
    const root = find(index);
    const entry = grouped.get(root);
    if (entry) entry.ops.push(op);
    else grouped.set(root, { firstIndex: index, ops: [op] });
  });
  return [...grouped.values()]
    .sort((a, b) => a.firstIndex - b.firstIndex)
    .map((entry) => entry.ops);
}

/**
 * 按条数（≤500）与字节预算拆分批次；依赖聚类整体不可拆（单聚类超过上限时仍整体成批，
 * 交由服务端按协议上限拒绝而不是制造非法中间状态）；其余操作保持原顺序。
 * 单个 operation 自身超过字节预算时仍单独成批（服务端按 `common.body_too_large` 拒绝）。
 */
export function splitCanvasOperations(
  operations: readonly CanvasOperation[],
  maxCount: number = CANVAS_OPERATIONS_MAX_PER_REQUEST,
  maxBytes: number = CANVAS_OPERATIONS_REQUEST_BYTE_BUDGET,
): CanvasOperation[][] {
  const encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const sizeOf = (op: CanvasOperation): number => {
    const serialized = JSON.stringify(op);
    return (encoder ? encoder.encode(serialized).byteLength : serialized.length) + 1;
  };
  const envelopeReserve = 512;
  const batches: CanvasOperation[][] = [];
  let current: CanvasOperation[] = [];
  let bytes = envelopeReserve;
  for (const cluster of buildOperationClusters(operations)) {
    let clusterBytes = 0;
    for (const op of cluster) clusterBytes += sizeOf(op);
    if (
      current.length > 0 &&
      (current.length + cluster.length > maxCount || bytes + clusterBytes > maxBytes)
    ) {
      batches.push(current);
      current = [];
      bytes = envelopeReserve;
    }
    current.push(...cluster);
    bytes += clusterBytes;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
