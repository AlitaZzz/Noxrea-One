import { ApiError } from "@/lib/api/client";
import { resolveApiError } from "@/lib/api/error-message";
import { globalFeedback, type NotificationApi } from "@/lib/feedback";
import { SessionChangedError } from "@/lib/session-lifecycle";

/** Non-React callers share the adapter registered by the UI provider. */
export function showGlobalNotification(): NotificationApi {
  return globalFeedback.notification;
}

/** 失败文案：ApiError 使用服务端本地化消息，其余按兜底 key 解析。 */
export function failureMessage(e: unknown, fallbackKey: string): string {
  return e instanceof ApiError ? e.message : resolveApiError(null, undefined, fallbackKey);
}

/** 非 React 写操作失败提示（已有文案）。 */
export function notifyFailureMessage(message: string): void {
  showGlobalNotification().error({ title: message, placement: "bottomRight", duration: 6 });
}

/** 写操作失败提示；会话切换期间的取消不应覆盖新会话的反馈。 */
export function notifyFailure(e: unknown, fallbackKey: string): void {
  if (e instanceof SessionChangedError) return;
  notifyFailureMessage(failureMessage(e, fallbackKey));
}
