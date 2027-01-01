import {
  CANONICAL_FIELDS,
  type ChannelCapability,
  type ChannelCatalogEntry,
  type ChannelModelRecord,
  type ChannelModelWriteInput,
  type ChannelRecord,
  type ChannelsGraph,
  type ChannelsSnapshot,
  cloneData,
  convertReferenceMappingsForFormat,
  type CustomParamField,
  defaultChannelSchema,
  defaultReferenceMappingForFormat,
  defaultTextCapabilities,
  defaultVideoBranchKind,
  draftVideoModes,
  effectiveParamSchemaFieldOrder,
  type ExecutionConfig,
  type ExecutionMapping,
  type ExecutionRouteRecord,
  isRefField,
  type ModelOptionRecord,
  normalizeExecutionConfig,
  normalizeMapping,
  normalizeProtocolId,
  normalizeRefDelivery,
  normalizeRequestFormats,
  normalizeTags,
  normalizeTextCapabilities,
  normalizeVideoModes,
  optionTagsOf,
  type OptionTier,
  optionTiers,
  type ParamSchema,
  pruneExecutionConfigForSchema,
  type PublicModelRecord,
  type PublicModelWriteInput,
  referenceMappingConflictSources,
  type RefSourceKey,
  type RequestBodyFormat,
  resolveReferenceEndpoint,
  routeEffective,
  schemaCanonicalFields,
  schemaFieldSeed,
  type TextModelCapabilities,
  videoModeByKey,
  type VideoModes,
  videoModeUsesSource,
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

interface CatalogManualEntry {
  key: string;
  capability: ChannelCapability;
}

export interface CatalogPickerState {
  channelId: string;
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
  textCapabilities: TextModelCapabilities | null;
  executionConfig: ExecutionConfig;
  constantsText: string;
}

export function channelModelDraftOf(cm: ChannelModelRecord): ChannelModelDraft {
  const capability: ChannelCapability = cm.capability ?? "image";
  const protocol = normalizeProtocolId(cm.protocol, capability);
  const executionConfig = normalizeExecutionConfig(cm.executionConfig, capability, protocol, cm.upstreamModelKey);
  const rawSchema =
    cm.paramSchema && Array.isArray(cm.paramSchema.fields)
      ? cm.paramSchema
      : defaultChannelSchema(capability, cm.upstreamModelKey);
  return {
    id: cm.id,
    channelId: cm.channelId,
    upstreamModelKey: cm.upstreamModelKey,
    capability,
    protocol,
    enabled: cm.enabled,
    paramSchema: cloneData(rawSchema),
    videoModes: capability === "video" ? normalizeVideoModes(cm.videoModes) : null,
    textCapabilities:
      capability === "text"
        ? (normalizeTextCapabilities(cm.textCapabilities, { protocol }) ?? defaultTextCapabilities())
        : null,
    executionConfig,
    constantsText: JSON.stringify(executionConfig.constants ?? {}, null, 2),
  };
}

/** 草稿当前引用端点的有效请求体格式（图片取配置了 image.edits 端点的引用端点，其余能力取各自提交端点）。 */
export function draftReferenceFormat(
  draft: Pick<ChannelModelDraft, "capability" | "executionConfig">,
): RequestBodyFormat {
  return resolveReferenceEndpoint(draft.capability, draft.executionConfig).referenceFormat;
}

export interface MappingFormatConflict {
  referenceFormat: RequestBodyFormat;
  /** 映射结构与引用端点格式冲突的参考素材源（按映射顺序去重） */
  sources: string[];
}

/** 参考素材映射与引用端点有效格式的冲突：JSON 端点出现文件类结构，或 multipart 端点出现非文件类结构（含 byVideoMode 分支）。 */
export function mappingFormatConflict(
  draft: Pick<ChannelModelDraft, "capability" | "paramSchema" | "executionConfig">,
): MappingFormatConflict {
  const referenceFormat = draftReferenceFormat(draft);
  return {
    referenceFormat,
    sources: referenceMappingConflictSources(draft.executionConfig.mappings, referenceFormat),
  };
}

/** 设置指定端点的请求体格式覆盖（multipart 写入覆盖，json 删除覆盖）。 */
export function setDraftEndpointFormat(
  draft: ChannelModelDraft,
  endpointKey: string,
  format: RequestBodyFormat,
): ChannelModelDraft {
  const next = cloneData(draft);
  const requestFormats = { ...(next.executionConfig.requestFormats ?? {}) };
  if (format === "multipart") requestFormats[endpointKey] = "multipart";
  else delete requestFormats[endpointKey];
  if (Object.keys(requestFormats).length) next.executionConfig.requestFormats = requestFormats;
  else delete next.executionConfig.requestFormats;
  return next;
}

/** 当前草稿参考素材源映射快照（深拷贝，按映射顺序）。 */
export function referenceMappingsSnapshot(
  draft: Pick<ChannelModelDraft, "executionConfig">,
): ExecutionMapping[] {
  return (draft.executionConfig.mappings ?? [])
    .filter((mapping) => isRefField({ key: mapping.source }))
    .map((mapping) => cloneData(mapping));
}

/** 用指定参考素材映射快照替换草稿中的参考素材映射，保留非参考映射及其位置。 */
export function withReferenceMappings(
  draft: ChannelModelDraft,
  referenceMappings: readonly ExecutionMapping[],
): ChannelModelDraft {
  const incoming = new Map<string, ExecutionMapping>();
  for (const mapping of referenceMappings) {
    if (isRefField({ key: mapping.source })) incoming.set(mapping.source, cloneData(mapping));
  }
  const mappings: ExecutionMapping[] = [];
  const used = new Set<string>();
  for (const mapping of draft.executionConfig.mappings ?? []) {
    if (!isRefField({ key: mapping.source })) {
      mappings.push(cloneData(mapping));
      continue;
    }
    const replacement = incoming.get(mapping.source);
    if (!replacement) continue;
    mappings.push(replacement);
    used.add(mapping.source);
  }
  for (const [source, mapping] of incoming) {
    if (!used.has(source)) mappings.push(cloneData(mapping));
  }
  const next = cloneData(draft);
  next.executionConfig.mappings = mappings;
  return next;
}

/** 快照恢复时按当前开放视频模式补齐参考映射缺失的 byVideoMode 分支（保留已有分支编辑）。 */
export function reconcileReferenceVideoModes(
  draft: Pick<ChannelModelDraft, "capability" | "protocol" | "videoModes">,
  referenceMappings: readonly ExecutionMapping[],
  format: RequestBodyFormat,
): ExecutionMapping[] {
  if (draft.capability !== "video") return referenceMappings.map((mapping) => cloneData(mapping));
  const protocol = normalizeProtocolId(draft.protocol, draft.capability);
  const supported = (draftVideoModes(draft)?.supported ?? []).filter((modeKey) => Boolean(videoModeByKey(modeKey)));
  const defaultsCache = new Map<string, ExecutionMapping | null>();
  return referenceMappings.map((raw) => {
    const mapping = cloneData(raw);
    if (!isRefField({ key: mapping.source }) || mapping.kind !== "byVideoMode") return mapping;
    if (!mapping.byVideoMode || typeof mapping.byVideoMode !== "object" || Array.isArray(mapping.byVideoMode)) {
      mapping.byVideoMode = {};
    }
    const source = mapping.source as RefSourceKey;
    const wantedModes = supported.filter((modeKey) => videoModeUsesSource(modeKey, source));
    if (!wantedModes.length) return normalizeMapping(mapping);
    let defaults = defaultsCache.get(source);
    if (defaults === undefined) {
      defaults = defaultReferenceMappingForFormat(protocol, draft.capability, source, format);
      defaultsCache.set(source, defaults);
    }
    const defaultBranches = defaults?.kind === "byVideoMode" ? defaults.byVideoMode : undefined;
    for (const modeKey of wantedModes) {
      if (mapping.byVideoMode[modeKey]) continue;
      const defaultBranch = defaultBranches?.[modeKey];
      if (defaultBranch) {
        mapping.byVideoMode[modeKey] = cloneData(defaultBranch);
        continue;
      }
      const kind = defaultVideoBranchKind(modeKey, source, format);
      mapping.byVideoMode[modeKey] = {
        target: "",
        kind,
        ...(kind === "pair" || kind === "file-pair" ? { pair: ["", ""] } : {}),
      };
    }
    return normalizeMapping(mapping);
  });
}

/** 按目标请求体格式的协议默认模板转换草稿中的参考素材映射（非参考映射与顺序不变）。 */
export function convertDraftReferenceMappingsForFormat(
  draft: ChannelModelDraft,
  format: RequestBodyFormat,
): ChannelModelDraft {
  const protocol = normalizeProtocolId(draft.protocol, draft.capability);
  const videoModes = draft.capability === "video" ? (draftVideoModes(draft)?.supported ?? null) : null;
  const next = cloneData(draft);
  next.executionConfig.mappings = convertReferenceMappingsForFormat({
    protocol,
    capability: draft.capability,
    mappings: draft.executionConfig.mappings ?? [],
    format,
    videoModes,
  });
  return next;
}

/** 转换后缺少必填目标字段名（target / pair）的参考素材源（按映射顺序去重）。 */
export function missingReferenceTargetSources(
  mappings: readonly ExecutionMapping[],
  videoModes?: readonly string[] | null,
): string[] {
  const sources: string[] = [];
  const targetMissing = (mapping: Pick<ExecutionMapping, "kind" | "target" | "pair">): boolean => {
    if (mapping.kind === "pair" || mapping.kind === "file-pair") {
      const pair = Array.isArray(mapping.pair) ? mapping.pair : [];
      return !(pair[0] ?? "").trim() || !(pair[1] ?? "").trim();
    }
    return !(mapping.target ?? "").trim();
  };
  for (const mapping of mappings) {
    if (!isRefField({ key: mapping.source })) continue;
    let missing = false;
    if (mapping.kind === "byVideoMode") {
      const branches = mapping.byVideoMode && typeof mapping.byVideoMode === "object" && !Array.isArray(mapping.byVideoMode)
        ? (mapping.byVideoMode as Record<string, unknown>) : {};
      const modes = Array.isArray(videoModes)
        ? videoModes.filter((modeKey) => videoModeUsesSource(modeKey, mapping.source))
        : null;
      for (const [modeKey, branch] of Object.entries(branches)) {
        if (modes && !modes.includes(modeKey)) continue;
        if (!branch || typeof branch !== "object" || Array.isArray(branch)) {
          missing = true;
          break;
        }
        if (targetMissing(branch as ExecutionMapping)) {
          missing = true;
          break;
        }
      }
      if (!missing && modes) missing = modes.some((modeKey) => !branches[modeKey]);
    } else {
      missing = targetMissing(mapping);
    }
    if (missing && !sources.includes(mapping.source)) sources.push(mapping.source);
  }
  return sources;
}

/** 当前草稿的生效字段顺序（内置规范字段与本地自定义字段混排，受 fieldOrder 控制）。 */
export function schemaFieldOrderOf(
  draft: Pick<ChannelModelDraft, "capability" | "paramSchema">,
): string[] {
  return effectiveParamSchemaFieldOrder(draft.capability, draft.paramSchema);
}

/** 启用或关闭内置规范字段：追加到生效顺序末尾 / 从顺序移除；schema.fields 仍按规范字段顺序存储。 */
export function toggleCanonicalField(
  draft: ChannelModelDraft,
  key: string,
  enabled: boolean,
): ChannelModelDraft {
  const next = cloneData(draft);
  const order = effectiveParamSchemaFieldOrder(next.capability, next.paramSchema);
  const index = next.paramSchema.fields.findIndex((field) => field.key === key);
  if (enabled) {
    if (index >= 0) return draft;
    const seed = schemaFieldSeed(next.capability, key);
    if (!seed) return draft;
    next.paramSchema.fields.push(seed);
    const canonicalOrder = schemaCanonicalFields(next.capability).map((field) => field.key);
    next.paramSchema.fields.sort((a, b) => canonicalOrder.indexOf(a.key) - canonicalOrder.indexOf(b.key));
    if (!order.includes(key)) order.push(key);
  } else {
    if (index < 0) return draft;
    next.paramSchema.fields.splice(index, 1);
    const filtered = order.filter((item) => item !== key);
    order.length = 0;
    order.push(...filtered);
  }
  next.paramSchema.fieldOrder = order;
  return next;
}

/** 新增本地自定义参数：完整定义追加到 customFields 末尾，key 追加到 fieldOrder 末尾。 */
export function addCustomParamField(
  draft: ChannelModelDraft,
  field: CustomParamField,
): ChannelModelDraft {
  const next = cloneData(draft);
  const customFields = Array.isArray(next.paramSchema.customFields) ? next.paramSchema.customFields.slice() : [];
  if (customFields.some((item) => item.key === field.key)) return draft;
  const order = effectiveParamSchemaFieldOrder(next.capability, next.paramSchema);
  customFields.push(cloneData(field));
  next.paramSchema.customFields = customFields;
  if (!order.includes(field.key)) order.push(field.key);
  next.paramSchema.fieldOrder = order;
  return next;
}

/** 编辑本地自定义参数：保留 customFields 位置；修改 key 时同步替换 fieldOrder 中的位置，新增 key 追加到末尾。 */
export function updateCustomParamField(
  draft: ChannelModelDraft,
  previousKey: string,
  field: CustomParamField,
): ChannelModelDraft {
  const next = cloneData(draft);
  const customFields = Array.isArray(next.paramSchema.customFields) ? next.paramSchema.customFields : [];
  const index = customFields.findIndex((item) => item.key === previousKey);
  if (index < 0) return draft;
  if (field.key !== previousKey && customFields.some((item, position) => position !== index && item.key === field.key)) {
    return draft;
  }
  const order = effectiveParamSchemaFieldOrder(next.capability, next.paramSchema).map((key) =>
    key === previousKey ? field.key : key,
  );
  customFields[index] = cloneData(field);
  next.paramSchema.customFields = customFields;
  if (!order.includes(field.key)) order.push(field.key);
  next.paramSchema.fieldOrder = order;
  return next;
}

/** 删除本地自定义参数：从 customFields 与 fieldOrder 中移除（不涉及映射）。 */
export function removeCustomParamField(draft: ChannelModelDraft, key: string): ChannelModelDraft {
  const next = cloneData(draft);
  const customFields = (next.paramSchema.customFields ?? []).filter((item) => item.key !== key);
  if (customFields.length > 0) next.paramSchema.customFields = customFields;
  else delete next.paramSchema.customFields;
  next.paramSchema.fieldOrder = effectiveParamSchemaFieldOrder(next.capability, next.paramSchema).filter(
    (item) => item !== key,
  );
  return next;
}

/** 切换能力时重建默认内置字段与顺序，同时保留本地自定义字段定义及其相对顺序。 */
export function replaceSchemaForCapability(
  previousSchema: ParamSchema,
  previousCapability: ChannelCapability,
  capability: ChannelCapability,
  upstreamModelKey: string,
): ParamSchema {
  const next = defaultChannelSchema(capability, upstreamModelKey);
  const customFields = Array.isArray(previousSchema.customFields) ? previousSchema.customFields : [];
  if (customFields.length === 0) return next;
  const customKeys = new Set(customFields.map((field) => field.key));
  const previousOrder = effectiveParamSchemaFieldOrder(previousCapability, previousSchema).filter((key) =>
    customKeys.has(key),
  );
  const orderedCustomKeys = [...previousOrder, ...customFields.map((field) => field.key).filter((key) => !previousOrder.includes(key))];
  next.customFields = cloneData(customFields);
  next.fieldOrder = [...next.fields.map((field) => field.key), ...orderedCustomKeys];
  return next;
}

/** 将字段移动到生效顺序中的目标下标（最终位置）；越界钳制，顺序不变时返回原草稿。 */
export function moveSchemaField(
  draft: ChannelModelDraft,
  key: string,
  targetIndex: number,
): ChannelModelDraft {
  const order = effectiveParamSchemaFieldOrder(draft.capability, draft.paramSchema);
  const currentIndex = order.indexOf(key);
  if (currentIndex < 0 || !Number.isFinite(targetIndex)) return draft;
  const target = Math.min(Math.max(Math.trunc(targetIndex), 0), order.length - 1);
  if (target === currentIndex) return draft;
  const nextOrder = order.filter((item) => item !== key);
  nextOrder.splice(target, 0, key);
  if (nextOrder.every((item, position) => item === order[position])) return draft;
  const next = cloneData(draft);
  next.paramSchema.fieldOrder = nextOrder;
  return next;
}

/** 复制执行配置时只保留内置规范字段映射（自定义参数不走映射）。 */
export function filterMappingsForDraft(
  draft: ChannelModelDraft,
): NonNullable<ExecutionConfig["mappings"]> {
  const canonical = new Set((CANONICAL_FIELDS[draft.capability] ?? []).map((field) => field.key));
  return (draft.executionConfig.mappings ?? []).filter((mapping) => canonical.has(mapping.source));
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
  const protocol = normalizeProtocolId(draft.protocol, draft.capability);
  const requestFormats = normalizeRequestFormats(draft.executionConfig.requestFormats, protocol);
  const paramSchema = cloneData(draft.paramSchema);
  const executionConfig: ExecutionConfig = {
    version: 1,
    endpoints: cloneData(draft.executionConfig.endpoints ?? {}),
    mappings: (draft.executionConfig.mappings ?? []).map((mapping) => normalizeMapping(mapping)),
    constants: cloneData(constants),
    refDelivery: normalizeRefDelivery(draft.executionConfig.refDelivery),
    ...(requestFormats ? { requestFormats } : {}),
  };
  return {
    upstreamModelKey: draft.upstreamModelKey.trim(),
    capability: draft.capability,
    protocol,
    enabled: draft.enabled,
    paramSchema,
    videoModes:
      draft.capability === "video" ? normalizeVideoModes(draft.videoModes) : null,
    textCapabilities:
      draft.capability === "text"
        ? cloneData(draft.textCapabilities ?? defaultTextCapabilities())
        : null,
    // 保存时按当前前台能力裁剪像素尺寸对照，清理未开放档位 / 比例的历史残留
    executionConfig: pruneExecutionConfigForSchema(executionConfig, paramSchema),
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

function nextDraftKey(prefix: string): string {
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
function draftRouteRecord(route: PublicRouteDraft): ExecutionRouteRecord {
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

interface DraftOptionTiers {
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

interface DraftEffectiveOption extends DraftOptionTiers {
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
