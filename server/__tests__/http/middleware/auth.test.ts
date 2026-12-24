import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

vi.mock("@server/core/config", () => ({
  getConfig: () => ({
    LOG_LEVEL: "silent",
    ALLOW_INSECURE_SECRETS: true,
  }),
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {},
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());

import { authenticateRequest, setAuthCookie } from "@server/http/middleware/auth";

const authMocks = vi.hoisted(() => ({
  decodeAccessToken: vi.fn(),
  readAuthSnapshot: vi.fn(),
}));
vi.mock("@server/core/auth/jwt", () => ({ decodeAccessToken: authMocks.decodeAccessToken }));
vi.mock("@server/core/auth/snapshot", () => ({ readAuthSnapshot: authMocks.readAuthSnapshot }));

import { resetTestSettings } from "../../helpers/settings";

function buildApp() {
  const app = new Hono();
  app.get("/set", (c) => {
    setAuthCookie(c, "token-xyz");
    return c.text("ok");
  });
  return app;
}

const cookieOf = (res: Response): string | null => res.headers.get("set-cookie")?.toLowerCase() ?? null;

describe("setAuthCookie secure 属性", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetTestSettings({ "auth.token_ttl_minutes": 30 });
  });

  it("HTTPS 请求（X-Forwarded-Proto）下发 Secure cookie，maxAge 与 JWT 过期一致", async () => {
    const res = await buildApp().request("/set", {
      headers: { "x-forwarded-proto": "https" },
    });
    const cookie = cookieOf(res);
    expect(cookie).toContain("secure");
    expect(cookie).toContain("httponly");
    // auth.token_ttl_minutes=30 → 1800s
    expect(cookie).toContain("max-age=1800");
  });

  it("X-Forwarded-Proto 多值取第一个（https, http → Secure）", async () => {
    const res = await buildApp().request("/set", {
      headers: { "x-forwarded-proto": "https, http" },
    });
    expect(cookieOf(res)).toContain("secure");
  });

  it("本地 http 请求不带 Secure（否则浏览器丢弃 cookie 无法登录）", async () => {
    const res = await buildApp().request("/set");
    const cookie = cookieOf(res);
    expect(cookie).not.toContain("secure");
    expect(cookie).toContain("httponly");
  });

  it("X-Forwarded-Proto 为 http 时以转发头为准，不带 Secure", async () => {
    const res = await buildApp().request("/set", {
      headers: { "x-forwarded-proto": "http" },
    });
    expect(cookieOf(res)).not.toContain("secure");
  });
});

describe("authenticateRequest 用户 UUID 校验", () => {
  const UID = "01900000-0000-7000-8000-00000000000a";
  const withBearer = (token: string) =>
    new Request("http://localhost/api/test", { headers: { Authorization: `Bearer ${token}` } });

  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.readAuthSnapshot.mockResolvedValue({ isActive: true, tokenVersion: 0 });
  });

  it("规范 UUID sub 通过鉴权并注入字符串 id", async () => {
    authMocks.decodeAccessToken.mockResolvedValue({ sub: UID, username: "alice", ver: 0 });

    const result = await authenticateRequest(withBearer("token"));

    expect(result).toEqual({ user: { id: UID } });
    expect(authMocks.readAuthSnapshot).toHaveBeenCalledWith(UID);
  });

  it("旧数字 sub 一律按无效令牌拒绝，不读取快照", async () => {
    authMocks.decodeAccessToken.mockResolvedValue({ sub: "7", username: "alice", ver: 0 });

    const result = await authenticateRequest(withBearer("token"));

    const response = (result as { error: Response }).error;
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "auth.token_invalid" });
    expect(authMocks.readAuthSnapshot).not.toHaveBeenCalled();
  });

  it("非规范大写 UUID sub 同样拒绝", async () => {
    authMocks.decodeAccessToken.mockResolvedValue({ sub: UID.toUpperCase(), username: "alice", ver: 0 });

    const result = await authenticateRequest(withBearer("token"));

    expect((result as { error: Response }).error.status).toBe(401);
    expect(authMocks.readAuthSnapshot).not.toHaveBeenCalled();
  });
});
