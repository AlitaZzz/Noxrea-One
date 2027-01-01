/**
 * 用户模型目录路由测试（specs/platform/admin-channels-models.md 规则 13/18）：
 * GET /api/models 需要登录、透传目录结果并带 Cache-Control: no-store；
 * 旧 POST /api/models/list 与用户端供应商模型列表接口已下线（返回 404）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  listPublicCatalogModels: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticate,
}));
vi.mock("@server/services/platform/catalog", () => ({
  listPublicCatalogModels: mocks.listPublicCatalogModels,
}));

import { router } from "@server/http/routes/models";
import type { PublicModelCatalogEntry } from "@leosa/shared/channels";

const CATALOG: PublicModelCatalogEntry[] = [
  {
    code: "gpt-image-1",
    name: "图像模型",
    capability: "image",
    description: "图片生成",
    options: [
      {
        id: "opt-standard",
        name: "标准",
        description: "",
        tags: ["fast"],
        schema: { version: 1, fields: [] },
        videoModes: null,
        textCapabilities: null,
      },
    ],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
  mocks.listPublicCatalogModels.mockResolvedValue(CATALOG);
});

describe("GET /api/models", () => {
  it("鉴权失败原样返回错误，不读取目录", async () => {
    const denied = new Response(JSON.stringify({ error: "auth.token_invalid" }), {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
    mocks.authenticate.mockResolvedValueOnce({ error: denied });

    const res = await router.request("/api/models");

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "auth.token_invalid" });
    expect(mocks.listPublicCatalogModels).not.toHaveBeenCalled();
  });

  it("返回 ok({ models }) 目录并按规则输出 no-store，不缓存用户目录", async () => {
    const res = await router.request("/api/models");

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      code: 200,
      data: { models: CATALOG },
      msg: "success",
    });
    expect(mocks.listPublicCatalogModels).toHaveBeenCalledTimes(1);
  });

  it("旧 POST /api/models/list 已下线，不读取目录", async () => {
    const res = await router.request("/api/models/list", {
      method: "POST",
      body: JSON.stringify({ providerId: 5 }),
      headers: { "Content-Type": "application/json" },
    });

    expect(res.status).toBe(404);
    expect(mocks.listPublicCatalogModels).not.toHaveBeenCalled();
  });
});
