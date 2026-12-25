/**
 * 灵感来源同步执行（specs/platform/inspiration-hub.md 规则 3 / 4 / 5）。
 *
 * 阶段：
 *  1) CAS queued → running；来源不存在直接结束，停用来源标 skipped；
 *  2) 适配器拉取解析（运行总超时 5 分钟，feed 单请求 30s，重定向 / SSRF / 大小限制）；
 *  3) Tx1：锁定来源行，按 (source_id, external_id) upsert 条目、判 content_hash、规划封面抓取；
 *  4) 封面阶段（事务外）：受控下载 + WebP 转码（共享并发 4）+ 写对象存储；
 *     每张封面完成即持久化该条目状态（成功切 cover_key 并删旧 key，失败累加 attempts），
 *     运行超时 / 中断不会丢失已完成封面；
 *  5) Tx2：运行 success 终态与来源状态；
 *  失败：保留既有条目与已完成封面，运行记 failed，来源记录脱敏 last_error，按下一常规周期重试。
 */
import {
  INSPIRATION_COVER_MAX_ATTEMPTS,
  INSPIRATION_SOURCE_DISABLED_CODE,
  isInspirationSourceKind,
  type InspirationSourceKind,
} from "@leosa/shared/inspirations";
import { truncateUtf16 } from "@leosa/shared/text";

import { prisma } from "@server/core/database/client";
import { withTransaction } from "@server/core/database/transaction";
import { errText, logEvent } from "@server/core/logger/utils";

import { createInspirationAdapterDeps } from "./adapter-deps";
import { runInspirationAdapter } from "./adapters";
import { INSPIRATION_RUN_TIMEOUT_MS } from "./constants";
import {
  coverKeyFor,
  deleteCoverObjectBestEffort,
  downloadAndTranscodeCover,
  putCoverObject,
  type TranscodedCover,
} from "./cover";
import {
  InspirationFetchError,
  inspirationRunErrorCodeOf,
  inspirationRunErrorMessageForCode,
  inspirationRunErrorMessageOf,
  type InspirationRunErrorCode,
} from "./errors";
import { newInspirationEntryId } from "./ids";
import { pruneInspirationRuns } from "./retention";
import {
  parseSourceConfig,
  parseSourceDefaults,
} from "./source-data";
import { contentHashOf } from "./text";

const RUN_TX_OPTIONS = { maxWait: 10_000, timeout: 120_000 } as const;

interface RunCounts {
  created: number;
  updated: number;
  skipped: number;
  absent: number;
}

const ZERO_COUNTS: RunCounts = { created: 0, updated: 0, skipped: 0, absent: 0 };

interface ExistingCoverState {
  id: string;
  externalId: string;
  contentHash: string;
  originalImageUrl: string | null;
  coverKey: string | null;
  coverStatus: string;
  coverAttempts: number;
}

interface CoverPlan {
  entryId: string;
  imageUrl: string;
  targetKey: string;
  /** Tx1 时条目的旧 cover_key（成功替换后删除） */
  previousKey: string | null;
  /** 可保留的旧可用封面 key（新封面失败时不降级） */
  oldReadyKey: string | null;
  /** 本次抓取前的连续失败计数（地址变化 / 手动同步已清零） */
  baseAttempts: number;
}

interface CoverDecision {
  coverChanged: boolean;
  nextCoverKey: string | null;
  nextCoverStatus: string;
  nextCoverAttempts: number;
  removedKey: string | null;
  plan: Omit<CoverPlan, "entryId"> | null;
}

function decideCover(
  existing: ExistingCoverState,
  newImageUrl: string | null,
  trigger: string,
  sourceId: string,
): CoverDecision {
  const currentKey = existing.coverKey;
  const currentStatus = existing.coverStatus;
  const currentAttempts = existing.coverAttempts;
  const unchanged = (): CoverDecision => ({
    coverChanged: false,
    nextCoverKey: currentKey,
    nextCoverStatus: currentStatus,
    nextCoverAttempts: currentAttempts,
    removedKey: null,
    plan: null,
  });

  if (!newImageUrl) {
    if (currentKey === null && currentStatus === "none" && currentAttempts === 0) {
      return unchanged();
    }
    return {
      coverChanged: true,
      nextCoverKey: null,
      nextCoverStatus: "none",
      nextCoverAttempts: 0,
      removedKey: currentKey,
      plan: null,
    };
  }

  const targetKey = coverKeyFor(sourceId, newImageUrl);
  if (currentStatus === "ready" && currentKey === targetKey) return unchanged();

  const urlChanged = existing.originalImageUrl !== newImageUrl;
  const oldReadyKey =
    currentStatus === "ready" && currentKey !== null && currentKey !== targetKey
      ? currentKey
      : null;
  const manual = trigger === "manual";
  const baseAttempts = urlChanged || manual ? 0 : currentAttempts;
  const shouldAttempt =
    urlChanged || manual || baseAttempts < INSPIRATION_COVER_MAX_ATTEMPTS;
  if (!shouldAttempt) return unchanged();

  const nextCoverKey = oldReadyKey;
  const nextCoverStatus = oldReadyKey ? "ready" : "pending";
  const coverChanged =
    nextCoverKey !== currentKey ||
    nextCoverStatus !== currentStatus ||
    baseAttempts !== currentAttempts;

  return {
    coverChanged,
    nextCoverKey,
    nextCoverStatus,
    nextCoverAttempts: baseAttempts,
    removedKey: null,
    plan: {
      imageUrl: newImageUrl,
      targetKey,
      previousKey: currentKey,
      oldReadyKey,
      baseAttempts,
    },
  };
}

function abortErrorOfSignal(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

async function pruneRunsBestEffort(sourceId: string): Promise<void> {
  try {
    await pruneInspirationRuns(new Date(), sourceId);
  } catch (err: unknown) {
    logEvent("inspiration", {
      level: "warn",
      stage: "run_prune_failed",
      sourceId,
      error: errText(err),
    });
  }
}

/**
 * 删除不再被任何条目引用的封面对象：同一来源的多个条目可能共享同一封面 key，
 * 直接删除会破坏仍在引用它的条目；引用查询失败时保守保留，由孤立封面清理兜底。
 */
async function deleteCoverObjectsIfUnreferenced(
  sourceId: string,
  coverKeys: string[],
): Promise<void> {
  const uniqueKeys = Array.from(new Set(coverKeys));
  if (uniqueKeys.length === 0) return;
  let referenced: Set<string>;
  try {
    const rows = await prisma.inspirationEntry.findMany({
      where: { sourceId, coverKey: { in: uniqueKeys } },
      select: { coverKey: true },
      distinct: ["coverKey"],
    });
    referenced = new Set(
      rows.flatMap((row) => (row.coverKey === null ? [] : [row.coverKey])),
    );
  } catch (err: unknown) {
    logEvent("inspiration", {
      level: "warn",
      stage: "cover_reference_check_failed",
      sourceId,
      error: errText(err),
    });
    return;
  }
  await Promise.all(
    uniqueKeys
      .filter((key) => !referenced.has(key))
      .map((key) => deleteCoverObjectBestEffort(key)),
  );
}

/** 单张封面成功：先切 DB 指向新 key 并写入新封面宽高，再尽力删除无引用的旧 key（来源 / 条目已被删除时不动对象） */
async function persistCoverSuccess(
  sourceId: string,
  plan: CoverPlan,
  cover: Pick<TranscodedCover, "width" | "height">,
): Promise<void> {
  const res = await prisma.inspirationEntry.updateMany({
    where: { id: plan.entryId, sourceId },
    data: {
      coverKey: plan.targetKey,
      coverStatus: "ready",
      coverAttempts: 0,
      coverWidth: cover.width,
      coverHeight: cover.height,
    },
  });
  if (res.count > 0 && plan.previousKey && plan.previousKey !== plan.targetKey) {
    await deleteCoverObjectsIfUnreferenced(sourceId, [plan.previousKey]);
  }
}

/** 单张封面失败：已有旧可用封面时保留 ready 与旧宽高仅累加 attempts，否则置 failed 并清空宽高 */
async function persistCoverFailure(sourceId: string, plan: CoverPlan): Promise<void> {
  const where = { id: plan.entryId, sourceId };
  if (plan.oldReadyKey) {
    await prisma.inspirationEntry.updateMany({
      where,
      data: { coverAttempts: plan.baseAttempts + 1 },
    });
    return;
  }
  await prisma.inspirationEntry.updateMany({
    where,
    data: {
      coverKey: null,
      coverStatus: "failed",
      coverAttempts: plan.baseAttempts + 1,
      coverWidth: null,
      coverHeight: null,
    },
  });
}

async function markRunFailed(
  runId: string,
  sourceId: string,
  startedAt: Date,
  counts: RunCounts,
  code: InspirationRunErrorCode,
  message: string,
): Promise<void> {
  const finishedAt = new Date();
  const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
  const errorMessage = truncateUtf16(message, 500);
  const lastError = JSON.stringify({ code, message: errorMessage, at: finishedAt.toISOString() });
  await withTransaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM inspiration_sources WHERE id = ${sourceId} FOR UPDATE
    `;
    if (locked.length === 0) return;
    const updated = await tx.inspirationSyncRun.updateMany({
      where: { id: runId, status: "running" },
      data: {
        status: "failed",
        finishedAt,
        durationMs,
        created: counts.created,
        updated: counts.updated,
        skipped: counts.skipped,
        absent: counts.absent,
        errorCode: code,
        errorMessage,
      },
    });
    if (updated.count === 0) return;
    const sourceRow = await tx.inspirationSource.findUnique({
      where: { id: sourceId },
      select: { enabled: true, intervalMinutes: true, nextSyncAt: true },
    });
    if (!sourceRow) return;
    const sourceData: {
      lastAttemptAt: Date;
      lastError: string;
      nextSyncAt?: Date | null;
    } = { lastAttemptAt: startedAt, lastError };
    if (sourceRow.enabled) {
      const candidate = new Date(finishedAt.getTime() + sourceRow.intervalMinutes * 60_000);
      if (!sourceRow.nextSyncAt || candidate.getTime() > sourceRow.nextSyncAt.getTime()) {
        sourceData.nextSyncAt = candidate;
      }
    } else {
      sourceData.nextSyncAt = null;
    }
    await tx.inspirationSource.update({ where: { id: sourceId }, data: sourceData });
  });
}

/** 执行一次同步运行（由 Worker 调用；重复投递 / 非 queued 直接结束） */
export async function executeInspirationRun(
  runId: string,
  outerSignal?: AbortSignal,
): Promise<void> {
  const runRow = await prisma.inspirationSyncRun.findUnique({
    where: { id: runId },
    select: { id: true, sourceId: true, status: true, trigger: true },
  });
  if (!runRow) {
    logEvent("inspiration", { level: "warn", stage: "run_missing", runId });
    return;
  }
  if (runRow.status !== "queued") return;

  const startedAt = new Date();
  const claim = await prisma.inspirationSyncRun.updateMany({
    where: { id: runId, status: "queued" },
    data: { status: "running", startedAt },
  });
  if (claim.count === 0) return;

  const sourceId = runRow.sourceId;
  const trigger = runRow.trigger;
  const source = await prisma.inspirationSource.findUnique({ where: { id: sourceId } });
  if (!source) {
    // 来源已删除：运行记录随之级联删除，无需落库
    return;
  }

  const startedAtMs = startedAt.getTime();

  if (!source.enabled) {
    const finishedAt = new Date();
    await prisma.inspirationSyncRun.updateMany({
      where: { id: runId, status: "running" },
      data: {
        status: "skipped",
        finishedAt,
        durationMs: Math.max(0, finishedAt.getTime() - startedAtMs),
        errorCode: INSPIRATION_SOURCE_DISABLED_CODE,
        errorMessage: inspirationRunErrorMessageForCode(INSPIRATION_SOURCE_DISABLED_CODE),
      },
    });
    logEvent("inspiration", { stage: "run_skipped_disabled", runId, sourceId });
    await pruneRunsBestEffort(sourceId);
    return;
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("Sync run timed out"));
  }, INSPIRATION_RUN_TIMEOUT_MS);
  timer.unref?.();

  const onOuterAbort = () => controller.abort(new Error("Sync run interrupted"));
  if (outerSignal?.aborted) {
    controller.abort(new Error("Sync run interrupted"));
  } else {
    outerSignal?.addEventListener("abort", onOuterAbort, { once: true });
  }

  let counts: RunCounts = { ...ZERO_COUNTS };

  try {
    if (!isInspirationSourceKind(source.kind)) {
      throw new InspirationFetchError("invalid_payload", "Unsupported source kind");
    }
    const kind: InspirationSourceKind = source.kind;
    const config = parseSourceConfig(source.config, kind);
    const defaults = parseSourceDefaults(source.defaults);

    const adapterResult = await runInspirationAdapter({
      kind,
      sourceName: source.name,
      config,
      defaults,
      deps: createInspirationAdapterDeps(controller.signal),
    });
    if (controller.signal.aborted) {
      throw abortErrorOfSignal(controller.signal);
    }

    // ── Tx1：条目 upsert 与封面规划 ──
    const tx1 = await withTransaction(
      async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM inspiration_sources WHERE id = ${sourceId} FOR UPDATE
        `;
        if (locked.length === 0) return null;

        const existingRows = await tx.inspirationEntry.findMany({
          where: { sourceId },
          select: {
            id: true,
            externalId: true,
            contentHash: true,
            originalImageUrl: true,
            coverKey: true,
            coverStatus: true,
            coverAttempts: true,
          },
        });
        const existingByExternal = new Map<string, ExistingCoverState>(
          existingRows.map((row) => [row.externalId, row]),
        );

        const now = new Date();
        const seen = new Set<string>();
        const plans: CoverPlan[] = [];
        const keysToDelete: string[] = [];
        let created = 0;
        let updated = 0;

        for (const entry of adapterResult.entries) {
          if (seen.has(entry.externalId)) continue;
          seen.add(entry.externalId);
          const existing = existingByExternal.get(entry.externalId);
          const hash = contentHashOf(entry.title, entry.prompt, entry.originalImageUrl);
          const contentFields = {
            mode: entry.mode,
            title: entry.title,
            description: entry.description,
            prompt: entry.prompt,
            originalImageUrl: entry.originalImageUrl,
            category: entry.category,
            tags: JSON.stringify(entry.tags),
            ratio: entry.ratio,
            credit: entry.credit,
            license: entry.license,
            sourceUrl: entry.sourceUrl,
            publishedAt: entry.publishedAt ? new Date(entry.publishedAt) : null,
          };

          if (!existing) {
            const id = newInspirationEntryId();
            const hasImage = !!entry.originalImageUrl;
            const targetKey =
              hasImage && entry.originalImageUrl
                ? coverKeyFor(sourceId, entry.originalImageUrl)
                : null;
            await tx.inspirationEntry.create({
              data: {
                id,
                sourceId,
                externalId: entry.externalId,
                ...contentFields,
                contentHash: hash,
                coverKey: null,
                coverStatus: hasImage ? "pending" : "none",
                coverAttempts: 0,
                firstSeenAt: now,
                lastSeenAt: now,
              },
            });
            created += 1;
            if (hasImage && targetKey && entry.originalImageUrl) {
              plans.push({
                entryId: id,
                imageUrl: entry.originalImageUrl,
                targetKey,
                previousKey: null,
                oldReadyKey: null,
                baseAttempts: 0,
              });
            }
            continue;
          }

          const hashChanged = existing.contentHash !== hash;
          if (hashChanged) updated += 1;

          const decision = decideCover(existing, entry.originalImageUrl, trigger, sourceId);
          if (decision.removedKey) keysToDelete.push(decision.removedKey);
          if (decision.plan) {
            plans.push({ entryId: existing.id, ...decision.plan });
          }

          const updateData: Record<string, unknown> = {};
          if (hashChanged) {
            Object.assign(updateData, contentFields, { contentHash: hash });
          }
          if (decision.coverChanged) {
            updateData.coverKey = decision.nextCoverKey;
            updateData.coverStatus = decision.nextCoverStatus;
            updateData.coverAttempts = decision.nextCoverAttempts;
            // 封面被清空（无图）或进入 pending（无旧可用封面）时，旧宽高不再代表当前封面
            if (decision.nextCoverKey === null) {
              updateData.coverWidth = null;
              updateData.coverHeight = null;
            }
          }
          updateData.lastSeenAt = now;
          await tx.inspirationEntry.update({
            where: { id: existing.id },
            data: updateData,
          });
        }

        let absent = 0;
        for (const row of existingRows) {
          if (!seen.has(row.externalId)) absent += 1;
        }
        return {
          plans,
          keysToDelete,
          counts: {
            created,
            updated,
            skipped: adapterResult.skipped,
            absent,
          },
        };
      },
      RUN_TX_OPTIONS,
    );

    if (!tx1) return;
    counts = tx1.counts;

    if (tx1.keysToDelete.length > 0) {
      await deleteCoverObjectsIfUnreferenced(sourceId, tx1.keysToDelete);
    }

    // ── 封面阶段（事务外，受控并发；逐张持久化，超时 / 中断不丢失已完成进度）──
    const coversTotal = tx1.plans.length;
    let coversReady = 0;
    let persistenceFailed = false;
    let persistenceError: unknown;
    const failPersistence = (err: unknown): void => {
      if (!persistenceFailed) {
        persistenceFailed = true;
        persistenceError = err;
        controller.abort(err);
      }
    };
    if (coversTotal > 0) {
      await Promise.all(
        tx1.plans.map(async (plan) => {
          if (controller.signal.aborted) return;
          let cover: TranscodedCover;
          try {
            cover = await downloadAndTranscodeCover(plan.imageUrl, {
              signal: controller.signal,
            });
          } catch {
            // 中止导致的失败不计入 attempts；仅真实封面失败落库
            if (!controller.signal.aborted) {
              try {
                await persistCoverFailure(sourceId, plan);
              } catch (err: unknown) {
                failPersistence(err);
              }
            }
            return;
          }
          if (controller.signal.aborted) return;
          try {
            await putCoverObject(plan.targetKey, cover.buffer);
          } catch {
            if (!controller.signal.aborted) {
              try {
                await persistCoverFailure(sourceId, plan);
              } catch (err: unknown) {
                failPersistence(err);
              }
            }
            return;
          }
          if (controller.signal.aborted) return;
          try {
            await persistCoverSuccess(sourceId, plan, cover);
            coversReady += 1;
          } catch (err: unknown) {
            failPersistence(err);
          }
        }),
      );
    }
    if (persistenceFailed) throw persistenceError;
    if (controller.signal.aborted) {
      throw abortErrorOfSignal(controller.signal);
    }

    // ── Tx2：运行终态与来源状态 ──
    const finishedAt = new Date();
    const durationMs = Math.max(0, finishedAt.getTime() - startedAtMs);
    await withTransaction(
      async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM inspiration_sources WHERE id = ${sourceId} FOR UPDATE
        `;
        if (locked.length === 0) return;
        const runCurrent = await tx.inspirationSyncRun.findUnique({
          where: { id: runId },
          select: { status: true },
        });
        if (!runCurrent || runCurrent.status !== "running") return;
        const sourceRow = await tx.inspirationSource.findUnique({
          where: { id: sourceId },
          select: { enabled: true, intervalMinutes: true, nextSyncAt: true },
        });
        if (!sourceRow) return;

        await tx.inspirationSyncRun.update({
          where: { id: runId },
          data: {
            status: "success",
            finishedAt,
            durationMs,
            created: counts.created,
            updated: counts.updated,
            skipped: counts.skipped,
            absent: counts.absent,
            errorCode: null,
            errorMessage: null,
          },
        });

        const sourceData: {
          lastAttemptAt: Date;
          lastSuccessAt: Date;
          lastError: null;
          nextSyncAt?: Date | null;
        } = {
          lastAttemptAt: startedAt,
          lastSuccessAt: finishedAt,
          lastError: null,
        };
        if (sourceRow.enabled) {
          const candidate = new Date(finishedAt.getTime() + sourceRow.intervalMinutes * 60_000);
          if (!sourceRow.nextSyncAt || candidate.getTime() > sourceRow.nextSyncAt.getTime()) {
            sourceData.nextSyncAt = candidate;
          }
        } else {
          sourceData.nextSyncAt = null;
        }
        await tx.inspirationSource.update({ where: { id: sourceId }, data: sourceData });
      },
      RUN_TX_OPTIONS,
    );

    logEvent("inspiration", {
      stage: "run_success",
      runId,
      sourceId,
      created: counts.created,
      updated: counts.updated,
      skipped: counts.skipped,
      absent: counts.absent,
      coversTotal,
      coversReady,
    });
    await pruneRunsBestEffort(sourceId);
  } catch (err: unknown) {
    let code: InspirationRunErrorCode;
    let message: string;
    if (timedOut) {
      code = "timeout";
      message = inspirationRunErrorMessageForCode("timeout") ?? "Sync run timed out";
    } else if (outerSignal?.aborted) {
      code = "internal_error";
      message = "Sync run interrupted";
    } else {
      code = inspirationRunErrorCodeOf(err);
      message = inspirationRunErrorMessageOf(err);
    }
    await markRunFailed(runId, sourceId, startedAt, counts, code, message);
    logEvent("inspiration", {
      level: "warn",
      stage: "run_failed",
      runId,
      sourceId,
      code,
      errorName: err instanceof Error ? err.name : "unknown",
    });
    await pruneRunsBestEffort(sourceId);
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}
