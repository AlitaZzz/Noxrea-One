/**
 * 平台渠道路由统一出站（specs/platform/admin-channels-models.md 规则 15）。
 * - 请求前对实际目标主机做 SSRF 解析校验（resolveAndValidate）；
 * - 渠道 proxyUrl 仅接受 http(s)，仅作为该次请求的 dispatcher 并在请求结束关闭；
 * - 超时沿用 fetchWithTimeout 场景设置；
 * - 日志 / 错误不得出现 apiKey、认证头、自定义请求头值与 proxyUrl 原文。
 */
import { ProxyAgent } from "undici";

import { fetchWithTimeout, type HttpTimeoutScene } from "@server/core/http-client";
import { resolveAndValidate } from "@server/core/ssrf";
import { type ChannelHeader } from "@leosa/shared/channels";

export type OutboundErrorCode = "ssrf_blocked" | "invalid_url" | "invalid_proxy" | "too_many_redirects";

export class OutboundError extends Error {
  constructor(public readonly code: OutboundErrorCode) {
    super(`Outbound request rejected: ${code}`);
    this.name = "OutboundError";
    Object.setPrototypeOf(this, OutboundError.prototype);
  }
}

export interface ChannelConnectionLike {
  apiKey?: string;
  headers?: ChannelHeader[];
  proxyUrl?: string;
}

/** 请求前目标校验：仅 http(s) 绝对地址，且目标主机通过 SSRF 校验 */
export async function validateChannelTarget(url: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new OutboundError("invalid_url");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new OutboundError("invalid_url");
  }
  try {
    await resolveAndValidate(parsed.hostname);
  } catch {
    throw new OutboundError("ssrf_blocked");
  }
}

export interface ChannelDispatcher {
  dispatcher?: unknown;
  close: () => Promise<void>;
}

/** 为单次请求创建渠道代理 dispatcher；无 proxyUrl 时使用默认出站代理 / SSRF Agent */
export function createChannelDispatcher(proxyUrl: string | null | undefined): ChannelDispatcher {
  const value = String(proxyUrl ?? "").trim();
  if (!value) return { close: async () => {} };
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new OutboundError("invalid_proxy");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new OutboundError("invalid_proxy");
  }
  const agent = new ProxyAgent(value);
  let closed = false;
  return {
    dispatcher: agent,
    close: async () => {
      if (closed) return;
      closed = true;
      await agent.close().catch(() => {});
    },
  };
}

export interface ChannelRequestHeaderOptions {
  /** 初始默认请求头；缺省为 JSON Content-Type */
  defaults?: Record<string, string>;
  /** 最后追加的请求头（如协议动作所需的头），可覆盖默认头与渠道自定义头 */
  extra?: Record<string, string>;
}

/** 渠道上游请求头：默认 Content-Type 与 Bearer 认证，再追加自定义请求头与附加头（后写入者按大小写不敏感覆盖） */
export function buildChannelRequestHeaders(
  channel: ChannelConnectionLike,
  options: ChannelRequestHeaderOptions = {},
): Record<string, string> {
  const headers: Record<string, string> = {};
  const setHeader = (name: string, value: string) => {
    if (!name) return;
    const lower = name.toLowerCase();
    for (const existing of Object.keys(headers)) {
      if (existing.toLowerCase() === lower) delete headers[existing];
    }
    headers[name] = value;
  };
  for (const [name, value] of Object.entries(options.defaults ?? { "Content-Type": "application/json" })) {
    setHeader(name, value);
  }
  if (channel.apiKey) setHeader("Authorization", `Bearer ${channel.apiKey}`);
  for (const header of channel.headers ?? []) setHeader(header.name, header.value);
  for (const [name, value] of Object.entries(options.extra ?? {})) setHeader(name, value);
  return headers;
}

export interface OutboundRequestBody {
  createStream: () => ReadableStream<Uint8Array>;
  dispose: () => Promise<void>;
}

export interface ChannelFetchInput {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
  /** multipart 流式请求体；与 body 互斥，重定向时按跳调用 createStream 重建 */
  requestBody?: OutboundRequestBody;
  dispatcher?: unknown;
  scene?: HttpTimeoutScene;
  timeoutMs?: number;
  signal?: AbortSignal;
  bodyIdleTimeoutMs?: number;
  overallTimeoutMs?: number;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;
const REQUEST_BODY_HEADERS = new Set([
  "content-encoding",
  "content-language",
  "content-location",
  "content-type",
]);
const CROSS_ORIGIN_SENSITIVE_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "host",
]);

function stripHeaders(
  headers: Record<string, string>,
  names: ReadonlySet<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!names.has(name.toLowerCase())) out[name] = value;
  }
  return out;
}

async function discardResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // 仅释放连接，不关心取消结果
  }
}

/**
 * 发出一次已校验的上游请求。调用方负责在响应体读取完毕后调用 dispatcher.close()。
 * 重定向由本函数手动逐跳跟随：不依赖 fetch/代理自动跟随，每一跳目标都重新做
 * SSRF 校验，并按 fetch 规范改写方法与跨源敏感请求头（否则渠道 proxyUrl 的
 * ProxyAgent 或自带跟随会让重定向绕过 SSRF 校验并把 Authorization 带到任意主机）。
 * 该函数不做任何请求前的异步工作：提交闸门之后的首次调用必须紧贴 fetch。
 */
export async function fetchChannel(input: ChannelFetchInput): Promise<Response> {
  let url = input.url;
  let method = input.method;
  let headers = input.headers;
  let body = input.body;
  let requestBody = input.requestBody;

  for (let redirects = 0; ; redirects += 1) {
    const response = await fetchWithTimeout(url, {
      method,
      headers,
      redirect: "manual",
      ...(requestBody && method !== "GET"
        ? { body: requestBody.createStream(), duplex: "half" }
        : body === undefined || method === "GET" ? {} : { body: JSON.stringify(body) }),
      ...(input.scene ? { scene: input.scene } : {}),
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.dispatcher ? { dispatcher: input.dispatcher } : {}),
      ...(input.bodyIdleTimeoutMs !== undefined ? { bodyIdleTimeoutMs: input.bodyIdleTimeoutMs } : {}),
      ...(input.overallTimeoutMs !== undefined ? { overallTimeoutMs: input.overallTimeoutMs } : {}),
    });
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;

    await discardResponseBody(response);
    if (redirects >= MAX_REDIRECTS) throw new OutboundError("too_many_redirects");
    let nextUrl: URL;
    try {
      nextUrl = new URL(location, url);
    } catch {
      throw new OutboundError("invalid_url");
    }
    if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
      throw new OutboundError("invalid_url");
    }
    const nextUrlString = nextUrl.toString();
    await validateChannelTarget(nextUrlString);

    const previousOrigin = new URL(url).origin;
    if (nextUrl.origin !== previousOrigin) {
      headers = stripHeaders(headers, CROSS_ORIGIN_SENSITIVE_HEADERS);
    }
    const upperMethod = method.toUpperCase();
    const toGet = ((response.status === 301 || response.status === 302) && upperMethod === "POST")
      || (response.status === 303 && upperMethod !== "GET" && upperMethod !== "HEAD");
    if (toGet && requestBody) {
      await requestBody.dispose();
    }
    if (toGet) {
      method = "GET";
      body = undefined;
      requestBody = undefined;
      headers = stripHeaders(headers, REQUEST_BODY_HEADERS);
    }
    url = nextUrlString;
  }
}
