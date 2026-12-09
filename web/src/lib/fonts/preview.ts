/**
 * 字体选择器的可见行预览加载。
 *
 * 预览只负责让样本字形就绪：先注入同源字体 CSS，再等待样本文本的
 * `document.fonts.load`。它与文档字体加载隔离——预览失败不记录文档字体
 * 诊断、不提升字体 generation，也不影响布局/位图缓存；调用方在就绪前
 * 不显示目标字体，避免回退字体先出现再跳变。
 */
import { ensureFontStylesheet } from "./assets";
import {
  fontEntry,
  fontFaceFamily,
  type FontFamily,
  fontNearestWeight,
} from "./catalog";

const previews = new Map<FontFamily, Promise<boolean>>();
const ready = new Set<FontFamily>();

/** 中文样本用常用汉字，非中文样本用大小写字母。 */
export function fontPreviewSample(fontFamily: FontFamily): string {
  return fontEntry(fontFamily).category.startsWith("chinese-") ? "永" : "Aa";
}

/** 预览统一使用常规字重，便于横向比较字形。 */
export function fontPreviewSpec(fontFamily: FontFamily): string {
  return `normal ${fontNearestWeight(fontFamily, 400)} 16px "${fontFaceFamily(fontFamily)}"`;
}

export function isFontPreviewReady(fontFamily: FontFamily): boolean {
  return ready.has(fontFamily);
}

/** 等待单个字体的预览样本就绪；失败结果按字体缓存，避免滚动时重复请求。 */
export function ensureFontPreview(fontFamily: FontFamily): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve(false);
  const existing = previews.get(fontFamily);
  if (existing) return existing;

  const pending = ensureFontStylesheet(fontFamily)
    .then(async (stylesheetReady) => {
      if (!stylesheetReady) return false;
      const faces = await document.fonts.load(
        fontPreviewSpec(fontFamily),
        fontPreviewSample(fontFamily),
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

/** 测试专用：清空预览就绪缓存；字体 CSS 缓存由 assets 的 reset 负责。 */
export function resetFontPreviewStateForTests(): void {
  previews.clear();
  ready.clear();
}
