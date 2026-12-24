/**
 * 直传 staging 配额预占单测：
 * Lua 原子脚本参数与返回值分派（放行 / 额度不足 / 异常响应 / Redis 不可用）、
 * 释放幂等与失败留痕（TTL 兜底）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getRequestPathRedis: vi.fn(),
  redis: { eval: vi.fn(), zrem: vi.fn(), hdel: vi.fn() },
}));

vi.mock("@server/core/redis/client", () => ({
  getRequestPathRedis: mocks.getRequestPathRedis,
}));
vi.mock("@server/core/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import {
  releaseStagingUpload,
  reserveStagingUpload,
  STAGING_RESERVATION_TTL_SECONDS,
} from "@server/services/storage/upload-reservation";

const PARAMS = {
  userId: "01900000-0000-7000-8000-000000000007",
  stagingKey: "staging/01900000-0000-7000-8000-000000000007/11111111-2222-3333-4444-555555555555",
  size: 500,
  usedBytes: 1000,
  quotaBytes: 10_000,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getRequestPathRedis.mockReturnValue(mocks.redis);
  mocks.redis.eval.mockResolvedValue([1, 500]);
  mocks.redis.zrem.mockResolvedValue(1);
  mocks.redis.hdel.mockResolvedValue(1);
});

describe("reserveStagingUpload", () => {
  it("原子脚本参数携带 now/ttl/quota/used/incoming/stagingKey 与用户键", async () => {
    await expect(reserveStagingUpload(PARAMS)).resolves.toEqual({ ok: true });
    expect(mocks.redis.eval).toHaveBeenCalledTimes(1);
    const [script, keyCount, zkey, hkey, ...args] = mocks.redis.eval.mock.calls[0];
    expect(script).toContain("ZRANGEBYSCORE");
    expect(script).toContain("ZADD");
    expect(script).toContain("EXPIRE");
    expect(keyCount).toBe(2);
    expect(zkey).toBe("leosa:upload-staging-reservation:{01900000-0000-7000-8000-000000000007}:z");
    expect(hkey).toBe("leosa:upload-staging-reservation:{01900000-0000-7000-8000-000000000007}:h");
    expect(args).toEqual([
      expect.any(String),
      String(STAGING_RESERVATION_TTL_SECONDS * 1000),
      String(PARAMS.quotaBytes),
      String(PARAMS.usedBytes),
      String(PARAMS.size),
      PARAMS.stagingKey,
    ]);
  });

  it("脚本判定额度不足（含在途预留）返回 quota 与已预占字节数", async () => {
    mocks.redis.eval.mockResolvedValueOnce([0, 9500]);
    await expect(reserveStagingUpload(PARAMS)).resolves.toEqual({
      ok: false,
      reason: "quota",
      reservedBytes: 9500,
    });
  });

  it("Redis 未初始化时返回 unavailable（调用方 fail-closed）", async () => {
    mocks.getRequestPathRedis.mockReturnValueOnce(null);
    await expect(reserveStagingUpload(PARAMS)).resolves.toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(mocks.redis.eval).not.toHaveBeenCalled();
  });

  it("命令异常与畸形返回值均归为 unavailable", async () => {
    mocks.redis.eval.mockRejectedValueOnce(new Error("redis down"));
    await expect(reserveStagingUpload(PARAMS)).resolves.toEqual({ ok: false, reason: "unavailable" });
    mocks.redis.eval.mockResolvedValueOnce("unexpected");
    await expect(reserveStagingUpload(PARAMS)).resolves.toEqual({ ok: false, reason: "unavailable" });
    mocks.redis.eval.mockResolvedValueOnce([1, "nan"]);
    await expect(reserveStagingUpload(PARAMS)).resolves.toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("releaseStagingUpload", () => {
  it("按用户键移除 staging 成员的分数与大小记录", async () => {
    await releaseStagingUpload(PARAMS.userId, PARAMS.stagingKey);
    expect(mocks.redis.zrem).toHaveBeenCalledWith(
      "leosa:upload-staging-reservation:{01900000-0000-7000-8000-000000000007}:z",
      PARAMS.stagingKey,
    );
    expect(mocks.redis.hdel).toHaveBeenCalledWith(
      "leosa:upload-staging-reservation:{01900000-0000-7000-8000-000000000007}:h",
      PARAMS.stagingKey,
    );
  });

  it("Redis 缺失或命令失败不抛错（预留按 TTL 过期兜底）", async () => {
    mocks.getRequestPathRedis.mockReturnValueOnce(null);
    await expect(releaseStagingUpload(PARAMS.userId, PARAMS.stagingKey)).resolves.toBeUndefined();
    mocks.redis.zrem.mockRejectedValueOnce(new Error("redis down"));
    await expect(releaseStagingUpload(PARAMS.userId, PARAMS.stagingKey)).resolves.toBeUndefined();
  });
});
