/**
 * 上传路由共享中间件（specs/storage/storage-s3-backend.md 业务规则 6）：
 * requireUploadUser 认证并挂载 uploadUser；uploadConcurrencyLease 为中转上传、
 * 直传 ticket 与 complete 共用的按用户并发闸门——complete 承载提升 / 复验 / 探测
 * 的真实服务器成本；ticket 以排队上限约束 presign 滥用（租约瞬时，排队满即 429）。
 */
import type { MiddlewareHandler } from "hono";

import { GateRejectedError, waitForUserConcurrency } from "@server/core/ratelimit/concurrency";
import { failClientDisconnected, failCode } from "@server/core/response";
import { getSetting } from "@server/core/settings";
import { authenticateRequest, type AuthUser } from "@server/http/middleware/auth";
import {
  DerivedAuthorizationError,
  resolveDerivedAuthorization,
} from "@server/services/storage/upload-authorization";
import { DERIVED_AUTH_HEADER } from "@server/services/storage/upload-authorization-contract";

export type UploadEnv = {
  Variables: {
    uploadUser: AuthUser;
    /** 已通过服务端校验的 derived 授权；未核验前不得放宽任何限制 */
    derivedAuthorization: {
      purpose: "timeline-export";
      projectId: string;
      intentId: string;
      timelineNodeId: string;
    } | null;
  };
};

declare module "hono" {
  interface ContextVariableMap {
    derivedAuthorization: UploadEnv["Variables"]["derivedAuthorization"];
  }
}

/** 认证并挂载 uploadUser，供并发租约中间件与处理器读取 */
export const requireUploadUser: MiddlewareHandler<UploadEnv> = async (c, next) => {
  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;
  c.set("uploadUser", auth.user);
  return next();
};

/**
 * 在流式 body 限制之前核验 derived 授权：无效凭据直接失败，
 * 不让「仅持有 header」提前获得更大的请求体预算。
 */
export const verifyDerivedAuthorization: MiddlewareHandler<UploadEnv> = async (c, next) => {
  const token = c.req.raw.headers.get(DERIVED_AUTH_HEADER);
  if (!token) {
    c.set("derivedAuthorization", null);
    return next();
  }
  try {
    const authorization = await resolveDerivedAuthorization(c.get("uploadUser").id, token);
    // 用途标识必须与本次请求一致：防止把已签发的授权挪作其它 derived 用途。
    if (c.req.query("source") !== "derived") {
      throw new DerivedAuthorizationError(403, "upload.authorization_invalid");
    }
    c.set("derivedAuthorization", authorization);
    return next();
  } catch (err) {
    if (err instanceof DerivedAuthorizationError) return failCode(err.status, err.code);
    throw err;
  }
};

export function uploadConcurrencyLease(): MiddlewareHandler<UploadEnv> {
  return async (c, next) => {
    const user = c.get("uploadUser");
    let release: (() => void) | undefined;
    try {
      release = await waitForUserConcurrency(
        "upload",
        user.id,
        getSetting("upload.batch_max_concurrent"),
        c.req.raw.signal,
        getSetting("upload.batch_max_pending"),
      );
    } catch (err) {
      // 按用户的门不设等待时限，过载只会是队列满：立即 429（客户端按可重试退避）；
      // 仅客户端断开按 499 收口；其他异常重新抛出
      if (err instanceof GateRejectedError) {
        return failCode(429, "upload.too_many_pending", undefined, {
          "Retry-After": "1",
        });
      }
      if (!c.req.raw.signal.aborted) throw err;
      return failClientDisconnected("upload.cancelled");
    }
    try {
      return await next();
    } finally {
      release();
    }
  };
}
