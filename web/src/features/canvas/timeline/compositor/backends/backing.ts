/**
 * Backing 尺寸：只重建画布像素缓冲，不写 CSS 几何。
 * 画布 CSS 的 left/top/width/height 由预览画框唯一负责（10.31 第 5、7 条），
 * 避免防抖中的旧 backing 重建覆盖新画布尺寸。
 */
export interface BackingSize {
  readonly width: number;
  readonly height: number;
  readonly changed: boolean;
}

/** 直接设置 backing 像素；预算换算由调用方（compositor）负责。 */
export function resizeBackingPixels(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): BackingSize {
  const nextWidth = Math.max(1, Math.round(width));
  const nextHeight = Math.max(1, Math.round(height));
  const changed = canvas.width !== nextWidth || canvas.height !== nextHeight;
  if (changed) {
    canvas.width = nextWidth;
    canvas.height = nextHeight;
  }
  return { width: nextWidth, height: nextHeight, changed };
}

export function resizeBacking(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  dpr: number,
): BackingSize {
  return resizeBackingPixels(canvas, width * dpr, height * dpr);
}
