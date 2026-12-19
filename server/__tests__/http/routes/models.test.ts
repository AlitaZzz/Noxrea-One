import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  getProvider: vi.fn(),
  resolveAndValidate: vi.fn(),
  fetchWithTimeout: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticate,
}));
vi.mock("@server/crud/model-config", () => ({
  getProvider: mocks.getProvider,
}));
vi.mock("@server/core/ssrf", () => ({
  resolveAndValidate: mocks.resolveAndValidate,
}));
vi.mock("@server/core/http-client", () => ({
  fetchWithTimeout: mocks.fetchWithTimeout,
}));
vi.mock("@server/core/logger", () => ({
  logger: { warn: mocks.loggerWarn },
}));

import { router } from "@server/http/routes/models";

const post = (body: unknown) =>
  router.request("/api/models/list", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticate.mockResolvedValue({ user: { id: 1 } });
  mocks.resolveAndValidate.mockResolvedValue(undefined);
  mocks.getProvider.mockResolvedValue({
    id: 5,
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test",
  });
  mocks.fetchWithTimeout.mockResolvedValue({
    ok: true,
    json: async () => [{ id: "m1" }],
  });
});

describe("POST /api/models/list providerId 严格解析", () => {
  const invalidValues = [
    "12abc",
    "0",
    "-1",
    "1.5",
    " 1 ",
    "%20",
    0,
    -1,
    1.5,
    {},
    [],
    true,
  ];

  it.each(invalidValues)("非法 providerId %j 返回 400，不查询供应商/上游", async (providerId) => {
    const res = await post({ providerId });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "model_config.invalid_provider_id",
    );
    expect(mocks.getProvider).not.toHaveBeenCalled();
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("数字与数字字符串 providerId 均严格解析并查询当前用户供应商", async () => {
    const fromNumber = await post({ providerId: 5 });
    expect(fromNumber.status).toBe(200);
    expect(mocks.getProvider).toHaveBeenCalledWith(5, 1);

    mocks.getProvider.mockClear();
    const fromString = await post({ providerId: "5" });
    expect(fromString.status).toBe(200);
    expect(mocks.getProvider).toHaveBeenCalledWith(5, 1);

    expect(mocks.fetchWithTimeout).toHaveBeenCalledWith(
      "https://api.example.com/v1/models",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("供应商不存在返回 404", async () => {
    mocks.getProvider.mockResolvedValue(null);
    const res = await post({ providerId: 5 });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("models.provider_not_found");
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("空 providerId 走 baseUrl 分支；两者都缺失返回 400", async () => {
    const viaBaseUrl = await post({ providerId: "", baseUrl: "https://direct.example/v1" });
    expect(viaBaseUrl.status).toBe(200);
    expect(mocks.getProvider).not.toHaveBeenCalled();
    expect(mocks.fetchWithTimeout).toHaveBeenCalledWith(
      "https://direct.example/v1/models",
      expect.objectContaining({ method: "GET" }),
    );

    const missing = await post({ providerId: "" });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: string }).error).toBe(
      "models.provider_id_or_base_url_required",
    );
  });
});

describe("POST /api/models/list baseUrl 校验", () => {
  it.each([
    "ftp://example.com/v1",
    "javascript:alert(1)",
    "data:text/plain,hi",
    "not-a-url",
    "http://",
  ])("非法 baseUrl %j 返回 422，不解析/请求上游", async (baseUrl) => {
    const res = await post({ baseUrl });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
    expect(mocks.resolveAndValidate).not.toHaveBeenCalled();
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("超过共享长度上限的 baseUrl 返回 422", async () => {
    const res = await post({ baseUrl: `https://example.com/${"a".repeat(500)}` });
    expect(res.status).toBe(422);
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });
});

describe("POST /api/models/list 上游响应结构", () => {
  it.each([
    ["缺少 data 数组的对象", { object: "list" }],
    ["data 非数组", { data: { id: "m1" } }],
    ["null", null],
    ["字符串", "oops"],
  ])("上游 2xx 但%s → 502 models.upstream_invalid_response，记录告警", async (_label, payload) => {
    mocks.fetchWithTimeout.mockResolvedValueOnce({
      ok: true,
      json: async () => payload,
    });
    const res = await post({ providerId: 5 });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      error: "models.upstream_invalid_response",
      ctx: { host: "api.example.com" },
    });
    expect(mocks.loggerWarn).toHaveBeenCalled();
  });

  it("兼容 { data: 数组 } 信封", async () => {
    mocks.fetchWithTimeout.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: [{ id: "m2" }] }),
    });
    const res = await post({ providerId: 5 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: [{ id: "m2" }] });
  });

  it("上游 2xx 但响应体非 JSON → 502 models.upstream_invalid_response，不误判为不可达", async () => {
    mocks.fetchWithTimeout.mockResolvedValueOnce({
      ok: true,
      json: async () => {
        throw new SyntaxError("Unexpected token < in JSON");
      },
    });
    const res = await post({ providerId: 5 });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      error: "models.upstream_invalid_response",
      ctx: { host: "api.example.com" },
    });
    expect(mocks.loggerWarn).toHaveBeenCalled();
  });
});
