/**
 * 路由门（proxy.ts）行为测试（specs/web/public-home-login-modal.md 规则 1「首页与访问分流」）：
 * - 本地 exp 校验：过期/损坏 token 按未登录处理，不触发后端实测
 * - 首页 `/`：游客与已登录均进入 `/inspirations`（游客带 `login=1`）
 * - 受保护路由：未登录回落到 `/inspirations?login=1&next=<原路径>`
 * - 后端实测 revoked：清 cookie 并按未登录处理
 * - 后端不可达：WEB_AUTH_GATE_MODE=fail-open（默认）放行 / fail-closed 按未登录处理
 * - 管理后台路由门（角色收口不变）
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();

function b64url(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** exp 未来 1 小时的伪造 JWT（路由门只本地解码 exp，不验签） */
function validToken(): string {
  return `${b64url({ alg: "HS256" })}.${b64url({ exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
}

function expiredToken(): string {
  return `${b64url({ alg: "HS256" })}.${b64url({ exp: Math.floor(Date.now() / 1000) - 10 })}.sig`;
}

const CACHED_USER = JSON.stringify({ id: "01900000-0000-7000-8000-000000000001", username: "cached", avatarKey: null, agentAvatarKey: null, theme: "dark", language: "zh" });

function req(pathname: string, token?: string, withUserCache = false): NextRequest {
  const headers = new Headers();
  const cookies: string[] = [];
  if (token) cookies.push(`leosa-auth-token=${token}`);
  if (withUserCache) cookies.push(`leosa-user=${encodeURIComponent(CACHED_USER)}`);
  if (cookies.length > 0) headers.set("cookie", cookies.join("; "));
  return new NextRequest(new URL(`http://localhost${pathname}`), { headers });
}

function expectExpiredCookie(res: { headers: { getSetCookie(): string[] } }, name: string): void {
  const entry = res.headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`));
  expect(entry).toBeDefined();
  expect(entry).toMatch(/Max-Age=0/i);
}

function redirectTarget(res: { headers: { get(location: string): string | null } }): URL {
  return new URL(res.headers.get("location")!);
}

async function loadProxy(mode?: string) {
  vi.resetModules();
  if (mode) process.env.WEB_AUTH_GATE_MODE = mode;
  else delete process.env.WEB_AUTH_GATE_MODE;
  return import("@/proxy");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("首页与受保护路由分流", () => {
  it.each([
    ["过期 token", expiredToken()],
    ["损坏 token", "not-a-jwt"],
  ])("本地%s 按未登录处理，不触发后端实测，并清理展示缓存", async (_label, token) => {
    const { proxy } = await loadProxy("fail-open");
    const res = await proxy(req("/project", token, true));
    expect(res.status).toBe(307);
    const target = redirectTarget(res);
    expect(target.pathname).toBe("/inspirations");
    expect(target.searchParams.get("login")).toBe("1");
    expect(target.searchParams.get("next")).toBe("/project");
    expect(fetchMock).not.toHaveBeenCalled();
    expectExpiredCookie(res, "leosa-user");
  });

  it("无 token 访问受保护路由回落到公开首页登录并清理展示缓存，保留原路径与查询串", async () => {
    const { proxy } = await loadProxy("fail-open");

    const res = await proxy(req("/canvas/abc?tab=1", undefined, true));
    expect(res.status).toBe(307);
    const target = redirectTarget(res);
    expect(target.pathname).toBe("/inspirations");
    expect(target.searchParams.get("login")).toBe("1");
    expect(target.searchParams.get("next")).toBe("/canvas/abc?tab=1");
    expectExpiredCookie(res, "leosa-user");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("根路径 `/` 对游客与已登录都进入公开首页（游客带 login=1）", async () => {
    const { proxy } = await loadProxy("fail-open");

    const guestRes = await proxy(req("/", undefined, true));
    expect(guestRes.status).toBe(307);
    const guestTarget = redirectTarget(guestRes);
    expect(guestTarget.pathname).toBe("/inspirations");
    expect(guestTarget.searchParams.get("login")).toBe("1");
    expect(guestTarget.searchParams.get("next")).toBeNull();
    expectExpiredCookie(guestRes, "leosa-user");
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue({ status: 200 });
    const authedRes = await proxy(req("/", validToken()));
    expect(authedRes.status).toBe(307);
    const authedTarget = redirectTarget(authedRes);
    expect(authedTarget.pathname).toBe("/inspirations");
    expect(authedTarget.searchParams.get("login")).toBeNull();
  });

  it("matcher 不再包含 `/login` 与 `/inspirations`", async () => {
    const { config } = await loadProxy("fail-open");
    expect(config.matcher).toEqual(["/", "/project/:path*", "/canvas/:path*", "/admin/:path*"]);
  });

  it("后端实测直连内部 API 源地址，不绕行请求的公开 origin", async () => {
    vi.stubEnv("WEB_API_ORIGIN", "http://api:9211/");
    fetchMock.mockResolvedValue({ status: 200 });
    const { proxy } = await loadProxy("fail-open");

    const res = await proxy(req("/project", validToken()));

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("http://api:9211/api/auth/me");
  });

  it("后端 revoked：清 httpOnly cookie 与展示缓存并回公开首页登录", async () => {
    fetchMock.mockResolvedValue({ status: 401 });
    const { proxy } = await loadProxy("fail-open");

    const res = await proxy(req("/project", validToken(), true));

    expect(res.status).toBe(307);
    const target = redirectTarget(res);
    expect(target.pathname).toBe("/inspirations");
    expect(target.searchParams.get("login")).toBe("1");
    expect(target.searchParams.get("next")).toBe("/project");
    expectExpiredCookie(res, "leosa-auth-token");
    expectExpiredCookie(res, "leosa-user");

    const rootRes = await proxy(req("/", validToken(), true));
    expect(rootRes.status).toBe(307);
    const rootTarget = redirectTarget(rootRes);
    expect(rootTarget.pathname).toBe("/inspirations");
    expect(rootTarget.searchParams.get("login")).toBe("1");
    expect(rootTarget.searchParams.get("next")).toBeNull();
    expectExpiredCookie(rootRes, "leosa-auth-token");
    expectExpiredCookie(rootRes, "leosa-user");
  });
});

describe("WEB_AUTH_GATE_MODE 放行策略", () => {
  it("fail-open（默认）：后端不可达时受保护路由放行，`/` 进公开首页不弹登录", async () => {
    fetchMock.mockRejectedValue(new Error("backend down"));
    const { proxy } = await loadProxy();

    expect((await proxy(req("/project", validToken()))).status).toBe(200);
    const res = await proxy(req("/", validToken()));
    expect(res.status).toBe(307);
    const target = redirectTarget(res);
    expect(target.pathname).toBe("/inspirations");
    expect(target.searchParams.get("login")).toBeNull();
  });

  it("fail-closed：后端不可达按未登录处理（不清 cookie）", async () => {
    fetchMock.mockRejectedValue(new Error("backend down"));
    const { proxy } = await loadProxy("fail-closed");

    const res = await proxy(req("/project", validToken(), true));

    expect(res.status).toBe(307);
    const target = redirectTarget(res);
    expect(target.pathname).toBe("/inspirations");
    expect(target.searchParams.get("login")).toBe("1");
    expect(target.searchParams.get("next")).toBe("/project");
    // cookie 原样保留：后端恢复后可继续会话，不属于吊销
    expect(res.headers.getSetCookie().length).toBe(0);

    const rootRes = await proxy(req("/", validToken(), true));
    expect(rootRes.status).toBe(307);
    expect(redirectTarget(rootRes).searchParams.get("login")).toBe("1");
    expect(rootRes.headers.getSetCookie().length).toBe(0);
  });

  it("fail-closed：后端正常校验通过时照常放行", async () => {
    fetchMock.mockResolvedValue({ status: 200 });
    const { proxy } = await loadProxy("fail-closed");

    expect((await proxy(req("/project", validToken()))).status).toBe(200);
  });
});

function meWithRole(role: unknown) {
  return {
    status: 200,
    json: async () => ({ code: 200, data: { role }, msg: "success" }),
  };
}

describe("管理后台路由门（/admin 与 /admin/*）", () => {
  it("admin 会话放行 /admin 与子路径", async () => {
    fetchMock.mockResolvedValue(meWithRole("admin"));
    const { proxy } = await loadProxy("fail-open");

    expect((await proxy(req("/admin", validToken()))).status).toBe(200);
    expect((await proxy(req("/admin/users", validToken()))).status).toBe(200);
    expect((await proxy(req("/admin/settings", validToken()))).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["普通用户", "user"],
    ["角色缺失", undefined],
    ["角色类型异常", 123],
  ])("非 admin 会话（%s）访问 /admin 跳回 /project", async (_label, role) => {
    fetchMock.mockResolvedValue(meWithRole(role));
    const { proxy } = await loadProxy("fail-open");

    const root = await proxy(req("/admin", validToken()));
    expect(root.status).toBe(307);
    expect(redirectTarget(root).pathname).toBe("/project");

    const sub = await proxy(req("/admin/users", validToken()));
    expect(sub.status).toBe(307);
    expect(redirectTarget(sub).pathname).toBe("/project");
  });

  it("成功响应体无法解析为角色时：仅收窄 /admin 门，普通页面照常放行", async () => {
    fetchMock.mockResolvedValue({
      status: 200,
      json: async () => {
        throw new Error("bad json");
      },
    });
    const { proxy } = await loadProxy("fail-open");

    expect((await proxy(req("/admin", validToken()))).status).toBe(307);
    expect((await proxy(req("/project", validToken()))).status).toBe(200);
  });

  it("未登录访问 /admin：清理展示缓存并带 next 回公开首页登录，不请求后端", async () => {
    const { proxy } = await loadProxy("fail-open");

    const res = await proxy(req("/admin", undefined, true));

    expect(res.status).toBe(307);
    const target = redirectTarget(res);
    expect(target.pathname).toBe("/inspirations");
    expect(target.searchParams.get("login")).toBe("1");
    expect(target.searchParams.get("next")).toBe("/admin");
    expectExpiredCookie(res, "leosa-user");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("会话已吊销访问 /admin：清两类 cookie 并带 next 回公开首页登录", async () => {
    fetchMock.mockResolvedValue({ status: 401 });
    const { proxy } = await loadProxy("fail-open");

    const res = await proxy(req("/admin", validToken(), true));

    expect(res.status).toBe(307);
    const target = redirectTarget(res);
    expect(target.pathname).toBe("/inspirations");
    expect(target.searchParams.get("login")).toBe("1");
    expect(target.searchParams.get("next")).toBe("/admin");
    expectExpiredCookie(res, "leosa-auth-token");
    expectExpiredCookie(res, "leosa-user");
  });

  it("后端不可达：fail-open 放行 /admin 页面壳（由 API 401/403 兜底），fail-closed 回公开首页登录且不清 cookie", async () => {
    fetchMock.mockRejectedValue(new Error("backend down"));
    const open = await loadProxy("fail-open");
    expect((await open.proxy(req("/admin", validToken()))).status).toBe(200);

    const closed = await loadProxy("fail-closed");
    const res = await closed.proxy(req("/admin", validToken(), true));
    expect(res.status).toBe(307);
    const target = redirectTarget(res);
    expect(target.pathname).toBe("/inspirations");
    expect(target.searchParams.get("login")).toBe("1");
    expect(target.searchParams.get("next")).toBe("/admin");
    expect(res.headers.getSetCookie().length).toBe(0);
  });
});
