/**
 * 管理后台概览聚合（specs/platform/admin-console.md 规则 1 / 验收标准）。
 *
 * 全部读数来自真实聚合：用户数 / 新增、任务量与成功率 / 按 UTC 日趋势、存储用量
 * （file_objects SUM）、能力分布（generation_tasks.type）、需要关注项（近 24h 失败任务、
 * 失败媒体产物、GC 试运行开关）、就绪检查摘要（复用 readReadiness）与最近任务。
 * 趋势按 7 / 30 天窗口（含今日），按 generation_tasks(createdAt) 索引范围扫描。
 */
import { Prisma } from "@server/core/database/generated/client";
import { prisma } from "@server/core/database/client";
import { getSetting } from "@server/core/settings";
import { readReadiness, type ReadyChecks } from "@server/services/health/readiness";

import { utcInclusiveRangeStart } from "./time";

export type OverviewRangeDays = 7 | 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface OverviewTrendPoint {
  date: string;
  total: number;
  succeeded: number;
  failed: number;
  cancelled: number;
}

export interface AdminOverviewResponse {
  rangeDays: OverviewRangeDays;
  generatedAt: string;
  users: {
    total: number;
    active: number;
    disabled: number;
    newInRange: number;
    newPrevious: number;
  };
  tasks: {
    totalInRange: number;
    previousTotal: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    inFlight: number;
    /** 成功率 = succeeded / (succeeded + failed)，无终态样本时为 null */
    successRate: number | null;
    trend: OverviewTrendPoint[];
  };
  storage: {
    usedBytes: number;
    fileCount: number;
  };
  capability: Array<{ type: string; count: number }>;
  attention: {
    failedTasks24h: number;
    topErrorCode: string | null;
    failedRenditions: number;
    gcDryRun: boolean;
  };
  health: {
    status: "ready" | "not_ready";
    checks: ReadyChecks;
  };
  recentTasks: Array<{
    id: string;
    type: string;
    status: string;
    errorCode: string | null;
    userId: number;
    username: string;
    createdAt: Date;
  }>;
}

interface TrendRow {
  day: string;
  total: number;
  succeeded: number;
  failed: number;
  cancelled: number;
}

interface TopErrorRow {
  errorCode: string;
  count: number;
}

function utcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function getAdminOverview(rangeDays: OverviewRangeDays): Promise<AdminOverviewResponse> {
  const now = new Date();
  // 窗口含今日：起始日 = 今日向前 (rangeDays - 1) 天 00:00 UTC
  const rangeStart = utcInclusiveRangeStart(rangeDays, now);
  const previousStart = new Date(rangeStart.getTime() - rangeDays * DAY_MS);
  const since24h = new Date(now.getTime() - DAY_MS);

  const [
    userTotal,
    userActive,
    usersNewInRange,
    usersNewPrevious,
    previousTotal,
    inFlight,
    capabilityRows,
    fileAgg,
    failedTasks24h,
    topErrorRows,
    failedRenditions,
    trendRows,
    recentTaskRows,
    readiness,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { isActive: true } }),
    prisma.user.count({ where: { createdAt: { gte: rangeStart } } }),
    prisma.user.count({ where: { createdAt: { gte: previousStart, lt: rangeStart } } }),
    prisma.generationTask.count({
      where: { createdAt: { gte: previousStart, lt: rangeStart } },
    }),
    prisma.generationTask.count({ where: { status: { in: ["pending", "processing"] } } }),
    prisma.generationTask.groupBy({
      by: ["type"],
      where: { createdAt: { gte: rangeStart } },
      _count: { _all: true },
      orderBy: { _count: { type: "desc" } },
    }),
    prisma.fileObject.aggregate({ _sum: { size: true }, _count: { _all: true } }),
    prisma.generationTask.count({
      where: { status: "failed", createdAt: { gte: since24h } },
    }),
    prisma.$queryRaw<TopErrorRow[]>(Prisma.sql`
      SELECT error_code AS "errorCode", COUNT(*)::int AS count
      FROM generation_tasks
      WHERE status = 'failed' AND created_at >= ${since24h} AND error_code IS NOT NULL
      GROUP BY error_code
      ORDER BY count DESC, error_code ASC
      LIMIT 1
    `),
    prisma.mediaRendition.count({ where: { status: "failed" } }),
    prisma.$queryRaw<TrendRow[]>(Prisma.sql`
      SELECT to_char(created_at, 'YYYY-MM-DD') AS day,
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE status = 'completed')::int AS succeeded,
             COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
             COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
      FROM generation_tasks
      WHERE created_at >= ${rangeStart}
      GROUP BY 1
      ORDER BY 1
    `),
    prisma.generationTask.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5,
      select: {
        id: true,
        type: true,
        status: true,
        errorCode: true,
        createdAt: true,
        user: { select: { id: true, username: true } },
      },
    }),
    readReadiness(),
  ]);

  const byDay = new Map(trendRows.map((row) => [row.day, row]));
  const trend: OverviewTrendPoint[] = [];
  for (let i = 0; i < rangeDays; i += 1) {
    const key = utcDateKey(new Date(rangeStart.getTime() + i * DAY_MS));
    const row = byDay.get(key);
    trend.push({
      date: key,
      total: row?.total ?? 0,
      succeeded: row?.succeeded ?? 0,
      failed: row?.failed ?? 0,
      cancelled: row?.cancelled ?? 0,
    });
  }

  const succeeded = trend.reduce((sum, p) => sum + p.succeeded, 0);
  const failed = trend.reduce((sum, p) => sum + p.failed, 0);
  const cancelled = trend.reduce((sum, p) => sum + p.cancelled, 0);
  const totalInRange = trend.reduce((sum, p) => sum + p.total, 0);
  const terminal = succeeded + failed;

  return {
    rangeDays,
    generatedAt: now.toISOString(),
    users: {
      total: userTotal,
      active: userActive,
      disabled: userTotal - userActive,
      newInRange: usersNewInRange,
      newPrevious: usersNewPrevious,
    },
    tasks: {
      totalInRange,
      previousTotal,
      succeeded,
      failed,
      cancelled,
      inFlight,
      successRate: terminal > 0 ? succeeded / terminal : null,
      trend,
    },
    storage: {
      usedBytes: Number(fileAgg._sum.size ?? 0),
      fileCount: fileAgg._count._all,
    },
    capability: capabilityRows.map((row) => ({ type: row.type, count: row._count._all })),
    attention: {
      failedTasks24h,
      topErrorCode: topErrorRows[0]?.errorCode ?? null,
      failedRenditions,
      gcDryRun: getSetting("storage.gc_dry_run"),
    },
    health: {
      status: readiness.ready ? "ready" : "not_ready",
      checks: readiness.checks,
    },
    recentTasks: recentTaskRows.map((row) => ({
      id: row.id,
      type: row.type,
      status: row.status,
      errorCode: row.errorCode,
      userId: row.user.id,
      username: row.user.username,
      createdAt: row.createdAt,
    })),
  };
}
