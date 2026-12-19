/**
 * shared/auth 密码字节上限契约测试：
 * bcrypt 只处理前 72 字节，按 NFC 规范化后的 UTF-8 字节数统一判定。
 */
import { describe, expect, it } from "vitest";

import {
  AUTH_COOKIE_NAME,
  AUTH_PASSWORD_MAX_BYTES,
  isPasswordWithinMaxBytes,
  normalizePassword,
  passwordByteLength,
} from "@leosa/shared/auth";

describe("密码规范化与字节长度", () => {
  it("常量与 bcrypt 72 字节上限一致", () => {
    expect(AUTH_PASSWORD_MAX_BYTES).toBe(72);
  });

  it("normalizePassword 做 NFC 规范化，组合字符与预组合字符归一", () => {
    const decomposed = "e\u0301";
    const composed = "\u00e9";
    expect(normalizePassword(decomposed)).toBe(composed);
    expect(normalizePassword(composed)).toBe(composed);
    expect(normalizePassword("abc")).toBe("abc");
  });

  it("passwordByteLength 统计 NFC 后 UTF-8 字节数", () => {
    expect(passwordByteLength("")).toBe(0);
    expect(passwordByteLength("abc")).toBe(3);
    expect(passwordByteLength("密码")).toBe(6);
    expect(passwordByteLength("😀")).toBe(4);
    // e + 组合重音：原始 3 字节，NFC 后合成为 2 字节
    expect(passwordByteLength("e\u0301")).toBe(2);
  });
});

describe("isPasswordWithinMaxBytes", () => {
  it("72 字节通过，73 字节拒绝", () => {
    expect(isPasswordWithinMaxBytes("a".repeat(71))).toBe(true);
    expect(isPasswordWithinMaxBytes("a".repeat(72))).toBe(true);
    expect(isPasswordWithinMaxBytes("a".repeat(73))).toBe(false);
  });

  it("多字节字符按真实 UTF-8 字节数计算", () => {
    // 中文每字 3 字节：24 字 = 72 字节通过，25 字 = 75 字节拒绝
    expect(isPasswordWithinMaxBytes("中".repeat(24))).toBe(true);
    expect(isPasswordWithinMaxBytes("中".repeat(25))).toBe(false);
    // emoji 每字 4 字节：18 个 = 72 字节通过，19 个 = 76 字节拒绝
    expect(isPasswordWithinMaxBytes("😀".repeat(18))).toBe(true);
    expect(isPasswordWithinMaxBytes("😀".repeat(19))).toBe(false);
  });
});

describe("会话 Cookie 契约", () => {
  it("认证 Cookie 名由共享契约统一提供", () => {
    expect(AUTH_COOKIE_NAME).toBe("leosa-auth-token");
  });
});
