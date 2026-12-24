/**
 * 前台灵感大厅路由（specs/platform/inspiration-hub.md 规则 5 / 8 / 9；
 * 公开只读、缓存头与限流见 specs/web/public-home-login-modal.md 规则 2「公开灵感大厅与公开接口」）。
 * 游客可读，不要求登录；仅启用来源条目可见；不暴露内部字段；按客户端 IP 限流。
 * - GET /api/inspirations/entries               列表 + 搜索 + 分面（public, max-age=30）
 * - GET /api/inspirations/entries/:id           详情（含 prompt 全文，public, max-age=30）
 * - GET /api/inspirations/covers/:entryId?v=    自有封面 WebP 流（public, max-age=31536000, immutable）
 */
import { type Context, Hono } from "hono";
import { Readable } from "node:stream";

import { checkPublicInspirationRateLimit } from "@server/core/ratelimit";
import { failCode, ok } from "@server/core/response";
import { pickQuery } from "@server/http/query-params";
import { failRateLimited } from "@server/http/rate-limited";
import { requestRateLimitIp } from "@server/http/request-ip";
import { inspirationEntriesQuerySchema } from "@server/schemas/inspirations";
import {
  getInspirationEntryDetail,
  getReadyInspirationCoverKey,
  listInspirationEntries,
} from "@server/services/inspiration/query";
import { getStorageBackend } from "@server/services/storage/service";

const router = new Hono();

const ENTRY_ROUTE_ID_MAX = 128;
const PUBLIC_ENTRIES_CACHE = "public, max-age=30";
const PUBLIC_IMMUTABLE_COVER_CACHE = "public, max-age=31536000, immutable";

/** 公开只读接口共用的按 IP 限流：超限返回 429 + Retry-After（不缓存由 failCode 统一输出） */
async function rejectIfRateLimited(c: Context): Promise<Response | null> {
  const limit = await checkPublicInspirationRateLimit(requestRateLimitIp(c));
  if (limit.allowed) return null;
  return failRateLimited("common.rate_limited", limit.retryAfterSeconds);
}

router.get("/api/inspirations/entries", async (c) => {
  const limited = await rejectIfRateLimited(c);
  if (limited) return limited;

  const query = pickQuery(c, ["q", "source", "category", "mode", "page", "pageSize"]);
  if (query === null) return failCode(422, "common.invalid_request");
  const parsed = inspirationEntriesQuerySchema.safeParse(query);
  if (!parsed.success) return failCode(422, "common.invalid_request");

  const result = await listInspirationEntries(parsed.data);
  c.header("Cache-Control", PUBLIC_ENTRIES_CACHE);
  return c.json(ok(result));
});

router.get("/api/inspirations/entries/:id", async (c) => {
  const limited = await rejectIfRateLimited(c);
  if (limited) return limited;

  const rawId = c.req.param("id")?.trim() ?? "";
  if (rawId.length === 0 || rawId.length > ENTRY_ROUTE_ID_MAX) {
    return failCode(404, "inspiration.entry_not_found");
  }
  const detail = await getInspirationEntryDetail(rawId);
  if (!detail) return failCode(404, "inspiration.entry_not_found");
  c.header("Cache-Control", PUBLIC_ENTRIES_CACHE);
  return c.json(ok(detail));
});

router.get("/api/inspirations/covers/:entryId", async (c) => {
  const limited = await rejectIfRateLimited(c);
  if (limited) return limited;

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
    "Cache-Control": PUBLIC_IMMUTABLE_COVER_CACHE,
    "X-Content-Type-Options": "nosniff",
  });
  return new Response(Readable.toWeb(stream), { status: 200, headers });
});

export { router };
