/**
 * 试抓取独立限频（specs/platform/inspiration-hub.md 规则 6 / 7）：
 * 每管理员每分钟 10 次，多副本共享 Redis 滑动窗口计数。
 * 复用请求路径 Redis 与 RedisRateLimitStore；Redis 抖动时 fail-open 并节流日志。
 */
import type { Redis } from "ioredis";

import { logger } from "@server/core/logger";
import { RedisRateLimitStore } from "@server/core/ratelimit/redis-store";
import type { RateLimitResult } from "@server/core/ratelimit/types";
import { getRequestPathRedis } from "@server/core/redis/client";
import { createFailureLogThrottle } from "@server/core/redis/log-throttle";

import {
  INSPIRATION_TEST_FETCH_MAX_PER_MINUTE,
  INSPIRATION_TEST_FETCH_WINDOW_SECONDS,
} from "./constants";

let attachedClient: Redis | null = null;
let store: RedisRateLimitStore | null = null;
const shouldLogFailure = createFailureLogThrottle();

export async function checkInspirationTestFetchLimit(adminId: number): Promise<RateLimitResult> {
  const client = getRequestPathRedis();
  if (!client) {
    if (shouldLogFailure()) {
      logger.error("request-path redis unavailable; inspiration test-fetch rate limit failing open");
    }
    return { allowed: true };
  }
  if (attachedClient !== client || !store) {
    store = RedisRateLimitStore.attach(client);
    attachedClient = client;
  }
  try {
    return await store.check(`inspiration-test-fetch:${adminId}`, {
      maxRequests: INSPIRATION_TEST_FETCH_MAX_PER_MINUTE,
      windowSeconds: INSPIRATION_TEST_FETCH_WINDOW_SECONDS,
    });
  } catch (err) {
    if (shouldLogFailure()) {
      logger.error({ err }, "inspiration test-fetch rate limit store unavailable; failing open");
    }
    return { allowed: true };
  }
}
