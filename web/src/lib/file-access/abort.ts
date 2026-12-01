/**
 * 取消语义（规则 3.3）：解析层以 `AbortError` 结算被取消的请求（会话切换、
 * 订阅撤销），fetch 中止同样是 `AbortError`。取消不是失败，调用方不得据此进入失败态。
 *
 * 构造与判定放在同一处：两侧若各写一套 name 字符串，改一处漏一处会让取消被当成失败。
 */
const ABORT_MESSAGE = "File access request cancelled";

export function abortError(): DOMException {
  return new DOMException(ABORT_MESSAGE, "AbortError");
}

export function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (error as { name?: unknown }).name === "AbortError";
}

/**
 * 中止原因：优先使用调用方提供的原因，缺失时回退到统一 `AbortError`。
 * Promise 等待与检查点共用本函数，避免各处各写一份 DOMException 兜底。
 */
export function abortReason(signal?: AbortSignal): unknown {
  return signal?.reason ?? abortError();
}

/**
 * 检查点：已中止时以中止原因抛出，未中止则不做事。
 * 供长流程在异步步骤之间复用同一中止判定。
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}
