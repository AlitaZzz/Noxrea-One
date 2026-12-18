/**
 * 管理后台路由（specs/platform/admin-console.md）。
 *
 * 范围：概览 / 用户管理 / 生成任务（只读，D15）/ 存储与文件（只读，D16）/ 系统设置 / 系统健康（D12）。所有接口先经 requireAdmin（会话校验
 * + 逐次查库读取 role），未登录 401、非 admin 403；数据库不可达时由全局错误处理返回 5xx。
 * 写接口按目标状态语义设计（PUT 目标状态 / POST 动作），全部操作写审计（服务层同事务）。
 */
import { Hono, type Context } from "hono";
import type { ZodType } from "zod";

import { failCode, ok } from "@server/core/response";
import { requireAdmin } from "@server/http/middleware/admin-auth";
import { requestRateLimitIp } from "@server/http/request-ip";
import {
  adminFeaturePromptUpdateSchema,
  adminOverviewQuerySchema,
  adminPromptTemplateCreateSchema,
  adminPromptTemplateGroupSchema,
  adminPromptTemplateUpdateSchema,
  adminSettingsSaveSchema,
  adminTaskListQuerySchema,
  adminTaskSummaryQuerySchema,
  adminUserActiveSchema,
  adminUserListQuerySchema,
  adminUserQuotaSchema,
  adminUserRoleSchema,
} from "@server/schemas/admin";
import { adminErrorResponse } from "@server/services/admin/errors";
import { getAdminHealth } from "@server/services/admin/health";
import { getAdminOverview, type OverviewRangeDays } from "@server/services/admin/overview";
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
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { error: failCode(400, "common.invalid_json") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: failCode(422, "common.invalid_request") };
  return { data: parsed.data };
}

/** 路径参数中的用户 id：必须是 PostgreSQL integer 范围内的正整数 */
function parseTargetUserId(c: Context): number | null {
  const raw = c.req.param("id");
  if (!raw || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id >= 1 && id <= 2_147_483_647 ? id : null;
}

/** 路径参数中的任务 id：非空且不超过 128 字符（实际值是否为 UUID 由查找结果决定） */
function parseTaskId(c: Context): string | null {
  const raw = c.req.param("id")?.trim() ?? "";
  return raw.length > 0 && raw.length <= 128 ? raw : null;
}

// ── 概览 ──

router.get("/api/admin/overview", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const parsed = adminOverviewQuerySchema.safeParse({ range: c.req.query("range") });
  if (!parsed.success) return failCode(422, "common.invalid_request");
  const rangeDays: OverviewRangeDays = parsed.data.range === "30" ? 30 : 7;
  return c.json(ok(await getAdminOverview(rangeDays)));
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

  const query: Record<string, string> = {};
  for (const key of ["page", "pageSize", "search", "role", "status"] as const) {
    const value = c.req.query(key);
    if (value !== undefined && value !== "") query[key] = value;
  }
  const parsed = adminUserListQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  return c.json(ok(await listAdminUsers(parsed.data)));
});

router.get("/api/admin/users/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const targetId = parseTargetUserId(c);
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

  const targetId = parseTargetUserId(c);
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

  const targetId = parseTargetUserId(c);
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

  const targetId = parseTargetUserId(c);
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

  const targetId = parseTargetUserId(c);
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

  const query: Record<string, string> = {};
  for (const key of ["page", "pageSize", "search", "status", "type", "range"] as const) {
    const value = c.req.query(key);
    if (value !== undefined && value !== "") query[key] = value;
  }
  const parsed = adminTaskListQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  return c.json(ok(await listAdminTasks(parsed.data)));
});

// 必须注册在 /api/admin/tasks/:id 之前，避免 summary 被当作任务 id
router.get("/api/admin/tasks/summary", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const query: Record<string, string> = {};
  for (const key of ["search", "type", "range"] as const) {
    const value = c.req.query(key);
    if (value !== undefined && value !== "") query[key] = value;
  }
  const parsed = adminTaskSummaryQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");
  return c.json(ok(await getAdminTaskSummary(parsed.data)));
});

router.get("/api/admin/tasks/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  const taskId = parseTaskId(c);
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

export { router };
