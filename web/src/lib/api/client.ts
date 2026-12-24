/**
 * 前端 HTTP 请求统一底座。
 * 凭据由 httpOnly cookie 自动携带（服务端 Set-Cookie 下发），本模块不管理 token，
 * 提供通用 api（成功返回数据、失败抛 ApiError）、apiUploadWithProgress（带进度）、
 * apiRaw（原始 Response）与 apiStream（流式）等底层能力与全局 401 处理。
 * 具体业务接口请使用同目录下的 *-api.ts 模块。
 */
import type { ErrorCtx } from "@leosa/shared";
import { isRecord } from "@leosa/shared/object";

import type { ApiErrorBody } from "@/lib/api/error-message";
import { parseErrorBody, resolveApiError } from "@/lib/api/error-message";
import i18n from "@/lib/i18n/config";
import { captureSession, onSessionChange } from "@/lib/session-lifecycle";
import { uploadRetryAfterMs } from "@/lib/utils/retry-after";

// 同源请求：/api/* 由 next.config.ts 的 rewrites 透明代理至 server/ 的 Hono 服务
const BASE = "";

// ── 全局 401 处理 ──
// 凭据存于 httpOnly cookie（服务端登录/注册时 Set-Cookie 下发），
// 请求自动携带，前端不再管理 token。
// 会话清理动作来自 entities/user：lib 不得反向依赖 entity，故由上层注入处理函数
// （注册方见 AppProviders），而非在此 import entity 实现。
/** 401 处理结果：expired 按会话过期（写一次性标记并导航回公开首页弹窗）；silent 仅本地清理 */
type UnauthorizedOutcome = "expired" | "silent";
type UnauthorizedHandler = () => Promise<UnauthorizedOutcome> | UnauthorizedOutcome;
type UnauthorizedNavigationHandler = () => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;
let unauthorizedNavigationHandler: UnauthorizedNavigationHandler | null = null;

/** 注入 401 时的会话清理处理，由 app 层按当前会话状态分派 logout（过期）/ invalidateSession（静默） */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}
export function setUnauthorizedNavigationHandler(handler: UnauthorizedNavigationHandler | null): void {
  unauthorizedNavigationHandler = handler;
}
export class UnauthorizedError extends Error {
  constructor() {
    super("Unauthorized");
    this.name = "UnauthorizedError";
  }
}

/** 每个会话只派发一次过期处理；身份变化后允许新会话独立处理。 */
let isHandlingUnauthorized = false;
onSessionChange(() => { isHandlingUnauthorized = false; });

/** 会话过期打开登录弹窗的一次性提示标记：模块状态不跨整页导航存活，经 sessionStorage 传递 */
export const SESSION_EXPIRED_FLAG = "session_expired";

async function handleUnauthorized() {
  if (isHandlingUnauthorized) return;
  isHandlingUnauthorized = true;

  let outcome: UnauthorizedOutcome = "silent";
  try {
    // 注入处理器先同步执行会话清理（过期 → logout 清凭据；游客/未确认 → 仅本地失效），
    // 再捕获清理后的会话作用域：等待期间若账号已切换（如另一流程登录了新账号），
    // 本轮迟到 401 不得写标记或导航新会话。
    const pending = unauthorizedHandler?.();
    const session = captureSession();
    try {
      outcome = (await pending) ?? "silent";
    } catch {
      outcome = "silent";
    }
    if (session.signal.aborted || outcome !== "expired") return;

    // 提示由登录弹窗打开时读取标记展示一次性「会话过期」，导航本身立即执行
    try {
      sessionStorage.setItem(SESSION_EXPIRED_FLAG, "1");
    } catch { /* sessionStorage 不可用（隐私模式等）时静默跳过提示 */ }
    unauthorizedNavigationHandler?.();
  } finally {
    // 过期流程保持处理中标记直到会话切换（onSessionChange 复位），避免重复触发；
    // 静默分支立即复位，允许后续 401 重新处理。
    if (outcome !== "expired") isHandlingUnauthorized = false;
  }
}

/** 检查 HTTP 状态码，401 时触发全局登出流程。返回 true 表示已处理。 */
function checkUnauthorized(status: number): boolean {
  if (status === 401) {
    handleUnauthorized();
    return true;
  }
  return false;
}

/**
 * API 请求失败：HTTP 非 2xx（status 为实际状态码）或网络层失败（status = 0）。
 * message 已是本地化文案；error/ctx/requestId 为服务端结构化错误信息，
 * 供业务侧做自愈处理（如按 ctx.revision 处理冲突）与展示细节。
 */
export class ApiError extends Error {
  readonly status: number;
  readonly error?: string;
  readonly ctx?: ErrorCtx;
  readonly requestId?: string;

  constructor(status: number, message: string, body: ApiErrorBody | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.error = body?.error;
    this.ctx = body?.ctx;
    this.requestId = body?.requestId;
  }
}

/** 2xx 响应体解包：统一 envelope { code, data, msg } 取 data；空响应体（204 等）按 null 处理 */
function unwrapBody<T>(body: unknown): T {
  if (body === null || body === undefined) return null as T;
  if (isRecord(body) && "code" in body && "data" in body) return body.data as T;
  // 所有 /api JSON 接口统一返回 envelope；出现裸 JSON 即服务端契约回归，显式报错而非静默透传
  throw new ApiError(0, i18n.t("error.parse_failed"));
}

export async function api<T = unknown>(
  path: string,
  options: RequestInit & { skipUnauthorized?: boolean } = {}
): Promise<T> {
  const session = captureSession();
  const { skipUnauthorized, ...fetchOptions } = options;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...fetchOptions,
      signal: fetchOptions.signal ? AbortSignal.any([fetchOptions.signal, session.signal]) : session.signal,
      headers: {
        "Content-Type": "application/json",
        ...(fetchOptions.headers || {}),
      },
    });
  } catch {
    session.assertCurrent();
    throw new ApiError(0, i18n.t("error.network_unreachable"));
  }
  session.assertCurrent();
  if (!skipUnauthorized && checkUnauthorized(res.status)) throw new UnauthorizedError();
  // 响应体可能为空（204）或是网关返回的 HTML，解析失败按 null 处理，不要抛错
  const body = (await res.json().catch(() => null)) as unknown;
  session.assertCurrent();
  if (!res.ok) {
    const errorBody = parseErrorBody(body);
    throw new ApiError(res.status, resolveApiError(errorBody, res.status), errorBody);
  }
  return unwrapBody<T>(body);
}

/**
 * 上传超时常量。
 * XHR 无法区分「慢」与「死」，因此按「空闲时长」判定：只要还有字节在推进，
 * 多大的文件都不会被误杀；一旦连接挂起（既不成功也不失败）则主动中止并报错。
 */
/** 请求体传输阶段：连续这么久没有任何字节推进即判定连接挂起 */
const UPLOAD_IDLE_TIMEOUT_MS = 30_000;
/** 请求体发完后等待服务端响应的上限（写盘 / 后处理不应让前端无限等待） */
const UPLOAD_RESPONSE_TIMEOUT_MS = 60_000;
/** 空闲检测轮询间隔 */
const UPLOAD_WATCH_INTERVAL_MS = 1_000;

/** 上传传输层失败类别 */
export type UploadErrorKind = "network" | "timeout" | "http" | "abort";

/** 可重试的 HTTP 状态：请求超时、限流与服务端错误 */
function isRetryableStatus(status?: number): boolean {
  if (!status) return false;
  return status === 408 || status === 429 || status >= 500;
}

/**
 * 上传传输层错误：网络中断、超时、HTTP 非 2xx、请求被中止。
 * retryable 供重试层判定——网络 / 超时 / 5xx 可重试，4xx 直接失败。
 */
export class UploadTransportError extends Error {
  readonly kind: UploadErrorKind;
  readonly retryable: boolean;
  /** HTTP 状态码（仅 kind === "http" 时有值） */
  readonly status?: number;
  /** 服务端要求客户端等待的重试时间（毫秒）。 */
  readonly retryAfterMs?: number;

  constructor(kind: UploadErrorKind, message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = "UploadTransportError";
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.retryable = kind === "network" || kind === "timeout" || (kind === "http" && isRetryableStatus(status));
  }
}

/** 安全解析 JSON：网关错误页 / 代理返回 HTML 时返回 null，供错误文案兜底判定 */
function parseJsonSafe(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * XHR 上传共用底座：挂起检测（传输 / 响应双档位）、离线止损、会话与逐操作中止。
 * 应用 API（POST /api/*，会话凭据 + envelope）与 S3 预签名直传 PUT（外域、无凭据）
 * 共用同一传输语义，只有请求构造与响应解析不同（由调用方回调完成）。
 */
function xhrUploadWithWatch<T>(opts: {
  method: "POST" | "PUT";
  url: string;
  body: FormData | Blob;
  contentType?: string;
  /** 应用 API 的附加请求头：derived 上传授权等服务端凭据 */
  headers?: Record<string, string>;
  /** 应用 API：会话绑定 + 全局 401 处理；预签名直传（外域）为 false */
  sessionBound: boolean;
  signal?: AbortSignal;
  onProgress?: (pct: number, loaded: number) => void;
  /** 响应解析（onload 内执行，抛错按该错误拒绝） */
  parse: (xhr: XMLHttpRequest) => T;
}): Promise<T> {
  const session = captureSession();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(opts.method, opts.url);
    if (opts.contentType) xhr.setRequestHeader("Content-Type", opts.contentType);
    for (const [name, value] of Object.entries(opts.headers ?? {})) xhr.setRequestHeader(name, value);

    // 挂起检测：传输阶段看字节是否推进，等待响应阶段看服务端是否回应
    let lastActiveAt = Date.now();
    let bodySent = false;
    let settled = false;
    /** 请求可能已结束：部分浏览器对已完成请求调 abort 会抛错，统一吞掉 */
    const abortXhr = () => {
      try { xhr.abort(); } catch { /* 请求已结束时 abort 可能抛错，忽略 */ }
    };
    const watcher = setInterval(() => {
      if (settled) return;
      const idle = Date.now() - lastActiveAt;
      if (idle <= (bodySent ? UPLOAD_RESPONSE_TIMEOUT_MS : UPLOAD_IDLE_TIMEOUT_MS)) return;
      abortWith(new UploadTransportError("timeout", i18n.t("error.upload.timeout")));
    }, UPLOAD_WATCH_INTERVAL_MS);
    const touch = () => { lastActiveAt = Date.now(); };
    /** 统一收口：定时器只清理一次，且每个分支只会 resolve / reject 一次 */
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearInterval(watcher);
      window.removeEventListener("offline", onOffline);
      if (opts.sessionBound) session.signal.removeEventListener("abort", onSessionAbort);
      opts.signal?.removeEventListener("abort", onOperationAbort);
      fn();
    };
    /** 中止统一收口：清挂起定时器 → 中止 XHR → 以给定原因拒绝（settle 保证只执行一次） */
    const abortWith = (reason: unknown) => {
      settle(() => {
        abortXhr();
        reject(reason);
      });
    };
    /**
     * 断网立即止损：浏览器不会为「已发出但尚未响应」的 XHR 报错，
     * 只靠超时兜底的话，用户会长时间停在「进度条走完却没有图」的状态。
     */
    const onOffline = () => abortWith(new UploadTransportError("network", i18n.t("error.upload.offline")));
    window.addEventListener("offline", onOffline);
    const onSessionAbort = () => abortWith(session.signal.reason);
    if (opts.sessionBound) session.signal.addEventListener("abort", onSessionAbort, { once: true });

    // 逐操作中止：调用方（如客户端媒体管线的取消按钮）显式取消本次上传，
    // 与会话级中止同一收口语义；挂起检测定时器经 settle 统一清理
    const onOperationAbort = () => abortWith(opts.signal?.reason ?? new DOMException("Aborted", "AbortError"));
    if (opts.signal) {
      if (opts.signal.aborted) {
        onOperationAbort();
        return;
      }
      opts.signal.addEventListener("abort", onOperationAbort, { once: true });
    }

    xhr.upload.onprogress = (e) => {
      touch();
      if (e.lengthComputable) {
        if (e.loaded >= e.total) bodySent = true;
        opts.onProgress?.(Math.round((e.loaded / e.total) * 100), e.loaded);
      }
    };
    // 请求体发完（无论是否带进度回调）→ 切换到「等待响应」超时档位
    xhr.upload.onload = () => { touch(); bodySent = true; };

    xhr.onload = () => {
      settle(() => {
        try {
          resolve(opts.parse(xhr));
        } catch (err) {
          reject(err);
        }
      });
    };
    xhr.onerror = () => settle(() => reject(new UploadTransportError("network", i18n.t("error.network_error"))));
    xhr.onabort = () => settle(() => reject(new UploadTransportError("abort", i18n.t("error.upload.aborted"))));
    xhr.send(opts.body);
  });
}

/** POST /api/* 批量上传（multipart，带进度）：应用 API 的完整语义（会话 / 401 / envelope） */
export function apiUploadWithProgress<T = unknown>(
  path: string,
  formData: FormData,
  onProgress?: (pct: number, loaded: number) => void,
  signal?: AbortSignal,
  headers?: Record<string, string>
): Promise<T> {
  return xhrUploadWithWatch<T>({
    method: "POST",
    url: `${BASE}${path}`,
    body: formData,
    headers,
    sessionBound: true,
    onProgress,
    signal,
    parse: (xhr) => {
      if (checkUnauthorized(xhr.status)) throw new UnauthorizedError();
      if (xhr.status < 200 || xhr.status >= 300) {
        // 网关错误页、413 等在此收口，不再被误判成网络错误而无效重试。
        // 服务端错误响应带结构化错误码（{ error, ctx }），优先翻译成人话；
        // 解析不出（网关 HTML / 代理错误页）才退回带状态码的兜底文案。
        const body = parseErrorBody(parseJsonSafe(xhr.responseText));
        const message = body?.error
          ? resolveApiError(body, xhr.status, "upload.upload_failed")
          : xhr.status >= 500
            ? i18n.t("error.upload.server_error", { status: xhr.status })
            : i18n.t("error.upload.http_error", { status: xhr.status });
        const retryAfterMs = uploadRetryAfterMs(xhr.getResponseHeader?.("Retry-After"));
        throw new UploadTransportError("http", message, xhr.status, retryAfterMs);
      }
      try { return unwrapBody<T>(JSON.parse(xhr.responseText)); }
      catch { throw new UploadTransportError("http", i18n.t("error.parse_failed"), xhr.status); }
    },
  });
}

/**
 * S3 预签名 PUT 直传（带进度）：绝对 URL 指向对象存储外域，请求凭签名放行，
 * 不携带会话也不做 401 处理；成功响应（200/204）无正文。
 */
export function apiPresignedPutWithProgress(
  url: string,
  body: Blob,
  contentType: string | undefined,
  onProgress?: (pct: number, loaded: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return xhrUploadWithWatch<void>({
    method: "PUT",
    url,
    body,
    contentType,
    sessionBound: false,
    onProgress,
    signal,
    parse: (xhr) => {
      if (xhr.status < 200 || xhr.status >= 300) {
        const retryAfterMs = uploadRetryAfterMs(xhr.getResponseHeader?.("Retry-After"));
        throw new UploadTransportError(
          "http",
          i18n.t("error.upload.http_error", { status: xhr.status }),
          xhr.status,
          retryAfterMs,
        );
      }
    },
  });
}

export async function apiRaw(
  path: string,
  options: RequestInit & { skipUnauthorized?: boolean } = {}
): Promise<Response> {
  const session = captureSession();
  const { skipUnauthorized, ...fetchOptions } = options;
  const res = await session.run(() => fetch(`${BASE}${path}`, {
    ...fetchOptions,
    signal: fetchOptions.signal ? AbortSignal.any([fetchOptions.signal, session.signal]) : session.signal,
    headers: {
      "Content-Type": "application/json",
      ...(fetchOptions.headers || {}),
    },
  }));
  session.assertCurrent();
  if (!skipUnauthorized) checkUnauthorized(res.status);
  return res;
}

/**
 * 流式请求封装：基于 apiRaw 返回原始 Response，
 * 调用方通过 res.body.getReader() 读取 SSE / 分块流。
 */
export async function apiStream(
  path: string,
  options: RequestInit & { skipUnauthorized?: boolean } = {}
): Promise<Response> {
  return apiRaw(path, options);
}
