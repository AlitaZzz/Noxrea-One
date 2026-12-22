/**
 * 管理后台灵感来源路由契约：requireAdmin 透传、no-store、路径 id / 查询 / 请求体校验、
 * 服务层 AdminError 映射（404 / 409 / 422 / 429）、202 同步响应与操作者 / IP 透传。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listSources: vi.fn(),
  createSource: vi.fn(),
  updateSource: vi.fn(),
  deleteSource: vi.fn(),
  startSync: vi.fn(),
  testFetch: vi.fn(),
  listRuns: vi.fn(),
  listEntries: vi.fn(),
  getConnInfo: vi.fn(),
}));

vi.mock("@server/http/middleware/admin-auth", () => ({
  requireAdmin: mocks.requireAdmin,
}));
vi.mock("@server/services/admin/inspirations", () => ({
  listAdminInspirationSources: mocks.listSources,
  createAdminInspirationSource: mocks.createSource,
  updateAdminInspirationSource: mocks.updateSource,
  deleteAdminInspirationSource: mocks.deleteSource,
  startAdminInspirationSourceSync: mocks.startSync,
  testFetchAdminInspirationSource: mocks.testFetch,
  listAdminInspirationSourceRuns: mocks.listRuns,
  listAdminInspirationEntries: mocks.listEntries,
}));
vi.mock("@hono/node-server/conninfo", () => ({
  getConnInfo: mocks.getConnInfo,
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());

import { router } from "@server/http/routes/admin-inspirations";
import { AdminError } from "@server/services/admin/errors";
import { resetTestSettings } from "../../helpers/settings";

const OPERATOR = { id: 7, username: "root" };
const IP = "203.0.113.10";
const CTX = { operatorId: OPERATOR.id, ip: IP };
const VALID_BODY = {
  name: "Feed",
  kind: "json_feed",
  config: { feedUrl: "https://feed.example/feed.json" },
  enabled: true,
  intervalMinutes: 360,
  defaults: { mode: "image", category: "", tags: [], credit: "", license: "" },
};

function denied(status: number, code: string) {
  return {
    error: new Response(JSON.stringify({ error: code }), {
      status,
      headers: { "Cache-Control": "no-store" },
    }),
  };
}

async function request(
  path: string,
  init?: { method?: string; body?: string },
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await router.request(path, {
    method: init?.method ?? "GET",
    ...(init?.body !== undefined
      ? { headers: { "Content-Type": "application/json" }, body: init.body }
      : {}),
  });
  const body = (await res.json()) as Record<string, unknown>;
  return { res, body };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetTestSettings();
  mocks.getConnInfo.mockReturnValue({ remote: { address: IP } });
  mocks.requireAdmin.mockResolvedValue({ user: OPERATOR });
  mocks.listSources.mockResolvedValue({ sources: [] });
  mocks.createSource.mockResolvedValue({ id: "src_1" });
  mocks.updateSource.mockResolvedValue({ id: "src_1" });
  mocks.deleteSource.mockResolvedValue({ id: "src_1", removedEntries: 2 });
  mocks.startSync.mockResolvedValue({ runId: "run_1" });
  mocks.testFetch.mockResolvedValue({
    kind: "json_feed",
    total: 0,
    accepted: 0,
    skipped: 0,
    truncated: false,
    previews: [],
    first: null,
  });
  mocks.listRuns.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  mocks.listEntries.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
});

describe("鉴权透传", () => {
  it("未登录 / 非 admin 的拒绝响应原样返回，不调用服务层", async () => {
    mocks.requireAdmin.mockResolvedValueOnce(denied(401, "auth.unauthorized"));
    const unauthorized = await request("/api/admin/inspirations/sources");
    expect(unauthorized.res.status).toBe(401);
    expect(unauthorized.body.error).toBe("auth.unauthorized");

    mocks.requireAdmin.mockResolvedValueOnce(denied(403, "auth.forbidden"));
    const forbidden = await request("/api/admin/inspirations/sources/src_1/sync", { method: "POST" });
    expect(forbidden.res.status).toBe(403);
    expect(forbidden.body.error).toBe("auth.forbidden");
    expect(mocks.listSources).not.toHaveBeenCalled();
    expect(mocks.startSync).not.toHaveBeenCalled();
  });
});

describe("来源接口", () => {
  it("GET 列表返回 envelope 与 no-store", async () => {
    mocks.listSources.mockResolvedValueOnce({ sources: [{ id: "src_1" }] });
    const { res, body } = await request("/api/admin/inspirations/sources");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ code: 200, data: { sources: [{ id: "src_1" }] } });
  });

  it("POST 新建：透传操作者与 IP，服务 AdminError 映射并保持 no-store", async () => {
    const ok = await request("/api/admin/inspirations/sources", {
      method: "POST",
      body: JSON.stringify(VALID_BODY),
    });
    expect(ok.res.status).toBe(200);
    expect(ok.res.headers.get("Cache-Control")).toBe("no-store");
    expect(ok.body).toMatchObject({ code: 200, data: { id: "src_1" } });
    expect(mocks.createSource).toHaveBeenCalledWith(CTX, VALID_BODY);

    mocks.createSource.mockRejectedValueOnce(
      new AdminError(422, "inspiration.validation_failed", { fields: ["name:name_required"] }),
    );
    const invalid = await request("/api/admin/inspirations/sources", {
      method: "POST",
      body: JSON.stringify(VALID_BODY),
    });
    expect(invalid.res.status).toBe(422);
    expect(invalid.res.headers.get("Cache-Control")).toBe("no-store");
    expect(invalid.body).toMatchObject({
      error: "inspiration.validation_failed",
      ctx: { fields: ["name:name_required"] },
    });
  });

  it("非法 JSON 400；Zod 形态错误 422；不调用服务层", async () => {
    const badJson = await request("/api/admin/inspirations/sources", {
      method: "POST",
      body: "{not json",
    });
    expect(badJson.res.status).toBe(400);
    expect(badJson.body.error).toBe("common.invalid_json");

    const badShape = await request("/api/admin/inspirations/sources", {
      method: "POST",
      body: JSON.stringify({ ...VALID_BODY, enabled: "yes" }),
    });
    expect(badShape.res.status).toBe(422);
    expect(badShape.body.error).toBe("common.invalid_request");
    expect(mocks.createSource).not.toHaveBeenCalled();
  });

  it("PATCH 校验路径 id；成功透传 id 与请求体", async () => {
    const ok = await request("/api/admin/inspirations/sources/src_1", {
      method: "PATCH",
      body: JSON.stringify(VALID_BODY),
    });
    expect(ok.res.status).toBe(200);
    expect(ok.res.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.updateSource).toHaveBeenCalledWith(CTX, "src_1", VALID_BODY);

    const tooLong = await request(`/api/admin/inspirations/sources/${"s".repeat(65)}`, {
      method: "PATCH",
      body: JSON.stringify(VALID_BODY),
    });
    expect(tooLong.res.status).toBe(422);
    expect(tooLong.body.error).toBe("common.invalid_request");
    expect(mocks.updateSource).toHaveBeenCalledTimes(1);

    mocks.updateSource.mockRejectedValueOnce(new AdminError(404, "inspiration.source_not_found"));
    const missing = await request("/api/admin/inspirations/sources/src_missing", {
      method: "PATCH",
      body: JSON.stringify(VALID_BODY),
    });
    expect(missing.res.status).toBe(404);
    expect(missing.body.error).toBe("inspiration.source_not_found");
  });

  it("DELETE 返回删除计数；不存在映射 404", async () => {
    const ok = await request("/api/admin/inspirations/sources/src_1", { method: "DELETE" });
    expect(ok.res.status).toBe(200);
    expect(ok.res.headers.get("Cache-Control")).toBe("no-store");
    expect(ok.body).toMatchObject({
      code: 200,
      data: { id: "src_1", removedEntries: 2 },
    });

    mocks.deleteSource.mockRejectedValueOnce(new AdminError(404, "inspiration.source_not_found"));
    const missing = await request("/api/admin/inspirations/sources/src_missing", { method: "DELETE" });
    expect(missing.res.status).toBe(404);
    expect(missing.body.error).toBe("inspiration.source_not_found");
  });

  it("POST sync 返回 202；409 source_busy 与 404 正确映射", async () => {
    const ok = await request("/api/admin/inspirations/sources/src_1/sync", { method: "POST" });
    expect(ok.res.status).toBe(202);
    expect(ok.res.headers.get("Cache-Control")).toBe("no-store");
    expect(ok.body).toMatchObject({ code: 200, data: { runId: "run_1" } });
    expect(mocks.startSync).toHaveBeenCalledWith(CTX, "src_1");

    mocks.startSync.mockRejectedValueOnce(new AdminError(409, "inspiration.source_busy"));
    const busy = await request("/api/admin/inspirations/sources/src_1/sync", { method: "POST" });
    expect(busy.res.status).toBe(409);
    expect(busy.body.error).toBe("inspiration.source_busy");
  });

  it("POST test-fetch：透传操作者 / IP，429 限频 ctx，未知字段被剥离", async () => {
    const ok = await request("/api/admin/inspirations/sources/test-fetch", {
      method: "POST",
      body: JSON.stringify({ ...VALID_BODY, extra: "ignored" }),
    });
    expect(ok.res.status).toBe(200);
    expect(ok.res.headers.get("Cache-Control")).toBe("no-store");
    expect(ok.body).toMatchObject({ code: 200 });
    expect(mocks.testFetch).toHaveBeenCalledWith(CTX, VALID_BODY);

    mocks.testFetch.mockRejectedValueOnce(
      new AdminError(429, "inspiration.test_fetch_rate_limited", { retryAfterSeconds: 42 }),
    );
    const limited = await request("/api/admin/inspirations/sources/test-fetch", {
      method: "POST",
      body: JSON.stringify(VALID_BODY),
    });
    expect(limited.res.status).toBe(429);
    expect(limited.body).toMatchObject({
      error: "inspiration.test_fetch_rate_limited",
      ctx: { retryAfterSeconds: 42 },
    });
  });

  it("扩展来源配置 pageUrl / readmeUrls 透传服务层并剥离未知字段", async () => {
    const haohaoxueBody = {
      ...VALID_BODY,
      kind: "haohaoxue_prompts",
      config: { pageUrl: "https://www.haohaoxue.com/prompts/", extra: "ignored" },
    };
    await request("/api/admin/inspirations/sources/test-fetch", {
      method: "POST",
      body: JSON.stringify(haohaoxueBody),
    });
    expect(mocks.testFetch).toHaveBeenLastCalledWith(CTX, {
      ...VALID_BODY,
      kind: "haohaoxue_prompts",
      config: { pageUrl: "https://www.haohaoxue.com/prompts/" },
    });

    const youmindBody = {
      ...VALID_BODY,
      kind: "youmind_readmes",
      config: {
        readmeUrls: ["https://raw.example/a/README_zh.md", "https://raw.example/b/README_zh.md"],
        extra: "ignored",
      },
    };
    await request("/api/admin/inspirations/sources", {
      method: "POST",
      body: JSON.stringify(youmindBody),
    });
    expect(mocks.createSource).toHaveBeenLastCalledWith(CTX, {
      ...VALID_BODY,
      kind: "youmind_readmes",
      config: {
        readmeUrls: ["https://raw.example/a/README_zh.md", "https://raw.example/b/README_zh.md"],
      },
    });
  });
});

describe("运行记录与条目视图查询", () => {
  it("GET runs 使用默认分页并校验非法参数", async () => {
    const ok = await request("/api/admin/inspirations/sources/src_1/runs");
    expect(ok.res.status).toBe(200);
    expect(ok.res.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.listRuns).toHaveBeenCalledWith("src_1", { page: 1, pageSize: 20 });

    await request("/api/admin/inspirations/sources/src_1/runs?page=2&pageSize=50");
    expect(mocks.listRuns).toHaveBeenLastCalledWith("src_1", { page: 2, pageSize: 50 });

    expect((await request("/api/admin/inspirations/sources/src_1/runs?page=0")).res.status).toBe(422);
    expect((await request("/api/admin/inspirations/sources/src_1/runs?pageSize=101")).res.status).toBe(422);

    mocks.listRuns.mockRejectedValueOnce(new AdminError(404, "inspiration.source_not_found"));
    const missing = await request("/api/admin/inspirations/sources/src_missing/runs");
    expect(missing.res.status).toBe(404);
  });

  it("GET entries 解析 source/mode/coverStatus 筛选并校验枚举", async () => {
    const ok = await request(
      "/api/admin/inspirations/entries?source=src_1&mode=video&coverStatus=failed&page=2&pageSize=10",
    );
    expect(ok.res.status).toBe(200);
    expect(ok.res.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.listEntries).toHaveBeenCalledWith({
      page: 2,
      pageSize: 10,
      source: "src_1",
      mode: "video",
      coverStatus: "failed",
    });

    await request("/api/admin/inspirations/entries");
    expect(mocks.listEntries).toHaveBeenLastCalledWith({ page: 1, pageSize: 20 });

    expect((await request("/api/admin/inspirations/entries?mode=audio")).res.status).toBe(422);
    expect((await request("/api/admin/inspirations/entries?coverStatus=unknown")).res.status).toBe(422);
    expect((await request("/api/admin/inspirations/entries?page=abc")).res.status).toBe(422);
  });
});
