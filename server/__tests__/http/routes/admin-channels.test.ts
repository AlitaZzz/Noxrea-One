/**
 * 管理后台渠道与模型 HTTP 路由（specs/platform/admin-channels-models.md 规则 9）：
 * 鉴权透传、路径 id / 请求体校验、未知字段剥离、服务层 AdminError 到 failCode 的映射、
 * 成功 envelope、no-store 响应头与操作者 / IP 透传。业务规则由服务层真实库测试覆盖。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getSnapshot: vi.fn(),
  createChannel: vi.fn(),
  updateChannel: vi.fn(),
  deleteChannel: vi.fn(),
  refreshCatalog: vi.fn(),
  applyCatalogSelection: vi.fn(),
  updateChannelModel: vi.fn(),
  deleteChannelModel: vi.fn(),
  createPublicModel: vi.fn(),
  updatePublicModel: vi.fn(),
  deletePublicModel: vi.fn(),
  getConnInfo: vi.fn(),
}));

vi.mock("@server/http/middleware/admin-auth", () => ({
  requireAdmin: mocks.requireAdmin,
}));
vi.mock("@server/services/admin/channels", () => ({
  getAdminChannelsSnapshot: mocks.getSnapshot,
  createAdminChannel: mocks.createChannel,
  updateAdminChannel: mocks.updateChannel,
  deleteAdminChannel: mocks.deleteChannel,
  refreshAdminChannelCatalog: mocks.refreshCatalog,
  applyAdminChannelCatalogSelection: mocks.applyCatalogSelection,
  updateAdminChannelModel: mocks.updateChannelModel,
  deleteAdminChannelModel: mocks.deleteChannelModel,
  createAdminPublicModel: mocks.createPublicModel,
  updateAdminPublicModel: mocks.updatePublicModel,
  deleteAdminPublicModel: mocks.deletePublicModel,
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
const CTX = { operatorId: OPERATOR.id, ip: IP };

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

const channelModelBody = {
  upstreamModelKey: "gpt-image-1",
  capability: "image",
  protocol: "openai-image",
  enabled: true,
  paramSchema: { version: 1, fields: [] },
  executionConfig: {
    version: 1,
    endpoints: {},
    mappings: [],
    constants: {},
    refDelivery: { image: "inherit", video: "inherit", audio: "inherit" },
  },
};

const publicModelBody = {
  name: "GPT Image",
  capability: "image",
  enabled: true,
  description: "desc",
  options: [
    {
      id: "opt_1",
      name: "API Mark",
      description: "",
      tags: ["fast"],
      sortOrder: 1,
      enabled: true,
      routes: [{ id: "rt_1", channelModelId: "cm_1", priority: 1, weight: 100, enabled: true }],
    },
  ],
};

const ROUTES: Array<[string, string, string | undefined]> = [
  ["GET", "/api/admin/channels/snapshot", undefined],
  ["POST", "/api/admin/channels", JSON.stringify({ name: "A", baseUrl: "https://a.example", apiKey: "sk-1" })],
  [
    "PUT",
    "/api/admin/channels/ch_1",
    JSON.stringify({ name: "A", baseUrl: "https://a.example", enabled: true, proxyUrl: "", headers: [] }),
  ],
  ["DELETE", "/api/admin/channels/ch_1", undefined],
  ["POST", "/api/admin/channels/ch_1/catalog/refresh", undefined],
  [
    "PUT",
    "/api/admin/channels/ch_1/catalog-selection",
    JSON.stringify({ add: [], remove: [] }),
  ],
  ["PUT", "/api/admin/channel-models/cm_1", JSON.stringify(channelModelBody)],
  ["DELETE", "/api/admin/channel-models/cm_1", undefined],
  [
    "POST",
    "/api/admin/public-models",
    JSON.stringify({ code: "gpt-image", name: "GPT Image", capability: "image" }),
  ],
  ["PUT", "/api/admin/public-models/mdl_1", JSON.stringify(publicModelBody)],
  ["DELETE", "/api/admin/public-models/mdl_1", undefined],
];

beforeEach(() => {
  vi.clearAllMocks();
  resetTestSettings();
  mocks.getConnInfo.mockReturnValue({ remote: { address: IP } });
  mocks.requireAdmin.mockResolvedValue({ user: OPERATOR });
  mocks.getSnapshot.mockResolvedValue({ channels: [], channelModels: [], publicModels: [] });
  mocks.createChannel.mockResolvedValue({ channel: { id: "ch_1" } });
  mocks.updateChannel.mockResolvedValue({ channel: { id: "ch_1" } });
  mocks.deleteChannel.mockResolvedValue({ id: "ch_1" });
  mocks.refreshCatalog.mockResolvedValue({ catalog: [], catalogSyncedAt: "2026-12-20T00:00:00.000Z" });
  mocks.applyCatalogSelection.mockResolvedValue({ added: [], removedIds: [] });
  mocks.updateChannelModel.mockResolvedValue({ channelModel: { id: "cm_1" } });
  mocks.deleteChannelModel.mockResolvedValue({ id: "cm_1" });
  mocks.createPublicModel.mockResolvedValue({ publicModel: { id: "mdl_1" } });
  mocks.updatePublicModel.mockResolvedValue({ publicModel: { id: "mdl_1" } });
  mocks.deletePublicModel.mockResolvedValue({ id: "mdl_1" });
});

describe("渠道与模型路由鉴权", () => {
  it.each(ROUTES)("%s %s：requireAdmin 返回错误时原样返回，不调用服务层", async (method, path, body) => {
    const denied = new Response(JSON.stringify({ error: "admin.forbidden" }), {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
    mocks.requireAdmin.mockResolvedValue({ error: denied });

    const { res, body: payload } = await request(path, method === "GET" ? undefined : { method, body });

    expect(res.status).toBe(403);
    expect(payload).toEqual({ error: "admin.forbidden" });
    expect(mocks.getSnapshot).not.toHaveBeenCalled();
    expect(mocks.createChannel).not.toHaveBeenCalled();
    expect(mocks.updateChannel).not.toHaveBeenCalled();
    expect(mocks.deleteChannel).not.toHaveBeenCalled();
    expect(mocks.refreshCatalog).not.toHaveBeenCalled();
    expect(mocks.applyCatalogSelection).not.toHaveBeenCalled();
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
    expect(mocks.deleteChannelModel).not.toHaveBeenCalled();
    expect(mocks.createPublicModel).not.toHaveBeenCalled();
    expect(mocks.updatePublicModel).not.toHaveBeenCalled();
    expect(mocks.deletePublicModel).not.toHaveBeenCalled();
  });

  it("全部成功响应带 Cache-Control: no-store", async () => {
    for (const [method, path, body] of ROUTES) {
      const { res } = await request(path, method === "GET" ? undefined : { method, body });
      expect(res.status, `${method} ${path}`).toBe(200);
      expect(res.headers.get("cache-control"), `${method} ${path}`).toBe("no-store");
    }
  });
});

describe("快照路由", () => {
  it("GET channels/snapshot 返回 ok envelope", async () => {
    const { res, body } = await request("/api/admin/channels/snapshot");
    expect(res.status).toBe(200);
    expect(mocks.getSnapshot).toHaveBeenCalledTimes(1);
    expect(body).toEqual({
      code: 200,
      data: { channels: [], channelModels: [], publicModels: [] },
      msg: "success",
    });
  });
});

describe("路径 id 校验", () => {
  it("id 超过 64 字符 → 422 common.invalid_request，不调用服务层", async () => {
    const tooLong = "a".repeat(65);
    const cases: Array<[string, string, string | undefined]> = [
      [
        "PUT",
        `/api/admin/channels/${tooLong}`,
        JSON.stringify({ name: "A", baseUrl: "https://a.example", enabled: true, proxyUrl: "", headers: [] }),
      ],
      ["DELETE", `/api/admin/channels/${tooLong}`, undefined],
      ["POST", `/api/admin/channels/${tooLong}/catalog/refresh`, undefined],
      ["PUT", `/api/admin/channels/${tooLong}/catalog-selection`, JSON.stringify({ add: [], remove: [] })],
      ["PUT", `/api/admin/channel-models/${tooLong}`, JSON.stringify(channelModelBody)],
      ["DELETE", `/api/admin/channel-models/${tooLong}`, undefined],
      ["PUT", `/api/admin/public-models/${tooLong}`, JSON.stringify(publicModelBody)],
      ["DELETE", `/api/admin/public-models/${tooLong}`, undefined],
    ];
    for (const [method, path, body] of cases) {
      const { res, body: payload } = await request(path, { method, body });
      expect(res.status, `${method} ${path}`).toBe(422);
      expect(payload, `${method} ${path}`).toEqual({ error: "common.invalid_request" });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.updateChannel).not.toHaveBeenCalled();
    expect(mocks.deleteChannel).not.toHaveBeenCalled();
    expect(mocks.refreshCatalog).not.toHaveBeenCalled();
    expect(mocks.applyCatalogSelection).not.toHaveBeenCalled();
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
    expect(mocks.deleteChannelModel).not.toHaveBeenCalled();
    expect(mocks.updatePublicModel).not.toHaveBeenCalled();
    expect(mocks.deletePublicModel).not.toHaveBeenCalled();
  });

  it("id 长度恰为 64 可通过校验并透传", async () => {
    const id = "b".repeat(64);
    const { res } = await request(`/api/admin/channel-models/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(mocks.deleteChannelModel).toHaveBeenCalledWith(CTX, id);
  });

  it("id 去空白后透传", async () => {
    const { res } = await request("/api/admin/public-models/%20mdl_1%20", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(mocks.deletePublicModel).toHaveBeenCalledWith(CTX, "mdl_1");
  });
});

describe("渠道路由", () => {
  it("POST channels：剥离未知字段并透传 ctx 与请求体", async () => {
    const { res, body } = await request("/api/admin/channels", {
      method: "POST",
      body: JSON.stringify({
        name: "API Mark",
        baseUrl: "https://api.example",
        apiKey: "sk-secret",
        enabled: false,
        proxyUrl: "http://127.0.0.1:7890",
        headers: [{ name: "X-Trace", value: "1" }],
        id: "forged",
        catalog: [{ key: "x", capability: "text" }],
      }),
    });
    expect(res.status).toBe(200);
    expect(mocks.createChannel).toHaveBeenCalledWith(CTX, {
      name: "API Mark",
      baseUrl: "https://api.example",
      apiKey: "sk-secret",
      enabled: false,
      proxyUrl: "http://127.0.0.1:7890",
      headers: [{ name: "X-Trace", value: "1" }],
    });
    const sent = mocks.createChannel.mock.calls[0][1];
    expect(sent).not.toHaveProperty("id");
    expect(sent).not.toHaveProperty("catalog");
    expect(body).toEqual({ code: 200, data: { channel: { id: "ch_1" } }, msg: "success" });
  });

  it("POST channels：仅必填字段、错误码映射", async () => {
    const minimal = await request("/api/admin/channels", {
      method: "POST",
      body: JSON.stringify({ name: "A", baseUrl: "https://a.example", apiKey: "k" }),
    });
    expect(minimal.res.status).toBe(200);
    expect(mocks.createChannel.mock.calls[0][1]).toEqual({ name: "A", baseUrl: "https://a.example", apiKey: "k" });

    mocks.createChannel.mockRejectedValueOnce(new AdminError(422, "common.invalid_request"));
    const rejected = await request("/api/admin/channels", {
      method: "POST",
      body: JSON.stringify({ name: "", baseUrl: "not-a-url", apiKey: "k" }),
    });
    expect(rejected.res.status).toBe(422);
    expect(rejected.body).toEqual({ error: "common.invalid_request" });
    expect(rejected.res.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["非法 JSON", "["],
    ["缺 name", JSON.stringify({ baseUrl: "https://a.example", apiKey: "k" })],
    ["name 非字符串", JSON.stringify({ name: 1, baseUrl: "https://a.example", apiKey: "k" })],
    ["enabled 非布尔", JSON.stringify({ name: "A", baseUrl: "https://a.example", apiKey: "k", enabled: "yes" })],
    [
      "headers 项缺 value",
      JSON.stringify({ name: "A", baseUrl: "https://a.example", apiKey: "k", headers: [{ name: "X" }] }),
    ],
    ["body 缺失", undefined],
  ])("POST channels 校验失败（%s）", async (_label, body) => {
    const { res, body: payload } = await request("/api/admin/channels", { method: "POST", body });
    const expectedStatus = body === undefined || body === "[" ? 400 : 422;
    const expectedError = body === undefined || body === "[" ? "common.invalid_json" : "common.invalid_request";
    expect(res.status).toBe(expectedStatus);
    expect(payload).toEqual({ error: expectedError });
    expect(mocks.createChannel).not.toHaveBeenCalled();
  });

  it("PUT channels/:id：apiKey 可缺省，透传 id 并映射 404", async () => {
    const { res } = await request("/api/admin/channels/ch_9", {
      method: "PUT",
      body: JSON.stringify({
        name: "A",
        baseUrl: "https://a.example",
        enabled: true,
        proxyUrl: "",
        headers: [],
        unknownField: 1,
      }),
    });
    expect(res.status).toBe(200);
    expect(mocks.updateChannel).toHaveBeenCalledWith(CTX, "ch_9", {
      name: "A",
      baseUrl: "https://a.example",
      enabled: true,
      proxyUrl: "",
      headers: [],
    });
    expect(mocks.updateChannel.mock.calls[0][2]).not.toHaveProperty("unknownField");

    mocks.updateChannel.mockRejectedValueOnce(new AdminError(404, "admin.channel_not_found"));
    const missing = await request("/api/admin/channels/missing", {
      method: "PUT",
      body: JSON.stringify({ name: "A", baseUrl: "https://a.example", enabled: true, proxyUrl: "", headers: [] }),
    });
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "admin.channel_not_found" });
  });

  it("PUT channels/:id：缺 headers / proxyUrl / enabled → 422，不调用服务层", async () => {
    const { res, body } = await request("/api/admin/channels/ch_1", {
      method: "PUT",
      body: JSON.stringify({ name: "A", baseUrl: "https://a.example" }),
    });
    expect(res.status).toBe(422);
    expect(body).toEqual({ error: "common.invalid_request" });
    expect(mocks.updateChannel).not.toHaveBeenCalled();
  });

  it("DELETE channels/:id：映射 404 / 409", async () => {
    const ok = await request("/api/admin/channels/ch_1", { method: "DELETE" });
    expect(ok.res.status).toBe(200);
    expect(mocks.deleteChannel).toHaveBeenCalledWith(CTX, "ch_1");
    expect(ok.body).toEqual({ code: 200, data: { id: "ch_1" }, msg: "success" });

    mocks.deleteChannel.mockRejectedValueOnce(new AdminError(404, "admin.channel_not_found"));
    const missing = await request("/api/admin/channels/missing", { method: "DELETE" });
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "admin.channel_not_found" });

    mocks.deleteChannel.mockRejectedValueOnce(new AdminError(409, "admin.channel_in_use"));
    const inUse = await request("/api/admin/channels/ch_1", { method: "DELETE" });
    expect(inUse.res.status).toBe(409);
    expect(inUse.body).toEqual({ error: "admin.channel_in_use" });
  });
});

describe("目录刷新与选择路由", () => {
  it("POST channels/:id/catalog/refresh：返回 catalog 与 catalogSyncedAt，映射 404 / 502", async () => {
    const ok = await request("/api/admin/channels/ch_1/catalog/refresh", { method: "POST" });
    expect(ok.res.status).toBe(200);
    expect(mocks.refreshCatalog).toHaveBeenCalledWith("ch_1");
    expect(ok.body).toEqual({
      code: 200,
      data: { catalog: [], catalogSyncedAt: "2026-12-20T00:00:00.000Z" },
      msg: "success",
    });

    mocks.refreshCatalog.mockRejectedValueOnce(new AdminError(404, "admin.channel_not_found"));
    const missing = await request("/api/admin/channels/missing/catalog/refresh", { method: "POST" });
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "admin.channel_not_found" });

    mocks.refreshCatalog.mockRejectedValueOnce(new AdminError(502, "admin.channel_catalog_failed"));
    const failed = await request("/api/admin/channels/ch_1/catalog/refresh", { method: "POST" });
    expect(failed.res.status).toBe(502);
    expect(failed.body).toEqual({ error: "admin.channel_catalog_failed" });
  });

  it("PUT channels/:id/catalog-selection：透传 protocols/add/remove，剥离未知字段", async () => {
    const { res, body } = await request("/api/admin/channels/ch_1/catalog-selection", {
      method: "PUT",
      body: JSON.stringify({
        protocols: { image: "ark-image", text: "openai-chat" },
        add: [{ key: "model-a", capability: "image", extra: true }],
        remove: ["cm_old"],
        injected: "x",
      }),
    });
    expect(res.status).toBe(200);
    expect(mocks.applyCatalogSelection).toHaveBeenCalledWith(CTX, "ch_1", {
      protocols: { image: "ark-image", text: "openai-chat" },
      add: [{ key: "model-a", capability: "image" }],
      remove: ["cm_old"],
    });
    expect(body).toEqual({ code: 200, data: { added: [], removedIds: [] }, msg: "success" });
  });

  it.each([
    ["非法 JSON", "{"],
    ["缺 add", JSON.stringify({ remove: [] })],
    ["capability 非法", JSON.stringify({ add: [{ key: "k", capability: "audio" }], remove: [] })],
    ["remove 非字符串", JSON.stringify({ add: [], remove: [1] })],
    ["protocols 值非字符串", JSON.stringify({ protocols: { image: 1 }, add: [], remove: [] })],
  ])("PUT channels/:id/catalog-selection 校验失败（%s）", async (_label, body) => {
    const { res, body: payload } = await request("/api/admin/channels/ch_1/catalog-selection", {
      method: "PUT",
      body,
    });
    const expectedStatus = body === "{" ? 400 : 422;
    const expectedError = body === "{" ? "common.invalid_json" : "common.invalid_request";
    expect(res.status).toBe(expectedStatus);
    expect(payload).toEqual({ error: expectedError });
    expect(mocks.applyCatalogSelection).not.toHaveBeenCalled();
  });

  it("PUT channels/:id/catalog-selection：映射 404 channel / 404 channel_model / 409 in_use", async () => {
    const body = JSON.stringify({ add: [], remove: ["cm_1"] });
    mocks.applyCatalogSelection.mockRejectedValueOnce(new AdminError(404, "admin.channel_not_found"));
    const noChannel = await request("/api/admin/channels/missing/catalog-selection", { method: "PUT", body });
    expect(noChannel.res.status).toBe(404);
    expect(noChannel.body).toEqual({ error: "admin.channel_not_found" });

    mocks.applyCatalogSelection.mockRejectedValueOnce(new AdminError(404, "admin.channel_model_not_found"));
    const noModel = await request("/api/admin/channels/ch_1/catalog-selection", { method: "PUT", body });
    expect(noModel.res.status).toBe(404);
    expect(noModel.body).toEqual({ error: "admin.channel_model_not_found" });

    mocks.applyCatalogSelection.mockRejectedValueOnce(new AdminError(409, "admin.channel_model_in_use"));
    const inUse = await request("/api/admin/channels/ch_1/catalog-selection", { method: "PUT", body });
    expect(inUse.res.status).toBe(409);
    expect(inUse.body).toEqual({ error: "admin.channel_model_in_use" });
  });
});

describe("渠道模型路由", () => {
  it("PUT channel-models/:id：透传完整对象并剥离未知字段", async () => {
    const { res, body } = await request("/api/admin/channel-models/cm_7", {
      method: "PUT",
      body: JSON.stringify({
        ...channelModelBody,
        videoModes: null,
        paramSchema: { version: 1, fields: [{ key: "ratio", label: "比例", type: "select", options: ["1:1"], default: "1:1" }] },
        forged: true,
      }),
    });
    expect(res.status).toBe(200);
    expect(mocks.updateChannelModel).toHaveBeenCalledWith(CTX, "cm_7", {
      ...channelModelBody,
      videoModes: null,
      paramSchema: {
        version: 1,
        fields: [{ key: "ratio", label: "比例", type: "select", options: ["1:1"], default: "1:1" }],
      },
    });
    const sent = mocks.updateChannelModel.mock.calls[0][2];
    expect(sent).not.toHaveProperty("forged");
    expect(body).toEqual({ code: 200, data: { channelModel: { id: "cm_1" } }, msg: "success" });
  });

  it.each([
    ["非法 JSON", "{"],
    ["缺 upstreamModelKey", JSON.stringify({ ...channelModelBody, upstreamModelKey: undefined })],
    ["capability 非法", JSON.stringify({ ...channelModelBody, capability: "audio" })],
    ["enabled 非布尔", JSON.stringify({ ...channelModelBody, enabled: 1 })],
    ["protocol 非字符串", JSON.stringify({ ...channelModelBody, protocol: null })],
  ])("PUT channel-models/:id 校验失败（%s）", async (_label, body) => {
    const { res, body: payload } = await request("/api/admin/channel-models/cm_1", { method: "PUT", body });
    const expectedStatus = body === "{" ? 400 : 422;
    const expectedError = body === "{" ? "common.invalid_json" : "common.invalid_request";
    expect(res.status).toBe(expectedStatus);
    expect(payload).toEqual({ error: expectedError });
    expect(mocks.updateChannelModel).not.toHaveBeenCalled();
  });

  it("PUT channel-models/:id：映射 404 / 409 / 422", async () => {
    const send = (err: AdminError) => {
      mocks.updateChannelModel.mockRejectedValueOnce(err);
      return request("/api/admin/channel-models/cm_1", { method: "PUT", body: JSON.stringify(channelModelBody) });
    };
    const cases: Array<[AdminError, number, string]> = [
      [new AdminError(404, "admin.channel_model_not_found"), 404, "admin.channel_model_not_found"],
      [new AdminError(409, "admin.channel_model_key_conflict"), 409, "admin.channel_model_key_conflict"],
      [new AdminError(409, "admin.channel_model_capability_locked"), 409, "admin.channel_model_capability_locked"],
      [new AdminError(422, "common.invalid_request"), 422, "common.invalid_request"],
    ];
    for (const [err, status, code] of cases) {
      const { res, body } = await send(err);
      expect(res.status).toBe(status);
      expect(body).toEqual({ error: code });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("DELETE channel-models/:id：成功与 404 / 409 映射", async () => {
    const ok = await request("/api/admin/channel-models/cm_1", { method: "DELETE" });
    expect(ok.res.status).toBe(200);
    expect(mocks.deleteChannelModel).toHaveBeenCalledWith(CTX, "cm_1");
    expect(ok.body).toEqual({ code: 200, data: { id: "cm_1" }, msg: "success" });

    mocks.deleteChannelModel.mockRejectedValueOnce(new AdminError(404, "admin.channel_model_not_found"));
    const missing = await request("/api/admin/channel-models/missing", { method: "DELETE" });
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "admin.channel_model_not_found" });

    mocks.deleteChannelModel.mockRejectedValueOnce(new AdminError(409, "admin.channel_model_in_use"));
    const inUse = await request("/api/admin/channel-models/cm_1", { method: "DELETE" });
    expect(inUse.res.status).toBe(409);
    expect(inUse.body).toEqual({ error: "admin.channel_model_in_use" });
  });
});

describe("对外模型路由", () => {
  it("POST public-models：透传字段并剥离未知字段", async () => {
    const { res, body } = await request("/api/admin/public-models", {
      method: "POST",
      body: JSON.stringify({
        code: "gpt-image",
        name: "GPT Image",
        capability: "image",
        enabled: false,
        description: "desc",
        sortOrder: 99,
        options: [],
      }),
    });
    expect(res.status).toBe(200);
    expect(mocks.createPublicModel).toHaveBeenCalledWith(CTX, {
      code: "gpt-image",
      name: "GPT Image",
      capability: "image",
      enabled: false,
      description: "desc",
    });
    const sent = mocks.createPublicModel.mock.calls[0][1];
    expect(sent).not.toHaveProperty("sortOrder");
    expect(sent).not.toHaveProperty("options");
    expect(body).toEqual({ code: 200, data: { publicModel: { id: "mdl_1" } }, msg: "success" });
  });

  it.each([
    ["非法 JSON", "["],
    ["缺 code", JSON.stringify({ name: "A", capability: "image" })],
    ["缺 capability", JSON.stringify({ code: "a", name: "A" })],
    ["capability 非法", JSON.stringify({ code: "a", name: "A", capability: "audio" })],
    ["description 非字符串", JSON.stringify({ code: "a", name: "A", capability: "image", description: 1 })],
  ])("POST public-models 校验失败（%s）", async (_label, body) => {
    const { res, body: payload } = await request("/api/admin/public-models", { method: "POST", body });
    const expectedStatus = body === "[" ? 400 : 422;
    const expectedError = body === "[" ? "common.invalid_json" : "common.invalid_request";
    expect(res.status).toBe(expectedStatus);
    expect(payload).toEqual({ error: expectedError });
    expect(mocks.createPublicModel).not.toHaveBeenCalled();
  });

  it("POST public-models：映射 409 code conflict 与 422", async () => {
    mocks.createPublicModel.mockRejectedValueOnce(new AdminError(409, "admin.public_model_code_conflict"));
    const conflict = await request("/api/admin/public-models", {
      method: "POST",
      body: JSON.stringify({ code: "a", name: "A", capability: "image" }),
    });
    expect(conflict.res.status).toBe(409);
    expect(conflict.body).toEqual({ error: "admin.public_model_code_conflict" });

    mocks.createPublicModel.mockRejectedValueOnce(new AdminError(422, "common.invalid_request"));
    const invalid = await request("/api/admin/public-models", {
      method: "POST",
      body: JSON.stringify({ code: "A!", name: "A", capability: "image" }),
    });
    expect(invalid.res.status).toBe(422);
    expect(invalid.body).toEqual({ error: "common.invalid_request" });
  });

  it("PUT public-models/:id：透传 options 与 routes 并剥离 code 等未知字段", async () => {
    const { res, body } = await request("/api/admin/public-models/mdl_5", {
      method: "PUT",
      body: JSON.stringify({ ...publicModelBody, code: "forced-code", sortOrder: 1 }),
    });
    expect(res.status).toBe(200);
    expect(mocks.updatePublicModel).toHaveBeenCalledWith(CTX, "mdl_5", publicModelBody);
    const sent = mocks.updatePublicModel.mock.calls[0][2];
    expect(sent).not.toHaveProperty("code");
    expect(sent).not.toHaveProperty("sortOrder");
    expect(body).toEqual({ code: 200, data: { publicModel: { id: "mdl_1" } }, msg: "success" });
  });

  it("PUT public-models/:id：接受空 options 与无 id 的新选项 / 线路", async () => {
    const empty = await request("/api/admin/public-models/mdl_5", {
      method: "PUT",
      body: JSON.stringify({ name: "A", capability: "text", enabled: true, description: "", options: [] }),
    });
    expect(empty.res.status).toBe(200);
    expect(mocks.updatePublicModel.mock.calls[0][2]).toEqual({
      name: "A",
      capability: "text",
      enabled: true,
      description: "",
      options: [],
    });

    const withNew = {
      ...publicModelBody,
      options: [
        {
          name: "New",
          description: "",
          tags: [],
          sortOrder: 1,
          enabled: true,
          routes: [{ channelModelId: "cm_1", priority: 2, weight: 50, enabled: false }],
        },
      ],
    };
    const created = await request("/api/admin/public-models/mdl_5", {
      method: "PUT",
      body: JSON.stringify(withNew),
    });
    expect(created.res.status).toBe(200);
    expect(mocks.updatePublicModel.mock.calls[1][2]).toEqual(withNew);
  });

  it.each([
    ["非法 JSON", "{"],
    ["缺 options", JSON.stringify({ name: "A", capability: "image", enabled: true, description: "" })],
    ["option 缺 tags", JSON.stringify({ ...publicModelBody, options: [{ ...publicModelBody.options[0], tags: undefined }] })],
    [
      "route priority 非数值",
      JSON.stringify({
        ...publicModelBody,
        options: [{ ...publicModelBody.options[0], routes: [{ channelModelId: "cm_1", priority: "1", weight: 1, enabled: true }] }],
      }),
    ],
    [
      "route weight 非数值",
      JSON.stringify({
        ...publicModelBody,
        options: [{ ...publicModelBody.options[0], routes: [{ channelModelId: "cm_1", priority: 1, weight: null, enabled: true }] }],
      }),
    ],
    [
      "route enabled 非布尔",
      JSON.stringify({
        ...publicModelBody,
        options: [{ ...publicModelBody.options[0], routes: [{ channelModelId: "cm_1", priority: 1, weight: 1, enabled: "yes" }] }],
      }),
    ],
  ])("PUT public-models/:id 校验失败（%s）", async (_label, body) => {
    const { res, body: payload } = await request("/api/admin/public-models/mdl_1", { method: "PUT", body });
    const expectedStatus = body === "{" ? 400 : 422;
    const expectedError = body === "{" ? "common.invalid_json" : "common.invalid_request";
    expect(res.status).toBe(expectedStatus);
    expect(payload).toEqual({ error: expectedError });
    expect(mocks.updatePublicModel).not.toHaveBeenCalled();
  });

  it("PUT public-models/:id：映射 404 / 409 / 422 错误码", async () => {
    const cases: Array<[AdminError, number, string]> = [
      [new AdminError(404, "admin.public_model_not_found"), 404, "admin.public_model_not_found"],
      [new AdminError(409, "admin.public_model_option_conflict"), 409, "admin.public_model_option_conflict"],
      [new AdminError(409, "admin.public_model_capability_locked"), 409, "admin.public_model_capability_locked"],
      [new AdminError(409, "admin.route_model_conflict"), 409, "admin.route_model_conflict"],
      [new AdminError(422, "admin.route_capability_mismatch"), 422, "admin.route_capability_mismatch"],
      [new AdminError(422, "common.invalid_request"), 422, "common.invalid_request"],
    ];
    for (const [err, status, code] of cases) {
      mocks.updatePublicModel.mockRejectedValueOnce(err);
      const { res, body } = await request("/api/admin/public-models/mdl_1", {
        method: "PUT",
        body: JSON.stringify(publicModelBody),
      });
      expect(res.status).toBe(status);
      expect(body).toEqual({ error: code });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("DELETE public-models/:id：成功与 404 映射", async () => {
    const ok = await request("/api/admin/public-models/mdl_1", { method: "DELETE" });
    expect(ok.res.status).toBe(200);
    expect(mocks.deletePublicModel).toHaveBeenCalledWith(CTX, "mdl_1");
    expect(ok.body).toEqual({ code: 200, data: { id: "mdl_1" }, msg: "success" });

    mocks.deletePublicModel.mockRejectedValueOnce(new AdminError(404, "admin.public_model_not_found"));
    const missing = await request("/api/admin/public-models/missing", { method: "DELETE" });
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "admin.public_model_not_found" });
  });
});
