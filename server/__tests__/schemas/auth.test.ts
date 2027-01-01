import { describe, expect, it } from "vitest";

import {
  loginRequestSchema,
  registerRequestSchema,
  updateMeSchema,
} from "@server/schemas/auth";

describe("认证请求契约", () => {
  it("注册接口不接受未持久化的 email 字段", () => {
    expect(
      registerRequestSchema.safeParse({
        username: "alice",
        password: "secret1",
        email: "alice@example.com",
      }).success,
    ).toBe(false);
  });

  it("更新当前用户接口不接受不可更新的 username 字段", () => {
    expect(updateMeSchema.safeParse({ username: "alice" }).success).toBe(false);
  });

  it("接受实际支持的注册与偏好字段", () => {
    expect(
      registerRequestSchema.safeParse({ username: "alice", password: "secret1" }).success,
    ).toBe(true);
    expect(updateMeSchema.safeParse({ language: "zh" }).success).toBe(true);
  });

  it("Agent 角色图片接受存储 key 与 null（恢复默认），拒绝外部 URL", () => {
    const key = `01900000-0000-7000-8000-000000000001/${"a".repeat(2)}/${"a".repeat(64)}.webp`;
    expect(updateMeSchema.safeParse({ agentAvatarKey: key }).success).toBe(true);
    expect(updateMeSchema.safeParse({ agentAvatarKey: null }).success).toBe(true);
    expect(updateMeSchema.safeParse({ agentAvatarKey: "https://example.com/a.webp" }).success).toBe(false);
  });
});

describe("用户名归一化与密码原样保留", () => {
  it("登录用户名去首尾空白，密码不 trim", () => {
    const parsed = loginRequestSchema.parse({
      username: "  Alice  ",
      password: " secret ",
    });
    expect(parsed).toEqual({ username: "Alice", password: " secret " });
  });

  it("登录拒绝空白用户名与空密码", () => {
    expect(loginRequestSchema.safeParse({ username: "   ", password: "secret1" }).success).toBe(false);
    expect(loginRequestSchema.safeParse({ username: "alice", password: "" }).success).toBe(false);
  });

  it("注册用户名去首尾空白，密码不 trim；空白用户名被拒绝", () => {
    const parsed = registerRequestSchema.parse({
      username: "  new-user  ",
      password: "  secret  ",
    });
    expect(parsed).toEqual({ username: "new-user", password: "  secret  " });
    expect(
      registerRequestSchema.safeParse({ username: "   ", password: "secret1" }).success,
    ).toBe(false);
  });
});

describe("密码 72 字节上限覆盖所有入口", () => {
  it("登录密码恰好 72 字节通过，73 字节拒绝", () => {
    expect(
      loginRequestSchema.safeParse({ username: "alice", password: "a".repeat(72) }).success,
    ).toBe(true);
    expect(
      loginRequestSchema.safeParse({ username: "alice", password: "a".repeat(73) }).success,
    ).toBe(false);
  });

  it("改密旧密码超过 72 字节被拒绝（即使新密码合法）", () => {
    expect(
      updateMeSchema.safeParse({
        password: "new-secret",
        oldPassword: "a".repeat(72),
      }).success,
    ).toBe(true);
    expect(
      updateMeSchema.safeParse({
        password: "new-secret",
        oldPassword: "a".repeat(73),
      }).success,
    ).toBe(false);
  });
});
