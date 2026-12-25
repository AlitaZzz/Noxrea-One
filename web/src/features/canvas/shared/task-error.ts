/**
 * 生成任务失败原因的展示文案（SSE 通知与下载失败遮罩共用）。
 * 服务端可判定的错误码取本地化文案；上游返回的原文截断后原样展示。
 */
import i18n from "@/lib/i18n/config";

/** 失败详情的长度上限：仅用于拦截上游返回整页 HTML 等失控内容 */
const MAX_ERROR_LEN = 1000;

export function resolveTaskError(evt: { error?: string; errorCode?: string }): string {
  if (evt.errorCode) {
    const key = `error.${evt.errorCode}`;
    if (i18n.exists(key)) return i18n.t(key);
  }
  const raw = evt.error ?? "";
  return raw.length > MAX_ERROR_LEN ? `${raw.slice(0, MAX_ERROR_LEN - 1)}…` : raw;
}
