/**
 * 认证相关测试共用的 Prisma User 行夹具。
 * overrides 用 Partial<User> 约束：schema 字段漂移时编译期即报错，而非运行时。
 */
import type { User } from "@server/core/database/generated/client";

/** 登录/序列化路径用的 User 行夹具；overrides 覆盖本用例关心的字段。 */
export function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "01900000-0000-7000-8000-000000000007",
    username: "alice",
    hashedPassword: "h",
    role: "user",
    email: null,
    emailVerifiedAt: null,
    displayName: null,
    lastLoginAt: null,
    avatarKey: null,
    agentAvatarKey: null,
    theme: "dark",
    language: "zh",
    isActive: true,
    agentGenerationMode: "manual",
    quotaBytes: null,
    tokenVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}
