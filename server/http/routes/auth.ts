/**
 * 认证路由。
 * 处理登录、注册、个人信息更新与登出等鉴权接口。
 */
import { Hono } from "hono";
import { INVALID_JSON, readJsonBody } from "@server/http/json-body";
import { authenticateRequest, setAuthCookie } from "@server/http/middleware/auth";
import { loginRequestSchema, registerRequestSchema, updateMeSchema } from "@server/schemas/auth";
import {
  getUserByUsername,
  getUserById,
  createUser,
  isUsernameTakenError,
  touchLastLogin,
  toPublicUser,
} from "@server/crud/user";
import { changePassword } from "@server/services/user/change-password";
import {
  updateUser,
  UserAvatarKeyError,
} from "@server/services/user/update-profile";
import type { User } from "@server/core/database/generated/client";
import { createAccessToken, hashPassword, verifyPassword } from "@server/core/auth";
import { getStorageSummary } from "@server/services/storage/quota";
import { checkLoginRateLimit, checkRegisterRateLimit } from "@server/core/ratelimit";
import { getSetting } from "@server/core/settings";
import { logger } from "@server/core/logger";
import { ok, failCode } from "@server/core/response";
import { failRateLimited } from "@server/http/rate-limited";
import { requestRateLimitIp } from "@server/http/request-ip";
import { AUTH_PASSWORD_MAX_BYTES, passwordByteLength } from "@leosa/shared/auth";

/** 解析失败时区分「密码超过 bcrypt 72 字节上限」，返回可本地化的专用错误码 */
function isPasswordTooLong(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const record = body as Record<string, unknown>;
  return [record.password, record.oldPassword].some(
    (value) => typeof value === "string" && passwordByteLength(value) > AUTH_PASSWORD_MAX_BYTES,
  );
}

function invalidAuthRequestCode(body: unknown): "auth.password_too_long" | "common.invalid_request" {
  return isPasswordTooLong(body) ? "auth.password_too_long" : "common.invalid_request";
}

const router = new Hono();

router.post("/api/auth/login", async (c) => {
  const loginCheck = await checkLoginRateLimit(requestRateLimitIp(c));
  if (!loginCheck.allowed) {
    return failRateLimited("auth.login_rate_limited", loginCheck.retryAfterSeconds);
  }

  // 解析
  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");

  const parsed = loginRequestSchema.safeParse(body);
  if (!parsed.success) {
    return failCode(422, invalidAuthRequestCode(body));
  }

  const { username, password } = parsed.data;

  // 查用户
  const user = await getUserByUsername(username);
  if (!user || !user.isActive) {
    return failCode(401, "auth.invalid_credentials");
  }

  // 验密码
  const valid = await verifyPassword(password, user.hashedPassword);
  if (!valid) {
    return failCode(401, "auth.invalid_credentials");
  }

  // lastLoginAt 是只写审计列：写失败只记日志，不得让凭据正确的登录整体失败
  try {
    await touchLastLogin(user.id);
  } catch (err) {
    logger.warn({ err, userId: user.id }, "Failed to record last login time");
  }

  // 签发 JWT 并下发 httpOnly cookie（浏览器端凭据载体；body 中的 access_token 供纯 API 客户端使用）
  const token = await createAccessToken(user.id, user.username, user.tokenVersion);
  setAuthCookie(c, token);

  return c.json(ok({ access_token: token, token_type: "bearer", user: toPublicUser(user) }));
});

// POST /api/auth/register
router.post("/api/auth/register", async (c) => {
  // 注册开关
  if (!getSetting("auth.registration_enabled")) {
    return failCode(403, "auth.registration_disabled");
  }

  const registerCheck = await checkRegisterRateLimit(requestRateLimitIp(c));
  if (!registerCheck.allowed) {
    return failRateLimited("auth.register_rate_limited", registerCheck.retryAfterSeconds);
  }

  // 解析
  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");

  const parsed = registerRequestSchema.safeParse(body);
  if (!parsed.success) {
    return failCode(422, invalidAuthRequestCode(body));
  }

  const { username, password } = parsed.data;

  // 查重
  const existing = await getUserByUsername(username);
  if (existing) {
    return failCode(409, "auth.username_taken");
  }

  // 哈希密码
  const hashed = await hashPassword(password);

  // 创建用户：上方查重与此处创建之间存在竞态，败方撞用户名唯一约束时与串行重名一致返回 409
  let user;
  try {
    user = await createUser({ username, hashedPassword: hashed });
  } catch (err) {
    if (isUsernameTakenError(err)) return failCode(409, "auth.username_taken");
    throw err;
  }

  // 签发 JWT 并下发 httpOnly cookie（同登录）
  const token = await createAccessToken(user.id, user.username, user.tokenVersion);
  setAuthCookie(c, token);

  return c.json(ok({ access_token: token, token_type: "bearer", user: toPublicUser(user) }));
});

// POST /api/auth/logout
// 登出：过期鉴权 cookie（httpOnly，只能由服务端清除）。幂等，无需鉴权。
router.post("/api/auth/logout", (c) => {
  setAuthCookie(c, "", 0);
  return c.json(ok(null));
});

/** me 资源表示单点：GET/PUT 同组合（specs/storage/storage-user-quota.md 规则 5）——同资源表示一致由结构保证，而非两处理器各自书写 */
async function meRepresentation(user: User) {
  return { ...toPublicUser(user), storage: await getStorageSummary(user.id) };
}

// GET /api/auth/me
router.get("/api/auth/me", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const user = await getUserById(auth.user.id);
  if (!user) return failCode(404, "auth.user_not_found");

  return c.json(ok(await meRepresentation(user)));
});

// PUT /api/auth/me
router.put("/api/auth/me", async (c) => {
  const request = c.req.raw;
  const auth = await authenticateRequest(request);
  if ("error" in auth) return auth.error;

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");

  const parsed = updateMeSchema.safeParse(body);
  if (!parsed.success) {
    return failCode(422, invalidAuthRequestCode(body));
  }

  // 资料字段取 schema 的剩余键（password/oldPassword 不入此通道）；
  // service 层仍按白名单 fail-closed 兜底，新增字段只需改 schema 与 service。
  const { password, oldPassword: requestedOldPassword, ...profile } = parsed.data;

  // 旧密码校验必须先于任何写入：校验失败时资料字段也不得落库
  let hashedPassword: string | undefined;
  if (password !== undefined) {
    const user = await getUserById(auth.user.id);
    if (!user) return failCode(404, "auth.user_not_found");

    // schema 已要求修改密码时必须提供 oldPassword；这里保留纵深判定，杜绝旧密码回退
    if (requestedOldPassword === undefined) {
      return failCode(422, "common.invalid_request");
    }
    const valid = await verifyPassword(requestedOldPassword, user.hashedPassword);
    if (!valid) {
      return failCode(400, "auth.current_password_incorrect");
    }

    // 写入新哈希并递增凭据版本号（旧 JWT 全部失效）。随后轮换当前会话：
    // 用新版本号重签，否则本次修改会把自己的 token 也作废、被 401 拦截器踢回登录页
    hashedPassword = await hashPassword(password);
  }

  // 画像与密码在同一事务内提交：头像校验失败时密码不会被单独写入，会话也不会被失效
  // 却返回错误。错误映射与资产/封面同风格（schema refine 已拦，此处为纵深防线）
  try {
    if (hashedPassword !== undefined) {
      await changePassword(auth.user.id, hashedPassword, profile);
    } else {
      await updateUser(auth.user.id, profile);
    }
  } catch (err) {
    if (err instanceof UserAvatarKeyError) return failCode(422, "common.invalid_request");
    throw err;
  }

  // 密码分支已改库，重新取一遍保证返回值与 cookie 中版本号一致
  const fresh = await getUserById(auth.user.id);
  if (!fresh) return failCode(404, "auth.user_not_found");

  if (hashedPassword !== undefined) {
    const token = await createAccessToken(fresh.id, fresh.username, fresh.tokenVersion);
    setAuthCookie(c, token);
  }
  return c.json(ok(await meRepresentation(fresh)));
});

export { router };
