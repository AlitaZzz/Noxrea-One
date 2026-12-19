/**
 * 密码哈希/校验的 bcrypt 72 字节边界回归：
 * 哈希侧超限 fail-fast，校验侧超限直接不匹配，杜绝 bcrypt 静默截断导致的尾缀命中。
 */
import { describe, expect, it } from "vitest";

import { hashPassword, verifyPassword } from "@server/core/auth/password";

describe("密码哈希 bcrypt 72 字节上限", () => {
  it("72 字节 ASCII 可哈希并校验；超过 72 字节的尾缀不能命中", async () => {
    const password = "a".repeat(72);
    const hash = await hashPassword(password);

    expect(hash.startsWith("$2")).toBe(true);
    await expect(verifyPassword(password, hash)).resolves.toBe(true);
    await expect(verifyPassword(`${password}x`, hash)).resolves.toBe(false);
  });

  it("多字节字符按 NFC 后 UTF-8 字节计边界：中文 24 字通过、25 字拒绝", async () => {
    const ok = "密".repeat(24); // 72 字节
    const hash = await hashPassword(ok);
    await expect(verifyPassword(ok, hash)).resolves.toBe(true);

    await expect(hashPassword("密".repeat(25))).rejects.toThrow(RangeError);
    await expect(verifyPassword("密".repeat(25), hash)).resolves.toBe(false);
  });

  it("emoji 18 个（72 字节）通过、19 个（76 字节）拒绝", async () => {
    const ok = "😀".repeat(18);
    const hash = await hashPassword(ok);
    await expect(verifyPassword(ok, hash)).resolves.toBe(true);

    await expect(hashPassword("😀".repeat(19))).rejects.toThrow(RangeError);
    await expect(verifyPassword("😀".repeat(19), hash)).resolves.toBe(false);
  });

  it("NFC 规范化先于字节上限判定，分解形式与预组合形式一致", async () => {
    // 原始 73 字节（70 + e + U+0301），NFC 后 72 字节（70 + é），应允许
    const decomposed = "a".repeat(70) + "e\u0301";
    const composed = "a".repeat(70) + "\u00e9";
    const hash = await hashPassword(decomposed);

    await expect(verifyPassword(composed, hash)).resolves.toBe(true);
    // 超过上限的分解形式归一化后仍超出，哈希侧拒绝
    await expect(hashPassword(decomposed + "b")).rejects.toThrow(RangeError);
  });

  it("哈希侧超过 72 字节 fail-fast 抛 RangeError", async () => {
    await expect(hashPassword("a".repeat(73))).rejects.toThrow(RangeError);
  });
});
