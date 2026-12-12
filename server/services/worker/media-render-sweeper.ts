/**
 * 媒体产物清扫器（specs/media/media-rendition-pipeline.md 3.6）。
 *
 * 每分钟、幂等、多实例并发安全：
 * - 到期 pending Bundle → 重激活队列任务（等待/延迟/运行中跳过）；
 * - running 且心跳（缺失时取 startedAt）超过 5 分钟 → 按尝试上限回 pending 或 failed；
 * - failed 且源对象已不存在 → 删除行与产物对象。
 * 清扫器只处理「DB 有活、队列无 job」的缝隙；正常派发与退避仍由 API / worker 完成。
 */
import { logEvent, errText } from "@server/core/logger/utils";
import { getStorageBackend } from "@server/services/storage/service";
import {
  deleteRenditionsForSource,
  failPendingSprites,
  findRenditionBundle,
  listDuePendingBundleIds,
  listFailedRenditions,
  listStalledRenditions,
  markRenditionRetryableFailure,
  RENDITION_STALL_MS,
} from "@server/services/media/renditions";
import {
  ensureMediaRenditionJobBestEffort,
  jobDataOfBundle,
} from "./media-queue";

const SWEEP_INTERVAL_MS = 60_000;

let timer: ReturnType<typeof setInterval> | null = null;
let sweeping = false;

export function startMediaRenderSweep(): void {
  if (timer) return;
  timer = setInterval(() => {
    void sweepMediaRenditions().catch((err: unknown) => {
      logEvent("media", {
        level: "warn",
        stage: "rendition_sweep_error",
        error: errText(err),
      });
    });
  }, SWEEP_INTERVAL_MS);
  logEvent("media", { stage: "rendition_sweep_started", intervalMs: SWEEP_INTERVAL_MS });
}

export function stopMediaRenderSweep(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

export async function sweepMediaRenditions(): Promise<void> {
  if (sweeping) return;
  sweeping = true;
  try {
    const now = new Date();
    let enqueued = 0;
    let reset = 0;
    let failed = 0;
    let deletedSources = 0;

    const dueBundleIds = await listDuePendingBundleIds(now);
    for (const bundleId of dueBundleIds) {
      try {
        const bundle = await findRenditionBundle(bundleId);
        if (!bundle) {
          logEvent("media", {
            level: "warn",
            stage: "rendition_bundle_missing",
            bundleId,
          });
          continue;
        }
        const pending = [bundle.proxy, ...bundle.sprites].some(
          (row) => row.status === "pending",
        );
        if (!pending) continue;
        const result = await ensureMediaRenditionJobBestEffort(
          jobDataOfBundle(bundle.bundleId, bundle.proxy, bundle.sprites),
        );
        if (result === "added") enqueued += 1;
      } catch (err: unknown) {
        logEvent("media", {
          level: "warn",
          stage: "rendition_reactivate_failed",
          bundleId,
          error: errText(err),
        });
      }
    }

    const stalledCutoff = new Date(now.getTime() - RENDITION_STALL_MS);
    const stalledRows = await listStalledRenditions(stalledCutoff);
    for (const row of stalledRows) {
      try {
        const outcome = await markRenditionRetryableFailure(
          row.id,
          row.attempts,
          "video_previews.render_failed",
        );
        if (outcome === "pending") reset += 1;
        if (outcome === "failed") {
          failed += 1;
          if (row.kind === "proxy") {
            await failPendingSprites(row.bundleId, "video_previews.proxy_failed");
          }
        }
      } catch (err: unknown) {
        logEvent("media", {
          level: "warn",
          stage: "rendition_stall_reset_failed",
          renditionId: row.id,
          error: errText(err),
        });
      }
    }

    const failedRows = await listFailedRenditions();
    const sourceKeys = [...new Set(failedRows.map((row) => row.sourceKey))];
    const backend = getStorageBackend();
    for (const sourceKey of sourceKeys) {
      try {
        if (await backend.stat(sourceKey)) continue;
        const result = await deleteRenditionsForSource(sourceKey);
        if (result.deleted > 0) deletedSources += 1;
      } catch (err: unknown) {
        logEvent("media", {
          level: "warn",
          stage: "rendition_source_reconcile_failed",
          source: sourceKey,
          error: errText(err),
        });
      }
    }

    if (dueBundleIds.length + stalledRows.length + failedRows.length > 0) {
      logEvent("media", {
        stage: "rendition_swept",
        dueBundles: dueBundleIds.length,
        enqueued,
        stalled: stalledRows.length,
        reset,
        failed,
        failedSources: sourceKeys.length,
        deletedSources,
      });
    }
  } finally {
    sweeping = false;
  }
}
