/**
 * 画布工程写用例（specs/canvas/canvas-operations-convergence.md；
 * 服务端分层见 specs/platform/server-crud-service-boundary.md 第 2 节）。
 *
 * 编辑权租约、回执幂等、逐操作目标值收敛与引用账本编排属于跨聚合用例：
 * - 行读写只经 `crud/canvas` 的事务内原语，不直接访问 `tx.canvasProject.*`；
 * - operations 应用只经 `@leosa/shared/canvas-document-ops` 纯函数；
 * - 内容写事务先对项目行加 `FOR UPDATE` 行锁，跨实例串行化；
 * - 只有内容实际变化才写项目行、递增 revision、更新摘要列与引用账本；
 * - 回执与内容写在同一事务内创建（全部操作已满足时只创建回执，revision 不变）。
 */
import { hashFromStorageKey } from "@leosa/shared/url";
import {
  applyCanvasOperations,
  CANVAS_SET_FIELDS,
  canvasJsonEqual,
  CanvasOperationRejectedError,
  type CanvasApplyResult,
  type CanvasFieldConflictDetail,
  type CanvasOperationsRequest,
  type CanvasOperationsResponse,
} from "@leosa/shared/canvas-document-ops";
import { canonicalizeCanvasDocument } from "@leosa/shared/canvas-document";
import type { DbTx } from "@server/core/database/transaction";
import { withUserWriteTx } from "@server/crud/user-write-lock";
import {
  createCanvasMutationReceiptTx,
  findCanvasMutationReceiptTx,
  getProjectRevision,
  getProjectRowForWriteTx,
  lockProjectRowForContentWriteTx,
  updateProjectRowTx,
  type ProjectRow,
  type ProjectWritePatch,
  type ProjectWriteRow,
} from "@server/crud/canvas";
import { replaceSourceFileRefsTx, replaceSourceFileRefTx } from "@server/crud/file-ref-ledger";
import { canvasSnapshotHash } from "@leosa/shared/canvas-snapshot";
import { canvasOperationsDigest } from "@server/utils/canvas-operations";
import { extractHashCountsFromCanvas, hashCountsEqual } from "@server/utils/canvas-hashes";
import { isCurrentLease, withProjectGate } from "@server/services/canvas/editor-lease";

/** 操作基线既不是目标值也不是当前值：字段 / 对象已被第三方改写。 */
export class CanvasFieldConflictError extends Error {
  constructor(
    readonly currentRevision: number,
    readonly detail: CanvasFieldConflictDetail = {},
  ) {
    super("canvas field conflict");
  }
}

/** 封面引用不是存储 key 严格形态（无法登记引用账本防 GC） */
export class CanvasCoverKeyError extends Error {
  constructor() {
    super("cover ref is not a storage key");
  }
}

/** 编辑权租约失效：请求携带的租约令牌已被其他页面实例的握手轮换掉。 */
export class CanvasLeaseLostError extends Error {
  constructor(readonly currentRevision: number | null) {
    super("canvas editor lease lost");
  }
}

/** 客户端基线 revision / snapshotHash 已过期：画布在客户端读取后被修改。 */
export class CanvasSnapshotStaleError extends Error {
  constructor(readonly currentRevision: number, readonly currentSnapshotHash: string) {
    super("canvas snapshot stale");
  }
}

/** 同一 `mutationId` 携带了不同请求内容（同 ID 不同 `payloadDigest`）。 */
export class CanvasMutationIdReusedError extends Error {
  constructor() {
    super("canvas mutation id reused");
  }
}

async function leaseLostError(id: string, userId: string): Promise<CanvasLeaseLostError> {
  const revision = await getProjectRevision(id, userId);
  return new CanvasLeaseLostError(revision);
}

/** 封面 key 严格解析：`null` 表示清空，`undefined` 表示不修改，其余必须是存储 key。 */
function assertCoverKey(coverKey: string | null | undefined): void {
  if (coverKey !== undefined && coverKey !== null && !hashFromStorageKey(coverKey)) {
    throw new CanvasCoverKeyError();
  }
}

/** 事务内按账本对比写入画布内容来源；布局保存（引用集合未变）零账本写入。 */
async function writeContentLedgerIfChanged(
  tx: DbTx,
  userId: string,
  projectId: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Promise<void> {
  const oldCounts = extractHashCountsFromCanvas(before);
  const newCounts = extractHashCountsFromCanvas(after);
  if (!hashCountsEqual(oldCounts, newCounts)) {
    await replaceSourceFileRefsTx(tx, {
      userId,
      sourceType: "canvas",
      sourceId: projectId,
    }, newCounts);
  }
}

/**
 * 按同一事务内读取的行写入项目并维护派生账本。
 * `canvasData` 仅在提供时做引用 diff（元数据写不触碰内容账本）；
 * `coverKey` 仅在提供时替换封面账本（undefined 表示不修改，null 表示清空）。
 * 行已被并发删除时返回 null 且不写账本。
 */
async function writeProjectRowWithLedgersTx(
  tx: DbTx,
  userId: string,
  row: ProjectWriteRow,
  patch: ProjectWritePatch,
): Promise<ProjectRow | null> {
  assertCoverKey(patch.coverKey);
  const updated = await updateProjectRowTx(tx, row, patch);
  if (!updated) return null;

  if (patch.canvasData !== undefined) {
    await writeContentLedgerIfChanged(tx, userId, row.id, row.canvasData, patch.canvasData);
  }
  if (patch.coverKey !== undefined) {
    await replaceSourceFileRefTx(tx, {
      userId,
      sourceType: "canvas_cover",
      sourceId: row.id,
    }, patch.coverKey);
  }
  return updated;
}

/** 项目元数据写（改名 / 封面）：不递增 revision、不参与编辑权租约。 */
export interface CanvasProjectMetadataPatch {
  name?: string;
  coverKey?: string | null;
}

export async function updateProject(
  id: string,
  userId: string,
  data: CanvasProjectMetadataPatch,
) {
  return withUserWriteTx(userId, async (tx) => {
    const row = await getProjectRowForWriteTx(tx, id, userId);
    if (!row) return null;
    return writeProjectRowWithLedgersTx(tx, userId, row, {
      name: data.name,
      coverKey: data.coverKey,
    });
  });
}

/**
 * 画布内容写入唯一路径：
 * 1. 项目写临界区内校验编辑权租约（失效 → `CanvasLeaseLostError`，优先于操作结果）；
 * 2. 数据库事务内对项目行加 `FOR UPDATE` 行锁，读取回执：同摘要返回首次 revision，不同摘要 `CanvasMutationIdReusedError`；
 * 3. 按数组顺序应用 operations（逐操作目标值收敛，失败抛 `CanvasOperationRejectedError`，整批回滚）；
 * 4. 应用后校验 `isValidCanvasDocument`；
 * 5. 内容实际变化 → 同事务写 canvasData、revision + 1、摘要列、引用账本、回执；
 *    全部操作已满足 → 不写项目行、不递增 revision、不更新摘要 / 账本，只创建回执。
 */
export async function applyCanvasProjectOperations(
  id: string,
  userId: string,
  input: CanvasOperationsRequest,
): Promise<CanvasOperationsResponse | null> {
  return withProjectGate(id, async () => {
    if (!isCurrentLease(id, input.lease)) {
      throw await leaseLostError(id, userId);
    }
    const digest = canvasOperationsDigest(input);
    return withUserWriteTx(userId, async (tx) => {
      const row = await lockProjectRowForContentWriteTx(tx, id, userId);
      if (!row) return null;
      const receipt = await findCanvasMutationReceiptTx(tx, id, input.mutationId);
      if (receipt) {
        if (receipt.payloadDigest === digest) {
          return { revision: receipt.revision, mutationId: input.mutationId };
        }
        throw new CanvasMutationIdReusedError();
      }
      // 服务端存储文档先按共享规范归一化（顶层默认值 / 运行态字段 / 空组 / 边能力），
      // 保证与客户端规范化基线同构，expected / before 全对象比较不会因表示差异误冲突。
      const canonicalStored = canonicalizeCanvasDocument(row.canvasData);
      if (canonicalStored === null) {
        throw new CanvasOperationRejectedError(
          "canvas.invalid_operation",
          "stored canvas document is invalid",
        );
      }
      const currentSnapshotHash = canvasSnapshotHash(canonicalStored);
      const envelopeStale =
        input.baseRevision !== row.revision || input.snapshotHash !== currentSnapshotHash;
      // 克隆后应用：canonicalStored 已补齐默认值并与客户端基线同构；但 set_field.before
      // 省略的语义取决于「原始存储文档是否缺少该键」，故应用输入先删去原始缺失的顶层键，
      // 让共享 apply 捕获 missingTopFields 后再补齐默认值。应用结果再归一化，保证落库
      // 文档恒为规范形态（运行态键 / 空组 / 边能力不会随操作写入）。
      const applyInput = structuredClone(canonicalStored);
      for (const field of CANVAS_SET_FIELDS) {
        if (row.canvasData[field] === undefined) delete applyInput[field];
      }
      let result: CanvasApplyResult;
      try {
        result = applyCanvasOperations(applyInput, input.operations);
      } catch (error) {
        if (error instanceof CanvasOperationRejectedError && error.reason === "canvas.field_conflict") {
          if (envelopeStale) throw new CanvasSnapshotStaleError(row.revision, currentSnapshotHash);
          throw new CanvasFieldConflictError(row.revision, error.detail ?? {});
        }
        throw error;
      }
      // 快照过期且操作会实际改写文档：拒绝，避免旧基线覆盖；若全部操作已满足（幂等重放）则放行 no-op。
      if (envelopeStale && result.changed) {
        throw new CanvasSnapshotStaleError(row.revision, currentSnapshotHash);
      }
      // 写入后的文档必须仍可被客户端加载（与握手 / 本地记录解析同一信任边界）
      const canonicalResult = canonicalizeCanvasDocument(result.document);
      if (!canonicalResult) {
        throw new CanvasOperationRejectedError(
          "canvas.invalid_operation",
          "operations 应用后的画布文档不符合最小结构",
        );
      }
      // 操作写入的实体必须本身满足画布规范（空组 / 上传占位 / 组归属 / 连接能力 /
      // 运行态字段）：否则规范化会在响应前静默裁掉，调用方误以为写入成功
      const resultNodes = Array.isArray(result.document.nodes) ? result.document.nodes : [];
      const canonicalNodes = new Map(
        (Array.isArray(canonicalResult.nodes) ? canonicalResult.nodes : [])
          .filter((node): node is Record<string, unknown> => typeof node === "object" && node !== null)
          .map((node) => [String(node.id), node] as const),
      );
      for (const rawNode of resultNodes) {
        const node = rawNode as Record<string, unknown>;
        const canonicalNode = canonicalNodes.get(String(node.id));
        if (!canonicalNode || !canvasJsonEqual(node, canonicalNode)) {
          throw new CanvasOperationRejectedError(
            "canvas.invalid_operation",
            `节点 ${String(node.id)} 不符合画布规范（空组 / 上传占位 / 归属或运行态字段非法）`,
          );
        }
      }
      const resultEdges = Array.isArray(result.document.edges) ? result.document.edges : [];
      const canonicalEdges = new Map(
        (Array.isArray(canonicalResult.edges) ? canonicalResult.edges : [])
          .filter((edge): edge is Record<string, unknown> => typeof edge === "object" && edge !== null)
          .map((edge) => [String(edge.id), edge] as const),
      );
      for (const rawEdge of resultEdges) {
        const edge = rawEdge as Record<string, unknown>;
        const canonicalEdge = canonicalEdges.get(String(edge.id));
        if (!canonicalEdge || !canvasJsonEqual(edge, canonicalEdge)) {
          throw new CanvasOperationRejectedError(
            "canvas.invalid_operation",
            `连线 ${String(edge.id)} 不符合连接能力或端点规范`,
          );
        }
      }
      const changed = !canvasJsonEqual(row.canvasData, canonicalResult);
      let revision = row.revision;
      if (changed) {
        const updated = await writeProjectRowWithLedgersTx(tx, userId, row, {
          canvasData: canonicalResult,
        });
        if (!updated) return null;
        revision = updated.revision;
      }
      await createCanvasMutationReceiptTx(tx, {
        projectId: id,
        mutationId: input.mutationId,
        payloadDigest: digest,
        revision,
      });
      return { revision, mutationId: input.mutationId };
    });
  });
}
