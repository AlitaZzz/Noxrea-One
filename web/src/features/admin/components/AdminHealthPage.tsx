"use client";

import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretDownOutlined,
  CheckOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import {
  formatClockSkewSeconds,
  formatCount,
  formatIsoDateTime,
  formatLatencyMs,
  formatNullableBytes,
  formatPercentValue,
  formatRatioPercent,
} from "../format";
import type {
  AdminHealthDatabase,
  AdminHealthHost,
  AdminHealthMediaPool,
  AdminHealthProcessing,
  AdminHealthQueueBreakdown,
  AdminHealthRedis,
  AdminHealthResponse,
  AdminHealthStorage,
  AdminHealthStorageGc,
  AdminStorageGcResult,
} from "../types";
import { AdminErrorState } from "./AdminErrorState";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRefreshButton } from "./AdminRefreshButton";
import { AdminStaleAlert } from "./AdminStaleAlert";

const HEALTH_QUERY_KEY = ["admin", "health"] as const;
const AUTO_REFRESH_INTERVAL_MS = 15_000;

type CoreCheckKey = "database" | "redis" | "storage";

const CORE_CHECK_CELLS: ReadonlyArray<{ key: CoreCheckKey; latencyKey?: "databaseMs" | "redisMs" }> = [
  { key: "database", latencyKey: "databaseMs" },
  { key: "redis", latencyKey: "redisMs" },
  { key: "storage" },
];

const QUEUE_STATUSES = ["waiting", "active", "delayed", "failed", "completed"] as const;

function formatNullableCount(value: number | null): string {
  return value === null ? "—" : formatCount(value);
}

function formatUptime(seconds: number | null, t: TFunction): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  if (days > 0) return t("admin.health.uptime.daysHours", { days, hours });
  if (hours > 0) return t("admin.health.uptime.hoursMinutes", { hours, minutes });
  if (minutes > 0) return t("admin.health.uptime.minutes", { minutes });
  return t("admin.health.uptime.seconds", { seconds: total });
}

function formatProbeBool(
  value: boolean | null,
  t: TFunction,
  trueKey: string,
  falseKey: string,
): string {
  if (value === null) return "—";
  return t(value ? trueKey : falseKey);
}

function gcResultLabel(result: AdminStorageGcResult | null, t: TFunction): string | null {
  if (result === null) return null;
  const key =
    result === "ok"
      ? "admin.health.processing.gcResultOk"
      : result === "partial"
        ? "admin.health.processing.gcResultPartial"
        : "admin.health.processing.gcResultFailed";
  return t(key);
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        ok
          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
          : "bg-destructive/10 text-destructive",
      )}
    >
      {ok ? (
        <CheckOutlined className="size-3.5" />
      ) : (
        <ExclamationCircleOutlined className="size-3.5" />
      )}
      <span>{label}</span>
    </span>
  );
}

function StatItem({
  label,
  value,
  sub,
  mono,
}: {
  label: string;
  value: string;
  sub?: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 text-sm font-medium break-words tabular-nums",
          mono && "font-mono text-[13px]",
        )}
      >
        {value}
      </dd>
      {sub ? (
        <div className="mt-0.5 text-[11.5px] leading-snug break-words text-muted-foreground">
          {sub}
        </div>
      ) : null}
    </div>
  );
}

function HealthCard({
  title,
  desc,
  status,
  children,
}: {
  title: string;
  desc?: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          {desc ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{desc}</p> : null}
        </div>
        {status ? <div className="flex flex-wrap items-center gap-2">{status}</div> : null}
      </div>
      <div className="p-5">{children}</div>
    </Card>
  );
}

function CheckCell({
  checkKey,
  ok,
  latencyMs,
}: {
  checkKey: CoreCheckKey;
  ok: boolean;
  latencyMs?: number | null;
}) {
  const { t } = useTranslation();
  const base = `admin.health.checks.${checkKey}`;

  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", ok ? "bg-emerald-500" : "bg-destructive")}
        />
        <span className="min-w-0">{t(`${base}.label`)}</span>
      </div>
      <div
        className={cn(
          "mt-1.5 flex items-center gap-1.5 text-sm font-semibold",
          !ok && "text-destructive",
        )}
      >
        {ok ? (
          <CheckOutlined className="size-3.5" />
        ) : (
          <ExclamationCircleOutlined className="size-3.5" />
        )}
        <span>{t(`${base}.${ok ? "ok" : "fail"}`)}</span>
      </div>
      {latencyMs !== undefined ? (
        <div className="mt-0.5 text-[11.5px] text-muted-foreground tabular-nums">
          {t("admin.health.checks.latency", { latency: formatLatencyMs(latencyMs) })}
        </div>
      ) : null}
      <div className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
        {t(`${base}.sub`)}
      </div>
    </div>
  );
}

function MetricTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="min-w-0 gap-0 py-0 shadow-none">
      <div className="flex min-h-[108px] flex-col gap-1.5 p-4">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <div className="text-2xl leading-tight font-semibold tracking-tight tabular-nums">{value}</div>
        {sub ? <div className="mt-auto text-xs leading-snug text-muted-foreground">{sub}</div> : null}
      </div>
    </Card>
  );
}

function HealthSkeleton() {
  return (
    <>
      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-center gap-3.5">
            <Skeleton className="size-11 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-64" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 border-t pt-4 sm:grid-cols-3">
            {CORE_CHECK_CELLS.map((cell) => (
              <div key={cell.key} className="flex flex-col gap-1.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-3 w-32" />
              </div>
            ))}
          </div>
        </div>
      </Card>
      <div className="mt-5 mb-3">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="mt-1.5 h-3 w-52" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Card key={index} className="min-w-0 gap-0 py-0 shadow-none">
            <div className="flex min-h-[108px] flex-col gap-2 p-4">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-7 w-28" />
              <Skeleton className="mt-auto h-3 w-40" />
            </div>
          </Card>
        ))}
      </div>
      <div className="mt-4 flex flex-col gap-4">
        <Card className="min-w-0 gap-0 py-0 shadow-none">
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-64" />
            <div className="grid grid-cols-2 gap-4 pt-2 sm:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          </div>
        </Card>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {[0, 1].map((index) => (
            <Card key={index} className="min-w-0 gap-0 py-0 shadow-none">
              <div className="flex flex-col gap-3 p-5">
                <Skeleton className="h-4 w-24" />
                <div className="grid grid-cols-2 gap-4 pt-2">
                  {[0, 1, 2, 3, 4, 5].map((item) => (
                    <Skeleton key={item} className="h-10 w-full" />
                  ))}
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </>
  );
}

function DiskContent({ storage }: { storage: AdminHealthStorage }) {
  const { t } = useTranslation();

  if (storage.backend !== "local") {
    const messageKey =
      storage.backend === "s3"
        ? "admin.health.process.diskS3"
        : "admin.health.process.backendUnavailable";
    return <p className="mt-2 text-sm text-muted-foreground">{t(messageKey)}</p>;
  }

  if (!storage.disk) {
    return (
      <p className="mt-2 text-sm text-muted-foreground">{t("admin.health.process.diskUnavailable")}</p>
    );
  }

  const disk = storage.disk;
  const usage =
    disk.usagePercent === null ? 0 : Math.min(100, Math.max(0, disk.usagePercent));

  return (
    <div className="mt-2.5">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <StatItem label={t("admin.health.process.diskTotal")} value={formatNullableBytes(disk.totalBytes)} />
        <StatItem label={t("admin.health.process.diskUsed")} value={formatNullableBytes(disk.usedBytes)} />
        <StatItem
          label={t("admin.health.process.diskAvailable")}
          value={formatNullableBytes(disk.availableBytes)}
        />
        <StatItem
          label={t("admin.health.process.diskUsage")}
          value={formatPercentValue(disk.usagePercent, 1)}
        />
      </dl>
      {disk.usagePercent !== null ? (
        <Progress value={usage} className="mt-3 h-1.5" />
      ) : null}
    </div>
  );
}

function ProcessCard({
  process: proc,
  host,
  storage,
}: {
  process: AdminHealthResponse["process"];
  host: AdminHealthHost;
  storage: AdminHealthStorage;
}) {
  const { t } = useTranslation();

  return (
    <HealthCard title={t("admin.health.process.title")} desc={t("admin.health.process.desc")}>
      <div className="flex flex-col gap-5">
        <div>
          <h3 className="text-xs font-medium text-muted-foreground">
            {t("admin.health.process.instance")}
          </h3>
          <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
            <StatItem label={t("admin.health.process.hostname")} value={host.hostname || "—"} />
            <StatItem label={t("admin.health.process.pid")} value={formatCount(host.pid)} />
            <StatItem
              label={t("admin.health.process.platform")}
              value={`${host.platform} / ${host.arch}`}
            />
            <StatItem label={t("admin.health.process.nodeVersion")} value={proc.nodeVersion} />
            <StatItem
              label={t("admin.health.process.uptime")}
              value={formatUptime(proc.uptimeSeconds, t)}
            />
            <StatItem
              label={t("admin.health.process.startedAt")}
              value={formatIsoDateTime(proc.startedAt)}
            />
          </dl>
        </div>

        <div className="border-t pt-4">
          <h3 className="text-xs font-medium text-muted-foreground">
            {t("admin.health.process.cpuMemory")}
          </h3>
          <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <StatItem
              label={t("admin.health.process.cpuCount")}
              value={host.cpuCount > 0 ? formatCount(host.cpuCount) : "—"}
            />
            <StatItem
              label={t("admin.health.process.cpuUsage")}
              value={formatPercentValue(host.cpuPercent, 1)}
              sub={t("admin.health.process.cpuUsageSub")}
            />
            <StatItem
              label={t("admin.health.process.loadAverage")}
              value={
                host.loadAverage
                  ? host.loadAverage.map((value) => value.toFixed(2)).join(" / ")
                  : t("admin.health.process.unavailable")
              }
              sub={
                host.loadAverage
                  ? t("admin.health.process.loadAverageSub")
                  : t("admin.health.process.loadUnsupported")
              }
            />
          </dl>

          <div className="mt-4 grid gap-4 border-t border-dashed pt-4 sm:grid-cols-2">
            <div>
              <h4 className="text-xs text-muted-foreground">
                {t("admin.health.process.processMemory")}
              </h4>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3">
                <StatItem
                  label={t("admin.health.process.rss")}
                  value={formatNullableBytes(proc.rssBytes)}
                />
                <StatItem
                  label={t("admin.health.process.heap")}
                  value={`${formatNullableBytes(host.heapUsedBytes)} / ${formatNullableBytes(host.heapTotalBytes)}`}
                />
                <StatItem
                  label={t("admin.health.process.external")}
                  value={formatNullableBytes(host.externalBytes)}
                />
              </dl>
            </div>
            <div>
              <h4 className="text-xs text-muted-foreground">
                {t("admin.health.process.hostMemory")}
              </h4>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3">
                <StatItem
                  label={t("admin.health.process.hostMemoryTotal")}
                  value={formatNullableBytes(host.memoryTotalBytes)}
                />
                <StatItem
                  label={t("admin.health.process.hostMemoryAvailable")}
                  value={formatNullableBytes(host.memoryAvailableBytes)}
                />
              </dl>
            </div>
          </div>
        </div>

        <div className="border-t pt-4">
          <h3 className="text-xs font-medium text-muted-foreground">
            {t("admin.health.process.dataDisk")}
          </h3>
          {storage.backend === "local" ? (
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              {t("admin.health.process.dataDiskDesc")}
            </p>
          ) : null}
          <DiskContent storage={storage} />
        </div>
      </div>
    </HealthCard>
  );
}

function DatabaseCard({
  checks,
  latencies,
  database: db,
}: {
  checks: AdminHealthResponse["checks"];
  latencies: AdminHealthResponse["latencies"];
  database: AdminHealthDatabase;
}) {
  const { t } = useTranslation();

  return (
    <HealthCard
      title={t("admin.health.database.title")}
      desc={t("admin.health.database.desc")}
      status={
        <>
          <StatusPill
            ok={checks.database}
            label={t(`admin.health.checks.database.${checks.database ? "ok" : "fail"}`)}
          />
          <span className="text-xs text-muted-foreground tabular-nums">
            {t("admin.health.database.latency", {
              latency: formatLatencyMs(latencies.databaseMs),
            })}
          </span>
        </>
      }
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 2xl:grid-cols-3">
        <StatItem label={t("admin.health.database.version")} value={db.version ?? "—"} />
        <StatItem label={t("admin.health.database.size")} value={formatNullableBytes(db.sizeBytes)} />
        <StatItem
          label={t("admin.health.database.poolMax")}
          value={formatNullableCount(db.poolMax)}
          sub={t("admin.health.database.poolMaxSub")}
        />
        <StatItem
          label={t("admin.health.database.connectionsTotal")}
          value={formatNullableCount(db.connectionsTotal)}
          sub={t("admin.health.database.connectionsTotalSub")}
        />
        <StatItem
          label={t("admin.health.database.connectionsActive")}
          value={formatNullableCount(db.connectionsActive)}
        />
        <StatItem
          label={t("admin.health.database.connectionsIdle")}
          value={formatNullableCount(db.connectionsIdle)}
        />
        <StatItem
          label={t("admin.health.database.connectionsIdleInTransaction")}
          value={formatNullableCount(db.connectionsIdleInTransaction)}
        />
        <StatItem
          label={t("admin.health.database.transactions")}
          value={formatNullableCount(db.transactions)}
        />
        <StatItem
          label={t("admin.health.database.rollbacks")}
          value={formatNullableCount(db.rollbacks)}
        />
        <StatItem
          label={t("admin.health.database.deadlocks")}
          value={formatNullableCount(db.deadlocks)}
        />
      </dl>
    </HealthCard>
  );
}

function RedisCard({
  checks,
  latencies,
  redis,
}: {
  checks: AdminHealthResponse["checks"];
  latencies: AdminHealthResponse["latencies"];
  redis: AdminHealthRedis;
}) {
  const { t } = useTranslation();

  return (
    <HealthCard
      title={t("admin.health.redis.title")}
      desc={t("admin.health.redis.desc")}
      status={
        <>
          <StatusPill
            ok={checks.redis}
            label={t(`admin.health.checks.redis.${checks.redis ? "ok" : "fail"}`)}
          />
          <span className="text-xs text-muted-foreground tabular-nums">
            {t("admin.health.redis.latency", { latency: formatLatencyMs(latencies.redisMs) })}
          </span>
        </>
      }
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 2xl:grid-cols-3">
        <StatItem label={t("admin.health.redis.version")} value={redis.version ?? "—"} />
        <StatItem
          label={t("admin.health.redis.uptime")}
          value={formatUptime(redis.uptimeSeconds, t)}
        />
        <StatItem
          label={t("admin.health.redis.usedMemory")}
          value={formatNullableBytes(redis.usedMemoryBytes)}
        />
        <StatItem
          label={t("admin.health.redis.peakMemory")}
          value={formatNullableBytes(redis.peakMemoryBytes)}
        />
        <StatItem
          label={t("admin.health.redis.maxMemory")}
          value={formatNullableBytes(redis.maxMemoryBytes)}
        />
        <StatItem
          label={t("admin.health.redis.maxMemoryPolicy")}
          value={redis.maxMemoryPolicy ?? "—"}
        />
        <StatItem
          label={t("admin.health.redis.connectedClients")}
          value={formatNullableCount(redis.connectedClients)}
        />
        <StatItem
          label={t("admin.health.redis.blockedClients")}
          value={formatNullableCount(redis.blockedClients)}
        />
        <StatItem label={t("admin.health.redis.keys")} value={formatNullableCount(redis.keys)} />
        <StatItem
          label={t("admin.health.redis.opsPerSecond")}
          value={formatNullableCount(redis.opsPerSecond)}
        />
        <StatItem
          label={t("admin.health.redis.hitRate")}
          value={formatRatioPercent(redis.hitRate)}
        />
        <StatItem
          label={t("admin.health.redis.expiredKeys")}
          value={formatNullableCount(redis.expiredKeys)}
        />
        <StatItem
          label={t("admin.health.redis.evictedKeys")}
          value={formatNullableCount(redis.evictedKeys)}
        />
      </dl>
    </HealthCard>
  );
}

function QueueBlock({
  title,
  workerLabel,
  workerOk,
  counts,
}: {
  title: string;
  workerLabel: string;
  workerOk: boolean;
  counts: AdminHealthQueueBreakdown | null;
}) {
  const { t } = useTranslation();

  return (
    <div className="min-w-0 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{workerLabel}</span>
          <StatusPill
            ok={workerOk}
            label={t(`admin.health.checks.worker.${workerOk ? "ok" : "fail"}`)}
          />
          <Badge variant="outline">{t("admin.health.processing.reportOnly")}</Badge>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 xl:grid-cols-5">
        {QUEUE_STATUSES.map((status) => (
          <StatItem
            key={status}
            label={t(`admin.health.processing.${status}`)}
            value={counts === null ? "—" : formatNullableCount(counts[status])}
          />
        ))}
      </dl>
      {counts === null ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("admin.health.processing.queueUnavailable")}
        </p>
      ) : null}
    </div>
  );
}

function MediaPools({
  pools,
  rejectedTotal,
}: {
  pools: AdminHealthMediaPool[];
  rejectedTotal: number | null;
}) {
  const { t } = useTranslation();

  return (
    <div className="border-t pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-medium">{t("admin.health.processing.mediaPools")}</h3>
        <span className="text-xs text-muted-foreground">
          {t("admin.health.processing.poolActiveCapacity")}
        </span>
      </div>
      {pools.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("admin.health.process.unavailable")}
        </p>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {pools.map((pool) => {
            const ratio =
              pool.capacity > 0
                ? Math.min(100, Math.max(0, (pool.active / pool.capacity) * 100))
                : 0;
            return (
              <div key={pool.pool} className="min-w-0 rounded-lg border px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs">
                    {t(`admin.health.processing.poolName.${pool.pool}`)}
                  </span>
                  <span className="text-xs font-medium tabular-nums">
                    {formatCount(pool.active)} / {formatCount(pool.capacity)}
                  </span>
                </div>
                <Progress value={ratio} className="mt-2 h-1.5" />
                <div className="mt-1.5 text-[11.5px] text-muted-foreground tabular-nums">
                  {t("admin.health.processing.poolPending")}: {formatCount(pool.pending)}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <StatItem
          label={t("admin.health.processing.mediaRejected")}
          value={formatNullableCount(rejectedTotal)}
          sub={t("admin.health.processing.inProcessCumulative")}
        />
      </dl>
    </div>
  );
}

function StorageGcBlock({ gc }: { gc: AdminHealthStorageGc }) {
  const { t } = useTranslation();
  const resultLabel = gcResultLabel(gc.lastResult, t);
  const lastRun =
    gc.lastRunAt && resultLabel
      ? `${formatIsoDateTime(gc.lastRunAt)} · ${resultLabel}`
      : t("admin.health.processing.gcLastRunUnknown");

  return (
    <div className="border-t pt-4">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-sm font-medium">{t("admin.health.processing.storageGc")}</h3>
        <span className="text-xs text-muted-foreground">
          {t("admin.health.processing.inProcessCumulative")}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-5">
        <StatItem label={t("admin.health.processing.gcRunsOk")} value={formatCount(gc.runsOk)} />
        <StatItem
          label={t("admin.health.processing.gcRunsPartial")}
          value={formatCount(gc.runsPartial)}
        />
        <StatItem
          label={t("admin.health.processing.gcRunsFailed")}
          value={formatCount(gc.runsFailed)}
        />
        <StatItem
          label={t("admin.health.processing.gcReclaimed")}
          value={formatNullableBytes(gc.reclaimedBytes)}
        />
        <StatItem label={t("admin.health.processing.gcLastRun")} value={lastRun} />
      </dl>
    </div>
  );
}

function ProcessingCard({
  checks,
  processing,
}: {
  checks: AdminHealthResponse["checks"];
  processing: AdminHealthProcessing;
}) {
  const { t } = useTranslation();

  return (
    <HealthCard title={t("admin.health.processing.title")} desc={t("admin.health.processing.desc")}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <QueueBlock
            title={t("admin.health.processing.taskQueue")}
            workerLabel={t("admin.health.processing.worker")}
            workerOk={checks.worker}
            counts={processing.taskQueue}
          />
          <QueueBlock
            title={t("admin.health.processing.mediaQueue")}
            workerLabel={t("admin.health.processing.mediaWorker")}
            workerOk={checks.mediaWorker}
            counts={processing.mediaQueue}
          />
        </div>
        <MediaPools
          pools={processing.mediaPools}
          rejectedTotal={processing.mediaRejectedTotal}
        />
        <StorageGcBlock gc={processing.storageGc} />
      </div>
    </HealthCard>
  );
}

function StorageCard({ data }: { data: AdminHealthResponse }) {
  const { t } = useTranslation();
  const { storage, storageProbe: probe } = data;
  const backendLabel =
    storage.backend === "local"
      ? t("admin.health.storage.backendLocal")
      : storage.backend === "s3"
        ? t("admin.health.storage.backendS3")
        : "—";
  const probeValue =
    probe.ok === null
      ? "—"
      : t(probe.ok ? "admin.health.storage.probePassed" : "admin.health.storage.probeFailed");

  return (
    <HealthCard title={t("admin.health.storage.title")} desc={t("admin.health.storage.desc")}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 2xl:grid-cols-6">
        <StatItem label={t("admin.health.storage.backend")} value={backendLabel} />
        <StatItem
          label={t("admin.health.storage.probeStatus")}
          value={probeValue}
          sub={probe.ok === null ? t("admin.health.storage.probeAbsent") : undefined}
        />
        <StatItem label={t("admin.health.storage.addressing")} value={probe.addressing ?? "—"} />
        <StatItem
          label={t("admin.health.storage.responseOverrides")}
          value={formatProbeBool(
            probe.responseOverrides,
            t,
            "admin.health.storage.supported",
            "admin.health.storage.unsupported",
          )}
        />
        <StatItem
          label={t("admin.health.storage.browserCors")}
          value={formatProbeBool(
            probe.browserCors,
            t,
            "admin.health.storage.allowed",
            "admin.health.storage.notAllowed",
          )}
        />
        <StatItem
          label={t("admin.health.storage.clockSkew")}
          value={
            probe.clockSkewSeconds === null
              ? "—"
              : `${formatClockSkewSeconds(probe.clockSkewSeconds)} s`
          }
          sub={
            probe.clockSkewSeconds === null
              ? t("admin.health.storage.probeAbsent")
              : undefined
          }
        />
      </dl>
    </HealthCard>
  );
}

function MonitoringDisclosure() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <Card className="mt-4 min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            className="h-auto w-full justify-between gap-3 rounded-none px-5 py-4 text-left font-normal whitespace-normal hover:bg-muted/40"
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">{t("admin.health.monitoring.title")}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {t("admin.health.monitoring.summary")}
              </span>
            </span>
            <CaretDownOutlined
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="flex flex-col gap-2 border-t px-5 py-4 text-xs leading-relaxed text-muted-foreground">
            <p>{t("admin.health.monitoring.purpose")}</p>
            <p>{t("admin.health.monitoring.independent")}</p>
            <p>{t("admin.health.monitoring.enable")}</p>
            <p>{t("admin.health.monitoring.network")}</p>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

function HealthBody({ data }: { data: AdminHealthResponse }) {
  const { t } = useTranslation();
  const { ready, checks, latencies, process: proc, storageProbe: probe } = data;
  const corePassed = Number(checks.database) + Number(checks.redis) + Number(checks.storage);

  const queueSub =
    checks.queueDepth === null
      ? t("admin.health.overview.redisUnavailable")
      : t("admin.health.overview.queueDepthSub");
  const mediaQueueSub =
    checks.mediaQueueDepth === null
      ? t("admin.health.overview.redisUnavailable")
      : t("admin.health.overview.mediaQueueDepthSub");

  return (
    <>
      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        <div className="flex flex-wrap items-center gap-3.5 px-5 py-4">
          <span
            className={cn(
              "flex size-11 shrink-0 items-center justify-center rounded-full",
              ready
                ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                : "bg-destructive/10 text-destructive",
            )}
          >
            {ready ? (
              <CheckOutlined className="size-5" />
            ) : (
              <ExclamationCircleOutlined className="size-5" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base leading-snug font-semibold">
              {t(ready ? "admin.health.hero.ready" : "admin.health.hero.notReady")}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("admin.health.hero.summary", { time: formatIsoDateTime(data.generatedAt) })}
            </p>
          </div>
          <span
            className={cn(
              "inline-flex items-center rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap",
              ready
                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                : "bg-destructive/10 text-destructive",
            )}
          >
            {t("admin.health.hero.badge", { passed: corePassed })}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-x-5 gap-y-4 border-t px-5 py-4 sm:grid-cols-3">
          {CORE_CHECK_CELLS.map((cell) => (
            <CheckCell
              key={cell.key}
              checkKey={cell.key}
              ok={checks[cell.key]}
              latencyMs={cell.latencyKey ? latencies[cell.latencyKey] : undefined}
            />
          ))}
        </div>
      </Card>

      <div className="mt-4 flex items-start gap-2 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
        <InfoCircleOutlined className="mt-0.5 size-3.5 shrink-0" />
        <span>{t("admin.health.instanceScope")}</span>
      </div>

      <div className="mt-5 mb-3">
        <h2 className="text-sm font-medium">{t("admin.health.overview.title")}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("admin.health.overview.desc")}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label={t("admin.health.overview.queueDepth")}
          value={checks.queueDepth === null ? "—" : formatCount(checks.queueDepth)}
          sub={queueSub}
        />
        <MetricTile
          label={t("admin.health.overview.mediaQueueDepth")}
          value={checks.mediaQueueDepth === null ? "—" : formatCount(checks.mediaQueueDepth)}
          sub={mediaQueueSub}
        />
        <MetricTile
          label={t("admin.health.overview.clockSkew")}
          value={
            probe.clockSkewSeconds === null
              ? "—"
              : `${formatClockSkewSeconds(probe.clockSkewSeconds)} s`
          }
          sub={
            probe.clockSkewSeconds === null
              ? t("admin.health.overview.clockSkewAbsent")
              : undefined
          }
        />
        <MetricTile
          label={t("admin.health.overview.rss")}
          value={formatNullableBytes(proc.rssBytes)}
          sub={t("admin.health.overview.rssSub", { version: proc.nodeVersion })}
        />
      </div>

      <div className="mt-4 flex flex-col gap-4">
        <ProcessCard process={proc} host={data.host} storage={data.storage} />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <DatabaseCard
            checks={checks}
            latencies={latencies}
            database={data.database}
          />
          <RedisCard checks={checks} latencies={latencies} redis={data.redis} />
        </div>
        <ProcessingCard checks={checks} processing={data.processing} />
        <StorageCard data={data} />
        <MonitoringDisclosure />
      </div>
    </>
  );
}

export function AdminHealthPage() {
  const { t } = useTranslation();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const query = useQuery({
    queryKey: HEALTH_QUERY_KEY,
    queryFn: ({ signal }) => adminApi.getHealth(signal),
    refetchInterval: (current) =>
      autoRefresh && current.state.fetchStatus !== "fetching"
        ? AUTO_REFRESH_INTERVAL_MS
        : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const data = query.data;

  return (
    <div>
      <AdminPageHeader
        title={t("admin.health.title")}
        description={t("admin.health.description")}
        actions={
          <>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none">
              <Switch
                checked={autoRefresh}
                onCheckedChange={setAutoRefresh}
                size="sm"
                aria-label={t("admin.health.autoRefresh")}
              />
              <span>{t("admin.health.autoRefresh")}</span>
            </label>
            <AdminRefreshButton
              label={t("admin.health.refresh")}
              busy={query.isFetching}
              onClick={() => void query.refetch()}
            />
          </>
        }
      />

      {query.isPending ? (
        <HealthSkeleton />
      ) : query.isError && !data ? (
        <AdminErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : data ? (
        <>
          {query.isError ? (
            <AdminStaleAlert
              title={t("admin.health.stale.title")}
              desc={t("admin.health.stale.desc", {
                error: adminErrorMessage(query.error),
                time: formatIsoDateTime(data.generatedAt),
              })}
              retrying={query.isFetching}
              onRetry={() => void query.refetch()}
            />
          ) : null}
          <HealthBody data={data} />
        </>
      ) : null}
    </div>
  );
}
