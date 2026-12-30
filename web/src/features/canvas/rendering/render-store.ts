/**
 * 节点内容层级与边投影外部 store（按 nodeId 订阅，不触发 CanvasSurface 重渲染）。
 */
import type { Edge } from "@xyflow/react";
import { useCallback, useSyncExternalStore } from "react";

import type { NodeRenderLevel } from "./render-model";

let controllerActive = false;
const levels = new Map<string, NodeRenderLevel>();
const nodeListeners = new Map<string, Set<() => void>>();
const edgeListeners = new Set<() => void>();
let projectedEdges: Edge[] = [];
let hasProjection = false;

export function isRenderControllerActive(): boolean {
  return controllerActive;
}

export function setRenderControllerActive(active: boolean): void {
  controllerActive = active;
}

export function getNodeRenderLevel(nodeId: string): NodeRenderLevel {
  if (!controllerActive) return "full";
  // 未评估节点（控制器尚未 prime / 同步 seed）按 full 渲染；控制器订阅会在文档变化时
  // 同步为新节点写入计划层级，避免批量 / 离屏新节点先全量挂载再降级
  return levels.get(nodeId) ?? "full";
}

export function hasNodeRenderLevel(nodeId: string): boolean {
  return controllerActive && levels.has(nodeId);
}

/** 同步写入新节点初始层级（新节点尚未挂载订阅者，无需通知） */
export function seedRenderLevels(changes: ReadonlyMap<string, NodeRenderLevel>): void {
  if (!controllerActive) return;
  for (const [id, level] of changes) {
    if (!levels.has(id)) levels.set(id, level);
  }
}

function notifyNode(nodeId: string): void {
  const listeners = nodeListeners.get(nodeId);
  if (!listeners) return;
  for (const listener of listeners) listener();
}

/** 批量应用层级变化：只通知真正变化的节点订阅者。 */
export function applyRenderLevels(changes: ReadonlyMap<string, NodeRenderLevel>): void {
  for (const [id, next] of changes) {
    const prev = levels.get(id);
    if (prev === next) continue;
    levels.set(id, next);
    notifyNode(id);
  }
}

export function replaceRenderLevels(next: ReadonlyMap<string, NodeRenderLevel>): void {
  const changedIds = new Set<string>();
  for (const [id, level] of levels) {
    if (!next.has(id)) {
      if (level !== "shell") changedIds.add(id);
    } else if (next.get(id) !== level) {
      changedIds.add(id);
    }
  }
  for (const id of next.keys()) {
    if (!levels.has(id)) changedIds.add(id);
  }
  levels.clear();
  for (const [id, level] of next) {
    levels.set(id, level);
  }
  for (const id of changedIds) notifyNode(id);
}

/** 清理已删除节点残留层级（卸载后的节点无需通知）。 */
export function pruneRenderLevels(keepIds: ReadonlySet<string>): void {
  for (const id of [...levels.keys()]) {
    if (!keepIds.has(id)) levels.delete(id);
  }
}

/**
 * 控制器卸载 / 测试重置：只清空状态，不通知订阅者。
 * 卸载清理阶段通知正在卸载的订阅者会触发 React 重新渲染并再次进入 render 期
 * prime，形成更新循环；节点组件本身也随画布一起卸载，无需层级通知。
 */
export function resetRenderStore(): void {
  levels.clear();
  projectedEdges = [];
  hasProjection = false;
  controllerActive = false;
}

export function setProjectedEdges(next: Edge[]): void {
  if (hasProjection && projectedEdges.length === next.length) {
    let same = true;
    for (let i = 0; i < next.length; i += 1) {
      if (projectedEdges[i] !== next[i]) {
        same = false;
        break;
      }
    }
    if (same) return;
  }
  projectedEdges = next;
  hasProjection = true;
  for (const listener of edgeListeners) listener();
}

function getProjectedEdges(): Edge[] {
  return projectedEdges;
}

function subscribeNode(nodeId: string, listener: () => void): () => void {
  let set = nodeListeners.get(nodeId);
  if (!set) {
    set = new Set();
    nodeListeners.set(nodeId, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0) nodeListeners.delete(nodeId);
  };
}

const getServerRenderLevel = () => "full" as const;

/** 节点内容叶组件按 id 订阅自己的渲染层级；未启用控制器时恒为 full。 */
export function useNodeRenderLevel(nodeId: string): NodeRenderLevel {
  const subscribe = useCallback((listener: () => void) => subscribeNode(nodeId, listener), [nodeId]);
  const getSnapshot = useCallback(() => getNodeRenderLevel(nodeId), [nodeId]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerRenderLevel);
}

function subscribeProjectedEdges(listener: () => void): () => void {
  edgeListeners.add(listener);
  return () => {
    edgeListeners.delete(listener);
  };
}

export function useProjectedEdges(): Edge[] {
  return useSyncExternalStore(subscribeProjectedEdges, getProjectedEdges, getProjectedEdges);
}
