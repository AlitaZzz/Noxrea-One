/**
 * 渠道 / 渠道模型冷却（specs/platform/admin-channels-models.md 规则 12）：
 * 状态码判定、Retry-After 解析（秒 / HTTP 日期 / 上下限）、TTL 计算、
 * Redis 键区分（401/403/429 渠道键，404 渠道模型键）、查询双键与 fail-open。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getRequestPathRedis: vi.fn(),
  logEvent: vi.fn(),
}));

vi.mock("@server/core/redis/client", () => ({
  getRequestPathRedis: mocks.getRequestPathRedis,
}));
vi.mock("@server/core/logger/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/core/logger/utils")>();
  return { ...actual, logEvent: mocks.logEvent };
});

import {
  clearCooldownForChannelModel,
  clearCooldownsForChannel,
  cooldownTtlSeconds,
  isCooldownStatus,
  isRouteCooling,
  parseRetryAfterSeconds,
  recordRouteCooldown,
} from "@server/services/platform/cooldown";

function fakeRedis() {
  return {
    ttl: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("isCooldownStatus", () => {
  it("仅 401 / 403 / 404 / 429 触发冷却", () => {
    expect([401, 403, 404, 429].map(isCooldownStatus)).toEqual([true, true, true, true]);
    expect([400, 408, 422, 425, 500, 302, 200].map(isCooldownStatus)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("parseRetryAfterSeconds", () => {
  it("解析数字秒数并限制在 1..3600", () => {
    expect(parseRetryAfterSeconds("120")).toBe(120);
    expect(parseRetryAfterSeconds(" 45 ")).toBe(45);
    expect(parseRetryAfterSeconds("0")).toBe(1);
    expect(parseRetryAfterSeconds("99999")).toBe(3600);
  });

  it("解析 HTTP 日期，按 now 计算剩余秒数并限制在 1..3600", () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    expect(parseRetryAfterSeconds(new Date(now + 45_000).toUTCString(), now)).toBe(45);
    expect(parseRetryAfterSeconds(new Date(now + 500).toUTCString(), now)).toBe(1);
    expect(parseRetryAfterSeconds(new Date(now - 10_000).toUTCString(), now)).toBe(1);
    expect(parseRetryAfterSeconds(new Date(now + 10 * 3600 * 1000).toUTCString(), now)).toBe(3600);
  });

  it("空值或无法解析返回 null", () => {
    expect(parseRetryAfterSeconds(null)).toBeNull();
    expect(parseRetryAfterSeconds(undefined)).toBeNull();
    expect(parseRetryAfterSeconds("")).toBeNull();
    expect(parseRetryAfterSeconds("   ")).toBeNull();
    expect(parseRetryAfterSeconds("abc")).toBeNull();
  });
});

describe("cooldownTtlSeconds", () => {
  it("401 / 403 冷却渠道 10 分钟，404 冷却渠道模型 10 分钟", () => {
    expect(cooldownTtlSeconds(401, null)).toBe(600);
    expect(cooldownTtlSeconds(403, "999")).toBe(600);
    expect(cooldownTtlSeconds(404, null)).toBe(600);
  });

  it("429 取 Retry-After 或默认 30 秒，上限 1 小时", () => {
    expect(cooldownTtlSeconds(429, null)).toBe(30);
    expect(cooldownTtlSeconds(429, "invalid")).toBe(30);
    expect(cooldownTtlSeconds(429, "90")).toBe(90);
    expect(cooldownTtlSeconds(429, "7200")).toBe(3600);
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    expect(cooldownTtlSeconds(429, new Date(now + 12_000).toUTCString(), now)).toBe(12);
  });
});

describe("isRouteCooling", () => {
  it("查询渠道键与渠道模型键，任一 ttl > 0 即冷却", async () => {
    const redis = fakeRedis();
    mocks.getRequestPathRedis.mockReturnValue(redis);
    redis.ttl.mockResolvedValueOnce(120).mockResolvedValueOnce(-2);
    await expect(isRouteCooling("ch-1", "cm-1")).resolves.toBe(true);
    expect(redis.ttl).toHaveBeenNthCalledWith(1, "leosa:cooldown:channel:ch-1");
    expect(redis.ttl).toHaveBeenNthCalledWith(2, "leosa:cooldown:channel_model:cm-1");

    redis.ttl.mockReset();
    redis.ttl.mockResolvedValueOnce(-2).mockResolvedValueOnce(60);
    await expect(isRouteCooling("ch-1", "cm-1")).resolves.toBe(true);

    redis.ttl.mockReset();
    redis.ttl.mockResolvedValueOnce(-2).mockResolvedValueOnce(-1);
    await expect(isRouteCooling("ch-1", "cm-1")).resolves.toBe(false);
  });

  it("Redis 未初始化时 fail-open 返回 false 并记录 warn", async () => {
    mocks.getRequestPathRedis.mockReturnValue(null);
    await expect(isRouteCooling("ch-1", "cm-1")).resolves.toBe(false);
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "platform.cooldown",
      expect.objectContaining({ level: "warn", stage: "redis_unavailable", operation: "read" }),
    );
  });

  it("Redis 查询抛错时 fail-open 返回 false 并记录 warn", async () => {
    const redis = fakeRedis();
    mocks.getRequestPathRedis.mockReturnValue(redis);
    redis.ttl.mockRejectedValue(new Error("connection lost"));
    await expect(isRouteCooling("ch-1", "cm-1")).resolves.toBe(false);
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "platform.cooldown",
      expect.objectContaining({ level: "warn", stage: "read_failed" }),
    );
  });
});

describe("recordRouteCooldown", () => {
  it("404 写渠道模型键，401 / 403 / 429 写渠道键", async () => {
    const redis = fakeRedis();
    mocks.getRequestPathRedis.mockReturnValue(redis);
    redis.set.mockResolvedValue("OK");

    await recordRouteCooldown({ status: 404, channelId: "ch-1", channelModelId: "cm-1" });
    expect(redis.set).toHaveBeenLastCalledWith("leosa:cooldown:channel_model:cm-1", "1", "EX", 600);

    await recordRouteCooldown({ status: 401, channelId: "ch-1", channelModelId: "cm-1" });
    expect(redis.set).toHaveBeenLastCalledWith("leosa:cooldown:channel:ch-1", "1", "EX", 600);

    await recordRouteCooldown({ status: 403, channelId: "ch-1", channelModelId: "cm-1" });
    expect(redis.set).toHaveBeenLastCalledWith("leosa:cooldown:channel:ch-1", "1", "EX", 600);

    await recordRouteCooldown({ status: 429, channelId: "ch-1", channelModelId: "cm-1", retryAfter: "90" });
    expect(redis.set).toHaveBeenLastCalledWith("leosa:cooldown:channel:ch-1", "1", "EX", 90);

    await recordRouteCooldown({ status: 429, channelId: "ch-1", channelModelId: "cm-1" });
    expect(redis.set).toHaveBeenLastCalledWith("leosa:cooldown:channel:ch-1", "1", "EX", 30);
  });

  it("Redis 未初始化或写入失败时不抛错并记录 warn", async () => {
    mocks.getRequestPathRedis.mockReturnValue(null);
    await expect(
      recordRouteCooldown({ status: 401, channelId: "ch-1", channelModelId: "cm-1" }),
    ).resolves.toBeUndefined();
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "platform.cooldown",
      expect.objectContaining({ level: "warn", stage: "redis_unavailable", operation: "write" }),
    );

    const redis = fakeRedis();
    mocks.getRequestPathRedis.mockReturnValue(redis);
    redis.set.mockRejectedValue(new Error("write failed"));
    await expect(
      recordRouteCooldown({ status: 429, channelId: "ch-1", channelModelId: "cm-1" }),
    ).resolves.toBeUndefined();
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "platform.cooldown",
      expect.objectContaining({ level: "warn", stage: "write_failed" }),
    );
  });
});

describe("冷却清除", () => {
  it("保存渠道后清除渠道键及其下全部渠道模型键", async () => {
    const redis = fakeRedis();
    mocks.getRequestPathRedis.mockReturnValue(redis);
    redis.del.mockResolvedValue(3);

    await clearCooldownsForChannel("ch-1", ["cm-1", "cm-2"]);
    expect(redis.del).toHaveBeenCalledWith(
      "leosa:cooldown:channel:ch-1",
      "leosa:cooldown:channel_model:cm-1",
      "leosa:cooldown:channel_model:cm-2",
    );
  });

  it("保存渠道模型后清除该渠道模型键", async () => {
    const redis = fakeRedis();
    mocks.getRequestPathRedis.mockReturnValue(redis);
    redis.del.mockResolvedValue(1);

    await clearCooldownForChannelModel("cm-1");
    expect(redis.del).toHaveBeenCalledWith("leosa:cooldown:channel_model:cm-1");
  });

  it("Redis 未初始化或删除失败时不抛错并记录 warn", async () => {
    mocks.getRequestPathRedis.mockReturnValue(null);
    await expect(clearCooldownsForChannel("ch-1", ["cm-1"])).resolves.toBeUndefined();
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "platform.cooldown",
      expect.objectContaining({
        level: "warn",
        stage: "redis_unavailable",
        operation: "clear",
        channelId: "ch-1",
      }),
    );

    const redis = fakeRedis();
    mocks.getRequestPathRedis.mockReturnValue(redis);
    redis.del.mockRejectedValue(new Error("delete failed"));
    await expect(clearCooldownForChannelModel("cm-1")).resolves.toBeUndefined();
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "platform.cooldown",
      expect.objectContaining({
        level: "warn",
        stage: "clear_failed",
        channelModelId: "cm-1",
        error: "delete failed",
      }),
    );
  });
});
