/**
 * SaveManager - 画布保存的唯一入口（specs/canvas/canvas-save-operations-sync.md、
 * specs/canvas/canvas-operations-convergence.md）。
 *
 * 协议：相对「已确认基线」生成带 before / expected 基线的 operations → 写前落盘本地记录 →
 * `PATCH /api/canvas/projects/{id}/operations`（携带 mutationId / lease / operations）。
 * 服务端按逐操作目标值收敛；响应丢失、断网、刷新后按原批次重放（mutationId 回执幂等）。
 *
 * 不变量：
 *  1. 内容有主 —— 按 canvasProjectId（画布内容所属项目）寻址，与 UI 激活态解耦；
 *     派发即定格（批次与所有者同一同步 tick 捕获），项目切换窗口期不可能把 A 的内容发给 B。
 *  2. 写通道单飞 —— 服务端写请求任意时刻至多一个（entities/project.runProjectWrite 串行）。
 *  3. 服务端是「已确认内容」的唯一权威；未确认改动先进入本地记录（IndexedDB），
 *     不再只存在于内存——刷新 / 关闭 / 崩溃 / 断网 / 被抢占后由本地记录重放恢复。
 *  4. 只有持有编辑权租约的页面写本地记录与重放；expired 后停止写入与提交。
 *
 * 页面卸载不发网络请求（无 keepalive / 无卸载增量）；本地记录 flush 才是「不丢」的根。
 * 不依赖 React component 生命周期，仅支持登录用户。
 */

import {
  applyCanvasOperations,
  CANVAS_MUTATION_ID_MAX_LENGTH,
  CANVAS_MUTATION_ID_MIN_LENGTH,
  CANVAS_MUTATION_RECEIPT_TTL_MS,
  CANVAS_OPERATIONS_MAX_PER_REQUEST,
  canvasJsonEqual as jsonValueEqual,
  type CanvasOperation,
  type CanvasOperationsRequest,
  type CanvasOperationsResponse,
} from "@leosa/shared/canvas-document-ops";
import { canvasSnapshotHash } from "@leosa/shared/canvas-snapshot";

import { getProjectRevision, runProjectWrite, updateProjectRevision } from "@/entities/project";
import { parseErrorBody } from "@/lib/api/error-message";
import { showGlobalNotification } from "@/lib/global-notification";
import i18n from "@/lib/i18n/config";
import { currentAccountKey, onSessionChange } from "@/lib/session-lifecycle";
import { parseRetryAfterMs } from "@/lib/utils/retry-after";

import { parseCanvasDocument } from "../session/project-payload";
import { useSaveRecoveryStore } from "../session/save-recovery-store";
import { useSessionExpiredStore } from "../session/session-expired-store";
import { isUnresolvedUploadNode } from "../shared/upload-state";
import {
  getCanvasAgentModel,
  getCanvasProjectId,
  replaceDocumentFromLocalRecord,
  takeCanvasSnapshot,
} from "../stores/canvas-document-store";
import { getNodeUpload } from "../stores/canvas-runtime-store";
import type { CanvasData, CanvasSaveSnapshot } from "../types";
import { clearCanvasLease, getCanvasLease } from "./canvas-lease";
import {
  diffCanvasDocuments,
  normalizeCanvasDocument,
  splitCanvasOperations,
} from "./canvas-operations";
import { saveProjectOperationsRaw } from "./project-transport";
import { subscribeCanvasSaveIntent } from "./save-intent";
import {
  CANVAS_SAVE_PENDING_VERSION,
  type CanvasSavePendingBatch,
  deleteCanvasSaveRecord,
  readCanvasSaveRecord,
  writeCanvasSaveRecord,
} from "./save-journal";

const SAVE_DELAY = 2000;
const SAVE_DELAY_IMMEDIATE = 100;
/** undo/redo 专用延迟，比 immediate 稍长以合并连续撤销/重做 */
const SAVE_DELAY_UNDO = 500;
/**
 * 持续操作时的强制保存上限（ms）：保证距本轮首次改脏不超过该值必存一次。
 */
const MAX_SAVE_WAIT = 10000;
/** flushAndWait 单次等待当前保存的上限（ms）：宁可超时放行，也不能让项目切换永久挂起 */
const FLUSH_WAIT_TIMEOUT = 5000;
/** 本地文档节流写入窗口（ms，≤500ms，规则 7.2） */
const JOURNAL_DOC_PERSIST_DELAY = 400;
/** 可重试失败退避（规则 9.1）：2s / 4s / 8s / 16s / 30s 上限，带 ±20% 抖动 */
const RETRY_BASE_DELAYS_MS = [2000, 4000, 8000, 16000, 30000] as const;
const RETRY_JITTER_MIN = 0.8;
const RETRY_JITTER_MAX = 1.2;
/** 429 的 Retry-After 等待上限（ms）：与退避上限一致，网关值不得无限拉长等待 */
const MAX_SAVE_RETRY_AFTER_MS = 30_000;
/**
 * 单次保存请求超时（ms）：超时中止请求并按可重试失败退避。
 * 同批次重试沿用同一 mutationId，服务端可能已提交的结果由幂等回执保证不重复应用。
 */
const SAVE_REQUEST_TIMEOUT_MS = 30_000;

/** 非租约类明确拒绝（规则 6.2）：保留本地记录、停止自动提交，进入恢复流程 */
const NON_LEASE_REJECTION_REASONS = new Set([
  "canvas.field_conflict",
  "canvas.mutation_id_reused",
  "canvas.object_missing",
  "canvas.object_conflict",
  "canvas.invalid_operation",
]);

/** 给等待加超时上限；超时后放行调用方并记录告警，其余失败原样传播 */
function withTimeout(p: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      console.warn("[SaveManager] flushAndWait timed out after", ms, "ms");
      resolve();
    }, ms);
    p.then(
      () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 服务端当前 revision（项目不在列表内存时按 1 处理） */
function currentRevision(projectId: string): number {
  return getProjectRevision(projectId) ?? 1;
}

function createMutationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function isPendingFresh(pending: CanvasSavePendingBatch): boolean {
  const createdAt = pending.createdAt;
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return false;
  return Date.now() - createdAt <= CANVAS_MUTATION_RECEIPT_TTL_MS;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPathArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every((segment) => typeof segment === "string" && segment.length > 0);
}

/** 待同步批次的 operations 必须符合当前协议形状（不含 before/expected 的旧形状视为无效 pending）。 */
function isValidPendingOperation(value: unknown): boolean {
  if (!isPlainRecord(value) || typeof value.type !== "string") return false;
  switch (value.type) {
    case "create_node":
      return isPlainRecord(value.node);
    case "create_edge":
      return isPlainRecord(value.edge);
    case "patch_node": {
      if (typeof value.id !== "string") return false;
      const set = value.set;
      const unset = value.unset;
      if (set !== undefined && (!Array.isArray(set) || !set.every((entry) =>
        isPlainRecord(entry) && isPathArray(entry.path) &&
        Object.prototype.hasOwnProperty.call(entry, "value") && entry.value !== undefined
      ))) return false;
      if (unset !== undefined && (!Array.isArray(unset) || !unset.every((entry) =>
        isPlainRecord(entry) && isPathArray(entry.path)
      ))) return false;
      return true;
    }
    case "remove_node":
      return typeof value.id === "string" && isPlainRecord(value.expected);
    case "replace_edge":
      return typeof value.id === "string" && isPlainRecord(value.edge) && isPlainRecord(value.expected);
    case "remove_edge":
      return typeof value.id === "string" && isPlainRecord(value.expected);
    case "set_field":
      return typeof value.field === "string" &&
        Object.prototype.hasOwnProperty.call(value, "value") && value.value !== undefined;
    default:
      return false;
  }
}

function isValidPendingShape(value: unknown): value is CanvasSavePendingBatch {
  if (typeof value !== "object" || value === null) return false;
  const pending = value as Partial<CanvasSavePendingBatch>;
  if (
    pending.version !== CANVAS_SAVE_PENDING_VERSION ||
    typeof pending.mutationId !== "string" ||
    pending.mutationId.length < CANVAS_MUTATION_ID_MIN_LENGTH ||
    pending.mutationId.length > CANVAS_MUTATION_ID_MAX_LENGTH
  ) {
    return false;
  }
  if (typeof pending.baseRevision !== "number" || !Number.isInteger(pending.baseRevision) || pending.baseRevision < 0) return false;
  if (typeof pending.snapshotHash !== "string" || pending.snapshotHash.length === 0) return false;
  if (typeof pending.createdAt !== "number" || !Number.isFinite(pending.createdAt)) return false;
  if (
    !Array.isArray(pending.operations) ||
    pending.operations.length === 0 ||
    pending.operations.length > CANVAS_OPERATIONS_MAX_PER_REQUEST ||
    !pending.operations.every(isValidPendingOperation)
  ) {
    return false;
  }
  // 快照必须是一份合法画布文档（与握手快照同一信任边界），否则确认后无法推进基线
  return parseCanvasDocument(pending.snapshot) !== null;
}

/**
 * 从规范保存快照中剔除未解决上传占位（只存在于当前页面会话的临时节点）及悬空边。
 * 文档实体已在 store 边界剥离全部运行态字段，保存器不再做第二套字段清洗。
 */
function savableDocument(snapshot: CanvasSaveSnapshot) {
  const removed = new Set(
    snapshot.nodes
      .filter((n) => isUnresolvedUploadNode(n, getNodeUpload(n.id)))
      .map((n) => n.id),
  );
  return {
    ...snapshot,
    nodes: snapshot.nodes.filter((n) => !removed.has(n.id)),
    edges: snapshot.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)),
  };
}

/** 从当前画布构建待保存快照（规范实体，未规范化） */
function buildCanvasData(): CanvasData {
  const clean = savableDocument(takeCanvasSnapshot());
  return {
    nodes: clean.nodes,
    edges: clean.edges,
    viewport: clean.viewport,
    minimapVisible: clean.minimapVisible,
    snapEnabled: clean.snapEnabled,
    agentModel: getCanvasAgentModel(),
  };
}

/** 当前本地文档（按 JSON 值语义规范化，与服务端存储 / 本地记录形态一致） */
function readCurrentDocument(): CanvasData {
  return normalizeCanvasDocument(buildCanvasData());
}

/**
 * 保存相位：SaveManager 既有字段的纯函数派生，供项目工具条卡片内的保存状态指示器订阅。
 * unknown = 无所有者 / 基线未建立 / 本地记录检查中；expired / blocked / offline 为保存停用态；
 * saving = 批次请求在途；unsaved = 存在未确认差异或待重试批次；saved = 当前快照已落库。
 */
export type CanvasSavePhase =
  | "unknown"
  | "expired"
  | "blocked"
  | "offline"
  | "saving"
  | "unsaved"
  | "saved";

type PendingOrigin = "journal" | "save";

type SendAttemptResult = { kind: "skipped" } | { kind: "response"; res: Response | null };

/** 最近一次成功落盘 / 读取的本地记录覆盖状态（beforeunload 只比较该状态与当前内存状态） */
interface PersistedJournalState {
  document: CanvasData;
  pending: CanvasSavePendingBatch | null;
}

class SaveManager {
  private dirty = false;
  private saving = false;
  /** 是否离线：离线时暂停自动保存，恢复在线后立即补存 */
  private offline = false;
  /**
   * 编辑权已失效：其他页面实例的握手轮换了租约令牌（收到 `canvas.editor_lease_lost` /
   * evict）。此后内容无处可写，停用一切后续保存与本地记录写入，由过期弹窗引导刷新。
   * 本地记录中已有内容保留，刷新后由新会话重放/恢复。
   */
  private expired = false;
  /** 会话失效（401）：内容保留在本地记录与内存，等待重新登录后写回 */
  private authBlocked = false;
  /** 握手基线已建立（服务端快照已采纳） */
  private baselineReady = false;
  /** 本地记录读取 / 重放进行中：完成前不得发布 saved */
  private hydrating = false;
  /** 已确认基线文档与对应 revision */
  private baselineDocument: CanvasData | null = null;
  private baselineRevision = 0;
  /** 当前未确认批次（同一时刻至多一个在途 / 待重试批次） */
  private pendingBatch: CanvasSavePendingBatch | null = null;
  private pendingOrigin: PendingOrigin | null = null;
  /** 下一个新建批次（attemptSave 生成）的来源：恢复本地修改重建的批次沿用 journal，其余为 save */
  private nextBatchOrigin: PendingOrigin = "save";
  /** 会话开始时本地记录检查的 promise（页面在它完成前保持加载门，不暴露画布） */
  private hydrationPromise: Promise<void> | null = null;
  /** 非租约类拒绝后停止自动提交（保留记录；用户选择恢复/放弃或关闭提示后仍不自动提交） */
  private recoveryRequired = false;
  /** 单条操作导致请求体超限：停止自动提交；新的编辑解除暂停并重新计算 diff（规则 6.2） */
  private sizePaused = false;
  /** 本地记录读取失败（IndexedDB 不可用 / 超时 / 读取异常）：本页停用本地记录读写，不覆盖已有记录 */
  private journalSyncDisabled = false;
  /** 当前保存会话所属账号：建立基线时捕获，账号退出 / 切换时用于按旧账号收尾本地记录 */
  private ownerUserId: string | null = null;
  /**
   * 最近一次成功落盘（或读取）的本地记录覆盖状态；null 表示无法确认本地记录覆盖当前内存状态。
   * beforeunload 据此判断离开是否真的可能丢改动，而不是仅凭内存 dirty / pending / saving。
   */
  private persistedJournalState: PersistedJournalState | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private visibilitySaveTimer: ReturnType<typeof setTimeout> | null = null;
  private journalDocTimer: ReturnType<typeof setTimeout> | null = null;
  private registered = false;
  private savePromise: Promise<void> | null = null;
  /** 当前在途保存请求的中止控制器（请求超时 / 会话切换 / 过期时中止） */
  private activeAbort: AbortController | null = null;
  /** 在途期间收到的保存诉求 / 新编辑：当前批次收尾后补跑 */
  private pendingSaveRequested = false;
  /** 本轮 dirty 的起始时刻（ms），配合 MAX_SAVE_WAIT 限制保存延迟上限 */
  private dirtySince: number | null = null;
  /** 当前批次请求在途时的所有者（相位归属过滤）；resetForProjectSwitch 清空 */
  private savingProjectId: string | null = null;
  private retryAttempt = 0;
  /**
   * 画布内容代际：每次 resetForProjectSwitch 递增。
   * 上一会话在途保存 / 本地记录异步回调的迟到结果必须按代际丢弃，
   * 不得污染重进后新会话的相位、基线与 dirty。
   */
  private sessionEpoch = 0;
  /** 本地记录写入串行链（保证顺序：write-ahead 先于后续覆盖） */
  private journalTail: Promise<void> = Promise.resolve();
  /** 相位订阅者；只在相位变化时通知。 */
  private statusListeners = new Set<() => void>();
  private lastPhase: CanvasSavePhase = "unknown";
  /** 画布路由是否活跃：/inspirations、/project 等非画布页面不得弹离开确认。 */
  private unloadPromptEligible = false;
  /** 编辑器草稿是否存在未保存修改（关闭/刷新会丢，并入离开确认）。 */
  private transientUnsaved = false;

  // ==================== 公开接口 ====================

  /** 标记改脏 - 2s trailing save（连续操作：拖拽/打字/缩放） */
  markDirty(): void {
    this.setDirty(SAVE_DELAY);
  }

  /** 标记改脏 - 100ms trailing save（离散操作：增删节点/编组/粘贴/连接） */
  markDirtyImmediate(): void {
    this.setDirty(SAVE_DELAY_IMMEDIATE);
  }

  /** 标记改脏 - 500ms trailing save（撤销/重做：合并连续 Ctrl+Z / Ctrl+Y） */
  markDirtyUndo(): void {
    this.setDirty(SAVE_DELAY_UNDO);
  }

  private setDirty(delay: number): void {
    if (this.expired) return;
    // 新的编辑意味着内容再次变化：允许重新尝试保存（会话可能已恢复）
    this.authBlocked = false;
    // 请求体超限暂停：新的编辑解除暂停，下一次保存会按当前文档重新计算 diff
    this.sizePaused = false;

    if (!this.dirty) {
      this.dirty = true;
      this.registerFlushOnce();
    }
    if (this.dirtySince === null) this.dirtySince = Date.now();
    this.persistJournalDocumentSoon();
    if (!this.hydrating && !this.recoveryRequired) this.resetTimer(delay);
    this.publishSavePhase();
  }

  /**
   * 切换 / 重载画布内容前调用（restoreFromProject 换 owner 之前）。
   * 语义：未派发的尾部编辑不随新内容派发保存——清空全部派发状态。
   * 过期态默认一并解除（真正的项目切换）；同项目的服务端数据恢复必须传
   * clearExpired: false。
   */
  resetForProjectSwitch(options?: { clearExpired?: boolean }): void {
    const clearExpired = options?.clearExpired ?? true;
    // 切换前把尚未落盘的本地文档 / 在途批次写入旧项目的本地记录（离线 / 节流窗口内离开不丢）
    this.flushJournalBeforeReset();
    // 旧会话在途保存立即中止（服务端可能已提交，重放由同 mutationId 回执保证幂等）
    this.activeAbort?.abort();
    this.activeAbort = null;
    this.dirty = false;
    this.expired = clearExpired ? false : this.expired;
    this.authBlocked = false;
    this.dirtySince = null;
    this.pendingSaveRequested = false;
    this.savingProjectId = null;
    this.sessionEpoch += 1;
    this.retryAttempt = 0;
    this.baselineReady = false;
    this.hydrating = false;
    this.baselineDocument = null;
    this.baselineRevision = 0;
    this.pendingBatch = null;
    this.pendingOrigin = null;
    this.nextBatchOrigin = "save";
    this.hydrationPromise = null;
    this.recoveryRequired = false;
    this.sizePaused = false;
    this.journalSyncDisabled = false;
    this.persistedJournalState = null;
    this.transientUnsaved = false;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.visibilitySaveTimer) {
      clearTimeout(this.visibilitySaveTimer);
      this.visibilitySaveTimer = null;
    }
    if (this.journalDocTimer) {
      clearTimeout(this.journalDocTimer);
      this.journalDocTimer = null;
    }
    if (clearExpired) {
      useSessionExpiredStore.getState().resetExpired();
    }
    useSaveRecoveryStore.getState().reset();
    this.ownerUserId = null;
    this.publishSavePhase();
  }

  /**
   * 账号退出 / 切换（含 401 全局登出）：
   * 1. 先按旧账号把当前文档与待同步批次快照写入旧账号本地记录（resetForProjectSwitch 的
   *    flushJournalBeforeReset 使用 ownerUserId，不依赖已经变化的当前账号）；
   * 2. 结束旧会话（中止在途保存、清定时器、递增代际、清基线 / pending / 恢复态），
   *    避免旧内容在新账号登录后被定时器 / flushOnHide 写入新账号 scope 记录或发往旧项目。
   * 仅在确实存在已建立会话时执行；未建立基线的登录 / 登出不触碰任何状态。
   */
  handleSessionChange(): void {
    if (this.ownerUserId === null) return;
    const projectId = getCanvasProjectId();
    this.resetForProjectSwitch();
    if (projectId !== null) clearCanvasLease(projectId);
  }

  /**
   * 等待当前保存收敛（有整体截止时间兜底）。失败 / 超时不阻塞调用方：
   * 本地记录已保障「不丢」，它不再是防丢手段。
   */
  async flushAndWait(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    // 显式 flush 是重新尝试的时机：会话可能已经恢复；并按规则 9.1 重置退避
    this.authBlocked = false;
    this.retryAttempt = 0;
    // 无论网络保存是否被暂停（离线 / 登录失效 / 超限 / 冲突），先把最新本地文档写入本地记录；
    // syncJournalRecord 自身已收敛失败（不 reject），withTimeout 超时也会放行，不能因本地记录
    // 异常挂起导航或让调用方误判已写入的绑定 / 事务失败
    await withTimeout(this.syncJournalRecord(), FLUSH_WAIT_TIMEOUT);
    this.publishSavePhase();
    const deadline = Date.now() + FLUSH_WAIT_TIMEOUT * 3;
    const remaining = () => deadline - Date.now();
    while ((this.saving || this.dirty || this.pendingBatch !== null) && remaining() > 0) {
      if (this.expired || this.hydrating || this.recoveryRequired || this.sizePaused) break;
      if (!this.canAutoSave()) break;
      try {
        if (this.saving && this.savePromise) {
          await withTimeout(this.savePromise, Math.min(FLUSH_WAIT_TIMEOUT, remaining()));
          if (this.pendingBatch && !this.saving) break;
          continue;
        }
        const budget = remaining();
        if (budget <= 0) break;
        if (this.dirty || this.pendingBatch) {
          this.clearSaveTimer();
          await withTimeout(this.attemptSave(), Math.min(FLUSH_WAIT_TIMEOUT, budget));
          // 本次尝试失败已排程退避时不再空转（调用方不再等待；本地记录已落盘）
          if (this.pendingBatch && !this.saving) break;
        } else {
          break;
        }
      } catch (e) {
        console.error("[SaveManager] flushAndWait failed:", e);
        return;
      }
    }
  }

  /**
   * 页面进入后台（切换标签页、最小化、关闭前）：先 flush 本地记录，
   * 再经普通请求（页面仍存活，不用 keepalive）触发一次保存。
   */
  flushOnHide(): void {
    this.authBlocked = false;
    this.retryAttempt = 0;
    void this.syncJournalRecord();
    if (this.canAutoSave() && (this.dirty || this.pendingBatch !== null) && !this.saving) {
      this.clearSaveTimer();
      void this.attemptSave();
    }
    this.publishSavePhase();
  }

  /** 握手采纳服务端快照后：建立基线并启动本地记录检查 / 重放（异步）。 */
  setBaselineFromCurrent(projectId: string): void {
    if (getCanvasProjectId() !== projectId) return;
    // 握手成功 = 会话与编辑权均有效，解除 401 暂停
    this.authBlocked = false;
    this.registerFlushOnce();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.baselineDocument = readCurrentDocument();
    this.baselineRevision = currentRevision(projectId);
    this.ownerUserId = currentAccountKey();
    this.baselineReady = true;
    this.dirty = false;
    this.dirtySince = null;
    this.pendingBatch = null;
    this.pendingOrigin = null;
    this.nextBatchOrigin = "save";
    this.pendingSaveRequested = false;
    this.recoveryRequired = false;
    this.sizePaused = false;
    this.retryAttempt = 0;
    this.journalSyncDisabled = false;
    this.persistedJournalState = null;
    this.hydrating = true;
    useSaveRecoveryStore.getState().reset();
    const epoch = this.sessionEpoch;
    this.publishSavePhase();
    const hydration = this.hydrateFromJournal(projectId, epoch);
    this.hydrationPromise = hydration;
    // 防御：本地记录检查意外抛出时仍结束加载门并恢复相位
    void hydration.catch((error) => {
      console.error("[SaveManager] journal hydration failed:", error);
      if (this.isCurrentSession(projectId, epoch) && this.hydrating) {
        this.hydrating = false;
        this.publishSavePhase();
      }
    });
  }

  /**
   * 等待会话开始时的本地记录检查完成（恢复本地文档或进入恢复提示；未登录 / 无记录也 resolve）。
   * 页面在本地阶段完成前保持加载门：避免先露出服务端快照再被本地文档替换，
   * 也避免用户在检查窗口的编辑被随后恢复覆盖。
   */
  async waitForHydration(projectId: string): Promise<void> {
    if (getCanvasProjectId() !== projectId) return;
    const pending = this.hydrationPromise;
    if (!pending) return;
    try {
      await pending;
    } catch {
      // setBaselineFromCurrent 已兜底记录并复位相位
    }
  }

  /** 页面真正卸载前：只尝试 flush 本地记录到 IndexedDB，不发网络请求（规则 11.3）。 */
  flushOnUnload(): void {
    if (this.visibilitySaveTimer) {
      clearTimeout(this.visibilitySaveTimer);
      this.visibilitySaveTimer = null;
    }
    void this.syncJournalRecord();
    this.publishSavePhase();
  }

  /** 纯函数派生当前保存相位；订阅方通过 getSavePhase 读取。 */
  getSavePhase = (): CanvasSavePhase => {
    const projectId = getCanvasProjectId();
    if (!projectId) return "unknown";
    if (this.expired) return "expired";
    if (this.authBlocked) return "blocked";
    if (this.offline) return "offline";
    if (this.hydrating) return "unknown";
    if (this.saving && this.savingProjectId === projectId) return "saving";
    if (this.dirty || this.pendingBatch !== null) return "unsaved";
    if (this.baselineReady && this.baselineDocument !== null) return "saved";
    return "unknown";
  };

  subscribeSavePhase = (listener: () => void): (() => void) => {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  };

  /**
   * 同一租约重新握手成功：只解除 401 暂停；不重建基线、不自动发起保存。
   */
  notifySessionValid(projectId: string): void {
    if (getCanvasProjectId() !== projectId) return;
    this.authBlocked = false;
    this.publishSavePhase();
  }

  /** 画布路由活跃性由组合根维护。 */
  setUnloadPromptEligible(active: boolean): void {
    this.unloadPromptEligible = active;
  }

  /**
   * 编辑器草稿（如时间线编辑器）的未保存标记；只参与离开确认。
   */
  setTransientUnsaved(active: boolean): void {
    this.transientUnsaved = active;
  }

  /**
   * 恢复提示的用户动作（规则 7.4）。
   * - `restore`：以本次握手基线重新 diff 当前本地文档并提交（全新 mutationId）；
   * - `discard`：删除本地记录，以服务端快照替换当前画布文档。
   */
  async resolveSaveRecovery(action: "restore" | "discard"): Promise<void> {
    const projectId = getCanvasProjectId();
    if (!projectId || !this.baselineReady || this.baselineDocument === null) return;
    const epoch = this.sessionEpoch;
    if (action === "discard") {
      if (!replaceDocumentFromLocalRecord(projectId, this.baselineDocument)) return;
      this.pendingBatch = null;
      this.pendingOrigin = null;
      this.nextBatchOrigin = "save";
      this.dirty = false;
      this.dirtySince = null;
      this.recoveryRequired = false;
      this.retryAttempt = 0;
      await this.syncJournalRecord();
      if (!this.isCurrentSession(projectId, epoch)) return;
      useSaveRecoveryStore.getState().reset();
      this.publishSavePhase();
      return;
    }

    // 恢复本地修改：丢弃旧 pending（保留本地文档不变），按握手基线重新生成批次。
    // 新批次来源沿用 journal：再次被拒时仍显示 restore 提示（可再试或放弃）。
    this.recoveryRequired = false;
    useSaveRecoveryStore.getState().reset();
    this.pendingBatch = null;
    this.pendingOrigin = null;
    this.nextBatchOrigin = "journal";
    this.retryAttempt = 0;
    const current = readCurrentDocument();
    this.dirty = !jsonValueEqual(current, this.baselineDocument);
    this.dirtySince = this.dirty ? Date.now() : null;
    if (!this.dirty) {
      this.nextBatchOrigin = "save";
      await this.syncJournalRecord();
      this.publishSavePhase();
      return;
    }
    this.publishSavePhase();
    // 先清除旧 pending 的本地记录，再尝试提交新批次（离线 / 鉴权暂停时记录也不残留被拒批次）
    await this.syncJournalRecord();
    if (!this.isCurrentSession(projectId, epoch)) return;
    await this.attemptSave();
  }

  /** 恢复提示被关闭（不算作出选择）：保持停止自动提交与本地记录保留。 */
  dismissSaveRecovery(): void {
    useSaveRecoveryStore.getState().close();
  }

  /** 重新打开被关闭的恢复提示（不改变冻结记录与不自动提交语义）。 */
  reopenSaveRecovery(): void {
    if (!this.recoveryRequired) return;
    const mode = useSaveRecoveryStore.getState().mode;
    if (mode !== null) useSaveRecoveryStore.getState().show(mode);
  }

  /**
   * 握手终态为项目不存在 / 无权访问（404 missing）：清除该项目本地记录（规则 7.5）。
   * 不依赖当前所有者与代际（终态可能发生在采纳之前 / 切换窗口）。
   */
  clearJournalForMissingProject(projectId: string): void {
    // 终态：若当前画布正是该项目，立即结束本页保存会话（清定时器、递增代际），
    // 使已排队的节流 / 卸载写入全部失效，避免在删除之后又写回该项目的本地记录
    if (getCanvasProjectId() === projectId) {
      this.resetForProjectSwitch({ clearExpired: false });
    }
    const userId = currentAccountKey();
    if (!userId) return;
    void this.runJournalTask(async () => {
      const ok = await deleteCanvasSaveRecord(userId, projectId);
      if (!ok) console.warn("[SaveManager] journal delete failed for missing project:", projectId);
    }).catch((error) => {
      console.warn("[SaveManager] journal delete failed for missing project:", projectId, error);
    });
  }

  // ==================== 本地记录（journal） ====================

  /** 本地记录任务串行队列：读取 / 写入 / 删除按入队顺序执行（写入状态在任务执行时即时读取） */
  private runJournalTask<T>(task: () => Promise<T>): Promise<T> {
    const run = this.journalTail.then(task, task);
    this.journalTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** 节流持久化本地文档（窗口 ≤500ms；首次改脏后触发一次） */
  private persistJournalDocumentSoon(): void {
    if (this.journalDocTimer) return;
    if (
      !this.baselineReady ||
      this.expired ||
      this.hydrating ||
      this.recoveryRequired ||
      this.journalSyncDisabled
    ) {
      return;
    }
    const epoch = this.sessionEpoch;
    this.journalDocTimer = setTimeout(() => {
      this.journalDocTimer = null;
      if (this.sessionEpoch !== epoch) return;
      void this.syncJournalRecord();
    }, JOURNAL_DOC_PERSIST_DELAY);
  }

  /**
   * 让本地记录与当前内存状态一致（唯一写入口，串行执行；读取状态在队列内即时进行，
   * 后写覆盖前写且总是最新）：
   * - 未建立基线 / 本地记录检查中 / 读取失败降级 / 恢复待决策 / expired / 未持有租约 / 未登录 → 不写
   *   （恢复待决策期间冻结记录：保留触发恢复提示的原始内容，不被关闭提示 / 卸载 / 新编辑覆盖）；
   * - 无待同步批次且当前文档与已确认基线一致 → 删除记录；
   * - 否则写入 `{ document, pending, updatedAt }`（发送前 write-ahead 与本地文档节流共用）。
   */
  private syncJournalRecord(): Promise<void> {
    const projectId = getCanvasProjectId();
    const epoch = this.sessionEpoch;
    if (!projectId || !this.baselineReady || this.hydrating || this.journalSyncDisabled) {
      return Promise.resolve();
    }
    return this.runJournalTask(async () => {
      if (!this.isCurrentSession(projectId, epoch)) return;
      if (
        this.expired ||
        this.hydrating ||
        this.recoveryRequired ||
        this.journalSyncDisabled
      ) {
        return;
      }
      if (getCanvasLease(projectId) === null) return;
      const userId = this.ownerUserId ?? currentAccountKey();
      if (!userId) return;
      const baseline = this.baselineDocument;
      const document = readCurrentDocument();
      const pending = this.pendingBatch;
      if (pending === null && baseline !== null && jsonValueEqual(document, baseline)) {
        const ok = await deleteCanvasSaveRecord(userId, projectId);
        if (!ok) {
          console.warn("[SaveManager] journal delete failed:", projectId);
          if (this.isCurrentSession(projectId, epoch)) this.persistedJournalState = null;
          return;
        }
        if (this.isCurrentSession(projectId, epoch)) {
          this.persistedJournalState = { document, pending: null };
        }
        return;
      }
      const ok = await writeCanvasSaveRecord({
        userId,
        projectId,
        document,
        pending,
        updatedAt: Date.now(),
      });
      if (!ok) {
        console.warn("[SaveManager] journal write failed:", projectId);
        if (this.isCurrentSession(projectId, epoch)) this.persistedJournalState = null;
        return;
      }
      if (this.isCurrentSession(projectId, epoch)) {
        this.persistedJournalState = { document, pending };
      }
    }).catch((error) => {
      console.warn("[SaveManager] journal sync failed:", projectId, error);
      if (this.isCurrentSession(projectId, epoch)) this.persistedJournalState = null;
    });
  }

  /**
   * 切换项目 / 重置会话前：把旧项目尚未落盘的本地文档与在途批次写入其本地记录
   * （离线 / 节流窗口内离开 / 切项目不丢）。此时旧会话尚未清理，直接快照入队，
   * 不经过 syncJournalRecord 的代际与租约校验（同项目重新进入时 useCanvasSession
   * 已先清空本地租约，仍必须保留旧内存文档）。
   * 即使内存已干净也入队一次（干净时删除记录）：可能仍有排队中的旧写入任务因
   * 代际递增被跳过，必须由本次快照确保旧项目记录与离开时状态一致。
   */
  private flushJournalBeforeReset(): void {
    if (this.journalSyncDisabled || this.recoveryRequired) return;
    if (!this.baselineReady || this.hydrating || this.expired) return;
    const projectId = getCanvasProjectId();
    const userId = this.ownerUserId ?? currentAccountKey();
    if (!projectId || !userId) return;
    this.enqueueJournalSnapshot(projectId, userId, "reset");
  }

  /**
   * 进入恢复提示前：把触发提示时的最新内存文档与待同步批次落盘，随后冻结记录。
   * 避免节流窗口内尚未写入的编辑在提示期间刷新 / 关闭时丢失；过期记录进入恢复
   * 流程不走这里（保留原记录内容与时间戳，确保下次进入仍按过期规则再次提示）。
   */
  private persistJournalSnapshotForRecovery(): void {
    if (this.journalSyncDisabled) return;
    const projectId = getCanvasProjectId();
    const userId = this.ownerUserId ?? currentAccountKey();
    if (!projectId || !userId) return;
    if (getCanvasLease(projectId) === null) return;
    this.enqueueJournalSnapshot(projectId, userId, "recovery");
  }

  /** 按当前内存状态入队一次本地记录同步（写入或删除），不检查恢复 / 代际门控 */
  private enqueueJournalSnapshot(projectId: string, userId: string, stage: "reset" | "recovery"): void {
    const epoch = this.sessionEpoch;
    const baseline = this.baselineDocument;
    const document = readCurrentDocument();
    const pending = this.pendingBatch;
    const shouldDelete = pending === null && baseline !== null && jsonValueEqual(document, baseline);
    void this.runJournalTask(async () => {
      if (shouldDelete) {
        const ok = await deleteCanvasSaveRecord(userId, projectId);
        if (!ok) {
          console.warn(`[SaveManager] journal delete failed on ${stage}:`, projectId);
          if (this.isCurrentSession(projectId, epoch)) this.persistedJournalState = null;
          return;
        }
        if (this.isCurrentSession(projectId, epoch)) {
          this.persistedJournalState = { document, pending: null };
        }
        return;
      }
      const ok = await writeCanvasSaveRecord({
        userId,
        projectId,
        document,
        pending,
        updatedAt: Date.now(),
      });
      if (!ok) {
        console.warn(`[SaveManager] journal write failed on ${stage}:`, projectId);
        if (this.isCurrentSession(projectId, epoch)) this.persistedJournalState = null;
        return;
      }
      if (this.isCurrentSession(projectId, epoch)) {
        this.persistedJournalState = { document, pending };
      }
    }).catch((error) => {
      console.warn(`[SaveManager] journal flush on ${stage} failed:`, projectId, error);
      if (this.isCurrentSession(projectId, epoch)) this.persistedJournalState = null;
    });
  }

  // ==================== 会话开始时的本地记录重放（规则 7.3 / 7.4） ====================

  private async hydrateFromJournal(projectId: string, epoch: number): Promise<void> {
    const userId = this.ownerUserId ?? currentAccountKey();
    let record: Awaited<ReturnType<typeof readCanvasSaveRecord>> = null;
    let readFailed = false;
    if (userId) {
      try {
        // 读取与后续写入共用同一串行队列，顺序严格
        record = await this.runJournalTask(() => readCanvasSaveRecord(userId, projectId));
      } catch (error) {
        readFailed = true;
        console.warn("[SaveManager] failed to read save journal:", projectId, error);
      }
    }
    if (!this.isCurrentSession(projectId, epoch) || !this.hydrating) return;
    if (readFailed) {
      // 读取失败（IndexedDB 不可用 / 打开超时 / 读取异常）：无法判断是否有未同步改动。
      // 本页停用本地记录读写，避免用当前（服务端）文档覆盖已有记录；在线保存照常。
      this.journalSyncDisabled = true;
      this.persistedJournalState = null;
      this.hydrating = false;
      this.publishSavePhase();
      return;
    }
    if (!record || this.expired) {
      // 无本地记录，或检查期间已被驱逐（过期弹窗接管）：结束加载门
      this.persistedJournalState = null;
      this.hydrating = false;
      this.publishSavePhase();
      return;
    }

    const TTL = CANVAS_MUTATION_RECEIPT_TTL_MS;
    const recordFresh = typeof record.updatedAt === "number"
      && Number.isFinite(record.updatedAt)
      && Date.now() - record.updatedAt <= TTL;
    let validPending: CanvasSavePendingBatch | null = null;
    if (record.pending !== null) {
      if (isValidPendingShape(record.pending)) {
        validPending = record.pending;
      } else {
        console.warn("[SaveManager] ignoring invalid pending batch in save journal:", projectId);
      }
    }
    const pendingFresh = validPending !== null && isPendingFresh(validPending);

    // 本地记录文档是未验证 JSON：与握手快照共用同一解析 / 校验信任边界
    const parsedDocument = parseCanvasDocument(record.document);
    if (parsedDocument === null) {
      console.warn("[SaveManager] discarding corrupt save journal record:", projectId);
      this.persistedJournalState = null;
      this.hydrating = false;
      // 未替换当前（服务端）文档：文档与基线一致 → 删除损坏记录（异步，不阻塞加载门）
      void this.syncJournalRecord();
      this.publishSavePhase();
      return;
    }

    // 以记录中的本地文档作为当前画布文档（替代握手恢复的服务端快照内容）
    let restored = false;
    try {
      restored = replaceDocumentFromLocalRecord(projectId, parsedDocument);
    } catch (error) {
      console.warn("[SaveManager] failed to restore local document:", projectId, error);
    }
    if (!this.isCurrentSession(projectId, epoch) || !this.hydrating) return;
    if (!restored) {
      // 无法落位（归一化失败）：按损坏记录处理，删除记录并按服务端快照继续（异步，不阻塞加载门）
      this.persistedJournalState = null;
      this.hydrating = false;
      void this.syncJournalRecord();
      this.publishSavePhase();
      return;
    }

    const baseline = this.baselineDocument;
    const current = readCurrentDocument();
    this.dirty = baseline !== null && !jsonValueEqual(current, baseline);
    this.dirtySince = this.dirty ? Date.now() : null;
    if (validPending !== null) {
      this.pendingBatch = validPending;
      this.pendingOrigin = "journal";
    }
    // 旧版本本地记录中的 pending 缺少新协议字段（before / expected）已于上一步按无效处理
    // 本地记录已成功读取并恢复为当前内存状态：覆盖当前 document / pending
    // （即使随后进入过期恢复提示或立即重放，刷新也能从同一条记录恢复相同状态）
    this.persistedJournalState = { document: current, pending: validPending };

    // 超过 7 天的记录（或过期待同步批次）：不自动恢复 / 重放，进入恢复提示；
    // 过期记录没有待同步批次且本地文档与基线一致时没有任何可恢复差异，直接清理并保持 saved
    const stale = !recordFresh || (validPending !== null && !pendingFresh);
    if (stale) {
      this.hydrating = false;
      if (validPending === null && !this.dirty) {
        void this.syncJournalRecord();
        this.publishSavePhase();
        return;
      }
      // 过期记录保留原记录内容与时间戳，不刷新快照，确保下次进入仍按过期规则提示
      this.enterRecovery("restore", { persist: false });
      return;
    }

    this.hydrating = false;
    this.publishSavePhase();

    if (this.pendingBatch !== null) {
      // 原批次重放（同 mutationId / operations，携带当前租约）；
      // 网络阶段在加载门放行后继续，不阻塞页面就绪
      void this.attemptSave().catch((error) => {
        console.error("[SaveManager] journal replay failed:", error);
      });
      return;
    }
    if (this.dirty) {
      this.resetTimer(SAVE_DELAY_IMMEDIATE);
      return;
    }
    // 与基线一致：清除记录（异步，不阻塞加载门）
    void this.syncJournalRecord();
  }

  // ==================== 保存管线 ====================

  private clearSaveTimer(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private armTimer(delay: number): void {
    this.clearSaveTimer();
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.attemptSave();
    }, delay);
  }

  private canAutoSave(): boolean {
    return (
      !this.offline &&
      !this.expired &&
      !this.authBlocked &&
      !this.hydrating &&
      !this.recoveryRequired &&
      !this.sizePaused &&
      this.baselineReady
    );
  }

  private scheduleRetryTimer(minDelayMs?: number): void {
    if (!this.canAutoSave()) return;
    const base = RETRY_BASE_DELAYS_MS[Math.min(this.retryAttempt, RETRY_BASE_DELAYS_MS.length - 1)]!;
    this.retryAttempt += 1;
    const jitter = RETRY_JITTER_MIN + Math.random() * (RETRY_JITTER_MAX - RETRY_JITTER_MIN);
    const delay = Math.round(base * jitter);
    this.armTimer(minDelayMs === undefined ? delay : Math.max(delay, minDelayMs));
  }

  private resetTimer(delay: number = SAVE_DELAY): void {
    if (!this.canAutoSave()) {
      this.clearSaveTimer();
      return;
    }
    if (this.saving) {
      this.pendingSaveRequested = true;
      return;
    }
    if (this.pendingBatch !== null) {
      // 待重试批次已有退避定时则保持节奏（新编辑不改写退避）；没有定时器时
      // （如 401 暂停解除后）由本次编辑触发一次按 delay 的尝试
      if (this.saveTimer === null) this.armTimer(delay);
      return;
    }
    // maxWait：用「距本轮首次改脏的剩余额度」压缩延迟，超过上限则立即保存
    let wait = delay;
    if (this.dirtySince !== null) {
      const remain = MAX_SAVE_WAIT - (Date.now() - this.dirtySince);
      wait = remain <= 0 ? 0 : Math.min(delay, remain);
    }
    this.armTimer(wait);
  }

  private attemptSave(): Promise<void> {
    if (
      this.expired ||
      this.authBlocked ||
      this.offline ||
      this.hydrating ||
      this.recoveryRequired ||
      this.sizePaused
    ) {
      return Promise.resolve();
    }
    if (this.saving) {
      this.pendingSaveRequested = true;
      return this.savePromise ?? Promise.resolve();
    }
    const projectId = getCanvasProjectId();
    if (!projectId || !this.baselineReady || this.baselineDocument === null) return Promise.resolve();

    let batch = this.pendingBatch;
    let origin: PendingOrigin = this.pendingOrigin ?? "save";
    if (batch === null) {
      const current = readCurrentDocument();
      const operations: CanvasOperation[] = jsonValueEqual(current, this.baselineDocument)
        ? []
        : diffCanvasDocuments(this.baselineDocument, current);
      if (operations.length === 0) {
        // 空 diff：不发送请求、不写 pending；一致则删除本地记录（规则 2.6）
        this.dirty = false;
        this.dirtySince = null;
        void this.syncJournalRecord();
        this.publishSavePhase();
        return Promise.resolve();
      }
      const firstBatch = splitCanvasOperations(operations)[0]!;
      // 批次来源在快照投影前确定：投影失败进入恢复流程时也按正确来源选择提示模式
      origin = this.nextBatchOrigin;
      this.nextBatchOrigin = "save";
      let snapshot: CanvasData;
      try {
        const applied = applyCanvasOperations(
          structuredClone(this.baselineDocument) as unknown as Record<string, unknown>,
          firstBatch,
        );
        snapshot = normalizeCanvasDocument(applied.document as unknown as CanvasData);
      } catch (error) {
        // 本地生成的差异本身无法应用（客户端不变量破坏）：按需人工恢复处理，避免空转
        console.error("[SaveManager] failed to project pending snapshot:", error);
        this.enterRecovery(origin === "journal" ? "restore" : "refresh");
        return Promise.resolve();
      }
      batch = {
        version: CANVAS_SAVE_PENDING_VERSION,
        mutationId: createMutationId(),
        baseRevision: this.baselineRevision,
        snapshotHash: canvasSnapshotHash(this.baselineDocument),
        operations: firstBatch,
        snapshot,
        createdAt: Date.now(),
      };
      this.pendingBatch = batch;
      this.pendingOrigin = origin;
    }

    const lease = getCanvasLease(projectId);
    if (lease === null) {
      // 无租约即无编辑权：不发出必被拒绝的请求，保留本地记录并按退避重试
      this.scheduleRetryTimer();
      return Promise.resolve();
    }
    const request: CanvasOperationsRequest = {
      mutationId: batch.mutationId,
      lease,
      baseRevision: batch.baseRevision,
      snapshotHash: batch.snapshotHash,
      operations: batch.operations,
    };
    const body = JSON.stringify(request);
    const epoch = this.sessionEpoch;
    this.saving = true;
    this.savingProjectId = projectId;
    this.publishSavePhase();
    const run = this.runAttempt(projectId, epoch, batch, origin, body, lease);
    this.savePromise = run;
    return run;
  }

  /** 批次请求发出前的门控：响应归属、保存未停用、仍持有派发时的租约 */
  private canSendBatch(projectId: string, epoch: number, lease: number): boolean {
    return (
      this.isCurrentSession(projectId, epoch) &&
      !this.expired &&
      !this.offline &&
      !this.authBlocked &&
      getCanvasLease(projectId) === lease
    );
  }

  private async runAttempt(
    projectId: string,
    epoch: number,
    batch: CanvasSavePendingBatch,
    origin: PendingOrigin,
    body: string,
    lease: number,
  ): Promise<void> {
    try {
      // write-ahead：先落盘本地记录（pending = 本批），再发请求
      await this.syncJournalRecord();
      if (!this.canSendBatch(projectId, epoch, lease)) {
        // 仍属当前会话（离线 / 鉴权暂停 / 租约变化）才在本次收尾里重排；
        // 会话已切换（代际变化）时由新会话自行接管，不得把旧会话的重试排进新会话
        if (this.isCurrentSession(projectId, epoch)) this.onAttemptSkipped();
        return;
      }
      let result: SendAttemptResult;
      try {
        result = await runProjectWrite<SendAttemptResult>(async () => {
          if (!this.canSendBatch(projectId, epoch, lease)) return { kind: "skipped" };
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), SAVE_REQUEST_TIMEOUT_MS);
          (timeout as { unref?: () => void }).unref?.();
          this.activeAbort = controller;
          try {
            return {
              kind: "response",
              res: await saveProjectOperationsRaw(projectId, body, controller.signal),
            };
          } catch (error) {
            if (controller.signal.aborted) {
              console.warn("[SaveManager] save request aborted:", projectId);
            } else {
              console.error("[SaveManager] save failed:", error);
            }
            return { kind: "response", res: null };
          } finally {
            clearTimeout(timeout);
            if (this.activeAbort === controller) this.activeAbort = null;
          }
        });
      } catch (error) {
        console.error("[SaveManager] save failed:", error);
        result = { kind: "response", res: null };
      }
      if (!this.isCurrentSession(projectId, epoch)) return;
      if (result.kind === "skipped") {
        this.onAttemptSkipped();
        return;
      }
      const res = result.res;
      if (res === null) {
        this.onRetryableFailure();
        return;
      }
      if (res.ok) {
        await this.onBatchSuccess(projectId, epoch, res, batch);
        return;
      }
      await this.onBatchRejected(projectId, epoch, res, origin);
    } finally {
      this.saving = false;
      if (this.savingProjectId === projectId) this.savingProjectId = null;
      this.savePromise = null;
      this.publishSavePhase();
      this.afterAttemptSettled();
    }
  }

  /**
   * 请求未发出（发送前会话已停用 / 离线 / 鉴权暂停 / 租约变化）：
   * 保留待同步批次；仍可自动保存时按退避重排（如租约令牌轮换后取得新租约重发），
   * 否则由 online / 新编辑 / 握手解除阻塞后继续。
   */
  private onAttemptSkipped(): void {
    if (!this.canAutoSave()) return;
    if (this.saveTimer !== null) return;
    this.scheduleRetryTimer();
  }

  private afterAttemptSettled(): void {
    const hadPendingRequest = this.pendingSaveRequested;
    this.pendingSaveRequested = false;
    if (!this.canAutoSave()) return;
    if (this.pendingBatch !== null) {
      // 待重试批次：已排退避定时则保持；没有定时器时——退避计次为 0 说明是
      // 被上一会话在途请求挡住的会话开始重放（如 A→B→A），立即补跑；否则按退避继续
      if (this.saveTimer === null) {
        if (this.retryAttempt === 0) this.armTimer(0);
        else this.scheduleRetryTimer();
      }
      return;
    }
    if (hadPendingRequest || this.dirty) {
      this.dirtySince = Date.now();
      this.armTimer(SAVE_DELAY_IMMEDIATE);
    }
  }

  private async onBatchSuccess(
    projectId: string,
    epoch: number,
    res: Response,
    batch: CanvasSavePendingBatch,
  ): Promise<void> {
    const payload = (await res.json().catch(() => null)) as
      | { data?: Partial<CanvasOperationsResponse> }
      | null;
    if (!this.isCurrentSession(projectId, epoch) || this.expired) return;
    const revision = payload?.data?.revision;
    const responseMutationId = payload?.data?.mutationId;
    if (
      typeof revision !== "number" ||
      !Number.isInteger(revision) ||
      revision < 1 ||
      responseMutationId !== batch.mutationId
    ) {
      // 协议异常按可重试失败处理（保留批次与本地记录）
      console.error(
        "[SaveManager] invalid operations response:",
        { revision, mutationId: responseMutationId, expected: batch.mutationId },
      );
      this.onRetryableFailure();
      return;
    }

    // 回执版本领先当前基线才推进基线；否则是旧回执 / 同版本 no-op 批次：
    // 不得回退已确认内容与版本，也不得用旧批次的本地快照覆盖更新的服务端内容（规则 6.2）。
    const batchSnapshot = normalizeCanvasDocument(batch.snapshot);
    const staleReceipt = revision <= this.baselineRevision;
    if (!staleReceipt) {
      this.baselineDocument = batchSnapshot;
      this.baselineRevision = revision;
      updateProjectRevision(projectId, revision);
    }
    this.retryAttempt = 0;

    if (staleReceipt) {
      const baseline = this.baselineDocument;
      const current = readCurrentDocument();
      if (baseline !== null && jsonValueEqual(current, baseline)) {
        // 本地文档已与当前服务端基线一致：无需恢复，直接清除 pending 与记录
        if (this.pendingBatch === batch) {
          this.pendingBatch = null;
          this.pendingOrigin = null;
        }
        this.dirty = false;
        this.dirtySince = null;
        await this.syncJournalRecord();
        this.publishSavePhase();
        return;
      }
      if (baseline !== null && jsonValueEqual(current, batchSnapshot)) {
        // 本地没有额外修改：该批次已包含在服务端历史中，直接采纳服务端基线并清除记录
        if (this.pendingBatch === batch) {
          this.pendingBatch = null;
          this.pendingOrigin = null;
        }
        if (!replaceDocumentFromLocalRecord(projectId, baseline)) return;
        this.dirty = false;
        this.dirtySince = null;
        await this.syncJournalRecord();
        this.publishSavePhase();
        return;
      }
      // 批次快照已等于当前服务端基线（no-op / 已被服务端吸收），本地另有额外修改：
      // 批次已收敛，清除 pending 后继续下一轮 diff；不能凭 revision 相等误判 stale 冲突。
      if (baseline !== null && jsonValueEqual(batchSnapshot, baseline)) {
        if (this.pendingBatch === batch) {
          this.pendingBatch = null;
          this.pendingOrigin = null;
        }
        this.dirty = true;
        if (this.dirtySince === null) this.dirtySince = Date.now();
        await this.syncJournalRecord();
        this.publishSavePhase();
        return;
      }
      // 本地在该批次之后还有修改且批次快照不同于当前基线：不得自动覆盖服务端，
      // 交由用户决定恢复或放弃；保留该批 pending（供下次进入再次命中旧回执并提示），
      // enterRecovery 会先落盘再冻结
      this.dirty = true;
      if (this.dirtySince === null) this.dirtySince = Date.now();
      this.enterRecovery("restore");
      return;
    }

    if (this.pendingBatch === batch) {
      this.pendingBatch = null;
      this.pendingOrigin = null;
    }
    const baseline = this.baselineDocument;
    const current = readCurrentDocument();
    if (baseline !== null && jsonValueEqual(current, baseline)) {
      this.dirty = false;
      this.dirtySince = null;
    } else {
      this.dirty = true;
      if (this.dirtySince === null) this.dirtySince = Date.now();
    }

    // 本地记录与最新内存状态对齐：无剩余差异删除记录，否则写入 pending=null 的新文档
    await this.syncJournalRecord();
    this.publishSavePhase();
  }

  private async onBatchRejected(
    projectId: string,
    epoch: number,
    res: Response,
    origin: PendingOrigin,
  ): Promise<void> {
    if (!this.isCurrentSession(projectId, epoch) || this.expired) return;
    if (res.status === 401) {
      // 会话失效：内容保留在本地记录与内存，停止自动重试，等下一次编辑 / flush / 握手重试
      void res.body?.cancel().catch(() => {});
      this.authBlocked = true;
      this.pendingSaveRequested = false;
      this.clearSaveTimer();
      console.warn("[SaveManager] save unauthorized; canvas changes stay pending");
      this.publishSavePhase();
      return;
    }
    if (res.status === 408 || res.status === 429) {
      // 408 / 429 属瞬时失败：不依赖响应体内容，保留批次按退避重试；
      // 429 优先遵守 Retry-After（上限 30s）
      const retryAfter = res.status === 429
        ? parseRetryAfterMs(res.headers.get("Retry-After"))
        : undefined;
      void res.body?.cancel().catch(() => {});
      this.onRetryableFailure(
        retryAfter === undefined ? undefined : Math.min(MAX_SAVE_RETRY_AFTER_MS, retryAfter),
      );
      return;
    }
    const errorBody = parseErrorBody(await res.json().catch(() => null));
    if (!this.isCurrentSession(projectId, epoch) || this.expired) return;
    const reason = errorBody?.error;

    if (reason === "canvas.editor_lease_lost") {
      const conflictRevision = errorBody?.ctx?.revision;
      if (typeof conflictRevision === "number") {
        updateProjectRevision(projectId, conflictRevision);
      }
      this.markExpired();
      return;
    }
    if (res.status === 413 || reason === "common.body_too_large") {
      this.onTooLargeRejection();
      return;
    }
    const recoveryMode = origin === "journal" ? "restore" : "refresh";
    if (typeof reason === "string" && NON_LEASE_REJECTION_REASONS.has(reason)) {
      this.enterRecovery(recoveryMode);
      return;
    }
    if (res.status >= 400 && res.status < 500) {
      // 其余明确 4xx 拒绝同样不自动重试（规则 9.2），按非租约拒绝进入恢复流程
      this.enterRecovery(recoveryMode);
      return;
    }
    this.onRetryableFailure();
  }

  private onRetryableFailure(minDelayMs?: number): void {
    if (!this.canAutoSave()) return;
    if (this.saveTimer !== null) return;
    this.scheduleRetryTimer(minDelayMs);
  }

  private onTooLargeRejection(): void {
    // 单条操作导致请求体超限：无法通过重试解决，停止自动提交并告知用户；
    // 保留本地记录（清掉 pending，避免下次重放同一超限批次），新编辑后按当前文档重新 diff。
    this.pendingBatch = null;
    this.pendingOrigin = null;
    this.dirty = true;
    this.dirtySince = Date.now();
    this.sizePaused = true;
    this.clearSaveTimer();
    showGlobalNotification().error({
      title: i18n.t("canvas.saveRecovery.tooLarge"),
      placement: "bottomRight",
      duration: 8,
      key: "canvas-save-too-large",
    });
    void this.syncJournalRecord();
    this.publishSavePhase();
  }

  private enterRecovery(mode: "restore" | "refresh", options?: { persist?: boolean }): void {
    // 先落盘触发提示时的最新内存文档与 pending，再冻结记录写入（过期记录路径传 persist:false）
    if (options?.persist !== false) this.persistJournalSnapshotForRecovery();
    this.recoveryRequired = true;
    this.clearSaveTimer();
    useSaveRecoveryStore.getState().show(mode);
    this.publishSavePhase();
  }

  /** 进入过期态：停用全部保存与本地记录写入，交由过期弹窗引导刷新。 */
  private markExpired(): void {
    this.expired = true;
    this.activeAbort?.abort();
    this.activeAbort = null;
    this.dirty = false;
    this.dirtySince = null;
    this.pendingBatch = null;
    this.pendingOrigin = null;
    this.nextBatchOrigin = "save";
    this.pendingSaveRequested = false;
    this.recoveryRequired = false;
    this.hydrating = false;
    this.persistedJournalState = null;
    this.clearSaveTimer();
    if (this.journalDocTimer) {
      clearTimeout(this.journalDocTimer);
      this.journalDocTimer = null;
    }
    useSaveRecoveryStore.getState().reset();
    useSessionExpiredStore.getState().markExpired();
    this.publishSavePhase();
  }

  /**
   * SSE 过期事件（evict / 握手判定租约已易主）联动：编辑权已被其他页面实例取得，
   * 与 `canvas.editor_lease_lost` 路径同等收尾。
   */
  notifyEvicted(projectId: string): void {
    const owner = getCanvasProjectId();
    // 旧项目的迟到驱逐不得把新画布置为过期；owner 尚未建立时保留全局过期语义
    if (owner !== null && owner !== projectId) return;
    this.markExpired();
  }

  /**
   * 响应归属：派发时的项目与代际都必须仍是当前画布。
   */
  private isCurrentSession(projectId: string, sessionEpoch: number): boolean {
    return this.sessionEpoch === sessionEpoch && getCanvasProjectId() === projectId;
  }

  /** 只在相位真正变化时通知订阅者。 */
  private publishSavePhase(): void {
    const phase = this.getSavePhase();
    if (phase === this.lastPhase) return;
    this.lastPhase = phase;
    for (const listener of this.statusListeners) listener();
  }

  /**
   * 是否存在「离开会丢失」的本地改动（canvas-save-status.md 规则 12）：
   * 编辑器草稿始终提示；其余改动只有在本地记录写入失败 / 不可用，或当前内存
   * document / pending 尚未被最近一次成功落盘的本地记录覆盖时才提示。
   */
  private hasUnsafeLocalChanges(): boolean {
    if (!this.unloadPromptEligible) return false;
    const projectId = getCanvasProjectId();
    if (!projectId || this.expired) return false;
    if (this.transientUnsaved) return true;
    const hasLocalChanges =
      this.dirty ||
      this.pendingBatch !== null ||
      (this.saving && this.savingProjectId === projectId);
    if (!hasLocalChanges) return false;
    if (this.journalSyncDisabled) return true;
    const persisted = this.persistedJournalState;
    if (persisted === null) return true;
    if (!jsonValueEqual(this.pendingBatch, persisted.pending)) return true;
    return !jsonValueEqual(readCurrentDocument(), persisted.document);
  }

  /** 全局只注册一次页面生命周期与网络状态监听 */
  private registerFlushOnce(): void {
    if (this.registered) return;
    if (typeof window === "undefined") return;
    // 先落位再采样：首次调用方可能在采样与挂载之间同步触发事件。
    this.registered = true;

    // 校正初始在线状态（SSR / 首屏时 navigator 可能尚未就绪）
    this.offline = typeof navigator !== "undefined" && navigator.onLine === false;

    // 切标签页 / 关闭前会先触发 visibilitychange(hidden)：此时页面仍存活，先 flush 本地记录，
    // 再经普通请求触发一次保存；pagehide/beforeunload 才是真正的卸载（只 flush 本地记录）
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "hidden") {
        if (this.visibilitySaveTimer) {
          clearTimeout(this.visibilitySaveTimer);
          this.visibilitySaveTimer = null;
        }
        return;
      }
      if (this.visibilitySaveTimer) return;
      this.visibilitySaveTimer = setTimeout(() => {
        this.visibilitySaveTimer = null;
        this.flushOnHide();
      }, 0);
    });
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) this.flushOnUnload();
    });
    window.addEventListener("beforeunload", (event) => {
      // 先判定再 flush：flushOnUnload 期间本地记录照写；判定必须在其之前。
      if (this.hasUnsafeLocalChanges()) {
        event.preventDefault();
        event.returnValue = "";
      }
      this.flushOnUnload();
    });

    // 离线暂停自动保存：清掉已排的定时器，避免离线瞬间再触发一次必失败的请求
    window.addEventListener("offline", () => {
      this.offline = true;
      this.clearSaveTimer();
      this.publishSavePhase();
    });

    // 恢复在线立即补存（提前结束退避等待）
    window.addEventListener("online", () => {
      this.offline = false;
      this.retryAttempt = 0;
      if (this.canAutoSave() && !this.saving && (this.dirty || this.pendingBatch !== null)) {
        this.clearSaveTimer();
        void this.attemptSave();
      }
      this.publishSavePhase();
    });
  }
}

/** 全局单例 */
export const saveManager = new SaveManager();

// 保存意图是文档 store 与保存器之间的唯一边界：保存器在模块求值时订阅，
// 早于任何画布交互，不依赖组件生命周期或装配顺序。
subscribeCanvasSaveIntent((intent) => {
  switch (intent.kind) {
    case "debounced":
      saveManager.markDirty();
      break;
    case "immediate":
      saveManager.markDirtyImmediate();
      break;
    case "undo":
      saveManager.markDirtyUndo();
      break;
    case "project-restored":
      saveManager.resetForProjectSwitch({ clearExpired: intent.clearExpired });
      break;
  }
});

// 账号退出 / 切换（含 401 触发的全局登出）：先按旧账号落盘并在旧会话内收尾，
// 防止旧画布状态在新账号登录后继续写本地记录或重试发送。
onSessionChange(() => {
  saveManager.handleSessionChange();
});

/** 页面级契约：等待当前画布保存落盘（项目列表页切走前调用） */
export function flushCanvasSave(): Promise<void> {
  return saveManager.flushAndWait();
}
