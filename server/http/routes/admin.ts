/**
 * 管理后台路由（specs/platform/admin-console.md）。
 *
 * 范围：概览 / 审计日志（只读）/ 用户管理 / 生成任务（只读，D15）/ 存储与文件（只读，D16）/ 系统设置 / 系统健康（D12）。所有接口先经 requireAdmin（会话校验
 * + 逐次查库读取 role），未登录 401、非 admin 403；数据库不可达时由全局错误处理返回 5xx。
 * 写接口按目标状态语义设计（PUT 目标状态 / POST 动作），全部操作写审计（服务层同事务）。
 */
import { parseAdminOverviewRange } from "@leosa/shared/admin";
import { Hono, type Context } from "hono";
import type { ZodType } from "zod";

import { INVALID_JSON, readJsonBody } from "@server/http/json-body";
import { failCode, ok } from "@server/core/response";
import { requireAdmin } from "@server/http/middleware/admin-auth";
import { parsePositiveInt } from "@server/http/route-params";
import { requestRateLimitIp } from "@server/http/request-ip";
import {
  adminAuditLogListQuerySchema,
  adminCatalogSelectionSchema,
  adminChannelCreateSchema,
  adminChannelModelSaveSchema,
  adminChannelUpdateSchema,
  adminFeaturePromptUpdateSchema,
  adminOverviewQuerySchema,
  adminPromptTemplateCreateSchema,
  adminPromptTemplateGroupSchema,
  adminPromptTemplateUpdateSchema,
  adminPublicModelCreateSchema,
  adminPublicModelUpdateSchema,
  adminSettingsSaveSchema,
  adminTaskListQuerySchema,
  adminTaskSummaryQuerySchema,
  adminUserActiveSchema,
  adminUserListQuerySchema,
  adminUserQuotaSchema,
  adminUserRoleSchema,
} from "@server/schemas/admin";
import { getAdminAuditLog, listAdminAuditLogs } from "@server/services/admin/audit-log-viewer";
import {
  applyAdminChannelCatalogSelection,
  createAdminChannel,
  createAdminPublicModel,
  deleteAdminChannel,
  deleteAdminChannelModel,
  deleteAdminPublicModel,
  getAdminChannelsSnapshot,
  refreshAdminChannelCatalog,
  updateAdminChannel,
  updateAdminChannelModel,
  updateAdminPublicModel,
} from "@server/services/admin/channels";
import { adminErrorResponse } from "@server/services/admin/errors";
import { getAdminHealth } from "@server/services/admin/health";
import { getAdminOverview } from "@server/services/admin/overview";
import {
  createAdminPromptTemplate,
  createAdminPromptTemplateGroup,
  deleteAdminPromptTemplate,
  deleteAdminPromptTemplateGroup,
  listAdminFeaturePrompts,
  listAdminPromptTemplates,
  updateAdminFeaturePrompt,
  updateAdminPromptTemplate,
  updateAdminPromptTemplateGroup,
} from "@server/services/admin/prompt-templates";
import { listAdminSettings, saveAdminSettings } from "@server/services/admin/settings";
import { getAdminStorage } from "@server/services/admin/storage";
import {
  getAdminTaskDetail,
  getAdminTaskSummary,
  listAdminTasks,
} from "@server/services/admin/tasks";
import {
  getAdminUserDetail,
  listAdminUsers,
  revokeAdminUserSessions,
  setAdminUserActive,
  setAdminUserQuota,
  setAdminUserRole,
} from "@server/services/admin/users";

const router = new Hono();

async function parseJsonBody<T>(
  c: Context,
  schema: ZodType<T>,
): Promise<{ data: T } | { error: Response }> {
  const raw = await readJsonBody(c);
  if (raw === INVALID_JSON) return { error: failCode(400, "common.invalid_json") };
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: failCode(422, "common.invalid_request") };
  return { data: parsed.data };
}

/** 路径参数中的实体 id：非空且不超过给定最大长度（任务 id 上限 128，其余实体 id 上限 64），实际值是否存在由服务层查找决定 */
function parseIdParam(c: Context, maxLength: number): string | null {
  const raw = c.req.param("id")?.trim() ?? "";
  return raw.length > 0 && raw.length <= maxLength ? raw : null;
}

/** 读取白名单查询参数：重复值返回 null 由路由拒绝，空串按未提供处理，单值与 schema 缺省值对齐。 */
function pickQuery(c: Context, keys: readonly string[]): Record<string, string> | null {
  const query: Record<string, string> = {};
  for (const key of keys) {
    const values = c.req.queries(key);
    if (!values) continue;
    if (values.length > 1) return null;
    const value = values[0]!;
    if (value !== "") query[key] = value;
  }
  // 数组式写法（如 action[]=a）不会被 c.req.queries(key) 识别，必须显式拒绝，避免静默丢失筛选。
  for (const [key] of new URL(c.req.url).searchParams.entries()) {
    if (key.endsWith("[]")) return null;
  }
  return query;
}

// ── 概览 ──

router.get("/api/admin/overview", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const query = pickQuery(c, ["range"]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = adminOverviewQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  const rangeDays = parseAdminOverviewRange(parsed.data.range);
  if (rangeDays === null) return failCode(422, "common.invalid_request");
  return c.json(ok(await getAdminOverview(rangeDays)));
});

// ── 审计日志（只读） ──

router.get("/api/admin/audit-logs", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const query = pickQuery(c, [
    "page",
    "pageSize",
    "search",
    "action",
    "targetType",
    "targetId",
    "from",
    "to",
  ]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = adminAuditLogListQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  // 审计摘要含操作者、IP、目标 ID 与变更前后值；禁止浏览器 / 中间缓存留存。
  c.header("Cache-Control", "no-store");
  try {
    return c.json(ok(await listAdminAuditLogs(parsed.data)));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.get("/api/admin/audit-logs/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const id = parsePositiveInt(c.req.param("id"));
  if (id === null) return failCode(422, "common.invalid_request");
  // 审计详情含完整只读摘要；禁止浏览器 / 中间缓存留存。
  c.header("Cache-Control", "no-store");
  try {
    return c.json(ok(await getAdminAuditLog(id)));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

// ── 系统健康 ──

router.get("/api/admin/health", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  return c.json(ok(await getAdminHealth()));
});

// ── 存储与文件（只读，D16） ──

router.get("/api/admin/storage", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  return c.json(ok(await getAdminStorage()));
});

// ── 用户管理 ──

router.get("/api/admin/users", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const query = pickQuery(c, ["page", "pageSize", "search", "role", "status"]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = adminUserListQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  return c.json(ok(await listAdminUsers(parsed.data)));
});

router.get("/api/admin/users/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const targetId = parsePositiveInt(c.req.param("id"));
  if (targetId === null) return failCode(422, "common.invalid_request");
  try {
    return c.json(ok(await getAdminUserDetail(targetId)));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/users/:id/active", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const targetId = parsePositiveInt(c.req.param("id"));
  if (targetId === null) return failCode(422, "common.invalid_request");
  const body = await parseJsonBody(c, adminUserActiveSchema);
  if ("error" in body) return body.error;

  try {
    const detail = await setAdminUserActive({
      operatorId: auth.user.id,
      targetId,
      active: body.data.active,
      ip: requestRateLimitIp(c),
    });
    return c.json(ok(detail));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/users/:id/role", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const targetId = parsePositiveInt(c.req.param("id"));
  if (targetId === null) return failCode(422, "common.invalid_request");
  const body = await parseJsonBody(c, adminUserRoleSchema);
  if ("error" in body) return body.error;

  try {
    const detail = await setAdminUserRole({
      operatorId: auth.user.id,
      targetId,
      role: body.data.role,
      ip: requestRateLimitIp(c),
    });
    return c.json(ok(detail));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/users/:id/quota", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const targetId = parsePositiveInt(c.req.param("id"));
  if (targetId === null) return failCode(422, "common.invalid_request");
  const body = await parseJsonBody(c, adminUserQuotaSchema);
  if ("error" in body) return body.error;

  try {
    const detail = await setAdminUserQuota({
      operatorId: auth.user.id,
      targetId,
      quotaMb: body.data.quotaMb,
      ip: requestRateLimitIp(c),
    });
    return c.json(ok(detail));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.post("/api/admin/users/:id/revoke-sessions", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const targetId = parsePositiveInt(c.req.param("id"));
  if (targetId === null) return failCode(422, "common.invalid_request");

  try {
    const detail = await revokeAdminUserSessions({
      operatorId: auth.user.id,
      targetId,
      ip: requestRateLimitIp(c),
    });
    return c.json(ok(detail));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

// ── 生成任务（只读，D15） ──

router.get("/api/admin/tasks", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const query = pickQuery(c, ["page", "pageSize", "search", "status", "type", "range"]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = adminTaskListQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  return c.json(ok(await listAdminTasks(parsed.data)));
});

// 必须注册在 /api/admin/tasks/:id 之前，避免 summary 被当作任务 id
router.get("/api/admin/tasks/summary", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const query = pickQuery(c, ["search", "type", "range"]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = adminTaskSummaryQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  return c.json(ok(await getAdminTaskSummary(parsed.data)));
});

router.get("/api/admin/tasks/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  // 详情含脱敏后的上游请求诊断数据：禁止浏览器 / 中间缓存留存。
  c.header("Cache-Control", "no-store");
  const taskId = parseIdParam(c, 128);
  if (taskId === null) return failCode(422, "common.invalid_request");
  try {
    return c.json(ok(await getAdminTaskDetail(taskId)));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

// ── 系统设置 ──

router.get("/api/admin/settings", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  // 响应含密钥键原值：禁止浏览器 / 中间缓存落盘
  c.header("Cache-Control", "no-store");
  return c.json(ok(await listAdminSettings()));
});

router.put("/api/admin/settings", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const body = await parseJsonBody(c, adminSettingsSaveSchema);
  if ("error" in body) return body.error;

  try {
    const result = await saveAdminSettings({
      operatorId: auth.user.id,
      changes: body.data.changes,
      ip: requestRateLimitIp(c),
    });
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

// ── 提示词模板 / 分组 / 功能提示词（specs/canvas/prompt-template-catalog.md） ──

router.get("/api/admin/prompt-templates", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  return c.json(ok(await listAdminPromptTemplates()));
});

router.post("/api/admin/prompt-templates", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const body = await parseJsonBody(c, adminPromptTemplateCreateSchema);
  if ("error" in body) return body.error;

  try {
    const result = await createAdminPromptTemplate(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/prompt-templates/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const body = await parseJsonBody(c, adminPromptTemplateUpdateSchema);
  if ("error" in body) return body.error;

  try {
    const result = await updateAdminPromptTemplate(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      c.req.param("id"),
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.delete("/api/admin/prompt-templates/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  try {
    return c.json(ok(await deleteAdminPromptTemplate(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      c.req.param("id"),
    )));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.post("/api/admin/prompt-template-groups", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const body = await parseJsonBody(c, adminPromptTemplateGroupSchema);
  if ("error" in body) return body.error;

  try {
    const result = await createAdminPromptTemplateGroup(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/prompt-template-groups/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const body = await parseJsonBody(c, adminPromptTemplateGroupSchema);
  if ("error" in body) return body.error;

  try {
    const result = await updateAdminPromptTemplateGroup(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      c.req.param("id"),
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.delete("/api/admin/prompt-template-groups/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  try {
    return c.json(ok(await deleteAdminPromptTemplateGroup(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      c.req.param("id"),
    )));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.get("/api/admin/prompt-feature-prompts", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  return c.json(ok(await listAdminFeaturePrompts()));
});

router.put("/api/admin/prompt-feature-prompts/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const body = await parseJsonBody(c, adminFeaturePromptUpdateSchema);
  if ("error" in body) return body.error;

  try {
    const result = await updateAdminFeaturePrompt(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      c.req.param("id"),
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

// ── 渠道与模型（specs/platform/admin-channels-models.md） ──

const CHANNELS_ROUTE_ID_MAX = 64;

router.get("/api/admin/channels/snapshot", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  // 快照含渠道连接配置（掩码凭据）与完整映射配置：禁止浏览器 / 中间缓存留存。
  c.header("Cache-Control", "no-store");
  return c.json(ok(await getAdminChannelsSnapshot()));
});

router.post("/api/admin/channels", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const body = await parseJsonBody(c, adminChannelCreateSchema);
  if ("error" in body) return body.error;

  try {
    const result = await createAdminChannel(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/channels/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, CHANNELS_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");
  const body = await parseJsonBody(c, adminChannelUpdateSchema);
  if ("error" in body) return body.error;

  try {
    const result = await updateAdminChannel(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.delete("/api/admin/channels/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, CHANNELS_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");

  try {
    const result = await deleteAdminChannel(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.post("/api/admin/channels/:id/catalog/refresh", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, CHANNELS_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");

  try {
    return c.json(ok(await refreshAdminChannelCatalog(id)));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/channels/:id/catalog-selection", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, CHANNELS_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");
  const body = await parseJsonBody(c, adminCatalogSelectionSchema);
  if ("error" in body) return body.error;

  try {
    const result = await applyAdminChannelCatalogSelection(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/channel-models/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, CHANNELS_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");
  const body = await parseJsonBody(c, adminChannelModelSaveSchema);
  if ("error" in body) return body.error;

  try {
    const result = await updateAdminChannelModel(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
      {
        upstreamModelKey: body.data.upstreamModelKey,
        capability: body.data.capability,
        protocol: body.data.protocol,
        enabled: body.data.enabled,
        paramSchema: body.data.paramSchema,
        videoModes: body.data.videoModes,
        executionConfig: body.data.executionConfig,
      },
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.delete("/api/admin/channel-models/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, CHANNELS_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");

  try {
    const result = await deleteAdminChannelModel(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.post("/api/admin/public-models", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const body = await parseJsonBody(c, adminPublicModelCreateSchema);
  if ("error" in body) return body.error;

  try {
    const result = await createAdminPublicModel(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.put("/api/admin/public-models/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, CHANNELS_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");
  const body = await parseJsonBody(c, adminPublicModelUpdateSchema);
  if ("error" in body) return body.error;

  try {
    const result = await updateAdminPublicModel(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.delete("/api/admin/public-models/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, CHANNELS_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");

  try {
    const result = await deleteAdminPublicModel(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

export { router };
