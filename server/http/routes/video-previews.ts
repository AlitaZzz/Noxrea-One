/**
 * 媒体预览状态接口（specs/media/media-rendition-pipeline.md 第 4 章）。
 *
 * POST /api/files/video-previews
 * 一次请求返回代理与雪碧图的逐件状态；DB 是唯一真相，生成由媒体队列异步执行。
 * 请求路径只查 file_objects 与媒体登记表，不 stat / 探测源对象；未就绪返回
 * retry_after_ms 由前端轮询，不设客户端硬超时。
 *
 * 旧 /api/files/video-proxy 与 /api/files/frame-sprite 已删除，不做兼容。
 */
import { Hono } from "hono";
import { z } from "zod";

import {
  clampMediaPreviewPollMs,
  MEDIA_PREVIEW_POLL_DEFAULT_MS,
} from "@leosa/shared/media-preview";
import { hashFromStorageKey, isStorageKey } from "@leosa/shared/url";
import { INVALID_JSON, readJsonBody } from "@server/http/json-body";
import { failCode, ok } from "@server/core/response";
import { authenticateRequest } from "@server/http/middleware/auth";
import { isKeyOwner } from "@server/services/storage/ownership";
import { normalizeExt } from "@server/services/storage/mime";
import { isVideoExt } from "@server/services/storage/formats";
import { buildFileUrl } from "@server/services/storage/service";
import { getRequestPathRedis } from "@server/core/redis/client";
import { prisma } from "@server/core/database/client";
import { logEvent, errText } from "@server/core/logger/utils";
import { logger } from "@server/core/logger";
import type { MediaRendition } from "@server/core/database/generated/client";
import {
  MediaProfileError,
  loadActiveMediaProfiles,
} from "@server/services/media/profiles";
import {
  ensureRenditionsForSource,
  findRenditionBundle,
  isRenditionDue,
  proxyMetadataOf,
  resetFailedRenditions,
  spriteMetadataOf,
  touchRenditionLastAccess,
} from "@server/services/media/renditions";
import {
  ensureMediaRenditionJobBestEffort,
  jobDataOfBundle,
} from "@server/services/worker/media-queue";

const previewRequestSchema = z
  .object({
    video_key: z.string().min(1),
    retry: z.boolean().optional(),
  })
  .strict();

const RETRY_DEDUPE_TTL_SECONDS = 10;
const router = new Hono();

/** 错误码 → API retryable；与 Spec 3.5 的映射一致，不按状态猜测。 */
function isRetryableError(code: string | null): boolean {
  return (
    code === "video_previews.render_failed" ||
    code === "video_previews.render_timeout" ||
    code === "video_previews.proxy_missing"
  );
}

function pollAfterMs(row: MediaRendition, now = Date.now()): number {
  if (row.status === "pending" && row.notBefore) {
    const remaining = row.notBefore.getTime() - now;
    return clampMediaPreviewPollMs(remaining);
  }
  return MEDIA_PREVIEW_POLL_DEFAULT_MS;
}

function failedPayload(row: MediaRendition) {
  const error = row.errorCode ?? "video_previews.render_failed";
  return { status: "failed" as const, error, retryable: isRetryableError(error) };
}

function proxyPayload(row: MediaRendition, now: number) {
  if (row.status === "ready") {
    const metadata = proxyMetadataOf(row);
    if (!metadata || !row.storageKey) {
      return { status: "failed" as const, error: "video_previews.metadata_invalid", retryable: false };
    }
    return {
      status: "ready" as const,
      url: buildFileUrl(row.storageKey),
      duration: metadata.duration,
      width: metadata.width,
      height: metadata.height,
      fps: metadata.fps,
    };
  }
  if (row.status === "failed") return failedPayload(row);
  return { status: row.status, retry_after_ms: pollAfterMs(row, now) };
}

function spritePayload(row: MediaRendition, now: number) {
  if (row.status === "ready") {
    const metadata = spriteMetadataOf(row);
    if (!metadata || !row.storageKey) {
      return { status: "failed" as const, error: "video_previews.metadata_invalid", retryable: false };
    }
    return {
      status: "ready" as const,
      url: buildFileUrl(row.storageKey),
      count: metadata.count,
      cell_width: metadata.cell_width,
      cell_height: metadata.cell_height,
      columns: metadata.columns,
      rows: metadata.rows,
      duration: metadata.duration,
      fps: metadata.fps,
      truncated: metadata.truncated,
      declared_duration: metadata.declared_duration,
    };
  }
  if (row.status === "failed") return failedPayload(row);
  return { status: row.status, retry_after_ms: pollAfterMs(row, now) };
}

function enqueueIfDue(
  bundle: NonNullable<Awaited<ReturnType<typeof findRenditionBundle>>>,
): void {
  const now = Date.now();
  const due =
    isRenditionDue(bundle.proxy, now) ||
    bundle.sprites.some((sprite) => isRenditionDue(sprite, now));
  if (!due) return;
  void ensureMediaRenditionJobBestEffort(
    jobDataOfBundle(bundle.bundleId, bundle.proxy, bundle.sprites),
  );
}

router.post("/api/files/video-previews", async (c) => {
  c.header("Cache-Control", "no-store");

  const auth = await authenticateRequest(c.req.raw);
  if ("error" in auth) return auth.error;

  const body = await readJsonBody(c);
  if (body === INVALID_JSON) return failCode(400, "common.invalid_json");
  const parsed = previewRequestSchema.safeParse(body);
  if (!parsed.success) return failCode(422, "common.invalid_request");

  const videoKey = parsed.data.video_key;
  if (!isStorageKey(videoKey)) {
    return failCode(422, "video_previews.invalid_source");
  }

  // 归属与 files 读路径同口径：他人 key / 不存在都 404，逐字节一致。
  if (!isKeyOwner(videoKey, auth.user.id)) {
    return failCode(404, "files.file_not_found");
  }
  const hash = hashFromStorageKey(videoKey);
  if (!hash) return failCode(422, "video_previews.invalid_source");

  const fileObject = await prisma.fileObject.findUnique({
    where: { userId_hash: { userId: auth.user.id, hash } },
  });
  if (!fileObject) {
    return failCode(404, "files.file_not_found");
  }

  const ext = fileObject.ext ? normalizeExt(fileObject.ext) : "";
  const videoByMime = fileObject.mimeType.startsWith("video/");
  const videoByExt = ext !== "" && isVideoExt(ext);
  if (!videoByMime && !videoByExt) {
    return failCode(422, "video_previews.source_not_video");
  }

  let profiles;
  try {
    profiles = await loadActiveMediaProfiles();
  } catch (err: unknown) {
    if (err instanceof MediaProfileError) {
      logger.error(
        { profileId: err.profileId, error: err.message },
        "active media profile invalid",
      );
      return failCode(500, "video_previews.profile_invalid");
    }
    throw err;
  }

  let ensured;
  try {
    ensured = await ensureRenditionsForSource({
      userId: auth.user.id,
      sourceKey: videoKey,
      profiles,
    });
  } catch (err: unknown) {
    logger.error(
      { err: errText(err), videoKey, userId: auth.user.id },
      "failed to ensure media renditions",
    );
    return failCode(500, "common.internal_error");
  }

  if (parsed.data.retry) {
    const redis = getRequestPathRedis();
    let shouldReset = true;
    if (redis) {
      try {
        const key = `leosa:video-previews:retry:${auth.user.id}:${videoKey}`;
        shouldReset =
          (await redis.set(key, "1", "EX", RETRY_DEDUPE_TTL_SECONDS, "NX")) === "OK";
      } catch (err: unknown) {
        // 去重是尽力而为：Redis 抖动时不阻断用户手动重试
        logEvent("media", {
          level: "warn",
          stage: "video_previews_retry_dedupe_failed",
          error: errText(err),
        });
      }
    }
    if (shouldReset) {
      await resetFailedRenditions([ensured.proxy.id, ensured.sprite.id]);
    }
  }

  const bundle = await findRenditionBundle(ensured.bundleId);
  if (!bundle) {
    logger.error({ bundleId: ensured.bundleId }, "media rendition bundle missing after ensure");
    return failCode(500, "common.internal_error");
  }
  enqueueIfDue(bundle);

  const now = Date.now();
  const proxy = proxyPayload(bundle.proxy, now);
  const spriteRow = bundle.sprites.find((row) => row.digest === ensured.spriteDigest);
  const sprite = spriteRow
    ? spritePayload(spriteRow, now)
    : { status: "failed" as const, error: "video_previews.metadata_invalid", retryable: false };
  // 只刷新本次响应真正返回的 ready 行（proxy 与当前配方 sprite）；旧快照行
  // 不应因同 bundle 被加载而续命，否则 superseded GC 的按龄回收会被拖住
  const readyIds = [
    ...(proxy.status === "ready" ? [bundle.proxy.id] : []),
    ...(spriteRow && sprite.status === "ready" ? [spriteRow.id] : []),
  ];
  if (readyIds.length > 0) {
    void touchRenditionLastAccess(readyIds).catch((err: unknown) => {
      logEvent("media", {
        level: "warn",
        stage: "rendition_last_access_failed",
        error: errText(err),
      });
    });
  }

  return c.json(ok({ proxy, sprite }));
});

export { router };
