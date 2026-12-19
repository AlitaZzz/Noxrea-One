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
