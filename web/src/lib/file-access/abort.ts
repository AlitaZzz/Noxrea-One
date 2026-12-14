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

/** 中止原因：优先使用调用方提供的原因，缺失时回退到统一 `AbortError`。 */
function abortReason(signal?: AbortSignal): unknown {
  return signal?.reason ?? abortError();
}

/**
 * 检查点：已中止时以中止原因抛出，未中止则不做事。
 * 供长流程在异步步骤之间复用同一中止判定。
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}

/**
 * 等待 Promise 结算，同时允许取消立即结束等待：中止时以中止原因拒绝，
 * 原任务继续运行并丢弃其晚到结果或异常（不得产生未处理拒绝）。
 * 用于底层 API 不接收信号的等待（能力探测、保存冲刷等），调用方取消后不得进入下一步。
 */
export function raceAbort<T>(task: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return task;
  if (signal.aborted) {
    void task.catch(() => undefined);
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      cleanup();
      reject(abortReason(signal));
    };
    const cleanup = (): void => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    task.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      },
    );
  });
}
