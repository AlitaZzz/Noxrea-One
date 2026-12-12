/**
 * Range-only fetch：把「服务端忽略 Range、返回 200 整包」变成显式失败。
 *
 * mediabunny 的 `UrlSource` 在收到非 206 响应时会静默切换到顺序流式模式，顺序读取
 * 整个响应体（timeline-range-media-source.md 规则 1.4）。时间线远端源契约要求
 * `206 Partial Content`：必须在读取响应体之前取消并抛出，绝不把整包读成 Blob。
 *
 * 错误分类同时决定重试语义（`rangeRetryDelay`）：
 * - `RangeUnsupportedError`：200 整包 / Content-Range 不合法——不可重试；
 * - `RangeUnsatisfiedError`：416——源长度变化或损坏，不可重试；
 * - `RangeAuthError`：401 / 403 / 404——由上层强制重描述一次，不在 fetch 层重试；
 * - `RangeHttpError`：其余非 2xx（含 5xx），可按既有退避重试。
 */
export class RangeUnsupportedError extends Error {
  constructor(message = "server does not support range requests") {
    super(message);
    this.name = "RangeUnsupportedError";
  }
}

export class RangeUnsatisfiedError extends Error {
  constructor(message = "range not satisfiable") {
    super(message);
    this.name = "RangeUnsatisfiedError";
  }
}

export class RangeAuthError extends Error {
  constructor(readonly status: 401 | 403 | 404) {
    super(`range request unauthorized: ${status}`);
    this.name = "RangeAuthError";
  }
}

export class RangeHttpError extends Error {
  constructor(readonly status: number) {
    super(`range request failed: ${status}`);
    this.name = "RangeHttpError";
  }
}

/** 一次被拒绝的整包响应（供开发统计记账；不包含 URL 或媒体内容） */
export interface RangeRejection {
  readonly reason: "ignored_range" | "invalid_content_range" | "unsatisfiable" | "unauthorized" | "http";
  readonly status: number;
}

export interface RangeOnlyFetchOptions {
  readonly fetch?: typeof globalThis.fetch;
  /** 拒绝 200 / 非法 Content-Range 时回调一次，用于统计；不得据此放行整包 */
  readonly onRejected?: (rejection: RangeRejection) => void;
}

/**
 * 单段 Range 请求的起始字节：`bytes=123-` / `bytes=123-456`。
 * 多段或无法解析时返回 null（`UrlSource` 只会发单段开放式 Range）。
 */
function rangeStartOf(header: string): number | null {
  const match = /^bytes=(\d+)-(\d*)$/i.exec(header.trim());
  return match ? Number(match[1]) : null;
}

/** `Content-Range: bytes 123-456/789` 的起始字节；`*` 或畸形返回 null。 */
function contentRangeStartOf(header: string): number | null {
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  return match ? Number(match[1]) : null;
}

/**
 * 包装 fetch，强制 Range 请求得到 206。非 Range 请求原样透传（`UrlSource` 理论上
 * 不会发，保留通用性）。
 *
 * 注意：mediabunny 以 `fetchFn(url, requestInit)` 调用，Range 头在 `requestInit` 里，
 * 因此必须先构造 Request 再读取实际请求头。
 */
export function rangeOnlyFetch(options: RangeOnlyFetchOptions = {}): typeof fetch {
  const inner = options.fetch ?? globalThis.fetch.bind(globalThis);
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const requestedRange = request.headers.get("Range");
    if (!requestedRange) return inner(request);

    let response: Response;
    try {
      response = await inner(request);
    } catch (error) {
      // 网络层失败（CORS 预检拒绝、断连、取消）原样上抛，由调用方按环境类处理
      throw error;
    }

    const reject = (error: Error, rejection: RangeRejection): never => {
      // 读出响应体之前取消，连接立即释放；整包字节一个都不消费
      void response.body?.cancel().catch(() => undefined);
      options.onRejected?.(rejection);
      throw error;
    };

    if (response.status === 200) {
      return reject(
        new RangeUnsupportedError("server ignored range request"),
        { reason: "ignored_range", status: response.status },
      );
    }

    if (response.status === 206) {
      const contentRange = response.headers.get("Content-Range");
      const requestedStart = rangeStartOf(requestedRange);
      const contentStart = contentRange === null ? null : contentRangeStartOf(contentRange);
      if (
        contentRange === null
        || contentStart === null
        || (requestedStart !== null && contentStart !== requestedStart)
      ) {
        return reject(
          new RangeUnsupportedError("invalid content-range"),
          { reason: "invalid_content_range", status: response.status },
        );
      }
      return response;
    }

    if (response.status === 416) {
      return reject(
        new RangeUnsatisfiedError(),
        { reason: "unsatisfiable", status: response.status },
      );
    }

    if (response.status === 401 || response.status === 403 || response.status === 404) {
      return reject(
        new RangeAuthError(response.status),
        { reason: "unauthorized", status: response.status },
      );
    }

    if (!response.ok) {
      return reject(
        new RangeHttpError(response.status),
        { reason: "http", status: response.status },
      );
    }

    // 2xx 但既非 200 也非 206（如 203）：不满足 Range 契约
    return reject(
      new RangeUnsupportedError(`unexpected status ${response.status}`),
      { reason: "ignored_range", status: response.status },
    );
  }) as typeof fetch;
}

/** 最多 3 次退避；Range 契约类与鉴权类错误不进重试。 */
export function rangeRetryDelay(previousAttempts: number, error: unknown): number | null {
  if (
    error instanceof RangeUnsupportedError
    || error instanceof RangeUnsatisfiedError
    || error instanceof RangeAuthError
  ) {
    return null;
  }
  if (error instanceof RangeHttpError && error.status < 500) return null;
  return previousAttempts < 4 ? 0.25 * 2 ** (previousAttempts - 1) : null;
}
