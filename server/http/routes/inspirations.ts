/**
 * 前台灵感大厅路由（specs/platform/inspiration-hub.md 规则 5 / 8 / 9）。
 * 全部要求登录（复用 authenticateRequest）；仅启用来源条目可见；不暴露内部字段。
 * - GET /api/inspirations/entries               列表 + 搜索 + 分面（private, max-age=30）
 * - GET /api/inspirations/entries/:id           详情（含 prompt 全文，private, max-age=30）
 * - GET /api/inspirations/covers/:entryId?v=    自有封面 WebP 流（private, max-age=31536000, immutable）
 */
import { Hono } from "hono";
import { Readable } from "node:stream";

import { failCode, ok } from "@server/core/response";
import { authenticateRequest } from "@server/http/middleware/auth";
import { pickQuery } from "@server/http/query-params";
import { inspirationEntriesQuerySchema } from "@server/schemas/inspirations";
import {
  getInspirationEntryDetail,
  getReadyInspirationCoverKey,
  listInspirationEntries,
} from "@server/services/inspiration/query";
import { getStorageBackend } from "@server/services/storage/service";

const router = new Hono();

const ENTRY_ROUTE_ID_MAX = 128;
const PRIVATE_ENTRIES_CACHE = "private, max-age=30";
const IMMUTABLE_COVER_CACHE = "private, max-age=31536000, immutable";

router.get("/api/inspirations/entries", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;

  const query = pickQuery(c, ["q", "source", "category", "mode", "page", "pageSize"]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = inspirationEntriesQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");

  const result = await listInspirationEntries(parsed.data);
  c.header("Cache-Control", PRIVATE_ENTRIES_CACHE);
  return c.json(ok(result));
});

router.get("/api/inspirations/entries/:id", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;

  const rawId = c.req.param("id")?.trim() ?? "";
  if (rawId.length === 0 || rawId.length > ENTRY_ROUTE_ID_MAX) {
    return failCode(404, "inspiration.entry_not_found");
  }
  const detail = await getInspirationEntryDetail(rawId);
  if (!detail) return failCode(404, "inspiration.entry_not_found");
  c.header("Cache-Control", PRIVATE_ENTRIES_CACHE);
  return c.json(ok(detail));
});

router.get("/api/inspirations/covers/:entryId", async (c) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;

  const rawId = c.req.param("entryId")?.trim() ?? "";
  if (rawId.length === 0 || rawId.length > ENTRY_ROUTE_ID_MAX) {
    return failCode(404, "inspiration.cover_not_found");
  }
  // v 仅用于封面替换后的缓存失效；查找始终按 entryId 当前 cover_key
  const coverKey = await getReadyInspirationCoverKey(rawId);
  if (!coverKey) return failCode(404, "inspiration.cover_not_found");

  let stream: Readable;
  try {
    stream = await getStorageBackend().get(coverKey, { signal: c.req.raw.signal });
  } catch {
    return failCode(404, "inspiration.cover_not_found");
  }

  const headers = new Headers({
    "Content-Type": "image/webp",
    "Cache-Control": IMMUTABLE_COVER_CACHE,
    "X-Content-Type-Options": "nosniff",
  });
  return new Response(Readable.toWeb(stream), { status: 200, headers });
});

export { router };
