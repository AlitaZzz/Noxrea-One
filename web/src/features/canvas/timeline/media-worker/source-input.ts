/**
 * 解码 Worker 的媒体源打开：本地 BlobSource，远端 UrlSource + HTTP Range。
 *
 * 远端源必须得到 206（规则 1.4）；播放与缩略图使用独立预算（规则 1.3）。
 * 地址解析、凭据与签名刷新都发生在主线程，Worker 只消费已解析描述。
 */
import { ALL_FORMATS, BlobSource, Input, UrlSource } from "mediabunny";

import {
  RangeAuthError,
  rangeOnlyFetch,
  rangeRetryDelay,
  RangeUnsatisfiedError,
  RangeUnsupportedError,
} from "@/lib/media/range-fetch";

import type { FrameError, MediaSessionSource } from "../media-session/types";

/** 胶片条 / 缩略图：单源缓存远小于整文件。 */
export const THUMBNAIL_SOURCE_CACHE_BYTES = 16 * 1024 * 1024;
export const THUMBNAIL_SOURCE_PARALLELISM = 2;
/** 视频播放 / 预览：32 MiB / 4 并行（timeline-range-media-source.md 规则 1.3）。 */
export const PLAYBACK_SOURCE_CACHE_BYTES = 32 * 1024 * 1024;
export const PLAYBACK_SOURCE_PARALLELISM = 4;

export function createMediaInput(source: MediaSessionSource): Input {
  if ("blob" in source) {
    return new Input({ source: new BlobSource(source.blob), formats: ALL_FORMATS });
  }
  const playback = source.profile === "playback";
  const init: RequestInit = {};
  if (source.credentials) init.credentials = source.credentials;
  return new Input({
    source: new UrlSource(new Request(source.url, init), {
      maxCacheSize: playback ? PLAYBACK_SOURCE_CACHE_BYTES : THUMBNAIL_SOURCE_CACHE_BYTES,
      parallelism: playback ? PLAYBACK_SOURCE_PARALLELISM : THUMBNAIL_SOURCE_PARALLELISM,
      // 服务端忽略 Range 返回 200 完整响应时必须在读取字节前拒绝（规则 1.4）；
      // 401/403/404 由主线程重新描述后重试一次（规则 1.5）。
      fetchFn: rangeOnlyFetch(),
      getRetryDelay: (previousAttempts, error) => rangeRetryDelay(previousAttempts, error),
    }),
    formats: ALL_FORMATS,
  });
}

/** 沿 cause 链保留 Range 错误分类，供主线程决定重描述或显式降级。 */
export function mediaWorkerErrorCode(error: unknown): FrameError["code"] | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth += 1) {
    if (current instanceof RangeAuthError) return "source_auth";
    // 416 / Content-Range 不一致按源损坏处理，不重试（规则 1.5 / 6）
    if (current instanceof RangeUnsupportedError || current instanceof RangeUnsatisfiedError) {
      return "range_unsupported";
    }
    current = current.cause;
  }
  return undefined;
}

export function mediaWorkerErrorFields(
  error: unknown,
): { message: string; code?: FrameError["code"] } {
  const code = mediaWorkerErrorCode(error);
  return {
    message: error instanceof Error ? error.message : String(error),
    ...(code ? { code } : {}),
  };
}
