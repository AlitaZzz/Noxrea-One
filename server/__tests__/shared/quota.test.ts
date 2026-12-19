/**
 * 配额共享契约（shared/quota.ts）：MB 上限、字节换算与有效配额解析；
 * 服务端用户读写与管理端展示必须使用同一换算口径。
 */
import {
  MAX_QUOTA_MB,
  QUOTA_BYTES_PER_MB,
  quotaBytesToMb,
  quotaMbToBytes,
  quotaDisplayBytes,
  quotaMbToBytesBigInt,
  resolveEffectiveQuota,
  resolveQuotaBytes,
} from "@leosa/shared/quota";
import { describe, expect, it } from "vitest";

describe("配额换算", () => {
  it("MB 与字节互转使用 1024² 口径", () => {
    expect(QUOTA_BYTES_PER_MB).toBe(1024 * 1024);
    expect(quotaMbToBytes(0)).toBe(0);
    expect(quotaMbToBytes(15)).toBe(15 * 1024 * 1024);
    expect(quotaMbToBytesBigInt(15)).toBe(BigInt(15 * 1024 * 1024));
    expect(quotaMbToBytesBigInt(0)).toBe(0n);
  });

  it("MAX_QUOTA_MB 换算字节仍在 Number 安全整数域，上限 +1 越界", () => {
    expect(MAX_QUOTA_MB).toBeGreaterThan(0);
    expect(Number.isSafeInteger(quotaMbToBytes(MAX_QUOTA_MB))).toBe(true);
    expect(Number.isSafeInteger(quotaMbToBytes(MAX_QUOTA_MB + 1))).toBe(false);
    expect(quotaMbToBytesBigInt(MAX_QUOTA_MB)).toBe(BigInt(quotaMbToBytes(MAX_QUOTA_MB)));
  });

  it("字节展示为 MB 时四舍五入到整数", () => {
    expect(quotaBytesToMb(0)).toBe(0);
    expect(quotaBytesToMb(15 * 1024 * 1024)).toBe(15);
    expect(quotaBytesToMb(15.4 * 1024 * 1024)).toBe(15);
    expect(quotaBytesToMb(15.6 * 1024 * 1024)).toBe(16);
    expect(quotaBytesToMb(1024 * 1024 - 1)).toBe(1);
  });
});

describe("resolveEffectiveQuota", () => {
  const globalBytes = 10 * 1024 * 1024 * 1024;

  it("有专属覆盖时优先使用覆盖值", () => {
    const quotaBytes = 2 * 1024 * 1024 * 1024;
    expect(resolveEffectiveQuota(quotaBytes, globalBytes)).toEqual({
      effectiveQuotaBytes: quotaBytes,
      quotaSource: "override",
    });
  });

  it("无专属覆盖时跟随全局默认", () => {
    expect(resolveEffectiveQuota(null, globalBytes)).toEqual({
      effectiveQuotaBytes: globalBytes,
      quotaSource: "global",
    });
  });

  it("覆盖值为 0 视为不限量且来源仍为 override", () => {
    expect(resolveEffectiveQuota(0, globalBytes)).toEqual({
      effectiveQuotaBytes: null,
      quotaSource: "override",
    });
  });

  it("全局默认 0 视为不限量且来源为 global", () => {
    expect(resolveEffectiveQuota(null, 0)).toEqual({
      effectiveQuotaBytes: null,
      quotaSource: "global",
    });
  });
});

describe("resolveQuotaBytes / quotaDisplayBytes", () => {
  const globalBytes = 10 * 1024 * 1024 * 1024;

  it("专属覆盖优先于全局默认，null 回退全局默认", () => {
    expect(resolveQuotaBytes(0, globalBytes)).toBe(0);
    expect(resolveQuotaBytes(2 * 1024 * 1024 * 1024, globalBytes)).toBe(2 * 1024 * 1024 * 1024);
    expect(resolveQuotaBytes(null, globalBytes)).toBe(globalBytes);
  });

  it("0 与非正数对外展示为 null（不限量），正数字节原样输出", () => {
    expect(quotaDisplayBytes(0)).toBeNull();
    expect(quotaDisplayBytes(-1)).toBeNull();
    expect(quotaDisplayBytes(1)).toBe(1);
    expect(quotaDisplayBytes(globalBytes)).toBe(globalBytes);
  });
});
