/**
 * 解析 `Retry-After` 头（秒数或 HTTP 日期两种官方格式），返回应等待的毫秒数。
 * 网关 / 限流中间件可能下发任一格式；解析失败或已过期返回 undefined，由调用方
 * 退回指数退避。
 *
 * 解析结果忠实于响应头（含超长值）：等待策略属于消费方——上传退避按 30 秒
 * 硬顶钳制，预览图片缓存按自身长冷却语义分段处理，解析层不替两者做决定。
 *
 * `delay-seconds` 按 RFC 9110 只允许非负十进制整数；负数等数值形态绝不能落入
 * `new Date()`（非标准日期字符串由引擎自行解释，例如 V8 会把 "-1" 当成
 * 2001-01-01 而返回 0 等待），否则非法头会绕过缺省指数退避。
 */
const NUMERIC_HEADER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export function parseRetryAfterMs(header: string | null): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (NUMERIC_HEADER.test(value)) {
    const seconds = Number(value);
    // 指数记法可能溢出为 Infinity；有限毫秒是解析结果的基本前提，溢出按非法头回退缺省退避。
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
  }
  const at = new Date(value).getTime();
  if (!Number.isNaN(at)) return Math.max(0, at - Date.now());
  return undefined;
}

/** 上传退避的等待上限：与 `upload.ts` 的指数退避硬顶一致，网关值不得绕过 */
export const MAX_UPLOAD_RETRY_AFTER_MS = 30_000;

export function uploadRetryAfterMs(header: string | null): number | undefined {
  const parsed = parseRetryAfterMs(header);
  return parsed === undefined ? undefined : Math.min(MAX_UPLOAD_RETRY_AFTER_MS, parsed);
}
