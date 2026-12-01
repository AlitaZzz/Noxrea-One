/**
 * 中转上传的流式转发（/api/files/upload）。
 *
 * Next 的外部 rewrite 代理会为每个请求把完整 body 缓冲进内存，且 proxyClientMaxBodySize
 * 是全局上限：derived 导出通道需要的大体积预算会同时抬高所有普通请求的内存占用。
 * 该动态路由优先于 fallback rewrite，把请求体作为流转发给后端：
 * - Next 侧不缓冲请求体，也不设固定单文件上限；
 * - 身份、derived 授权、批次/请求体限额、格式、哈希与配额仍全部由后端单一来源校验；
 * - 响应原样回传，错误码与错误信封与经代理时一致。
 */
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/**
 * 逐跳头不转发给上游；content-length 保留：流长度与声明一致时 undici 按声明长度发送，
 * 后端可据此在读取前完成批次/请求体预检。没有 content-length 的 chunked 请求由后端边读边限。
 */
const DROPPED_REQUEST_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  // 强制上游返回未压缩响应；响应侧同样剥离编码头，避免 fetch 解压后二次解码
  "accept-encoding",
]);

/** 由本层重新计算或被 fetch 解压语义改写的响应头。 */
const DROPPED_RESPONSE_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
]);

/** 与 next.config 的 rewrite 同一目标；配置加载时已把解析结果回填到 WEB_API_ORIGIN。 */
function backendOrigin(): string {
  const configured = process.env.WEB_API_ORIGIN?.trim();
  if (configured) return configured.replace(/\/$/, "");
  return `http://localhost:${process.env.API_PORT?.trim() || "4000"}`;
}

export async function POST(request: NextRequest): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  for (const name of DROPPED_REQUEST_HEADERS) headers.delete(name);

  let upstream: Response;
  try {
    upstream = await fetch(`${backendOrigin()}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body: request.body,
      duplex: "half",
      redirect: "manual",
      signal: request.signal,
    } as RequestInit & { duplex: "half" });
  } catch (error) {
    // 客户端断开时 signal 会中止上游请求：这是会话结束，不是服务端故障。
    if (request.signal.aborted) return new Response(null, { status: 499 });
    throw error;
  }

  const responseHeaders = new Headers(upstream.headers);
  for (const name of DROPPED_RESPONSE_HEADERS) responseHeaders.delete(name);
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}
