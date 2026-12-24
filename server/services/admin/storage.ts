/**
 * 管理后台存储与文件只读快照（specs/platform/admin-console.md 规则 13 / D16）。
 *
 * 全部读数来自真实只读查询：file_objects 总量与 Top 用户聚合、media_renditions 状态
 * 与近期失败、当前运行后端 / 本地磁盘、已保存配置的策略摘要与进程内 GC 状态。
 * 策略摘要读取 system_settings 中的已保存值（而非进程内快照）：重启生效的设置保存后、
 * 重启前运行快照仍是旧值，界面据此提示「配置需重启生效」。
 * 不写审计、不改设置、不触发 GC / 迁移、不签发访问 URL、不返回任何存储凭据。
 */
import {
  ADMIN_RENDITION_STATUSES,
  ADMIN_SETTING_KEYS,
  ADMIN_STORAGE_POLICY_KEYS,
  isAdminRenditionStatus,
  type AdminStorageBackend,
  type AdminStorageGcResult,
  type AdminStorageRenditionCounts,
  type AdminStorageUpstreamRefDelivery,
} from "@leosa/shared/admin";

import { prisma } from "@server/core/database/client";
import { metrics } from "@server/core/metrics";
import { getSetting } from "@server/core/settings";
import {
  SETTING_DEFS,
  type SettingKey,
  type SettingValue,
} from "@server/core/settings/registry";

import {
  readAdminGcLastRun,
  readAdminStorageRuntime,
  type AdminStorageDisk,
} from "./storage-runtime";

const TOP_USERS_LIMIT = 8;
const FAILED_RENDITIONS_LIMIT = 8;

const STORAGE_POLICY_KEYS = ADMIN_STORAGE_POLICY_KEYS satisfies readonly SettingKey[];
type StoragePolicyKey = (typeof STORAGE_POLICY_KEYS)[number];

/**
 * 已保存配置值：行存在且通过注册表校验时按注册表解析；缺行或校验失败
 * （未初始化 / 库中异常值）回退到进程内最近一次有效快照值。
 */
function savedPolicyValue<K extends StoragePolicyKey>(
  saved: ReadonlyMap<string, string>,
  key: K,
): SettingValue<K> {
  const raw = saved.get(key);
  if (raw !== undefined) {
    const parsed = SETTING_DEFS[key].schema.safeParse(raw);
    if (parsed.success) return parsed.data as SettingValue<K>;
  }
  return getSetting(key);
}

export interface AdminStorageTopUser {
  userId: string;
  username: string;
  displayName: string;
  usedBytes: number;
  fileCount: number;
}

export interface AdminStorageFailedRendition {
  id: string;
  sourceKey: string;
  kind: string;
  errorCode: string | null;
  attempts: number;
  updatedAt: Date;
}

export interface AdminStorageRenditions {
  total: number;
  byStatus: AdminStorageRenditionCounts;
  failedRecent: AdminStorageFailedRendition[];
}

export interface AdminStoragePolicy {
  backend: AdminStorageBackend;
  upstreamRefDelivery: AdminStorageUpstreamRefDelivery;
  defaultQuotaMb: number;
  gcDryRun: boolean;
  gcGraceHours: number;
  gcIntervalSeconds: number;
  gcStartupDelaySeconds: number;
  gcBatchSize: number;
  derivedTtlHours: number;
  stagingMaxAgeHours: number;
}

export interface AdminStorageGc {
  lastRunAt: string | null;
  lastResult: AdminStorageGcResult | null;
  runsOk: number;
  runsPartial: number;
  runsFailed: number;
  reclaimedBytes: number;
}

export interface AdminStorageResponse {
  generatedAt: string;
  backend: AdminStorageBackend | null;
  disk: AdminStorageDisk | null;
  totals: {
    usedBytes: number;
    fileCount: number;
  };
  topUsers: AdminStorageTopUser[];
  renditions: AdminStorageRenditions;
  policy: AdminStoragePolicy;
  gc: AdminStorageGc;
}

export async function getAdminStorage(): Promise<AdminStorageResponse> {
  const [
    totalsAgg,
    topUsageRows,
    renditionStatusRows,
    failedRows,
    policyRows,
    runtimeSnapshot,
    runtime,
  ] = await Promise.all([
    prisma.fileObject.aggregate({
      _sum: { size: true },
      _count: { _all: true },
    }),
    prisma.fileObject.groupBy({
      by: ["userId"],
      _sum: { size: true },
      _count: { _all: true },
      orderBy: [{ _sum: { size: "desc" } }, { userId: "asc" }],
      take: TOP_USERS_LIMIT,
    }),
    prisma.mediaRendition.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.mediaRendition.findMany({
      where: { status: "failed" },
      select: {
        id: true,
        sourceKey: true,
        kind: true,
        errorCode: true,
        attempts: true,
        updatedAt: true,
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: FAILED_RENDITIONS_LIMIT,
    }),
    prisma.systemSetting.findMany({
      where: { key: { in: [...STORAGE_POLICY_KEYS] } },
      select: { key: true, value: true },
    }),
    metrics.readRuntimeSnapshot().catch(() => null),
    readAdminStorageRuntime(),
  ]);
  const savedPolicy = new Map(policyRows.map((row) => [row.key, row.value]));

  const topUserIds = topUsageRows.map((row) => row.userId);
  const topUserRows =
    topUserIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: topUserIds } },
          select: { id: true, username: true, displayName: true },
        })
      : [];
  const userById = new Map(topUserRows.map((user) => [user.id, user]));

  const byStatus = Object.fromEntries(
    ADMIN_RENDITION_STATUSES.map((status) => [status, 0]),
  ) as AdminStorageRenditionCounts;
  for (const row of renditionStatusRows) {
    if (isAdminRenditionStatus(row.status)) {
      byStatus[row.status] = row._count._all;
    }
  }
  // 总数取全部状态行（含未知历史状态），已知状态分解仅覆盖注册状态
  const renditionTotal = renditionStatusRows.reduce((sum, row) => sum + row._count._all, 0);

  const lastRun = readAdminGcLastRun();
  const gcCumulative = runtimeSnapshot?.processing.storageGc ?? {
    runsOk: 0,
    runsPartial: 0,
    runsFailed: 0,
    reclaimedBytes: 0,
  };

  return {
    generatedAt: new Date().toISOString(),
    backend: runtime.backend,
    disk: runtime.disk,
    totals: {
      usedBytes: Number(totalsAgg._sum.size ?? 0),
      fileCount: totalsAgg._count._all,
    },
    topUsers: topUsageRows.map((row): AdminStorageTopUser => {
      const user = userById.get(row.userId);
      const fallback = `user-${row.userId}`;
      return {
        userId: row.userId,
        username: user?.username ?? fallback,
        displayName: user?.displayName ?? user?.username ?? fallback,
        usedBytes: Number(row._sum.size ?? 0),
        fileCount: row._count._all,
      };
    }),
    renditions: {
      total: renditionTotal,
      byStatus,
      failedRecent: failedRows.map((row) => ({
        id: row.id,
        sourceKey: row.sourceKey,
        kind: row.kind,
        errorCode: row.errorCode,
        attempts: row.attempts,
        updatedAt: row.updatedAt,
      })),
    },
    policy: {
      backend: savedPolicyValue(savedPolicy, ADMIN_SETTING_KEYS.storageBackend),
      upstreamRefDelivery: savedPolicyValue(
        savedPolicy,
        ADMIN_SETTING_KEYS.storageUpstreamRefDelivery,
      ),
      defaultQuotaMb: savedPolicyValue(savedPolicy, ADMIN_SETTING_KEYS.storageQuotaDefaultMb),
      gcDryRun: savedPolicyValue(savedPolicy, ADMIN_SETTING_KEYS.storageGcDryRun),
      gcGraceHours: savedPolicyValue(savedPolicy, ADMIN_SETTING_KEYS.storageGcGraceHours),
      gcIntervalSeconds: savedPolicyValue(savedPolicy, ADMIN_SETTING_KEYS.storageGcIntervalSeconds),
      gcStartupDelaySeconds: savedPolicyValue(
        savedPolicy,
        ADMIN_SETTING_KEYS.storageGcStartupDelaySeconds,
      ),
      gcBatchSize: savedPolicyValue(savedPolicy, ADMIN_SETTING_KEYS.storageGcBatchSize),
      derivedTtlHours: savedPolicyValue(savedPolicy, ADMIN_SETTING_KEYS.storageDerivedTtlHours),
      stagingMaxAgeHours: savedPolicyValue(
        savedPolicy,
        ADMIN_SETTING_KEYS.storageStagingMaxAgeHours,
      ),
    },
    gc: {
      lastRunAt: lastRun?.completedAt ?? null,
      lastResult: lastRun?.result ?? null,
      runsOk: gcCumulative.runsOk,
      runsPartial: gcCumulative.runsPartial,
      runsFailed: gcCumulative.runsFailed,
      reclaimedBytes: gcCumulative.reclaimedBytes,
    },
  };
}
