/**
 * 预览画框与 backing 尺寸（纯函数，规则 10.15.4.1）。
 *
 * - 画框：预览区内容盒内按合成比例 `contain` 并居中；一条边贴满可用区域。
 * - backing：画框 CSS 尺寸 × 有效缩放，受 DPR、长边 2560 与总像素 4,000,000 约束。
 */
import { normalizeResizeWidth } from "@noxrea/shared/media-tiers";

export interface PreviewFrameRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreviewBackingSize {
  width: number;
  height: number;
}

export interface PreviewImageRequest {
  width: number;
  height: number;
  thumbnail: boolean;
}

const PREVIEW_MAX_DPR = 2;
export const PREVIEW_MAX_LONG_EDGE = 2560;
export const PREVIEW_MAX_PIXELS = 4_000_000;

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * 内容盒内按源比例 contain 并居中的矩形（预览画框、引擎绘制与导出共用）；
 * 非法尺寸返回全 0，不产生 NaN。
 */
export function containRect(
  containerWidth: number,
  containerHeight: number,
  sourceWidth: number,
  sourceHeight: number,
): PreviewFrameRect {
  if (
    !isPositiveFinite(containerWidth) ||
    !isPositiveFinite(containerHeight) ||
    !isPositiveFinite(sourceWidth) ||
    !isPositiveFinite(sourceHeight)
  ) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const scale = Math.min(containerWidth / sourceWidth, containerHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return { x: (containerWidth - width) / 2, y: (containerHeight - height) / 2, width, height };
}

/** 预览区内容盒内按合成比例 contain 并居中的画框（10.15.4.1.1） */
export function previewFrameRect(
  stageWidth: number,
  stageHeight: number,
  compositeWidth: number,
  compositeHeight: number,
): PreviewFrameRect {
  return containRect(stageWidth, stageHeight, compositeWidth, compositeHeight);
}

/**
 * 画框 CSS 尺寸对应的 backing 尺寸。
 * `scale = min(devicePixelRatio, 2, 2560/长边, sqrt(4,000,000/(cssW×cssH)))`；
 * 取整后若像素超预算，下调较大边直到满足。非法尺寸回退 2×2。
 */
export function previewBackingSize(
  frameWidth: number,
  frameHeight: number,
  devicePixelRatio: number,
): PreviewBackingSize {
  if (!isPositiveFinite(frameWidth) || !isPositiveFinite(frameHeight)) {
    return { width: 2, height: 2 };
  }
  const dpr = isPositiveFinite(devicePixelRatio) ? devicePixelRatio : 1;
  const longEdge = Math.max(frameWidth, frameHeight);
  const scale = Math.min(
    dpr,
    PREVIEW_MAX_DPR,
    PREVIEW_MAX_LONG_EDGE / longEdge,
    Math.sqrt(PREVIEW_MAX_PIXELS / (frameWidth * frameHeight)),
  );
  let width = Math.max(2, Math.round(frameWidth * scale));
  let height = Math.max(2, Math.round(frameHeight * scale));
  while (width * height > PREVIEW_MAX_PIXELS) {
    if (width >= height) width -= 1;
    else height -= 1;
    if (width <= 2 && height <= 2) break;
  }
  return { width, height };
}

/**
 * 图片 `?w=` 请求档位（10.15.4.1.5）：
 * `target = min(sourceWidth, round(显示宽度))`，向上取档且不超过源宽；
 * `target >= sourceWidth` 时请求原图。解码高度按源比例取整。
 */
export function previewImageRequest(
  sourceWidth: number,
  sourceHeight: number,
  displayWidth: number,
): PreviewImageRequest {
  const safeWidth = isPositiveFinite(sourceWidth) ? Math.max(1, Math.round(sourceWidth)) : 1;
  const safeHeight = isPositiveFinite(sourceHeight) ? Math.max(1, Math.round(sourceHeight)) : 1;
  if (!isPositiveFinite(displayWidth)) {
    return { width: safeWidth, height: safeHeight, thumbnail: false };
  }
  const target = Math.min(safeWidth, Math.max(1, Math.round(displayWidth)));
  if (target >= safeWidth) {
    return { width: safeWidth, height: safeHeight, thumbnail: false };
  }
  const tier = normalizeResizeWidth(target);
  if (tier > safeWidth) {
    return { width: safeWidth, height: safeHeight, thumbnail: false };
  }
  return {
    width: tier,
    height: Math.max(1, Math.round((tier * safeHeight) / safeWidth)),
    thumbnail: true,
  };
}
