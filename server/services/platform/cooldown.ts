/**
 * 渠道 / 渠道模型冷却（specs/platform/admin-channels-models.md 规则 12）。
 * 记录在请求路径 Redis 上跨实例共享；Redis 未初始化或命令失败时 fail-open
 * （跳过冷却读写并记录 warn），绝不阻断请求。
 */
import { getRequestPathRedis } from "@server/core/redis/client";
import { logEvent, errText } from "@server/core/logger/utils";

const KEY_PREFIX = "leosa:cooldown:";
const CHANNEL_TTL_SECONDS = 10 * 60;
const CHANNEL_MODEL_TTL_SECONDS = 10 * 60;
const RATE_LIMIT_DEFAULT_SECONDS = 30;
const RATE_LIMIT_MAX_SECONDS = 60 * 60;

export type CooldownStatus = 401 | 403 | 404 | 429;

/** 触发冷却的上游状态码判定（规则 12） */
export function isCooldownStatus(status: number): status is CooldownStatus {
  return status === 401 || status === 403 || status === 404 || status === 429;
}

function channelKey(channelId: string): string {
  return `${KEY_PREFIX}channel:${channelId}`;
}

function channelModelKey(channelModelId: string): string {
  return `${KEY_PREFIX}channel_model:${channelModelId}`;
}

/** 解析 Retry-After：秒数或 HTTP 日期，返回秒数（上限 1 小时）；无效返回 null */
export function parseRetryAfterSeconds(
  value: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    if (!Number.isFinite(seconds)) return null;
    return Math.min(RATE_LIMIT_MAX_SECONDS, Math.max(1, Math.floor(seconds)));
  }
  const dateMs = Date.parse(raw);
  if (!Number.isFinite(dateMs)) return null;
  const seconds = Math.ceil((dateMs - nowMs) / 1000);
  return Math.min(RATE_LIMIT_MAX_SECONDS, Math.max(1, seconds));
}

/** 按触发状态计算冷却秒数 */
export function cooldownTtlSeconds(
  status: CooldownStatus,
  retryAfterHeader: string | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (status === 401 || status === 403) return CHANNEL_TTL_SECONDS;
  if (status === 404) return CHANNEL_MODEL_TTL_SECONDS;
  return parseRetryAfterSeconds(retryAfterHeader, nowMs) ?? RATE_LIMIT_DEFAULT_SECONDS;
}

/** 该线路当前是否处于冷却期（查询渠道冷却与渠道模型冷却两个键） */
export async function isRouteCooling(channelId: string, channelModelId: string): Promise<boolean> {
  const redis = getRequestPathRedis();
  if (!redis) {
    logEvent("platform.cooldown", {
      level: "warn",
      stage: "redis_unavailable",
      operation: "read",
      channelId,
      channelModelId,
    });
    return false;
  }
  try {
    const [channelTtl, modelTtl] = await Promise.all([
      redis.ttl(channelKey(channelId)),
      redis.ttl(channelModelKey(channelModelId)),
    ]);
    return channelTtl > 0 || modelTtl > 0;
  } catch (err: unknown) {
    logEvent("platform.cooldown", {
      level: "warn",
      stage: "read_failed",
      channelId,
      channelModelId,
      error: errText(err),
    });
    return false;
  }
}

/** 记录一次冷却（401/403 冷却渠道，404 冷却渠道模型，429 冷却渠道） */
export async function recordRouteCooldown(input: {
  status: CooldownStatus;
  channelId: string;
  channelModelId: string;
  retryAfter?: string | null;
  nowMs?: number;
}): Promise<void> {
  const redis = getRequestPathRedis();
  if (!redis) {
    logEvent("platform.cooldown", {
      level: "warn",
      stage: "redis_unavailable",
      operation: "write",
      status: input.status,
      channelId: input.channelId,
      channelModelId: input.channelModelId,
    });
    return;
  }
  const ttl = cooldownTtlSeconds(input.status, input.retryAfter, input.nowMs);
  const key = input.status === 404 ? channelModelKey(input.channelModelId) : channelKey(input.channelId);
  try {
    await redis.set(key, "1", "EX", ttl);
  } catch (err: unknown) {
    logEvent("platform.cooldown", {
      level: "warn",
      stage: "write_failed",
      status: input.status,
      channelId: input.channelId,
      channelModelId: input.channelModelId,
      error: errText(err),
    });
  }
}

async function deleteCooldownKeys(
  keys: string[],
  context: Record<string, unknown>,
): Promise<void> {
  const redis = getRequestPathRedis();
  if (!redis) {
    logEvent("platform.cooldown", {
      level: "warn",
      stage: "redis_unavailable",
      operation: "clear",
      ...context,
    });
    return;
  }
  try {
    await redis.del(...keys);
  } catch (err: unknown) {
    logEvent("platform.cooldown", {
      level: "warn",
      stage: "clear_failed",
      ...context,
      error: errText(err),
    });
  }
}

/** 管理员保存渠道配置后清除该渠道及其下全部渠道模型的冷却记录（规则 12） */
export async function clearCooldownsForChannel(
  channelId: string,
  channelModelIds: readonly string[],
): Promise<void> {
  await deleteCooldownKeys(
    [channelKey(channelId), ...channelModelIds.map(channelModelKey)],
    { channelId },
  );
}

/** 管理员保存渠道模型配置后清除该渠道模型的冷却记录（规则 12） */
export async function clearCooldownForChannelModel(channelModelId: string): Promise<void> {
  await deleteCooldownKeys([channelModelKey(channelModelId)], { channelModelId });
}
