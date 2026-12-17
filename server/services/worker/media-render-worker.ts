/**
 * 媒体产物渲染 worker（specs/media/media-rendition-pipeline.md 3.2–3.6）。
 *
 * 一个 Bundle = 一条代理行 + 依赖该代理的全部雪碧图行；jobId = bundleId。
 * DB 状态机是唯一真相，BullMQ attempts 固定 1；业务重试由行上的 notBefore 与
 * 清扫器驱动。每用户 Redis 租约保证同一用户同时只有一个渲染任务，租约 token
 * 比较续期/释放，心跳丢失即中止；全局 CPU 仍由 ffmpeg 重型池上限约束。
 */
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";

import { DelayedError, Worker, type Job } from "bullmq";
import type { Redis } from "ioredis";

import { isAbortError, isTimeoutError, throwIfAborted } from "@server/core/abort";
import { metrics } from "@server/core/metrics";
import { getSetting } from "@server/core/settings";
import { secondsToMs } from "@server/core/duration";
import { logEvent, errText } from "@server/core/logger/utils";
import { logger } from "@server/core/logger";
import { hashFromStorageKey } from "@leosa/shared/url";
import { prisma } from "@server/core/database/client";
import type { MediaRendition } from "@server/core/database/generated/client";
import { getStorageBackend } from "@server/services/storage/service";
import {
  acquireMediaFile,
  mediaSourceInput,
  resolveMediaSource,
} from "@server/services/storage/media-source";
import { allocateTempPath } from "@server/services/storage/workspace";
import { probeVideoMeta } from "@server/services/storage/media-probe";
import { createFrameSprite, createScrubProxy } from "@server/services/storage/video-frames";
import { proxyTargetWidth } from "@server/services/media/proxy-size";
import { renditionKeyOf } from "@server/services/storage/derived-keys";
import { MediaPoolBusyError } from "@server/services/storage/media-pool";
import {
  MediaProfileError,
  PROXY_RENDERER_VERSION,
  SPRITE_RENDERER_VERSION,
  proxyRecipeOf,
  spriteRecipeOf,
  type ProxyRecipe,
  type SpriteRecipe,
} from "@server/services/media/profiles";
import {
  buildSpriteMetadata,
  failPendingSprites,
  failRenditionIfPending,
  findRenditionBundle,
  findRenditionById,
  isRenditionDue,
  markRenditionNonRetryableFailure,
  markRenditionReady,
  markRenditionRetryableFailure,
  markRenditionRunning,
  proxyMetadataOf,
  requeueProxyForMissingObject,
  spriteFrameCount,
  spriteGeometryOf,
  touchRenditionHeartbeats,
  type ProxyMetadata,
} from "@server/services/media/renditions";
import { createQueueConnection } from "./queue";
import {
  MEDIA_QUEUE_NAME,
  MEDIA_QUEUE_PREFIX,
  ensureMediaRenditionJobBestEffort,
  jobDataOfBundle,
  type MediaRenditionJobData,
} from "./media-queue";

const LOCK_DURATION_MS = 30_000;
const STALLED_INTERVAL_MS = 30_000;
const MAX_STALLED_COUNT = 2;
const LEASE_TTL_MS = 90_000;
const LEASE_HEARTBEAT_MS = 30_000;
const LEASE_RETRY_DELAY_MS = 5_000;
const PROXY_MISSING_RETRY_DELAY_MS = 30_000;

const HEARTBEAT_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end`;
const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end`;

let worker: Worker<MediaRenditionJobData> | null = null;
let workerConnection: Redis | null = null;
let leaseConnection: Redis | null = null;
let stopping = false;
const controllers = new Map<string, AbortController>();

interface LeaseContext {
  key: string;
  token: string;
  lost: boolean;
  running: Set<string>;
  timer: NodeJS.Timeout | null;
}

class RenditionFailure extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, retryable: boolean, message: string) {
    super(message);
    this.name = "RenditionFailure";
    this.code = code;
    this.retryable = retryable;
  }
}

export function isMediaRenderWorkerRunning(): boolean {
  return worker !== null && !stopping;
}

export function startMediaRenderWorker(): void {
  if (worker || stopping) return;
  const concurrency = getSetting("media.rendition_worker_concurrency");
  stopping = false;
  workerConnection = createQueueConnection();
  leaseConnection = createQueueConnection();

  worker = new Worker<MediaRenditionJobData>(
    MEDIA_QUEUE_NAME,
    async (job, token) => {
      const data = job.data;
      if (!data || typeof data.bundleId !== "string" || data.bundleId === "") {
        logEvent("media", { level: "warn", stage: "malformed_rendition_job", jobId: job.id });
        return;
      }
      const controller = new AbortController();
      const key = job.id ?? data.bundleId;
      controllers.set(key, controller);
      try {
        await processMediaRenditionBundle(job, token ?? "", controller, data);
      } catch (err: unknown) {
        if (err instanceof DelayedError) throw err;
        logger.error(
          { err: errText(err), bundleId: data.bundleId, source: data.sourceKey },
          "media rendition job failed outside row handling",
        );
      } finally {
        controllers.delete(key);
      }
    },
    {
      connection: workerConnection,
      prefix: MEDIA_QUEUE_PREFIX,
      concurrency,
      lockDuration: LOCK_DURATION_MS,
      stalledInterval: STALLED_INTERVAL_MS,
      maxStalledCount: MAX_STALLED_COUNT,
    },
  );

  worker.on("failed", (job, err) => {
    logger.error(
      { err: errText(err), jobId: job?.id },
      "media rendition job failed after BullMQ attempts",
    );
  });
  worker.on("error", (err) => {
    logger.error({ err: errText(err) }, "media rendition worker error");
  });
  worker.on("stalled", (jobId) => {
    logEvent("media", { level: "warn", stage: "rendition_job_stalled", jobId });
  });

  logEvent("media", { stage: "rendition_worker_started", concurrency });
}

/**
 * 热更新 media.rendition_worker_concurrency：运行期调整媒体渲染 Worker 并发槽。
 * 与任务队列 worker 同一策略：setter 后仅在调大时用 pause(true) + resume() 唤醒
 * 调度循环，不等待在途 job、不丢弃任务。
 */
export async function applyMediaRenderWorkerConcurrency(): Promise<void> {
  const target = getSetting("media.rendition_worker_concurrency");
  const w = worker;
  if (!w || stopping) return;
  const previous = w.concurrency;
  if (previous === target) return;
  w.concurrency = target;
  if (target > previous) {
    await w.pause(true);
    await w.resume();
  }
  logEvent("media", {
    stage: "rendition_worker_concurrency_updated",
    from: previous,
    to: target,
  });
}

export async function stopMediaRenderWorker(): Promise<void> {
  const w = worker;
  if (!w) return;
  worker = null;
  stopping = true;
  const drainMs = secondsToMs(getSetting("worker.drain_timeout_seconds"));

  let closed = false;
  const closing = w
    .close()
    .then(() => {
      closed = true;
    })
    .catch((err: unknown) => {
      logger.error({ err: errText(err) }, "media rendition worker close error");
    });

  await Promise.race([closing, sleep(drainMs)]);
  if (!closed) {
    logEvent("media", {
      level: "warn",
      stage: "rendition_drain_timeout_abort",
      active: controllers.size,
    });
    for (const controller of controllers.values()) controller.abort();
    await Promise.race([closing, sleep(drainMs)]);
  }

  if (!closed) {
    logEvent("media", {
      level: "warn",
      stage: "rendition_close_abandoned",
      note: "residual jobs recover via stalled in next process",
    });
  }
  stopping = false;
  workerConnection?.disconnect();
  workerConnection = null;
  leaseConnection?.disconnect();
  leaseConnection = null;
  logEvent("media", { stage: "rendition_worker_stopped" });
}

async function processMediaRenditionBundle(
  job: Job<MediaRenditionJobData>,
  token: string,
  controller: AbortController,
  data: MediaRenditionJobData,
): Promise<void> {
  const conn = leaseConnection;
  if (!conn) return;
  await runBundle(job, token, controller, data, conn);
}

async function runBundle(
  job: Job<MediaRenditionJobData>,
  token: string,
  controller: AbortController,
  data: MediaRenditionJobData,
  conn: Redis,
): Promise<void> {
  const signal = controller.signal;
  const now = Date.now();
  let bundle = await findRenditionBundle(data.bundleId);
  if (!bundle) return;

  // 1. 逐行校验行内配方快照与渲染器版本。已 ready 的行不需要配方；failed 行终态。
  let proxyRecipe: ProxyRecipe | null = null;
  if (bundle.proxy.status === "pending" || bundle.proxy.status === "running") {
    proxyRecipe = await loadProxyRecipe(bundle.proxy);
    if (!proxyRecipe) {
      await failPendingSprites(bundle.proxy.bundleId, "video_previews.proxy_failed");
      return;
    }
    if (bundle.proxy.rendererVersion !== PROXY_RENDERER_VERSION) {
      if (bundle.proxy.status === "pending") {
        await failRenditionIfPending(bundle.proxy.id, "video_previews.renderer_changed");
      } else {
        await markRenditionNonRetryableFailure(
          bundle.proxy.id,
          "video_previews.renderer_changed",
        );
      }
      await failPendingSprites(bundle.proxy.bundleId, "video_previews.proxy_failed");
      return;
    }
  }

  const spriteRecipes = new Map<string, SpriteRecipe>();
  for (const sprite of bundle.sprites) {
    if (sprite.status !== "pending" && sprite.status !== "running") continue;
    const recipe = await loadSpriteRecipe(sprite);
    if (!recipe) continue;
    if (sprite.rendererVersion !== SPRITE_RENDERER_VERSION) {
      await failRenditionIfPending(sprite.id, "video_previews.renderer_changed");
      continue;
    }
    if (sprite.status === "pending") spriteRecipes.set(sprite.id, recipe);
  }

  // 前面的失败可能改变行状态；重新读取后再决定。
  bundle = await findRenditionBundle(data.bundleId);
  if (!bundle) return;
  if (bundle.proxy.status === "failed") {
    await failPendingSprites(bundle.proxy.bundleId, "video_previews.proxy_failed");
    return;
  }

  const pendingRows = [bundle.proxy, ...bundle.sprites].filter((row) => row.status === "pending");
  if (pendingRows.length === 0) return;

  // 代理待渲染时，雪碧图无法先行；未到退避时间则整包延迟。
  if (bundle.proxy.status === "pending" && !isRenditionDue(bundle.proxy, now)) {
    await deferWithoutLease(job, token, bundle.proxy.notBefore ?? new Date(now + LEASE_RETRY_DELAY_MS));
    return;
  }
  if (bundle.proxy.status === "running") {
    // 另一 worker 正在处理同一 Bundle（或有陈旧 running 行待清扫器重置）。
    return;
  }
  if (bundle.proxy.status === "ready") {
    const dueSprites = bundle.sprites.filter(
      (sprite) => sprite.status === "pending" && isRenditionDue(sprite, now),
    );
    if (dueSprites.length === 0) {
      await deferWithoutLease(job, token, earliestNotBefore(bundle.sprites) ?? new Date(now + LEASE_RETRY_DELAY_MS));
      return;
    }
  }

  const lease = await acquireLease(conn, bundle.proxy.userId, controller);
  if (!lease) {
    metrics.mediaRendition("lease_wait");
    await deferWithoutLease(job, token, new Date(now + LEASE_RETRY_DELAY_MS));
    return;
  }

  let proxyMeta: ProxyMetadata | null = null;
  let proxyTmp: string | null = null;
  let proxyInputRelease: (() => Promise<void>) | null = null;

  try {
    if (bundle.proxy.status === "ready") {
      proxyMeta = proxyMetadataOf(bundle.proxy);
      if (!proxyMeta) {
        await failPendingSprites(bundle.proxy.bundleId, "video_previews.metadata_invalid");
        return;
      }
    } else if (bundle.proxy.status === "pending") {
      const proxyKey =
        bundle.proxy.storageKey ??
        renditionKeyOf("proxy", bundle.proxy.sourceKey, bundle.proxy.digest);
      const running = await markRenditionRunning(bundle.proxy.id, proxyKey);
      if (!running) return;
      lease.running.add(running.id);
      try {
        const rendered = await renderProxyToReady(running, proxyRecipe!, signal);
        proxyMeta = rendered.metadata;
        proxyTmp = rendered.tmpPath;
      } catch (err: unknown) {
        if (stopping) return;
        await failRunningRow(running, err, true);
        return;
      } finally {
        lease.running.delete(running.id);
      }
    }

    if (!proxyMeta) {
      await failPendingSprites(bundle.proxy.bundleId, "video_previews.metadata_invalid");
      return;
    }

    const dueSprites = bundle.sprites.filter(
      (sprite) => sprite.status === "pending" && isRenditionDue(sprite, now),
    );
    if (dueSprites.length === 0) {
      await deferIfPendingNotDue(job, token, data.bundleId, lease, conn);
      return;
    }

    let proxyInput: string;
    if (proxyTmp) {
      proxyInput = proxyTmp;
    } else {
      const proxyKey = bundle.proxy.storageKey;
      if (!proxyKey) {
        await failPendingSprites(bundle.proxy.bundleId, "video_previews.metadata_invalid");
        return;
      }
      const stat = await getStorageBackend().stat(proxyKey);
      if (!stat || stat.size <= 0) {
        await requeueProxyForMissingObject(bundle.proxy.id);
        await deferBundle(
          job,
          token,
          new Date(Date.now() + PROXY_MISSING_RETRY_DELAY_MS),
          lease,
          conn,
        );
        return;
      }
      try {
        const acquired = await acquireMediaFile(proxyKey, signal);
        proxyInput = acquired.path;
        proxyInputRelease = acquired.release;
      } catch (err: unknown) {
        if (stopping) return;
        logEvent("media", {
          level: "warn",
          stage: "proxy_input_unavailable",
          bundleId: data.bundleId,
          source: data.sourceKey,
          error: errText(err),
        });
        await deferBundle(job, token, new Date(Date.now() + LEASE_RETRY_DELAY_MS), lease, conn);
        return;
      }
    }

    const declaredDuration = await sourceDeclaredDuration(
      bundle.proxy.sourceKey,
      bundle.proxy.userId,
    );

    for (const sprite of dueSprites) {
      const recipe = spriteRecipes.get(sprite.id);
      if (!recipe) continue;
      const spriteKey =
        sprite.storageKey ?? renditionKeyOf("sprite", sprite.sourceKey, sprite.digest);
      const running = await markRenditionRunning(sprite.id, spriteKey);
      if (!running) continue;
      lease.running.add(running.id);
      try {
        await renderSpriteToReady(
          running,
          recipe,
          proxyMeta,
          proxyInput,
          declaredDuration,
          signal,
        );
      } catch (err: unknown) {
        if (stopping) return;
        await failRunningRow(running, err, false);
      } finally {
        lease.running.delete(running.id);
      }
    }

    await deferIfPendingNotDue(job, token, data.bundleId, lease, conn);
  } finally {
    if (proxyInputRelease) {
      await proxyInputRelease().catch(() => undefined);
    }
    if (proxyTmp) {
      await fs.rm(proxyTmp, { force: true }).catch(() => undefined);
    }
    await releaseLease(lease, conn);
  }
}

async function loadProxyRecipe(row: MediaRendition): Promise<ProxyRecipe | null> {
  try {
    return proxyRecipeOf(row);
  } catch (err: unknown) {
    if (err instanceof MediaProfileError) {
      logEvent("media", {
        level: "error",
        stage: "proxy_profile_invalid",
        renditionId: row.id,
        profileId: row.profileId,
        digest: row.digest,
        error: err.message,
      });
      await failRenditionIfPending(row.id, "video_previews.profile_invalid");
      return null;
    }
    throw err;
  }
}

async function loadSpriteRecipe(row: MediaRendition): Promise<SpriteRecipe | null> {
  try {
    return spriteRecipeOf(row);
  } catch (err: unknown) {
    if (err instanceof MediaProfileError) {
      logEvent("media", {
        level: "error",
        stage: "sprite_profile_invalid",
        renditionId: row.id,
        profileId: row.profileId,
        digest: row.digest,
        error: err.message,
      });
      await failRenditionIfPending(row.id, "video_previews.profile_invalid");
      return null;
    }
    throw err;
  }
}

async function renderProxyToReady(
  row: MediaRendition,
  recipe: ProxyRecipe,
  signal: AbortSignal,
): Promise<{ metadata: ProxyMetadata; tmpPath: string | null }> {
  const backend = getStorageBackend();
  const key = row.storageKey ?? renditionKeyOf("proxy", row.sourceKey, row.digest);
  const stat = await backend.stat(key);

  if (stat && stat.size > 0) {
    let existing: ProxyMetadata | null = null;
    try {
      existing = await probeProxyObject(key, stat.size, signal);
    } catch (err: unknown) {
      // 探测失败（含预签名/网络瞬断）不删除既有对象，按“探测失败”重新生成并覆盖；
      // 只有 Abort 继续上抛，交失败分类处理。
      if (isAbortError(err)) throw err;
      logEvent("media", {
        level: "warn",
        stage: "proxy_object_probe_failed",
        renditionId: row.id,
        key,
        error: errText(err),
      });
    }
    if (existing) {
      const ready = await markRenditionReady(row.id, existing);
      if (!ready) {
        return { metadata: await requireProxyReady(row.id, existing), tmpPath: null };
      }
      return { metadata: existing, tmpPath: null };
    }
    logEvent("media", {
      level: "warn",
      stage: "proxy_object_unreadable",
      renditionId: row.id,
      key,
    });
  }

  if (!(await backend.stat(row.sourceKey))) {
    throw new RenditionFailure(
      "video_previews.source_unavailable",
      false,
      `source object missing: ${row.sourceKey}`,
    );
  }

  const source = await acquireMediaFile(row.sourceKey, signal);
  let tmp: string | null = null;
  let done = false;
  try {
    const sourceMeta = await probeVideoMeta(source.path, signal);
    throwIfAborted(signal);
    if (!sourceMeta?.width || !sourceMeta.height || !sourceMeta.duration) {
      throw new RenditionFailure(
        "video_previews.source_unavailable",
        false,
        "source has no decodable video stream",
      );
    }

    const width = proxyTargetWidth(
      sourceMeta.width,
      sourceMeta.height,
      recipe.params.maxShortSide,
    );
    tmp = allocateTempPath(key);
    await createScrubProxy(
      source.path,
      tmp,
      {
        width,
        gopSeconds: recipe.params.gopSeconds,
        fps: sourceMeta.fps,
        video: {
          codec: recipe.params.video.codec,
          preset: recipe.params.video.preset,
          crf: recipe.params.video.crf,
        },
        audio: {
          codec: recipe.params.audio.codec,
          bitrateKbps: recipe.params.audio.bitrateKbps,
        },
        timeoutMs: secondsToMs(recipe.runtime.timeoutSeconds),
      },
      row.userId,
      signal,
    );

    const outputMeta = await probeVideoMeta(tmp, signal);
    throwIfAborted(signal);
    if (!outputMeta?.width || !outputMeta.height || !outputMeta.duration) {
      throw new RenditionFailure(
        "video_previews.metadata_invalid",
        false,
        "proxy output probe failed",
      );
    }

    await backend.put(key, tmp);
    const finalStat = await backend.stat(key);
    if (!finalStat || finalStat.size <= 0) {
      throw new RenditionFailure(
        "video_previews.render_failed",
        true,
        "proxy object missing after upload",
      );
    }

    const metadata: ProxyMetadata = {
      width: outputMeta.width,
      height: outputMeta.height,
      fps: outputMeta.fps,
      duration: outputMeta.duration,
      size: finalStat.size,
    };
    const ready = await markRenditionReady(row.id, metadata);
    if (!ready) {
      const current = await requireProxyReady(row.id, metadata);
      done = true;
      return { metadata: current, tmpPath: tmp };
    }
    done = true;
    return { metadata, tmpPath: tmp };
  } finally {
    await source.release();
    if (!done && tmp) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
  }
}

async function renderSpriteToReady(
  row: MediaRendition,
  recipe: SpriteRecipe,
  proxy: ProxyMetadata,
  proxyInput: string,
  declaredDuration: number | null,
  signal: AbortSignal,
): Promise<void> {
  const backend = getStorageBackend();
  const key = row.storageKey ?? renditionKeyOf("sprite", row.sourceKey, row.digest);
  const stat = await backend.stat(key);

  if (stat && stat.size > 0) {
    const metadata = buildSpriteMetadata({
      proxy,
      spriteParams: recipe.params,
      declaredDuration,
      size: stat.size,
    });
    const ready = await markRenditionReady(row.id, metadata);
    if (!ready && (await findRenditionById(row.id))?.status !== "ready") {
      throw new RenditionFailure(
        "video_previews.render_failed",
        true,
        "sprite row changed before ready",
      );
    }
    return;
  }

  const count = spriteFrameCount(proxy.duration, recipe.params);
  // 几何只在这里计算一次；渲染命令与元数据使用同一结果，避免两处各推导一遍
  const geometry = spriteGeometryOf({
    count,
    cellHeight: recipe.params.cellHeight,
    sourceWidth: proxy.width,
    sourceHeight: proxy.height,
  });
  const tmp = allocateTempPath(key);
  try {
    await createFrameSprite(
      proxyInput,
      tmp,
      {
        count,
        cellWidth: geometry.cellWidth,
        cellHeight: geometry.cellHeight,
        columns: geometry.columns,
        rows: geometry.rows,
        duration: proxy.duration,
        quality: recipe.params.quality,
        timeoutMs: secondsToMs(recipe.runtime.timeoutSeconds),
      },
      row.userId,
      signal,
    );

    await backend.put(key, tmp);
    const finalStat = await backend.stat(key);
    if (!finalStat || finalStat.size <= 0) {
      throw new RenditionFailure(
        "video_previews.render_failed",
        true,
        "sprite object missing after upload",
      );
    }

    const metadata = buildSpriteMetadata({
      proxy,
      spriteParams: recipe.params,
      declaredDuration,
      size: finalStat.size,
    });
    const ready = await markRenditionReady(row.id, metadata);
    if (!ready && (await findRenditionById(row.id))?.status !== "ready") {
      throw new RenditionFailure(
        "video_previews.render_failed",
        true,
        "sprite row changed before ready",
      );
    }
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

async function probeProxyObject(
  key: string,
  size: number,
  signal: AbortSignal,
): Promise<ProxyMetadata | null> {
  const source = await resolveMediaSource(key);
  const meta = await probeVideoMeta(mediaSourceInput(source), signal);
  throwIfAborted(signal);
  if (!meta?.width || !meta.height || !meta.duration) return null;
  return {
    width: meta.width,
    height: meta.height,
    fps: meta.fps,
    duration: meta.duration,
    size,
  };
}

async function requireProxyReady(id: string, fallback: ProxyMetadata): Promise<ProxyMetadata> {
  const current = await findRenditionById(id);
  if (current?.status === "ready") {
    return proxyMetadataOf(current) ?? fallback;
  }
  throw new RenditionFailure(
    "video_previews.render_failed",
    true,
    "proxy row changed before ready",
  );
}

async function sourceDeclaredDuration(
  sourceKey: string,
  userId: number,
): Promise<number | null> {
  const hash = hashFromStorageKey(sourceKey);
  if (!hash) return null;
  const file = await prisma.fileObject.findUnique({
    where: { userId_hash: { userId, hash } },
    select: { duration: true },
  });
  return file?.duration ?? null;
}

async function failRunningRow(
  row: MediaRendition,
  err: unknown,
  isProxy: boolean,
): Promise<void> {
  const failure = classifyRenditionError(err);
  logEvent("media", {
    level: failure.retryable ? "warn" : "error",
    stage: isProxy ? "proxy_render_failed" : "sprite_render_failed",
    renditionId: row.id,
    bundleId: row.bundleId,
    source: row.sourceKey,
    code: failure.code,
    retryable: failure.retryable,
    error: errText(err),
  });

  const outcome = failure.retryable
    ? await markRenditionRetryableFailure(row.id, row.attempts, failure.code)
    : await markRenditionNonRetryableFailure(row.id, failure.code);

  if (isProxy && outcome === "failed") {
    await failPendingSprites(row.bundleId, "video_previews.proxy_failed");
  }
}

function classifyRenditionError(err: unknown): RenditionFailure {
  if (err instanceof RenditionFailure) return err;
  if (err instanceof MediaProfileError) {
    return new RenditionFailure("video_previews.profile_invalid", false, err.message);
  }
  if (err instanceof MediaPoolBusyError) {
    return new RenditionFailure("video_previews.render_failed", true, err.message);
  }
  if (isTimeoutError(err)) {
    return new RenditionFailure(
      "video_previews.render_timeout",
      true,
      err instanceof Error ? err.message : String(err),
    );
  }
  if (isAbortError(err)) {
    return new RenditionFailure(
      "video_previews.render_failed",
      true,
      err instanceof Error ? err.message : String(err),
    );
  }

  const message = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? (err as { code?: unknown }).code
      : undefined;
  if (code === "ENOENT" || message.includes("ENOENT")) {
    return new RenditionFailure("video_previews.render_failed", false, message);
  }
  if (
    /Invalid data|no video|does not contain any stream|Unknown encoder|Error while decoding|moov atom not found/i.test(
      message,
    )
  ) {
    return new RenditionFailure("video_previews.source_unavailable", false, message);
  }
  return new RenditionFailure("video_previews.render_failed", true, message);
}

async function acquireLease(
  conn: Redis,
  userId: number,
  controller: AbortController,
): Promise<LeaseContext | null> {
  const key = `leosa:rendition:user:${userId}`;
  const token = randomUUID();
  const acquired = await conn.set(key, token, "PX", LEASE_TTL_MS, "NX");
  if (acquired !== "OK") return null;

  const lease: LeaseContext = {
    key,
    token,
    lost: false,
    running: new Set(),
    timer: null,
  };
  lease.timer = setInterval(() => {
    void renewLease(conn, lease, controller);
  }, LEASE_HEARTBEAT_MS);
  lease.timer.unref();
  return lease;
}

async function renewLease(
  conn: Redis,
  lease: LeaseContext,
  controller: AbortController,
): Promise<void> {
  if (lease.lost) return;
  try {
    const renewed = await conn.eval(
      HEARTBEAT_SCRIPT,
      1,
      lease.key,
      lease.token,
      String(LEASE_TTL_MS),
    );
    if (Number(renewed) !== 1) {
      lease.lost = true;
      controller.abort(new Error("media rendition lease lost"));
      return;
    }
    await touchRenditionHeartbeats([...lease.running]);
  } catch (err: unknown) {
    lease.lost = true;
    controller.abort(new Error("media rendition lease heartbeat failed"));
    logEvent("media", {
      level: "warn",
      stage: "rendition_lease_heartbeat_failed",
      error: errText(err),
    });
  }
}

async function releaseLease(lease: LeaseContext, conn: Redis): Promise<void> {
  if (lease.timer) {
    clearInterval(lease.timer);
    lease.timer = null;
  }
  try {
    await conn.eval(RELEASE_SCRIPT, 1, lease.key, lease.token);
  } catch (err: unknown) {
    logEvent("media", {
      level: "warn",
      stage: "rendition_lease_release_failed",
      error: errText(err),
    });
  }
}

async function deferWithoutLease(
  job: Job<MediaRenditionJobData>,
  token: string,
  until: Date,
): Promise<void> {
  try {
    await job.moveToDelayed(until.getTime(), token);
    logEvent("media", {
      stage: "rendition_deferred",
      bundleId: job.data?.bundleId,
      until: until.toISOString(),
    });
    throw new DelayedError();
  } catch (err: unknown) {
    if (err instanceof DelayedError) throw err;
    logEvent("media", {
      level: "warn",
      stage: "rendition_defer_failed",
      bundleId: job.data?.bundleId,
      error: errText(err),
    });
  }
}

async function deferBundle(
  job: Job<MediaRenditionJobData>,
  token: string,
  until: Date,
  lease: LeaseContext,
  conn: Redis,
): Promise<void> {
  await releaseLease(lease, conn);
  await deferWithoutLease(job, token, until);
}

async function deferIfPendingNotDue(
  job: Job<MediaRenditionJobData>,
  token: string,
  bundleId: string,
  lease: LeaseContext,
  conn: Redis,
): Promise<void> {
  const current = await findRenditionBundle(bundleId);
  if (!current) return;
  const pending = [current.proxy, ...current.sprites].filter((row) => row.status === "pending");
  if (pending.length === 0) return;
  // 仍有到期未处理的行（例如并发更新失败）时交清扫器，不在本任务里制造忙碌循环。
  if (pending.some((row) => isRenditionDue(row))) return;
  const until = earliestNotBefore(pending);
  if (until) await deferBundle(job, token, until, lease, conn);
}

function earliestNotBefore(rows: readonly MediaRendition[]): Date | null {
  let earliest: number | null = null;
  for (const row of rows) {
    if (row.status !== "pending" || !row.notBefore) continue;
    const at = row.notBefore.getTime();
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest === null ? null : new Date(earliest);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 供清扫器/测试复用：Bundle 行到任务载荷。 */
export function mediaJobDataOfBundle(
  bundle: NonNullable<Awaited<ReturnType<typeof findRenditionBundle>>>,
): MediaRenditionJobData {
  return jobDataOfBundle(bundle.bundleId, bundle.proxy, bundle.sprites);
}

/** 测试/诊断用：主动把当前 Bundle 入队（尽力而为）。 */
export async function enqueueBundleBestEffort(
  bundle: NonNullable<Awaited<ReturnType<typeof findRenditionBundle>>>,
): Promise<void> {
  await ensureMediaRenditionJobBestEffort(mediaJobDataOfBundle(bundle));
}
