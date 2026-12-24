/**
 * Per-user 存储配额单点单测（specs/storage/storage-user-quota.md）：
 * 聚合口径（SUM→Number、BigInt 列安全域换算）、MB→字节换算、
 * 专属覆盖优先于全局默认（COALESCE 级联，0 亦为显式覆盖）、
 * 大小已知通道预检（边界相等放行、不限量短路不触库）、
 * 二元门槛（0=不限量永不触发、恰好占满拒绝）、
 * me 摘要序列化（配置哨兵 0 → null，不出配置域）。
 */
import { testUid } from "../../helpers/test-ids";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  aggregate: vi.fn(),
  findUnique: vi.fn(),
  userFindUnique: vi.fn(),
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {
    fileObject: { findUnique: mocks.findUnique, aggregate: mocks.aggregate },
    user: { findUnique: mocks.userFindUnique },
  },
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());

import {
  findQuotaGateViolation,
  findQuotaViolation,
  getQuotaBytes,
  getStorageSummary,
  getUserUsage,
} from "@server/services/storage/quota";
import { resetTestSettings } from "../../helpers/settings";

const MB = 1024 * 1024;

beforeEach(() => {
  vi.clearAllMocks();
  resetTestSettings();
  mocks.aggregate.mockResolvedValue({ _sum: { size: null } });
  mocks.findUnique.mockResolvedValue(null);
  mocks.userFindUnique.mockResolvedValue(null);
});

describe("getUserUsage", () => {
  it("按用户 SUM(size) 聚合，BigInt 转 Number", async () => {
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: 1234n } });
    await expect(getUserUsage(testUid(7))).resolves.toBe(1234);
    expect(mocks.aggregate.mock.calls[0][0]).toEqual({ _sum: { size: true }, where: { userId: "01900000-0000-7000-8000-000000000007" } });
  });

  it("无行（SUM 为 null）按 0 计", async () => {
    await expect(getUserUsage(testUid(7))).resolves.toBe(0);
  });
});

describe("getQuotaBytes", () => {
  it("无覆盖时按全局默认 MB 值换算为字节", async () => {
    resetTestSettings({ "storage.quota.default_mb": 2 });
    await expect(getQuotaBytes(testUid(7))).resolves.toBe(2 * MB);
    expect(mocks.userFindUnique).toHaveBeenCalledWith({
      where: { id: testUid(7) },
      select: { quotaBytes: true },
    });
  });

  it("默认全局配额为 20 GB（20480 MB）", async () => {
    await expect(getQuotaBytes(testUid(7))).resolves.toBe(20 * 1024 * MB);
  });

  it("全局不限量哨兵 0 即 0 字节", async () => {
    resetTestSettings({ "storage.quota.default_mb": 0 });
    await expect(getQuotaBytes(testUid(7))).resolves.toBe(0);
  });

  it("专属覆盖优先于全局默认，BigInt 列转 Number", async () => {
    resetTestSettings({ "storage.quota.default_mb": 2 });
    mocks.userFindUnique.mockResolvedValueOnce({ quotaBytes: BigInt(3 * MB) });
    await expect(getQuotaBytes(testUid(7))).resolves.toBe(3 * MB);
  });

  it("专属覆盖 0 为显式不限量（压过全局限量）", async () => {
    resetTestSettings({ "storage.quota.default_mb": 5 });
    mocks.userFindUnique.mockResolvedValueOnce({ quotaBytes: BigInt(0) });
    await expect(getQuotaBytes(testUid(7))).resolves.toBe(0);
  });

  it("覆盖为 null（或用户行不存在）回落全局默认", async () => {
    resetTestSettings({ "storage.quota.default_mb": 4 });
    mocks.userFindUnique.mockResolvedValueOnce({ quotaBytes: null });
    await expect(getQuotaBytes(testUid(7))).resolves.toBe(4 * MB);
  });
});

describe("findQuotaViolation（大小已知通道）", () => {
  it("不限量（0）短路放行，不触聚合查询", async () => {
    resetTestSettings({ "storage.quota.default_mb": 0 });
    await expect(findQuotaViolation(testUid(7), 100)).resolves.toBeNull();
    expect(mocks.aggregate).not.toHaveBeenCalled();
  });

  it("已用 + 增量 > 配额：返回用量上下文", async () => {
    resetTestSettings({ "storage.quota.default_mb": 1 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(819200) } });
    await expect(findQuotaViolation(testUid(7), 300000)).resolves.toEqual({
      usedBytes: 819200,
      quotaBytes: MB,
    });
  });

  it("边界相等（used + size == quota）放行", async () => {
    resetTestSettings({ "storage.quota.default_mb": 1 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(MB - 5) } });
    await expect(findQuotaViolation(testUid(7), 5)).resolves.toBeNull();
  });

  it("BigInt 大值：MAX_SAFE_INTEGER 量级精确换算；注册表上限处边界相等放行（验收标准 4）", async () => {
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(Number.MAX_SAFE_INTEGER) } });
    await expect(getUserUsage(testUid(7))).resolves.toBe(Number.MAX_SAFE_INTEGER);

    // registry 上限 MB（MAX_SAFE_INTEGER / 1024² 向下取整 = 8589934591）换算字节 = 2^53 − 2^20，安全域内
    resetTestSettings({ "storage.quota.default_mb": 8589934591 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(9007198206162944 - 5) } });
    await expect(findQuotaViolation(testUid(7), 5)).resolves.toBeNull();
  });

  it("幂等重添加豁免：dedupeHash 命中既有行放行，不触聚合查询", async () => {
    resetTestSettings({ "storage.quota.default_mb": 1 });
    // 用量已恰好占满：无豁免即拒绝，豁免后放行构成有效判别
    mocks.findUnique.mockResolvedValueOnce({ userId: "01900000-0000-7000-8000-000000000007", hash: "h", size: BigInt(100) });
    await expect(findQuotaViolation(testUid(7), 5, { dedupeHash: "h" })).resolves.toBeNull();
    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000007", hash: "h" } },
    });
    expect(mocks.aggregate).not.toHaveBeenCalled();
  });

  it("dedupeHash 未命中（净增内容）：正常判定并携带用量上下文", async () => {
    resetTestSettings({ "storage.quota.default_mb": 1 });
    mocks.findUnique.mockResolvedValueOnce(null);
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(819200) } });
    await expect(findQuotaViolation(testUid(7), 300000, { dedupeHash: "h" })).resolves.toEqual({
      usedBytes: 819200,
      quotaBytes: MB,
    });
  });

  it("专属覆盖生效：全局不限量但用户被设 1 MB 时仍按覆盖判定", async () => {
    resetTestSettings({ "storage.quota.default_mb": 0 });
    mocks.userFindUnique.mockResolvedValueOnce({ quotaBytes: BigInt(MB) });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(819200) } });
    await expect(findQuotaViolation(testUid(7), 300000)).resolves.toEqual({
      usedBytes: 819200,
      quotaBytes: MB,
    });
  });

  it("专属覆盖 0（不限量）压过全局限量，不触聚合查询", async () => {
    resetTestSettings({ "storage.quota.default_mb": 1 });
    mocks.userFindUnique.mockResolvedValueOnce({ quotaBytes: BigInt(0) });
    await expect(findQuotaViolation(testUid(7), 300000)).resolves.toBeNull();
    expect(mocks.aggregate).not.toHaveBeenCalled();
  });
});

describe("findQuotaGateViolation（大小未知通道二元门槛）", () => {
  it("不限量（0）永不触发，不触聚合查询", async () => {
    resetTestSettings({ "storage.quota.default_mb": 0 });
    await expect(findQuotaGateViolation(testUid(7))).resolves.toBeNull();
    expect(mocks.aggregate).not.toHaveBeenCalled();
  });

  it("恰好占满（used == quota）拒绝：增量写入已无空间", async () => {
    resetTestSettings({ "storage.quota.default_mb": 1 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(MB) } });
    await expect(findQuotaGateViolation(testUid(7))).resolves.toEqual({ usedBytes: MB, quotaBytes: MB });
  });

  it("仍有余量（used < quota）放行", async () => {
    resetTestSettings({ "storage.quota.default_mb": 1 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(MB - 1) } });
    await expect(findQuotaGateViolation(testUid(7))).resolves.toBeNull();
  });

  it("专属覆盖参与二元门槛判定", async () => {
    mocks.userFindUnique.mockResolvedValueOnce({ quotaBytes: BigInt(MB) });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: BigInt(MB) } });
    await expect(findQuotaGateViolation(testUid(7))).resolves.toEqual({ usedBytes: MB, quotaBytes: MB });
  });
});

describe("getStorageSummary（me 响应摘要）", () => {
  it("限量：quotaBytes 为换算后的字节数", async () => {
    resetTestSettings({ "storage.quota.default_mb": 2 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: 1000n } });
    await expect(getStorageSummary(testUid(7))).resolves.toEqual({ usedBytes: 1000, quotaBytes: 2 * MB });
  });

  it("不限量：配置哨兵 0 转译为 null，不出配置域", async () => {
    resetTestSettings({ "storage.quota.default_mb": 0 });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: 1000n } });
    await expect(getStorageSummary(testUid(7))).resolves.toEqual({ usedBytes: 1000, quotaBytes: null });
  });

  it("专属覆盖 0 → null（不限量）", async () => {
    resetTestSettings({ "storage.quota.default_mb": 2 });
    mocks.userFindUnique.mockResolvedValueOnce({ quotaBytes: BigInt(0) });
    mocks.aggregate.mockResolvedValueOnce({ _sum: { size: 1000n } });
    await expect(getStorageSummary(testUid(7))).resolves.toEqual({ usedBytes: 1000, quotaBytes: null });
  });
});
