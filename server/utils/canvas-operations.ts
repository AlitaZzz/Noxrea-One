/**
 * 画布 operations 服务端辅助（specs/canvas/canvas-save-operations-sync.md 规则 4、5）。
 *
 * 应用语义由 `@leosa/shared/canvas-document-ops` 定义（前后端共用同一实现），
 * 规范化 JSON 由 `@leosa/shared/canonical-json` 提供；这里只提供依赖 Node 哈希能力的请求摘要。
 */
import { createHash } from "node:crypto";

import { canonicalJson } from "@leosa/shared/canonical-json";
import type { CanvasOperation } from "@leosa/shared/canvas-document-ops";

/**
 * 幂等回执的请求摘要：`{ baseRevision, snapshotHash, operations }` 的规范化 JSON 取 SHA-256。
 * 租约令牌不参与摘要（刷新后的新租约可重放同一批请求）。
 */
export function canvasOperationsDigest(input: {
  baseRevision: number;
  snapshotHash: string;
  operations: readonly CanvasOperation[];
}): string {
  const canonical = canonicalJson({
    baseRevision: input.baseRevision,
    snapshotHash: input.snapshotHash,
    operations: input.operations,
  });
  return createHash("sha256").update(canonical).digest("hex");
}
