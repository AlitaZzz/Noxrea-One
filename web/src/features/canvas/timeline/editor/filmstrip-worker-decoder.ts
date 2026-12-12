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
  const result = new Map<number, FilmstripDecodeTile>();
  const ticks = options.cachedKeys
    ? plan.ticks.filter((tick) => !options.cachedKeys?.has(tick))
    : [...plan.ticks];
  if (ticks.length === 0 || signal?.aborted) return { tiles: [] };

  // 一次批量取帧：Worker 用 canvasesAtTimestamps 只解码到目标包，
  // 不再为每个 tick 复用播放/拖动的顺序 iterator。
  const frames = await options.frameSource.requestMany({
    src: options.src,
    sourceTimes: ticks.map((tick) => timelineSeconds(tick)),
    width: plan.decodeWidth,
    height: plan.decodeHeight,
    signal,
  });

  const pending = new Set(
    frames.filter((frame): frame is FilmstripFrame => frame !== null),
  );
  try {
    for (let index = 0; index < ticks.length; index += 1) {
      const tick = ticks[index]!;
      const frame = frames[index];
      if (!frame) continue;
      if (signal?.aborted) continue;
      const blob = await encodeJpeg(frame.bitmap);
      if (!blob || signal?.aborted) continue;
      result.set(tick, ownTile(frame, URL.createObjectURL(blob), blob.size, tick));
      // 所有权移交给 tile；未转成 tile 的帧在 finally 中释放。
      pending.delete(frame);
    }
    return { tiles: [...result.values()] };
  } catch (error) {
    for (const tile of result.values()) tile.close();
    throw error;
  } finally {
    for (const frame of pending) frame.close();
  }
}
