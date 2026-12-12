/**
 * 媒体产物登记与状态机（specs/media/media-rendition-pipeline.md 1.2 / 3.3 / 3.5 / 3.6）。
 *
 * DB 是产物状态的唯一真相；BullMQ 只负责派发。所有状态迁移都带期望状态条件
 * （WHERE status = ...），并发重复执行最多产生一次 ready。Bundle 身份只绑定
 * 源与代理摘要：雪碧图配方单独升级时代理行按唯一键复用，新旧雪碧图行仍共享
 * 同一 bundleId，清扫器才能成组加载。
 */
import { createHash } from "node:crypto";

import { z } from "zod";

import type { MediaRendition } from "@server/core/database/generated/client";
import { prisma } from "@server/core/database/client";
import { metrics } from "@server/core/metrics";
import { getStorageBackend } from "@server/services/storage/service";
import { renditionKeyOf } from "@server/services/storage/derived-keys";
import { logEvent } from "@server/core/logger/utils";
import {
  canonicalJson,
  proxyDigestOf,
  spriteDigestOf,
  type ActiveMediaProfiles,
  type ProxyParams,
  type ResolvedProxyProfile,
  type ResolvedSpriteProfile,
  type SpriteParams,
} from "./profiles";

export type RenditionStatus = "pending" | "running" | "ready" | "failed";

const RETRY_BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000] as const;
export const RENDITION_MAX_ATTEMPTS = 3;
export const RENDITION_STALL_MS = 5 * 60_000;
export const RENDITION_LAST_ACCESS_WRITE_MS = 10 * 60_000;

const proxyMetadataSchema = z
  .object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().positive().nullable(),
    duration: z.number().positive(),
    size: z.number().int().nonnegative(),
  })
  .strict();

const spriteMetadataSchema = z
  .object({
    count: z.number().int().positive(),
    cell_width: z.number().int().positive(),
    duration: z.number().positive(),
    fps: z.number().positive().nullable(),
    truncated: z.boolean(),
    declared_duration: z.number().positive(),
    size: z.number().int().nonnegative(),
  })
  .strict();

export type ProxyMetadata = z.infer<typeof proxyMetadataSchema>;
export type SpriteMetadata = z.infer<typeof spriteMetadataSchema>;

export interface EnsuredRenditions {
  proxy: MediaRendition;
  sprite: MediaRendition;
  proxyDigest: string;
  spriteDigest: string;
  bundleId: string;
}

export interface RenditionBundle {
  bundleId: string;
  proxy: MediaRendition;
  sprites: MediaRendition[];
}

/** Bundle 身份 = 源 + 代理摘要；雪碧图摘要不参与，避免配方单改导致代理行与新雪碧图行分属两个 Bundle。 */
export function bundleIdOf(sourceKey: string, proxyDigest: string): string {
  return createHash("sha1").update(`bundle|${sourceKey}|${proxyDigest}`).digest("hex");
}

/** storageKey 前缀碰撞（16 位 digest）或既有行指向同一对象：任务失败并告警，绝不静默覆盖。 */
export class RenditionStorageKeyCollisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenditionStorageKeyCollisionError";
  }
}

export class RenditionBundleMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenditionBundleMismatchError";
  }
}

function findKind(rows: MediaRendition[], kind: "proxy" | "sprite"): MediaRendition[] {
  return rows.filter((row) => row.kind === kind);
}

/**
 * 创建或读回当前快照的两行。createMany + skipDuplicates 是「不存在才插入」：
 * 已存在的行（含 ready/failed）不被重置；唯一冲突时按 (sourceKey, kind, digest) 读回。
 * 两行在同一事务内完成，避免只创建一件产物。
 */
export async function ensureRenditionsForSource(params: {
  userId: number;
  sourceKey: string;
  profiles: ActiveMediaProfiles;
}): Promise<EnsuredRenditions> {
  const { userId, sourceKey, profiles } = params;
  const proxyDigest = proxyDigestOf(profiles.proxy.params);
  const spriteDigest = spriteDigestOf(profiles.sprite.params, proxyDigest);
  const bundleId = bundleIdOf(sourceKey, proxyDigest);
  const proxyStorageKey = renditionKeyOf("proxy", sourceKey, proxyDigest);
  const spriteStorageKey = renditionKeyOf("sprite", sourceKey, spriteDigest);

  const rows = await prisma.$transaction(async (tx) => {
    await tx.mediaRendition.createMany({
      data: [
        {
          userId,
          sourceKey,
          kind: "proxy",
          profileId: profiles.proxy.id,
          profileRevision: profiles.proxy.revision,
          rendererVersion: profiles.proxy.rendererVersion,
          digest: proxyDigest,
          bundleId,
          status: "pending",
          storageKey: proxyStorageKey,
        },
        {
          userId,
          sourceKey,
          kind: "sprite",
          profileId: profiles.sprite.id,
          profileRevision: profiles.sprite.revision,
          rendererVersion: profiles.sprite.rendererVersion,
          digest: spriteDigest,
          bundleId,
          status: "pending",
          storageKey: spriteStorageKey,
        },
      ],
      skipDuplicates: true,
    });

    const found = await tx.mediaRendition.findMany({
      where: {
        sourceKey,
        OR: [
          { kind: "proxy", digest: proxyDigest },
          { kind: "sprite", digest: spriteDigest },
        ],
      },
    });

    const proxy = found.find((row) => row.kind === "proxy") ?? null;
    const sprite = found.find((row) => row.kind === "sprite") ?? null;

    // 唯一键读回缺失：只可能是 storageKey 被另一行占用（16 位前缀碰撞）。不得静默覆盖对象。
    for (const [kind, key] of [
      ["proxy", proxyStorageKey],
      ["sprite", spriteStorageKey],
    ] as const) {
      if ((kind === "proxy" ? proxy : sprite) === null) {
        const collision = await tx.mediaRendition.findUnique({ where: { storageKey: key } });
        if (collision) {
          throw new RenditionStorageKeyCollisionError(
            `rendition storage key collision for ${kind}: ${key} (row ${collision.id})`,
          );
        }
      }
    }

    if (!proxy || !sprite) {
      throw new Error(
        `media renditions missing after upsert: proxy=${Boolean(proxy)} sprite=${Boolean(sprite)} source=${sourceKey}`,
      );
    }
    if (proxy.bundleId !== bundleId || sprite.bundleId !== bundleId) {
      throw new RenditionBundleMismatchError(
        `media rendition bundle mismatch for ${sourceKey}: expected ${bundleId}, ` +
          `proxy=${proxy.bundleId} sprite=${sprite.bundleId}`,
      );
    }

    return { proxy, sprite };
  });

  return { ...rows, proxyDigest, spriteDigest, bundleId };
}

/** 按 bundleId 成组加载；代理行缺失说明源已删或数据被审计清理，调用方结束任务。 */
export async function findRenditionBundle(bundleId: string): Promise<RenditionBundle | null> {
  const rows = await prisma.mediaRendition.findMany({
    where: { bundleId },
    orderBy: [{ kind: "asc" }, { id: "asc" }],
  });
  if (rows.length === 0) return null;
  const proxy = rows.find((row) => row.kind === "proxy");
  if (!proxy) return null;
  return { bundleId, proxy, sprites: findKind(rows, "sprite") };
}

export async function findRenditionById(id: string): Promise<MediaRendition | null> {
  return prisma.mediaRendition.findUnique({ where: { id } });
}

/** 到期待渲染的行是否可入队（退避未到期不得由 API 轮询绕过）。 */
export function isRenditionDue(row: Pick<MediaRendition, "status" | "notBefore">, now = Date.now()): boolean {
  return row.status === "pending" && (row.notBefore === null || row.notBefore.getTime() <= now);
}

/** 清扫器：去重后的到期 pending Bundle。 */
export async function listDuePendingBundleIds(now: Date, limit = 200): Promise<string[]> {
  const rows = await prisma.mediaRendition.findMany({
    where: {
      status: "pending",
      OR: [{ notBefore: null }, { notBefore: { lte: now } }],
    },
    select: { bundleId: true },
    distinct: ["bundleId"],
    orderBy: { bundleId: "asc" },
    take: limit,
  });
  return rows.map((row) => row.bundleId);
}

/** 清扫器：心跳（缺失时取 startedAt）超过阈值的 running 行。 */
export async function listStalledRenditions(cutoff: Date, limit = 200): Promise<MediaRendition[]> {
  return prisma.mediaRendition.findMany({
    where: {
      status: "running",
      OR: [
        { heartbeatAt: { lt: cutoff } },
        { heartbeatAt: null, startedAt: { lt: cutoff } },
      ],
    },
    orderBy: { startedAt: "asc" },
    take: limit,
  });
}

/** 清扫器：failed 行用于源存在性对账（源已不存在则删行与对象）。 */
export async function listFailedRenditions(limit = 200): Promise<MediaRendition[]> {
  return prisma.mediaRendition.findMany({
    where: { status: "failed" },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
}

/**
 * pending → running。条件更新保证只有一个执行者；storageKey 意图先落库，
 * 崩溃恢复后可按同一键 stat 复用。attempts 在此 +1。
 */
export async function markRenditionRunning(id: string, storageKey: string): Promise<MediaRendition | null> {
  const now = new Date();
  const updated = await prisma.mediaRendition.updateMany({
    where: { id, status: "pending" },
    data: {
      status: "running",
      storageKey,
      attempts: { increment: 1 },
      startedAt: now,
      heartbeatAt: now,
      errorCode: null,
      notBefore: null,
    },
  });
  if (updated.count === 0) return null;
  metrics.mediaRendition("started");
  return prisma.mediaRendition.findUnique({ where: { id } });
}

/** running → ready；metadata 必须是已校验的代理/雪碧图元数据。 */
export async function markRenditionReady(
  id: string,
  metadata: ProxyMetadata | SpriteMetadata,
): Promise<boolean> {
  const result = await prisma.mediaRendition.updateMany({
    where: { id, status: "running" },
    data: {
      status: "ready",
      metadata: canonicalJson(metadata),
      errorCode: null,
      notBefore: null,
      heartbeatAt: null,
      finishedAt: new Date(),
    },
  });
  if (result.count > 0) metrics.mediaRendition("ready");
  return result.count > 0;
}

/** 回退 running → pending 或 running → failed；attempts 已由 markRenditionRunning 计入。 */
export async function markRenditionRetryableFailure(
  id: string,
  attempts: number,
  errorCode: string,
): Promise<"pending" | "failed" | null> {
  const now = Date.now();
  if (attempts >= RENDITION_MAX_ATTEMPTS) {
    const failed = await prisma.mediaRendition.updateMany({
      where: { id, status: "running" },
      data: {
        status: "failed",
        errorCode,
        notBefore: null,
        heartbeatAt: null,
        finishedAt: new Date(now),
      },
    });
    if (failed.count > 0) metrics.mediaRendition("failed");
    return failed.count > 0 ? "failed" : null;
  }

  const backoff = RETRY_BACKOFF_MS[Math.min(Math.max(attempts - 1, 0), RETRY_BACKOFF_MS.length - 1)];
  const pending = await prisma.mediaRendition.updateMany({
    where: { id, status: "running" },
    data: {
      status: "pending",
      errorCode,
      notBefore: new Date(now + backoff),
      heartbeatAt: null,
      finishedAt: new Date(now),
    },
  });
  if (pending.count > 0) metrics.mediaRendition("retried");
  return pending.count > 0 ? "pending" : null;
}

/** pending → failed：渲染前已知不可重试（配方非法 / rendererVersion 变化），不空跑一次 running。 */
export async function failRenditionIfPending(id: string, errorCode: string): Promise<boolean> {
  const result = await prisma.mediaRendition.updateMany({
    where: { id, status: "pending" },
    data: {
      status: "failed",
      errorCode,
      notBefore: null,
      heartbeatAt: null,
      finishedAt: new Date(),
    },
  });
  if (result.count > 0) metrics.mediaRendition("failed");
  return result.count > 0;
}

/** running → failed（不可重试）。 */
export async function markRenditionNonRetryableFailure(id: string, errorCode: string): Promise<boolean> {
  const result = await prisma.mediaRendition.updateMany({
    where: { id, status: "running" },
    data: {
      status: "failed",
      errorCode,
      notBefore: null,
      heartbeatAt: null,
      finishedAt: new Date(),
    },
  });
  if (result.count > 0) metrics.mediaRendition("failed");
  return result.count > 0;
}

/** 代理不可重试失败时，本 Bundle 下待渲染的雪碧图一并失败。 */
export async function failPendingSprites(bundleId: string, errorCode: string): Promise<number> {
  const result = await prisma.mediaRendition.updateMany({
    where: { bundleId, kind: "sprite", status: { in: ["pending", "running"] } },
    data: {
      status: "failed",
      errorCode,
      notBefore: null,
      heartbeatAt: null,
      finishedAt: new Date(),
    },
  });
  if (result.count > 0) metrics.mediaRendition("failed", result.count);
  return result.count;
}

/**
 * 代理对象不可读：ready → pending，attempts 不增（不是一次渲染尝试），
 * 30 秒后可重试；雪碧图保持 pending，由下一次 Bundle 重新生成代理。
 */
export async function requeueProxyForMissingObject(proxyId: string): Promise<boolean> {
  const result = await prisma.mediaRendition.updateMany({
    where: { id: proxyId, status: "ready" },
    data: {
      status: "pending",
      errorCode: "video_previews.proxy_missing",
      metadata: null,
      notBefore: new Date(Date.now() + RETRY_BACKOFF_MS[0]),
      heartbeatAt: null,
      finishedAt: new Date(),
    },
  });
  if (result.count > 0) metrics.mediaRendition("retried");
  return result.count > 0;
}

/** 手动重试：failed → pending，清 errorCode / notBefore，attempts 保留。 */
export async function resetFailedRenditions(ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await prisma.mediaRendition.updateMany({
    where: { id: { in: [...ids] }, status: "failed" },
    data: {
      status: "pending",
      errorCode: null,
      notBefore: null,
      heartbeatAt: null,
    },
  });
  if (result.count > 0) metrics.mediaRendition("retried", result.count);
  return result.count;
}

/** 心跳续写；仅 running 行，条件更新避免覆盖已结算行。 */
export async function touchRenditionHeartbeats(ids: readonly string[], now = new Date()): Promise<void> {
  if (ids.length === 0) return;
  await prisma.mediaRendition.updateMany({
    where: { id: { in: [...ids] }, status: "running" },
    data: { heartbeatAt: now },
  });
}

/** ready 行访问时间：按行最多每 10 分钟写一次，避免轮询写放大。 */
export async function touchRenditionLastAccess(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const cutoff = new Date(Date.now() - RENDITION_LAST_ACCESS_WRITE_MS);
  await prisma.mediaRendition.updateMany({
    where: {
      id: { in: [...ids] },
      status: "ready",
      OR: [{ lastAccessedAt: null }, { lastAccessedAt: { lt: cutoff } }],
    },
    data: { lastAccessedAt: new Date() },
  });
}

/** 读取并校验代理元数据；ready 但 metadata 非法返回 null，由 API 映射 metadata_invalid。 */
export function proxyMetadataOf(row: MediaRendition): ProxyMetadata | null {
  if (row.status !== "ready" || !row.metadata) return null;
  try {
    const parsed = proxyMetadataSchema.safeParse(JSON.parse(row.metadata));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function spriteMetadataOf(row: MediaRendition): SpriteMetadata | null {
  if (row.status !== "ready" || !row.metadata) return null;
  try {
    const parsed = spriteMetadataSchema.safeParse(JSON.parse(row.metadata));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** 雪碧图帧数：代理时长 × 配方；钳制在 [minFrames, maxFrames]。 */
export function spriteFrameCount(duration: number, params: SpriteParams): number {
  const raw = Math.ceil(duration / params.secondsPerFrame);
  return Math.min(params.maxFrames, Math.max(params.minFrames, raw));
}

/**
 * 雪碧图元数据：完全由代理元数据、源声明时长与配方推导，不重新探测 WebP。
 * declared_duration 取 file_objects.duration；缺失时回退代理时长并视为未截断。
 */
export function buildSpriteMetadata(params: {
  proxy: ProxyMetadata;
  spriteParams: SpriteParams;
  declaredDuration: number | null;
  size: number;
}): SpriteMetadata {
  const { proxy, spriteParams, declaredDuration, size } = params;
  const count = spriteFrameCount(proxy.duration, spriteParams);
  const declared = declaredDuration && declaredDuration > 0 ? declaredDuration : proxy.duration;
  const truncated = declared - proxy.duration > Math.max(1, declared * 0.01);
  return {
    count,
    cell_width: spriteParams.cellWidth,
    duration: proxy.duration,
    fps: proxy.fps,
    truncated,
    declared_duration: declared,
    size,
  };
}

/** 代理行当前是否可读取：storageKey 必须有；ready 由调用方再校验 metadata。 */
export function renditionStorageKeyOf(row: MediaRendition): string | null {
  return row.storageKey;
}

/**
 * 源删除编排：先删对象，成功才删行；对象删除失败保留行并记日志，交审计处置。
 * 只删除 storageKey 指向的对象（`_renditions` 不是内容键，StorageBackend.delete
 * 不会枚举出 `_cache`/`_posters` 派生）。调用方必须保证源对象本身也在此后删除。
 */
export async function deleteRenditionsForSource(sourceKey: string): Promise<{ deleted: number; kept: number }> {
  const rows = await prisma.mediaRendition.findMany({
    where: { sourceKey },
    select: { id: true, storageKey: true },
  });
  const deletedIds: string[] = [];
  let kept = 0;
  const backend = getStorageBackend();

  for (const row of rows) {
    if (row.storageKey) {
      try {
        await backend.delete(row.storageKey);
      } catch (err: unknown) {
        kept += 1;
        logEvent("media", {
          stage: "rendition_delete_failed",
          source: sourceKey,
          key: row.storageKey,
          error: err instanceof Error ? err.message : String(err),
          level: "warn",
        });
        continue;
      }
    }
    deletedIds.push(row.id);
  }

  if (deletedIds.length > 0) {
    await prisma.mediaRendition.deleteMany({ where: { id: { in: deletedIds } } });
  }
  return { deleted: deletedIds.length, kept };
}

/** 供审计/脚本按源列举产物键。 */
export async function listRenditionStorageKeys(sourceKey: string): Promise<string[]> {
  const rows = await prisma.mediaRendition.findMany({
    where: { sourceKey, storageKey: { not: null } },
    select: { storageKey: true },
  });
  return rows
    .map((row) => row.storageKey)
    .filter((key): key is string => key !== null);
}

/** 仅内部诊断：按 id 删除行（对象由调用方先行删除）。 */
export async function deleteRenditionRow(id: string): Promise<void> {
  await prisma.mediaRendition.delete({ where: { id } }).catch(() => undefined);
}

/** 提供配方类型给 worker 的窄接口（避免 worker 直接依赖 profiles 的具体实现）。 */
export type { ActiveMediaProfiles, ProxyParams, ResolvedProxyProfile, ResolvedSpriteProfile, SpriteParams };
