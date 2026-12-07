/**
 * 胶片条 Worker 解码适配层：L1 计划 → 专用帧源 → JPEG blob URL。
 *
 * 主线程只做 `ImageBitmap` 到 JPEG blob URL 的必要转换；demux/采样/解码由
 * 胶片条专用的 MediaSessionPool/Worker 完成，源地址由主线程解析后以绝对 URL
 * 交给 Worker 按 HTTP Range 读取（Spec timeline-media-engine-architecture 3.7 / 3.8）。
 */
import { timelineSeconds } from "@/features/canvas/timeline/model";

import { FILMSTRIP_JPEG_QUALITY, type FilmstripPlan } from "./filmstrip";
import type { FilmstripFrame, FilmstripFrameSource } from "./filmstrip-frame-source";

export interface FilmstripDecodeTile {
  tick: number;
  url: string;
  bytes: number;
  /** 同时释放帧租约与 blob URL；重复调用无副作用 */
  close(): void;
}

export interface FilmstripDecodeResult {
  tiles: FilmstripDecodeTile[];
}

export interface FilmstripDecodeOptions {
  src: string;
  plan: FilmstripPlan;
  signal?: AbortSignal;
  /** 已有缓存键：跳过这些 tick，不打开帧源请求 */
  cachedKeys?: ReadonlySet<number>;
  /** 运行时持有的胶片条专用帧源；解码器不负责其生命周期 */
  frameSource: FilmstripFrameSource;
}

/** 同源请求在 Worker 内本来串行；限制在途数避免整批请求同时排队并撑大超时窗口。 */
const DECODE_CONCURRENCY = 4;

function encodeJpeg(bitmap: ImageBitmap): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (context) {
      context.drawImage(bitmap, 0, 0);
      return canvas.convertToBlob({ type: "image/jpeg", quality: FILMSTRIP_JPEG_QUALITY });
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.drawImage(bitmap, 0, 0);
  return new Promise((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", FILMSTRIP_JPEG_QUALITY);
  });
}

function ownTile(frame: FilmstripFrame, url: string, bytes: number, tick: number): FilmstripDecodeTile {
  let released = false;
  return {
    tick,
    url,
    bytes,
    close() {
      if (released) return;
      released = true;
      URL.revokeObjectURL(url);
      frame.close();
    },
  };
}

/**
 * 按 L1 计划取出缩略图并转成 blob URL；返回条目各自持有 blob URL，
 * 调用方需在不再显示时调用 `close()`。异常与否都释放失败项的帧。
 */
export async function decodeFilmstripTiles(
  options: FilmstripDecodeOptions,
): Promise<FilmstripDecodeResult> {
  const { signal, plan } = options;
  const decodeWidth = plan.decodeWidth;
  const decodeHeight = plan.decodeHeight;
  const result = new Map<number, FilmstripDecodeTile>();
  const ticks = options.cachedKeys
    ? plan.ticks.filter((tick) => !options.cachedKeys?.has(tick))
    : [...plan.ticks];
  let cursor = 0;
  let failure: unknown = null;

  const decodeTick = async (tick: number): Promise<void> => {
    if (signal?.aborted) return;
    const frame = await options.frameSource.request({
      src: options.src,
      sourceTime: timelineSeconds(tick),
      width: decodeWidth,
      height: decodeHeight,
      signal,
    });
    if (!frame) return;
    try {
      if (signal?.aborted) return;
      const blob = await encodeJpeg(frame.bitmap);
      if (!blob || signal?.aborted) return;
      result.set(tick, ownTile(frame, URL.createObjectURL(blob), blob.size, tick));
    } finally {
      frame.close();
    }
  };

  const worker = async (): Promise<void> => {
    while (!failure && !signal?.aborted && cursor < ticks.length) {
      const tick = ticks[cursor];
      cursor += 1;
      if (tick === undefined) return;
      try {
        await decodeTick(tick);
      } catch (error) {
        if (!failure) failure = error;
      }
    }
  };

  try {
    const workers = Array.from(
      { length: Math.min(DECODE_CONCURRENCY, ticks.length) },
      () => worker(),
    );
    await Promise.all(workers);
    if (failure && !signal?.aborted) throw failure;
    return { tiles: [...result.values()] };
  } catch (error) {
    for (const tile of result.values()) tile.close();
    throw error;
  }
}
