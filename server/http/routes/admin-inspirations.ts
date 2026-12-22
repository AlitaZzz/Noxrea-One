/**
 * 管理后台「灵感来源」路由（specs/platform/inspiration-hub.md 规则 6 / 7）。
 * 全部经 requireAdmin（未登录 401、非 admin 403），响应 Cache-Control: no-store；
 * 写操作与审计同事务由服务层完成；试抓取只读、不写审计，独立限频（超限 429）。
 */
import { Hono } from "hono";

import { failCode, ok } from "@server/core/response";
import { requireAdmin } from "@server/http/middleware/admin-auth";
import { pickQuery } from "@server/http/query-params";
import { parseJsonBody } from "@server/http/request-body";
import { parseIdParam } from "@server/http/route-params";
import { requestRateLimitIp } from "@server/http/request-ip";
import {
  adminInspirationEntriesQuerySchema,
  adminInspirationSourceRunsQuerySchema,
  adminInspirationSourceWriteSchema,
} from "@server/schemas/inspirations";
import { adminErrorResponse } from "@server/services/admin/errors";
import {
  createAdminInspirationSource,
  deleteAdminInspirationSource,
  listAdminInspirationEntries,
  listAdminInspirationSources,
  listAdminInspirationSourceRuns,
  startAdminInspirationSourceSync,
  testFetchAdminInspirationSource,
  updateAdminInspirationSource,
} from "@server/services/admin/inspirations";

const router = new Hono();

const SOURCE_ROUTE_ID_MAX = 64;

router.get("/api/admin/inspirations/sources", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  try {
    return c.json(ok(await listAdminInspirationSources()));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.post("/api/admin/inspirations/sources", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const body = await parseJsonBody(c, adminInspirationSourceWriteSchema);
  if ("error" in body) return body.error;

  try {
    const result = await createAdminInspirationSource(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.post("/api/admin/inspirations/sources/test-fetch", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const body = await parseJsonBody(c, adminInspirationSourceWriteSchema);
  if ("error" in body) return body.error;

  try {
    const result = await testFetchAdminInspirationSource(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.patch("/api/admin/inspirations/sources/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, SOURCE_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");
  const body = await parseJsonBody(c, adminInspirationSourceWriteSchema);
  if ("error" in body) return body.error;

  try {
    const result = await updateAdminInspirationSource(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
      body.data,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.delete("/api/admin/inspirations/sources/:id", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, SOURCE_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");

  try {
    const result = await deleteAdminInspirationSource(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
    );
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.post("/api/admin/inspirations/sources/:id/sync", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, SOURCE_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");

  try {
    const result = await startAdminInspirationSourceSync(
      { operatorId: auth.user.id, ip: requestRateLimitIp(c) },
      id,
    );
    return c.json(ok(result), 202);
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.get("/api/admin/inspirations/sources/:id/runs", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const id = parseIdParam(c, SOURCE_ROUTE_ID_MAX);
  if (id === null) return failCode(422, "common.invalid_request");
  const query = pickQuery(c, ["page", "pageSize"]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = adminInspirationSourceRunsQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");

  try {
    const result = await listAdminInspirationSourceRuns(id, parsed.data);
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

router.get("/api/admin/inspirations/entries", async (c) => {
  const auth = await requireAdmin(c.req.raw);
  if ("error" in auth) return auth.error;

  c.header("Cache-Control", "no-store");
  const query = pickQuery(c, ["page", "pageSize", "source", "mode", "coverStatus"]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = adminInspirationEntriesQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");

  try {
    const result = await listAdminInspirationEntries(parsed.data);
    return c.json(ok(result));
  } catch (err) {
    return adminErrorResponse(err);
  }
});

export { router };
