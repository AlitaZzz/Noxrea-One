/**
 * 管理后台 HTTP 路由（specs/platform/admin-console.md）：鉴权透传、查询 / 路径参数 /
 * 请求体校验、服务层 AdminError 到 failCode 的映射、成功 envelope 与操作者 / IP 透传。
 * 业务规则由服务层真实库测试覆盖，这里只锁定传输层契约。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getOverview: vi.fn(),
  listAuditLogs: vi.fn(),
  getAuditLog: vi.fn(),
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
  listPromptTemplates: vi.fn(),
  createPromptTemplate: vi.fn(),
  updatePromptTemplate: vi.fn(),
  deletePromptTemplate: vi.fn(),
  createPromptTemplateGroup: vi.fn(),
  updatePromptTemplateGroup: vi.fn(),
  deletePromptTemplateGroup: vi.fn(),
  listFeaturePrompts: vi.fn(),
  updateFeaturePrompt: vi.fn(),
  getConnInfo: vi.fn(),
}));

vi.mock("@server/http/middleware/admin-auth", () => ({
  requireAdmin: mocks.requireAdmin,
}));
vi.mock("@server/services/admin/overview", () => ({
  getAdminOverview: mocks.getOverview,
}));
vi.mock("@server/services/admin/audit-log-viewer", () => ({
  listAdminAuditLogs: mocks.listAuditLogs,
  getAdminAuditLog: mocks.getAuditLog,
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
vi.mock("@server/services/admin/prompt-templates", () => ({
  listAdminPromptTemplates: mocks.listPromptTemplates,
  createAdminPromptTemplate: mocks.createPromptTemplate,
  updateAdminPromptTemplate: mocks.updatePromptTemplate,
  deleteAdminPromptTemplate: mocks.deletePromptTemplate,
  createAdminPromptTemplateGroup: mocks.createPromptTemplateGroup,
  updateAdminPromptTemplateGroup: mocks.updatePromptTemplateGroup,
  deleteAdminPromptTemplateGroup: mocks.deletePromptTemplateGroup,
  listAdminFeaturePrompts: mocks.listFeaturePrompts,
  updateAdminFeaturePrompt: mocks.updateFeaturePrompt,
}));
vi.mock("@hono/node-server/conninfo", () => ({
  getConnInfo: mocks.getConnInfo,
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());

import { router } from "@server/http/routes/admin";
import { AdminError } from "@server/services/admin/errors";
import { resetTestSettings } from "../../helpers/settings";

const OPERATOR = { id: "01900000-0000-7000-8000-000000000007", username: "root" };
const TARGET_ID = "01900000-0000-7000-8000-000000000005";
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
  mocks.listAuditLogs.mockResolvedValue({ items: [], total: 0 });
  mocks.getAuditLog.mockResolvedValue({ id: 1, marker: "audit-log" });
  mocks.getHealth.mockResolvedValue({ generatedAt: "2026-12-17T08:00:00.000Z", marker: "health" });
  mocks.getStorage.mockResolvedValue({ generatedAt: "2026-12-17T08:00:00.000Z", marker: "storage" });
  mocks.listUsers.mockResolvedValue({ items: [], total: 0 });
  mocks.getUserDetail.mockResolvedValue({ id: TARGET_ID, username: "target" });
  mocks.setActive.mockResolvedValue({ id: TARGET_ID, isActive: false });
  mocks.setRole.mockResolvedValue({ id: TARGET_ID, role: "admin" });
  mocks.setQuota.mockResolvedValue({ id: TARGET_ID, quotaOverrideBytes: 100 });
  mocks.revokeSessions.mockResolvedValue({ id: TARGET_ID });
  mocks.listSettings.mockResolvedValue({ items: [], hotCount: 54, restartCount: 9 });
  mocks.saveSettings.mockResolvedValue({ saved: ["worker.max_concurrency"], restartRequired: false });
  mocks.listTasks.mockResolvedValue({ items: [], total: 0 });
  mocks.getTaskSummary.mockResolvedValue({
    generatedAt: "2026-12-17T08:00:00.000Z",
    total: 0,
    byStatus: { pending: 0, processing: 0, completed: 0, failed: 0, cancelled: 0 },
    failureCodes: [],
  });
  mocks.getTaskDetail.mockResolvedValue({
    id: "task-1",
    marker: "task",
    upstreamRequests: [
      { attemptIndex: 0, method: "POST", url: "https://up.test/v1/images/generations", body: { size: "2048x1152" } },
    ],
  });
  mocks.listPromptTemplates.mockResolvedValue({ groups: [], templates: [] });
  mocks.createPromptTemplate.mockResolvedValue({ template: { id: "custom" } });
  mocks.updatePromptTemplate.mockResolvedValue({ template: { id: "reverse" } });
  mocks.deletePromptTemplate.mockResolvedValue({ id: "custom" });
  mocks.createPromptTemplateGroup.mockResolvedValue({ group: { id: "grp_1" } });
  mocks.updatePromptTemplateGroup.mockResolvedValue({ group: { id: "view" } });
  mocks.deletePromptTemplateGroup.mockResolvedValue({ id: "grp_1" });
  mocks.listFeaturePrompts.mockResolvedValue({ prompts: [] });
  mocks.updateFeaturePrompt.mockResolvedValue({ prompt: { id: "lighting" } });
});

describe("管理后台路由鉴权", () => {
  it.each([
    ["GET", "/api/admin/overview"],
    ["GET", "/api/admin/audit-logs"],
    ["GET", "/api/admin/audit-logs/1"],
    ["GET", "/api/admin/health"],
    ["GET", "/api/admin/storage"],
    ["GET", "/api/admin/users"],
    ["GET", "/api/admin/users/01900000-0000-7000-8000-000000000005"],
    ["PUT", "/api/admin/users/01900000-0000-7000-8000-000000000005/active"],
    ["PUT", "/api/admin/users/01900000-0000-7000-8000-000000000005/role"],
    ["PUT", "/api/admin/users/01900000-0000-7000-8000-000000000005/quota"],
    ["POST", "/api/admin/users/01900000-0000-7000-8000-000000000005/revoke-sessions"],
    ["GET", "/api/admin/settings"],
    ["PUT", "/api/admin/settings"],
    ["GET", "/api/admin/tasks"],
    ["GET", "/api/admin/tasks/summary"],
    ["GET", "/api/admin/tasks/task-1"],
    ["GET", "/api/admin/prompt-templates"],
    ["POST", "/api/admin/prompt-templates"],
    ["PUT", "/api/admin/prompt-templates/reverse"],
    ["DELETE", "/api/admin/prompt-templates/reverse"],
    ["POST", "/api/admin/prompt-template-groups"],
    ["PUT", "/api/admin/prompt-template-groups/view"],
    ["DELETE", "/api/admin/prompt-template-groups/view"],
    ["GET", "/api/admin/prompt-feature-prompts"],
    ["PUT", "/api/admin/prompt-feature-prompts/lighting"],
  ])("%s %s：requireAdmin 返回错误时原样返回，不调用服务层", async (method, path) => {
    const denied = new Response(JSON.stringify({ error: "admin.forbidden" }), { status: 403 });
    mocks.requireAdmin.mockResolvedValue({ error: denied });

    const { res, body } = await request(path, method === "GET" ? undefined : { method, body: "{}" });

    expect(res.status).toBe(403);
    expect(body).toEqual({ error: "admin.forbidden" });
    expect(mocks.getOverview).not.toHaveBeenCalled();
    expect(mocks.listAuditLogs).not.toHaveBeenCalled();
    expect(mocks.getAuditLog).not.toHaveBeenCalled();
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
    expect(mocks.listPromptTemplates).not.toHaveBeenCalled();
    expect(mocks.createPromptTemplate).not.toHaveBeenCalled();
    expect(mocks.updatePromptTemplate).not.toHaveBeenCalled();
    expect(mocks.deletePromptTemplate).not.toHaveBeenCalled();
    expect(mocks.createPromptTemplateGroup).not.toHaveBeenCalled();
    expect(mocks.updatePromptTemplateGroup).not.toHaveBeenCalled();
    expect(mocks.deletePromptTemplateGroup).not.toHaveBeenCalled();
    expect(mocks.listFeaturePrompts).not.toHaveBeenCalled();
    expect(mocks.updateFeaturePrompt).not.toHaveBeenCalled();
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

    // 空串 range 与其他列表接口一致按未提供处理，回落默认值 7
    const empty = await request("/api/admin/overview?range=");
    expect(empty.res.status).toBe(200);
    expect(mocks.getOverview).toHaveBeenLastCalledWith(7);
  });

  it("非法 range → 422 common.invalid_request，不调用服务层", async () => {
    const { res, body } = await request("/api/admin/overview?range=15");

    expect(res.status).toBe(422);
    expect(body).toEqual({ error: "common.invalid_request" });
    expect(mocks.getOverview).not.toHaveBeenCalled();
  });
});

describe("审计日志只读路由", () => {
  it("列表参数透传、空串按未提供处理并返回 ok envelope", async () => {
    const { res, body } = await request(
      "/api/admin/audit-logs?page=2&pageSize=10&action=user.disable&targetType=user&targetId=42&from=2026-12-19T00%3A00%3A00Z&to=2026-12-20T00%3A00%3A00Z&search=alice",
    );

    expect(res.status).toBe(200);
    expect(mocks.listAuditLogs).toHaveBeenCalledWith({
      page: 2,
      pageSize: 10,
      action: "user.disable",
      targetType: "user",
      targetId: "42",
      from: "2026-12-19T00:00:00Z",
      to: "2026-12-20T00:00:00Z",
      search: "alice",
    });
    expect(body).toEqual({ code: 200, data: { items: [], total: 0 }, msg: "success" });
    expect(res.headers.get("cache-control")).toBe("no-store");

    await request("/api/admin/audit-logs?action=&targetType=&search=");
    expect(mocks.listAuditLogs).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 20,
    });
  });

  it("非法查询参数 → 422 common.invalid_request，不调用服务层", async () => {
    for (const path of [
      "/api/admin/audit-logs?action=unknown.action",
      "/api/admin/audit-logs?targetType=unknown",
      "/api/admin/audit-logs?from=not-a-date",
      "/api/admin/audit-logs?from=2026-02-30T00:00:00Z",
      "/api/admin/audit-logs?to=2026-12-19T24:00:00Z",
      "/api/admin/audit-logs?page=0",
      "/api/admin/audit-logs?action=user.disable&action=user.enable",
      "/api/admin/audit-logs?page=1&page=2",
      "/api/admin/audit-logs?action[]=user.disable",
      "/api/admin/audit-logs?action[]=user.disable&action[]=user.enable",
      "/api/admin/audit-logs?action=a&action[]=b",
    ]) {
      const { res, body } = await request(path);
      expect(res.status, path).toBe(422);
      expect(body).toEqual({ error: "common.invalid_request" });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.listAuditLogs).not.toHaveBeenCalled();
  });

  it("详情 id 必须为正整数；服务层 AdminError 映射为 failCode", async () => {
    const invalid = await request("/api/admin/audit-logs/abc");
    expect(invalid.res.status).toBe(422);
    expect(invalid.body).toEqual({ error: "common.invalid_request" });

    mocks.getAuditLog.mockRejectedValueOnce(new AdminError(404, "admin.audit_log_not_found"));
    const missing = await request("/api/admin/audit-logs/99999");
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "admin.audit_log_not_found" });
    expect(missing.res.headers.get("cache-control")).toBe("no-store");
    expect(mocks.getAuditLog).toHaveBeenCalledWith(99999);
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
    `search=${"a".repeat(101)}`,
    "page=1&page=2",
  ])(
    "非法列表查询（%s）→ 422 common.invalid_request",
    async (query) => {
      const { res, body } = await request(`/api/admin/users?${query}`);
      expect(res.status).toBe(422);
      expect(body).toEqual({ error: "common.invalid_request" });
      expect(mocks.listUsers).not.toHaveBeenCalled();
    },
  );

  it("详情路径 id 必须为规范 UUID", async () => {
    const ok = await request("/api/admin/users/01900000-0000-7000-8000-00000000002a");
    expect(ok.res.status).toBe(200);
    expect(mocks.getUserDetail).toHaveBeenCalledWith("01900000-0000-7000-8000-00000000002a");
    expect(ok.body).toEqual({ code: 200, data: { id: TARGET_ID, username: "target" }, msg: "success" });

    for (const bad of ["abc", "5", "0", "-1", "1.5", "2147483648"]) {
      const { res, body } = await request(`/api/admin/users/${bad}`);
      expect(res.status, bad).toBe(422);
      expect(body).toEqual({ error: "common.invalid_request" });
    }
    expect(mocks.getUserDetail).toHaveBeenCalledTimes(1);
  });

  it("AdminError 映射为 failCode 状态码与 error / ctx", async () => {
    mocks.getUserDetail.mockRejectedValue(new AdminError(404, "admin.user_not_found"));
    const notFound = await request("/api/admin/users/01900000-0000-7000-8000-000000000005");
    expect(notFound.res.status).toBe(404);
    expect(notFound.body).toEqual({ error: "admin.user_not_found" });

    mocks.getUserDetail.mockRejectedValue(
      new AdminError(422, "admin.quota_invalid", { max: 123 }),
    );
    const withCtx = await request("/api/admin/users/01900000-0000-7000-8000-000000000005");
    expect(withCtx.res.status).toBe(422);
    expect(withCtx.body).toEqual({ error: "admin.quota_invalid", ctx: { max: 123 } });
  });
});

describe("用户写操作路由", () => {
  it("PUT active：透传 operatorId / targetId / active / ip", async () => {
    const { res } = await request("/api/admin/users/01900000-0000-7000-8000-000000000005/active", {
      method: "PUT",
      body: JSON.stringify({ active: false }),
    });

    expect(res.status).toBe(200);
    expect(mocks.setActive).toHaveBeenCalledWith({
      operatorId: OPERATOR.id,
      targetId: TARGET_ID,
      active: false,
      ip: IP,
    });
  });

  it("PUT role：透传 role；schema 校验拒绝非法值", async () => {
    await request("/api/admin/users/01900000-0000-7000-8000-000000000005/role", {
      method: "PUT",
      body: JSON.stringify({ role: "admin" }),
    });
    expect(mocks.setRole).toHaveBeenCalledWith({
      operatorId: OPERATOR.id,
      targetId: TARGET_ID,
      role: "admin",
      ip: IP,
    });

    const bad = await request("/api/admin/users/01900000-0000-7000-8000-000000000005/role", {
      method: "PUT",
      body: JSON.stringify({ role: "owner" }),
    });
    expect(bad.res.status).toBe(422);
    expect(bad.body).toEqual({ error: "common.invalid_request" });
    expect(mocks.setRole).toHaveBeenCalledTimes(1);
  });

  it("PUT quota：接受数字与 null；拒绝非数字传输形态；服务层 422 ctx 透传", async () => {
    await request("/api/admin/users/01900000-0000-7000-8000-000000000005/quota", {
      method: "PUT",
      body: JSON.stringify({ quotaMb: 100 }),
    });
    expect(mocks.setQuota).toHaveBeenLastCalledWith({
      operatorId: OPERATOR.id,
      targetId: TARGET_ID,
      quotaMb: 100,
      ip: IP,
    });

    await request("/api/admin/users/01900000-0000-7000-8000-000000000005/quota", {
      method: "PUT",
      body: JSON.stringify({ quotaMb: null }),
    });
    expect(mocks.setQuota).toHaveBeenLastCalledWith({
      operatorId: OPERATOR.id,
      targetId: TARGET_ID,
      quotaMb: null,
      ip: IP,
    });

    const bad = await request("/api/admin/users/01900000-0000-7000-8000-000000000005/quota", {
      method: "PUT",
      body: JSON.stringify({ quotaMb: "100" }),
    });
    expect(bad.res.status).toBe(422);
    expect(bad.body).toEqual({ error: "common.invalid_request" });
    expect(mocks.setQuota).toHaveBeenCalledTimes(2);

    mocks.setQuota.mockRejectedValueOnce(
      new AdminError(422, "admin.quota_invalid", { max: 8589934591 }),
    );
    const rejected = await request("/api/admin/users/01900000-0000-7000-8000-000000000005/quota", {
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
    const { res } = await request("/api/admin/users/01900000-0000-7000-8000-000000000005/revoke-sessions", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mocks.revokeSessions).toHaveBeenCalledWith({
      operatorId: OPERATOR.id,
      targetId: TARGET_ID,
      ip: IP,
    });
  });

  it("请求体不是合法 JSON → 400 common.invalid_json；形态不符 → 422", async () => {
    const malformed = await request("/api/admin/users/01900000-0000-7000-8000-000000000005/active", {
      method: "PUT",
      body: "{not-json",
    });
    expect(malformed.res.status).toBe(400);
    expect(malformed.body).toEqual({ error: "common.invalid_json" });

    const wrongShape = await request("/api/admin/users/01900000-0000-7000-8000-000000000005/active", {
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
      new AdminError(422, "admin.settings_invalid", { keys: ["worker.max_concurrency"] }),
    );
    const invalid = await request("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({ changes: { "worker.max_concurrency": "0" } }),
    });
    expect(invalid.res.status).toBe(422);
    expect(invalid.body).toEqual({
      error: "admin.settings_invalid",
      ctx: { keys: ["worker.max_concurrency"] },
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
      data: { items: [], total: 0 },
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
    "page=1&page=2",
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
    expect(ok.res.headers.get("cache-control")).toBe("no-store");
    expect(ok.body).toEqual({
      code: 200,
      data: {
        id: "task-1",
        marker: "task",
        upstreamRequests: [
          { attemptIndex: 0, method: "POST", url: "https://up.test/v1/images/generations", body: { size: "2048x1152" } },
        ],
      },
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

describe("提示词模板/分组/功能提示词路由", () => {
  const editableTemplate = {
    group: "view",
    label: { zh: "自定义模板", en: "Custom" },
    description: { zh: "说明", en: "Description" },
    iconKey: "wand",
    position: 30,
    placements: ["image-preset-menu"],
    template: "Body line",
  };
  const groupBody = {
    label: { zh: "自定义分组", en: "Custom Group" },
    column: 2,
    order: 5,
  };

  it("GET prompt-templates 返回 ok envelope", async () => {
    const { res, body } = await request("/api/admin/prompt-templates");
    expect(res.status).toBe(200);
    expect(mocks.listPromptTemplates).toHaveBeenCalledTimes(1);
    expect(body).toEqual({ code: 200, data: { groups: [], templates: [] }, msg: "success" });
  });

  it("POST prompt-templates：归一投放/去空白并忽略未知字段，透传 operatorId/ip", async () => {
    const { res, body } = await request("/api/admin/prompt-templates", {
      method: "POST",
      body: JSON.stringify({
        ...editableTemplate,
        id: "customOne",
        outputType: "image",
        label: { zh: "  自定义模板  ", en: "  Custom  " },
        description: { zh: "  说明  ", en: " Description " },
        placements: ["image-node-toolbar", "image-preset-menu", "image-node-toolbar"],
        template: "  keep\nline breaks  ",
        isBuiltin: true,
      }),
    });

    expect(res.status).toBe(200);
    expect(mocks.createPromptTemplate).toHaveBeenCalledWith(
      { operatorId: OPERATOR.id, ip: IP },
      {
        ...editableTemplate,
        outputType: "image",
        label: { zh: "自定义模板", en: "Custom" },
        description: { zh: "说明", en: "Description" },
        placements: ["image-preset-menu", "image-node-toolbar"],
        template: "  keep\nline breaks  ",
      },
    );
    const calledInput = mocks.createPromptTemplate.mock.calls[0][1];
    expect(calledInput).not.toHaveProperty("id");
    expect(calledInput).not.toHaveProperty("isBuiltin");
    expect(body).toEqual({
      code: 200,
      data: { template: { id: "custom" } },
      msg: "success",
    });
  });

  it.each([
    ["非法 JSON", "["],
    ["缺字段", JSON.stringify({})],
    ["未知 outputType", JSON.stringify({ ...editableTemplate, outputType: "audio" })],
    ["未知图标", JSON.stringify({ ...editableTemplate, outputType: "image", iconKey: "nope" })],
    ["position 为负数", JSON.stringify({ ...editableTemplate, outputType: "image", position: -1 })],
    [
      "position 非整数",
      JSON.stringify({ ...editableTemplate, outputType: "image", position: 1.5 }),
    ],
    [
      "position 超过上界",
      JSON.stringify({ ...editableTemplate, outputType: "image", position: 2_147_483_648 }),
    ],
    ["空白正文", JSON.stringify({ ...editableTemplate, outputType: "image", template: "   " })],
    ["空名称", JSON.stringify({ ...editableTemplate, outputType: "image", label: { zh: " ", en: "x" } })],
    ["空分组", JSON.stringify({ ...editableTemplate, outputType: "image", group: "" })],
    ["未知入口", JSON.stringify({ ...editableTemplate, outputType: "image", placements: ["unknown"] })],
    ["菜单投放缺分组", JSON.stringify({ ...editableTemplate, outputType: "image", group: null })],
    ["菜单投放缺位置", JSON.stringify({ ...editableTemplate, outputType: "image", position: null })],
    [
      "无预设菜单投放却带分组与位置",
      JSON.stringify({ ...editableTemplate, outputType: "image", placements: ["image-node-toolbar"] }),
    ],
    [
      "无预设菜单投放仅带位置",
      JSON.stringify({ ...editableTemplate, outputType: "image", placements: [], group: null }),
    ],
  ])("POST prompt-templates 校验失败（%s）不调用服务层", async (_label, body) => {
    const { res, body: response } = await request("/api/admin/prompt-templates", {
      method: "POST",
      body,
    });
    const expectedStatus = body === "[" ? 400 : 422;
    const expectedError = body === "[" ? "common.invalid_json" : "common.invalid_request";
    expect(res.status).toBe(expectedStatus);
    expect(response).toEqual({ error: expectedError });
    expect(mocks.createPromptTemplate).not.toHaveBeenCalled();
  });

  it("POST prompt-templates 接受 video 产物与视频投放位置", async () => {
    const { res } = await request("/api/admin/prompt-templates", {
      method: "POST",
      body: JSON.stringify({
        ...editableTemplate,
        id: "customVideo",
        outputType: "video",
        placements: ["video-node-toolbar", "video-preset-menu", "video-node-toolbar"],
      }),
    });

    expect(res.status).toBe(200);
    expect(mocks.createPromptTemplate).toHaveBeenCalledWith(
      { operatorId: OPERATOR.id, ip: IP },
      {
        ...editableTemplate,
        outputType: "video",
        placements: ["video-preset-menu", "video-node-toolbar"],
      },
    );
  });

  it("POST prompt-templates 接受 position=0（插入目标分组首位）", async () => {
    const { res } = await request("/api/admin/prompt-templates", {
      method: "POST",
      body: JSON.stringify({ ...editableTemplate, outputType: "image", position: 0 }),
    });
    expect(res.status).toBe(200);
    expect(mocks.createPromptTemplate).toHaveBeenCalledWith(
      { operatorId: OPERATOR.id, ip: IP },
      { ...editableTemplate, outputType: "image", position: 0 },
    );
  });

  it("POST prompt-templates 产物类型不限制投放：文本可放预设菜单、视频/图片可放工具栏", async () => {
    const cases = [
      { ...editableTemplate, outputType: "text", placements: ["image-preset-menu"] },
      {
        ...editableTemplate,
        outputType: "video",
        group: null,
        position: null,
        placements: ["image-node-toolbar"],
      },
      {
        ...editableTemplate,
        outputType: "image",
        group: null,
        position: null,
        placements: ["video-node-toolbar"],
      },
    ];
    for (const testCase of cases) {
      mocks.createPromptTemplate.mockClear();
      const { res } = await request("/api/admin/prompt-templates", {
        method: "POST",
        body: JSON.stringify(testCase),
      });
      expect(res.status).toBe(200);
      expect(mocks.createPromptTemplate).toHaveBeenCalledWith(
        { operatorId: OPERATOR.id, ip: IP },
        testCase,
      );
    }
  });

  it("PUT prompt-templates/:id：只传递可编辑字段，id 参数透传并映射 AdminError", async () => {
    const { res } = await request("/api/admin/prompt-templates/reverse", {
      method: "PUT",
      body: JSON.stringify({
        ...editableTemplate,
        id: "hacked",
        outputType: "text",
        isBuiltin: false,
      }),
    });
    expect(res.status).toBe(200);
    expect(mocks.updatePromptTemplate).toHaveBeenCalledWith(
      { operatorId: OPERATOR.id, ip: IP },
      "reverse",
      editableTemplate,
    );

    mocks.updatePromptTemplate.mockRejectedValueOnce(
      new AdminError(404, "admin.prompt_template_not_found"),
    );
    const missing = await request("/api/admin/prompt-templates/missing", {
      method: "PUT",
      body: JSON.stringify(editableTemplate),
    });
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "admin.prompt_template_not_found" });
  });

  it("POST prompt-templates 服务层非法分组映射为 422 错误码", async () => {
    mocks.createPromptTemplate.mockRejectedValueOnce(
      new AdminError(422, "common.invalid_request"),
    );
    const { res, body } = await request("/api/admin/prompt-templates", {
      method: "POST",
      body: JSON.stringify({ ...editableTemplate, outputType: "image" }),
    });
    expect(res.status).toBe(422);
    expect(body).toEqual({ error: "common.invalid_request" });
  });

  it("DELETE prompt-templates/:id：透传 ctx/id 并映射内置保护错误", async () => {
    const deleted = await request("/api/admin/prompt-templates/custom", { method: "DELETE" });
    expect(deleted.res.status).toBe(200);
    expect(mocks.deletePromptTemplate).toHaveBeenCalledWith(
      { operatorId: OPERATOR.id, ip: IP },
      "custom",
    );
    expect(deleted.body).toEqual({ code: 200, data: { id: "custom" }, msg: "success" });

    mocks.deletePromptTemplate.mockRejectedValueOnce(
      new AdminError(409, "admin.prompt_template_builtin_protected"),
    );
    const builtin = await request("/api/admin/prompt-templates/reverse", { method: "DELETE" });
    expect(builtin.res.status).toBe(409);
    expect(builtin.body).toEqual({ error: "admin.prompt_template_builtin_protected" });
  });

  it("分组创建/更新校验与透传，删除映射错误码", async () => {
    const created = await request("/api/admin/prompt-template-groups", {
      method: "POST",
      body: JSON.stringify({ ...groupBody, label: { zh: "  自定义分组  ", en: " Custom Group " }, id: "hack", isBuiltin: true }),
    });
    expect(created.res.status).toBe(200);
    expect(mocks.createPromptTemplateGroup).toHaveBeenCalledWith(
      { operatorId: OPERATOR.id, ip: IP },
      groupBody,
    );
    expect(created.body).toEqual({ code: 200, data: { group: { id: "grp_1" } }, msg: "success" });

    const updated = await request("/api/admin/prompt-template-groups/view", {
      method: "PUT",
      body: JSON.stringify(groupBody),
    });
    expect(updated.res.status).toBe(200);
    expect(mocks.updatePromptTemplateGroup).toHaveBeenCalledWith(
      { operatorId: OPERATOR.id, ip: IP },
      "view",
      groupBody,
    );

    for (const invalid of [
      { ...groupBody, column: 0 },
      { ...groupBody, order: 0 },
      { ...groupBody, column: 2_147_483_648 },
      { ...groupBody, order: 2_147_483_648 },
      { ...groupBody, label: { zh: "x", en: " " } },
    ]) {
      const response = await request("/api/admin/prompt-template-groups", {
        method: "POST",
        body: JSON.stringify(invalid),
      });
      expect(response.res.status).toBe(422);
      expect(response.body).toEqual({ error: "common.invalid_request" });
    }
    const malformed = await request("/api/admin/prompt-template-groups/view", {
      method: "PUT",
      body: "[",
    });
    expect(malformed.res.status).toBe(400);
    expect(malformed.body).toEqual({ error: "common.invalid_json" });
    expect(mocks.createPromptTemplateGroup).toHaveBeenCalledTimes(1);
    expect(mocks.updatePromptTemplateGroup).toHaveBeenCalledTimes(1);

    const deleted = await request("/api/admin/prompt-template-groups/grp_1", { method: "DELETE" });
    expect(deleted.res.status).toBe(200);
    expect(deleted.body).toEqual({ code: 200, data: { id: "grp_1" }, msg: "success" });

    mocks.deletePromptTemplateGroup.mockRejectedValueOnce(
      new AdminError(409, "admin.prompt_template_group_in_use"),
    );
    const inUse = await request("/api/admin/prompt-template-groups/grp_1", { method: "DELETE" });
    expect(inUse.res.status).toBe(409);
    expect(inUse.body).toEqual({ error: "admin.prompt_template_group_in_use" });
  });

  it("功能提示词列表与更新：仅接受 template，映射 404/422 错误", async () => {
    const list = await request("/api/admin/prompt-feature-prompts");
    expect(list.res.status).toBe(200);
    expect(mocks.listFeaturePrompts).toHaveBeenCalledTimes(1);
    expect(list.body).toEqual({ code: 200, data: { prompts: [] }, msg: "success" });

    const updated = await request("/api/admin/prompt-feature-prompts/lighting", {
      method: "PUT",
      body: JSON.stringify({
        template: "Light {{direction}}",
        id: "hack",
        name: "hack",
        required: [],
      }),
    });
    expect(updated.res.status).toBe(200);
    expect(mocks.updateFeaturePrompt).toHaveBeenCalledWith(
      { operatorId: OPERATOR.id, ip: IP },
      "lighting",
      { template: "Light {{direction}}" },
    );

    for (const invalid of [{}, { template: "   " }, { template: 42 }]) {
      const response = await request("/api/admin/prompt-feature-prompts/lighting", {
        method: "PUT",
        body: JSON.stringify(invalid),
      });
      expect(response.res.status).toBe(422);
      expect(response.body).toEqual({ error: "common.invalid_request" });
    }
    expect(mocks.updateFeaturePrompt).toHaveBeenCalledTimes(1);

    mocks.updateFeaturePrompt.mockRejectedValueOnce(
      new AdminError(404, "admin.prompt_feature_prompt_not_found"),
    );
    const missing = await request("/api/admin/prompt-feature-prompts/unknown", {
      method: "PUT",
      body: JSON.stringify({ template: "Body" }),
    });
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "admin.prompt_feature_prompt_not_found" });

    mocks.updateFeaturePrompt.mockRejectedValueOnce(
      new AdminError(422, "common.invalid_request"),
    );
    const semantic = await request("/api/admin/prompt-feature-prompts/lighting", {
      method: "PUT",
      body: JSON.stringify({ template: "Missing placeholders" }),
    });
    expect(semantic.res.status).toBe(422);
    expect(semantic.body).toEqual({ error: "common.invalid_request" });
  });
});
