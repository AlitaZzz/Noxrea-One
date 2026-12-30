/**
 * 画布运行态仓库（与文档实体严格分离）。
 *
 * 选中、React Flow 实测尺寸、上传会话状态都是界面会话状态，不属于项目文档：
 * 不进入历史补丁、不参与保存哈希、刷新即重置。文档 store 只保存规范节点/连线，
 * 渲染层在边界处把本仓库投影到 React Flow 节点/连线上。
 */
import { create } from "zustand";

import type { UploadState } from "@/lib/types/canvas";

export interface NodeMeasuredSize {
  width: number;
  height: number;
}

/** 渐进渲染强制 full 的瞬时原因（派生原因由渲染控制器另行计算）。 */
export type ForcedFullReason =
  | "dragging"
  | "resizing"
  | "connecting"
  | "connection-target"
  | "marquee-hover"
  | "video-hover"
  | "recent-interaction";

interface CanvasRuntimeState {
  selectedNodeIds: ReadonlySet<string>;
  selectedEdgeIds: ReadonlySet<string>;
  measuredByNodeId: ReadonlyMap<string, NodeMeasuredSize>;
  uploadsByNodeId: ReadonlyMap<string, UploadState>;
  forcedFullReasons: ReadonlyMap<string, ReadonlySet<ForcedFullReason>>;
  /** 整理动画进行中：渲染控制器将其视为手势期（只允许手势预览计划） */
  tidyAnimating: boolean;

  /** 覆盖节点选区；无变化时不写状态。 */
  setSelectedNodeIds: (ids: Iterable<string>) => void;
  /** 覆盖连线选区；无变化时不写状态。 */
  setSelectedEdgeIds: (ids: Iterable<string>) => void;
  /** 按节点表重建节点选区（谓词按 id 判定）；返回是否变化。 */
  applyNodeSelection: (nodeIds: readonly string[], isSelected: (id: string) => boolean) => boolean;
  clearSelection: () => void;

  setMeasured: (nodeId: string, size: NodeMeasuredSize | null) => void;
  setUpload: (nodeId: string, upload: UploadState | null) => void;
  /** 登记 / 释放某节点的强制 full 原因（同原因幂等）。 */
  setForcedFullReason: (nodeId: string, reason: ForcedFullReason, active: boolean) => void;
  /** 整理动画开始 / 结束（幂等）；变更通知驱动渲染控制器进入 / 退出手势计划。 */
  setTidyAnimating: (active: boolean) => void;
  /** 文档节点 / 连线被移除后清理对应运行态（选区 / 实测 / 上传）。 */
  pruneEntities: (nodeIds: ReadonlySet<string>, edgeIds: ReadonlySet<string>) => void;
  /** 清空全部上传会话态（会话切换 / 中止时由上传管道调用）。 */
  clearUploads: () => void;
  resetRuntime: () => void;
}

const EMPTY_NODE_SET: ReadonlySet<string> = new Set();
const EMPTY_EDGE_SET: ReadonlySet<string> = new Set();
const EMPTY_MEASURED: ReadonlyMap<string, NodeMeasuredSize> = new Map();
const EMPTY_UPLOADS: ReadonlyMap<string, UploadState> = new Map();
const EMPTY_FORCED: ReadonlyMap<string, ReadonlySet<ForcedFullReason>> = new Map();

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

function toSet(ids: Iterable<string>): Set<string> {
  return new Set(ids);
}

function measuredEqual(a: NodeMeasuredSize | undefined, b: NodeMeasuredSize | null): boolean {
  if (b === null) return a === undefined;
  return a !== undefined && a.width === b.width && a.height === b.height;
}

export const useCanvasRuntimeStore = create<CanvasRuntimeState>()((set, get) => ({
  selectedNodeIds: EMPTY_NODE_SET,
  selectedEdgeIds: EMPTY_EDGE_SET,
  measuredByNodeId: EMPTY_MEASURED,
  uploadsByNodeId: EMPTY_UPLOADS,
  forcedFullReasons: EMPTY_FORCED,
  tidyAnimating: false,

  setSelectedNodeIds: (ids) => {
    const next = toSet(ids);
    if (setsEqual(get().selectedNodeIds, next)) return;
    set({ selectedNodeIds: next.size === 0 ? EMPTY_NODE_SET : next });
  },
  setSelectedEdgeIds: (ids) => {
    const next = toSet(ids);
    if (setsEqual(get().selectedEdgeIds, next)) return;
    set({ selectedEdgeIds: next.size === 0 ? EMPTY_EDGE_SET : next });
  },
  applyNodeSelection: (nodeIds, isSelected) => {
    const next = new Set<string>();
    for (const id of nodeIds) {
      if (isSelected(id)) next.add(id);
    }
    if (setsEqual(get().selectedNodeIds, next)) return false;
    set({ selectedNodeIds: next.size === 0 ? EMPTY_NODE_SET : next });
    return true;
  },
  clearSelection: () => {
    const state = get();
    if (state.selectedNodeIds.size === 0 && state.selectedEdgeIds.size === 0) return;
    set({ selectedNodeIds: EMPTY_NODE_SET, selectedEdgeIds: EMPTY_EDGE_SET });
  },

  setMeasured: (nodeId, size) => {
    const current = get().measuredByNodeId;
    if (measuredEqual(current.get(nodeId), size)) return;
    const next = new Map(current);
    if (size === null) next.delete(nodeId);
    else next.set(nodeId, { width: size.width, height: size.height });
    set({ measuredByNodeId: next.size === 0 ? EMPTY_MEASURED : next });
  },
  setUpload: (nodeId, upload) => {
    const current = get().uploadsByNodeId;
    if (current.get(nodeId) === (upload ?? undefined)) return;
    const next = new Map(current);
    if (upload === null) next.delete(nodeId);
    else next.set(nodeId, upload);
    set({ uploadsByNodeId: next.size === 0 ? EMPTY_UPLOADS : next });
  },
  setForcedFullReason: (nodeId, reason, active) => {
    const current = get().forcedFullReasons;
    const reasons = current.get(nodeId);
    if (active) {
      if (reasons?.has(reason)) return;
      const next = new Map(current);
      const nextReasons = new Set(reasons ?? []);
      nextReasons.add(reason);
      next.set(nodeId, nextReasons);
      set({ forcedFullReasons: next });
      return;
    }
    if (!reasons?.has(reason)) return;
    const nextReasons = new Set(reasons);
    nextReasons.delete(reason);
    const next = new Map(current);
    if (nextReasons.size === 0) next.delete(nodeId);
    else next.set(nodeId, nextReasons);
    set({ forcedFullReasons: next.size === 0 ? EMPTY_FORCED : next });
  },
  setTidyAnimating: (active) => {
    if (get().tidyAnimating === active) return;
    set({ tidyAnimating: active });
  },
  pruneEntities: (nodeIds, edgeIds) => {
    const state = get();
    let nextSelected: Set<string> | null = null;
    for (const id of state.selectedNodeIds) {
      if (nodeIds.has(id)) continue;
      nextSelected ??= new Set(state.selectedNodeIds);
      nextSelected.delete(id);
    }
    let nextSelectedEdges: Set<string> | null = null;
    for (const id of state.selectedEdgeIds) {
      if (edgeIds.has(id)) continue;
      nextSelectedEdges ??= new Set(state.selectedEdgeIds);
      nextSelectedEdges.delete(id);
    }
    let nextMeasured: Map<string, NodeMeasuredSize> | null = null;
    for (const id of state.measuredByNodeId.keys()) {
      if (nodeIds.has(id)) continue;
      nextMeasured ??= new Map(state.measuredByNodeId);
      nextMeasured.delete(id);
    }
    let nextUploads: Map<string, UploadState> | null = null;
    for (const id of state.uploadsByNodeId.keys()) {
      if (nodeIds.has(id)) continue;
      nextUploads ??= new Map(state.uploadsByNodeId);
      nextUploads.delete(id);
    }
    let nextForced: Map<string, ReadonlySet<ForcedFullReason>> | null = null;
    for (const id of state.forcedFullReasons.keys()) {
      if (nodeIds.has(id)) continue;
      nextForced ??= new Map(state.forcedFullReasons);
      nextForced.delete(id);
    }
    if (!nextSelected && !nextSelectedEdges && !nextMeasured && !nextUploads && !nextForced) return;
    set({
      ...(nextSelected
        ? { selectedNodeIds: nextSelected.size === 0 ? EMPTY_NODE_SET : nextSelected }
        : {}),
      ...(nextSelectedEdges
        ? { selectedEdgeIds: nextSelectedEdges.size === 0 ? EMPTY_EDGE_SET : nextSelectedEdges }
        : {}),
      ...(nextMeasured
        ? { measuredByNodeId: nextMeasured.size === 0 ? EMPTY_MEASURED : nextMeasured }
        : {}),
      ...(nextUploads
        ? { uploadsByNodeId: nextUploads.size === 0 ? EMPTY_UPLOADS : nextUploads }
        : {}),
      ...(nextForced
        ? { forcedFullReasons: nextForced.size === 0 ? EMPTY_FORCED : nextForced }
        : {}),
    });
  },
  clearUploads: () => {
    if (get().uploadsByNodeId.size === 0) return;
    set({ uploadsByNodeId: EMPTY_UPLOADS });
  },
  resetRuntime: () =>
    set({
      selectedNodeIds: EMPTY_NODE_SET,
      selectedEdgeIds: EMPTY_EDGE_SET,
      measuredByNodeId: EMPTY_MEASURED,
      uploadsByNodeId: EMPTY_UPLOADS,
      forcedFullReasons: EMPTY_FORCED,
      tidyAnimating: false,
    }),
}));

/** 读取节点实测尺寸（非 React 调用方使用）。 */
export function getNodeMeasured(nodeId: string): NodeMeasuredSize | undefined {
  return useCanvasRuntimeStore.getState().measuredByNodeId.get(nodeId);
}

/** 读取节点上传会话态（非 React 调用方使用）。 */
export function getNodeUpload(nodeId: string): UploadState | undefined {
  return useCanvasRuntimeStore.getState().uploadsByNodeId.get(nodeId);
}
