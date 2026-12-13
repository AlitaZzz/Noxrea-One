/**
 * 媒体产物登记与状态机（specs/media/media-rendition-pipeline.md 1.2 / 3.3 / 3.5 / 3.6）。
 *
 * DB 是产物状态的唯一真相；BullMQ 只负责派发。所有状态迁移都带期望状态条件
 * （WHERE status = ...），并发重复执行最多产生一次 ready。创建行时把当前配方的
 * params / runtime 快照写进行内，worker 只按快照渲染。Bundle 身份只绑定源与代理
 * 摘要：雪碧图配方单独更新时代理行按唯一键复用，新旧雪碧图行仍共享同一 bundleId，
 * 清扫器才能成组加载；不再活跃的旧 digest 行由 superseded GC 回收。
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
    cell_height: z.number().int().positive(),
    columns: z.number().int().positive(),
    rows: z.number().int().positive(),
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
          recipeParams: canonicalJson(profiles.proxy.params),
          recipeRuntime: canonicalJson(profiles.proxy.runtime),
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
          recipeParams: canonicalJson(profiles.sprite.params),
          recipeRuntime: canonicalJson(profiles.sprite.runtime),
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
 * 清扫器：digest 已不活跃、超过宽限期的终态行（superseded GC，spec 7.6）。
 * 只取 ready / failed；pending / running 按行内快照完成后再进入回收范围。
 * 宽限期起点 = lastAccessedAt ?? finishedAt ?? createdAt。
 */
export async function listSupersededRenditions(params: {
  proxyDigest: string;
  spriteDigest: string;
  cutoff: Date;
  limit?: number;
}): Promise<MediaRendition[]> {
  const { proxyDigest, spriteDigest, cutoff, limit = 200 } = params;
  return prisma.mediaRendition.findMany({
    where: {
      status: { in: ["ready", "failed"] },
      AND: [
        {
          OR: [
            { lastAccessedAt: { lte: cutoff } },
            { lastAccessedAt: null, finishedAt: { lte: cutoff } },
            { lastAccessedAt: null, finishedAt: null, createdAt: { lte: cutoff } },
          ],
        },
        {
          OR: [
            { kind: "proxy", digest: { not: proxyDigest } },
            { kind: "sprite", digest: { not: spriteDigest } },
          ],
        },
      ],
    },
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

export interface SpriteGeometry {
  /** 单格宽（px，偶数）；按源显示宽高比与格高推导 */
  readonly cellWidth: number;
  /** 单格高（px，偶数） */
  readonly cellHeight: number;
  readonly columns: number;
  readonly rows: number;
}

/** 单张雪碧图的解码面积预算：客户端按整图解码，须有界（Spec 2.3）。 */
export const SPRITE_MAX_ATLAS_PIXELS = 2_000_000;
/** WebP 单边尺寸上限，超出时 ffmpeg 无法产出可解码的整图。 */
export const SPRITE_MAX_ATLAS_DIMENSION = 16_383;

/** 取最近的偶数尺寸（下限 2）：正常推导用，16:9 × 128 高得到 228 宽。 */
function evenRound(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/** 取不大于目标的偶数尺寸（下限 2）：预算/上限收缩用，保证不越界。 */
function evenFloor(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

/**
 * 统一雪碧图几何（timeline-sprite-filmstrip.md 规则 2.2 / 2.3）。
 *
 * 格高驱动：格宽 = 格高 × 源显示宽高比，取偶数；不放大源。格数、单图像素预算
 * 与 WebP 单边上限共同约束实际格尺寸。网格按格数近似正方排布（64 格 = 8×8，
 * 16:9 时单张 1824×1024，约 1.9 MP），末行空位不影响按 index 裁格。
 *
 * 纯函数：渲染命令、元数据与测试共用同一结果，客户端不得自行按常量推导。
 */
export function spriteGeometryOf(params: {
  count: number;
  cellHeight: number;
  sourceWidth: number;
  sourceHeight: number;
}): SpriteGeometry {
  const count = Math.max(1, Math.floor(params.count));
  const hasSource = params.sourceWidth > 0 && params.sourceHeight > 0;
  const aspect = hasSource ? params.sourceWidth / params.sourceHeight : 16 / 9;
  let cellHeight = evenRound(params.cellHeight);
  let cellWidth = evenRound(cellHeight * aspect);

  // 不放大源：格宽、格高同时受源尺寸约束，保持宽高比
  if (hasSource) {
    const upscale = Math.min(1, params.sourceWidth / cellWidth, params.sourceHeight / cellHeight);
    if (upscale < 1) {
      cellHeight = evenFloor(cellHeight * upscale);
      cellWidth = evenFloor(cellWidth * upscale);
    }
  }

  // 整图解码预算：超出时等比缩小格尺寸，而不是丢格
  const atlasPixels = count * cellWidth * cellHeight;
  if (atlasPixels > SPRITE_MAX_ATLAS_PIXELS) {
    const scale = Math.sqrt(SPRITE_MAX_ATLAS_PIXELS / atlasPixels);
    cellHeight = evenFloor(cellHeight * scale);
    cellWidth = evenFloor(cellWidth * scale);
  }

  let columns = Math.min(count, Math.max(1, Math.ceil(Math.sqrt(count))));
  let rows = Math.ceil(count / columns);

  // 单边上限：优先增加列压低高度，再减少列压低宽度
  while (rows * cellHeight > SPRITE_MAX_ATLAS_DIMENSION && columns < count) {
    columns += 1;
    rows = Math.ceil(count / columns);
  }
  while (columns * cellWidth > SPRITE_MAX_ATLAS_DIMENSION && columns > 1) {
    columns -= 1;
    rows = Math.ceil(count / columns);
  }
  if (rows * cellHeight > SPRITE_MAX_ATLAS_DIMENSION || columns * cellWidth > SPRITE_MAX_ATLAS_DIMENSION) {
    const scale = Math.min(
      SPRITE_MAX_ATLAS_DIMENSION / (columns * cellWidth),
      SPRITE_MAX_ATLAS_DIMENSION / (rows * cellHeight),
      1,
    );
    cellWidth = evenFloor(cellWidth * scale);
    cellHeight = evenFloor(cellHeight * scale);
  }

  return { cellWidth, cellHeight, columns, rows };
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
  const geometry = spriteGeometryOf({
    count,
    cellHeight: spriteParams.cellHeight,
    sourceWidth: proxy.width,
    sourceHeight: proxy.height,
  });
  const declared = declaredDuration && declaredDuration > 0 ? declaredDuration : proxy.duration;
  const truncated = declared - proxy.duration > Math.max(1, declared * 0.01);
  return {
    count,
    cell_width: geometry.cellWidth,
    cell_height: geometry.cellHeight,
    columns: geometry.columns,
    rows: geometry.rows,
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

type DeletableRendition = Pick<MediaRendition, "id" | "storageKey">;
type StorageBackend = ReturnType<typeof getStorageBackend>;

/** 先删对象；失败记日志并返回 false，由调用方保留行、下一轮重试。 */
async function deleteRenditionObject(
  backend: StorageBackend,
  row: DeletableRendition,
  log: Record<string, unknown>,
): Promise<boolean> {
  if (!row.storageKey) return true;
  try {
    await backend.delete(row.storageKey);
    return true;
  } catch (err: unknown) {
    logEvent("media", {
      level: "warn",
      ...log,
      renditionId: row.id,
      key: row.storageKey,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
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
    if (
      !(await deleteRenditionObject(backend, row, {
        stage: "rendition_delete_failed",
        source: sourceKey,
      }))
    ) {
      kept += 1;
      continue;
    }
    deletedIds.push(row.id);
  }

  if (deletedIds.length > 0) {
    await prisma.mediaRendition.deleteMany({ where: { id: { in: deletedIds } } });
  }
  return { deleted: deletedIds.length, kept };
}

/**
 * superseded 旧产物回收（spec 7.6）：先删对象，成功再按 id + 终态条件删行。
 * 多实例并发安全：对象删除幂等，行删除条件化，只有一个实例会命中；
 * 查询后行被手动重试回 pending 时保留行（对象即使已删，重新渲染会再生成）。
 */
export async function deleteSupersededRenditions(
  rows: readonly (Pick<MediaRendition, "id" | "kind" | "storageKey">)[],
): Promise<{ deleted: number; kept: number; deletedByKind: Record<string, number> }> {
  const backend = getStorageBackend();
  const deletedByKind: Record<string, number> = {};
  let deleted = 0;
  let kept = 0;

  for (const row of rows) {
    if (
      !(await deleteRenditionObject(backend, row, {
        stage: "superseded_delete_failed",
        kind: row.kind,
      }))
    ) {
      kept += 1;
      continue;
    }

    const result = await prisma.mediaRendition.deleteMany({
      where: { id: row.id, status: { in: ["ready", "failed"] } },
    });
    if (result.count === 0) {
      kept += 1;
      continue;
    }
    deleted += 1;
    deletedByKind[row.kind] = (deletedByKind[row.kind] ?? 0) + 1;
  }

  if (deleted > 0) metrics.mediaRendition("superseded_deleted", deleted);
  return { deleted, kept, deletedByKind };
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
