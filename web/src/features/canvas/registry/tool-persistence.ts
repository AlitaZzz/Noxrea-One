/**
 * 工具条偏好持久化（specs/canvas/canvas-node-tool-registry.md 规则 3）。
 * 单键 `noxrea-canvas-toolbar-prefs`，版本化、容错读取、静默写入失败。
 */
import { useSyncExternalStore } from "react";

import { type CanvasSurface, type CanvasToolPlacement,placementKey } from "./command-definition";

export const TOOL_PREFS_STORAGE_KEY = "noxrea-canvas-toolbar-prefs";
const PREFS_VERSION = 1;

export interface SurfacePrefs {
  order: string[];
  hidden: string[];
}

export interface ToolPrefsState {
  version: number;
  surfaces: Partial<Record<CanvasSurface, SurfacePrefs>>;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let state: ToolPrefsState = loadPrefs();

function emptyPrefs(): ToolPrefsState {
  return { version: PREFS_VERSION, surfaces: {} };
}

function sanitizeSurface(value: unknown): SurfacePrefs | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as { order?: unknown; hidden?: unknown };
  const order = Array.isArray(raw.order)
    ? raw.order.filter((id): id is string => typeof id === "string")
    : [];
  const hidden = Array.isArray(raw.hidden)
    ? [...new Set(raw.hidden.filter((id): id is string => typeof id === "string"))]
    : [];
  return { order: [...new Set(order)], hidden };
}

function sanitizePrefs(value: unknown): ToolPrefsState {
  if (typeof value !== "object" || value === null) return emptyPrefs();
  const raw = value as { version?: unknown; surfaces?: unknown };
  if (raw.version !== PREFS_VERSION || typeof raw.surfaces !== "object" || raw.surfaces === null) {
    return emptyPrefs();
  }
  const surfaces: ToolPrefsState["surfaces"] = {};
  for (const [surface, valueOfSurface] of Object.entries(raw.surfaces as Record<string, unknown>)) {
    const parsed = sanitizeSurface(valueOfSurface);
    if (parsed) surfaces[surface as CanvasSurface] = parsed;
  }
  return { version: PREFS_VERSION, surfaces };
}

function loadPrefs(): ToolPrefsState {
  try {
    if (typeof localStorage === "undefined") return emptyPrefs();
    const raw = localStorage.getItem(TOOL_PREFS_STORAGE_KEY);
    if (!raw) return emptyPrefs();
    return sanitizePrefs(JSON.parse(raw) as unknown);
  } catch {
    return emptyPrefs();
  }
}

function savePrefs(next: ToolPrefsState): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(TOOL_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // localStorage 不可用 / 配额不足：沿用内存值，不阻断画布
  }
}

function emit(next: ToolPrefsState): void {
  state = next;
  savePrefs(next);
  for (const listener of listeners) listener();
}

export function getToolPrefs(): ToolPrefsState {
  return state;
}

export function subscribeToolPrefs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useToolPrefs(): ToolPrefsState {
  return useSyncExternalStore(subscribeToolPrefs, getToolPrefs, getToolPrefs);
}

function updateSurface(surface: CanvasSurface, updater: (current: SurfacePrefs) => SurfacePrefs): void {
  const current = state.surfaces[surface] ?? { order: [], hidden: [] };
  emit({
    version: PREFS_VERSION,
    surfaces: { ...state.surfaces, [surface]: updater(current) },
  });
}

/** 当前界面生效顺序（已注册的可见 / 隐藏键）；隐藏由 resolveSurface 应用。 */
export function setSurfaceOrder(surface: CanvasSurface, order: string[]): void {
  updateSurface(surface, (current) => ({ ...current, order }));
}

export function setPlacementHidden(surface: CanvasSurface, key: string, hidden: boolean): void {
  updateSurface(surface, (current) => {
    const next = new Set(current.hidden);
    if (hidden) next.add(key);
    else next.delete(key);
    return { ...current, hidden: [...next] };
  });
}

export function resetSurfacePrefs(surface: CanvasSurface): void {
  const next = { ...state.surfaces };
  delete next[surface];
  emit({ version: PREFS_VERSION, surfaces: next });
}

/** 解析给定界面全部 placement 的生效顺序（含隐藏项；未知 key 忽略，新项按默认顺序补入）。 */
export function resolveOrderedPlacements(
  placements: readonly CanvasToolPlacement[],
  surface: CanvasSurface,
): CanvasToolPlacement[] {
  const prefs = state.surfaces[surface];
  const byKey = new Map(placements.map((placement) => [placementKey(placement), placement]));
  const ordered: CanvasToolPlacement[] = [];
  const seen = new Set<string>();
  for (const key of prefs?.order ?? []) {
    const placement = byKey.get(key);
    if (placement && !seen.has(key)) {
      ordered.push(placement);
      seen.add(key);
    }
  }
  const rest = placements
    .filter((placement) => !seen.has(placementKey(placement)))
    .sort((a, b) => a.defaultOrder - b.defaultOrder || placementKey(a).localeCompare(placementKey(b)));
  // 新注册项按 defaultOrder 归并进已有顺序（插到第一个默认顺序更大的已有项之前），
  // 不追加到用户排序末尾
  for (const placement of rest) {
    const insertAt = ordered.findIndex((existing) => existing.defaultOrder > placement.defaultOrder);
    if (insertAt === -1) ordered.push(placement);
    else ordered.splice(insertAt, 0, placement);
  }
  return ordered;
}

export function isPlacementHidden(surface: CanvasSurface, placement: CanvasToolPlacement): boolean {
  if (placement.required) return false;
  const prefs = state.surfaces[surface];
  if (prefs?.hidden.includes(placementKey(placement))) return true;
  return !placement.defaultVisible;
}

/** 仅用于测试重置模块状态。 */
export function resetToolPrefsForTests(next?: ToolPrefsState): void {
  state = next ? sanitizePrefs(next) : emptyPrefs();
  for (const listener of listeners) listener();
}
