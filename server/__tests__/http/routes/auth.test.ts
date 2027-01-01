import { testUid } from "../../helpers/test-ids";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class UserImageKeyError extends Error {}
  return {
    UserImageKeyError,
    authenticateRequest: vi.fn(),
    setAuthCookie: vi.fn(),
    getUserByUsername: vi.fn(),
    getUserById: vi.fn(),
    updateUser: vi.fn(),
    changePassword: vi.fn(),
    createUser: vi.fn(),
    touchLastLogin: vi.fn(),
    toPublicUser: vi.fn(),
    isUsernameTakenError: vi.fn(),
    createAccessToken: vi.fn(),
    hashPassword: vi.fn(),
    verifyPassword: vi.fn(),
    checkLoginRateLimit: vi.fn(),
    checkRegisterRateLimit: vi.fn(),
    getConnInfo: vi.fn(),
    loggerWarn: vi.fn(),
    aggregate: vi.fn(),
    userFindUnique: vi.fn(),
  };
});

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticateRequest,
  setAuthCookie: mocks.setAuthCookie,
}));
vi.mock("@server/crud/user", () => ({
  getUserByUsername: mocks.getUserByUsername,
  getUserById: mocks.getUserById,
  createUser: mocks.createUser,
  touchLastLogin: mocks.touchLastLogin,
  toPublicUser: mocks.toPublicUser,
  isUsernameTakenError: mocks.isUsernameTakenError,
}));
vi.mock("@server/services/user/change-password", () => ({
  changePassword: mocks.changePassword,
}));
vi.mock("@server/services/user/update-profile", () => ({
  updateUser: mocks.updateUser,
  UserImageKeyError: mocks.UserImageKeyError,
}));
vi.mock("@server/core/auth", () => ({
  createAccessToken: mocks.createAccessToken,
  hashPassword: mocks.hashPassword,
  verifyPassword: mocks.verifyPassword,
}));
vi.mock("@server/core/ratelimit", () => ({
  checkLoginRateLimit: mocks.checkLoginRateLimit,
  checkRegisterRateLimit: mocks.checkRegisterRateLimit,
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());
vi.mock("@server/core/database/client", () => ({
  prisma: {
    fileObject: { aggregate: mocks.aggregate },
    user: { findUnique: mocks.userFindUnique },
  },
}));
vi.mock("@hono/node-server/conninfo", () => ({
  getConnInfo: mocks.getConnInfo,
}));
vi.mock("@server/core/logger", () => ({
  logger: { warn: mocks.loggerWarn },
}));

import { router } from "@server/http/routes/auth";
import { makeUser } from "../../helpers/user-fixture";
import { resetTestSettings } from "../../helpers/settings";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkLoginRateLimit.mockResolvedValue({ allowed: true });
  mocks.checkRegisterRateLimit.mockResolvedValue({ allowed: true });
  mocks.getConnInfo.mockReturnValue({ remote: { address: "203.0.113.10" } });
  resetTestSettings();
  mocks.getUserByUsername.mockResolvedValue(null);
  // 用户未设置专属配额（quota_bytes NULL）→ 跟随全局默认 storage.quota.default_mb
  mocks.userFindUnique.mockResolvedValue(null);
});

describe("认证限流 IP 解析", () => {
  it("默认不信任直连客户端伪造的 X-Forwarded-For", async () => {
    const response = await router.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "alice", password: "secret" }),
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.1,198.51.100.2",
      },
    });

    expect(response.status).toBe(401);
    expect(mocks.checkLoginRateLimit).toHaveBeenCalledWith("203.0.113.10");
  });

  it("可信代理存在时解析 XFF 中最右侧的非可信客户端", async () => {
    resetTestSettings({ "network.trusted_proxy_cidrs": "10.0.0.0/8" });
    mocks.getConnInfo.mockReturnValue({ remote: { address: "10.0.0.1" } });

    await router.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "alice", password: "secret" }),
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.10,10.0.0.2",
      },
    });

    expect(mocks.checkLoginRateLimit).toHaveBeenCalledWith("198.51.100.10");
  });

  it("登录被限流时返回 429，带 Retry-After 并禁止缓存", async () => {
    mocks.checkLoginRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 30 });

    const response = await router.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "alice", password: "secret" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(429);
    expect(((await response.json()) as { error: string }).error).toBe("auth.login_rate_limited");
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("注册被限流时返回 429，带 Retry-After 并禁止缓存", async () => {
    mocks.checkRegisterRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 45 });

    const response = await router.request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username: "alice", password: "secret123" }),
    });

    expect(response.status).toBe(429);
    expect(((await response.json()) as { error: string }).error).toBe("auth.register_rate_limited");
    expect(response.headers.get("Retry-After")).toBe("45");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("注册并发重名", () => {
  const register = () => router.request("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ username: "alice", password: "secret123" }),
  });

  beforeEach(() => {
    mocks.checkRegisterRateLimit.mockResolvedValue({ allowed: true });
    mocks.hashPassword.mockResolvedValue("hashed");
  });

  it("查重后创建时撞用户名唯一约束，与串行重名一致返回 409", async () => {
    const raceError = new Error("Unique constraint failed on the fields: (`username`)");
    mocks.createUser.mockRejectedValue(raceError);
    mocks.isUsernameTakenError.mockReturnValue(true);

    const response = await register();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "auth.username_taken" });
    expect(mocks.isUsernameTakenError).toHaveBeenCalledWith(raceError);
    expect(mocks.setAuthCookie).not.toHaveBeenCalled();
  });

  it("其他创建错误不被吞成 409，继续向上抛出", async () => {
    mocks.createUser.mockRejectedValue(new Error("disk I/O error"));
    mocks.isUsernameTakenError.mockReturnValue(false);

    const response = await register();

    expect(response.status).toBe(500);
    expect(mocks.setAuthCookie).not.toHaveBeenCalled();
  });
});

describe("登录密码 72 字节上限", () => {
  it("密码超过 72 字节：422 专用错误码，不查用户也不验密码", async () => {
    const response = await router.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "alice", password: "a".repeat(73) }),
    });

    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: string }).error).toBe("auth.password_too_long");
    expect(mocks.getUserByUsername).not.toHaveBeenCalled();
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
  });
});

describe("登录写入最后登录时间", () => {
  it("登录成功后调用 touchLastLogin", async () => {
    const user = makeUser();
    mocks.getUserByUsername.mockResolvedValue(user);
    mocks.verifyPassword.mockResolvedValue(true);
    mocks.createAccessToken.mockResolvedValue("token");
    mocks.touchLastLogin.mockResolvedValue({ ...user, lastLoginAt: new Date() });

    const response = await router.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "alice", password: "secret" }),
    });

    expect(response.status).toBe(200);
    expect(mocks.touchLastLogin).toHaveBeenCalledWith(testUid(7));
  });

  it("写最后登录时间失败只记日志，不阻断凭据正确的登录", async () => {
    mocks.getUserByUsername.mockResolvedValue(makeUser({ id: testUid(9), username: "carol" }));
    mocks.verifyPassword.mockResolvedValue(true);
    mocks.createAccessToken.mockResolvedValue("token");
    mocks.touchLastLogin.mockRejectedValue(new Error("database is locked"));

    const response = await router.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "carol", password: "secret" }),
    });

    expect(response.status).toBe(200);
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "01900000-0000-7000-8000-000000000009" }),
      "Failed to record last login time",
    );
  });

  it("账户被禁用（isActive=false）不写最后登录时间", async () => {
    mocks.getUserByUsername.mockResolvedValue(makeUser({ id: testUid(10), username: "dave", isActive: false }));

    const response = await router.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "dave", password: "secret" }),
    });

    expect(response.status).toBe(401);
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.touchLastLogin).not.toHaveBeenCalled();
  });

  it("登录失败（密码错误）不写最后登录时间", async () => {
    mocks.getUserByUsername.mockResolvedValue(makeUser({ id: testUid(8), username: "bob" }));
    mocks.verifyPassword.mockResolvedValue(false);

    const response = await router.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "bob", password: "wrong" }),
    });

    expect(response.status).toBe(401);
    expect(mocks.touchLastLogin).not.toHaveBeenCalled();
  });
});

describe("me 存储摘要（specs/storage/storage-user-quota.md 规则 5）", () => {
  beforeEach(() => {
    mocks.authenticateRequest.mockResolvedValue({ user: { id: testUid(7) } });
    mocks.getUserById.mockResolvedValue(makeUser());
    mocks.updateUser.mockResolvedValue(undefined);
    mocks.toPublicUser.mockImplementation((user: { id: string; username: string }) => ({
      id: user.id,
      username: user.username,
    }));
    mocks.aggregate.mockResolvedValue({ _sum: { size: null } });
  });

  const storageOf = async (res: Response): Promise<{ usedBytes: number; quotaBytes: number | null }> => {
    const body = (await res.json()) as { data: { storage: { usedBytes: number; quotaBytes: number | null } } };
    return body.data.storage;
  };

  it("GET：组合 storage 摘要（SUM 聚合 + MB→字节）", async () => {
    resetTestSettings({ "storage.quota.default_mb": 2 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: 1000n } });

    const res = await router.request("/api/auth/me");

    expect(res.status).toBe(200);
    await expect(storageOf(res)).resolves.toEqual({ usedBytes: 1000, quotaBytes: 2 * 1024 * 1024 });
  });

  it("GET：默认配额为 20 GB（20480 MB）", async () => {
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: 1000n } });

    const res = await router.request("/api/auth/me");

    expect(res.status).toBe(200);
    await expect(storageOf(res)).resolves.toEqual({ usedBytes: 1000, quotaBytes: 20 * 1024 * 1024 * 1024 });
  });

  it("GET：不限量（配置 0）序列化为 quotaBytes null，配置哨兵不出配置域", async () => {
    resetTestSettings({ "storage.quota.default_mb": 0 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: 1000n } });

    const res = await router.request("/api/auth/me");

    expect(res.status).toBe(200);
    await expect(storageOf(res)).resolves.toEqual({ usedBytes: 1000, quotaBytes: null });
  });

  it("PUT：与 GET 同组合（同资源表示一致）", async () => {
    resetTestSettings({ "storage.quota.default_mb": 1 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: 5n } });

    const res = await router.request("/api/auth/me", {
      method: "PUT",
      body: JSON.stringify({ theme: "dark" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(res.status).toBe(200);
    await expect(storageOf(res)).resolves.toEqual({ usedBytes: 5, quotaBytes: 1024 * 1024 });
  });
});

describe("PUT me：密码与画像更新", () => {
  const HASH = "a".repeat(64);
  const AVATAR_KEY = `${testUid(7)}/${HASH.slice(0, 2)}/${HASH}.png`;

  beforeEach(() => {
    mocks.authenticateRequest.mockResolvedValue({ user: { id: testUid(7) } });
    mocks.toPublicUser.mockImplementation((user: { id: string; username: string }) => ({
      id: user.id,
      username: user.username,
    }));
    mocks.aggregate.mockResolvedValue({ _sum: { size: null } });
    mocks.updateUser.mockResolvedValue(undefined);
    mocks.hashPassword.mockResolvedValue("hashed-new");
    mocks.createAccessToken.mockResolvedValue("fresh-token");
  });

  const putMe = (body: unknown) => router.request("/api/auth/me", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

  it("旧密码校验通过后委托 changePassword，并用新版本号重签会话", async () => {
    const current = makeUser({ id: testUid(7), username: "alice", hashedPassword: "old-hash", tokenVersion: 3 });
    const fresh = makeUser({ id: testUid(7), username: "alice", tokenVersion: 4 });
    mocks.getUserById.mockResolvedValueOnce(current).mockResolvedValueOnce(fresh);
    mocks.verifyPassword.mockResolvedValue(true);

    const res = await putMe({ password: "new-secret", oldPassword: "old-secret" });

    expect(res.status).toBe(200);
    expect(mocks.verifyPassword).toHaveBeenCalledWith("old-secret", "old-hash");
    expect(mocks.changePassword).toHaveBeenCalledWith(testUid(7), "hashed-new", {});
    expect(mocks.createAccessToken).toHaveBeenCalledWith(testUid(7), "alice", 4);
    expect(mocks.setAuthCookie).toHaveBeenCalledWith(expect.anything(), "fresh-token");
  });

  it("密码与画像同改：资料随同一事务提交，成功后重签会话", async () => {
    const current = makeUser({ id: testUid(7), username: "alice", hashedPassword: "old-hash", tokenVersion: 3 });
    const fresh = makeUser({ id: testUid(7), username: "alice", tokenVersion: 4 });
    mocks.getUserById.mockResolvedValueOnce(current).mockResolvedValueOnce(fresh);
    mocks.verifyPassword.mockResolvedValue(true);
    mocks.changePassword.mockResolvedValue(fresh);

    const res = await putMe({
      password: "new-secret",
      oldPassword: "old-secret",
      avatarKey: AVATAR_KEY,
      agentAvatarKey: AVATAR_KEY,
      theme: "dark",
    });

    expect(res.status).toBe(200);
    expect(mocks.changePassword).toHaveBeenCalledWith(testUid(7), "hashed-new", {
      avatarKey: AVATAR_KEY,
      agentAvatarKey: AVATAR_KEY,
      theme: "dark",
    });
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.setAuthCookie).toHaveBeenCalledWith(expect.anything(), "fresh-token");
  });

  it("密码与头像同改且头像校验失败：422，不重签、不单独写资料", async () => {
    mocks.getUserById.mockResolvedValue(makeUser({ hashedPassword: "old-hash" }));
    mocks.verifyPassword.mockResolvedValue(true);
    mocks.changePassword.mockRejectedValue(new mocks.UserImageKeyError());

    const res = await putMe({
      password: "new-secret",
      oldPassword: "old-secret",
      avatarKey: AVATAR_KEY,
    });

    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
    expect(mocks.changePassword).toHaveBeenCalledWith(testUid(7), "hashed-new", { avatarKey: AVATAR_KEY });
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.setAuthCookie).not.toHaveBeenCalled();
  });

  it("旧密码错误：400，不写库、不重签", async () => {
    mocks.getUserById.mockResolvedValue(makeUser({ hashedPassword: "old-hash" }));
    mocks.verifyPassword.mockResolvedValue(false);

    const res = await putMe({ password: "new-secret", oldPassword: "wrong" });

    expect(res.status).toBe(400);
    expect(mocks.changePassword).not.toHaveBeenCalled();
    expect(mocks.setAuthCookie).not.toHaveBeenCalled();
  });

  it("用户不存在：404，不写库", async () => {
    mocks.getUserById.mockResolvedValue(null);

    const res = await putMe({ password: "new-secret", oldPassword: "old-secret" });

    expect(res.status).toBe(404);
    expect(mocks.changePassword).not.toHaveBeenCalled();
  });

  it("修改密码未提供旧密码：422，不校验也不写库（不再以新密码回退当旧密码）", async () => {
    const res = await putMe({ password: "new-secret" });

    expect(res.status).toBe(422);
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.changePassword).not.toHaveBeenCalled();
    expect(mocks.getUserById).not.toHaveBeenCalled();
  });

  it("密码超过 72 字节：422 专用错误码，不哈希不写库", async () => {
    const tooLong = "密".repeat(25); // 75 UTF-8 字节
    const res = await putMe({ password: tooLong, oldPassword: "old-secret" });

    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("auth.password_too_long");
    expect(mocks.hashPassword).not.toHaveBeenCalled();
    expect(mocks.changePassword).not.toHaveBeenCalled();
  });

  it("旧密码超过 72 字节：422 专用错误码，不校验旧密码也不哈希", async () => {
    const res = await putMe({ password: "new-secret", oldPassword: "a".repeat(73) });

    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("auth.password_too_long");
    expect(mocks.getUserById).not.toHaveBeenCalled();
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.hashPassword).not.toHaveBeenCalled();
    expect(mocks.changePassword).not.toHaveBeenCalled();
  });

  it("头像引用校验失败：映射 422，不透传为 500", async () => {
    mocks.getUserById.mockResolvedValue(makeUser());
    mocks.updateUser.mockRejectedValue(new mocks.UserImageKeyError());

    const res = await putMe({ avatarKey: AVATAR_KEY });

    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("common.invalid_request");
  });

  it("Agent 角色图片校验失败：映射 422；恢复默认（null）通过 schema 进入资料更新", async () => {
    mocks.getUserById.mockResolvedValue(makeUser());
    mocks.updateUser.mockRejectedValueOnce(new mocks.UserImageKeyError());

    const failed = await putMe({ agentAvatarKey: AVATAR_KEY });
    expect(failed.status).toBe(422);
    expect(((await failed.json()) as { error: string }).error).toBe("common.invalid_request");

    mocks.updateUser.mockResolvedValueOnce(undefined);
    const restored = await putMe({ agentAvatarKey: null });
    expect(restored.status).toBe(200);
    expect(mocks.updateUser).toHaveBeenLastCalledWith(testUid(7), { agentAvatarKey: null });
  });
});
