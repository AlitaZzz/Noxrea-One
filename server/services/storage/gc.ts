/**
 * 存储引用 GC。
 *
 * 引用计数归零且超过宽限期的 FileObject 视为孤儿内容，经二次对账后回收：
 * 事务内终检删行 → 删磁盘文件。宽限期覆盖撤销 / 恢复等「引用短暂清零又回来」的场景。
 *
 * 安全护栏：
 * - 候选池排除（SQL 层）：聚合计数（ref_count）只是账本 file_refs 的聚合结果可能漂移、
 *   agent_messages.ref_images 以 JSON 文本引用文件 URL 不走账本、扩展名缺失无法定位
 *   文件——三类不可回收行在候选查询里即被排除（账本行与 Agent 引用是相关 EXISTS 负向
 *   谓词），不占用批名额；FIFO（updatedAt 升序）批上限下的消化进度因此真正有保证，
 *   不会被永久保护行堵死队头。三类排除量以同口径统计查询照常上报（对全部候选统计）。
 * - 事务终检：行删除在事务里以 SELECT ... FOR UPDATE 锁行，重读 refCount /
 *   updated_at（上传预留会刷新它）/ 账本行 / Agent 引用；引用或写入预留回到的
 *   （撤销恢复 / 二次引用 / 在途上传）终检放弃回收。对象删除与行删除在同一事务内：
 *   删除失败回滚保留行（下一轮重试），逐项失败隔离不中断本批其余候选。
 *   上传链路先预留行再写字节（file-object-reservation.ts），与这里的行锁串行化，
 *   消除「GC 删对象 → 上传落库重建行」的悬空引用窗口。
 * - storage.gc_dry_run：引用回收与三路按龄清扫都只报告不删除，观察扫描结果后再切换实删。
 *
 * 启动后延迟首跑 + 按 storage.gc_interval_seconds 周期执行（进程内 interval），由 bootstrap 挂载，幂等。
 */
import { Prisma } from "@server/core/database/generated/client";
import { prisma } from "@server/core/database/client";
import { hoursToMs, secondsToMs } from "@server/core/duration";
import { getSetting } from "@server/core/settings";
import { buildStorageKey, getStorageBackend } from "./service";
import { deleteRenditionsForSource } from "@server/services/media/renditions";
import { sweepStagingObjects } from "./upload-direct";
import { sweepStaleDerivedObjects } from "./derived-cleanup";
import { sweepStaleProbeObjects } from "./probe-cleanup";
import { logEvent } from "@server/core/logger/utils";
import { type GcResult, metrics } from "@server/core/metrics";

export interface StorageGcReport {
  dryRun: boolean;
  scannedAt: string;
  /** refCount 归零、超宽限期且不在任何保护类的候选数（本批，FIFO 升序前 storage.gc_batch_size 个） */
  candidates: number;
  /** 账本仍有行（聚合计数漂移）：候选池 SQL 层排除，对全部候选统计 */
  ledgerProtected: number;
  /** Agent 消息仍在引用（历史参考图不失效）：候选池 SQL 层排除，对全部候选统计 */
  agentProtected: number;
  /** 扩展名缺失无法定位磁盘文件：候选池 SQL 层排除，保留行待人工排查 */
  unlocatable: number;
  /** 终检发现引用已回来或行已消失：保留行，后续轮次再判 */
  skipped: number;
  /** 终检/删除过程异常（对象存储或数据库错误）：回滚保留行并跳过该项，后续轮次重试 */
  failed: number;
  /** 实删成功的清单（dry-run 时为将要回收的清单） */
  reclaimed: Array<{ userId: number; hash: string; key: string; size: number }>;
}

// 两个排除谓词的单一形状来源：候选池排除与排除量统计共用，列名漂移只改这里
const ledgerRefExists = Prisma.sql`EXISTS (SELECT 1 FROM file_refs fr WHERE fr.user_id = fo.user_id AND fr.hash = fo.hash)`;
const agentRefExists = Prisma.sql`EXISTS (SELECT 1 FROM agent_messages am WHERE am.ref_images LIKE '%' || fo.hash || '%')`;

/** 候选查询的行投影（raw SQL 直取，字段为数据库列名映射后的最小集） */
interface GcCandidateRow {
  user_id: number;
  hash: string;
  size: bigint;
  ext: string;
}

/** 排除量统计行（COUNT FILTER 聚合，与候选查询同一 WHERE 前置条件） */
interface GcExcludedCounts {
  unlocatable: bigint;
  ledger_protected: bigint;
  agent_protected: bigint;
}

interface GcLockedRow {
  ref_count: number;
  updated_at: Date;
}

interface GcRefCheck {
  ledger_ref: boolean;
  agent_ref: boolean;
}

/** 对象删除在事务内执行（S3 delete 可能附带派生枚举），放宽交互式事务默认 5s 超时 */
const GC_TX_TIMEOUT_MS = 60_000;

export async function runStorageGc(): Promise<StorageGcReport> {
  const dryRun = getSetting("storage.gc_dry_run");
  const cutoff = new Date(Date.now() - hoursToMs(getSetting("storage.gc_grace_hours")));

  // 候选池在 SQL 层即排除三类不可回收行（账本保护 / Agent 引用 / 扩展名缺失），
  // 永久保护行不占批名额；FIFO（updatedAt 升序）批上限下的消化进度真正有保证。
  // hash 是库内 64 位十六进制列，参数化拼接仅命中原样值，无注入面。
  const rows = await prisma.$queryRaw<GcCandidateRow[]>(Prisma.sql`
    SELECT fo.user_id, fo.hash, fo.size, fo.ext
    FROM file_objects fo
    WHERE fo.ref_count <= 0
      AND fo.updated_at < ${cutoff}
      AND fo.ext LIKE '.%'
      AND NOT ${ledgerRefExists}
      AND NOT ${agentRefExists}
    ORDER BY fo.updated_at ASC
    LIMIT ${getSetting("storage.gc_batch_size")}
  `);

  // 排除量上报：同 WHERE 前置条件对全部候选统计（非仅本批），保持可观测性
  const [counts] = await prisma.$queryRaw<GcExcludedCounts[]>(Prisma.sql`
    SELECT
      COUNT(*) FILTER (WHERE fo.ext NOT LIKE '.%') AS unlocatable,
      COUNT(*) FILTER (WHERE fo.ext LIKE '.%' AND ${ledgerRefExists}) AS ledger_protected,
      COUNT(*) FILTER (WHERE fo.ext LIKE '.%' AND NOT ${ledgerRefExists} AND ${agentRefExists}) AS agent_protected
    FROM file_objects fo
    WHERE fo.ref_count <= 0 AND fo.updated_at < ${cutoff}
  `);

  const report: StorageGcReport = {
    dryRun,
    scannedAt: new Date().toISOString(),
    candidates: rows.length,
    ledgerProtected: Number(counts?.ledger_protected ?? 0),
    agentProtected: Number(counts?.agent_protected ?? 0),
    unlocatable: Number(counts?.unlocatable ?? 0),
    skipped: 0,
    failed: 0,
    reclaimed: [],
  };
  if (rows.length === 0) return report;

  const reclaimable: Array<{ userId: number; hash: string; key: string; size: number }> = rows.map(
    (row) => ({
      userId: row.user_id,
      hash: row.hash,
      key: buildStorageKey(row.user_id, row.hash, row.ext),
      size: Number(row.size),
    }),
  );

  if (report.dryRun) {
    report.reclaimed = reclaimable;
    return report;
  }

  const backend = getStorageBackend();
  for (const item of reclaimable) {
    let deleted = false;
    try {
      // 事务内锁行终检 + 删对象 + 删行：上传预留的 UPDATE 与本事务串行化——
      // 刷新过 updated_at 或引用/账本/Agent 引用于扫描后回来的行在此放弃回收；
      // 对象删除失败抛错回滚（行保留），由本轮 failed 记录并在下一轮重试
      deleted = await prisma.$transaction(
        async (tx) => {
          const locked = await tx.$queryRaw<GcLockedRow[]>(Prisma.sql`
            SELECT fo.ref_count, fo.updated_at
            FROM file_objects fo
            WHERE fo.user_id = ${item.userId} AND fo.hash = ${item.hash}
            FOR UPDATE
          `);
          const fresh = locked[0];
          if (
            !fresh ||
            fresh.ref_count > 0 ||
            new Date(fresh.updated_at).getTime() >= cutoff.getTime()
          ) {
            return false;
          }
          const [refs] = await tx.$queryRaw<GcRefCheck[]>(Prisma.sql`
            SELECT
              ${ledgerRefExists} AS ledger_ref,
              ${agentRefExists} AS agent_ref
            FROM file_objects fo
            WHERE fo.user_id = ${item.userId} AND fo.hash = ${item.hash}
          `);
          if (refs?.ledger_ref || refs?.agent_ref) return false;
          await backend.delete(item.key);
          await tx.fileObject.delete({
            where: { userId_hash: { userId: item.userId, hash: item.hash } },
          });
          return true;
        },
        { timeout: GC_TX_TIMEOUT_MS },
      );
    } catch (err: unknown) {
      report.failed += 1;
      logEvent("gc", {
        stage: "reclaim_failed",
        key: item.key,
        error: err instanceof Error ? err.message : String(err),
        level: "warn",
      });
      continue;
    }

    if (!deleted) {
      report.skipped += 1;
      continue;
    }
    report.reclaimed.push(item);

    // 源对象删除后同步回收登记产物：`_renditions` 不是内容键，StorageBackend.delete
    // 的派生枚举不会覆盖它（specs/media/media-rendition-pipeline.md 3.6）。对象删除失败
    // 的行保留在登记表，由存储审计处置；GC 不因附属产物失败而回滚源删除。
    try {
      const renditions = await deleteRenditionsForSource(item.key);
      if (renditions.kept > 0) {
        logEvent("gc", {
          stage: "rendition_reclaim_partial",
          key: item.key,
          deleted: renditions.deleted,
          kept: renditions.kept,
          level: "warn",
        });
      }
    } catch (err: unknown) {
      logEvent("gc", {
        stage: "rendition_reclaim_failed",
        key: item.key,
        error: err instanceof Error ? err.message : String(err),
        level: "warn",
      });
    }
    // backend.delete 会吞掉句柄占用类失败：文件若仍在，只是留下一个
    // 无账本行的孤儿磁盘文件，不影响任何引用，记录留痕即可
    const stat = await backend.stat(item.key).catch(() => null);
    if (stat) {
      logEvent("gc", { stage: "file_still_present", key: item.key });
    }
  }

  return report;
}

let timer: ReturnType<typeof setInterval> | null = null;
let intervalMsActive: number | null = null;
let running = false;

/** GC 单周期结果：四阶段各自的报告与错误（阶段吞错不改判对方成败，调用方据此处置） */
export interface GcCycleResult {
  /** 引用回收报告；阶段抛错为 null */
  gc: StorageGcReport | null;
  gcError: string | null;
  /** staging 清扫回收数；阶段抛错为 null */
  swept: number | null;
  sweepError: string | null;
  /** 派生清扫回收数（`_cache` / `_posters` 统一 TTL，specs/storage/derived-deletion-linkage.md 规则 4）；阶段抛错为 null */
  derivedSwept: number | null;
  derivedSweepError: string | null;
  /** 启动探测残留清扫回收数（_probe/ 固定 24h，specs/storage/storage-provider-portability.md 规则 3.2） */
  probeSwept: number | null;
  probeSweepError: string | null;
}

/**
 * GC 单周期：引用回收 + staging 按龄清扫 + 派生按龄清扫 + 探测残留清扫，四阶段独立成败。
 * 进程内定时 tick 与 storage:gc 手动触发共用同一实现（护栏口径单一来源），
 * 结果返回给调用方各按需消费（tick 落日志，CLI 置退出码）。
 */
export interface StorageGcLastRun {
  completedAt: string;
  result: GcResult;
}

/** 最近一次 GC 周期结果（进程内状态；重启后为 null，由健康页显示未知） */
let lastRun: StorageGcLastRun | null = null;

export function getStorageGcLastRun(): StorageGcLastRun | null {
  return lastRun ? { ...lastRun } : null;
}

export async function runGcCycle(): Promise<GcCycleResult> {
  let gc: StorageGcReport | null = null;
  let gcError: string | null = null;
  let swept: number | null = null;
  let sweepError: string | null = null;
  let derivedSwept: number | null = null;
  let derivedSweepError: string | null = null;
  let probeSwept: number | null = null;
  let probeSweepError: string | null = null;
  try {
    gc = await runStorageGc();
    logEvent("gc", {
      stage: "done",
      dryRun: gc.dryRun,
      candidates: gc.candidates,
      ledgerProtected: gc.ledgerProtected,
      agentProtected: gc.agentProtected,
      unlocatable: gc.unlocatable,
      skipped: gc.skipped,
      failed: gc.failed,
      reclaimed: gc.reclaimed.length,
    });
  } catch (err) {
    gcError = String(err);
    logEvent("gc", { stage: "failed", error: gcError });
  }
  // staging 清扫与孤儿回收同一节奏但独立成败：一方失败不拖累另一方
  try {
    swept = await sweepStagingObjects();
    logEvent("gc", { stage: "staging_swept", swept, dryRun: getSetting("storage.gc_dry_run") });
  } catch (err) {
    sweepError = String(err);
    logEvent("gc", { stage: "staging_sweep_failed", error: sweepError });
  }
  // 派生按龄清扫（`_cache` / `_posters` 统一 TTL）：同一节奏独立成败，specs/storage/derived-deletion-linkage.md 规则 4
  try {
    derivedSwept = await sweepStaleDerivedObjects();
    logEvent("gc", { stage: "derived_swept", swept: derivedSwept, dryRun: getSetting("storage.gc_dry_run") });
  } catch (err) {
    derivedSweepError = String(err);
    logEvent("gc", { stage: "derived_sweep_failed", error: derivedSweepError });
  }
  // 探测对象删除是尽力而为，残留只能靠本阶段回收（不在可读键域，引用回收看不到）
  try {
    probeSwept = await sweepStaleProbeObjects();
    logEvent("gc", { stage: "probe_swept", swept: probeSwept, dryRun: getSetting("storage.gc_dry_run") });
  } catch (err) {
    probeSweepError = String(err);
    logEvent("gc", { stage: "probe_sweep_failed", error: probeSweepError });
  }
  // 指标口径覆盖四个阶段：某一阶段持续失败若仍记 ok，按指标告警会完全漏报
  // （失败只落在日志里，而日志不聚合）。`partial` 是可告警的终态。
  const failures = [gcError, sweepError, derivedSweepError, probeSweepError]
    .filter((error) => error !== null).length;
  const result: GcResult = failures === 0 ? "ok" : failures === 4 ? "failed" : "partial";
  // 回收字节只计真正删除的部分（试运行不计，因为没有真的删除）
  const reclaimedBytes = gc && !gc.dryRun
    ? gc.reclaimed.reduce((sum, item) => sum + item.size, 0)
    : 0;
  metrics.storageGcRun(result, reclaimedBytes);
  lastRun = { completedAt: new Date().toISOString(), result };

  return { gc, gcError, swept, sweepError, derivedSwept, derivedSweepError, probeSwept, probeSweepError };
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  // latch 释放不依赖任何内部日志调用不抛错：整个 tick 体由 finally 兜底
  try {
    await runGcCycle();
  } finally {
    running = false;
  }
}

/** 启动 GC 循环（幂等）：延迟首跑 + 按 storage.gc_interval_seconds 周期执行 */
export function startStorageGc(): void {
  if (timer) return;
  const intervalMs = secondsToMs(getSetting("storage.gc_interval_seconds"));
  const startupDelayMs = secondsToMs(getSetting("storage.gc_startup_delay_seconds"));
  timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
  intervalMsActive = intervalMs;
  const first = setTimeout(() => void tick(), startupDelayMs);
  first.unref?.();
  logEvent("gc", { stage: "scheduled", intervalMs, startupDelayMs });
}

/**
 * 热更新 storage.gc_interval_seconds：周期变化时重排 interval 定时器。
 * 启动首跑延迟（storage.gc_startup_delay_seconds）仅启动时生效，不在此调整。
 */
export function rescheduleStorageGc(): void {
  if (!timer) return;
  const nextMs = secondsToMs(getSetting("storage.gc_interval_seconds"));
  if (nextMs === intervalMsActive) return;
  clearInterval(timer);
  timer = setInterval(() => void tick(), nextMs);
  timer.unref?.();
  intervalMsActive = nextMs;
  logEvent("gc", { stage: "rescheduled", intervalMs: nextMs });
}
