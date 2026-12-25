/**
 * 封面镜像（specs/platform/inspiration-hub.md 规则 5）。
 * - key：inspirations/covers/{sourceId}/{sha256(originalImageUrl)[:16]}.webp
 * - 下载：http/https、SSRF 逐跳校验、≤3 跳重定向、≤8 MiB、15s、≤32,000,000 像素
 * - 转码：sharp → WebP（限宽 640、不放大、quality 80、去元数据、动图取首帧），拒绝 SVG / 非图片；
 *   同时返回输出 WebP 的实际宽高，由调用方写入 inspiration_entries.cover_width / cover_height
 * - 下载与转码共享全局有界并发 4
 * - 封面对象独立前缀存储，不写 file_objects / file_refs，不进入用户文件 GC
 */
import crypto from "node:crypto";

import sharp, { type Metadata } from "sharp";
import {
  INSPIRATION_COVER_MAX_BYTES,
  INSPIRATION_COVER_MAX_PIXELS,
  INSPIRATION_COVER_PREFIX,
  INSPIRATION_COVER_WEBP_QUALITY,
  INSPIRATION_COVER_WIDTH,
  isSafeHttpUrl,
} from "@leosa/shared/inspirations";

import { logger } from "@server/core/logger";
import { getStorageBackend } from "@server/services/storage/service";

import { INSPIRATION_COVER_CONCURRENCY, INSPIRATION_COVER_TIMEOUT_MS } from "./constants";
import { InspirationFetchError } from "./errors";
import { fetchControlled } from "./http";

const ALLOWED_COVER_FORMATS = new Set([
  "jpeg",
  "png",
  "webp",
  "gif",
  "avif",
  "heif",
  "tiff",
  "jp2",
]);

/** 目标封面对象 key（由来源 id 与当前 originalImageUrl 直接推算） */
export function coverKeyFor(sourceId: string, originalImageUrl: string): string {
  const hash = crypto.createHash("sha256").update(originalImageUrl).digest("hex").slice(0, 16);
  return `${INSPIRATION_COVER_PREFIX}${sourceId}/${hash}.webp`;
}

/** 封面 URL 的版本段（key 的文件名哈希） */
export function coverKeyVersion(coverKey: string): string {
  const file = coverKey.slice(coverKey.lastIndexOf("/") + 1);
  return file.endsWith(".webp") ? file.slice(0, -".webp".length) : file;
}

export function sourceCoverPrefix(sourceId: string): string {
  return `${INSPIRATION_COVER_PREFIX}${sourceId}/`;
}

class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await task();
    } finally {
      release();
    }
  }

  private acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(abortErrorOf(signal));
    }
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve(this.createRelease());
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter = () => {
        signal?.removeEventListener("abort", onAbort);
        this.active += 1;
        resolve(this.createRelease());
      };
      const onAbort = () => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(abortErrorOf(signal));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
      const next = this.waiters.shift();
      if (next) next();
    };
  }
}

function abortErrorOf(signal?: AbortSignal): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

const coverSemaphore = new Semaphore(INSPIRATION_COVER_CONCURRENCY);

export interface TranscodedCover {
  buffer: Buffer;
  /** 输出 WebP 的实际像素宽度 */
  width: number;
  /** 输出 WebP 的实际像素高度 */
  height: number;
}

/** 将已下载的图片数据转为静态 WebP 缩略图（拒绝 SVG / HTML / 非图片 / 损坏 / 超像素），返回输出实际宽高 */
export async function transcodeCoverToWebp(input: Buffer): Promise<TranscodedCover> {
  let meta: Metadata;
  try {
    meta = await sharp(input, {
      animated: false,
      limitInputPixels: INSPIRATION_COVER_MAX_PIXELS,
      failOn: "error",
    }).metadata();
  } catch {
    throw new InspirationFetchError("invalid_payload", "Cover image is not decodable");
  }

  const format = String(meta.format ?? "").toLowerCase();
  if (!ALLOWED_COVER_FORMATS.has(format)) {
    throw new InspirationFetchError("invalid_payload", "Cover image format is not supported");
  }
  const width = Number(meta.width ?? 0);
  const height = Number(meta.height ?? 0);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new InspirationFetchError("invalid_payload", "Cover image dimensions are invalid");
  }
  if (width * height > INSPIRATION_COVER_MAX_PIXELS) {
    throw new InspirationFetchError("response_too_large", "Cover image exceeds pixel limit");
  }

  try {
    // 动图（GIF / 动态 WebP / APNG）默认只解码首帧；rotate() 应用 EXIF 方向后不保留元数据
    const { data, info } = await sharp(input, {
      animated: false,
      limitInputPixels: INSPIRATION_COVER_MAX_PIXELS,
      failOn: "error",
    })
      .rotate()
      .resize({ width: INSPIRATION_COVER_WIDTH, withoutEnlargement: true })
      .webp({ quality: INSPIRATION_COVER_WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true });
    return { buffer: data, width: info.width, height: info.height };
  } catch {
    throw new InspirationFetchError("invalid_payload", "Cover image could not be transcoded");
  }
}

export interface CoverDownloadOptions {
  signal?: AbortSignal;
}

/** 受控下载并转码封面（共享并发上限 4）；不写存储，由调用方在 DB 成功后落对象 */
export async function downloadAndTranscodeCover(
  originalImageUrl: string,
  options: CoverDownloadOptions = {},
): Promise<TranscodedCover> {
  if (!isSafeHttpUrl(originalImageUrl)) {
    throw new InspirationFetchError("invalid_url");
  }
  return coverSemaphore.run(async () => {
    const fetched = await fetchControlled(originalImageUrl, {
      maxBytes: INSPIRATION_COVER_MAX_BYTES,
      timeoutMs: INSPIRATION_COVER_TIMEOUT_MS,
      accept: "image/*",
      signal: options.signal,
    });
    return transcodeCoverToWebp(fetched.bytes);
  }, options.signal);
}

export async function putCoverObject(coverKey: string, data: Buffer): Promise<void> {
  await getStorageBackend().put(coverKey, data);
}

/** 删除封面对象；失败仅记录日志（由 24h 孤立封面清理兜底） */
export async function deleteCoverObjectBestEffort(coverKey: string): Promise<boolean> {
  try {
    await getStorageBackend().delete(coverKey);
    return true;
  } catch (err) {
    logger.warn(
      { coverKey, reason: err instanceof Error ? err.name : "unknown" },
      "inspiration cover object deletion failed; left to orphan cleanup",
    );
    return false;
  }
}

/**
 * 删除来源后的对象回收：列出该来源前缀下全部对象并逐个尽力删除。
 * DB 级联删除先提交；对象删除失败留给 24h 孤立封面清理。
 */
export async function deleteSourceCoverObjectsBestEffort(sourceId: string): Promise<number> {
  let keys: string[];
  try {
    const objects = await getStorageBackend().list(sourceCoverPrefix(sourceId));
    keys = objects.map((object) => object.key);
  } catch (err) {
    logger.warn(
      { sourceId, reason: err instanceof Error ? err.name : "unknown" },
      "inspiration source cover listing failed; left to orphan cleanup",
    );
    return 0;
  }
  let deleted = 0;
  for (const key of keys) {
    if (await deleteCoverObjectBestEffort(key)) deleted += 1;
  }
  return deleted;
}
