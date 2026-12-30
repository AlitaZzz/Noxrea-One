/**
 * 画布连线显隐（specs/canvas/canvas-connection-visibility.md）。
 *
 * 开关是个人视图偏好：按浏览器保存在 localStorage，不进入文档 / 保存 / 撤销。
 * 可见性过滤采用聚焦揭示：隐藏模式只保留已选连线与聚焦节点（悬停 / 选中 /
 * 活动编辑宿主）的直接连线；同一结果驱动渲染与命中，避免幽灵连线。
 */
import type { Edge } from "@xyflow/react";
import { useSyncExternalStore } from "react";

export const CONNECTIONS_HIDDEN_STORAGE_KEY = "noxrea-canvas-hide-connections";

type Listener = () => void;

const listeners = new Set<Listener>();

function readStoredHideConnections(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(CONNECTIONS_HIDDEN_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

let hideConnections = readStoredHideConnections();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribeHideConnections(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getHideConnectionsSnapshot(): boolean {
  return hideConnections;
}

function getHideConnectionsServerSnapshot(): boolean {
  return false;
}

export function useHideConnections(): boolean {
  return useSyncExternalStore(
    subscribeHideConnections,
    getHideConnectionsSnapshot,
    getHideConnectionsServerSnapshot,
  );
}

export function setConnectionsHidden(next: boolean): void {
  if (hideConnections === next) return;
  hideConnections = next;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CONNECTIONS_HIDDEN_STORAGE_KEY, String(next));
    }
  } catch {
    // localStorage 不可用 / 配额不足：保留当前会话内的选择。
  }
  emit();
}

/** 仅测试使用：复位模块级状态，避免用例间相互污染。 */
export function resetHideConnectionsForTests(value = false): void {
  hideConnections = value;
  listeners.clear();
}

export interface ConnectionVisibilityOptions {
  hideConnections: boolean;
  focusedNodeIds: ReadonlySet<string>;
  selectedEdgeIds: ReadonlySet<string>;
}

/**
 * 计算可见连线。隐藏模式关闭时原样返回输入集合（保持引用稳定）；
 * 隐藏模式开启时保留已选连线与任一端点属于聚焦节点的连线。
 */
export function filterVisibleConnections<T extends Pick<Edge, "id" | "source" | "target">>(
  edges: readonly T[],
  { hideConnections: hidden, focusedNodeIds, selectedEdgeIds }: ConnectionVisibilityOptions,
): readonly T[] {
  if (!hidden) return edges;
  return edges.filter(
    (edge) =>
      selectedEdgeIds.has(edge.id) ||
      focusedNodeIds.has(edge.source) ||
      focusedNodeIds.has(edge.target),
  );
}
