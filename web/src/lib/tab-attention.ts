/**
 * 浏览器标签页标题的后台完成计数。
 *
 * 页面在后台（document.hidden）期间收到生成完成时，标题前加「(N) 生成完成 · 」；
 * 回到标签页（visibilitychange / focus）立即清除并恢复原标题。只依赖 DOM，
 * 不持有业务状态；标签文案由调用方传入（走 i18n）。
 */
import { onSessionChange } from "./session-lifecycle";

let unseenCount = 0;
let baseTitle: string | null = null;
let listening = false;

export function composeDocumentTitle(baseTitle: string, attentionCount: number, attentionLabel: string): string {
  if (attentionCount <= 0) return baseTitle;
  const display = attentionCount > 99 ? "99+" : String(attentionCount);
  const prefix = `(${display}) ${attentionLabel}`;
  return baseTitle ? `${prefix} · ${baseTitle}` : prefix;
}

/**
 * 标签页在后台时记下完成数量并更新标题；返回 false 表示页面当前可见，
 * 调用方应直接展示通知。
 */
export function remindHiddenTab(count: number, label: string): boolean {
  if (typeof document === "undefined" || !document.hidden || count <= 0) return false;
  if (baseTitle === null) baseTitle = document.title;
  unseenCount += count;
  ensureVisibilityListener();
  document.title = composeDocumentTitle(baseTitle, unseenCount, label);
  return true;
}

/** 回到标签页时清除计数并恢复原标题。 */
export function clearTabAttention(): void {
  if (typeof document === "undefined" || !unseenCount || document.hidden) return;
  resetTabAttention();
}

function resetTabAttention(): void {
  if (typeof document === "undefined") return;
  unseenCount = 0;
  if (baseTitle !== null) {
    document.title = baseTitle;
    baseTitle = null;
  }
}

function ensureVisibilityListener(): void {
  if (listening) return;
  listening = true;
  document.addEventListener("visibilitychange", clearTabAttention);
  window.addEventListener("focus", clearTabAttention);
}

// 账号退出 / 切换：无论标签页是否在后台都恢复标题，避免旧账号的完成计数残留。
onSessionChange(resetTabAttention);
