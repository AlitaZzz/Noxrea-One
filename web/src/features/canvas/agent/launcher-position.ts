/**
 * Agent 角色入口的屏幕内定位纯函数与本地偏好存储。
 * 坐标以画布容器右缘 / 下缘为基准（right / bottom，像素），元素尺寸变化或容器缩放时
 * 统一通过 clamp 收进容器边界并保留最小边距。位置是设备本地 UI 偏好，不随账号同步；
 * 读取走 useSyncExternalStore（服务端快照固定为默认位置），避免 SSR 水合不一致。
 */
import { useSyncExternalStore } from "react";

export interface AgentLauncherPosition {
  right: number;
  bottom: number;
}

export interface AgentLauncherBounds {
  width: number;
  height: number;
}

export interface AgentLauncherSize {
  width: number;
  height: number;
}

export const AGENT_LAUNCHER_POSITION_KEY = "noxrea-agent-launcher-position";
export const AGENT_LAUNCHER_MARGIN = 20;
export const AGENT_LAUNCHER_DEFAULT_INSET = 24;

export const DEFAULT_AGENT_LAUNCHER_POSITION: AgentLauncherPosition = {
  right: AGENT_LAUNCHER_DEFAULT_INSET,
  bottom: AGENT_LAUNCHER_DEFAULT_INSET,
};

/** 把 right / bottom 偏移钳制在容器内；容器过小时把边距减半，保证元素仍可见可点。 */
export function clampAgentLauncherPosition(
  position: AgentLauncherPosition,
  bounds: AgentLauncherBounds,
  size: AgentLauncherSize,
  margin = AGENT_LAUNCHER_MARGIN,
): AgentLauncherPosition {
  const clampAxis = (value: number, extent: number, dimension: number) => {
    const available = Math.max(0, extent - dimension);
    const edge = Math.min(margin, available / 2);
    return Math.round(Math.min(Math.max(value, edge), available - edge));
  };
  return {
    right: clampAxis(position.right, bounds.width, size.width),
    bottom: clampAxis(position.bottom, bounds.height, size.height),
  };
}

/** 解析持久化值；损坏或非有限数值一律视为无记录（入口回到默认位置，不得因此消失）。 */
export function parseAgentLauncherPosition(raw: string | null): AgentLauncherPosition | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { right, bottom } = value as Record<string, unknown>;
    if (typeof right !== "number" || !Number.isFinite(right)) return null;
    if (typeof bottom !== "number" || !Number.isFinite(bottom)) return null;
    return { right, bottom };
  } catch {
    return null;
  }
}

export function readStoredAgentLauncherPosition(): AgentLauncherPosition | null {
  if (typeof window === "undefined") return null;
  try {
    return parseAgentLauncherPosition(window.localStorage.getItem(AGENT_LAUNCHER_POSITION_KEY));
  } catch {
    return null;
  }
}

export function storeAgentLauncherPosition(position: AgentLauncherPosition): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AGENT_LAUNCHER_POSITION_KEY, JSON.stringify(position));
  } catch {
    /* 存储不可用仅影响位置记忆 */
  }
}

// 模块级偏好快照：客户端模块加载时读取 localStorage，服务端固定返回默认位置。
let preference: AgentLauncherPosition = readStoredAgentLauncherPosition() ?? DEFAULT_AGENT_LAUNCHER_POSITION;
const listeners = new Set<() => void>();

function handleStorage(event: StorageEvent): void {
  if (event.key !== AGENT_LAUNCHER_POSITION_KEY) return;
  const next = parseAgentLauncherPosition(event.newValue) ?? DEFAULT_AGENT_LAUNCHER_POSITION;
  if (next.right === preference.right && next.bottom === preference.bottom) return;
  preference = next;
  for (const listener of listeners) listener();
}

function subscribePreference(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("storage", handleStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", handleStorage);
  };
}

function getPreferenceSnapshot(): AgentLauncherPosition {
  return preference;
}

function getServerPreferenceSnapshot(): AgentLauncherPosition {
  return DEFAULT_AGENT_LAUNCHER_POSITION;
}

/** 读取当前内存中的入口位置快照（供连续键盘事件在重渲染前基于最新值累加）。 */
export function getAgentLauncherPositionPreference(): AgentLauncherPosition {
  return preference;
}

/** 更新入口位置：写本地存储并通知所有已挂载的入口。 */
export function setAgentLauncherPositionPreference(next: AgentLauncherPosition): void {
  if (preference.right === next.right && preference.bottom === next.bottom) return;
  preference = next;
  storeAgentLauncherPosition(next);
  for (const listener of listeners) listener();
}

export function useAgentLauncherPositionPreference(): AgentLauncherPosition {
  return useSyncExternalStore(subscribePreference, getPreferenceSnapshot, getServerPreferenceSnapshot);
}
