/**
 * 管理后台鉴权中间件（specs/platform/admin-console.md 权限与安全，D6）：
 * 认证失败原样透传；认证通过后逐次查库读取 role，只有 admin 放行；
 * 用户行缺失按 401；数据库异常向上抛出，绝不降级放行。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  findUnique: vi.fn(),
}));

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@server/core/database/client", () => ({
  prisma: { user: { findUnique: mocks.findUnique } },
}));

import { requireAdmin } from "@server/http/middleware/admin-auth";

const USER = { id: 7, username: "alice", role: "admin" };
const REQUEST = new Request("http://localhost/api/admin/overview");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requireAdmin", () => {
  it("认证失败：原样透传错误响应，不查库", async () => {
    const denied = new Response(JSON.stringify({ error: "auth.unauthorized" }), { status: 401 });
    mocks.authenticateRequest.mockResolvedValue({ error: denied });

    const result = await requireAdmin(REQUEST);

    expect(result).toEqual({ error: denied });
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("role = admin：按用户 id 查库后放行，返回认证用户", async () => {
    mocks.authenticateRequest.mockResolvedValue({ user: USER });
    mocks.findUnique.mockResolvedValue({ role: "admin" });

    const result = await requireAdmin(REQUEST);

    expect("user" in result && result.user).toEqual(USER);
    expect(mocks.authenticateRequest).toHaveBeenCalledWith(REQUEST);
    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: { id: USER.id },
      select: { role: true },
    });
  });

  it("role 非 admin：403 admin.forbidden 且带 no-store", async () => {
    mocks.authenticateRequest.mockResolvedValue({ user: USER });
    mocks.findUnique.mockResolvedValue({ role: "user" });

    const result = await requireAdmin(REQUEST);

    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error.status).toBe(403);
    expect(await result.error.json()).toEqual({ error: "admin.forbidden" });
    expect(result.error.headers.get("cache-control")).toBe("no-store");
  });

  it("用户行不存在：401 auth.user_inactive", async () => {
    mocks.authenticateRequest.mockResolvedValue({ user: USER });
    mocks.findUnique.mockResolvedValue(null);

    const result = await requireAdmin(REQUEST);

    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error.status).toBe(401);
    expect(await result.error.json()).toEqual({ error: "auth.user_inactive" });
  });

  it("查库异常向上抛出（不吞异常、不降级放行）", async () => {
    const failure = new Error("db down");
    mocks.authenticateRequest.mockResolvedValue({ user: USER });
    mocks.findUnique.mockRejectedValue(failure);

    await expect(requireAdmin(REQUEST)).rejects.toBe(failure);
  });
});
