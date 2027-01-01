/**
 * 选项内调度（specs/platform/admin-channels-models.md 规则 12）。
 * 只在同一前台选项的用户可用线路内调度：排除已尝试线路与冷却线路后，
 * 取最高优先级档，档内按 weight 权重随机；当前档全部冷却时按优先级降序进入下一档。
 */
import {
  textCapabilitiesSatisfyInput,
  userAvailableRoutesOfOption,
  type ChannelCapability,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type TextMediaCounts,
} from "@leosa/shared/channels";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";
import { isRouteCooling as defaultIsRouteCooling } from "./cooldown";

export type CoolingCheck = (channelId: string, channelModelId: string) => Promise<boolean>;

export interface RouteSelectionResult {
  route: ExecutionRouteRecord | null;
  /** 排除已尝试线路后是否存在候选（用于区分「无线路」与「全部冷却」） */
  hadCandidates: boolean;
}

/** 档内按权重随机抽取（weight 非法 / 非正按 1 处理） */
export function weightedPickRoute(
  routes: readonly ExecutionRouteRecord[],
  rng: () => number = Math.random,
): ExecutionRouteRecord | null {
  if (routes.length === 0) return null;
  const weights = routes.map((route) => {
    const w = Number(route.weight);
    return Number.isFinite(w) && w > 0 ? w : 1;
  });
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (!(total > 0)) return routes[0] ?? null;
  let target = rng() * total;
  if (!Number.isFinite(target) || target < 0) target = 0;
  for (let i = 0; i < routes.length; i += 1) {
    target -= weights[i]!;
    if (target < 0) return routes[i]!;
  }
  return routes[routes.length - 1] ?? null;
}

export interface SelectRouteInput {
  graph: Pick<RuntimeCatalogGraph, "channels" | "channelModels">;
  option: Pick<ModelOptionRecord, "enabled" | "routes">;
  capability: ChannelCapability;
  /** 已尝试（明确拒绝等）的线路 id，不再重试 */
  excludedRouteIds?: ReadonlySet<string>;
  /** 本次请求所需三类素材数量；数量为 0 的模态不限制线路能力 */
  requiredMediaCounts?: Partial<TextMediaCounts>;
  isCooling?: CoolingCheck;
  rng?: () => number;
}

export async function selectRouteForOption(input: SelectRouteInput): Promise<RouteSelectionResult> {
  const excluded = input.excludedRouteIds ?? new Set<string>();
  const required = input.requiredMediaCounts ?? {};
  const candidates = userAvailableRoutesOfOption(input.option, input.capability, input.graph).filter((route) => {
    if (excluded.has(route.id)) return false;
    if (input.capability !== "text") return true;
    const cm = input.graph.channelModels.find((item) => item.id === route.channelModelId);
    return Boolean(cm && textCapabilitiesSatisfyInput(cm.textCapabilities, required));
  });
  if (candidates.length === 0) return { route: null, hadCandidates: false };

  const isCooling = input.isCooling ?? defaultIsRouteCooling;
  const tiers = new Map<number, ExecutionRouteRecord[]>();
  for (const route of candidates) {
    const priority = Number(route.priority) || 0;
    const bucket = tiers.get(priority);
    if (bucket) bucket.push(route);
    else tiers.set(priority, [route]);
  }
  const priorities = [...tiers.keys()].sort((a, b) => b - a);
  for (const priority of priorities) {
    const tier = tiers.get(priority) ?? [];
    const available: ExecutionRouteRecord[] = [];
    for (const route of tier) {
      const cm = input.graph.channelModels.find((item) => item.id === route.channelModelId);
      if (!cm) continue;
      if (await isCooling(cm.channelId, cm.id)) continue;
      available.push(route);
    }
    if (available.length > 0) {
      return { route: weightedPickRoute(available, input.rng), hadCandidates: true };
    }
  }
  return { route: null, hadCandidates: true };
}
