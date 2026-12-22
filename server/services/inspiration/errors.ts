/**
 * 灵感域出站抓取错误：错误码与运行记录 error_code 共用。
 * 消息只含固定文案，不包含上游响应正文、堆栈或含凭据 / token 的 URL。
 */
import type { ErrorCode } from "@server/core/errors/codes";

export const INSPIRATION_FETCH_ERROR_CODES = [
  "invalid_url",
  "fetch_timeout",
  "fetch_failed",
  "fetch_blocked",
  "response_too_large",
  "invalid_payload",
  "xml_unsafe",
  "too_many_redirects",
] as const;

export type InspirationFetchErrorCode = (typeof INSPIRATION_FETCH_ERROR_CODES)[number];

export type InspirationRunErrorCode =
  | InspirationFetchErrorCode
  | "timeout"
  | "stale_timeout"
  | "source_disabled"
  | "internal_error";

const DEFAULT_MESSAGES: Record<InspirationFetchErrorCode, string> = {
  invalid_url: "Invalid or credentialed URL",
  fetch_timeout: "Upstream request timed out",
  fetch_failed: "Upstream request failed",
  fetch_blocked: "Target address blocked by outbound policy",
  response_too_large: "Upstream response exceeds size limit",
  invalid_payload: "Upstream payload could not be parsed",
  xml_unsafe: "XML document contains DOCTYPE or ENTITY declarations",
  too_many_redirects: "Too many redirects",
};

export class InspirationFetchError extends Error {
  readonly code: InspirationFetchErrorCode;

  constructor(code: InspirationFetchErrorCode, message?: string) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = "InspirationFetchError";
    this.code = code;
  }
}

/** 运行记录 error_code（后缀）→ 对外错误码（inspiration.* 命名空间） */
export function inspirationErrorCodeOf(code: string): ErrorCode {
  switch (code) {
    case "invalid_url":
      return "inspiration.invalid_url";
    case "fetch_timeout":
    case "timeout":
      return "inspiration.fetch_timeout";
    case "fetch_blocked":
      return "inspiration.fetch_blocked";
    case "response_too_large":
      return "inspiration.response_too_large";
    case "invalid_payload":
      return "inspiration.invalid_payload";
    case "xml_unsafe":
      return "inspiration.xml_unsafe";
    case "too_many_redirects":
      return "inspiration.too_many_redirects";
    default:
      return "inspiration.fetch_failed";
  }
}

export function inspirationRunErrorCodeOf(err: unknown): InspirationRunErrorCode {
  if (err instanceof InspirationFetchError) return err.code;
  if (err instanceof Error && err.name === "AbortError") return "timeout";
  return "internal_error";
}

export function inspirationRunErrorMessageOf(err: unknown): string {
  if (err instanceof InspirationFetchError) return err.message;
  if (err instanceof Error && err.name === "AbortError") return "Sync run timed out";
  return "Unexpected error during sync";
}

/** 已知运行错误码的安全摘要文案（未知返回 null，由调用方展示 errorCode 或通用文案） */
export function inspirationRunErrorMessageForCode(code: string): string | null {
  if (code in DEFAULT_MESSAGES) return DEFAULT_MESSAGES[code as InspirationFetchErrorCode];
  if (code === "timeout") return "Sync run timed out";
  if (code === "stale_timeout") return "Sync run stalled and was marked failed";
  if (code === "source_disabled") return "Source is disabled";
  if (code === "internal_error") return "Unexpected error during sync";
  return null;
}
