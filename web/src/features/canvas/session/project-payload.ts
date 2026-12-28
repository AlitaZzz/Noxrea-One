/**
 * SSE 握手下发项目快照的解析。
 *
 * 画布文档归 canvas：解析与默认值都在这里，`entities/project` 只接收
 * 投影后的 `ProjectSummary`（投影实现归 entity），不接触 `nodes` / `edges` / `viewport`。
 * 载荷不合法返回 null，调用方按协议错误收敛且不写任何状态。
 */
import { isValidCanvasDocument } from "@leosa/shared/canvas-document";
import { firstImageSrc } from "@leosa/shared/canvas-summary";
import { isNonEmptyString, isRecord } from "@leosa/shared/object";
import { toTimestamp } from "@leosa/shared/time";

import { DEFAULT_SNAP_ENABLED, DEFAULT_VIEWPORT } from "@/lib/constants";
import type { ViewportState } from "@/lib/types/canvas";

import type { AnyEdge, AnyNode, CanvasProject } from "../types";

/** 解析并校验后的画布文档（握手快照与本地保存记录共用的文档结构）。 */
export interface ParsedCanvasDocument {
  nodes: AnyNode[];
  edges: AnyEdge[];
  viewport: ViewportState;
  minimapVisible: boolean;
  snapEnabled: boolean;
  agentModel?: string;
}

/**
 * 校验并映射画布文档（画布内容的信任边界：服务端 canvasData 与本地保存记录的 document
 * 都是未验证 JSON，与服务端写入共用 `@leosa/shared/canvas-document` 的形状校验）。
 */
export function parseCanvasDocument(value: unknown): ParsedCanvasDocument | null {
  if (!isValidCanvasDocument(value)) return null;
  const nodes = (value.nodes ?? []) as unknown as AnyNode[];
  const edges = (value.edges ?? []) as unknown as AnyEdge[];
  const viewport: ViewportState = value.viewport !== undefined
    ? { x: value.viewport.x, y: value.viewport.y, zoom: value.viewport.zoom }
    : DEFAULT_VIEWPORT;
  const minimapVisible = value.minimapVisible ?? true;
  const snapEnabled = value.snapEnabled ?? DEFAULT_SNAP_ENABLED;
  // 保存文档允许用 null 清除 agentModel（见 canvas.save-operations-sync 规则 4）
  const agentModel = value.agentModel === undefined || value.agentModel === null
    ? undefined
    : value.agentModel;
  return { nodes, edges, viewport, minimapVisible, snapEnabled, agentModel };
}

/**
 * 校验并映射握手项目快照。非法载荷返回 null（调用方按协议错误处理）。
 * `revision` 缺省折算为 1；类型或取值错误视为非法，避免把脏值写进 revision 账本。
 */
export function parseCanvasProject(payload: unknown): CanvasProject | null {
  if (!isRecord(payload)) return null;
  if (!isNonEmptyString(payload.id) || typeof payload.name !== "string") return null;
  if (typeof payload.updatedAt !== "string") return null;

  let revision = 1;
  if (payload.revision !== undefined) {
    const value = payload.revision;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return null;
    revision = value;
  }
  const coverKey = payload.coverKey;
  if (coverKey !== undefined && coverKey !== null && typeof coverKey !== "string") return null;
  const canvasData = payload.canvasData;
  if (canvasData !== undefined && !isRecord(canvasData)) return null;
  const doc = parseCanvasDocument(canvasData ?? {});
  if (doc === null) return null;

  return {
    id: payload.id,
    name: payload.name,
    revision,
    updatedAt: toTimestamp(payload.updatedAt, Date.now()),
    thumbnail: coverKey ?? firstImageSrc(doc.nodes),
    coverKey: coverKey ?? undefined,
    nodeCount: doc.nodes.length,
    viewport: doc.viewport,
    minimapVisible: doc.minimapVisible,
    snapEnabled: doc.snapEnabled,
    agentModel: doc.agentModel,
    nodes: doc.nodes,
    edges: doc.edges,
  };
}
