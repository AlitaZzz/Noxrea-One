/**
 * 分布式限流（Redis 滑动窗口）。
 *
 * 计数存放在 Redis，多副本共享同一配额；限流额度等业务策略来自 system_settings。
 * Redis 是请求路径上的旁路依赖：启动期建连失败直接让启动失败（与任务队列同口径），
 * 运行期命令失败则 fail-open 放行并记录错误——可用性优先，避免 Redis 抖动放大为
 * 全站登录 / 生成 / 媒体编辑不可用。命令失败与连接错误日志均按固定间隔去重。
 */
import { logger } from "@server/core/logger";
import { requireRequestPathRedis } from "@server/core/redis/client";
import { createFailureLogThrottle } from "@server/core/redis/log-throttle";
import { getSetting } from "@server/core/settings";

import { RedisRateLimitStore } from "./redis-store";
import type { RateLimitQuota, RateLimitResult, RateLimitStore } from "./types";

export type { RateLimitQuota, RateLimitResult, RateLimitStore } from "./types";

/**
 * 策略表是「业务入口 → 设置键」的唯一来源；策略名同时作为 Redis 键前缀
 * （login / register / generate / media-edit），避免名字与前缀两处维护、漂移。
 * 四个业务入口只负责限定身份类型（IP / userId）。
 */
const RATE_LIMIT_POLICIES = {
  login: {
    maxRequestsKey: "rate_limit.login_ip_max_requests",
    windowSecondsKey: "rate_limit.login_window_seconds",
  },
  register: {
    maxRequestsKey: "rate_limit.register_ip_max_requests",
    windowSecondsKey: "rate_limit.register_window_seconds",
  },
  generate: {
    maxRequestsKey: "rate_limit.generate_user_max_requests",
    windowSecondsKey: "rate_limit.generate_window_seconds",
  },
  "media-edit": {
    maxRequestsKey: "rate_limit.media_edit_user_max_requests",
    windowSecondsKey: "rate_limit.media_edit_window_seconds",
  },
  "public-inspiration": {
    maxRequestsKey: "rate_limit.public_inspiration_ip_max_requests",
    windowSecondsKey: "rate_limit.public_inspiration_window_seconds",
  },
} as const;

type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES;

let store: RateLimitStore | null = null;
const shouldLogFailure = createFailureLogThrottle();

async function checkPolicy(
  policyName: RateLimitPolicyName,
  identity: string,
): Promise<RateLimitResult> {
  // 未初始化属于启动流程不变量，必须抛出错误（async 入口会转成 rejection），
  // 不能落入 fail-open——否则忘记 bootstrap 时限流会静默失效。
  const activeStore = requireStore();
  const policy = RATE_LIMIT_POLICIES[policyName];
  const quota: RateLimitQuota = {
    maxRequests: getSetting(policy.maxRequestsKey),
    windowSeconds: getSetting(policy.windowSecondsKey),
  };
  try {
    return await activeStore.check(`${policyName}:${identity}`, quota);
  } catch (err) {
    if (shouldLogFailure()) {
      logger.error({ err }, "rate limit store unavailable; failing open");
    }
    return { allowed: true };
  }
}

function requireStore(): RateLimitStore {
  if (!store) {
    throw new Error("Rate limit is not initialized; call bootstrap() first");
  }
  return store;
}

/**
 * 幂等初始化：在请求路径连接（`core/redis`，bootstrap 已建连并 PING）上挂载计数器。
 * 连接未就绪属于启动流程不变量，直接抛错而不是静默降级。
 */
export async function initRateLimit(): Promise<void> {
  if (store) return;
  store = RedisRateLimitStore.attach(requireRequestPathRedis());
}

/** 停机收尾：只解除计数器的挂载，连接由 `closeRequestPathRedis` 统一断开。 */
export async function closeRateLimit(): Promise<void> {
  store = null;
}

// 具名入口把身份类型固定在调用边界（登录 / 注册为 IP，生成 / 媒体编辑为 userId），
// 避免路由直接传策略名时把用户 id 当 IP 使用；策略名与设置键只在策略表维护。
// 显式声明 async：Promise 契约必须覆盖「未初始化」这条失败路径，
// 让调用方用 try/catch 或 .catch 都能捕获，而不是同步抛出穿透 Promise 链。
export async function checkLoginRateLimit(ip: string): Promise<RateLimitResult> {
  return checkPolicy("login", ip);
}

export async function checkRegisterRateLimit(ip: string): Promise<RateLimitResult> {
  return checkPolicy("register", ip);
}

export async function checkGenerateRateLimit(userId: string): Promise<RateLimitResult> {
  return checkPolicy("generate", userId);
}

export async function checkMediaEditRateLimit(userId: string): Promise<RateLimitResult> {
  return checkPolicy("media-edit", userId);
}

export async function checkPublicInspirationRateLimit(ip: string): Promise<RateLimitResult> {
  return checkPolicy("public-inspiration", ip);
}
