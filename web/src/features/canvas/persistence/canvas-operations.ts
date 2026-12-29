/**
 * 客户端 operations diff 与分批（specs/canvas/canvas-save-operations-sync.md 规则 2、3）。
 *
 * 纯函数：输入两份已清洗、已按 JSON 语义规范化的画布文档，输出相对基线的最小操作集合；
 * 服务端应用语义见 `@leosa/shared/canvas-operations`（同一实现）。
 */
import {
  CANVAS_OPERATIONS_MAX_PER_REQUEST,
  CANVAS_SET_FIELDS,
  type CanvasJsonValue,
  type CanvasOperation,
  type CanvasPatchSetEntry,
  type CanvasPatchUnsetEntry,
} from "@leosa/shared/canvas-operations";

import type { CanvasData } from "../types";

/** 单批请求体字节预算（低于 `/api/canvas/*` 10 MiB 上限，给信封与 `mutationId` 留余量）。 */
const CANVAS_OPERATIONS_REQUEST_BYTE_BUDGET = 9 * 1024 * 1024;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** 按 JSON 值语义比较：对象键序无关、数组有序、标量严格相等（文档已规范化，无 undefined）。 */
export function jsonValueEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if (!jsonValueEqual(a[index], b[index])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a);
    if (aKeys.length !== Object.keys(b).length) return false;
    for (const key of aKeys) {
      if (!hasOwn(b, key)) return false;
      if (!jsonValueEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

/**
 * 规范化文档为纯 JSON 值（丢弃 undefined 与函数，等价于服务端 JSON 存储形态）。
 * 始终写出 `agentModel` 键（未设置时为 null）：服务端 `set_field agentModel: null`
 * 后的快照与客户端当前文档使用同一键集，避免「null 与缺失键」造成假差异。
 */
export function normalizeCanvasDocument(data: CanvasData): CanvasData {
  return JSON.parse(
    JSON.stringify({ ...data, agentModel: data.agentModel ?? null }),
  ) as CanvasData;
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
      } else if (!jsonValueEqual(beforeValue, afterValue)) {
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
    } else if (!jsonValueEqual(previous, edge)) {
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
  for (const node of beforeNodes) {
    const id = idOf(node);
    if (id !== null && isPlainObject(node) && !afterNodeById.has(id)) {
      nodeRemovals.push({ type: "remove_node", id, expected: node });
    }
  }

  const fieldOps: CanvasOperation[] = [];
  for (const field of CANVAS_SET_FIELDS) {
    const beforeValue = topLevelFieldValue(beforeDoc, field);
    const afterValue = topLevelFieldValue(afterDoc, field);
    if (!jsonValueEqual(beforeValue, afterValue)) {
      const beforePresent = field === "agentModel" || hasOwn(beforeDoc, field);
      fieldOps.push({
        type: "set_field",
        field,
        value: afterValue as CanvasJsonValue,
        ...(beforePresent ? { before: beforeValue as CanvasJsonValue } : {}),
      });
    }
  }

  return [...nodeUpserts, ...edgeUpserts, ...edgeRemovals, ...nodeRemovals, ...fieldOps];
}

/**
 * 按条数（≤500）与字节预算拆分批次；保持原顺序。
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
  for (const op of operations) {
    const size = sizeOf(op);
    if (current.length >= maxCount || (current.length > 0 && bytes + size > maxBytes)) {
      batches.push(current);
      current = [];
      bytes = envelopeReserve;
    }
    current.push(op);
    bytes += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
