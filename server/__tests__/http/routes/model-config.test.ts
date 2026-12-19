import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  getProviders: vi.fn(),
  createProvider: vi.fn(),
  getProvider: vi.fn(),
  updateProvider: vi.fn(),
  deleteProvider: vi.fn(),
  addModel: vi.fn(),
  batchSetModels: vi.fn(),
  deleteModel: vi.fn(),
  updateModelCapability: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticate,
}));

vi.mock("@server/crud/model-config", () => ({
  getProviders: mocks.getProviders,
  createProvider: mocks.createProvider,
  getProvider: mocks.getProvider,
  updateProvider: mocks.updateProvider,
  deleteProvider: mocks.deleteProvider,
  addModel: mocks.addModel,
  batchSetModels: mocks.batchSetModels,
  deleteModel: mocks.deleteModel,
  updateModelCapability: mocks.updateModelCapability,
}));

vi.mock("@server/services/model-config", () => ({
  loadPresets: vi.fn(() => []),
}));

import { MODEL_BATCH_MAX_COUNT } from "@leosa/shared/model-config";
import { router } from "@server/http/routes/model-config";

const PROVIDER = {
  id: 5,
  userId: 1,
  name: "p",
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-123456789",
  protocol: "openai",
  models: [{ id: 2, name: "m" }],
};

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticate.mockResolvedValue({ user: { id: 1 } });
  mocks.getProvider.mockResolvedValue(PROVIDER);
  mocks.createProvider.mockImplementation(async (data: Record<string, unknown>) => ({
    ...PROVIDER,
    ...data,
  }));
  mocks.updateProvider.mockResolvedValue(PROVIDER);
  mocks.deleteProvider.mockResolvedValue({ count: 1 });
  mocks.addModel.mockResolvedValue({ id: 2, name: "m", capabilities: ["image"] });
  mocks.batchSetModels.mockResolvedValue([{ id: 2, name: "m", capabilities: ["image"] }]);
  mocks.deleteModel.mockResolvedValue({ count: 1 });
  mocks.updateModelCapability.mockResolvedValue({ id: 2, name: "m", capabilities: ["image"] });
});

describe("供应商协议白名单", () => {
  it.each(["anthropic", "openai2", "", "OPENAI"])(
    "POST /providers 拒绝未知协议 %j（422）",
    async (protocol) => {
      const res = await router.request(
        "/api/model-config/providers",
        jsonInit("POST", { name: "p", baseUrl: "https://x.test/v1", apiKey: "k", protocol }),
      );
      expect(res.status).toBe(422);
      expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
      expect(mocks.createProvider).not.toHaveBeenCalled();
    },
  );

  it("支持协议原样传入 CRUD，省略时由 CRUD 使用默认协议", async () => {
    const ark = await router.request(
      "/api/model-config/providers",
      jsonInit("POST", { name: "p", baseUrl: "https://x.test/v1", apiKey: "k", protocol: "ark" }),
    );
    expect(ark.status).toBe(200);
    expect(mocks.createProvider).toHaveBeenCalledWith(
      expect.objectContaining({ protocol: "ark", userId: 1 }),
    );

    mocks.createProvider.mockClear();
    const omitted = await router.request(
      "/api/model-config/providers",
      jsonInit("POST", { name: "p", baseUrl: "https://x.test/v1" }),
    );
    expect(omitted.status).toBe(200);
    expect(mocks.createProvider).toHaveBeenCalledWith(
      expect.objectContaining({ protocol: undefined }),
    );
  });

  it("PUT /providers/:id 拒绝未知协议（422），不写库", async () => {
    const res = await router.request(
      "/api/model-config/providers/5",
      jsonInit("PUT", { protocol: "custom" }),
    );
    expect(res.status).toBe(422);
    expect(mocks.updateProvider).not.toHaveBeenCalled();
  });
});

describe("供应商 baseUrl 校验", () => {
  const invalidUrls = ["ftp://x.test/v1", "javascript:alert(1)", "data:text/plain,hi", "not-a-url", "http://"];

  it.each(invalidUrls)("POST /providers 拒绝非法 baseUrl %j（422），不写库", async (baseUrl) => {
    const res = await router.request(
      "/api/model-config/providers",
      jsonInit("POST", { name: "p", baseUrl }),
    );
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
    expect(mocks.createProvider).not.toHaveBeenCalled();
  });

  it.each(invalidUrls)("PUT /providers/:id 拒绝非法 baseUrl %j（422），不写库", async (baseUrl) => {
    const res = await router.request(
      "/api/model-config/providers/5",
      jsonInit("PUT", { baseUrl }),
    );
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
    expect(mocks.updateProvider).not.toHaveBeenCalled();
  });
});

describe("批量设置模型约束", () => {
  it("超过共享数量上限返回 422，不写库", async () => {
    const models = Array.from({ length: MODEL_BATCH_MAX_COUNT + 1 }, (_, i) => ({
      name: `m-${i}`,
    }));
    const res = await router.request(
      "/api/model-config/providers/5/models/set",
      jsonInit("POST", { models }),
    );
    expect(res.status).toBe(422);
    expect(mocks.batchSetModels).not.toHaveBeenCalled();
  });

  it.each([
    [{ name: "m" }, { name: "m" }],
    [{ name: "m" }, { name: " m " }],
  ])("同批重名模型（trim 后同名）返回 422，不写库：%j", async (...models) => {
    const res = await router.request(
      "/api/model-config/providers/5/models/set",
      jsonInit("POST", { models }),
    );
    expect(res.status).toBe(422);
    expect(mocks.batchSetModels).not.toHaveBeenCalled();
  });

  it("上限内且不重名时正常进入 CRUD", async () => {
    const models = Array.from({ length: MODEL_BATCH_MAX_COUNT }, (_, i) => ({
      name: `m-${i}`,
    }));
    const res = await router.request(
      "/api/model-config/providers/5/models/set",
      jsonInit("POST", { models }),
    );
    expect(res.status).toBe(200);
    expect(mocks.batchSetModels).toHaveBeenCalledWith(5, 1, models);
  });
});

describe("模型能力白名单", () => {
  it("POST /providers/:id/models 拒绝未知能力（422）", async () => {
    const res = await router.request(
      "/api/model-config/providers/5/models",
      jsonInit("POST", { name: "m", capabilities: ["audio"] }),
    );
    expect(res.status).toBe(422);
    expect(mocks.addModel).not.toHaveBeenCalled();
  });

  it("模型名超过共享上限（200）返回 422", async () => {
    const res = await router.request(
      "/api/model-config/providers/5/models",
      jsonInit("POST", { name: "a".repeat(201) }),
    );
    expect(res.status).toBe(422);
    expect(mocks.addModel).not.toHaveBeenCalled();
  });

  it("合法能力集合进入 CRUD", async () => {
    const res = await router.request(
      "/api/model-config/providers/5/models",
      jsonInit("POST", { name: "m", capabilities: ["text", "image", "video"] }),
    );
    expect(res.status).toBe(200);
    expect(mocks.addModel).toHaveBeenCalledWith(5, 1, {
      name: "m",
      capabilities: ["text", "image", "video"],
    });
  });

  it("PUT capability 拒绝未知能力（422）", async () => {
    const res = await router.request(
      "/api/model-config/providers/5/models/2/capability",
      jsonInit("PUT", { capabilities: ["audio"] }),
    );
    expect(res.status).toBe(422);
    expect(mocks.updateModelCapability).not.toHaveBeenCalled();
  });

  it("POST models/set 拒绝未知能力（422）", async () => {
    const res = await router.request(
      "/api/model-config/providers/5/models/set",
      jsonInit("POST", { models: [{ name: "m", capabilities: ["audio"] }] }),
    );
    expect(res.status).toBe(422);
    expect(mocks.batchSetModels).not.toHaveBeenCalled();
  });
});

describe("路径参数严格解析与已删除端点", () => {
  const invalidIds = ["12abc", "0", "-1", "1.5", "%20"];

  it.each(invalidIds)("PUT /providers/%s 返回 400，不查询/写库", async (raw) => {
    const res = await router.request(
      `/api/model-config/providers/${raw}`,
      jsonInit("PUT", { name: "n" }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "model_config.invalid_provider_id",
    );
    expect(mocks.getProvider).not.toHaveBeenCalled();
    expect(mocks.updateProvider).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("DELETE /providers/%s 返回 400，不写库", async (raw) => {
    const res = await router.request(`/api/model-config/providers/${raw}`, { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "model_config.invalid_provider_id",
    );
    expect(mocks.deleteProvider).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("POST /providers/%s/models 返回 400，不写库", async (raw) => {
    const res = await router.request(
      `/api/model-config/providers/${raw}/models`,
      jsonInit("POST", { name: "m" }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "model_config.invalid_provider_id",
    );
    expect(mocks.addModel).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("DELETE /providers/%s/models/2 返回 400，不写库", async (raw) => {
    const res = await router.request(`/api/model-config/providers/${raw}/models/2`, {
      method: "DELETE",
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "model_config.invalid_provider_id",
    );
    expect(mocks.deleteModel).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("DELETE /providers/5/models/%s 返回 400，不写库", async (raw) => {
    const res = await router.request(`/api/model-config/providers/5/models/${raw}`, {
      method: "DELETE",
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "model_config.invalid_model_id",
    );
    expect(mocks.deleteModel).not.toHaveBeenCalled();
  });

  it.each(invalidIds)("PUT /providers/5/models/%s/capability 返回 400，不写库", async (raw) => {
    const res = await router.request(
      `/api/model-config/providers/5/models/${raw}/capability`,
      jsonInit("PUT", { capabilities: ["image"] }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "model_config.invalid_model_id",
    );
    expect(mocks.updateModelCapability).not.toHaveBeenCalled();
  });

  it("合法 id 调用 CRUD 并返回结果", async () => {
    const deleted = await router.request("/api/model-config/providers/5/models/2", {
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    expect(mocks.deleteModel).toHaveBeenCalledWith(5, 2, 1);

    const capped = await router.request(
      "/api/model-config/providers/5/models/2/capability",
      jsonInit("PUT", { capabilities: ["image"] }),
    );
    expect(capped.status).toBe(200);
    expect(mocks.updateModelCapability).toHaveBeenCalledWith(5, 2, 1, ["image"]);
  });

  it("GET /providers/:id 详情端点已移除（404）", async () => {
    const res = await router.request("/api/model-config/providers/5");
    expect(res.status).toBe(404);
    expect(mocks.getProvider).not.toHaveBeenCalled();
  });

  it("apikey 端点保留并严格校验 id", async () => {
    const invalid = await router.request("/api/model-config/providers/12abc/apikey");
    expect(invalid.status).toBe(400);
    expect(mocks.getProvider).not.toHaveBeenCalled();

    const ok = await router.request("/api/model-config/providers/5/apikey");
    expect(ok.status).toBe(200);
    expect(mocks.getProvider).toHaveBeenCalledWith(5, 1);
    expect(await ok.json()).toMatchObject({ data: { apiKey: "sk-123456789" } });
  });
});
