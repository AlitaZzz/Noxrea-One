/**
 * 灵感域受控出站抓取（specs/platform/inspiration-hub.md 规则 2 / 5 / 7）。
 * - 仅 http / https 且不含用户名密码的 URL；
 * - 每一跳重定向先 resolveAndValidate 再做 fetchWithTimeout，最多 3 跳；
 * - 读取响应体时强制大小上限，超限立即取消连接；
 * - 编码依 BOM / Content-Type / XML 声明，缺省 UTF-8；解码失败按解析失败处理；
 * - 错误消息只含固定文案，不携带 URL 查询串、响应正文或堆栈。
 */
import {
  INSPIRATION_URL_MAX_LENGTH,
  isSafeHttpUrl,
} from "@leosa/shared/inspirations";

import { fetchWithTimeout } from "@server/core/http-client";
import { resolveAndValidate } from "@server/core/ssrf";

import { INSPIRATION_MAX_REDIRECTS, INSPIRATION_USER_AGENT } from "./constants";
import { InspirationFetchError } from "./errors";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface ControlledFetchOptions {
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
  accept?: string;
}

export interface ControlledFetchResult {
  bytes: Buffer;
  contentType: string;
  finalUrl: string;
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "TimeoutError") return true;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && code.startsWith("UND_ERR_") && code.includes("TIMEOUT");
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // 仅释放连接
  }
}

/** 发起受控 GET，并读取完整响应体（受 maxBytes 限制） */
export async function fetchControlled(
  url: string,
  options: ControlledFetchOptions,
): Promise<ControlledFetchResult> {
  let currentUrl = url;
  const accept = options.accept ?? "*/*";

  for (let redirects = 0; ; redirects += 1) {
    if (currentUrl.length > INSPIRATION_URL_MAX_LENGTH || !isSafeHttpUrl(currentUrl)) {
      throw new InspirationFetchError("invalid_url");
    }
    const parsed = new URL(currentUrl);
    try {
      await resolveAndValidate(parsed.hostname);
    } catch {
      throw new InspirationFetchError("fetch_blocked");
    }

    let response: Response;
    try {
      response = await fetchWithTimeout(currentUrl, {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": INSPIRATION_USER_AGENT,
          Accept: accept,
        },
        timeoutMs: options.timeoutMs,
        bodyIdleTimeoutMs: options.timeoutMs,
        overallTimeoutMs: options.timeoutMs,
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (err) {
      if (options.signal?.aborted) throw err;
      if (isTimeoutError(err)) throw new InspirationFetchError("fetch_timeout");
      throw new InspirationFetchError("fetch_failed");
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      if (location) {
        await discardBody(response);
        if (redirects >= INSPIRATION_MAX_REDIRECTS) {
          throw new InspirationFetchError("too_many_redirects");
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          throw new InspirationFetchError("invalid_url");
        }
        const nextUrlString = nextUrl.toString();
        if (!isSafeHttpUrl(nextUrlString)) throw new InspirationFetchError("invalid_url");
        currentUrl = nextUrlString;
        continue;
      }
    }

    if (response.status < 200 || response.status >= 300) {
      await discardBody(response);
      throw new InspirationFetchError("fetch_failed");
    }

    const contentType = response.headers.get("content-type") ?? "";
    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > options.maxBytes) {
        await discardBody(response);
        throw new InspirationFetchError("response_too_large");
      }
    }

    if (!response.body) {
      return { bytes: Buffer.alloc(0), contentType, finalUrl: currentUrl };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > options.maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // 忽略取消错误
          }
          throw new InspirationFetchError("response_too_large");
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err instanceof InspirationFetchError) throw err;
      if (options.signal?.aborted) throw err;
      if (isTimeoutError(err)) throw new InspirationFetchError("fetch_timeout");
      throw new InspirationFetchError("fetch_failed");
    }

    return { bytes: Buffer.concat(chunks), contentType, finalUrl: currentUrl };
  }
}

const CHARSET_FROM_CONTENT_TYPE = /charset\s*=\s*"?([^";\s]+)"?/i;
const XML_ENCODING = /<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i;

function sniffBom(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return "utf-8";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return null;
}

/** 探测文本编码：BOM > Content-Type charset > XML 声明 > UTF-8 */
export function detectCharset(
  bytes: Buffer,
  contentType: string | null | undefined,
  kind: "json" | "xml" | "text",
): string {
  const bom = sniffBom(bytes);
  if (bom) return bom;
  const fromHeader = contentType?.match(CHARSET_FROM_CONTENT_TYPE)?.[1]?.trim();
  if (fromHeader) return fromHeader;
  if (kind === "xml") {
    const head = bytes.subarray(0, 512).toString("latin1");
    const fromDeclaration = head.match(XML_ENCODING)?.[1]?.trim();
    if (fromDeclaration) return fromDeclaration;
  }
  return "utf-8";
}

/** 解码响应体为文本；非法字节序列或无法解码按解析失败处理 */
export function decodeResponseText(
  bytes: Buffer,
  contentType: string | null | undefined,
  kind: "json" | "xml" | "text",
): string {
  const label = detectCharset(bytes, contentType, kind);
  let decoder: InstanceType<typeof TextDecoder>;
  try {
    decoder = new TextDecoder(label, { fatal: true });
  } catch {
    // 未知编码标签：按规范回退 UTF-8
    decoder = new TextDecoder("utf-8", { fatal: true });
  }
  try {
    return decoder.decode(bytes);
  } catch {
    throw new InspirationFetchError("invalid_payload", "Response could not be decoded");
  }
}

/** 抓取文本响应（JSON / XML / HTML / Markdown 等文本） */
export async function fetchInspirationText(
  url: string,
  options: {
    maxBytes: number;
    timeoutMs: number;
    signal?: AbortSignal;
    kind: "json" | "xml" | "text";
    accept?: string;
  },
): Promise<string> {
  const result = await fetchControlled(url, options);
  return decodeResponseText(result.bytes, result.contentType, options.kind);
}

/** 审计 / 日志摘要：仅保留协议、主机与路径（去用户信息与查询串） */
export function summarizeUrlForAudit(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return null;
  }
}
