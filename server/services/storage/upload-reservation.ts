/**
 * 直传 staging 配额预占（Redis）。
 *
 * 直传票据签发到 complete 之间，申报字节尚未进入 file_objects；仅按当前用量检查
 * 配额会让多个在途票据同时超发。预占把每张未完成票据的申报大小原子计入用户额度，
 * complete 以真实字节数复检后释放，失败/过期预留由时间戳清理，不依赖手工回收。
 *
 * 原子性由 Lua 脚本保证（同一用户的键带相同 hash tag，兼容 Redis Cluster）：
 * - 先清理分数（到期时间）早于当前时刻的预留，再汇总剩余预留；
 * - usedBytes + reserved + incoming > quotaBytes 时拒绝且不写入；
 * - 接受时写入预留并刷新两个键的过期时间（最晚预留到期后整体自动消失）。
 *
 * 预占只约束票据签发；配额初值来自数据库 SUM，与并发落库之间仍可能存在既有口径下
 * 的窗口，complete 的真实字节数复检始终是最终权威。Redis 不可用时返回 unavailable，
 * 由调用方 fail-closed，不允许绕过配额签发新票据。
 */
import { getRequestPathRedis } from "@server/core/redis/client";
import { logger } from "@server/core/logger";
import { CAPABILITY_URL_TTL_SECONDS } from "./signing";

/** 预留有效期：覆盖预签名 PUT URL 寿命并留出 complete 提交余量；过期项在下次预留时惰性清理 */
export const STAGING_RESERVATION_TTL_SECONDS = CAPABILITY_URL_TTL_SECONDS + 5 * 60;
const TTL_MS = STAGING_RESERVATION_TTL_SECONDS * 1000;

const KEY_PREFIX = "leosa:upload-staging-reservation";
const zKeyOf = (userId: string): string => `${KEY_PREFIX}:{${userId}}:z`;
const hKeyOf = (userId: string): string => `${KEY_PREFIX}:{${userId}}:h`;

const RESERVE_SCRIPT = `
local zkey = KEYS[1]
local hkey = KEYS[2]
local now = tonumber(ARGV[1])
local ttl_ms = tonumber(ARGV[2])
local quota = tonumber(ARGV[3])
local used = tonumber(ARGV[4])
local incoming = tonumber(ARGV[5])
local staging_key = ARGV[6]

local expired = redis.call('ZRANGEBYSCORE', zkey, '-inf', now)
for _, member in ipairs(expired) do
  redis.call('ZREM', zkey, member)
  redis.call('HDEL', hkey, member)
end

local active = redis.call('ZRANGE', zkey, 0, -1)
local reserved = 0
for _, member in ipairs(active) do
  local raw = redis.call('HGET', hkey, member)
  if raw then
    reserved = reserved + tonumber(raw)
  end
end

if used + reserved + incoming > quota then
  return {0, reserved}
end

local expires_at = now + ttl_ms
redis.call('ZADD', zkey, expires_at, staging_key)
redis.call('HSET', hkey, staging_key, tostring(incoming))
local ttl_seconds = math.ceil(ttl_ms / 1000)
redis.call('EXPIRE', zkey, ttl_seconds)
redis.call('EXPIRE', hkey, ttl_seconds)
return {1, reserved + incoming}
`;

export type StagingReservationResult =
  | { ok: true }
  | { ok: false; reason: "quota"; reservedBytes: number }
  | { ok: false; reason: "unavailable" };

/** 原子预占 staging 申报字节；不足时返回 quota，Redis 故障返回 unavailable */
export async function reserveStagingUpload(params: {
  userId: string;
  stagingKey: string;
  size: number;
  usedBytes: number;
  quotaBytes: number;
}): Promise<StagingReservationResult> {
  const redis = getRequestPathRedis();
  if (!redis) return { ok: false, reason: "unavailable" };
  try {
    const result = await redis.eval(
      RESERVE_SCRIPT,
      2,
      zKeyOf(params.userId),
      hKeyOf(params.userId),
      String(Date.now()),
      String(TTL_MS),
      String(params.quotaBytes),
      String(params.usedBytes),
      String(params.size),
      params.stagingKey,
    );
    if (!Array.isArray(result) || result.length < 2) {
      logger.warn({ user: params.userId }, "upload staging reservation returned malformed result");
      return { ok: false, reason: "unavailable" };
    }
    const reservedBytes = Number(result[1]);
    if (!Number.isFinite(reservedBytes)) {
      logger.warn({ user: params.userId, result }, "upload staging reservation returned non-numeric usage");
      return { ok: false, reason: "unavailable" };
    }
    return Number(result[0]) === 1
      ? { ok: true }
      : { ok: false, reason: "quota", reservedBytes };
  } catch (err: unknown) {
    logger.warn({ err, user: params.userId }, "upload staging reservation unavailable");
    return { ok: false, reason: "unavailable" };
  }
}

/** 释放预留（幂等；缺失记录视为成功）。失败只留痕，预留会按 TTL 自动过期 */
export async function releaseStagingUpload(userId: string, stagingKey: string): Promise<void> {
  const redis = getRequestPathRedis();
  if (!redis) return;
  try {
    await redis.zrem(zKeyOf(userId), stagingKey);
    await redis.hdel(hKeyOf(userId), stagingKey);
  } catch (err: unknown) {
    logger.warn({ err, user: userId, staging: stagingKey }, "upload staging reservation release failed; ttl will reclaim");
  }
}
