/**
 * 统一历史记录器（specs/canvas/canvas-entity-patch-history.md 规则 2）。
 *
 * 观察 document store 的文档状态转换，生成实体级补丁条目：
 * - `step` / `forceHistory`：独立条目；
 * - 连续写入 300ms 合并（coalesce）；
 * - `withHistoryBatch` 同步批量：整批只占一个条目，批内后续写入更新同一条目；
 * - `historyScope` 会话合并（时间线编辑器）：同 scope 只占一个条目；
 * - 显式事务（拖拽 / 缩放 / 整理 / Agent / 预生成 / 上传）：begin → commit / cancel，
 *   可按 token 吸收作用域内写入；无净变化 commit 自动移除占位空条目。
 */
import {
  type CanvasHistoryPatch,
  diffHistoryStates,
  type DocumentEntities,
  isHistoryPatchEmpty,
} from "./history-patch";
import { useHistoryStore } from "./history-store";

const HISTORY_THROTTLE_MS = 300;

export interface HistoryTransitionOptions {
  skipHistory?: boolean;
  forceHistory?: boolean;
  historyScope?: string;
}

interface ActiveTransaction {
  token: object;
  baseline: DocumentEntities;
  reserved: boolean;
  absorbAll: boolean;
  absorbSkip: boolean;
  touchedNodeIds: Set<string>;
  touchedEdgeIds: Set<string>;
}

let _lastDocument: DocumentEntities = { nodes: [], edges: [] };
let _documentSource: (() => DocumentEntities) | null = null;

/** document store 注册实时文档读取（事务 commit / cancel 时读取当前状态）。 */
export function setHistoryDocumentSource(source: () => DocumentEntities): void {
  _documentSource = source;
}

function currentDocument(): DocumentEntities {
  return _documentSource ? _documentSource() : _lastDocument;
}
let _coalesceToken: object | null = null;
let _coalesceBaseline: DocumentEntities | null = null;
let _lastHistoryTime = 0;

let _syncBatchDepth = 0;
let _syncBatchToken: object | null = null;
let _syncBatchBaseline: DocumentEntities | null = null;

export type HistorySessionOwner = symbol;
let _sessionOwner: HistorySessionOwner | null = null;
const _sessionScopes = new Set<string>();
const _sessionEntries = new Map<string, { token: object; baseline: DocumentEntities }>();

const _activeTransactions = new Map<object, ActiveTransaction>();
let _absorbAllToken: object | null = null;
const _writeTokenStack: object[] = [];

function cloneEntities(entities: DocumentEntities): DocumentEntities {
  return { nodes: [...entities.nodes], edges: [...entities.edges] };
}

function addIdsFromPatch(tx: ActiveTransaction, patch: CanvasHistoryPatch): void {
  for (const change of patch.nodes?.changes ?? []) tx.touchedNodeIds.add(change.id);
  for (const change of patch.edges?.changes ?? []) tx.touchedEdgeIds.add(change.id);
}

/** 并发作用域写入不归 absorbAll 手势：把变更实体登记为手势补丁的排除集合。 */
function excludeFromAbsorbAll(before: DocumentEntities, after: DocumentEntities): void {
  const absorbAll = _absorbAllToken ? _activeTransactions.get(_absorbAllToken) : undefined;
  if (absorbAll) addIdsFromPatch(absorbAll, diffHistoryStates(before, after));
}

function findAbsorbSkipTarget(): ActiveTransaction | null {
  for (let i = _writeTokenStack.length - 1; i >= 0; i -= 1) {
    const tx = _activeTransactions.get(_writeTokenStack[i]!);
    if (tx?.absorbSkip) return tx;
  }
  if (_activeTransactions.size === 1) {
    const only = [..._activeTransactions.values()][0]!;
    if (only.absorbSkip) return only;
  }
  return null;
}

function baselineOfCurrent(): DocumentEntities {
  return cloneEntities(currentDocument());
}

/** 在给定活动事务作用域内执行同步写入（skipHistory 写入归入该事务条目）。 */
export function withHistoryToken<T>(token: object, fn: () => T): T {
  _writeTokenStack.push(token);
  try {
    return fn();
  } finally {
    _writeTokenStack.pop();
  }
}

/** 文档写入后的统一观察入口（before / after 为规范文档实体）。 */
export function recordDocumentTransition(
  before: DocumentEntities,
  after: DocumentEntities,
  options?: HistoryTransitionOptions,
): void {
  // 仅无 document store provider（孤立单测）时维护内存基线；生产由 store 实时读取
  if (!_documentSource) _lastDocument = cloneEntities(after);

  // 显式作用域写入（Agent 工具 / 生成绑定 / 上传瞬态与回填）：不论是否标记 skipHistory
  // 都归入该活动条目，不另起撤销步。手势 absorbAll 期间发生的 scoped 写入还要从
  // 手势补丁中排除，避免同一实体变更被两个条目重复覆盖。
  for (let i = _writeTokenStack.length - 1; i >= 0; i -= 1) {
    const scoped = _activeTransactions.get(_writeTokenStack[i]!);
    if (scoped) {
      const sub = diffHistoryStates(before, after);
      addIdsFromPatch(scoped, sub);
      const absorbAll = _absorbAllToken ? _activeTransactions.get(_absorbAllToken) : undefined;
      if (absorbAll && absorbAll !== scoped) addIdsFromPatch(absorbAll, sub);
      return;
    }
  }

  const scope = options?.historyScope;
  if (!options?.skipHistory && scope !== undefined && _sessionOwner !== null && _sessionScopes.has(scope)) {
    excludeFromAbsorbAll(before, after);
    const existing = _sessionEntries.get(scope);
    if (existing) {
      const patch = diffHistoryStates(existing.baseline, after);
      useHistoryStore.getState().updateEntryPatch(existing.token, patch);
      if (isHistoryPatchEmpty(patch)) _sessionEntries.delete(scope);
    } else {
      const patch = diffHistoryStates(before, after);
      if (isHistoryPatchEmpty(patch)) return;
      const token = {};
      useHistoryStore.getState().pushEntry({ token, patch });
      _sessionEntries.set(scope, { token, baseline: cloneEntities(before) });
    }
    _lastHistoryTime = Date.now();
    return;
  }

  // 吸收全部写入的手势 / 动画事务：只在 commit 时按 baseline → 当前生成补丁
  if (_absorbAllToken !== null && _activeTransactions.has(_absorbAllToken)) {
    return;
  }

  if (options?.skipHistory) {
    const tx = findAbsorbSkipTarget();
    if (tx) addIdsFromPatch(tx, diffHistoryStates(before, after));
    return;
  }

  if (_syncBatchDepth > 0) {
    if (_syncBatchToken && _syncBatchBaseline) {
      const patch = diffHistoryStates(_syncBatchBaseline, after);
      useHistoryStore.getState().updateEntryPatch(_syncBatchToken, patch);
      if (isHistoryPatchEmpty(patch)) {
        _syncBatchToken = null;
        _syncBatchBaseline = null;
      }
    } else {
      const patch = diffHistoryStates(before, after);
      if (isHistoryPatchEmpty(patch)) return;
      const token = {};
      useHistoryStore.getState().pushEntry({ token, patch });
      _syncBatchToken = token;
      _syncBatchBaseline = cloneEntities(before);
    }
    _lastHistoryTime = Date.now();
    return;
  }

  const now = Date.now();
  if (
    !options?.forceHistory &&
    _coalesceToken !== null &&
    _coalesceBaseline !== null &&
    now - _lastHistoryTime <= HISTORY_THROTTLE_MS
  ) {
    const patch = diffHistoryStates(_coalesceBaseline, after);
    useHistoryStore.getState().updateEntryPatch(_coalesceToken, patch);
    if (isHistoryPatchEmpty(patch)) {
      _coalesceToken = null;
      _coalesceBaseline = null;
    }
    return;
  }

  const patch = diffHistoryStates(before, after);
  if (isHistoryPatchEmpty(patch)) return;
  const token = {};
  useHistoryStore.getState().pushEntry({ token, patch });
  _lastHistoryTime = now;
  if (options?.forceHistory) {
    _coalesceToken = null;
    _coalesceBaseline = null;
  } else {
    _coalesceToken = token;
    _coalesceBaseline = cloneEntities(before);
  }
}

// ==================== 显式事务 ====================

export interface BeginHistoryTransactionOptions {
  /** 是否立即在撤销栈占位（Agent 回合 / 预生成 / 上传替换）；否则 commit 时入栈 */
  reserve?: boolean;
  /** 吸收事务期间全部文档转换（拖拽 / 缩放 / 整理），commit 时按 baseline → 当前生成补丁 */
  absorbAll?: boolean;
  /** 吸收事务作用域内的 skipHistory 写入（Agent / 预生成 / 上传替换） */
  absorbSkip?: boolean;
}

/** 开启显式历史事务，返回稳定 token。 */
export function beginHistoryTransaction(options: BeginHistoryTransactionOptions = {}): object {
  const token = {};
  const tx: ActiveTransaction = {
    token,
    baseline: baselineOfCurrent(),
    reserved: Boolean(options.reserve),
    absorbAll: Boolean(options.absorbAll),
    absorbSkip: Boolean(options.absorbSkip),
    touchedNodeIds: new Set(),
    touchedEdgeIds: new Set(),
  };
  _activeTransactions.set(token, tx);
  if (tx.absorbAll) _absorbAllToken = token;
  if (tx.reserved) useHistoryStore.getState().reserveEntry(token);
  // 新离散动作开启：结束上一段连续合并窗口，后续连续写入另起条目
  _coalesceToken = null;
  _coalesceBaseline = null;
  return token;
}

function filterPatchForTouched(tx: ActiveTransaction, full: CanvasHistoryPatch): CanvasHistoryPatch {
  const nodes = full.nodes
    ? {
        changes: full.nodes.changes.filter((change) => tx.touchedNodeIds.has(change.id)),
        ...(full.nodes.beforeOrder && full.nodes.afterOrder
          ? { beforeOrder: full.nodes.beforeOrder, afterOrder: full.nodes.afterOrder }
          : {}),
      }
    : undefined;
  const edges = full.edges
    ? {
        changes: full.edges.changes.filter((change) => tx.touchedEdgeIds.has(change.id)),
        ...(full.edges.beforeOrder && full.edges.afterOrder
          ? { beforeOrder: full.edges.beforeOrder, afterOrder: full.edges.afterOrder }
          : {}),
      }
    : undefined;
  const patch: CanvasHistoryPatch = {};
  if (nodes && (nodes.changes.length > 0 || nodes.afterOrder)) patch.nodes = nodes;
  if (edges && (edges.changes.length > 0 || edges.afterOrder)) patch.edges = edges;
  return patch;
}

/** absorbAll 事务：从 baseline→当前 的全量补丁中排除并发作用域事务已认领的实体。 */
function filterPatchExcluding(tx: ActiveTransaction, full: CanvasHistoryPatch): CanvasHistoryPatch {
  if (tx.touchedNodeIds.size === 0 && tx.touchedEdgeIds.size === 0) return full;
  const nodes = full.nodes
    ? {
        changes: full.nodes.changes.filter((change) => !tx.touchedNodeIds.has(change.id)),
        ...(full.nodes.beforeOrder && full.nodes.afterOrder
          ? { beforeOrder: full.nodes.beforeOrder, afterOrder: full.nodes.afterOrder }
          : {}),
      }
    : undefined;
  const edges = full.edges
    ? {
        changes: full.edges.changes.filter((change) => !tx.touchedEdgeIds.has(change.id)),
        ...(full.edges.beforeOrder && full.edges.afterOrder
          ? { beforeOrder: full.edges.beforeOrder, afterOrder: full.edges.afterOrder }
          : {}),
      }
    : undefined;
  const patch: CanvasHistoryPatch = {};
  if (nodes && (nodes.changes.length > 0 || nodes.afterOrder)) patch.nodes = nodes;
  if (edges && (edges.changes.length > 0 || edges.afterOrder)) patch.edges = edges;
  return patch;
}

/** 定稿事务；返回是否存在非空条目。空补丁自动取消占位条目。 */
export function commitHistoryTransaction(token: object): boolean {
  const tx = _activeTransactions.get(token);
  if (!tx) return false;
  _activeTransactions.delete(token);
  if (_absorbAllToken === token) _absorbAllToken = null;
  const full = diffHistoryStates(tx.baseline, currentDocument());
  const patch = tx.absorbAll ? filterPatchExcluding(tx, full) : filterPatchForTouched(tx, full);
  if (isHistoryPatchEmpty(patch)) {
    if (tx.reserved) useHistoryStore.getState().cancelEntry(token);
    return false;
  }
  if (tx.reserved) {
    useHistoryStore.getState().commitEntry(token, patch);
  } else {
    useHistoryStore.getState().pushEntry({ token, patch });
  }
  return true;
}

/** 取消事务：无净变化时移除活动占位条目（按 token 任意栈位）；已有净变化时仅当 force 才丢弃？禁止。 */
export function cancelHistoryTransaction(token: object, options: { force?: boolean } = {}): boolean {
  const tx = _activeTransactions.get(token);
  if (!tx) return false;
  if (tx.reserved) {
    const full = diffHistoryStates(tx.baseline, currentDocument());
    const patch = tx.absorbAll ? filterPatchExcluding(tx, full) : filterPatchForTouched(tx, full);
    if (!options.force && !isHistoryPatchEmpty(patch)) return false;
  }
  _activeTransactions.delete(token);
  if (_absorbAllToken === token) _absorbAllToken = null;
  if (tx.reserved) return useHistoryStore.getState().cancelEntry(token);
  return true;
}

// ==================== 同步批量 / 会话合并 ====================

export function beginSyncHistoryBatch(): void {
  if (_syncBatchDepth === 0) {
    _syncBatchToken = null;
    _syncBatchBaseline = null;
  }
  _syncBatchDepth += 1;
}

export function endSyncHistoryBatch(): void {
  _syncBatchDepth = Math.max(0, _syncBatchDepth - 1);
  if (_syncBatchDepth === 0) {
    _syncBatchToken = null;
    _syncBatchBaseline = null;
  }
}

export function beginHistorySessionBatch(scope: string): HistorySessionOwner {
  const owner = Symbol("canvas-history-session-batch");
  if (_sessionOwner === null) {
    _sessionOwner = owner;
    _sessionScopes.add(scope);
  }
  return owner;
}

export function endHistorySessionBatch(owner: HistorySessionOwner, scope: string): void {
  if (_sessionOwner !== owner) return;
  _sessionOwner = null;
  _sessionScopes.delete(scope);
  _sessionEntries.delete(scope);
}

/** undo / redo 前只清空连续合并窗口，保留活动事务。 */
export function resetHistoryCoalesce(): void {
  _coalesceToken = null;
  _coalesceBaseline = null;
}

/** undo / redo / clear 或项目切换前重置临时合并窗口（不触碰 undo/redo 栈内容）。 */
function resetHistoryTransient(): void {
  _coalesceToken = null;
  _coalesceBaseline = null;
  _activeTransactions.clear();
  _absorbAllToken = null;
  _writeTokenStack.length = 0;
}

/** 项目切换 / 会话恢复清空历史时同步清空记录器状态。 */
export function resetHistoryRecorder(entities?: DocumentEntities): void {
  resetHistoryTransient();
  _syncBatchDepth = 0;
  _syncBatchToken = null;
  _syncBatchBaseline = null;
  _sessionOwner = null;
  _sessionScopes.clear();
  _sessionEntries.clear();
  _lastHistoryTime = 0;
  if (entities) _lastDocument = cloneEntities(entities);
}

/** 测试用：重置记录器（保留/设置当前文档基线）。 */
export function resetHistoryRecorderForTests(entities: DocumentEntities = { nodes: [], edges: [] }): void {
  useHistoryStore.getState().clear();
  resetHistoryRecorder(entities);
}
