/**
 * 节点内容层级与边投影外部 store（按 nodeId 订阅，不触发 CanvasSurface 重渲染）。
 */
import type { Edge } from "@xyflow/react";
import { useSyncExternalStore } from "react";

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
  // 新加入、尚未被控制器评估的节点先按 full 渲染，避免创建瞬间闪外壳
  return levels.get(nodeId) ?? "full";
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
    if (!next.has(id) && level !== "shell") changedIds.add(id);
  }
  levels.clear();
  for (const [id, level] of next) {
    levels.set(id, level);
  }
  for (const id of changedIds) notifyNode(id);
  for (const id of next.keys()) notifyNode(id);
}

/** 清理已删除节点残留层级（卸载后的节点无需通知）。 */
export function pruneRenderLevels(keepIds: ReadonlySet<string>): void {
  for (const id of [...levels.keys()]) {
    if (!keepIds.has(id)) levels.delete(id);
  }
}

export function resetRenderStore(): void {
  const ids = new Set([...levels.keys(), ...nodeListeners.keys()]);
  levels.clear();
  projectedEdges = [];
  hasProjection = false;
  controllerActive = false;
  for (const id of ids) notifyNode(id);
  for (const listener of edgeListeners) listener();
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

/** 节点内容叶组件按 id 订阅自己的渲染层级；未启用控制器时恒为 full。 */
export function useNodeRenderLevel(nodeId: string): NodeRenderLevel {
  return useSyncExternalStore(
    (listener) => subscribeNode(nodeId, listener),
    () => getNodeRenderLevel(nodeId),
    () => "full",
  );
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
