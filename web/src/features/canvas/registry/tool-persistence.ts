/**
 * 工具条偏好持久化（specs/canvas/canvas-node-tool-registry.md 规则 3）。
 * 单键 `noxrea-canvas-toolbar-prefs`，版本化、容错读取、静默写入失败。
 */
import { useSyncExternalStore } from "react";

import { type CanvasToolPlacement, placementKey } from "./command-definition";

export const TOOL_PREFS_STORAGE_KEY = "noxrea-canvas-toolbar-prefs";
const PREFS_VERSION = 1;

export interface SurfacePrefs {
  order: string[];
  hidden: string[];
  /** 用户显式设为可见的 key（覆盖 defaultVisible: false 的默认隐藏） */
  shown: string[];
}

export interface ToolPrefsState {
  version: number;
  /** key 为偏好分区 scope（见 command-definition 的 toolbarScope）；node-toolbar 按节点类型隔离 */
  surfaces: Partial<Record<string, SurfacePrefs>>;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let state: ToolPrefsState = loadPrefs();
/** 已注册 placement key 白名单：registry 初始化时注入；null 表示尚未注册（加载阶段不过滤） */
let registeredKeys: ReadonlySet<string> | null = null;
/** 已注册偏好分区 scope 白名单：用于清理旧版 / 已删除分区 */
let registeredScopes: ReadonlySet<string> | null = null;

function knownKey(key: string): boolean {
  return registeredKeys === null || registeredKeys.has(key);
}

function knownScope(scope: string): boolean {
  return registeredScopes === null || registeredScopes.has(scope);
}

function emptyPrefs(): ToolPrefsState {
  return { version: PREFS_VERSION, surfaces: {} };
}

function sanitizeSurface(value: unknown): SurfacePrefs | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as { order?: unknown; hidden?: unknown; shown?: unknown };
  const order = Array.isArray(raw.order)
    ? raw.order.filter((id): id is string => typeof id === "string" && knownKey(id))
    : [];
  const hidden = Array.isArray(raw.hidden)
    ? [...new Set(raw.hidden.filter((id): id is string => typeof id === "string" && knownKey(id)))]
    : [];
  const shown = Array.isArray(raw.shown)
    ? [...new Set(raw.shown.filter((id): id is string => typeof id === "string" && knownKey(id)))]
    : [];
  return { order: [...new Set(order)], hidden, shown };
}

/** registry 初始化完成后注入白名单，并清理本地已持久化的未知 placement / 旧分区偏好。 */
export function setRegisteredPlacementKeys(keys: Iterable<string>, scopes: Iterable<string>): void {
  registeredKeys = new Set(keys);
  registeredScopes = new Set(scopes);
  const surfaces: ToolPrefsState["surfaces"] = {};
  let changed = false;
  for (const [scope, prefs] of Object.entries(state.surfaces)) {
    if (!prefs) continue;
    if (!knownScope(scope)) {
      changed = true;
      continue;
    }
    const filtered: SurfacePrefs = {
      order: prefs.order.filter(knownKey),
      hidden: prefs.hidden.filter(knownKey),
      shown: prefs.shown.filter(knownKey),
    };
    if (
      filtered.order.length !== prefs.order.length ||
      filtered.hidden.length !== prefs.hidden.length ||
      filtered.shown.length !== prefs.shown.length
    ) {
      changed = true;
    }
    if (filtered.order.length > 0 || filtered.hidden.length > 0 || filtered.shown.length > 0) {
      surfaces[scope] = filtered;
    } else if (
      prefs.order.length > 0 ||
      prefs.hidden.length > 0 ||
      prefs.shown.length > 0
    ) {
      changed = true;
    }
  }
  if (changed) {
    state = { version: PREFS_VERSION, surfaces };
    savePrefs(state);
  }
}

function sanitizePrefs(value: unknown): ToolPrefsState {
  if (typeof value !== "object" || value === null) return emptyPrefs();
  const raw = value as { version?: unknown; surfaces?: unknown };
  if (raw.version !== PREFS_VERSION || typeof raw.surfaces !== "object" || raw.surfaces === null) {
    return emptyPrefs();
  }
  const surfaces: ToolPrefsState["surfaces"] = {};
  for (const [scope, valueOfScope] of Object.entries(raw.surfaces as Record<string, unknown>)) {
    const parsed = sanitizeSurface(valueOfScope);
    if (parsed) surfaces[scope] = parsed;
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

function getToolPrefs(): ToolPrefsState {
  return state;
}

function subscribeToolPrefs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useToolPrefs(): ToolPrefsState {
  return useSyncExternalStore(subscribeToolPrefs, getToolPrefs, getToolPrefs);
}

function updateScope(scope: string, updater: (current: SurfacePrefs) => SurfacePrefs): void {
  const current = state.surfaces[scope] ?? { order: [], hidden: [], shown: [] };
  emit({
    version: PREFS_VERSION,
    surfaces: { ...state.surfaces, [scope]: updater(current) },
  });
}

/** 当前分区生效顺序（已注册的可见 / 隐藏键）；隐藏由 resolveSurface 应用。 */
export function setSurfaceOrder(scope: string, order: string[]): void {
  updateScope(scope, (current) => ({ ...current, order: order.filter(knownKey) }));
}

export function setPlacementHidden(scope: string, key: string, hidden: boolean): void {
  if (!knownKey(key)) return;
  updateScope(scope, (current) => {
    const nextHidden = new Set(current.hidden);
    const nextShown = new Set(current.shown);
    if (hidden) {
      nextHidden.add(key);
      nextShown.delete(key);
    } else {
      nextHidden.delete(key);
      nextShown.add(key);
    }
    return { ...current, hidden: [...nextHidden], shown: [...nextShown] };
  });
}

export function resetSurfacePrefs(scope: string): void {
  const next = { ...state.surfaces };
  delete next[scope];
  emit({ version: PREFS_VERSION, surfaces: next });
}

/** 解析给定分区全部 placement 的生效顺序（含隐藏项；未知 key 忽略，新项按默认顺序补入）。 */
export function resolveOrderedPlacements(
  placements: readonly CanvasToolPlacement[],
  scope: string,
): CanvasToolPlacement[] {
  const prefs = state.surfaces[scope];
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

export function isPlacementHidden(scope: string, placement: CanvasToolPlacement): boolean {
  if (placement.required || placement.customizable === false) return false;
  const prefs = state.surfaces[scope];
  const key = placementKey(placement);
  if (prefs?.hidden.includes(key)) return true;
  if (prefs?.shown.includes(key)) return false;
  return !placement.defaultVisible;
}

/** 仅用于测试重置模块状态。 */
export function resetToolPrefsForTests(next?: ToolPrefsState): void {
  state = next ? sanitizePrefs(next) : emptyPrefs();
  for (const listener of listeners) listener();
}
