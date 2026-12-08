/**
 * 字体选择器的可见行预览加载。
 *
 * 预览只负责让样本字形就绪：先注入同源字体 CSS，再等待样本文本的
 * `document.fonts.load`。它与文档字体加载隔离——预览失败不记录
 * `timeline.textFontFallback`、不提升字体 generation，也不影响布局/位图缓存；
 * 调用方在就绪前不显示目标字体，避免回退字体先出现再跳变。
 */
import { ensureTimelineTextFontStylesheet } from "./font-assets";
import {
  timelineTextFontEntry,
  timelineTextFontFaceFamily,
  type TimelineTextFontFamily,
  timelineTextFontNearestWeight,
} from "./font-catalog";

const previews = new Map<TimelineTextFontFamily, Promise<boolean>>();
const ready = new Set<TimelineTextFontFamily>();

/** 中文样本用常用汉字，非中文样本用大小写字母。 */
export function timelineTextFontPreviewSample(fontFamily: TimelineTextFontFamily): string {
  return timelineTextFontEntry(fontFamily).category.startsWith("chinese-") ? "永" : "Aa";
}

/** 预览统一使用常规字重，便于横向比较字形。 */
export function timelineTextFontPreviewSpec(fontFamily: TimelineTextFontFamily): string {
  return `normal ${timelineTextFontNearestWeight(fontFamily, 400)} 16px "${timelineTextFontFaceFamily(fontFamily)}"`;
}

export function isTimelineTextFontPreviewReady(fontFamily: TimelineTextFontFamily): boolean {
  return ready.has(fontFamily);
}

/** 等待单个字体的预览样本就绪；失败结果按字体缓存，避免滚动时重复请求。 */
export function ensureTimelineTextFontPreview(
  fontFamily: TimelineTextFontFamily,
): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve(false);
  const existing = previews.get(fontFamily);
  if (existing) return existing;

  const pending = ensureTimelineTextFontStylesheet(fontFamily)
    .then(async (stylesheetReady) => {
      if (!stylesheetReady) return false;
      const faces = await document.fonts.load(
        timelineTextFontPreviewSpec(fontFamily),
        timelineTextFontPreviewSample(fontFamily),
      );
      return faces.length > 0;
    })
    .catch(() => false)
    .then((loaded) => {
      if (loaded) ready.add(fontFamily);
      return loaded;
    });
  previews.set(fontFamily, pending);
  return pending;
}

/** 测试专用：清空预览就绪缓存；字体 CSS 缓存由 font-assets 的 reset 负责。 */
export function resetTimelineTextFontPreviewStateForTests(): void {
  previews.clear();
  ready.clear();
}
