/**
 * 统一历史记录器（specs/canvas/canvas-entity-patch-history.md 规则 2）。
 *
 * 文档写入显式携带 `HistoryOrigin`（无隐式时间窗口 / token 栈推断）：
 * - `step`：独立条目（离散操作，绕过节流并关闭合并窗口）；
 * - `coalesce`：连续写入 300ms 合并；
 * - `batch`：同步批量事务，整批只占一个条目；
 * - `scope`：会话合并（时间线编辑器），同 scope 只占一个条目；
 * - `transaction`：显式事务（拖拽 / 整理 / Agent / 预生成 / 上传），按 token 归属实体；
 * - `skip`：永不进入任何历史条目。
 */
import type { AnyEdge, AnyNode } from "../types";
import {
  applyJsonTransition,
  type CanvasHistoryPatch,
  diffHistoryEntity,
  diffHistoryStates,
  type DocumentEntities,
  type EntityChange,
  isHistoryPatchEmpty,
} from "./history-patch";
import { useHistoryStore } from "./history-store";

const HISTORY_THROTTLE_MS = 300;

export type HistoryOrigin =
  | { kind: "coalesce" }
  | { kind: "step" }
  | { kind: "skip" }
  | { kind: "restore" }
  | { kind: "scope"; scope: string; force?: boolean }
  | { kind: "batch"; token: object }
  | { kind: "transaction"; token: object };

export interface HistoryTransitionOptions {
  origin?: HistoryOrigin;
}

/** 字段路径级归属累积器：基线实体 + 本条目写入路径累积后的实体（null = 本条目删除） */
interface OwnedEntities {
  baseline: DocumentEntities;
  baselineNodeById: Map<string, AnyNode>;
  baselineEdgeById: Map<string, AnyEdge>;
  /** 本条目自身创建 / 删除的实体（顺序补丁归属判定；不含其他来源的增删） */
  createdNodeIds: Set<string>;
  deletedNodeIds: Set<string>;
  createdEdgeIds: Set<string>;
  deletedEdgeIds: Set<string>;
  ownedNodes: Map<string, AnyNode | null>;
  ownedEdges: Map<string, AnyEdge | null>;
}

interface ActiveTransaction extends OwnedEntities {
  token: object;
  /** 事务开启顺序：晚开启的事务快照需要吸收早开启事务的并发写入 */
  seq: number;
  reserved: boolean;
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

let _coalesce: { token: object; owned: OwnedEntities; seq: number } | null = null;
let _lastHistoryTime = 0;

const _batchEntries = new Map<object, { owned: OwnedEntities; seq: number }>();

export type HistorySessionOwner = symbol;
let _sessionOwner: HistorySessionOwner | null = null;
const _sessionScopes = new Set<string>();
const _sessionEntries = new Map<string, { token: object; owned: OwnedEntities; seq: number }>();

const _activeTransactions = new Map<object, ActiveTransaction>();
/** 条目 / 事务创建顺序：晚创建的条目与事务需要吸收早先并发写入 */
let _sequence = 0;

function cloneEntities(entities: DocumentEntities): DocumentEntities {
  return { nodes: [...entities.nodes], edges: [...entities.edges] };
}

function createOwnedEntities(baseline: DocumentEntities): OwnedEntities {
  return {
    baseline,
    baselineNodeById: new Map(baseline.nodes.map((node) => [node.id, node] as const)),
    baselineEdgeById: new Map(baseline.edges.map((edge) => [edge.id, edge] as const)),
    createdNodeIds: new Set(),
    deletedNodeIds: new Set(),
    createdEdgeIds: new Set(),
    deletedEdgeIds: new Set(),
    ownedNodes: new Map(),
    ownedEdges: new Map(),
  };
}

/** 首个转换直接复用实际 before/after 引用初始化 owned 实体（保留不可变引用） */
function seedOwnedFromPatch(owned: OwnedEntities, patch: CanvasHistoryPatch): void {
  for (const change of patch.nodes?.changes ?? []) {
    owned.ownedNodes.set(change.id, change.after ?? null);
    if (!change.before && change.after) owned.createdNodeIds.add(change.id);
    if (change.before && !change.after) owned.deletedNodeIds.add(change.id);
  }
  for (const change of patch.edges?.changes ?? []) {
    owned.ownedEdges.set(change.id, change.after ?? null);
    if (!change.before && change.after) owned.createdEdgeIds.add(change.id);
    if (change.before && !change.after) owned.deletedEdgeIds.add(change.id);
  }
}

/** 把一次写入的实体级 before→after 差异按路径累积进 owned 实体（不吸收其他 origin 的字段） */
function applyOwnedNodeChange(owned: OwnedEntities, change: EntityChange<AnyNode>): void {
  const { id, before, after } = change;
  const baseline = owned.baselineNodeById.get(id);
  const hadOwned = owned.ownedNodes.has(id);
  const current = hadOwned ? owned.ownedNodes.get(id) : baseline ?? null;
  let next: AnyNode | null;
  if (!before) {
    next = after ?? null;
    owned.createdNodeIds.add(id);
    owned.deletedNodeIds.delete(id);
  } else if (!after) {
    // 本事务基线之后由其他来源创建的实体不归本事务所有，删除也不计入本事务
    if (!baseline && !hadOwned) return;
    next = null;
    owned.deletedNodeIds.add(id);
    owned.createdNodeIds.delete(id);
  } else {
    // 其他来源在本事务期间新建的实体：忽略本事务对它的改动，避免撤销本事务删除它
    if (!baseline && !hadOwned) return;
    const base = current ?? before;
    next = applyJsonTransition(base, before, after) as AnyNode;
  }
  owned.ownedNodes.set(id, next);
}

function applyOwnedEdgeChange(owned: OwnedEntities, change: EntityChange<AnyEdge>): void {
  const { id, before, after } = change;
  const baseline = owned.baselineEdgeById.get(id);
  const hadOwned = owned.ownedEdges.has(id);
  const current = hadOwned ? owned.ownedEdges.get(id) : baseline ?? null;
  let next: AnyEdge | null;
  if (!before) {
    next = after ?? null;
    owned.createdEdgeIds.add(id);
    owned.deletedEdgeIds.delete(id);
  } else if (!after) {
    if (!baseline && !hadOwned) return;
    next = null;
    owned.deletedEdgeIds.add(id);
    owned.createdEdgeIds.delete(id);
  } else {
    if (!baseline && !hadOwned) return;
    const base = current ?? before;
    next = applyJsonTransition(base, before, after) as AnyEdge;
  }
  owned.ownedEdges.set(id, next);
}

function accumulateOwnedTransition(owned: OwnedEntities, before: DocumentEntities, after: DocumentEntities): void {
  const sub = diffHistoryStates(before, after);
  for (const change of sub.nodes?.changes ?? []) applyOwnedNodeChange(owned, change);
  for (const change of sub.edges?.changes ?? []) applyOwnedEdgeChange(owned, change);
}

/**
 * 把一次其他来源的文档写入（before→after）叠加到活动事务的快照实体上（基线 + owned），
 * 不改变该事务的 touched 集合与补丁差异：用于处理重叠事务 / skip 写入下，
 * 事务条目 before/after 必须包含其栈位之前已发生的并发变化，避免撤销条目回退他人写入。
 */
function overlayNodeChangeOnTransaction(tx: OwnedEntities, change: EntityChange<AnyNode>): void {
  const { id, before, after } = change;
  if (before && after) {
    const baseline = tx.baselineNodeById.get(id);
    if (baseline) {
      tx.baselineNodeById.set(id, applyJsonTransition(baseline, before, after) as AnyNode);
    }
    if (tx.ownedNodes.has(id)) {
      const owned = tx.ownedNodes.get(id);
      if (owned) {
        tx.ownedNodes.set(id, applyJsonTransition(owned, before, after) as AnyNode);
      }
    }
    return;
  }
  if (before && !after) {
    tx.baselineNodeById.delete(id);
    tx.ownedNodes.delete(id);
    tx.createdNodeIds.delete(id);
    tx.deletedNodeIds.delete(id);
    tx.baseline = {
      ...tx.baseline,
      nodes: tx.baseline.nodes.filter((node) => node.id !== id),
    };
    return;
  }
  if (!before && after && tx.ownedNodes.has(id)) {
    const owned = tx.ownedNodes.get(id);
    if (owned) tx.ownedNodes.set(id, after);
  }
}

function overlayEdgeChangeOnTransaction(tx: OwnedEntities, change: EntityChange<AnyEdge>): void {
  const { id, before, after } = change;
  if (before && after) {
    const baseline = tx.baselineEdgeById.get(id);
    if (baseline) {
      tx.baselineEdgeById.set(id, applyJsonTransition(baseline, before, after) as AnyEdge);
    }
    if (tx.ownedEdges.has(id)) {
      const owned = tx.ownedEdges.get(id);
      if (owned) {
        tx.ownedEdges.set(id, applyJsonTransition(owned, before, after) as AnyEdge);
      }
    }
    return;
  }
  if (before && !after) {
    tx.baselineEdgeById.delete(id);
    tx.ownedEdges.delete(id);
    tx.createdEdgeIds.delete(id);
    tx.deletedEdgeIds.delete(id);
    tx.baseline = {
      ...tx.baseline,
      edges: tx.baseline.edges.filter((edge) => edge.id !== id),
    };
    return;
  }
  if (!before && after && tx.ownedEdges.has(id)) {
    const owned = tx.ownedEdges.get(id);
    if (owned) tx.ownedEdges.set(id, after);
  }
}

function overlaySubOnTransaction(tx: OwnedEntities, sub: CanvasHistoryPatch): void {
  for (const change of sub.nodes?.changes ?? []) overlayNodeChangeOnTransaction(tx, change);
  for (const change of sub.edges?.changes ?? []) overlayEdgeChangeOnTransaction(tx, change);
}

function overlayTransitionOnTransaction(
  tx: OwnedEntities,
  before: DocumentEntities,
  after: DocumentEntities,
): void {
  overlaySubOnTransaction(tx, diffHistoryStates(before, after));
}

/** 事务写入晚于已开启的合并条目（coalesce / scope / batch）时，同步叠加进其累积器 */
function overlayTransactionWriteOnAccumulators(tx: ActiveTransaction, sub: CanvasHistoryPatch): void {
  if (_coalesce && _coalesce.seq > tx.seq) overlaySubOnTransaction(_coalesce.owned, sub);
  for (const entry of _sessionEntries.values()) {
    if (entry.seq > tx.seq) overlaySubOnTransaction(entry.owned, sub);
  }
  for (const batch of _batchEntries.values()) {
    if (batch.seq > tx.seq) overlaySubOnTransaction(batch.owned, sub);
  }
}

/** 当前写入目标条目已存在于历史栈时，把本次写入叠加到位于其上方（更晚）的活动事务快照 */
function overlayWriterEntryOnTransactionsAbove(
  writerToken: object | null,
  before: DocumentEntities,
  after: DocumentEntities,
): void {
  if (!writerToken) return;
  const stack = useHistoryStore.getState().undoStack;
  const writerIndex = stack.findIndex((entry) => entry.token === writerToken);
  if (writerIndex < 0) return;
  for (const tx of _activeTransactions.values()) {
    const txIndex = stack.findIndex((entry) => entry.token === tx.token);
    if (txIndex > writerIndex) overlayTransitionOnTransaction(tx, before, after);
  }
}

/** 非事务 origin 实际写入的已有条目 token（新条目位于所有活动事务上方，无需叠加） */
function existingWriterToken(origin: HistoryOrigin): object | null {
  if (origin.kind === "coalesce") return _coalesce?.token ?? null;
  if (origin.kind === "batch") return _batchEntries.has(origin.token) ? origin.token : null;
  if (origin.kind === "scope") {
    if (_sessionOwner !== null && _sessionScopes.has(origin.scope)) {
      return _sessionEntries.get(origin.scope)?.token ?? null;
    }
    return origin.force ? null : _coalesce?.token ?? null;
  }
  return null;
}

function baselineOfCurrent(): DocumentEntities {
  return cloneEntities(currentDocument());
}

function resetCoalesceWindow(): void {
  _coalesce = null;
}

/** 创建同步批量事务 token（由 withHistoryBatch 负责配对 finish）。 */
export function createHistoryBatchToken(): object {
  return {};
}

/** 结束同步批量事务：释放基线记录。 */
export function finishHistoryBatch(token: object): void {
  _batchEntries.delete(token);
}

function pushStepEntry(before: DocumentEntities, after: DocumentEntities): void {
  const patch = diffHistoryStates(before, after);
  resetCoalesceWindow();
  if (isHistoryPatchEmpty(patch)) return;
  const token = {};
  useHistoryStore.getState().pushEntry({ token, patch });
  _lastHistoryTime = Date.now();
}

/**
 * 条目补丁生成：实体 before/after 只来自 owned 快照（基线 + 本条目写入路径），
 * 不吸收同一实体上的其他 origin 字段；顺序补丁只由本条目增删实体决定。
 */
function ownedPatch(owned: OwnedEntities): CanvasHistoryPatch {
  const nodeChanges: EntityChange<AnyNode>[] = [];
  for (const [id, entity] of owned.ownedNodes) {
    const change = diffHistoryEntity(id, owned.baselineNodeById.get(id), entity ?? undefined);
    if (change) nodeChanges.push(change);
  }
  const edgeChanges: EntityChange<AnyEdge>[] = [];
  for (const [id, entity] of owned.ownedEdges) {
    const change = diffHistoryEntity(id, owned.baselineEdgeById.get(id), entity ?? undefined);
    if (change) edgeChanges.push(change);
  }
  const full = diffHistoryStates(owned.baseline, currentDocument());
  const nodeOrder = ownedOrderPatch(
    owned.createdNodeIds,
    owned.deletedNodeIds,
    full.nodes?.beforeOrder,
    full.nodes?.afterOrder,
  );
  const edgeOrder = ownedOrderPatch(
    owned.createdEdgeIds,
    owned.deletedEdgeIds,
    full.edges?.beforeOrder,
    full.edges?.afterOrder,
  );
  const patch: CanvasHistoryPatch = {};
  if (nodeChanges.length > 0 || nodeOrder) {
    patch.nodes = { changes: nodeChanges, ...(nodeOrder ?? {}) };
  }
  if (edgeChanges.length > 0 || edgeOrder) {
    patch.edges = { changes: edgeChanges, ...(edgeOrder ?? {}) };
  }
  return patch;
}

function historyTokenInUndoStack(token: object): boolean {
  return useHistoryStore.getState().undoStack.some((entry) => entry.token === token);
}

function recordCoalesced(before: DocumentEntities, after: DocumentEntities): void {
  const now = Date.now();
  // 合并窗口条目已不在 undoStack（被撤销 / 被历史变换移除）：旧 owned 基线失效，
  // 基于当前文档重新建步
  if (_coalesce && !historyTokenInUndoStack(_coalesce.token)) resetCoalesceWindow();
  if (_coalesce && now - _lastHistoryTime <= HISTORY_THROTTLE_MS) {
    accumulateOwnedTransition(_coalesce.owned, before, after);
    const patch = ownedPatch(_coalesce.owned);
    useHistoryStore.getState().updateEntryPatch(_coalesce.token, patch);
    if (isHistoryPatchEmpty(patch)) {
      resetCoalesceWindow();
    }
    return;
  }
  const sub = diffHistoryStates(before, after);
  if (isHistoryPatchEmpty(sub)) return;
  const token = {};
  const owned = createOwnedEntities(before);
  seedOwnedFromPatch(owned, sub);
  useHistoryStore.getState().pushEntry({ token, patch: sub });
  _lastHistoryTime = now;
  _coalesce = { token, owned, seq: ++_sequence };
}

function recordBatch(token: object, before: DocumentEntities, after: DocumentEntities): void {
  const existing = _batchEntries.get(token);
  if (!existing) {
    // 同步批量是独立历史步：开始即关闭上一段连续合并窗口
    resetCoalesceWindow();
    const sub = diffHistoryStates(before, after);
    if (isHistoryPatchEmpty(sub)) return;
    const owned = createOwnedEntities(before);
    seedOwnedFromPatch(owned, sub);
    _batchEntries.set(token, { owned, seq: ++_sequence });
    useHistoryStore.getState().pushEntry({ token, patch: sub });
    _lastHistoryTime = Date.now();
    return;
  }
  accumulateOwnedTransition(existing.owned, before, after);
  const patch = ownedPatch(existing.owned);
  const hasEntry =
    useHistoryStore.getState().undoStack.some((entry) => entry.token === token) ||
    useHistoryStore.getState().redoStack.some((entry) => entry.token === token);
  if (isHistoryPatchEmpty(patch)) {
    if (hasEntry) useHistoryStore.getState().updateEntryPatch(token, patch);
    return;
  }
  if (hasEntry) useHistoryStore.getState().updateEntryPatch(token, patch);
  else useHistoryStore.getState().pushEntry({ token, patch });
  _lastHistoryTime = Date.now();
}

function recordScope(scope: string, before: DocumentEntities, after: DocumentEntities): void {
  // 进入会话合并分支即关闭上一段连续合并窗口，避免后续普通写入回填到旧条目
  resetCoalesceWindow();
  let existing = _sessionEntries.get(scope);
  // 会话条目已不在 undoStack（被撤销到 redo / 被历史变换移除）：后续写入必须
  // 基于当前文档新建 undo 步（清空 redo），不能沿用旧 owned 基线或改写 redo 条目
  if (existing && !historyTokenInUndoStack(existing.token)) {
    _sessionEntries.delete(scope);
    existing = undefined;
  }
  if (existing) {
    accumulateOwnedTransition(existing.owned, before, after);
    const patch = ownedPatch(existing.owned);
    useHistoryStore.getState().updateEntryPatch(existing.token, patch);
    if (isHistoryPatchEmpty(patch)) {
      _sessionEntries.delete(scope);
    }
  } else {
    const patch = diffHistoryStates(before, after);
    if (isHistoryPatchEmpty(patch)) return;
    const token = {};
    useHistoryStore.getState().pushEntry({ token, patch });
    const owned = createOwnedEntities(before);
    seedOwnedFromPatch(owned, patch);
    _sessionEntries.set(scope, { token, owned, seq: ++_sequence });
  }
  _lastHistoryTime = Date.now();
}

/**
 * 事务删除实体前折叠并发状态：事务条目 before 快照应包含用户/其他来源在事务期间
 * 对同一实体的非本事务修改（避免撤销事务时丢掉并发编辑）；事务期间其他来源新建的
 * 实体也以最新实时状态作为删除 before，使删除可撤销恢复。
 */
function foldConcurrentNodeDeletion(tx: ActiveTransaction, change: EntityChange<AnyNode>): void {
  if (!change.before || change.after) return;
  const id = change.id;
  const baseline = tx.baselineNodeById.get(id);
  const hadOwned = tx.ownedNodes.has(id);
  const prior = hadOwned ? tx.ownedNodes.get(id) : baseline ?? null;
  if (prior && baseline) {
    const folded = applyJsonTransition(change.before, prior, baseline) as AnyNode;
    tx.baselineNodeById.set(id, folded);
  } else if (!baseline && !hadOwned) {
    tx.baselineNodeById.set(id, change.before);
    tx.baseline = { ...tx.baseline, nodes: [...tx.baseline.nodes, change.before] };
  }
}

function foldConcurrentEdgeDeletion(tx: ActiveTransaction, change: EntityChange<AnyEdge>): void {
  if (!change.before || change.after) return;
  const id = change.id;
  const baseline = tx.baselineEdgeById.get(id);
  const hadOwned = tx.ownedEdges.has(id);
  const prior = hadOwned ? tx.ownedEdges.get(id) : baseline ?? null;
  if (prior && baseline) {
    const folded = applyJsonTransition(change.before, prior, baseline) as AnyEdge;
    tx.baselineEdgeById.set(id, folded);
  } else if (!baseline && !hadOwned) {
    tx.baselineEdgeById.set(id, change.before);
    tx.baseline = { ...tx.baseline, edges: [...tx.baseline.edges, change.before] };
  }
}

function transformOwnedNodeEntity(
  owned: OwnedEntities,
  nodeId: string,
  transform: (node: AnyNode) => AnyNode,
): void {
  const baseline = owned.baselineNodeById.get(nodeId);
  if (baseline) {
    const next = transform(baseline);
    if (next !== baseline) {
      owned.baselineNodeById.set(nodeId, next);
      owned.baseline = {
        ...owned.baseline,
        nodes: owned.baseline.nodes.map((node) => (node.id === nodeId ? next : node)),
      };
    }
  }
  if (owned.ownedNodes.has(nodeId)) {
    const current = owned.ownedNodes.get(nodeId);
    if (current) {
      const next = transform(current);
      if (next !== current) owned.ownedNodes.set(nodeId, next);
    }
  }
}

/**
 * 变换所有活动事务与合并累积器中的节点快照（不写文档）。用于整理动画完成 / 取消时
 * 同步已删除或并发编辑节点：除当前动画事务只推进 owned 外，其余活动事务同时更新
 * baseline 与 owned，避免它们稍后提交时用旧插值位置覆盖历史快照。
 */
export function transformActiveNodeSnapshots(
  nodeId: string,
  transform: (node: AnyNode) => AnyNode,
  options: { onlyOwnedToken?: object } = {},
): void {
  for (const tx of _activeTransactions.values()) {
    if (options.onlyOwnedToken === tx.token) {
      const current = tx.ownedNodes.get(nodeId);
      if (current) {
        const next = transform(current);
        if (next !== current) tx.ownedNodes.set(nodeId, next);
      }
    } else {
      transformOwnedNodeEntity(tx, nodeId, transform);
    }
  }
  if (_coalesce) transformOwnedNodeEntity(_coalesce.owned, nodeId, transform);
  for (const entry of _sessionEntries.values()) {
    transformOwnedNodeEntity(entry.owned, nodeId, transform);
  }
  for (const batch of _batchEntries.values()) {
    transformOwnedNodeEntity(batch.owned, nodeId, transform);
  }
}

/** 将已不在当前文档中的基线连线登记为事务删除（并清理事务之后历史快照中的该连线变化）。 */
export function markTransactionEdgesDeleted(token: object, edgeIds: Iterable<string>): void {
  const tx = _activeTransactions.get(token);
  if (!tx) return;
  const ids = [...edgeIds];
  if (ids.length === 0) return;
  const history = useHistoryStore.getState();
  for (const id of ids) {
    const baseline = tx.baselineEdgeById.get(id);
    const hadOwned = tx.ownedEdges.has(id);
    if (baseline || hadOwned) {
      tx.ownedEdges.set(id, null);
      tx.deletedEdgeIds.add(id);
      tx.createdEdgeIds.delete(id);
    }
    if (tx.reserved) history.removeEdgeSnapshots(new Set([id]), token);
  }
}

/**
 * 不进入历史的文档写入（显式 skip / 迟到且事务已定稿或取消的写入）：
 * 所有已定稿历史快照与活动累积器必须同步包含它，撤销任意条目时不得回退
 * 异步尺寸 / 元数据 / 归一化结果，也不能静默丢失同步。
 */
function syncSkippedTransition(before: DocumentEntities, after: DocumentEntities): void {
  const sub = diffHistoryStates(before, after);
  const history = useHistoryStore.getState();
  if (history.undoStack.length > 0 || history.redoStack.length > 0) {
    for (const change of sub.nodes?.changes ?? []) {
      if (change.before && change.after) {
        history.transformNodeSnapshots(
          change.id,
          (node) => applyJsonTransition(node, change.before, change.after) as AnyNode,
        );
      } else if (change.before && !change.after) {
        history.removeNodeSnapshots(new Set([change.id]));
      }
    }
    for (const change of sub.edges?.changes ?? []) {
      if (change.before && change.after) {
        history.transformEdgeSnapshots(
          change.id,
          (edge) => applyJsonTransition(edge, change.before, change.after) as AnyEdge,
        );
      } else if (change.before && !change.after) {
        history.removeEdgeSnapshots(new Set([change.id]));
      }
    }
  }
  for (const tx of _activeTransactions.values()) {
    overlaySubOnTransaction(tx, sub);
  }
  if (_coalesce) overlaySubOnTransaction(_coalesce.owned, sub);
  for (const entry of _sessionEntries.values()) {
    overlaySubOnTransaction(entry.owned, sub);
  }
  for (const batch of _batchEntries.values()) {
    overlaySubOnTransaction(batch.owned, sub);
  }
}

/** 文档写入后的统一观察入口（before / after 为规范文档实体；origin 由写入方显式提供）。 */
export function recordDocumentTransition(
  before: DocumentEntities,
  after: DocumentEntities,
  options?: HistoryTransitionOptions,
): void {
  // 仅无 document store provider（孤立单测）时维护内存基线；生产由 store 实时读取
  if (!_documentSource) _lastDocument = cloneEntities(after);

  const origin = options?.origin ?? { kind: "coalesce" };
  // 历史恢复写入：只落文档，不进入历史也不得反向改写历史快照（否则撤销/重做会自我覆盖）
  if (origin.kind === "restore") return;
  if (origin.kind === "skip") {
    syncSkippedTransition(before, after);
    return;
  }

  if (origin.kind === "transaction") {
    const tx = _activeTransactions.get(origin.token);
    if (!tx) {
      // 事务已定稿 / 取消（迟到异步写入仍携带旧 token）：不能静默丢弃快照同步
      syncSkippedTransition(before, after);
      return;
    }
    const sub = diffHistoryStates(before, after);
    for (const change of sub.nodes?.changes ?? []) {
      if (change.before && !change.after) foldConcurrentNodeDeletion(tx, change);
      applyOwnedNodeChange(tx, change);
      if (!tx.reserved) continue;
      if (change.before && change.after) {
        // 事务在用户步骤之后写入同一实体时，把本次写入差异同步进事务之后创建的
        // 历史快照（undo 用户步骤时仍保留事务写入）；删除实体则从这些快照移除。
        useHistoryStore.getState().transformNodeSnapshots(
          change.id,
          (node) => applyJsonTransition(node, change.before, change.after) as AnyNode,
          tx.token,
        );
      } else if (change.before && !change.after) {
        useHistoryStore.getState().removeNodeSnapshots(new Set([change.id]), tx.token);
      }
    }
    for (const change of sub.edges?.changes ?? []) {
      if (change.before && !change.after) foldConcurrentEdgeDeletion(tx, change);
      applyOwnedEdgeChange(tx, change);
      if (!tx.reserved) continue;
      if (change.before && change.after) {
        useHistoryStore.getState().transformEdgeSnapshots(
          change.id,
          (edge) => applyJsonTransition(edge, change.before, change.after) as AnyEdge,
          tx.token,
        );
      } else if (change.before && !change.after) {
        useHistoryStore.getState().removeEdgeSnapshots(new Set([change.id]), tx.token);
      }
    }
    overlayTransactionWriteOnAccumulators(tx, sub);
    for (const other of _activeTransactions.values()) {
      if (other !== tx && other.seq > tx.seq) {
        overlaySubOnTransaction(other, sub);
      }
    }
    return;
  }

  overlayWriterEntryOnTransactionsAbove(existingWriterToken(origin), before, after);

  if (origin.kind === "batch") {
    recordBatch(origin.token, before, after);
    return;
  }

  if (origin.kind === "scope") {
    if (_sessionOwner !== null && _sessionScopes.has(origin.scope)) {
      recordScope(origin.scope, before, after);
      return;
    }
    if (origin.force) pushStepEntry(before, after);
    else recordCoalesced(before, after);
    return;
  }

  if (origin.kind === "step") {
    pushStepEntry(before, after);
    return;
  }

  recordCoalesced(before, after);
}

// ==================== 显式事务 ====================

export interface BeginHistoryTransactionOptions {
  /** 是否立即在撤销栈占位（Agent 回合 / 预生成 / 上传替换 / 拖拽 / 整理）；否则 commit 时入栈 */
  reserve?: boolean;
}

/** 开启显式历史事务，返回稳定 token。 */
export function beginHistoryTransaction(options: BeginHistoryTransactionOptions = {}): object {
  const token = {};
  const baseline = baselineOfCurrent();
  const tx: ActiveTransaction = {
    ...createOwnedEntities(baseline),
    token,
    seq: ++_sequence,
    reserved: Boolean(options.reserve),
  };
  _activeTransactions.set(token, tx);
  if (tx.reserved) useHistoryStore.getState().reserveEntry(token);
  // 新离散动作开启：结束上一段连续合并窗口，后续连续写入另起条目
  resetCoalesceWindow();
  return token;
}

/**
 * 顺序补丁只有在增删实体全部由本事务触达时才归属本事务；并发新增 / 删除导致的
 * 顺序变化不能泄漏进旧条目。纯重排（无增删）不由普通事务产生，同样不携带。
 */
function ownedOrderPatch(
  created: ReadonlySet<string>,
  deleted: ReadonlySet<string>,
  beforeOrder: string[] | undefined,
  afterOrder: string[] | undefined,
): { beforeOrder: string[]; afterOrder: string[] } | null {
  if (!beforeOrder || !afterOrder) return null;
  const beforeSet = new Set(beforeOrder);
  const afterSet = new Set(afterOrder);
  const added = afterOrder.filter((id) => !beforeSet.has(id));
  const removed = beforeOrder.filter((id) => !afterSet.has(id));
  if (added.length === 0 && removed.length === 0) return null;
  // 增删必须全部由本条目自身造成；其他来源的新增 / 删除不得归入本条目顺序补丁
  if (!added.every((id) => created.has(id))) return null;
  if (!removed.every((id) => deleted.has(id))) return null;
  return { beforeOrder, afterOrder };
}

/**
 * 事务补丁：实体 before/after 来自字段级 owned 快照（基线 + 本事务写入路径），
 * 不吸收同一实体上的并发用户编辑；顺序补丁只由本事务增删实体决定。
 */
function transactionPatch(tx: ActiveTransaction): CanvasHistoryPatch {
  return ownedPatch(tx);
}

/** 定稿事务；返回是否存在非空条目。空补丁自动取消占位条目。 */
export function commitHistoryTransaction(token: object): boolean {
  const tx = _activeTransactions.get(token);
  if (!tx) return false;
  _activeTransactions.delete(token);
  const patch = transactionPatch(tx);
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

/** 取消事务：无净变化时移除活动占位条目（按 token 任意栈位）；已有净变化时仅当 force 才丢弃。 */
export function cancelHistoryTransaction(token: object, options: { force?: boolean } = {}): boolean {
  const tx = _activeTransactions.get(token);
  if (!tx) return false;
  if (tx.reserved && !options.force) {
    const patch = transactionPatch(tx);
    if (!isHistoryPatchEmpty(patch)) return false;
  }
  _activeTransactions.delete(token);
  if (tx.reserved) return useHistoryStore.getState().cancelEntry(token);
  return true;
}

// ==================== 会话合并 ====================

export function beginHistorySessionBatch(scope: string): HistorySessionOwner {
  const owner = Symbol("canvas-history-session-batch");
  if (_sessionOwner === null) {
    _sessionOwner = owner;
    _sessionScopes.add(scope);
    resetCoalesceWindow();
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
  resetCoalesceWindow();
}

/** undo / redo / clear 或项目切换前重置临时合并窗口（不触碰 undo/redo 栈内容）。 */
function resetHistoryTransient(): void {
  resetCoalesceWindow();
  _activeTransactions.clear();
  _batchEntries.clear();
}

/** 项目切换 / 会话恢复清空历史时同步清空记录器状态。 */
export function resetHistoryRecorder(entities?: DocumentEntities): void {
  resetHistoryTransient();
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
