/**
 * 预览文本位图：按文档分辨率栅格化并缓存，compositor 只做缩放/旋转/透明度/混合。
 * 导出不走位图，直接调用同一个 `text-renderer`。
 */
import type { TimelineTextRangeStyle, TimelineTextStyle } from "../model";
import { ensureTimelineTextFonts, timelineTextFontGeneration, timelineTextFontRequestsOf } from "./font-loader";
import {
  cachedTimelineTextLayout,
  clearTimelineTextLayoutCache,
  type TimelineTextLayout,
} from "./text-layout";
import { renderTimelineTextLayout } from "./text-renderer";

export type TimelineTextBitmap = ImageBitmap | HTMLCanvasElement;

export interface TimelineTextRaster {
  /** 内容/样式/字体/尺寸的稳定标识；预览去重与合成器纹理键使用。 */
  readonly key: string;
  readonly bitmap: TimelineTextBitmap;
  /** 位图在文档坐标中的矩形（不含 transform.position）。 */
  readonly rect: { x: number; y: number; width: number; height: number };
  readonly layout: TimelineTextLayout;
}

export interface TimelineTextRasterInput {
  readonly text: string;
  readonly style: TimelineTextStyle;
  readonly ranges?: readonly TimelineTextRangeStyle[];
  readonly documentWidth: number;
  readonly documentHeight: number;
  /** 显式文本盒宽（文档像素）；缺省 = 自动 */
  readonly boxWidth?: number;
  /** 显式文本盒高（文档像素）；缺省 = 自动 */
  readonly boxHeight?: number;
  /**
   * 设备纹理边长上限（WebGL2 maxTextureSize）。位图按该上限等比缩小栅格化，
   * 避免文本层因超过设备纹理上限而在上屏校验中被拒绝。
   */
  readonly maxBitmapEdge?: number;
}

const MAX_BITMAP_AREA = 4_000_000;
const MAX_BITMAP_EDGE = 4096;
const CACHE_LIMIT = 48;

const cache = new Map<string, TimelineTextRaster>();
const pending = new Map<string, Promise<TimelineTextRaster | null>>();
let cacheEpoch = 0;

interface RasterLimits {
  readonly maxArea: number;
  readonly maxEdge: number;
}

function limitsOf(input: TimelineTextRasterInput): RasterLimits {
  const requested = input.maxBitmapEdge;
  const maxEdge = isPositiveFinite(requested)
    ? Math.max(1, Math.min(MAX_BITMAP_EDGE, Math.floor(requested)))
    : MAX_BITMAP_EDGE;
  return { maxArea: Math.min(MAX_BITMAP_AREA, maxEdge * maxEdge), maxEdge };
}

function isPositiveFinite(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function rasterScaleOf(width: number, height: number, limits: RasterLimits): number {
  const areaScale = Math.sqrt(limits.maxArea / Math.max(1, width * height));
  const edgeScale = limits.maxEdge / Math.max(1, width, height);
  return Math.min(1, areaScale, edgeScale);
}

function inputKeyOf(input: TimelineTextRasterInput): string {
  return JSON.stringify([
    input.text,
    input.style,
    input.ranges ?? [],
    input.boxWidth ?? null,
    input.boxHeight ?? null,
    input.documentWidth,
    input.documentHeight,
    input.maxBitmapEdge ?? null,
  ]);
}

function cacheKeyOf(input: TimelineTextRasterInput, scale: number): string {
  return JSON.stringify([
    timelineTextFontGeneration(),
    input.text,
    input.style,
    input.ranges ?? [],
    input.boxWidth ?? null,
    input.boxHeight ?? null,
    input.documentWidth,
    input.documentHeight,
    input.maxBitmapEdge ?? null,
    scale.toFixed(4),
  ]);
}

function disposeRaster(raster: TimelineTextRaster): void {
  if (typeof ImageBitmap !== "undefined" && raster.bitmap instanceof ImageBitmap) {
    raster.bitmap.close();
  }
}

/**
 * 位图缓存只在容量淘汰时放弃引用，不得关闭位图：已交付给预览调度/保留帧/
 * 瞬态覆盖的 raster 生命周期由消费方持有，淘汰时关闭会造成异步重绘读取已
 * 关闭的 ImageBitmap。未被引用的位图由 GC 回收；只有编辑器卸载时
 * `disposeTimelineTextRasters` 才显式关闭全部位图。
 */
function store(key: string, raster: TimelineTextRaster): void {
  cache.set(key, raster);
  if (cache.size <= CACHE_LIMIT) return;
  const oldest = cache.keys().next().value;
  if (oldest === undefined) return;
  cache.delete(oldest);
}

/** 清除全部缓存；轨道删除/编辑器卸载时调用。 */
export function disposeTimelineTextRasters(): void {
  cacheEpoch += 1;
  for (const raster of cache.values()) disposeRaster(raster);
  cache.clear();
  pending.clear();
  clearTimelineTextLayoutCache();
}

function renderToCanvas(
  layout: TimelineTextLayout,
  scale: number,
): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(layout.bitmap.width * scale));
  canvas.height = Math.max(1, Math.ceil(layout.bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.scale(scale, scale);
  renderTimelineTextLayout(context, layout);
  return canvas;
}

/**
 * 盒宽拖动期间的同步位图：字体已在编辑器中加载，按当前布局立即重排并绘制。
 * 结果进入同一位图缓存，提交后播放引擎可直接复用，避免松手回跳旧排版。
 */
export function rasterizeTimelineTextTransient(
  input: TimelineTextRasterInput,
): TimelineTextRaster | null {
  const layout = cachedTimelineTextLayout(input);
  const scale = rasterScaleOf(layout.bitmap.width, layout.bitmap.height, limitsOf(input));
  const key = cacheKeyOf(input, scale);
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const canvas = renderToCanvas(layout, scale);
  if (!canvas) return null;
  const raster: TimelineTextRaster = {
    key,
    bitmap: canvas,
    rect: {
      x: layout.bitmap.x,
      y: layout.bitmap.y,
      width: layout.bitmap.width,
      height: layout.bitmap.height,
    },
    layout,
  };
  store(key, raster);
  return raster;
}

export async function rasterizeTimelineText(
  input: TimelineTextRasterInput,
): Promise<TimelineTextRaster | null> {
  const pendingKey = inputKeyOf(input);
  const inFlight = pending.get(pendingKey);
  if (inFlight) return inFlight;

  const epoch = cacheEpoch;
  const task = (async (): Promise<TimelineTextRaster | null> => {
    // 先等字体就绪再排版：回退字体测量出的行盒不能被缓存成正式结果。
    await ensureTimelineTextFonts(timelineTextFontRequestsOf(input));
    const layout = cachedTimelineTextLayout(input);
    const scale = rasterScaleOf(layout.bitmap.width, layout.bitmap.height, limitsOf(input));
    const key = cacheKeyOf(input, scale);
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    const canvas = renderToCanvas(layout, scale);
    if (!canvas) return null;
    let bitmap: TimelineTextBitmap = canvas;
    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(canvas, { premultiplyAlpha: "premultiply" });
      } catch {
        bitmap = canvas;
      }
    }
    const raster: TimelineTextRaster = {
      key,
      bitmap,
      rect: {
        x: layout.bitmap.x,
        y: layout.bitmap.y,
        width: layout.bitmap.width,
        height: layout.bitmap.height,
      },
      layout,
    };
    // 编辑器在异步栅格化期间卸载：结果不得重新填充已清空的缓存。
    if (epoch === cacheEpoch) store(key, raster);
    return raster;
  })()
    .catch(() => {
      console.error("timeline.textRenderError");
      return null;
    })
    .finally(() => {
      pending.delete(pendingKey);
    });
  pending.set(pendingKey, task);
  return task;
}
