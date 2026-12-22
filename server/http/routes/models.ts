/**
 * 用户模型目录路由（specs/platform/admin-channels-models.md 规则 13/17）。
 * GET /api/models 返回当前用户可用的对外模型与前台选项（交集 schema / videoModes），
 * 不泄露渠道、渠道模型、线路、上游模型 ID、协议、端点、凭据、冷却或配置差异。
 */
import { Hono } from "hono";
import { authenticateRequest } from "@server/http/middleware/auth";
import { ok } from "@server/core/response";
import { listPublicCatalogModels } from "@server/services/platform/catalog";

const router = new Hono();

router.get("/api/models", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  c.header("Cache-Control", "no-store");
  const models = await listPublicCatalogModels();
  return c.json(ok({ models }));
});

export { router };
