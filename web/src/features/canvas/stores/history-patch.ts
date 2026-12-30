/**
 * 实体级历史补丁（specs/canvas/canvas-entity-patch-history.md 规则 1、3）。
 *
 * 补丁只持有规范文档实体引用（文档 store 不保存选中 / 测量 / 上传等运行态字段），
 * 不克隆整表、不做深比较；应用时只创建新数组并替换涉及的实体引用。
 */
import type { AnyEdge, AnyNode } from "@/features/canvas/types";

export type EntityChange<T> = {
  id: string;
  before?: T;
  after?: T;
};

export type EntityPatch<T> = {
  changes: EntityChange<T>[];
  beforeOrder?: string[];
  afterOrder?: string[];
};

export interface CanvasHistoryPatch {
  nodes?: EntityPatch<AnyNode>;
  edges?: EntityPatch<AnyEdge>;
}

export interface HistoryEntry {
  token: object;
  patch: CanvasHistoryPatch;
  /** 活动事务占位（尚未定稿）：不可被 undo / redo 弹出 */
  pending?: boolean;
}

export interface DocumentEntities {
  nodes: readonly AnyNode[];
  edges: readonly AnyEdge[];
}

function shallowPlainEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!isPlainRecord(a) || !isPlainRecord(b)) return false;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function smallPlainEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => smallPlainEqual(item, b[index]));
  }
  if (!isPlainRecord(a) || !isPlainRecord(b)) return false;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) && smallPlainEqual(a[key], b[key]),
  );
}

/**
 * 文档实体是否等价：data 做一层浅比较；position / style 等小对象做结构比较；
 * 其他顶层字段按引用 / 值比较。
 */
function historyEntityEqual<T extends object>(a: T, b: T): boolean {
  if (a === b) return true;
  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(aRecord), ...Object.keys(bRecord)]);
  for (const key of keys) {
    const av = aRecord[key];
    const bv = bRecord[key];
    if (Object.is(av, bv)) continue;
    if (key === "data" && shallowPlainEqual(av, bv)) continue;
    if (key !== "data" && smallPlainEqual(av, bv)) continue;
    return false;
  }
  return true;
}

function sameOrder(before: readonly string[], after: readonly string[]): boolean {
  if (before.length !== after.length) return false;
  for (let i = 0; i < before.length; i += 1) {
    if (before[i] !== after[i]) return false;
  }
  return true;
}

function idOf(item: unknown): string | null {
  if (typeof item !== "object" || item === null) return null;
  const id = (item as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/** 单个实体的 before/after 差异；浅层等价（见 1.3）视为未变化。 */
export function diffHistoryEntity<T extends { id: string }>(
  id: string,
  before?: T,
  after?: T,
): EntityChange<T> | undefined {
  if (before && after) {
    if (historyEntityEqual(before, after)) return undefined;
    return { id, before, after };
  }
  if (before) return { id, before };
  if (after) return { id, after };
  return undefined;
}

/**
 * 把一次写入的 before→after 差异按路径应用到 target（事务 owned 快照）。
 * 只复制发生变化的对象层级；未变化字段保留 target 原值，避免把并发编辑吸收进
 * 事务条目。数组 / 标量按整体叶子处理，undefined 视为删除键。
 */
export function applyJsonTransition(target: unknown, before: unknown, after: unknown): unknown {
  if (smallPlainEqual(before, after)) return target;
  if (isPlainRecord(before) && isPlainRecord(after)) {
    if (!isPlainRecord(target)) {
      // 目标快照缺少该嵌套对象：若本次转换有新增 / 修改，写入完整 after（避免只拼出
      // 变更字段的半截对象）；若只有删除则保持缺失，不凭空造空对象。
      let hasWrite = false;
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (!Object.prototype.hasOwnProperty.call(after, key)) continue;
        if (
          !Object.prototype.hasOwnProperty.call(before, key) ||
          !smallPlainEqual(before[key], after[key])
        ) {
          hasWrite = true;
          break;
        }
      }
      return hasWrite ? after : target;
    }
    const targetRecord = target;
    let result: Record<string, unknown> | null = null;
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      const inBefore = Object.prototype.hasOwnProperty.call(before, key);
      const inAfter = Object.prototype.hasOwnProperty.call(after, key);
      if (inBefore && inAfter) {
        const beforeValue = before[key];
        const afterValue = after[key];
        if (smallPlainEqual(beforeValue, afterValue)) continue;
        let nextValue: unknown;
        if (isPlainRecord(beforeValue) && isPlainRecord(afterValue)) {
          nextValue = applyJsonTransition(targetRecord[key], beforeValue, afterValue);
        } else {
          nextValue = afterValue;
        }
        if (afterValue === undefined) {
          if (Object.prototype.hasOwnProperty.call(targetRecord, key)) {
            result ??= { ...targetRecord };
            delete result[key];
          }
          continue;
        }
        // 嵌套转换可能判定“无需写入”返回 undefined：目标本来缺失时不得凭空写出 own key
        if (nextValue === undefined && !Object.prototype.hasOwnProperty.call(targetRecord, key)) {
          continue;
        }
        if (
          Object.prototype.hasOwnProperty.call(targetRecord, key) &&
          Object.is(targetRecord[key], nextValue)
        ) {
          continue;
        }
        result ??= { ...targetRecord };
        result[key] = nextValue;
      } else if (inAfter) {
        const afterValue = after[key];
        if (afterValue === undefined) {
          if (Object.prototype.hasOwnProperty.call(targetRecord, key)) {
            result ??= { ...targetRecord };
            delete result[key];
          }
          continue;
        }
        if (
          Object.prototype.hasOwnProperty.call(targetRecord, key) &&
          Object.is(targetRecord[key], afterValue)
        ) {
          continue;
        }
        result ??= { ...targetRecord };
        result[key] = afterValue;
      } else if (Object.prototype.hasOwnProperty.call(targetRecord, key)) {
        result ??= { ...targetRecord };
        delete result[key];
      }
    }
    return result ?? targetRecord;
  }
  return after === undefined ? undefined : after;
}

function buildEntityPatch<T extends object>(
  beforeItems: readonly T[],
  afterItems: readonly T[],
): EntityPatch<T> | undefined {
  const beforeById = new Map<string, T>();
  const afterById = new Map<string, T>();
  const beforeOrder: string[] = [];
  const afterOrder: string[] = [];
  for (const item of beforeItems) {
    const id = idOf(item);
    if (id !== null) {
      beforeById.set(id, item);
      beforeOrder.push(id);
    }
  }
  for (const item of afterItems) {
    const id = idOf(item);
    if (id !== null) {
      afterById.set(id, item);
      afterOrder.push(id);
    }
  }
  const changes: EntityChange<T>[] = [];
  for (const id of new Set([...beforeById.keys(), ...afterById.keys()])) {
    const before = beforeById.get(id);
    const after = afterById.get(id);
    if (before && after) {
      if (historyEntityEqual(before, after)) continue;
      changes.push({ id, before, after });
    } else if (before) {
      changes.push({ id, before });
    } else if (after) {
      changes.push({ id, after });
    }
  }
  if (changes.length === 0 && sameOrder(beforeOrder, afterOrder)) return undefined;
  return {
    changes,
    ...(sameOrder(beforeOrder, afterOrder) ? {} : { beforeOrder, afterOrder }),
  };
}

/** 比较两个文档状态生成实体补丁；无差异返回空对象。 */
export function diffHistoryStates(before: DocumentEntities, after: DocumentEntities): CanvasHistoryPatch {
  const nodes = buildEntityPatch(before.nodes, after.nodes);
  const edges = buildEntityPatch(before.edges, after.edges);
  return {
    ...(nodes ? { nodes } : {}),
    ...(edges ? { edges } : {}),
  };
}

export function isHistoryPatchEmpty(patch: CanvasHistoryPatch): boolean {
  return !patch.nodes && !patch.edges;
}

function applyEntityPatch<T extends object>(
  currentItems: readonly T[],
  patch: EntityPatch<T> | undefined,
  direction: "undo" | "redo",
): T[] {
  if (!patch) return [...currentItems];
  const currentById = new Map<string, T>();
  const currentIds: string[] = [];
  for (const item of currentItems) {
    const id = idOf(item);
    if (id !== null) {
      currentById.set(id, item);
      currentIds.push(id);
    }
  }
  const removed = new Set<string>();
  const addedOrder: string[] = [];
  for (const change of patch.changes) {
    const target = direction === "undo" ? change.before : change.after;
    if (!target) {
      removed.add(change.id);
      currentById.delete(change.id);
    } else if (currentById.has(change.id)) {
      currentById.set(change.id, target);
    } else {
      currentById.set(change.id, target);
      addedOrder.push(change.id);
    }
  }
  const targetOrder = direction === "undo" ? patch.beforeOrder : patch.afterOrder;
  if (targetOrder) {
    const orderedIds: string[] = [];
    const seen = new Set<string>();
    for (const id of targetOrder) {
      if (currentById.has(id) && !seen.has(id)) {
        orderedIds.push(id);
        seen.add(id);
      }
    }
    // 补丁之后新增且不属于该顺序的实体保持当前相对顺序追加
    for (const id of currentIds) {
      if (currentById.has(id) && !seen.has(id)) {
        orderedIds.push(id);
        seen.add(id);
      }
    }
    for (const id of addedOrder) {
      if (!seen.has(id)) {
        orderedIds.push(id);
        seen.add(id);
      }
    }
    return orderedIds.map((id) => currentById.get(id)!);
  }
  const result: T[] = [];
  for (const item of currentItems) {
    const id = idOf(item);
    if (id === null) {
      result.push(item);
      continue;
    }
    if (removed.has(id)) continue;
    result.push(currentById.get(id)!);
  }
  for (const id of addedOrder) {
    result.push(currentById.get(id)!);
  }
  return result;
}

/** 应用补丁（undo 目标 before / redo 目标 after）；未涉及实体保持当前引用。 */
export function applyHistoryPatch(
  current: DocumentEntities,
  patch: CanvasHistoryPatch,
  direction: "undo" | "redo",
): DocumentEntities {
  return {
    nodes: applyEntityPatch(current.nodes, patch.nodes, direction),
    edges: applyEntityPatch(current.edges, patch.edges, direction),
  };
}
