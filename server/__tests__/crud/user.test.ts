/**
 * 用户表升级（specs/platform/user-table-upgrade.md）的真实库回归测试。
 * 锁定：首个注册用户自动 admin、并发首注册只有一个 admin、重名唯一约束识别、
 * lastLoginAt 写入、email 唯一约束、多个 NULL email 共存、toPublicUser 的 displayName 展示回退。
 */
import { newUuidV7 } from "@server/utils/uuid";
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../helpers/test-database";
import { makeUser } from "../helpers/user-fixture";

let prisma: PrismaClient | null = null;
let createUser: typeof import("@server/crud/user").createUser = null!;
let getUserByUsername: typeof import("@server/crud/user").getUserByUsername = null!;
let isUsernameTakenError: typeof import("@server/crud/user").isUsernameTakenError = null!;
let touchLastLogin: typeof import("@server/crud/user").touchLastLogin = null!;
let toPublicUser: typeof import("@server/crud/user").toPublicUser = null!;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  // helper 校验测试库、清空表并将 DATABASE_URL 临时指向测试库；环境变量就位后才能实例化客户端
  cleanup = await setupTestDatabase();
  const client = await import("@server/core/database/client");
  const crud = await import("@server/crud/user");
  prisma = client.prisma;
  createUser = crud.createUser;
  getUserByUsername = crud.getUserByUsername;
  isUsernameTakenError = crud.isUsernameTakenError;
  touchLastLogin = crud.touchLastLogin;
  toPublicUser = crud.toPublicUser;
}, 60_000);

// afterAll 必须在顶层注册：嵌套在 beforeAll 内注册不会生效，测试库连接与环境变量永远不会被清理
afterAll(async () => {
  await cleanup?.();
});

describe.skipIf(!databaseTestsEnabled)("用户表升级（真实 PostgreSQL 库）", () => {
  it("首个注册用户自动 admin，后续用户为 user", async () => {
    const first = await createUser({ username: "alice", hashedPassword: "h1" });
    const second = await createUser({ username: "bob", hashedPassword: "h2" });

    expect(first.role).toBe("admin");
    expect(second.role).toBe("user");
  });

  it("并发首注册全部成功且只产生一个 admin", async () => {
    // 清空用户表还原"首注册"前提；本文件其余用例不依赖已有用户
    await prisma!.user.deleteMany();

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => createUser({ username: `race-${i}`, hashedPassword: "h" })),
    );

    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await prisma!.user.count()).toBe(8);
    expect(await prisma!.user.count({ where: { role: "admin" } })).toBe(1);
  }, 60_000);

  it("重名注册撞用户名唯一约束，isUsernameTakenError 能识别；其他错误不误判", async () => {
    await createUser({ username: "dup-user", hashedPassword: "h" });

    // 用户名统一小写存储：大小写不同的同名同样冲突
    const error = await createUser({ username: "DUP-user", hashedPassword: "h" }).catch((e: unknown) => e);

    expect(isUsernameTakenError(error)).toBe(true);
    expect(isUsernameTakenError(new Error("boom"))).toBe(false);
    // email 唯一冲突不是用户名冲突
    await prisma!.user.update({ where: { username: "dup-user" }, data: { email: "dup@example.com" } });
    const emailError = await prisma!.user.create({
      data: { id: newUuidV7(), username: "other-name", hashedPassword: "h", email: "dup@example.com" },
    }).catch((e: unknown) => e);
    expect(isUsernameTakenError(emailError)).toBe(false);
  });

  it("email 唯一约束拒绝重复，多个 NULL email 共存", async () => {
    await createUser({ username: "with-mail-1", hashedPassword: "h" });
    await prisma!.user.update({ where: { username: "with-mail-1" }, data: { email: "a@example.com" } });

    await expect(prisma!.user.create({
      data: { id: newUuidV7(), username: "with-mail-2", hashedPassword: "h", email: "a@example.com" },
    })).rejects.toMatchObject({ code: "P2002" });

    // 两个未填 email（NULL）的用户共存不冲突
    const u2 = await createUser({ username: "null-mail-1", hashedPassword: "h" });
    const u3 = await createUser({ username: "null-mail-2", hashedPassword: "h" });
    expect(u2.email).toBeNull();
    expect(u3.email).toBeNull();
  });

  it("用户名写入与查询统一归一化：去首尾空白并转小写", async () => {
    const user = await createUser({ username: "  Trim-User  ", hashedPassword: "h" });
    expect(user.username).toBe("trim-user");

    const found = await getUserByUsername("  TRIM-USER ");
    expect(found?.id).toBe(user.id);
  });

  it("touchLastLogin 写入最后登录时间", async () => {
    const u = await createUser({ username: "login-time", hashedPassword: "h" });
    expect(u.lastLoginAt).toBeNull();

    await touchLastLogin(u.id);
    const fresh = await prisma!.user.findUnique({ where: { id: u.id } });
    expect(fresh?.lastLoginAt).not.toBeNull();
  });

  it("displayName 展示回退：为空时按 username，有值时保留", () => {
    expect(toPublicUser(makeUser()).displayName).toBe("alice");
    expect(toPublicUser(makeUser({ displayName: "Alice P" })).displayName).toBe("Alice P");
  });

  it("toPublicUser 暴露 email/role，且不泄漏 hashedPassword/tokenVersion 等内部字段", () => {
    const pub = toPublicUser(makeUser({
      hashedPassword: "secret-hash", role: "admin", email: "a@example.com", tokenVersion: 3,
    }));

    expect(pub).toMatchObject({ role: "admin", email: "a@example.com", agentAvatarKey: null });
    const serialized = JSON.stringify(pub);
    expect(serialized).not.toContain("secret-hash");
    expect(serialized).not.toContain("tokenVersion");
  });
});
