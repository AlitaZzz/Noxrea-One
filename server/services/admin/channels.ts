/**
 * 管理后台「渠道与模型」服务（specs/platform/admin-channels-models.md 规则 1–10）。
 *
 * - 渠道 / 渠道模型 / 对外模型（含前台选项与执行线路）的读取与写入；
 * - 所有写操作与审计同事务（审计失败业务回滚），渠道凭据明文不进入审计、日志与错误；
 * - 渠道模型相关写入先取所属渠道行锁串行化同渠道变更，渠道模型保存再对自身行 SELECT ... FOR UPDATE；
 *   对外模型保存对 public_models 行 SELECT ... FOR UPDATE 并以 FOR SHARE 锁定被绑定的渠道模型；
 *   锁序为「渠道 → 渠道模型」与「对外模型 → 渠道模型」，互不请求对方上游锁，无环，避免并发保存
 *   破坏能力一致性与唯一性不变量；
 * - 数据库唯一索引与外键约束兜底（P2002 / P2003 映射为对应 409）。
 */
import { randomBytes } from "node:crypto";

import {
  buildExecutionTemplate,
  CHANNEL_CATALOG_MAX_ENTRIES,
  cloneData,
  defaultChannelSchema,
  defaultVideoModes,
  inferCapabilityFromModelKey,
  isChannelCapability,
  normalizeMapping,
  normalizeProtocolId,
  normalizePublicModelCode,
  normalizeRefDelivery,
  normalizeTags,
  normalizeVideoModes,
  protocolById,
  validateChannelFields,
  validateChannelModelFields,
  validatePublicModelCode,
  validatePublicModelFields,
  type CatalogSelectionInput,
  type ChannelCapability,
  type ChannelCatalogEntry,
  type ChannelFieldsInput,
  type ChannelHeader,
  type ChannelModelRecord,
  type ChannelModelWriteInput,
  type ChannelRecord,
  type ChannelsSnapshot,
  type ExecutionConfig,
  type ExecutionMapping,
  type ModelOptionRecord,
  type ParamField,
  type ParamSchema,
  type PublicModelRecord,
  type PublicModelWriteInput,
  type SizeCell,
  type SizeTable,
  type VideoModeBranch,
  type VideoModes,
} from "@leosa/shared/channels";
import { maskApiKey } from "@leosa/shared/model-config";
import { stripTrailingSlash } from "@leosa/shared/url";
import { ProxyAgent } from "undici";

import { prisma } from "@server/core/database/client";
import {
  CHANNEL_MODELS_CHANNEL_UPSTREAM_KEY,
  MODEL_OPTIONS_MODEL_LOWER_NAME_KEY,
  PUBLIC_MODELS_CODE_KEY,
} from "@server/core/database/constraint-names";
import { isUniqueConstraintViolation } from "@server/core/database/errors";
import {
  Prisma,
  type Channel,
  type ChannelModel,
} from "@server/core/database/generated/client";
import { withTransaction, type DbTx } from "@server/core/database/transaction";
import { fetchWithTimeout } from "@server/core/http-client";
import { logger } from "@server/core/logger";
import { resolveAndValidate } from "@server/core/ssrf";

import { writeAdminAuditTx } from "./audit";
import type { AdminWriteContext } from "./context";
import { AdminError } from "./errors";

// ── 常量 ──

const ENTITY_ID_MAX = 64;
const CHANNEL_MODEL_KEY_MAX = 128;
const CATALOG_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;

// ── 基础工具 ──

function plainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseJsonUnknown(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function randomId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString("base64url")}`;
}

function isForeignKeyViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003";
}

function isRecordNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025";
}

function stringRecord(value: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") out[key] = item;
  }
  return out;
}

// ── 行解析与序列化 ──

function parseHeaders(text: string): ChannelHeader[] {
  const parsed = parseJsonUnknown(text);
  if (!Array.isArray(parsed)) return [];
  const out: ChannelHeader[] = [];
  for (const item of parsed) {
    if (!plainRecord(item)) continue;
    if (typeof item.name !== "string" || typeof item.value !== "string") continue;
    out.push({ name: item.name, value: item.value });
  }
  return out;
}

function parseCatalog(text: string): ChannelCatalogEntry[] {
  const parsed = parseJsonUnknown(text);
  if (!Array.isArray(parsed)) return [];
  const out: ChannelCatalogEntry[] = [];
  for (const item of parsed) {
    if (!plainRecord(item)) continue;
    if (typeof item.key !== "string" || !isChannelCapability(item.capability)) continue;
    out.push({ key: item.key, capability: item.capability });
  }
  return out;
}

function parseTags(text: string): string[] {
  const parsed = parseJsonUnknown(text);
  return Array.isArray(parsed) ? normalizeTags(parsed) : [];
}

function parseParamSchema(text: string, capability: ChannelCapability, upstreamModelKey: string): ParamSchema {
  const parsed = parseJsonUnknown(text);
  if (plainRecord(parsed) && parsed.version === 1 && Array.isArray(parsed.fields)) {
    return { version: 1, fields: cloneData(parsed.fields) as ParamField[] };
  }
  return defaultChannelSchema(capability, upstreamModelKey);
}

function parseVideoModes(text: string | null, capability: ChannelCapability): VideoModes | null {
  if (capability !== "video") return null;
  if (text === null) return defaultVideoModes();
  const parsed = parseJsonUnknown(text);
  return parsed === null ? defaultVideoModes() : normalizeVideoModes(parsed);
}

function parseExecutionConfig(
  text: string,
  capability: ChannelCapability,
  protocol: string,
  upstreamModelKey: string,
): ExecutionConfig {
  const parsed = parseJsonUnknown(text);
  if (plainRecord(parsed) && parsed.version === 1) {
    const mappings = Array.isArray(parsed.mappings)
      ? (parsed.mappings as ExecutionMapping[]).map((mapping) => normalizeMapping(mapping))
      : [];
    return {
      version: 1,
      endpoints: plainRecord(parsed.endpoints) ? stringRecord(parsed.endpoints) : {},
      mappings,
      constants: plainRecord(parsed.constants) ? cloneData(parsed.constants) : {},
      refDelivery: normalizeRefDelivery(parsed.refDelivery),
    };
  }
  return buildExecutionTemplate(protocol, capability, upstreamModelKey);
}

function serializeChannel(row: Channel): ChannelRecord {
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

function channelAuditSnapshot(row: Channel): Record<string, unknown> {
  const headers = parseHeaders(row.headers);
  return {
    name: row.name,
    baseUrl: row.baseUrl,
    enabled: row.enabled,
    proxyUrlSet: row.proxyUrl.length > 0,
    headerNames: headers.map((header) => header.name),
    ...(row.apiKey ? { apiKeyMask: maskApiKey(row.apiKey) } : {}),
    hasApiKey: row.apiKey.length > 0,
    catalogCount: parseCatalog(row.catalog).length,
    catalogSyncedAt: row.catalogSyncedAt ? row.catalogSyncedAt.toISOString() : null,
  };
}

function serializeChannelModel(row: ChannelModel): ChannelModelRecord {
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
    executionConfig: parseExecutionConfig(row.executionConfig, capability, row.protocol, row.upstreamModelKey),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function channelModelAuditSnapshot(record: ChannelModelRecord): Record<string, unknown> {
  return {
    upstreamModelKey: record.upstreamModelKey,
    capability: record.capability,
    protocol: record.protocol,
    enabled: record.enabled,
    paramSchema: record.paramSchema,
    videoModes: record.videoModes,
    executionConfig: record.executionConfig,
  };
}

const PUBLIC_MODEL_INCLUDE = {
  options: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    include: {
      executionRoutes: {
        orderBy: [{ priority: "desc" }, { id: "asc" }],
      },
    },
  },
} satisfies Prisma.PublicModelInclude;

type PublicModelRow = Prisma.PublicModelGetPayload<{ include: typeof PUBLIC_MODEL_INCLUDE }>;

function serializeOption(option: PublicModelRow["options"][number]): ModelOptionRecord {
  return {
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
  };
}

function serializePublicModel(row: PublicModelRow): PublicModelRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    capability: isChannelCapability(row.capability) ? row.capability : "text",
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    description: row.description,
    options: row.options.map(serializeOption),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function publicModelAuditSnapshot(record: PublicModelRecord): Record<string, unknown> {
  return {
    code: record.code,
    name: record.name,
    capability: record.capability,
    enabled: record.enabled,
    sortOrder: record.sortOrder,
    description: record.description,
    options: record.options.map((option) => ({
      id: option.id,
      name: option.name,
      description: option.description,
      tags: option.tags,
      sortOrder: option.sortOrder,
      enabled: option.enabled,
      routes: option.routes.map((route) => ({
        id: route.id,
        channelModelId: route.channelModelId,
        priority: route.priority,
        weight: route.weight,
        enabled: route.enabled,
      })),
    })),
  };
}

// ── 行锁 ──

/** 锁住渠道行；渠道不存在返回 false。 */
async function lockChannelRowTx(tx: DbTx, id: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM channels WHERE id = ${id} FOR UPDATE`;
  return rows.length > 0;
}

/**
 * 串行化对外模型新建的 sortOrder 分配（当前最大值 + 1），避免并发新建得到相同排序值；
 * 锁键包含 current_database()，避免不同数据库互相阻塞；锁随事务提交 / 回滚自动释放。
 */
async function lockPublicModelCreateTx(tx: DbTx): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended('leosa:admin-public-models:' || current_database(), 0))) AS public_models_create_lock`;
}

// ── 快照 ──

export async function getAdminChannelsSnapshot(): Promise<ChannelsSnapshot> {
  // 三张配置表在同一可重复读快照内读取，避免跨表短暂不一致。
  const [channels, channelModels, publicModels] = await prisma.$transaction(
    async (tx) => {
      const channelRows = await tx.channel.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const channelModelRows = await tx.channelModel.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const publicModelRows = await tx.publicModel.findMany({
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        include: PUBLIC_MODEL_INCLUDE,
      });
      return [channelRows, channelModelRows, publicModelRows] as const;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  return {
    channels: channels.map(serializeChannel),
    channelModels: channelModels.map(serializeChannelModel),
    publicModels: publicModels.map(serializePublicModel),
  };
}

// ── 渠道 ──

export interface AdminChannelCreateInput {
  name: string;
  baseUrl: string;
  apiKey?: string;
  enabled?: boolean;
  proxyUrl?: string;
  headers?: ChannelHeader[];
}

export interface AdminChannelUpdateInput {
  name: string;
  baseUrl: string;
  apiKey?: string;
  enabled: boolean;
  proxyUrl: string;
  headers: ChannelHeader[];
}

function normalizedChannelFields(input: ChannelFieldsInput): {
  name: string;
  baseUrl: string;
  apiKey: string;
  proxyUrl: string;
  headers: ChannelHeader[];
} {
  return {
    name: String(input.name ?? "").trim(),
    baseUrl: String(input.baseUrl ?? "").trim(),
    apiKey: String(input.apiKey ?? "").trim(),
    proxyUrl: String(input.proxyUrl ?? "").trim(),
    headers: (input.headers ?? []).map((header) => ({
      name: String(header.name ?? "").trim(),
      value: String(header.value ?? ""),
    })),
  };
}

export async function createAdminChannel(
  ctx: AdminWriteContext,
  input: AdminChannelCreateInput,
): Promise<{ channel: ChannelRecord }> {
  if (validateChannelFields(input, "create")) throw new AdminError(422, "common.invalid_request");
  const fields = normalizedChannelFields(input);
  const id = randomId("ch");
  let created: ChannelRecord | null = null;
  await withTransaction(async (tx) => {
    const row = await tx.channel.create({
      data: {
        id,
        name: fields.name,
        baseUrl: fields.baseUrl,
        apiKey: fields.apiKey,
        enabled: input.enabled ?? true,
        proxyUrl: fields.proxyUrl,
        headers: JSON.stringify(fields.headers),
        catalog: "[]",
      },
    });
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "channel.create",
      targetType: "channel",
      targetId: id,
      before: null,
      after: channelAuditSnapshot(row),
      ip: ctx.ip,
    });
    created = serializeChannel(row);
  });
  return { channel: created! };
}

export async function updateAdminChannel(
  ctx: AdminWriteContext,
  id: string,
  input: AdminChannelUpdateInput,
): Promise<{ channel: ChannelRecord }> {
  if (validateChannelFields(input, "update")) throw new AdminError(422, "common.invalid_request");
  const fields = normalizedChannelFields(input);
  let updated: ChannelRecord | null = null;
  await withTransaction(async (tx) => {
    await lockChannelRowTx(tx, id);
    const existing = await tx.channel.findUnique({ where: { id } });
    if (!existing) throw new AdminError(404, "admin.channel_not_found");
    const before = channelAuditSnapshot(existing);
    const row = await tx.channel.update({
      where: { id },
      data: {
        name: fields.name,
        baseUrl: fields.baseUrl,
        // 编辑时 apiKey 留空保持原值，提交非空值即轮换
        ...(fields.apiKey ? { apiKey: fields.apiKey } : {}),
        enabled: input.enabled,
        proxyUrl: fields.proxyUrl,
        headers: JSON.stringify(fields.headers),
      },
    });
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "channel.update",
      targetType: "channel",
      targetId: id,
      before,
      after: channelAuditSnapshot(row),
      ip: ctx.ip,
    });
    updated = serializeChannel(row);
  });
  return { channel: updated! };
}

export async function deleteAdminChannel(ctx: AdminWriteContext, id: string): Promise<{ id: string }> {
  try {
    await withTransaction(async (tx) => {
      await lockChannelRowTx(tx, id);
      const existing = await tx.channel.findUnique({ where: { id } });
      if (!existing) throw new AdminError(404, "admin.channel_not_found");
      const reference = await tx.executionRoute.findFirst({
        where: { channelModel: { channelId: id } },
        select: { id: true },
      });
      if (reference) throw new AdminError(409, "admin.channel_in_use");
      const before = channelAuditSnapshot(existing);
      await tx.channel.delete({ where: { id } });
      await writeAdminAuditTx(tx, {
        operatorId: ctx.operatorId,
        action: "channel.delete",
        targetType: "channel",
        targetId: id,
        before,
        after: null,
        ip: ctx.ip,
      });
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new AdminError(409, "admin.channel_in_use");
    throw err;
  }
  return { id };
}

// ── 上游目录刷新 ──

async function readResponseTextLimited(response: Response, maxBytes: number): Promise<string | null> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
  }
  if (!response.body) {
    const text = await response.text();
    return Buffer.byteLength(text, "utf8") > maxBytes ? null : text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function parseUpstreamCatalogPayload(text: string): ChannelCatalogEntry[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  const list = Array.isArray(raw)
    ? raw
    : plainRecord(raw) && Array.isArray(raw.data)
      ? raw.data
      : null;
  if (!list) return null;
  const seen = new Set<string>();
  const entries: ChannelCatalogEntry[] = [];
  for (const item of list) {
    if (entries.length >= CHANNEL_CATALOG_MAX_ENTRIES) break;
    if (!plainRecord(item) || typeof item.id !== "string") continue;
    const key = item.id.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({ key, capability: inferCapabilityFromModelKey(key) });
  }
  return entries;
}

export interface AdminChannelCatalogRefreshResult {
  catalog: ChannelCatalogEntry[];
  catalogSyncedAt: string;
}

export async function refreshAdminChannelCatalog(id: string): Promise<AdminChannelCatalogRefreshResult> {
  const channel = await prisma.channel.findUnique({ where: { id } });
  if (!channel) throw new AdminError(404, "admin.channel_not_found");
  const url = `${stripTrailingSlash(channel.baseUrl)}/models`;
  let host = "";
  let proxyAgent: ProxyAgent | null = null;
  let catalog: ChannelCatalogEntry[];
  try {
    const parsedUrl = new URL(url);
    host = parsedUrl.hostname;
    await resolveAndValidate(parsedUrl.hostname);
    const headers = new Headers();
    headers.set("Authorization", `Bearer ${channel.apiKey}`);
    headers.set("Accept", "application/json");
    for (const header of parseHeaders(channel.headers)) {
      // 在默认头之后应用，可覆盖默认头（Headers.set 大小写不敏感替换）
      headers.set(header.name, header.value);
    }
    if (channel.proxyUrl) proxyAgent = new ProxyAgent(channel.proxyUrl);
    const response = await fetchWithTimeout(url, {
      method: "GET",
      headers,
      scene: "api",
      ...(proxyAgent ? { dispatcher: proxyAgent } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      logger.warn(
        { channelId: id, host, status: response.status },
        "Admin channel catalog refresh failed: upstream returned non-2xx",
      );
      throw new AdminError(502, "admin.channel_catalog_failed");
    }
    const text = await readResponseTextLimited(response, CATALOG_RESPONSE_MAX_BYTES);
    if (text === null) {
      logger.warn({ channelId: id, host }, "Admin channel catalog refresh failed: upstream response too large");
      throw new AdminError(502, "admin.channel_catalog_failed");
    }
    const parsed = parseUpstreamCatalogPayload(text);
    if (!parsed) {
      logger.warn({ channelId: id, host }, "Admin channel catalog refresh failed: invalid upstream payload");
      throw new AdminError(502, "admin.channel_catalog_failed");
    }
    catalog = parsed;
  } catch (err) {
    if (err instanceof AdminError) throw err;
    // 不记录请求头、代理地址与上游响应正文，避免凭据或上游细节进入日志
    logger.warn(
      { channelId: id, host, error: err instanceof Error ? err.name : "unknown" },
      "Admin channel catalog refresh failed",
    );
    throw new AdminError(502, "admin.channel_catalog_failed");
  } finally {
    if (proxyAgent) await proxyAgent.close().catch(() => {});
  }

  const syncedAt = new Date();
  try {
    await prisma.channel.update({
      where: { id },
      data: { catalog: JSON.stringify(catalog), catalogSyncedAt: syncedAt },
    });
  } catch (err) {
    if (isRecordNotFound(err)) throw new AdminError(404, "admin.channel_not_found");
    throw err;
  }
  return { catalog, catalogSyncedAt: syncedAt.toISOString() };
}

// ── 渠道模型：批量加入 / 移出 ──

export interface AdminCatalogSelectionResult {
  added: ChannelModelRecord[];
  removedIds: string[];
}

function selectionProtocols(raw: Record<string, string> | undefined): Partial<Record<ChannelCapability, string>> {
  const out: Partial<Record<ChannelCapability, string>> = {};
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (isChannelCapability(key)) out[key] = value;
  }
  return out;
}

export async function applyAdminChannelCatalogSelection(
  ctx: AdminWriteContext,
  channelId: string,
  input: CatalogSelectionInput,
): Promise<AdminCatalogSelectionResult> {
  const additions = input.add.map((item) => {
    const key = String(item.key ?? "").trim();
    if (!key || key.length > CHANNEL_MODEL_KEY_MAX || !isChannelCapability(item.capability)) {
      throw new AdminError(422, "common.invalid_request");
    }
    return { key, capability: item.capability };
  });
  const removeIds: string[] = [];
  for (const raw of input.remove) {
    const value = String(raw ?? "").trim();
    if (!value || value.length > ENTITY_ID_MAX) throw new AdminError(422, "common.invalid_request");
    if (!removeIds.includes(value)) removeIds.push(value);
  }
  const protocols = selectionProtocols(input.protocols);
  const added: ChannelModelRecord[] = [];
  const removedIds: string[] = [];

  try {
    await withTransaction(async (tx) => {
      if (!(await lockChannelRowTx(tx, channelId))) {
        throw new AdminError(404, "admin.channel_not_found");
      }
      const existingModels = await tx.channelModel.findMany({ where: { channelId } });
      const existingById = new Map(existingModels.map((row) => [row.id, row]));
      const existingKeys = new Set(existingModels.map((row) => row.upstreamModelKey));

      // 先移出、后加入：同一批次内先释放旧记录，再允许以相同上游模型 ID 重新加入
      for (const removeId of removeIds) {
        const row = existingById.get(removeId);
        if (!row) throw new AdminError(404, "admin.channel_model_not_found");
        const reference = await tx.executionRoute.findFirst({
          where: { channelModelId: removeId },
          select: { id: true },
        });
        if (reference) throw new AdminError(409, "admin.channel_model_in_use");
        const before = channelModelAuditSnapshot(serializeChannelModel(row));
        await tx.channelModel.delete({ where: { id: removeId } });
        await writeAdminAuditTx(tx, {
          operatorId: ctx.operatorId,
          action: "channel_model.delete",
          targetType: "channel_model",
          targetId: removeId,
          before,
          after: null,
          ip: ctx.ip,
        });
        existingById.delete(removeId);
        existingKeys.delete(row.upstreamModelKey);
        removedIds.push(removeId);
      }

      for (const item of additions) {
        // 同渠道已存在相同 upstreamModelKey（精确匹配）时跳过
        if (existingKeys.has(item.key)) continue;
        const protocol = normalizeProtocolId(protocols[item.capability], item.capability);
        const id = randomId("cm");
        const row = await tx.channelModel.create({
          data: {
            id,
            channelId,
            upstreamModelKey: item.key,
            capability: item.capability,
            protocol,
            enabled: true,
            paramSchema: JSON.stringify(defaultChannelSchema(item.capability, item.key)),
            videoModes: item.capability === "video" ? JSON.stringify(defaultVideoModes()) : null,
            executionConfig: JSON.stringify(buildExecutionTemplate(protocol, item.capability, item.key)),
          },
        });
        const record = serializeChannelModel(row);
        await writeAdminAuditTx(tx, {
          operatorId: ctx.operatorId,
          action: "channel_model.create",
          targetType: "channel_model",
          targetId: id,
          before: null,
          after: channelModelAuditSnapshot(record),
          ip: ctx.ip,
        });
        existingKeys.add(item.key);
        existingById.set(id, row);
        added.push(record);
      }
    });
  } catch (err) {
    if (isUniqueConstraintViolation(err, CHANNEL_MODELS_CHANNEL_UPSTREAM_KEY)) {
      throw new AdminError(409, "admin.channel_model_key_conflict");
    }
    if (isForeignKeyViolation(err)) throw new AdminError(409, "admin.channel_model_in_use");
    throw err;
  }
  return { added, removedIds };
}

// ── 渠道模型：保存 / 删除 ──

export interface AdminChannelModelSaveInput {
  upstreamModelKey: string;
  capability: ChannelCapability;
  protocol: string;
  enabled: boolean;
  paramSchema: unknown;
  videoModes?: unknown;
  executionConfig: unknown;
}

/** 按字段类型仅保留适用属性（校验已保证 type 与规范字段一致且适用属性合法），非适用输入一律丢弃 */
function normalizeParamSchemaForSave(schema: ParamSchema): ParamSchema {
  return {
    version: 1,
    fields: schema.fields.map((field) => {
      const out: ParamField = {
        key: field.key,
        label: typeof field.label === "string" && field.label ? field.label : field.key,
        type: field.type,
      };
      if (field.type === "select" || field.type === "segmented") {
        out.options = [...(field.options ?? [])];
        if (field.default !== undefined) out.default = field.default;
      } else if (field.type === "slider" || field.type === "number") {
        if (field.min !== undefined) out.min = field.min;
        if (field.max !== undefined) out.max = field.max;
        if (field.step !== undefined) out.step = field.step;
        if (field.default !== undefined) out.default = field.default;
        if (typeof field.unit === "string") out.unit = field.unit;
      } else if (field.type === "switch") {
        if (field.default !== undefined) out.default = field.default;
      }
      return out;
    }),
  };
}

function trimmedPair(pair: unknown): string[] | undefined {
  if (!Array.isArray(pair) || pair.length !== 2) return undefined;
  return [String(pair[0] ?? "").trim(), String(pair[1] ?? "").trim()];
}

function cleanBranch(branch: VideoModeBranch): VideoModeBranch {
  const kind = branch.kind === undefined || branch.kind === "" ? "array" : branch.kind;
  const out: VideoModeBranch = { target: String(branch.target ?? "").trim(), kind };
  if (kind === "pair") {
    const pair = trimmedPair(branch.pair);
    if (pair) out.pair = pair;
  }
  return out;
}

function cleanSizeTable(table: unknown): SizeTable {
  const out: SizeTable = {};
  if (!plainRecord(table)) return out;
  for (const [resolution, row] of Object.entries(table)) {
    if (!plainRecord(row)) continue;
    const cells: Record<string, SizeCell> = {};
    for (const [ratio, cell] of Object.entries(row)) {
      if (!plainRecord(cell)) continue;
      const width = cell.width;
      const height = cell.height;
      if (
        typeof width === "number" && typeof height === "number" &&
        Number.isInteger(width) && Number.isInteger(height)
      ) {
        cells[ratio] = { width, height };
      }
    }
    if (Object.keys(cells).length > 0) out[resolution] = cells;
  }
  return out;
}

function cleanMappingForSave(mapping: ExecutionMapping): ExecutionMapping {
  const out: ExecutionMapping = {
    source: mapping.source,
    target: String(mapping.target ?? "").trim(),
    kind: mapping.kind,
  };
  if (mapping.kind === "pair") {
    const pair = trimmedPair(mapping.pair);
    if (pair) out.pair = pair;
  }
  if (mapping.kind === "byVideoMode" && mapping.byVideoMode) {
    const branches: Record<string, VideoModeBranch> = {};
    for (const [modeKey, branch] of Object.entries(mapping.byVideoMode)) {
      branches[modeKey] = cleanBranch(branch);
    }
    out.byVideoMode = branches;
  }
  if (mapping.source === "ratio") {
    if (mapping.sizeMode === "pixels") {
      out.sizeMode = "pixels";
      out.sizeTable = cleanSizeTable(mapping.sizeTable);
    } else {
      out.sizeMode = "ratio";
    }
  }
  if (mapping.valueMap) {
    const valueMap: Record<string, string> = {};
    for (const [key, value] of Object.entries(mapping.valueMap)) valueMap[key] = value;
    if (Object.keys(valueMap).length > 0) out.valueMap = valueMap;
  }
  if (mapping.omitFalse === true) out.omitFalse = true;
  return normalizeMapping(out);
}

function cleanEndpoints(endpoints: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(endpoints)) out[key] = value.trim();
  return out;
}

export async function updateAdminChannelModel(
  ctx: AdminWriteContext,
  id: string,
  input: AdminChannelModelSaveInput,
): Promise<{ channelModel: ChannelModelRecord }> {
  const raw: ChannelModelWriteInput = {
    upstreamModelKey: input.upstreamModelKey,
    capability: input.capability,
    protocol: input.protocol,
    enabled: input.enabled,
    paramSchema: input.paramSchema as ParamSchema,
    videoModes: input.videoModes as VideoModes | null | undefined,
    executionConfig: input.executionConfig as ExecutionConfig,
  };
  if (validateChannelModelFields(raw)) throw new AdminError(422, "common.invalid_request");

  const capability = input.capability;
  const key = input.upstreamModelKey.trim();
  const protocol = protocolById(input.protocol)!.id;
  const paramSchema = normalizeParamSchemaForSave(raw.paramSchema);
  const videoModes: VideoModes | null = capability === "video" ? normalizeVideoModes(raw.videoModes) : null;
  const config = raw.executionConfig;
  const executionConfig: ExecutionConfig = {
    version: 1,
    endpoints: cleanEndpoints(config.endpoints),
    mappings: config.mappings.map(cleanMappingForSave),
    constants: cloneData(config.constants),
    refDelivery: normalizeRefDelivery(config.refDelivery),
  };

  let saved: ChannelModelRecord | null = null;
  try {
    await withTransaction(async (tx) => {
      const meta = await tx.channelModel.findUnique({ where: { id }, select: { channelId: true } });
      if (!meta) throw new AdminError(404, "admin.channel_model_not_found");
      // 与同渠道其它变更（批量应用 / 移出 / 渠道删除）串行化
      if (!(await lockChannelRowTx(tx, meta.channelId))) {
        throw new AdminError(404, "admin.channel_model_not_found");
      }
      // 锁渠道模型行：等对外模型保存的 FOR SHARE 释放后再读取最新状态与绑定线路，避免并发改能力
      const modelLock = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM channel_models WHERE id = ${id} FOR UPDATE
      `;
      if (modelLock.length === 0) throw new AdminError(404, "admin.channel_model_not_found");
      const existing = await tx.channelModel.findUnique({ where: { id } });
      if (!existing) throw new AdminError(404, "admin.channel_model_not_found");

      if (existing.capability !== capability) {
        const boundModels = await tx.$queryRaw<{ capability: string }[]>`
          SELECT pm.capability AS capability
          FROM execution_routes r
          JOIN model_options o ON o.id = r.option_id
          JOIN public_models pm ON pm.id = o.model_id
          WHERE r.channel_model_id = ${id}
        `;
        if (boundModels.some((row) => row.capability !== capability)) {
          throw new AdminError(409, "admin.channel_model_capability_locked");
        }
      }

      const conflict = await tx.channelModel.findFirst({
        where: { channelId: meta.channelId, upstreamModelKey: key, id: { not: id } },
        select: { id: true },
      });
      if (conflict) throw new AdminError(409, "admin.channel_model_key_conflict");

      const before = channelModelAuditSnapshot(serializeChannelModel(existing));
      const row = await tx.channelModel.update({
        where: { id },
        data: {
          upstreamModelKey: key,
          capability,
          protocol,
          enabled: input.enabled,
          paramSchema: JSON.stringify(paramSchema),
          videoModes: videoModes ? JSON.stringify(videoModes) : null,
          executionConfig: JSON.stringify(executionConfig),
        },
      });
      const record = serializeChannelModel(row);
      await writeAdminAuditTx(tx, {
        operatorId: ctx.operatorId,
        action: "channel_model.update",
        targetType: "channel_model",
        targetId: id,
        before,
        after: channelModelAuditSnapshot(record),
        ip: ctx.ip,
      });
      saved = record;
    });
  } catch (err) {
    if (isUniqueConstraintViolation(err, CHANNEL_MODELS_CHANNEL_UPSTREAM_KEY)) {
      throw new AdminError(409, "admin.channel_model_key_conflict");
    }
    throw err;
  }
  return { channelModel: saved! };
}

export async function deleteAdminChannelModel(ctx: AdminWriteContext, id: string): Promise<{ id: string }> {
  try {
    await withTransaction(async (tx) => {
      const meta = await tx.channelModel.findUnique({ where: { id }, select: { channelId: true } });
      if (!meta) throw new AdminError(404, "admin.channel_model_not_found");
      if (!(await lockChannelRowTx(tx, meta.channelId))) {
        throw new AdminError(404, "admin.channel_model_not_found");
      }
      const existing = await tx.channelModel.findUnique({ where: { id } });
      if (!existing) throw new AdminError(404, "admin.channel_model_not_found");
      const reference = await tx.executionRoute.findFirst({
        where: { channelModelId: id },
        select: { id: true },
      });
      if (reference) throw new AdminError(409, "admin.channel_model_in_use");
      const before = channelModelAuditSnapshot(serializeChannelModel(existing));
      await tx.channelModel.delete({ where: { id } });
      await writeAdminAuditTx(tx, {
        operatorId: ctx.operatorId,
        action: "channel_model.delete",
        targetType: "channel_model",
        targetId: id,
        before,
        after: null,
        ip: ctx.ip,
      });
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new AdminError(409, "admin.channel_model_in_use");
    if (isRecordNotFound(err)) throw new AdminError(404, "admin.channel_model_not_found");
    throw err;
  }
  return { id };
}

// ── 对外模型 ──

export interface AdminPublicModelCreateInput {
  code: string;
  name: string;
  capability: ChannelCapability;
  enabled?: boolean;
  description?: string;
}

export async function createAdminPublicModel(
  ctx: AdminWriteContext,
  input: AdminPublicModelCreateInput,
): Promise<{ publicModel: PublicModelRecord }> {
  if (validatePublicModelCode(input.code)) throw new AdminError(422, "common.invalid_request");
  const code = normalizePublicModelCode(input.code);
  const name = String(input.name ?? "").trim();
  const description = String(input.description ?? "").trim();
  const enabled = input.enabled ?? true;
  if (validatePublicModelFields({ name, capability: input.capability, enabled, description, options: [] })) {
    throw new AdminError(422, "common.invalid_request");
  }

  let created: PublicModelRecord | null = null;
  try {
    await withTransaction(async (tx) => {
      await lockPublicModelCreateTx(tx);
      const conflict = await tx.publicModel.findFirst({
        where: { code: { equals: code, mode: "insensitive" } },
        select: { id: true },
      });
      if (conflict) throw new AdminError(409, "admin.public_model_code_conflict");
      const aggregate = await tx.publicModel.aggregate({ _max: { sortOrder: true } });
      const sortOrder = (aggregate._max.sortOrder ?? 0) + 1;
      const row = await tx.publicModel.create({
        data: {
          id: randomId("mdl"),
          code,
          name,
          capability: input.capability,
          enabled,
          sortOrder,
          description,
        },
        include: PUBLIC_MODEL_INCLUDE,
      });
      const record = serializePublicModel(row);
      await writeAdminAuditTx(tx, {
        operatorId: ctx.operatorId,
        action: "public_model.create",
        targetType: "public_model",
        targetId: row.id,
        before: null,
        after: publicModelAuditSnapshot(record),
        ip: ctx.ip,
      });
      created = record;
    });
  } catch (err) {
    if (isUniqueConstraintViolation(err, PUBLIC_MODELS_CODE_KEY)) {
      throw new AdminError(409, "admin.public_model_code_conflict");
    }
    throw err;
  }
  return { publicModel: created! };
}

function normalizePublicModelInput(input: PublicModelWriteInput): PublicModelWriteInput {
  const text = (value: unknown): string => String(value ?? "").trim();
  return {
    name: text(input.name),
    capability: input.capability,
    enabled: input.enabled,
    description: text(input.description),
    options: (input.options ?? []).map((option) => ({
      ...(option.id !== undefined ? { id: option.id } : {}),
      name: text(option.name),
      description: text(option.description),
      tags: normalizeTags(option.tags),
      sortOrder: option.sortOrder,
      enabled: option.enabled,
      routes: (option.routes ?? []).map((route) => ({
        ...(route.id !== undefined ? { id: route.id } : {}),
        channelModelId: text(route.channelModelId),
        priority: route.priority,
        weight: route.weight,
        enabled: route.enabled,
      })),
    })),
  };
}

export async function updateAdminPublicModel(
  ctx: AdminWriteContext,
  id: string,
  rawInput: PublicModelWriteInput,
): Promise<{ publicModel: PublicModelRecord }> {
  const input = normalizePublicModelInput(rawInput);
  const issue = validatePublicModelFields(input);
  if (issue) {
    if (issue.code === "option.name_duplicate") {
      throw new AdminError(409, "admin.public_model_option_conflict");
    }
    if (issue.code === "route.duplicate_model") {
      throw new AdminError(409, "admin.route_model_conflict");
    }
    throw new AdminError(422, "common.invalid_request");
  }

  let saved: PublicModelRecord | null = null;
  try {
    await withTransaction(async (tx) => {
      // 行锁串行化同一对外模型的并发保存；持锁后重新读取最新数据作为校验基线
      const lockRows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public_models WHERE id = ${id} FOR UPDATE`;
      if (lockRows.length === 0) throw new AdminError(404, "admin.public_model_not_found");
      const existing = await tx.publicModel.findUnique({ where: { id }, include: PUBLIC_MODEL_INCLUDE });
      if (!existing) throw new AdminError(404, "admin.public_model_not_found");

      if (input.capability !== existing.capability) {
        const hasRoutes = existing.options.some((option) => option.executionRoutes.length > 0);
        if (hasRoutes) throw new AdminError(409, "admin.public_model_capability_locked");
      }

      const existingOptionIds = new Set(existing.options.map((option) => option.id));
      const existingRouteOwner = new Map<string, string>();
      for (const option of existing.options) {
        for (const route of option.executionRoutes) existingRouteOwner.set(route.id, option.id);
      }

      const seenOptionIds = new Set<string>();
      const seenRouteIds = new Set<string>();
      for (const option of input.options) {
        if (option.id !== undefined) {
          if (!existingOptionIds.has(option.id) || seenOptionIds.has(option.id)) {
            throw new AdminError(422, "common.invalid_request");
          }
          seenOptionIds.add(option.id);
        }
        for (const route of option.routes) {
          if (route.id !== undefined) {
            if (
              option.id === undefined ||
              existingRouteOwner.get(route.id) !== option.id ||
              seenRouteIds.has(route.id)
            ) {
              throw new AdminError(422, "common.invalid_request");
            }
            seenRouteIds.add(route.id);
          }
        }
      }

      // 线路绑定的渠道模型必须存在且能力一致：FOR SHARE 防止并发改能力 / 删除
      const channelModelIds = [
        ...new Set(input.options.flatMap((option) => option.routes.map((route) => route.channelModelId))),
      ].sort();
      const channelModelCapabilities = new Map<string, string>();
      if (channelModelIds.length > 0) {
        const rows = await tx.$queryRaw<{ id: string; capability: string }[]>`
          SELECT id, capability FROM channel_models
          WHERE id IN (${Prisma.join(channelModelIds)})
          ORDER BY id
          FOR SHARE
        `;
        for (const row of rows) channelModelCapabilities.set(row.id, row.capability);
      }
      for (const option of input.options) {
        for (const route of option.routes) {
          if (channelModelCapabilities.get(route.channelModelId) !== input.capability) {
            throw new AdminError(422, "admin.route_capability_mismatch");
          }
        }
      }

      // 未出现在请求中的旧选项（连同其线路级联）删除
      const keptOptionIds = [...seenOptionIds];
      await tx.modelOption.deleteMany({
        where: { modelId: id, ...(keptOptionIds.length > 0 ? { id: { notIn: keptOptionIds } } : {}) },
      });

      // 先以唯一占位名重命名保留的旧选项，避免选项名互换 / 复用同一保存中被删除选项的旧名时
      // 触发 lower(name) 函数唯一索引；占位名随机生成并避开请求内与现有全部选项名，防止撞名
      const reservedNames = new Set<string>();
      for (const option of existing.options) reservedNames.add(option.name.trim().toLowerCase());
      for (const option of input.options) reservedNames.add(option.name.trim().toLowerCase());
      for (const optionId of keptOptionIds) {
        let pendingName = "";
        do {
          pendingName = `__pending_${randomId("x")}`;
        } while (reservedNames.has(pendingName.toLowerCase()));
        reservedNames.add(pendingName.toLowerCase());
        await tx.modelOption.update({
          where: { id: optionId },
          data: { name: pendingName },
        });
      }

      for (const option of input.options) {
        const optionData = {
          name: option.name,
          description: option.description,
          tags: JSON.stringify(option.tags),
          sortOrder: option.sortOrder,
          enabled: option.enabled,
        };
        let optionId: string;
        if (option.id !== undefined) {
          optionId = option.id;
          await tx.modelOption.update({ where: { id: optionId }, data: optionData });
        } else {
          optionId = randomId("opt");
          await tx.modelOption.create({ data: { id: optionId, modelId: id, ...optionData } });
        }

        const keptRouteIds = option.routes
          .filter((route) => route.id !== undefined)
          .map((route) => route.id!);
        await tx.executionRoute.deleteMany({
          where: { optionId, ...(keptRouteIds.length > 0 ? { id: { notIn: keptRouteIds } } : {}) },
        });
        for (const route of option.routes) {
          const routeData = {
            channelModelId: route.channelModelId,
            priority: route.priority,
            weight: route.weight,
            enabled: route.enabled,
          };
          if (route.id !== undefined) {
            await tx.executionRoute.update({ where: { id: route.id }, data: routeData });
          } else {
            await tx.executionRoute.create({ data: { id: randomId("rt"), optionId, ...routeData } });
          }
        }
      }

      const beforeRecord = serializePublicModel(existing);
      await tx.publicModel.update({
        where: { id },
        data: {
          name: input.name,
          capability: input.capability,
          enabled: input.enabled,
          description: input.description,
        },
      });
      const row = await tx.publicModel.findUniqueOrThrow({ where: { id }, include: PUBLIC_MODEL_INCLUDE });
      const record = serializePublicModel(row);
      await writeAdminAuditTx(tx, {
        operatorId: ctx.operatorId,
        action: "public_model.update",
        targetType: "public_model",
        targetId: id,
        before: publicModelAuditSnapshot(beforeRecord),
        after: publicModelAuditSnapshot(record),
        ip: ctx.ip,
      });
      saved = record;
    });
  } catch (err) {
    if (isUniqueConstraintViolation(err, MODEL_OPTIONS_MODEL_LOWER_NAME_KEY)) {
      throw new AdminError(409, "admin.public_model_option_conflict");
    }
    throw err;
  }
  return { publicModel: saved! };
}

export async function deleteAdminPublicModel(ctx: AdminWriteContext, id: string): Promise<{ id: string }> {
  await withTransaction(async (tx) => {
    const lockRows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public_models WHERE id = ${id} FOR UPDATE`;
    if (lockRows.length === 0) throw new AdminError(404, "admin.public_model_not_found");
    const existing = await tx.publicModel.findUnique({ where: { id }, include: PUBLIC_MODEL_INCLUDE });
    if (!existing) throw new AdminError(404, "admin.public_model_not_found");
    const before = publicModelAuditSnapshot(serializePublicModel(existing));
    await tx.publicModel.delete({ where: { id } });
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "public_model.delete",
      targetType: "public_model",
      targetId: id,
      before,
      after: null,
      ip: ctx.ip,
    });
  });
  return { id };
}
