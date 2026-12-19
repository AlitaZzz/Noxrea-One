/**
 * 裁剪面板共享的选框常量与几何计算（图片 / 视频裁剪共用）。
 * 比例在源像素空间定义（如 4/3 表示 w:h = 4:3 像素），比例坐标中的换算见各函数。
 */

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DisplaySize {
  w: number;
  h: number;
}

export type CropHandle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const ASPECT_PRESETS: { label: string; value: number | undefined }[] = [
  { label: "crop.aspect.free", value: undefined },
  { label: "crop.aspect.1_1", value: 1 },
  { label: "crop.aspect.4_3", value: 4 / 3 },
  { label: "crop.aspect.3_4", value: 3 / 4 },
  { label: "crop.aspect.16_9", value: 16 / 9 },
  { label: "crop.aspect.9_16", value: 9 / 16 },
];

export const INITIAL_CROP_RECT: CropRect = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

const MIN_CROP_SIZE = 20;

/**
 * 钳到 [0,1] 边界，可选比例锁定。
 * 比例坐标换算：pixelW = w * dispW，pixelH = h * dispH；
 * pixelAspect = (w * dispW) / (h * dispH) => w/h = pixelAspect * dispH / dispW。
 */
function clampCropRect(r: CropRect, displaySize: DisplaySize, lockAspect?: number): CropRect {
  let { x, y, w, h } = r;
  const fracAspect = lockAspect ? lockAspect * (displaySize.h / displaySize.w) : 0;
  if (lockAspect && lockAspect > 0) {
    h = w / fracAspect;
  }
  // 最小显示像素换算到比例坐标
  w = Math.max(MIN_CROP_SIZE / displaySize.w, w);
  h = Math.max(MIN_CROP_SIZE / displaySize.h, h);
  // 钳到边界
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x + w > 1) w = 1 - x;
  if (y + h > 1) h = 1 - y;
  if (lockAspect && lockAspect > 0) {
    w = h * fracAspect;
    if (x + w > 1) { w = 1 - x; h = w / fracAspect; }
  }
  return { x, y, w, h };
}

/** 拖动移动或手柄调整后的选框（dx / dy 为比例坐标增量） */
export function dragCropRect(params: {
  startRect: CropRect;
  handle: CropHandle;
  dx: number;
  dy: number;
  aspect?: number;
  displaySize: DisplaySize;
}): CropRect {
  const { startRect, handle, dx, dy, aspect, displaySize } = params;
  const r = { ...startRect };
  if (handle === "move") {
    r.x = Math.max(0, Math.min(1 - startRect.w, startRect.x + dx));
    r.y = Math.max(0, Math.min(1 - startRect.h, startRect.y + dy));
  } else {
    // Resize: move only the dragged edge, keep opposite edge fixed
    if (handle.includes("w")) { r.x = startRect.x + dx; r.w = startRect.w - dx; }
    if (handle.includes("e")) { r.w = startRect.w + dx; }
    if (handle.includes("n")) { r.y = startRect.y + dy; r.h = startRect.h - dy; }
    if (handle.includes("s")) { r.h = startRect.h + dy; }
    // Handle aspect lock during resize
    if (aspect && aspect > 0) {
      const fa = aspect * (displaySize.h / displaySize.w);
      if (handle === "n" || handle === "s") {
        // Height drove the change, adjust width and center horizontally
        r.w = r.h * fa;
        r.x = startRect.x + (startRect.w - r.w) / 2;
      } else if (handle === "e" || handle === "w") {
        // Width drove the change, adjust height and center vertically
        r.h = r.w / fa;
        r.y = startRect.y + (startRect.h - r.h) / 2;
      } else {
        // Corner: keep opposite corner fixed
        r.w = r.h * fa;
        if (handle === "nw") { r.x = startRect.x + startRect.w - r.w; }
        else if (handle === "sw") { r.x = startRect.x + startRect.w - r.w; }
        // ne, se: r.x stays (west edge fixed by "e" handler)
      }
    }
    // Normalize negative width/height
    if (r.w < 0) { r.x += r.w; r.w = -r.w; }
    if (r.h < 0) { r.y += r.h; r.h = -r.h; }
  }
  return clampCropRect(r, displaySize, aspect);
}

/** 切换固定比例时的初始选框：宽度 0.8，高度超出 0.95 时以高度为准并居中 */
export function aspectCropRect(newAspect: number, displaySize: DisplaySize): CropRect {
  const fracAspect = newAspect * (displaySize.h / displaySize.w);
  let w = 0.8;
  let h = w / fracAspect;
  if (h > 0.95) { h = 0.95; w = h * fracAspect; }
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
