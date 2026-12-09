/**
 * Web 共享字体库公共入口。
 *
 * 目录、资产注入、加载与预览的唯一公共 API；内部文件之间使用相对导入。
 * 测试专用 reset 函数由各内部模块导出，不进入产品公共入口。
 */
export { ensureFontStylesheet } from "./assets";
export type {
  FontCategory,
  FontEntry,
  FontFamily,
  FontGroup,
  FontStyle,
  FontWeight,
} from "./catalog";
export {
  fontEntry,
  fontFaceFamily,
  fontGroups,
  fontNearestWeight,
  fontStack,
  fontSupportsStyle,
  fontWeights,
  isFontFamily,
  validateFontCatalog,
} from "./catalog";
export type { FontRequest } from "./loader";
export { ensureFont, ensureFonts } from "./loader";
export {
  ensureFontPreview,
  fontPreviewSample,
  isFontPreviewReady,
} from "./preview";
