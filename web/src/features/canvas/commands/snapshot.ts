/**
 * 客户端画布快照令牌（specs/canvas/canvas-agent-architecture.md 规则 5.3）。
 * 由当前规范画布内容派生，读写工具共用同一值。
 */
"use client";

import { canvasSnapshotHash } from "@leosa/shared/canvas-snapshot";

import { normalizeCanvasDocument } from "@/features/canvas/persistence/canvas-operations";
import { takeCanvasSnapshot } from "@/features/canvas/stores/canvas-store";
import type { CanvasData } from "@/features/canvas/types";

export function getCanvasSnapshotHash(): string {
  const snapshot = takeCanvasSnapshot();
  const document = normalizeCanvasDocument({
    nodes: snapshot.nodes,
    edges: snapshot.edges,
    viewport: snapshot.viewport,
    minimapVisible: snapshot.minimapVisible,
    snapEnabled: snapshot.snapEnabled,
  } as CanvasData);
  return canvasSnapshotHash(document);
}

export { CANVAS_SNAPSHOT_STALE_CODE } from "@leosa/shared/canvas-snapshot";
