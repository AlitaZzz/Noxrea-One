/**
 * 渠道配置 JSON 列解析工具（管理端快照与平台运行时共用）。
 * 仅处理存储文本与领域记录之间的纯转换，不触达数据库或网络。
 */
import {
  buildExecutionTemplate,
  cloneData,
  defaultChannelSchema,
  defaultVideoModes,
  isChannelCapability,
  normalizeMapping,
  normalizeRefDelivery,
  normalizeRequestFormats,
  normalizeTags,
  normalizeVideoModes,
  parseCustomParamField,
  parseStoredTextCapabilities,
  type ChannelCapability,
  type ChannelCatalogEntry,
  type ChannelHeader,
  type ChannelRecord,
  type ChannelModelRecord,
  type CustomParamField,
  type ExecutionConfig,
  type ExecutionMapping,
  type ModelOptionRecord,
  type ParamField,
  type ParamSchema,
  type PublicModelRecord,
  type TextModelCapabilities,
  type VideoModes,
} from "@leosa/shared/channels";
import { isRecord } from "@leosa/shared/object";

export interface ChannelParseSource {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  proxyUrl: string;
  headers: string;
  catalog: string;
  catalogSyncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChannelModelParseSource {
  id: string;
  channelId: string;
  upstreamModelKey: string;
  capability: string;
  protocol: string;
  enabled: boolean;
  paramSchema: string;
  videoModes: string | null;
  textCapabilities: string | null;
  executionConfig: string;
  createdAt: Date;
  updatedAt: Date;
}

function parseJsonUnknown(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function stringRecord(value: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") out[key] = item;
  }
  return out;
}

export function parseHeaders(text: string): ChannelHeader[] {
  const parsed = parseJsonUnknown(text);
  if (!Array.isArray(parsed)) return [];
  const out: ChannelHeader[] = [];
  for (const item of parsed) {
    if (!isRecord(item)) continue;
    if (typeof item.name !== "string" || typeof item.value !== "string") continue;
    out.push({ name: item.name, value: item.value });
  }
  return out;
}

export function parseCatalog(text: string): ChannelCatalogEntry[] {
  const parsed = parseJsonUnknown(text);
  if (!Array.isArray(parsed)) return [];
  const out: ChannelCatalogEntry[] = [];
  for (const item of parsed) {
    if (!isRecord(item)) continue;
    if (typeof item.key !== "string" || !isChannelCapability(item.capability)) continue;
    out.push({ key: item.key, capability: item.capability });
  }
  return out;
}

export function parseTags(text: string): string[] {
  const parsed = parseJsonUnknown(text);
  return Array.isArray(parsed) ? normalizeTags(parsed) : [];
}

function parseCustomParamFields(raw: unknown): CustomParamField[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CustomParamField[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const field = parseCustomParamField(item);
    if (!field || seen.has(field.key)) continue;
    seen.add(field.key);
    out.push(field);
  }
  return out.length ? out : undefined;
}

export function parseParamSchema(text: string, capability: ChannelCapability, upstreamModelKey: string): ParamSchema {
  const parsed = parseJsonUnknown(text);
  if (isRecord(parsed) && parsed.version === 1 && Array.isArray(parsed.fields)) {
    const schema: ParamSchema = { version: 1, fields: cloneData(parsed.fields) as ParamField[] };
    const customFields = parseCustomParamFields(parsed.customFields);
    if (customFields) schema.customFields = customFields;
    if (Array.isArray(parsed.fieldOrder)) {
      const fieldOrder = parsed.fieldOrder.filter((key): key is string => typeof key === "string" && key.length > 0);
      if (fieldOrder.length) schema.fieldOrder = fieldOrder;
    }
    return schema;
  }
  return defaultChannelSchema(capability, upstreamModelKey);
}

export function parseVideoModes(text: string | null, capability: ChannelCapability): VideoModes | null {
  if (capability !== "video") return null;
  if (text === null) return defaultVideoModes();
  const parsed = parseJsonUnknown(text);
  return parsed === null ? defaultVideoModes() : normalizeVideoModes(parsed);
}

export function parseExecutionConfig(
  text: string,
  capability: ChannelCapability,
  protocol: string,
  upstreamModelKey: string,
): ExecutionConfig {
  const parsed = parseJsonUnknown(text);
  if (isRecord(parsed) && parsed.version === 1) {
    const mappings = Array.isArray(parsed.mappings)
      ? (parsed.mappings as ExecutionMapping[]).map((mapping) => normalizeMapping(mapping))
      : [];
    const requestFormats = normalizeRequestFormats(parsed.requestFormats, protocol);
    return {
      version: 1,
      endpoints: isRecord(parsed.endpoints) ? stringRecord(parsed.endpoints) : {},
      mappings,
      constants: isRecord(parsed.constants) ? cloneData(parsed.constants) : {},
      refDelivery: normalizeRefDelivery(parsed.refDelivery),
      ...(requestFormats ? { requestFormats } : {}),
    };
  }
  return buildExecutionTemplate(protocol, capability, upstreamModelKey);
}

/** 管理端展示用渠道记录（apiKey 仅输出掩码，不暴露原文） */
export function toChannelRecord(
  row: ChannelParseSource,
  maskApiKey: (key: string) => string,
): ChannelRecord {
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.baseUrl,
    apiKeyMask: maskApiKey(row.apiKey),
    hasApiKey: row.apiKey.length > 0,
    enabled: row.enabled,
    proxyUrl: row.proxyUrl,
    headers: parseHeaders(row.headers),
    catalog: parseCatalog(row.catalog),
    catalogSyncedAt: row.catalogSyncedAt ? row.catalogSyncedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function parseTextCapabilities(
  text: string | null,
  capability: ChannelCapability,
): TextModelCapabilities | null {
  if (capability !== "text") return null;
  return parseStoredTextCapabilities(text === null ? null : parseJsonUnknown(text));
}

export function toChannelModelRecord(row: ChannelModelParseSource): ChannelModelRecord {
  const capability: ChannelCapability = isChannelCapability(row.capability) ? row.capability : "text";
  return {
    id: row.id,
    channelId: row.channelId,
    upstreamModelKey: row.upstreamModelKey,
    capability,
    protocol: row.protocol,
    enabled: row.enabled,
    paramSchema: parseParamSchema(row.paramSchema, capability, row.upstreamModelKey),
    videoModes: parseVideoModes(row.videoModes, capability),
    textCapabilities: parseTextCapabilities(row.textCapabilities, capability),
    executionConfig: parseExecutionConfig(row.executionConfig, capability, row.protocol, row.upstreamModelKey),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface PublicModelOptionParseSource {
  id: string;
  name: string;
  description: string;
  tags: string;
  sortOrder: number;
  enabled: boolean;
  executionRoutes: Array<{
    id: string;
    channelModelId: string;
    priority: number;
    weight: number;
    enabled: boolean;
  }>;
}

export interface PublicModelParseSource {
  id: string;
  code: string;
  name: string;
  capability: string;
  enabled: boolean;
  sortOrder: number;
  description: string;
  options: PublicModelOptionParseSource[];
  createdAt: Date;
  updatedAt: Date;
}

export function toPublicModelRecord(row: PublicModelParseSource): PublicModelRecord {
  const options: ModelOptionRecord[] = row.options.map((option) => ({
    id: option.id,
    name: option.name,
    description: option.description,
    tags: parseTags(option.tags),
    sortOrder: option.sortOrder,
    enabled: option.enabled,
    routes: option.executionRoutes.map((route) => ({
      id: route.id,
      channelModelId: route.channelModelId,
      priority: route.priority,
      weight: route.weight,
      enabled: route.enabled,
    })),
  }));
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    capability: isChannelCapability(row.capability) ? row.capability : "text",
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    description: row.description,
    options,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
