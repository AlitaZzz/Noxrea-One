/**
 * 前台灵感大厅路由契约：登录鉴权、查询参数校验、缓存头、详情 404、
 * 封面前缀与响应头（仅按 entryId 当前 cover_key 读取，v 仅缓存失效）。
 */
import { Readable } from "node:stream";

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  listEntries: vi.fn(),
  getDetail: vi.fn(),
  getCoverKey: vi.fn(),
  backendGet: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticate,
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

const UNAUTHORIZED = () =>
  new Response(JSON.stringify({ error: "auth.unauthorized" }), {
    status: 401,
    headers: { "Cache-Control": "no-store" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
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

describe("GET /api/inspirations/entries", () => {
  it("未登录原样返回鉴权错误，不查询", async () => {
    mocks.authenticate.mockResolvedValueOnce({ error: UNAUTHORIZED() });
    const res = await router.request("/api/inspirations/entries");
    expect(res.status).toBe(401);
    expect(mocks.listEntries).not.toHaveBeenCalled();
  });

  it("解析查询、返回 envelope 与 private max-age=30 缓存头", async () => {
    const res = await router.request(
      "/api/inspirations/entries?q=%20cat%20&source=src_a&category=%E5%8A%A8%E6%BC%AB&mode=image&page=2&pageSize=10",
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=30");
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
  it("鉴权、404 与成功缓存头", async () => {
    mocks.authenticate.mockResolvedValueOnce({ error: UNAUTHORIZED() });
    expect((await router.request("/api/inspirations/entries/ent_1")).status).toBe(401);

    mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
    const missing = await router.request("/api/inspirations/entries/ent_missing");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: "inspiration.entry_not_found" });
    expect(mocks.getDetail).toHaveBeenCalledWith("ent_missing");

    const tooLong = await router.request(`/api/inspirations/entries/${"a".repeat(129)}`);
    expect(tooLong.status).toBe(404);

    mocks.getDetail.mockResolvedValueOnce({ id: "ent_1", prompt: "full prompt", title: "t" });
    const found = await router.request("/api/inspirations/entries/ent_1");
    expect(found.status).toBe(200);
    expect(found.headers.get("Cache-Control")).toBe("private, max-age=30");
    expect(await found.json()).toMatchObject({
      code: 200,
      data: { id: "ent_1", prompt: "full prompt" },
    });
  });
});

describe("GET /api/inspirations/covers/:entryId", () => {
  it("鉴权、未就绪/不存在 404", async () => {
    mocks.authenticate.mockResolvedValueOnce({ error: UNAUTHORIZED() });
    expect((await router.request("/api/inspirations/covers/ent_1")).status).toBe(401);

    mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
    const missing = await router.request("/api/inspirations/covers/ent_1?v=abc");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: "inspiration.cover_not_found" });
    // v 仅用于缓存失效，查找始终只按 entryId
    expect(mocks.getCoverKey).toHaveBeenCalledWith("ent_1");
    expect(mocks.backendGet).not.toHaveBeenCalled();

    const tooLong = await router.request(`/api/inspirations/covers/${"a".repeat(129)}`);
    expect(tooLong.status).toBe(404);
  });

  it("存储读取失败返回 404；成功返回 WebP 与不可变私有缓存头", async () => {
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
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("webp");
  });
});
