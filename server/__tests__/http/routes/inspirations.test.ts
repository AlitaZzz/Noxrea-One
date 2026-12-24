/**
 * 前台灵感大厅路由契约（specs/platform/inspiration-hub.md 规则 9；
 * 公开只读、缓存头与限流见 specs/web/public-home-login-modal.md 规则 2「公开灵感大厅与公开接口」）：
 * 公开可读（不要求登录）、查询参数校验、public 缓存头、按 IP 限流 429、
 * 详情 404、封面前缀与响应头（仅按 entryId 当前 cover_key 读取，v 仅缓存失效）。
 */
import { Readable } from "node:stream";

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  rateLimitIp: vi.fn(() => "203.0.113.5"),
  listEntries: vi.fn(),
  getDetail: vi.fn(),
  getCoverKey: vi.fn(),
  backendGet: vi.fn(),
}));

vi.mock("@server/core/ratelimit", () => ({
  checkPublicInspirationRateLimit: mocks.rateLimit,
}));
vi.mock("@server/http/request-ip", () => ({
  requestRateLimitIp: mocks.rateLimitIp,
}));
vi.mock("@server/services/inspiration/query", () => ({
  listInspirationEntries: mocks.listEntries,
  getInspirationEntryDetail: mocks.getDetail,
  getReadyInspirationCoverKey: mocks.getCoverKey,
}));
vi.mock("@server/services/storage/service", () => ({
  getStorageBackend: () => ({ get: mocks.backendGet }),
}));

import { router } from "@server/http/routes/inspirations";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rateLimit.mockResolvedValue({ allowed: true });
  mocks.rateLimitIp.mockReturnValue("203.0.113.5");
  mocks.listEntries.mockResolvedValue({
    items: [],
    total: 0,
    sourceCount: 0,
    page: 1,
    pageSize: 20,
    facets: { sources: [], categories: [], modes: { image: 0, video: 0, text: 0 } },
  });
  mocks.getDetail.mockResolvedValue(null);
  mocks.getCoverKey.mockResolvedValue(null);
  mocks.backendGet.mockResolvedValue(Readable.from([Buffer.from("webp")]));
});

describe("公开只读访问与限流", () => {
  it.each([
    "/api/inspirations/entries",
    "/api/inspirations/entries/ent_1",
    "/api/inspirations/covers/ent_1",
  ])("%s 不要求登录，按客户端 IP 执行公开读限流", async (path) => {
    mocks.rateLimit.mockResolvedValue({ allowed: true });
    const res = await router.request(path);
    expect(res.status).not.toBe(401);
    expect(mocks.rateLimit).toHaveBeenCalledWith("203.0.113.5");
  });

  it("超限返回 429 common.rate_limited + Retry-After，不查询数据与存储", async () => {
    mocks.rateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 12 });

    for (const path of [
      "/api/inspirations/entries",
      "/api/inspirations/entries/ent_1",
      "/api/inspirations/covers/ent_1",
    ]) {
      const res = await router.request(path);
      expect(res.status, path).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("12");
      expect(await res.json()).toMatchObject({ error: "common.rate_limited" });
    }
    expect(mocks.listEntries).not.toHaveBeenCalled();
    expect(mocks.getDetail).not.toHaveBeenCalled();
    expect(mocks.getCoverKey).not.toHaveBeenCalled();
    expect(mocks.backendGet).not.toHaveBeenCalled();
  });
});

describe("GET /api/inspirations/entries", () => {
  it("解析查询、返回 envelope 与 public max-age=30 缓存头", async () => {
    const res = await router.request(
      "/api/inspirations/entries?q=%20cat%20&source=src_a&category=%E5%8A%A8%E6%BC%AB&mode=image&page=2&pageSize=10",
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(await res.json()).toMatchObject({ code: 200, msg: "success" });
    expect(mocks.listEntries).toHaveBeenCalledWith({
      q: "cat",
      source: "src_a",
      category: "动漫",
      mode: "image",
      page: 2,
      pageSize: 10,
    });
  });

  it("缺省分页与空串参数使用默认值", async () => {
    await router.request("/api/inspirations/entries?q=&page=");
    expect(mocks.listEntries).toHaveBeenCalledWith({ page: 1, pageSize: 20 });
  });

  it("非法筛选 / 分页 / 重复参数 / 数组写法返回 422 common.invalid_request", async () => {
    const bad = [
      "/api/inspirations/entries?mode=audio",
      "/api/inspirations/entries?page=0",
      "/api/inspirations/entries?page=abc",
      "/api/inspirations/entries?pageSize=101",
      "/api/inspirations/entries?mode=image&mode=video",
      "/api/inspirations/entries?mode[]=image",
      `/api/inspirations/entries?q=${"x".repeat(101)}`,
      `/api/inspirations/entries?source=${"s".repeat(65)}`,
    ];
    for (const path of bad) {
      const res = await router.request(path);
      expect(res.status, path).toBe(422);
      expect(await res.json()).toMatchObject({ error: "common.invalid_request" });
    }
    expect(mocks.listEntries).not.toHaveBeenCalled();
  });
});

describe("GET /api/inspirations/entries/:id", () => {
  it("详情 404 与成功 public 缓存头", async () => {
    const missing = await router.request("/api/inspirations/entries/ent_missing");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: "inspiration.entry_not_found" });
    expect(mocks.getDetail).toHaveBeenCalledWith("ent_missing");

    const tooLong = await router.request(`/api/inspirations/entries/${"a".repeat(129)}`);
    expect(tooLong.status).toBe(404);

    mocks.getDetail.mockResolvedValueOnce({ id: "ent_1", prompt: "full prompt", title: "t" });
    const found = await router.request("/api/inspirations/entries/ent_1");
    expect(found.status).toBe(200);
    expect(found.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(await found.json()).toMatchObject({
      code: 200,
      data: { id: "ent_1", prompt: "full prompt" },
    });
  });
});

describe("GET /api/inspirations/covers/:entryId", () => {
  it("未就绪 / 不存在 404", async () => {
    const missing = await router.request("/api/inspirations/covers/ent_1?v=abc");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: "inspiration.cover_not_found" });
    // v 仅用于缓存失效，查找始终只按 entryId
    expect(mocks.getCoverKey).toHaveBeenCalledWith("ent_1");
    expect(mocks.backendGet).not.toHaveBeenCalled();

    const tooLong = await router.request(`/api/inspirations/covers/${"a".repeat(129)}`);
    expect(tooLong.status).toBe(404);
  });

  it("存储读取失败返回 404；成功返回 WebP 与不可变公开缓存头", async () => {
    mocks.getCoverKey.mockResolvedValueOnce("inspirations/covers/src_a/hash.webp");
    mocks.backendGet.mockRejectedValueOnce(new Error("missing object"));
    const notFound = await router.request("/api/inspirations/covers/ent_1");
    expect(notFound.status).toBe(404);
    expect(mocks.backendGet).toHaveBeenCalledWith(
      "inspirations/covers/src_a/hash.webp",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    mocks.getCoverKey.mockResolvedValueOnce("inspirations/covers/src_a/hash.webp");
    const res = await router.request("/api/inspirations/covers/ent_1?v=old");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/webp");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("webp");
  });
});
