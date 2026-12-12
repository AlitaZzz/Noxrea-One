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

/**
 * 视频/图片采样尺寸：基础矩形 × max(1, scaleX, scaleY)，保持源宽高比，
 * 不超过源显示分辨率；返回整数像素。基础矩形须与调用方输出空间一致
 * （预览为 backing 像素，导出为输出像素）。
 */
export function visualSamplingSize(
  baseRect: PreviewFrameRect,
  sourceWidth: number,
  sourceHeight: number,
  scaleX: number,
  scaleY: number,
): PreviewBackingSize {
  const source = isPositiveFinite(sourceWidth) && isPositiveFinite(sourceHeight)
    ? { width: sourceWidth, height: sourceHeight }
    : { width: 1, height: 1 };
  const scale = Math.max(1, Number.isFinite(scaleX) ? scaleX : 1, Number.isFinite(scaleY) ? scaleY : 1);
  const baseWidth = isPositiveFinite(baseRect.width) ? baseRect.width : source.width;
  let width = Math.max(1, Math.round(baseWidth * scale));
  let height = Math.max(1, Math.round((width * source.height) / source.width));
  if (width > source.width) {
    width = Math.round(source.width);
    height = Math.max(1, Math.round((width * source.height) / source.width));
  }
  if (height > source.height) {
    height = Math.round(source.height);
    width = Math.max(1, Math.round((height * source.width) / source.height));
  }
  return { width, height };
}

/** 单层样本上限：源纹理字节容量与设备纹理边长（Canvas2D / 导出不传）。 */
export interface VisualSamplingLimit {
  readonly maxBytes: number;
  readonly maxEdge: number;
}

/**
 * 把现行采样尺寸压到单层纹理容量与设备边长以内
 * （Spec: timeline-preview-texture-budget-cap §2）。
 * 只缩不放、保持宽高比、宽高至少 1；无需缩小时原样返回。
 */
export function capVisualSamplingSize(
  size: PreviewBackingSize,
  limit: VisualSamplingLimit,
): PreviewBackingSize {
  const width = isPositiveFinite(size.width) ? Math.max(1, Math.floor(size.width)) : 1;
  const height = isPositiveFinite(size.height) ? Math.max(1, Math.floor(size.height)) : 1;
  const maxEdge = Number.isFinite(limit.maxEdge)
    ? Math.max(1, Math.floor(limit.maxEdge))
    : 0;
  const maxPixels = Number.isFinite(limit.maxBytes)
    ? Math.max(1, Math.floor(limit.maxBytes / 4))
    : 0;
  const byteScale = maxPixels > 0 && width * height > maxPixels
    ? Math.sqrt(maxPixels / (width * height))
    : 1;
  const edgeScale = maxEdge > 0 ? Math.min(1, maxEdge / width, maxEdge / height) : 1;
  const scale = Math.min(byteScale, edgeScale);
  if (!(scale < 1)) return { width, height };
  let cappedWidth = Math.max(1, Math.floor(width * scale));
  let cappedHeight = Math.max(1, Math.floor(height * scale));
  if (maxPixels > 0 && cappedWidth * cappedHeight > maxPixels) {
    // 短边至少 1 像素可能让极端宽高比在取整后重新超限：按面积反算长边。
    if (cappedWidth >= cappedHeight) {
      cappedWidth = Math.max(1, Math.floor(maxPixels / cappedHeight));
    } else {
      cappedHeight = Math.max(1, Math.floor(maxPixels / cappedWidth));
    }
  }
  return { width: cappedWidth, height: cappedHeight };
}

export interface PreviewImageRequest {
  width: number;
  height: number;
  thumbnail: boolean;
}

const PREVIEW_MAX_DPR = 2;
export const PREVIEW_MAX_LONG_EDGE = 2560;
export const PREVIEW_MAX_PIXELS = 4_000_000;
export const PREVIEW_ZOOM_MIN = 0.25;
export const PREVIEW_ZOOM_MAX = 16;
export const PREVIEW_ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;

export interface PreviewViewState {
  zoom: number;
  panX: number;
  panY: number;
}

export const PREVIEW_FIT_VIEW: Readonly<PreviewViewState> = { zoom: 1, panX: 0, panY: 0 };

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

export function clampPreviewZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, zoom));
}

/** 平移上限：缩放后的画布矩形必须始终覆盖视口中心。 */
export function previewPanLimits(
  stageWidth: number,
  stageHeight: number,
  frameWidth: number,
  frameHeight: number,
  zoom: number,
): { x: number; y: number } {
  const safeZoom = clampPreviewZoom(zoom);
  return {
    x: Math.max(0, (frameWidth * safeZoom - stageWidth) / 2),
    y: Math.max(0, (frameHeight * safeZoom - stageHeight) / 2),
  };
}

export function clampPreviewView(
  stageWidth: number,
  stageHeight: number,
  fitWidth: number,
  fitHeight: number,
  view: PreviewViewState,
): PreviewViewState {
  const zoom = clampPreviewZoom(view.zoom);
  const limits = previewPanLimits(stageWidth, stageHeight, fitWidth, fitHeight, zoom);
  return {
    zoom,
    panX: Math.min(limits.x, Math.max(-limits.x, Number.isFinite(view.panX) ? view.panX : 0)),
    panY: Math.min(limits.y, Math.max(-limits.y, Number.isFinite(view.panY) ? view.panY : 0)),
  };
}

/**
 * 缩放后的画布 CSS 矩形：以 Fit 画框为基础、视口中心为缩放原点，再叠加平移并夹取。
 * 结果可能超出舞台，由舞台 `overflow-hidden` 裁剪。
 */
export function previewCanvasRect(
  stageWidth: number,
  stageHeight: number,
  fitWidth: number,
  fitHeight: number,
  view: PreviewViewState,
): PreviewFrameRect {
  const clamped = clampPreviewView(stageWidth, stageHeight, fitWidth, fitHeight, view);
  const width = fitWidth * clamped.zoom;
  const height = fitHeight * clamped.zoom;
  return {
    x: (stageWidth - width) / 2 + clamped.panX,
    y: (stageHeight - height) / 2 + clamped.panY,
    width,
    height,
  };
}

/**
 * 围绕视口中心缩放：保持视口中心对应的画布点不变。
 * 由 `0.5 - pan / (fit × zoom)` 推导，平移按新旧缩放比缩放。
 */
export function previewZoomAtCenter(
  stageWidth: number,
  stageHeight: number,
  fitWidth: number,
  fitHeight: number,
  view: PreviewViewState,
  nextZoom: number,
): PreviewViewState {
  const zoom = clampPreviewZoom(nextZoom);
  const ratio = zoom / clampPreviewZoom(view.zoom);
  return clampPreviewView(stageWidth, stageHeight, fitWidth, fitHeight, {
    zoom,
    panX: view.panX * ratio,
    panY: view.panY * ratio,
  });
}

/**
 * 画框 CSS 尺寸对应的 backing 尺寸。
 * `scale = min(devicePixelRatio, 2, 2560/长边, sqrt(4,000,000/(cssW×cssH)))`；
 * 取整后若像素超预算，下调较大边直到满足；传入 `maxEdge`（WebGL2 设备
 * 纹理边长上限）时再按长边等比缩小。非法尺寸回退 2×2。
 */
export function previewBackingSize(
  frameWidth: number,
  frameHeight: number,
  devicePixelRatio: number,
  maxEdge?: number,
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
  // WebGL2 scene/FBO 的边长不得超过设备 maxTextureSize；按长边等比缩小，
  // 保持画框比例，避免 scene 纹理分配失败导致整帧无法上屏。
  if (maxEdge !== undefined && isPositiveFinite(maxEdge)) {
    const edge = Math.max(2, Math.floor(maxEdge));
    if (width > edge || height > edge) {
      const ratio = Math.min(edge / width, edge / height);
      width = Math.max(2, Math.floor(width * ratio));
      height = Math.max(2, Math.floor(height * ratio));
    }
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
