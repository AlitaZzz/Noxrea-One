/**
 * 画布工程写用例（specs/platform/server-crud-service-boundary.md 第 2 节；
 * 保存协议与写入语义见 specs/canvas/canvas-save-operations-sync.md 规则 1、4、5）。
 *
 * 编辑权租约、fencing、回执幂等、版本冲突与引用账本编排属于跨聚合用例：
 * - 行读写只经 `crud/canvas` 的事务内原语，不直接访问 `tx.canvasProject.*`；
 * - operations 应用只经 `@leosa/shared/canvas-operations` 纯函数；
 * - 请求摘要与引用计数只经 `utils/canvas-*`；
 * - 内容、revision、摘要列、回执与封面在同一事务内落库。
 */
import { hashFromStorageKey } from "@leosa/shared/url";
import { Prisma } from "@server/core/database/generated/client";
import {
  applyCanvasOperations,
  CanvasOperationRejectedError,
  type CanvasOperationsRequest,
  type CanvasOperationsResponse,
} from "@leosa/shared/canvas-operations";
import { isValidCanvasDocument } from "@leosa/shared/canvas-document";
import type { DbTx } from "@server/core/database/transaction";
import { withUserWriteTx } from "@server/crud/user-write-lock";
import {
  createCanvasMutationReceiptTx,
  findCanvasMutationReceipt,
  findCanvasMutationReceiptTx,
  getProjectRevision,
  getProjectRowForWriteTx,
  updateProjectRowTx,
  type ProjectRow,
  type ProjectWritePatch,
  type ProjectWriteRow,
} from "@server/crud/canvas";
import { replaceSourceFileRefsTx, replaceSourceFileRefTx } from "@server/crud/file-ref-ledger";
import { canvasOperationsDigest } from "@server/utils/canvas-operations";
import { extractHashCountsFromCanvas, hashCountsEqual } from "@server/utils/canvas-hashes";
import { isCurrentLease, withProjectGate } from "@server/services/canvas/editor-lease";

/** 画布版本冲突错误（`baseRevision` 与当前 revision 不一致且非回执重放）。 */
export class CanvasRevisionConflictError extends Error {
  constructor(readonly currentRevision: number) {
    super("canvas project revision conflict");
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
 * 画布内容写入的唯一前置路径（规则 5「`mutationId` 幂等回执」）：
 * 1. 项目写临界区内先校验编辑权租约（失效 → `CanvasLeaseLostError`）；
 * 2. 事务内先查回执：同请求摘要直接返回首次结果，不同摘要 → `CanvasMutationIdReusedError`；
 * 3. 无回执时要求 `row.revision === baseRevision`（否则 `CanvasRevisionConflictError`）；
 * 4. 应用 operations（失败抛 `CanvasOperationRejectedError`，整批回滚）；
 * 5. 同一事务内写 `canvasData`、`revision + 1`、摘要列、引用账本与回执。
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
    const digest = canvasOperationsDigest(input.baseRevision, input.operations);
    try {
      return await withUserWriteTx(userId, async (tx) => {
        const row = await getProjectRowForWriteTx(tx, id, userId);
        if (!row) return null;
        const receipt = await findCanvasMutationReceiptTx(tx, id, input.mutationId);
        if (receipt) {
          if (receipt.payloadDigest === digest) {
            return { revision: receipt.revision, mutationId: input.mutationId };
          }
          throw new CanvasMutationIdReusedError();
        }
        if (row.revision !== input.baseRevision) {
          throw new CanvasRevisionConflictError(row.revision);
        }
        // 克隆后应用：`row.canvasData` 必须保持保存前形态供引用账本 diff 比较
        const nextCanvasData = applyCanvasOperations(structuredClone(row.canvasData), input.operations);
        // 写入后的文档必须仍可被客户端加载（与握手 / 本地记录解析同一信任边界）
        if (!isValidCanvasDocument(nextCanvasData)) {
          throw new CanvasOperationRejectedError(
            "canvas.invalid_operation",
            "operations 应用后的画布文档不符合最小结构",
          );
        }
        const updated = await writeProjectRowWithLedgersTx(tx, userId, row, {
          canvasData: nextCanvasData,
        });
        if (!updated) {
          // P2025：行被并发删除，或 revision CAS 不匹配（纵深防御）
          const latest = await getProjectRowForWriteTx(tx, id, userId);
          if (latest) throw new CanvasRevisionConflictError(latest.revision);
          return null;
        }
        const revision = updated.revision;
        await createCanvasMutationReceiptTx(tx, {
          projectId: id,
          mutationId: input.mutationId,
          payloadDigest: digest,
          revision,
        });
        return { revision, mutationId: input.mutationId };
      });
    } catch (error) {
      // 唯一约束兜底（规则 5.4）：并发相同 mutationId 的另一事务已先提交回执，
      // 本事务整体回滚后按已提交回执判定（同摘要返回首次结果，不同摘要视为重用）
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
        throw error;
      }
      const receipt = await findCanvasMutationReceipt(id, input.mutationId);
      if (!receipt) throw error;
      if (receipt.payloadDigest !== digest) throw new CanvasMutationIdReusedError();
      return { revision: receipt.revision, mutationId: input.mutationId };
    }
  });
}
