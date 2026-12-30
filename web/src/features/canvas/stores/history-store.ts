/**
 * 撤销 / 重做历史仓库（specs/canvas/canvas-entity-patch-history.md）。
 * 双栈保存实体级补丁条目（token + patch）；只负责栈进出与版本号，
 * 不感知 document store；栈内条目可被活动事务按 token 更新补丁或取消空条目。
 */
import { create } from "zustand";

import { HISTORY_MAX_SIZE } from "@/lib/constants";

import type { AnyEdge, AnyNode } from "../types";
import {
  type CanvasHistoryPatch,
  diffHistoryEntity,
  type EntityChange,
  type EntityPatch,
  type HistoryEntry,
  isHistoryPatchEmpty,
} from "./history-patch";

interface HistoryState {
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  /**
   * 单调递增版本号：push / reserve / undo / redo / cancelEntry / clear 递增；
   * 活动条目更新补丁不递增（Agent 回合内自身写入不使「撤销此轮」失效）。
   */
  version: number;

  /** 压入已定稿条目（空补丁忽略），清空 redo 栈 */
  pushEntry: (entry: HistoryEntry) => void;
  /** 为活动事务立即占栈位（Agent 回合 / 预生成 / 上传替换），清空 redo 栈 */
  reserveEntry: (token: object) => void;
  /**
   * 更新条目补丁（undoStack / redoStack 双栈按 token 查找）：非空补丁原地替换
   * （不改变 version / 栈序）；补丁变为空（连续合并 / 批内回滚 / 撤销后的异步结果）
   * 时移除该条目并递增 version。
   */
  updateEntryPatch: (token: object, patch: CanvasHistoryPatch) => void;
  /** 定稿占位事务条目：写入最终补丁并解除 pending（不改变 version / 栈序）。 */
  commitEntry: (token: object, patch: CanvasHistoryPatch) => void;
  /**
   * 把异步文档写入（生成结果 / 尺寸回填 / 上传结果 / 终态清理）同步进
   * undoStack 与 redoStack 中引用该节点的 before/after 快照，避免旧条目
   * 在撤销/重做时回退掉迟到的结果或复活已终态的 taskBinding。
   * `sinceToken` 限定只更新该事务条目及其之后创建的条目（含 redoStack），
   * 防止把新结果写进更早的历史快照；未传时更新双栈全部条目。
   * 变换必须是幂等纯函数；未变化条目保持原引用，不递增 version。
   */
  transformNodeSnapshots: (
    nodeId: string,
    transform: (node: AnyNode) => AnyNode,
    sinceToken?: object,
  ) => void;
  /** 边版本的异步写入快照同步（语义同 transformNodeSnapshots）。 */
  transformEdgeSnapshots: (
    edgeId: string,
    transform: (edge: AnyEdge) => AnyEdge,
    sinceToken?: object,
  ) => void;
  /**
   * 从所有历史条目中移除指定节点的快照与关联连线（上传占位失败 / 丢弃 / 中止），
   * 防止重做 / 撤销复活已失效占位节点；条目因此变空时移除该条目。
   */
  removeNodeSnapshots: (nodeIds: ReadonlySet<string>, sinceToken?: object) => void;
  /** 从所有历史条目中移除指定连线快照（事务删除边 / 占位中止）。 */
  removeEdgeSnapshots: (edgeIds: ReadonlySet<string>, sinceToken?: object) => void;
  /** 取消无净变化的活动条目：按 token 从 undo 栈任意位置移除；条目不存在或非空返回 false */
  cancelEntry: (token: object) => boolean;
  /** 弹出 undo 栈顶并移入 redo 栈；返回该条目（undo 恢复其 before） */
  undo: () => HistoryEntry | null;
  /** 弹出 redo 栈顶并移回 undo 栈；返回该条目（redo 恢复其 after） */
  redo: () => HistoryEntry | null;
  clear: () => void;
}

export const useHistoryStore = create<HistoryState>((set, get) => ({
  undoStack: [],
  redoStack: [],
  version: 0,

  pushEntry: (entry) => {
    if (isHistoryPatchEmpty(entry.patch)) return;
    set((s) => ({
      undoStack: trimUndoStack([...s.undoStack, entry]),
      redoStack: [],
      version: s.version + 1,
    }));
  },

  reserveEntry: (token) =>
    set((s) => ({
      undoStack: trimUndoStack([...s.undoStack, { token, patch: {}, pending: true }]),
      redoStack: [],
      version: s.version + 1,
    })),

  updateEntryPatch: (token, patch) =>
    set((s) => {
      const undoIndex = s.undoStack.findIndex((entry) => entry.token === token);
      const redoIndex = s.redoStack.findIndex((entry) => entry.token === token);
      if (undoIndex < 0 && redoIndex < 0) return s;
      if (isHistoryPatchEmpty(patch)) {
        return {
          undoStack: undoIndex >= 0
            ? s.undoStack.filter((entry) => entry.token !== token)
            : s.undoStack,
          redoStack: redoIndex >= 0
            ? s.redoStack.filter((entry) => entry.token !== token)
            : s.redoStack,
          version: s.version + 1,
        };
      }
      return {
        undoStack: undoIndex >= 0
          ? s.undoStack.map((entry, i) => (i === undoIndex ? { ...entry, patch } : entry))
          : s.undoStack,
        redoStack: redoIndex >= 0
          ? s.redoStack.map((entry, i) => (i === redoIndex ? { ...entry, patch } : entry))
          : s.redoStack,
      };
    }),

  commitEntry: (token, patch) =>
    set((s) => {
      const index = s.undoStack.findIndex((entry) => entry.token === token);
      if (index < 0) return s;
      if (isHistoryPatchEmpty(patch)) {
        return {
          undoStack: s.undoStack.filter((entry) => entry.token !== token),
          version: s.version + 1,
        };
      }
      const nextUndo = s.undoStack.map((entry, i) =>
        i === index ? { token: entry.token, patch } : entry,
      );
      return { undoStack: nextUndo };
    }),

  transformNodeSnapshots: (nodeId, transform, sinceToken) =>
    set((s) => {
      const next = transformEntitySnapshotsInStacks(s, "nodes", nodeId, transform, sinceToken);
      return next ?? s;
    }),

  transformEdgeSnapshots: (edgeId, transform, sinceToken) =>
    set((s) => {
      const next = transformEntitySnapshotsInStacks(s, "edges", edgeId, transform, sinceToken);
      return next ?? s;
    }),

  removeNodeSnapshots: (nodeIds, sinceToken) =>
    set((s) => {
      if (nodeIds.size === 0) return s;
      const undoStart = sinceToken
        ? s.undoStack.findIndex((entry) => entry.token === sinceToken)
        : 0;
      if (undoStart < 0) return s;
      const mapStack = (stack: HistoryEntry[], fromIndex: number): HistoryEntry[] => {
        let stackChanged = false;
        const next: HistoryEntry[] = [];
        for (const [index, entry] of stack.entries()) {
          if (index < fromIndex) {
            next.push(entry);
            continue;
          }
          const patch = entry.patch;
          const nextPatch: CanvasHistoryPatch = {};
          let patchChanged = false;
          if (patch.nodes) {
            const filtered = filterPatch(patch.nodes, (change) => nodeIds.has(change.id), nodeIds);
            if (filtered !== patch.nodes) patchChanged = true;
            if (filtered) nextPatch.nodes = filtered;
          }
          if (patch.edges) {
            const removedEdgeIds = new Set<string>();
            for (const change of patch.edges.changes) {
              const before = change.before;
              const after = change.after;
              if (
                (before && (nodeIds.has(before.source) || nodeIds.has(before.target))) ||
                (after && (nodeIds.has(after.source) || nodeIds.has(after.target)))
              ) {
                removedEdgeIds.add(change.id);
              }
            }
            const filtered = filterPatch(
              patch.edges,
              (change) => removedEdgeIds.has(change.id),
              removedEdgeIds,
            );
            if (filtered !== patch.edges) patchChanged = true;
            if (filtered) nextPatch.edges = filtered;
          }
          if (!patchChanged) {
            next.push(entry);
            continue;
          }
          stackChanged = true;
          if (isHistoryPatchEmpty(nextPatch)) continue;
          next.push({ ...entry, patch: nextPatch });
        }
        return stackChanged ? next : stack;
      };
      const undoStack = mapStack(s.undoStack, undoStart);
      const redoStack = mapStack(s.redoStack, 0);
      if (undoStack === s.undoStack && redoStack === s.redoStack) return s;
      return { undoStack, redoStack, version: s.version + 1 };
    }),

  removeEdgeSnapshots: (edgeIds, sinceToken) =>
    set((s) => {
      if (edgeIds.size === 0) return s;
      const undoStart = sinceToken
        ? s.undoStack.findIndex((entry) => entry.token === sinceToken)
        : 0;
      if (undoStart < 0) return s;
      const mapStack = (stack: HistoryEntry[], fromIndex: number): HistoryEntry[] => {
        let stackChanged = false;
        const next: HistoryEntry[] = [];
        for (const [index, entry] of stack.entries()) {
          if (index < fromIndex) {
            next.push(entry);
            continue;
          }
          const patch = entry.patch;
          const nextPatch: CanvasHistoryPatch = {};
          let patchChanged = false;
          if (patch.nodes) nextPatch.nodes = patch.nodes;
          if (patch.edges) {
            const filtered = filterPatch(
              patch.edges,
              (change) => edgeIds.has(change.id),
              edgeIds,
            );
            if (filtered !== patch.edges) patchChanged = true;
            if (filtered) nextPatch.edges = filtered;
          }
          if (!patchChanged) {
            next.push(entry);
            continue;
          }
          stackChanged = true;
          if (isHistoryPatchEmpty(nextPatch)) continue;
          next.push({ ...entry, patch: nextPatch });
        }
        return stackChanged ? next : stack;
      };
      const undoStack = mapStack(s.undoStack, undoStart);
      const redoStack = mapStack(s.redoStack, 0);
      if (undoStack === s.undoStack && redoStack === s.redoStack) return s;
      return { undoStack, redoStack, version: s.version + 1 };
    }),

  cancelEntry: (token) => {
    const state = get();
    const index = state.undoStack.findIndex((entry) => entry.token === token);
    if (index < 0) return false;
    if (!isHistoryPatchEmpty(state.undoStack[index]!.patch)) return false;
    set((s) => ({
      undoStack: s.undoStack.filter((entry) => entry.token !== token),
      version: s.version + 1,
    }));
    return true;
  },

  undo: () => {
    const { undoStack } = get();
    const entry = undoStack[undoStack.length - 1];
    // 活动事务占位尚未定稿：不可弹出，否则事务定稿将失去栈位
    if (!entry || entry.pending || isHistoryPatchEmpty(entry.patch)) return null;
    set((s) => ({
      undoStack: s.undoStack.slice(0, -1),
      redoStack: [...s.redoStack, entry],
      version: s.version + 1,
    }));
    return entry;
  },

  redo: () => {
    const { redoStack } = get();
    const entry = redoStack[redoStack.length - 1];
    if (!entry || entry.pending || isHistoryPatchEmpty(entry.patch)) return null;
    set((s) => ({
      redoStack: s.redoStack.slice(0, -1),
      undoStack: [...s.undoStack, entry],
      version: s.version + 1,
    }));
    return entry;
  },

  clear: () => set((s) => ({ undoStack: [], redoStack: [], version: s.version + 1 })),
}));

/** 栈深上限淘汰最旧已定稿条目；活动事务的 pending 占位不可被淘汰（异步定稿仍需其栈位） */
function trimUndoStack(stack: HistoryEntry[]): HistoryEntry[] {
  if (stack.length <= HISTORY_MAX_SIZE) return stack;
  let excess = stack.length - HISTORY_MAX_SIZE;
  const next: HistoryEntry[] = [];
  const lastIndex = stack.length - 1;
  for (let index = 0; index < stack.length; index += 1) {
    const entry = stack[index]!;
    // 最新条目永远保留；优先淘汰更早的已定稿条目
    if (excess > 0 && index < lastIndex && !entry.pending) {
      excess -= 1;
      continue;
    }
    next.push(entry);
  }
  return next;
}

function normalizeTransformedEntityPatch<T extends object>(
  patch: EntityPatch<T>,
  changes: EntityChange<T>[],
): EntityPatch<T> | undefined {
  const orderSame = patch.beforeOrder && patch.afterOrder
    ? sameOrder(patch.beforeOrder, patch.afterOrder)
    : !patch.beforeOrder && !patch.afterOrder;
  if (changes.length === 0 && orderSame) return undefined;
  return {
    changes,
    ...(!orderSame && patch.beforeOrder && patch.afterOrder
      ? { beforeOrder: patch.beforeOrder, afterOrder: patch.afterOrder }
      : {}),
  };
}

function transformEntitySnapshotsInStacks<T extends { id: string }>(
  state: Pick<HistoryState, "undoStack" | "redoStack" | "version">,
  field: "nodes" | "edges",
  entityId: string,
  transform: (entity: T) => T,
  sinceToken?: object,
): (Pick<HistoryState, "undoStack" | "redoStack"> & { version?: number }) | null {
  const undoStart = sinceToken
    ? state.undoStack.findIndex((entry) => entry.token === sinceToken)
    : 0;
  if (undoStart < 0) return null;
  let removedEntry = false;
  const mapStack = (stack: HistoryEntry[], fromIndex: number): HistoryEntry[] => {
    let stackChanged = false;
    const next: HistoryEntry[] = [];
    for (const [index, entry] of stack.entries()) {
      if (index < fromIndex) {
        next.push(entry);
        continue;
      }
      const entityPatch = entry.patch[field] as EntityPatch<T> | undefined;
      if (!entityPatch) {
        next.push(entry);
        continue;
      }
      let patchChanged = false;
      const changes: EntityChange<T>[] = [];
      for (const change of entityPatch.changes) {
        if (change.id !== entityId) {
          changes.push(change);
          continue;
        }
        const before = change.before ? transform(change.before) : undefined;
        const after = change.after ? transform(change.after) : undefined;
        if (before === change.before && after === change.after) {
          changes.push(change);
          continue;
        }
        patchChanged = true;
        // 变换后 before/after 可能等价（如取消生成清空绑定 / 取消整理）：丢弃空变化
        const normalized = diffHistoryEntity(change.id, before, after);
        if (normalized) changes.push(normalized);
      }
      if (!patchChanged) {
        next.push(entry);
        continue;
      }
      stackChanged = true;
      const nextField = normalizeTransformedEntityPatch(entityPatch, changes);
      const nextPatch: CanvasHistoryPatch = {
        ...entry.patch,
        ...(nextField ? { [field]: nextField } : {}),
      };
      if (!nextField) delete nextPatch[field];
      if (isHistoryPatchEmpty(nextPatch)) {
        removedEntry = true;
        continue;
      }
      next.push({ ...entry, patch: nextPatch });
    }
    return stackChanged ? next : stack;
  };
  // sinceToken 存在时 redoStack 中的条目都是该事务之后创建的（reserve 清空 redo）
  const undoStack = mapStack(state.undoStack, undoStart);
  const redoStack = mapStack(state.redoStack, 0);
  if (undoStack === state.undoStack && redoStack === state.redoStack) return null;
  return {
    undoStack,
    redoStack,
    ...(removedEntry ? { version: state.version + 1 } : {}),
  };
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function filterPatch<T extends object>(
  patch: { changes: { id: string; before?: T; after?: T }[]; beforeOrder?: string[]; afterOrder?: string[] },
  shouldRemove: (change: { id: string; before?: T; after?: T }) => boolean,
  removedIds: ReadonlySet<string>,
): typeof patch | undefined {
  const changes = patch.changes.filter((change) => !shouldRemove(change));
  const beforeOrder = patch.beforeOrder?.filter((id) => !removedIds.has(id));
  const afterOrder = patch.afterOrder?.filter((id) => !removedIds.has(id));
  const orderSame = beforeOrder && afterOrder
    ? sameOrder(beforeOrder, afterOrder)
    : !beforeOrder && !afterOrder;
  if (changes.length === patch.changes.length && orderSame) return patch;
  if (changes.length === 0 && orderSame) return undefined;
  return {
    changes,
    ...(!orderSame && beforeOrder && afterOrder ? { beforeOrder, afterOrder } : {}),
  };
}

/** 把异步写入的 data / style 补丁合并进历史节点快照（与 updateNodeData 语义一致）。 */
export function mergeHistoryNodePatch(
  node: AnyNode,
  data: Record<string, unknown>,
  style?: Record<string, unknown>,
): AnyNode {
  const nextData = { ...(node.data as Record<string, unknown>) };
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) delete nextData[key];
    else nextData[key] = value;
  }
  return {
    ...node,
    data: nextData,
    ...(style !== undefined ? { style } : {}),
  } as AnyNode;
}

/** 是否存在可撤销条目（栈顶非活动事务空占位）。 */
export function selectCanUndo(state: Pick<HistoryState, "undoStack">): boolean {
  const top = state.undoStack[state.undoStack.length - 1];
  return Boolean(top && !top.pending && !isHistoryPatchEmpty(top.patch));
}

/** 是否存在可重做条目。 */
export function selectCanRedo(state: Pick<HistoryState, "redoStack">): boolean {
  const top = state.redoStack[state.redoStack.length - 1];
  return Boolean(top && !top.pending && !isHistoryPatchEmpty(top.patch));
}
