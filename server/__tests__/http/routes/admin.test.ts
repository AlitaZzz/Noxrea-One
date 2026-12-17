/**
 * 管理后台 HTTP 路由（specs/platform/admin-console.md）：鉴权透传、查询 / 路径参数 /
 * 请求体校验、服务层 AdminError 到 failCode 的映射、成功 envelope 与操作者 / IP 透传。
 * 业务规则由服务层真实库测试覆盖，这里只锁定传输层契约。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getOverview: vi.fn(),
  getHealth: vi.fn(),
  getStorage: vi.fn(),
  listUsers: vi.fn(),
  getUserDetail: vi.fn(),
  setActive: vi.fn(),
  setRole: vi.fn(),
  setQuota: vi.fn(),
  revokeSessions: vi.fn(),
  listSettings: vi.fn(),
  saveSettings: vi.fn(),
  listTasks: vi.fn(),
  getTaskSummary: vi.fn(),
  getTaskDetail: vi.fn(),
  getConnInfo: vi.fn(),
}));

vi.mock("@server/http/middleware/admin-auth", () => ({
  requireAdmin: mocks.requireAdmin,
}));
vi.mock("@server/services/admin/overview", () => ({
  getAdminOverview: mocks.getOverview,
}));
vi.mock("@server/services/admin/health", () => ({
  getAdminHealth: mocks.getHealth,
}));
vi.mock("@server/services/admin/storage", () => ({
  getAdminStorage: mocks.getStorage,
}));
vi.mock("@server/services/admin/users", () => ({
  listAdminUsers: mocks.listUsers,
  getAdminUserDetail: mocks.getUserDetail,
  setAdminUserActive: mocks.setActive,
  setAdminUserRole: mocks.setRole,
  setAdminUserQuota: mocks.setQuota,
  revokeAdminUserSessions: mocks.revokeSessions,
}));
vi.mock("@server/services/admin/settings", () => ({
  listAdminSettings: mocks.listSettings,
  saveAdminSettings: mocks.saveSettings,
}));
vi.mock("@server/services/admin/tasks", () => ({
  listAdminTasks: mocks.listTasks,
  getAdminTaskSummary: mocks.getTaskSummary,
  getAdminTaskDetail: mocks.getTaskDetail,
}));
vi.mock("@hono/node-server/conninfo", () => ({
  getConnInfo: mocks.getConnInfo,
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());

import { router } from "@server/http/routes/admin";
import { AdminError } from "@server/services/admin/errors";
import { resetTestSettings } from "../../helpers/settings";

const OPERATOR = { id: 7, username: "root" };
const IP = "203.0.113.10";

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
  mocks.getOverview.mockResolvedValue({ rangeDays: 7, marker: "overview" });
  mocks.getHealth.mockResolvedValue({ generatedAt: "2026-12-17T08:00:00.000Z", marker: "health" });
  mocks.getStorage.mockResolvedValue({ generatedAt: "2026-12-17T08:00:00.000Z", marker: "storage" });
  mocks.listUsers.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20, globalQuotaMb: 0 });
  mocks.getUserDetail.mockResolvedValue({ id: 5, username: "target" });
  mocks.setActive.mockResolvedValue({ id: 5, isActive: false });
  mocks.setRole.mockResolvedValue({ id: 5, role: "admin" });
  mocks.setQuota.mockResolvedValue({ id: 5, quotaOverrideBytes: 100 });
  mocks.revokeSessions.mockResolvedValue({ id: 5 });
  mocks.listSettings.mockResolvedValue({ items: [], hotCount: 54, restartCount: 9 });
  mocks.saveSettings.mockResolvedValue({ saved: ["worker.max_concurrency"], restartRequired: false });
  mocks.listTasks.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  mocks.getTaskSummary.mockResolvedValue({
    generatedAt: "2026-12-17T08:00:00.000Z",
    total: 0,
    byStatus: { pending: 0, processing: 0, completed: 0, failed: 0, cancelled: 0 },
    failureCodes: [],
  });
  mocks.getTaskDetail.mockResolvedValue({ id: "task-1", marker: "task" });
});

describe("管理后台路由鉴权", () => {
  it.each([
    ["GET", "/api/admin/overview"],
    ["GET", "/api/admin/health"],
    ["GET", "/api/admin/storage"],
    ["GET", "/api/admin/users"],
    ["GET", "/api/admin/users/5"],
    ["PUT", "/api/admin/users/5/active"],
    ["PUT", "/api/admin/users/5/role"],
    ["PUT", "/api/admin/users/5/quota"],
    ["POST", "/api/admin/users/5/revoke-sessions"],
    ["GET", "/api/admin/settings"],
    ["PUT", "/api/admin/settings"],
    ["GET", "/api/admin/tasks"],
    ["GET", "/api/admin/tasks/summary"],
    ["GET", "/api/admin/tasks/task-1"],
  ])("%s %s：requireAdmin 返回错误时原样返回，不调用服务层", async (method, path) => {
    const denied = new Response(JSON.stringify({ error: "admin.forbidden" }), { status: 403 });
    mocks.requireAdmin.mockResolvedValue({ error: denied });

    const { res, body } = await request(path, method === "GET" ? undefined : { method, body: "{}" });

    expect(res.status).toBe(403);
    expect(body).toEqual({ error: "admin.forbidden" });
    expect(mocks.getOverview).not.toHaveBeenCalled();
    expect(mocks.getHealth).not.toHaveBeenCalled();
    expect(mocks.getStorage).not.toHaveBeenCalled();
    expect(mocks.listUsers).not.toHaveBeenCalled();
    expect(mocks.getUserDetail).not.toHaveBeenCalled();
    expect(mocks.setActive).not.toHaveBeenCalled();
    expect(mocks.setRole).not.toHaveBeenCalled();
    expect(mocks.setQuota).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.listSettings).not.toHaveBeenCalled();
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(mocks.listTasks).not.toHaveBeenCalled();
    expect(mocks.getTaskSummary).not.toHaveBeenCalled();
    expect(mocks.getTaskDetail).not.toHaveBeenCalled();
  });
});

describe("概览路由", () => {
  it("缺省 range=7；range=30；成功返回 ok envelope", async () => {
    const first = await request("/api/admin/overview");
    expect(first.res.status).toBe(200);
    expect(mocks.getOverview).toHaveBeenLastCalledWith(7);
    expect(first.body).toEqual({
      code: 200,
      data: { rangeDays: 7, marker: "overview" },
      msg: "success",
    });

    const second = await request("/api/admin/overview?range=30");
    expect(second.res.status).toBe(200);
    expect(mocks.getOverview).toHaveBeenLastCalledWith(30);
  });

  it("非法 range → 422 common.invalid_request，不调用服务层", async () => {
    const { res, body } = await request("/api/admin/overview?range=15");

    expect(res.status).toBe(422);
    expect(body).toEqual({ error: "common.invalid_request" });
    expect(mocks.getOverview).not.toHaveBeenCalled();
  });
});

describe("系统健康路由", () => {
  it("GET health 返回 ok envelope 并仅调用服务层一次", async () => {
    const { res, body } = await request("/api/admin/health");

    expect(res.status).toBe(200);
    expect(mocks.getHealth).toHaveBeenCalledTimes(1);
    expect(body).toEqual({
      code: 200,
      data: { generatedAt: "2026-12-17T08:00:00.000Z", marker: "health" },
      msg: "success",
    });
  });
});

describe("存储与文件只读路由", () => {
  it("GET storage 返回 ok envelope 并仅调用服务层一次（仅只读 GET）", async () => {
    const { res, body } = await request("/api/admin/storage");

    expect(res.status).toBe(200);
    expect(mocks.getStorage).toHaveBeenCalledTimes(1);
    expect(body).toEqual({
      code: 200,
      data: { generatedAt: "2026-12-17T08:00:00.000Z", marker: "storage" },
      msg: "success",
    });
  });
});

describe("用户列表与详情路由", () => {
  it("列表筛选参数透传与缺省值", async () => {
    await request(
      "/api/admin/users?page=2&pageSize=10&search=ali&role=admin&status=active",
    );
    expect(mocks.listUsers).toHaveBeenLastCalledWith({
      page: 2,
      pageSize: 10,
      search: "ali",
      role: "admin",
      status: "active",
    });

    await request("/api/admin/users");
    expect(mocks.listUsers).toHaveBeenLastCalledWith({ page: 1, pageSize: 20 });
  });

  it.each([
    "page=0",
    "page=1e20",
    "pageSize=0",
    "pageSize=101",
    "role=owner",
    "status=deleted",
  ])(
    "非法列表查询（%s）→ 422 common.invalid_request",
    async (query) => {
      const { res, body } = await request(`/api/admin/users?${query}`);
      expect(res.status).toBe(422);
      expect(body).toEqual({ error: "common.invalid_request" });
      expect(mocks.listUsers).not.toHaveBeenCalled();
    },
  );

  it("详情路径 id 必须为正整数（PostgreSQL int 范围）", async () => {
    const ok = await request("/api/admin/users/42");
    expect(ok.res.status).toBe(200);
    expect(mocks.getUserDetail).toHaveBeenCalledWith(42);
    expect(ok.body).toEqual({ code: 200, data: { id: 5, username: "target" }, msg: "success" });

    for (const bad of ["abc", "0", "-1", "1.5", "2147483648"]) {
      const { res, body } = await request(`/api/admin/users/${bad}`);
      expect(res.status, bad).toBe(422);
      expect(body).toEqual({ error: "common.invalid_request" });
    }
    expect(mocks.getUserDetail).toHaveBeenCalledTimes(1);
  });

  it("AdminError 映射为 failCode 状态码与 error / ctx", async () => {
    mocks.getUserDetail.mockRejectedValue(new AdminError(404, "admin.user_not_found"));
    const notFound = await request("/api/admin/users/5");
    expect(notFound.res.status).toBe(404);
    expect(notFound.body).toEqual({ error: "admin.user_not_found" });

    mocks.getUserDetail.mockRejectedValue(
      new AdminError(422, "admin.quota_invalid", { max: 123 }),
    );
    const withCtx = await request("/api/admin/users/5");
    expect(withCtx.res.status).toBe(422);
    expect(withCtx.body).toEqual({ error: "admin.quota_invalid", ctx: { max: 123 } });
  });
});

describe("用户写操作路由", () => {
  it("PUT active：透传 operatorId / targetId / active / ip", async () => {
    const { res } = await request("/api/admin/users/5/active", {
      method: "PUT",
      body: JSON.stringify({ active: false }),
    });

    expect(res.status).toBe(200);
    expect(mocks.setActive).toHaveBeenCalledWith({
      operatorId: OPERATOR.id,
      targetId: 5,
      active: false,
      ip: IP,
    });
  });

  it("PUT role：透传 role；schema 校验拒绝非法值", async () => {
    await request("/api/admin/users/5/role", {
      method: "PUT",
      body: JSON.stringify({ role: "admin" }),
    });
    expect(mocks.setRole).toHaveBeenCalledWith({
      operatorId: OPERATOR.id,
      targetId: 5,
      role: "admin",
      ip: IP,
    });

    const bad = await request("/api/admin/users/5/role", {
      method: "PUT",
      body: JSON.stringify({ role: "owner" }),
    });
    expect(bad.res.status).toBe(422);
    expect(bad.body).toEqual({ error: "common.invalid_request" });
    expect(mocks.setRole).toHaveBeenCalledTimes(1);
  });

  it("PUT quota：接受数字与 null；拒绝非数字传输形态；服务层 422 ctx 透传", async () => {
    await request("/api/admin/users/5/quota", {
      method: "PUT",
      body: JSON.stringify({ quotaMb: 100 }),
    });
    expect(mocks.setQuota).toHaveBeenLastCalledWith({
      operatorId: OPERATOR.id,
      targetId: 5,
      quotaMb: 100,
      ip: IP,
    });

    await request("/api/admin/users/5/quota", {
      method: "PUT",
      body: JSON.stringify({ quotaMb: null }),
    });
    expect(mocks.setQuota).toHaveBeenLastCalledWith({
      operatorId: OPERATOR.id,
      targetId: 5,
      quotaMb: null,
      ip: IP,
    });

    const bad = await request("/api/admin/users/5/quota", {
      method: "PUT",
      body: JSON.stringify({ quotaMb: "100" }),
    });
    expect(bad.res.status).toBe(422);
    expect(bad.body).toEqual({ error: "common.invalid_request" });
    expect(mocks.setQuota).toHaveBeenCalledTimes(2);

    mocks.setQuota.mockRejectedValueOnce(
      new AdminError(422, "admin.quota_invalid", { max: 8589934591 }),
    );
    const rejected = await request("/api/admin/users/5/quota", {
      method: "PUT",
      body: JSON.stringify({ quotaMb: -1 }),
    });
    expect(rejected.res.status).toBe(422);
    expect(rejected.body).toEqual({
      error: "admin.quota_invalid",
      ctx: { max: 8589934591 },
    });
  });

  it("POST revoke-sessions：无请求体，透传 operatorId / targetId / ip", async () => {
    const { res } = await request("/api/admin/users/5/revoke-sessions", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mocks.revokeSessions).toHaveBeenCalledWith({
      operatorId: OPERATOR.id,
      targetId: 5,
      ip: IP,
    });
  });

  it("请求体不是合法 JSON → 400 common.invalid_json；形态不符 → 422", async () => {
    const malformed = await request("/api/admin/users/5/active", {
      method: "PUT",
      body: "{not-json",
    });
    expect(malformed.res.status).toBe(400);
    expect(malformed.body).toEqual({ error: "common.invalid_json" });

    const wrongShape = await request("/api/admin/users/5/active", {
      method: "PUT",
      body: JSON.stringify({ active: "no" }),
    });
    expect(wrongShape.res.status).toBe(422);
    expect(wrongShape.body).toEqual({ error: "common.invalid_request" });
    expect(mocks.setActive).not.toHaveBeenCalled();
  });
});

describe("系统设置路由", () => {
  it("GET settings 返回 ok envelope（含密钥原值）并禁止缓存", async () => {
    mocks.listSettings.mockResolvedValueOnce({
      items: [
        {
          key: "network.outbound_proxy_url",
          value: "http://user:secret@proxy",
          configured: true,
          default: "",
          apply: "restart",
          secret: true,
          kind: "text",
        },
      ],
      hotCount: 54,
      restartCount: 9,
    });
    const { res, body } = await request("/api/admin/settings");

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      code: 200,
      data: {
        items: [
          {
            key: "network.outbound_proxy_url",
            value: "http://user:secret@proxy",
            configured: true,
            default: "",
            apply: "restart",
            secret: true,
            kind: "text",
          },
        ],
        hotCount: 54,
        restartCount: 9,
      },
      msg: "success",
    });
    expect(mocks.listSettings).toHaveBeenCalledTimes(1);
  });

  it("PUT settings：透传 operatorId / changes / ip 并返回保存结果", async () => {
    const { res, body } = await request("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({ changes: { "worker.max_concurrency": "4" } }),
    });

    expect(res.status).toBe(200);
    expect(mocks.saveSettings).toHaveBeenCalledWith({
      operatorId: OPERATOR.id,
      changes: { "worker.max_concurrency": "4" },
      ip: IP,
    });
    expect(body).toEqual({
      code: 200,
      data: { saved: ["worker.max_concurrency"], restartRequired: false },
      msg: "success",
    });
  });

  it("PUT settings：请求体校验失败 400 / 422；服务层 AdminError 透传 ctx", async () => {
    const malformed = await request("/api/admin/settings", { method: "PUT", body: "[" });
    expect(malformed.res.status).toBe(400);
    expect(malformed.body).toEqual({ error: "common.invalid_json" });

    const missing = await request("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({}),
    });
    expect(missing.res.status).toBe(422);
    expect(missing.body).toEqual({ error: "common.invalid_request" });

    const nonString = await request("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({ changes: { "worker.max_concurrency": 4 } }),
    });
    expect(nonString.res.status).toBe(422);
    expect(nonString.body).toEqual({ error: "common.invalid_request" });
    expect(mocks.saveSettings).not.toHaveBeenCalled();

    mocks.saveSettings.mockRejectedValueOnce(
      new AdminError(422, "admin.settings_invalid", { keys: "worker.max_concurrency" }),
    );
    const invalid = await request("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({ changes: { "worker.max_concurrency": "0" } }),
    });
    expect(invalid.res.status).toBe(422);
    expect(invalid.body).toEqual({
      error: "admin.settings_invalid",
      ctx: { keys: "worker.max_concurrency" },
    });
  });
});

describe("生成任务只读路由", () => {
  it("GET tasks：筛选参数透传与缺省值", async () => {
    const first = await request("/api/admin/tasks");
    expect(first.res.status).toBe(200);
    expect(mocks.listTasks).toHaveBeenLastCalledWith({ page: 1, pageSize: 20, range: "all" });
    expect(first.body).toEqual({
      code: 200,
      data: { items: [], total: 0, page: 1, pageSize: 20 },
      msg: "success",
    });

    await request(
      "/api/admin/tasks?page=2&pageSize=10&search=%20ali%20&status=failed&type=video&range=7",
    );
    expect(mocks.listTasks).toHaveBeenLastCalledWith({
      page: 2,
      pageSize: 10,
      search: "ali",
      status: "failed",
      type: "video",
      range: "7",
    });
  });

  it.each([
    "page=0",
    "page=1e20",
    "pageSize=0",
    "pageSize=101",
    "status=deleted",
    "type=audio",
    "range=15",
    `search=${"a".repeat(101)}`,
  ])("GET tasks 非法查询（%s）→ 422 common.invalid_request", async (query) => {
    const { res, body } = await request(`/api/admin/tasks?${query}`);
    expect(res.status).toBe(422);
    expect(body).toEqual({ error: "common.invalid_request" });
    expect(mocks.listTasks).not.toHaveBeenCalled();
  });

  it("GET tasks/summary：优先于 :id 匹配，参数透传且不接受 status", async () => {
    const first = await request("/api/admin/tasks/summary");
    expect(first.res.status).toBe(200);
    expect(mocks.getTaskSummary).toHaveBeenLastCalledWith({ range: "all" });
    expect(mocks.getTaskDetail).not.toHaveBeenCalled();
    expect(first.body).toEqual({
      code: 200,
      data: {
        generatedAt: "2026-12-17T08:00:00.000Z",
        total: 0,
        byStatus: { pending: 0, processing: 0, completed: 0, failed: 0, cancelled: 0 },
        failureCodes: [],
      },
      msg: "success",
    });

    await request("/api/admin/tasks/summary?search=flux&type=image&range=today&status=failed");
    expect(mocks.getTaskSummary).toHaveBeenLastCalledWith({
      search: "flux",
      type: "image",
      range: "today",
    });

    for (const query of ["type=audio", "range=15", `search=${"a".repeat(101)}`]) {
      const { res, body } = await request(`/api/admin/tasks/summary?${query}`);
      expect(res.status, query).toBe(422);
      expect(body).toEqual({ error: "common.invalid_request" });
    }
    expect(mocks.getTaskSummary).toHaveBeenCalledTimes(2);
  });

  it("GET tasks/:id：id 去空白后 1–128 字符，其余 422", async () => {
    const ok = await request("/api/admin/tasks/task-1");
    expect(ok.res.status).toBe(200);
    expect(mocks.getTaskDetail).toHaveBeenLastCalledWith("task-1");
    expect(ok.body).toEqual({
      code: 200,
      data: { id: "task-1", marker: "task" },
      msg: "success",
    });

    await request(`/api/admin/tasks/${encodeURIComponent("  padded-id  ")}`);
    expect(mocks.getTaskDetail).toHaveBeenLastCalledWith("padded-id");

    const maxLength = "x".repeat(128);
    await request(`/api/admin/tasks/${maxLength}`);
    expect(mocks.getTaskDetail).toHaveBeenLastCalledWith(maxLength);

    for (const bad of ["%20%20", "x".repeat(129)]) {
      const { res, body } = await request(`/api/admin/tasks/${bad}`);
      expect(res.status, bad).toBe(422);
      expect(body).toEqual({ error: "common.invalid_request" });
    }
    expect(mocks.getTaskDetail).toHaveBeenCalledTimes(3);
  });

  it("GET tasks/:id：服务层 AdminError 映射为 failCode 状态码", async () => {
    mocks.getTaskDetail.mockRejectedValueOnce(new AdminError(404, "admin.task_not_found"));
    const { res, body } = await request("/api/admin/tasks/missing-task");

    expect(res.status).toBe(404);
    expect(body).toEqual({ error: "admin.task_not_found" });
  });
});
