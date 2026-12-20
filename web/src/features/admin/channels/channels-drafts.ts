import {
  type ChannelCapability,
  channelCapabilityOf,
  type ChannelCatalogEntry,
  type ChannelModelRecord,
  type ChannelModelWriteInput,
  type ChannelRecord,
  type ChannelsGraph,
  type ChannelsSnapshot,
  cloneData,
  defaultCatalogProtocols,
  type ExecutionConfig,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  normalizeExecutionConfig,
  normalizeMapping,
  normalizeProtocolId,
  normalizeRefDelivery,
  normalizeTags,
  normalizeVideoModes,
  optionTagsOf,
  type OptionTier,
  optionTiers,
  type ParamSchema,
  type PublicModelRecord,
  type PublicModelWriteInput,
  routeEffective,
  type VideoModes,
} from "@leosa/shared/channels";

import { ApiError } from "@/lib/api/client";

// ── 渠道草稿 ──

export interface ChannelDraft {
  id: string | null;
  name: string;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  proxyUrl: string;
  headersText: string;
}

export function newChannelDraft(): ChannelDraft {
  return { id: null, name: "", baseUrl: "", apiKey: "", enabled: true, proxyUrl: "", headersText: "" };
}

export function channelDraftOf(channel: ChannelRecord): ChannelDraft {
  const headers = Array.isArray(channel.headers) ? channel.headers : [];
  return {
    id: channel.id,
    name: channel.name,
    baseUrl: channel.baseUrl,
    apiKey: "",
    enabled: channel.enabled,
    proxyUrl: channel.proxyUrl ?? "",
    headersText: headers.length ? JSON.stringify(headers, null, 2) : "",
  };
}

// ── 选择上游模型草稿 ──

export interface CatalogManualEntry {
  key: string;
  capability: ChannelCapability;
}

export interface CatalogPickerState {
  channelId: string;
  protocols: Record<ChannelCapability, string>;
  selected: string[];
  removed: string[];
  manual: CatalogManualEntry[];
  manualCapability: ChannelCapability;
  search: string;
  capability: "all" | ChannelCapability;
  view: "all" | "unreleased" | "released";
  catalog: ChannelCatalogEntry[];
  syncedAt: string | null;
}

export function newCatalogPickerState(channel: ChannelRecord): CatalogPickerState {
  return {
    channelId: channel.id,
    protocols: defaultCatalogProtocols(),
    selected: [],
    removed: [],
    manual: [],
    manualCapability: "image",
    search: "",
    capability: "all",
    view: "all",
    catalog: cloneData(channel.catalog ?? []),
    syncedAt: channel.catalogSyncedAt ?? null,
  };
}

export interface CatalogPickerItem {
  key: string;
  capability: ChannelCapability;
  manual: boolean;
  offCatalog: boolean;
  existingCm: ChannelModelRecord | null;
}

/** 选择器条目：上游目录 → 手动添加 → 已是渠道模型但不在目录中（目录外）。同 key 以已有渠道模型的能力为准。 */
export function catalogPickerItems(
  picker: CatalogPickerState,
  channelCms: readonly ChannelModelRecord[],
): CatalogPickerItem[] {
  const byKey = new Map(channelCms.map((cm) => [cm.upstreamModelKey, cm]));
  const items: CatalogPickerItem[] = [];
  const seen = new Set<string>();
  const push = (key: string, capability: ChannelCapability, manual: boolean, offCatalog: boolean) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    const cm = byKey.get(key) ?? null;
    items.push({ key, capability: cm ? cm.capability : capability, manual, offCatalog, existingCm: cm });
  };
  for (const entry of picker.catalog) push(entry.key, entry.capability, false, false);
  for (const entry of picker.manual) push(entry.key, entry.capability, true, false);
  for (const cm of channelCms) push(cm.upstreamModelKey, cm.capability, true, true);
  return items;
}

export function catalogPickerVisibleItems(
  picker: CatalogPickerState,
  items: readonly CatalogPickerItem[],
): CatalogPickerItem[] {
  const query = picker.search.trim().toLowerCase();
  return items.filter((item) => {
    if (picker.capability !== "all" && item.capability !== picker.capability) return false;
    if (picker.view === "unreleased" && item.existingCm) return false;
    if (picker.view === "released" && !item.existingCm) return false;
    if (query && !item.key.toLowerCase().includes(query)) return false;
    return true;
  });
}

export function channelModelsOfChannel(
  snapshot: Pick<ChannelsSnapshot, "channelModels">,
  channelId: string,
): ChannelModelRecord[] {
  return snapshot.channelModels.filter((cm) => cm.channelId === channelId);
}

// ── 渠道模型草稿 ──

export interface ChannelModelDraft {
  id: string;
  channelId: string;
  upstreamModelKey: string;
  capability: ChannelCapability;
  protocol: string;
  enabled: boolean;
  paramSchema: ParamSchema;
  videoModes: VideoModes | null;
  executionConfig: ExecutionConfig;
  constantsText: string;
}

export function channelModelDraftOf(cm: ChannelModelRecord): ChannelModelDraft {
  const capability: ChannelCapability = cm.capability ?? "image";
  const protocol = normalizeProtocolId(cm.protocol, capability);
  const executionConfig = normalizeExecutionConfig(cm.executionConfig, capability, protocol, cm.upstreamModelKey);
  const cap = channelCapabilityOf(cm);
  return {
    id: cm.id,
    channelId: cm.channelId,
    upstreamModelKey: cm.upstreamModelKey,
    capability,
    protocol,
    enabled: cm.enabled,
    paramSchema: cloneData(cap.schema),
    videoModes: capability === "video" ? normalizeVideoModes(cm.videoModes) : null,
    executionConfig,
    constantsText: JSON.stringify(executionConfig.constants ?? {}, null, 2),
  };
}

/** 「固定上游字段（JSON）」文本框 → 普通对象；非对象或非法 JSON 返回 null。 */
export function parseConstantsText(text: string): Record<string, unknown> | null {
  const raw = text.trim();
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function buildChannelModelWriteInput(
  draft: ChannelModelDraft,
  constants: Record<string, unknown>,
): ChannelModelWriteInput {
  return {
    upstreamModelKey: draft.upstreamModelKey.trim(),
    capability: draft.capability,
    protocol: normalizeProtocolId(draft.protocol, draft.capability),
    enabled: draft.enabled,
    paramSchema: cloneData(draft.paramSchema),
    videoModes:
      draft.capability === "video" ? normalizeVideoModes(draft.videoModes) : null,
    executionConfig: {
      version: 1,
      endpoints: cloneData(draft.executionConfig.endpoints ?? {}),
      mappings: (draft.executionConfig.mappings ?? []).map((mapping) => normalizeMapping(mapping)),
      constants: cloneData(constants),
      refDelivery: normalizeRefDelivery(draft.executionConfig.refDelivery),
    },
  };
}

/** 渠道模型草稿仍被哪些对外模型绑定（按对外模型能力比对，用于能力锁定提示）。 */
export function bindingModelsOf(snapshot: Pick<ChannelsSnapshot, "publicModels">, channelModelId: string): PublicModelRecord[] {
  return snapshot.publicModels.filter((model) =>
    model.options.some((option) => option.routes.some((route) => route.channelModelId === channelModelId)),
  );
}

// ── 对外模型草稿 ──

export interface PublicRouteDraft {
  key: string;
  id: string | null;
  channelModelId: string;
  priority: string;
  weight: string;
  enabled: boolean;
}

export interface PublicOptionDraft {
  key: string;
  id: string | null;
  name: string;
  description: string;
  tagsText: string;
  sortOrder: string;
  enabled: boolean;
  routes: PublicRouteDraft[];
}

export interface PublicModelDraft {
  id: string | null;
  code: string;
  name: string;
  capability: ChannelCapability;
  enabled: boolean;
  description: string;
  options: PublicOptionDraft[];
}

let draftKeySeq = 0;

export function nextDraftKey(prefix: string): string {
  draftKeySeq += 1;
  return `${prefix}_${draftKeySeq}`;
}

export function newPublicModelDraft(): PublicModelDraft {
  return { id: null, code: "", name: "", capability: "image", enabled: true, description: "", options: [] };
}

export function newPublicOptionDraft(sortOrder: number): PublicOptionDraft {
  return {
    key: nextDraftKey("opt"),
    id: null,
    name: "",
    description: "",
    tagsText: "",
    sortOrder: String(sortOrder),
    enabled: true,
    routes: [],
  };
}

export function newPublicRouteDraft(channelModelId: string, priority: number): PublicRouteDraft {
  return {
    key: nextDraftKey("route"),
    id: null,
    channelModelId,
    priority: String(priority),
    weight: "100",
    enabled: true,
  };
}

export function publicModelDraftOf(model: PublicModelRecord): PublicModelDraft {
  return {
    id: model.id,
    code: model.code,
    name: model.name,
    capability: model.capability,
    enabled: model.enabled,
    description: model.description ?? "",
    options: sortedDraftOptions(
      (model.options ?? []).map((option) => ({
        key: nextDraftKey("opt"),
        id: option.id,
        name: option.name,
        description: option.description ?? "",
        tagsText: optionTagsOf(option).join("，"),
        sortOrder: String(option.sortOrder),
        enabled: option.enabled,
        routes: (option.routes ?? [])
          .slice()
          .sort((a, b) => Number(b.priority) - Number(a.priority) || String(a.id).localeCompare(String(b.id)))
          .map((route) => ({
            key: nextDraftKey("route"),
            id: route.id,
            channelModelId: route.channelModelId,
            priority: String(route.priority),
            weight: String(route.weight),
            enabled: route.enabled,
          })),
      })),
    ),
  };
}

export function sortedDraftOptions(options: readonly PublicOptionDraft[]): PublicOptionDraft[] {
  return options.slice().sort((a, b) => {
    const ao = Number(a.sortOrder) || 0;
    const bo = Number(b.sortOrder) || 0;
    return ao - bo || String(a.id ?? a.key).localeCompare(String(b.id ?? b.key));
  });
}

export function draftBoundChannelModelIds(draft: Pick<PublicModelDraft, "options">): Set<string> {
  const bound = new Set<string>();
  for (const option of draft.options) {
    for (const route of option.routes) bound.add(route.channelModelId);
  }
  return bound;
}

/** 草稿线路转规则计算用的执行线路记录（id 用草稿 key）。 */
export function draftRouteRecord(route: PublicRouteDraft): ExecutionRouteRecord {
  return {
    id: route.key,
    channelModelId: route.channelModelId,
    priority: Number(route.priority),
    weight: Number(route.weight),
    enabled: route.enabled,
  };
}

/** 草稿选项转规则计算用的选项记录（排序值/标签规范化）。 */
export function draftOptionRecord(option: PublicOptionDraft): ModelOptionRecord {
  return {
    id: option.id ?? option.key,
    name: option.name,
    description: option.description,
    tags: normalizeTags(option.tagsText),
    sortOrder: Number(option.sortOrder) || 0,
    enabled: option.enabled,
    routes: option.routes.map(draftRouteRecord),
  };
}

export interface DraftOptionTiers {
  effective: ExecutionRouteRecord[];
  tiers: OptionTier[];
}

/** 草稿选项的生效线路与分档（计入选项自身与线路的启停、渠道模型与渠道的可用性）。 */
export function draftOptionTiers(
  option: PublicOptionDraft,
  capability: ChannelCapability,
  graph: ChannelsGraph,
): DraftOptionTiers {
  const record = draftOptionRecord(option);
  return optionTiers(record.routes, capability, record, graph);
}

/** 草稿选项内生效的线路（用于推导该选项的前台开放能力；不计选项自身启停）。 */
export function draftOptionEffectiveRoutes(
  option: PublicOptionDraft,
  capability: ChannelCapability,
  graph: ChannelsGraph,
): ExecutionRouteRecord[] {
  const probe = { enabled: true };
  return option.routes
    .map(draftRouteRecord)
    .filter((route) => routeEffective(route, capability, probe, graph));
}

export interface DraftEffectiveOption extends DraftOptionTiers {
  option: PublicOptionDraft;
}

/** 草稿态下可在前台展示的选项：选项启用且至少有一条生效执行线路（按 sortOrder 排序）。 */
export function effectiveDraftOptions(draft: PublicModelDraft, graph: ChannelsGraph): DraftEffectiveOption[] {
  const out: DraftEffectiveOption[] = [];
  for (const option of sortedDraftOptions(draft.options)) {
    const { effective, tiers } = draftOptionTiers(option, draft.capability, graph);
    if (option.enabled && effective.length > 0) out.push({ option, effective, tiers });
  }
  return out;
}

/** 对外模型草稿 → 保存入参（已 trim 与规范化标签/数值）。 */
export function buildPublicModelWriteInput(draft: PublicModelDraft): PublicModelWriteInput {
  return {
    name: draft.name.trim(),
    capability: draft.capability,
    enabled: draft.enabled,
    description: draft.description.trim(),
    options: draft.options.map((option) => ({
      ...(option.id ? { id: option.id } : {}),
      name: option.name.trim(),
      description: option.description.trim(),
      tags: normalizeTags(option.tagsText),
      sortOrder: Number(option.sortOrder),
      enabled: option.enabled,
      routes: option.routes.map((route) => ({
        ...(route.id ? { id: route.id } : {}),
        channelModelId: route.channelModelId,
        priority: Number(route.priority),
        weight: Number(route.weight),
        enabled: route.enabled,
      })),
    })),
  };
}

/** 写操作返回 409 / 422 后重新拉取快照，保证界面立即反映最新状态。 */
export async function refreshAfterWriteConflict(
  error: unknown,
  refresh: () => Promise<void>,
): Promise<void> {
  if (error instanceof ApiError && (error.status === 409 || error.status === 422)) {
    try {
      await refresh();
    } catch {
      // 刷新失败不覆盖原始错误提示
    }
  }
}
