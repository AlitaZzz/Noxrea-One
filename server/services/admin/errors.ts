/**
 * 管理后台业务错误：携带 HTTP 状态、错误码与 i18n 插值参数。
 * 路由层统一经 adminErrorResponse 转成 failCode；非 AdminError 继续向上抛给全局错误处理。
 */
import type { ErrorCode } from "@server/core/errors/codes";
import { failCode } from "@server/core/response";

export class AdminError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    public readonly ctx?: Record<string, string | number>,
  ) {
    super(code);
    this.name = "AdminError";
  }
}

export function adminErrorResponse(err: unknown): Response {
  if (err instanceof AdminError) return failCode(err.status, err.code, err.ctx);
  throw err;
}
