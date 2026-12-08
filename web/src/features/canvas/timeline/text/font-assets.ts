/**
 * 时间线字体 CSS 按需注入。
 *
 * 40 个字体目录不能全部进入首屏；每个 token 的 CSS 与 WOFF2 由构建脚本
 * 生成到 `public/fonts/timeline/<token>/`，首次使用时再插入 `<link>`。
 * 同一 token 的加载 Promise 只创建一次；CSS 加载完成后再调用
 * `document.fonts.load`，避免在 @font-face 尚不存在时误判失败。
 */
import type { TimelineTextFontFamily } from "./font-catalog";

const FONT_ASSET_ROOT = "/fonts/timeline";
const stylesheets = new Map<TimelineTextFontFamily, Promise<boolean>>();

export function timelineTextFontStylesheetUrl(
  fontFamily: TimelineTextFontFamily,
): string {
  return `${FONT_ASSET_ROOT}/${fontFamily}/index.css`;
}

/** 注入并等待单个字体 CSS；失败结果在本次会话内缓存，避免重复请求。 */
export function ensureTimelineTextFontStylesheet(
  fontFamily: TimelineTextFontFamily,
): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(true);
  const existing = stylesheets.get(fontFamily);
  if (existing) return existing;

  const pending = new Promise<boolean>((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = timelineTextFontStylesheetUrl(fontFamily);
    link.dataset.timelineTextFont = fontFamily;
    link.addEventListener("load", () => resolve(true), { once: true });
    link.addEventListener("error", () => resolve(false), { once: true });
    document.head.appendChild(link);
  });
  stylesheets.set(fontFamily, pending);
  return pending;
}

/** 测试专用：清空 CSS 就绪缓存与已注入的 `<link>`。 */
export function resetTimelineTextFontAssetStateForTests(): void {
  stylesheets.clear();
  if (typeof document === "undefined") return;
  for (const link of document.querySelectorAll("link[data-timeline-text-font]")) {
    link.remove();
  }
}
