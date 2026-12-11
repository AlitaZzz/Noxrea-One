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
}

const MAX_BITMAP_AREA = 4_000_000;
const MAX_BITMAP_EDGE = 4096;
const CACHE_LIMIT = 48;

const cache = new Map<string, TimelineTextRaster>();
const pending = new Map<string, Promise<TimelineTextRaster | null>>();

function rasterScaleOf(width: number, height: number): number {
  const areaScale = Math.sqrt(MAX_BITMAP_AREA / Math.max(1, width * height));
  const edgeScale = MAX_BITMAP_EDGE / Math.max(1, width, height);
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
    scale.toFixed(4),
  ]);
}

function disposeRaster(raster: TimelineTextRaster): void {
  if (typeof ImageBitmap !== "undefined" && raster.bitmap instanceof ImageBitmap) {
    raster.bitmap.close();
  }
}

function store(key: string, raster: TimelineTextRaster): void {
  cache.set(key, raster);
  if (cache.size <= CACHE_LIMIT) return;
  const oldest = cache.keys().next().value;
  if (oldest === undefined) return;
  const evicted = cache.get(oldest);
  cache.delete(oldest);
  if (evicted) disposeRaster(evicted);
}

/** 清除全部缓存；轨道删除/编辑器卸载时调用。 */
export function disposeTimelineTextRasters(): void {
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
  const scale = rasterScaleOf(layout.bitmap.width, layout.bitmap.height);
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

  const task = (async (): Promise<TimelineTextRaster | null> => {
    // 先等字体就绪再排版：回退字体测量出的行盒不能被缓存成正式结果。
    await ensureTimelineTextFonts(timelineTextFontRequestsOf(input));
    const layout = cachedTimelineTextLayout(input);
    const scale = rasterScaleOf(layout.bitmap.width, layout.bitmap.height);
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
    store(key, raster);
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
