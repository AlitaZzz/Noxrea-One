"use client";

import {
  ADMIN_OVERVIEW_DEFAULT_RANGE,
  ADMIN_OVERVIEW_RANGES,
  type AdminOverviewRange,
  adminOverviewRangeQuery,
  isAdminTaskType,
  parseAdminOverviewRange,
} from "@leosa/shared/admin";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CheckOutlined,
  ExclamationCircleOutlined,
  FolderOutlined,
  SpeedOutlined,
  UserOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import {
  computeDelta,
  formatCount,
  formatIsoDateTime,
  formatRatioPercent,
  formatStorageBytes,
  shortTaskId,
} from "../format";
import type { AdminOverviewResponse } from "../types";
import { AdminAlert } from "./AdminAlert";
import { AdminErrorState } from "./AdminErrorState";
import { AdminKpiCard, AdminKpiFoot, AdminKpiFootStat } from "./AdminKpiCard";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRefreshButton } from "./AdminRefreshButton";
import { AdminSectionCard } from "./AdminSectionCard";
import { TaskStatusBadge, TaskTypeBadge } from "./AdminTaskBadges";
import { AdminTrendChart } from "./AdminTrendChart";

type Severity = "ok" | "warn" | "bad";

const SEVERITY_ICON_CLASS: Record<Severity, string> = {
  ok: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  warn: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  bad: "bg-destructive/10 text-destructive",
};

function AttentionItem({
  severity,
  icon,
  title,
  sub,
  action,
}: {
  severity: Severity;
  icon: ReactNode;
  title: string;
  sub: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg px-2 py-2.5 transition-colors hover:bg-accent">
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-lg",
          SEVERITY_ICON_CLASS[severity],
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] leading-snug font-medium">{title}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
      </div>
      {action ? <div className="shrink-0 self-center">{action}</div> : null}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Card key={index} className="min-w-0 gap-0 py-0 shadow-none">
            <div className="flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="size-7 rounded-lg" />
              </div>
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-3.5 w-32" />
            </div>
          </Card>
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,2.2fr)_minmax(280px,1fr)]">
        <Card className="min-w-0 gap-0 py-0 shadow-none">
          <div className="flex flex-col gap-4 p-5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-[240px] w-full rounded-lg" />
          </div>
        </Card>
        <Card className="min-w-0 gap-0 py-0 shadow-none">
          <div className="flex flex-col gap-4 p-5">
            <Skeleton className="h-4 w-24" />
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="flex items-center gap-2.5">
                <Skeleton className="size-7 rounded-lg" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)]">
        <Card className="min-w-0 gap-0 py-0 shadow-none">
          <div className="flex flex-col gap-4 p-5">
            <Skeleton className="h-4 w-24" />
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-4 w-full" />
            ))}
          </div>
        </Card>
        <Card className="min-w-0 gap-0 py-0 shadow-none">
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-4 w-24" />
            {[0, 1, 2, 3, 4].map((index) => (
              <Skeleton key={index} className="h-5 w-full" />
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

function OverviewBody({ data }: { data: AdminOverviewResponse }) {
  const { t } = useTranslation();
  const { users, tasks, storage, attention, health, capability, recentTasks, rangeDays } = data;
  const checks = health.checks;
  const corePassed =
    Number(checks.database) + Number(checks.redis) + Number(checks.storage);
  const healthy = health.status === "ready";
  const workerOnlineLabel = t(checks.worker ? "admin.overview.kpi.online" : "admin.overview.kpi.offline");
  const mediaWorkerOnlineLabel = t(
    checks.mediaWorker ? "admin.overview.kpi.online" : "admin.overview.kpi.offline",
  );

  const deltaText = (current: number, previous: number): string => {
    const delta = computeDelta(current, previous);
    if (delta.direction === "flat") return t("admin.overview.delta.flat");
    if (delta.ratio === null) {
      return t("admin.overview.delta.newValue", { value: formatCount(delta.current) });
    }
    return t(`admin.overview.delta.${delta.direction}`, {
      value: `${(delta.ratio * 100).toFixed(1)}%`,
    });
  };

  const capabilityTotal = capability.reduce((sum, row) => sum + row.count, 0);
  const capabilityRows = [...capability].sort((a, b) => b.count - a.count);
  const capabilityLabel = (type: string): string =>
    isAdminTaskType(type) ? t(`admin.tasks.type.${type}`) : type;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <AdminKpiCard
          label={t("admin.overview.kpi.users")}
          icon={<UserOutlined className="size-4" />}
          value={formatCount(users.total)}
        >
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
              {t("admin.overview.kpi.usersNew", { count: formatCount(users.newInRange) })}
            </span>
          </div>
          <AdminKpiFoot>
            <AdminKpiFootStat label={t("admin.overview.kpi.active")} value={formatCount(users.active)} />
            <AdminKpiFootStat label={t("admin.overview.kpi.disabled")} value={formatCount(users.disabled)} />
          </AdminKpiFoot>
        </AdminKpiCard>

        <AdminKpiCard
          label={t("admin.overview.kpi.tasks")}
          icon={<SpeedOutlined className="size-4" />}
          value={formatCount(tasks.totalInRange)}
        >
          <div>
            {t("admin.overview.kpi.tasksDelta", {
              value: deltaText(tasks.totalInRange, tasks.previousTotal),
            })}
          </div>
          <AdminKpiFoot>
            <AdminKpiFootStat
              label={t("admin.overview.kpi.successRate")}
              value={formatRatioPercent(tasks.successRate)}
            />
            <AdminKpiFootStat label={t("admin.overview.kpi.failed")} value={formatCount(tasks.failed)} />
            <AdminKpiFootStat
              label={t("admin.overview.kpi.inFlight")}
              value={formatCount(tasks.inFlight)}
            />
          </AdminKpiFoot>
        </AdminKpiCard>

        <AdminKpiCard
          label={t("admin.overview.kpi.storage")}
          icon={<FolderOutlined className="size-4" />}
          value={formatStorageBytes(storage.usedBytes)}
        >
          <div>{t("admin.overview.kpi.fileObjects", { count: formatCount(storage.fileCount) })}</div>
          <AdminKpiFoot>
            <span>{t("admin.overview.kpi.storageHint")}</span>
          </AdminKpiFoot>
        </AdminKpiCard>

        <AdminKpiCard
          label={t("admin.overview.kpi.health")}
          icon={
            healthy ? (
              <CheckOutlined className="size-4" />
            ) : (
              <ExclamationCircleOutlined className="size-4" />
            )
          }
          iconClassName={
            healthy
              ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
              : "bg-destructive/10 text-destructive"
          }
          value={
            <span className="flex flex-wrap items-center gap-2.5">
              {t(healthy ? "admin.overview.kpi.healthy" : "admin.overview.kpi.unhealthy")}
              <span
                className={cn(
                  "inline-flex items-center rounded-md px-1.5 text-[11px] leading-5 font-medium",
                  healthy
                    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                    : "bg-destructive/10 text-destructive",
                )}
              >
                {t(healthy ? "admin.overview.kpi.ready" : "admin.overview.kpi.notReady")}
              </span>
            </span>
          }
        >
          <div>{t("admin.overview.kpi.checksPassed", { passed: corePassed, total: 3 })}</div>
          <AdminKpiFoot>
            <AdminKpiFootStat label={t("admin.overview.kpi.worker")} value={workerOnlineLabel} />
            <AdminKpiFootStat label={t("admin.overview.kpi.mediaWorker")} value={mediaWorkerOnlineLabel} />
            <span className="whitespace-nowrap">
              {t("admin.overview.kpi.queueDepth", { depth: checks.queueDepth ?? "—" })}
            </span>
          </AdminKpiFoot>
        </AdminKpiCard>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,2.2fr)_minmax(280px,1fr)]">
        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <AdminTrendChart trend={tasks.trend} rangeDays={rangeDays} />
        </Card>

        <AdminSectionCard
          title={t("admin.overview.attention.title")}
          desc={t("admin.overview.attention.desc")}
        >
          <div className="flex flex-col gap-0.5 p-2 pt-1">
            <AttentionItem
              severity={attention.failedTasks24h > 0 ? "bad" : "ok"}
              icon={
                attention.failedTasks24h > 0 ? (
                  <ExclamationCircleOutlined className="size-4" />
                ) : (
                  <CheckOutlined className="size-4" />
                )
              }
              title={
                attention.failedTasks24h > 0
                  ? t("admin.overview.attention.failedTasks", {
                      count: formatCount(attention.failedTasks24h),
                    })
                  : t("admin.overview.attention.noFailedTasks")
              }
              sub={
                attention.topErrorCode
                  ? t("admin.overview.attention.topError", { code: attention.topErrorCode })
                  : t("admin.overview.attention.noErrors")
              }
            />
            <AttentionItem
              severity={attention.gcDryRun ? "warn" : "ok"}
              icon={
                attention.gcDryRun ? (
                  <WarningOutlined className="size-4" />
                ) : (
                  <CheckOutlined className="size-4" />
                )
              }
              title={t(
                attention.gcDryRun
                  ? "admin.overview.attention.gcDryRun"
                  : "admin.overview.attention.gcNormal",
              )}
              sub={t(
                attention.gcDryRun
                  ? "admin.overview.attention.gcDryRunDesc"
                  : "admin.overview.attention.gcNormalDesc",
              )}
              action={
                <Button variant="ghost" size="xs" asChild>
                  <Link href="/admin/settings?tab=storage">
                    {t("admin.overview.attention.goSettings")}
                  </Link>
                </Button>
              }
            />
            <AttentionItem
              severity={attention.failedRenditions > 0 ? "warn" : "ok"}
              icon={
                attention.failedRenditions > 0 ? (
                  <WarningOutlined className="size-4" />
                ) : (
                  <CheckOutlined className="size-4" />
                )
              }
              title={
                attention.failedRenditions > 0
                  ? t("admin.overview.attention.renditionsFailed", {
                      count: formatCount(attention.failedRenditions),
                    })
                  : t("admin.overview.attention.renditionsOk")
              }
              sub={t(
                attention.failedRenditions > 0
                  ? "admin.overview.attention.renditionsFailedDesc"
                  : "admin.overview.attention.renditionsOkDesc",
              )}
            />
            <AttentionItem
              severity={healthy ? "ok" : "bad"}
              icon={
                healthy ? (
                  <CheckOutlined className="size-4" />
                ) : (
                  <ExclamationCircleOutlined className="size-4" />
                )
              }
              title={t(
                healthy
                  ? "admin.overview.attention.healthOk"
                  : "admin.overview.attention.healthBad",
              )}
              sub={t(
                healthy
                  ? "admin.overview.attention.healthOkDesc"
                  : "admin.overview.attention.healthBadDesc",
              )}
            />
          </div>
        </AdminSectionCard>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)]">
        <AdminSectionCard
          title={t("admin.overview.capability.title")}
          desc={t("admin.overview.capability.desc", { days: rangeDays })}
        >
          {capabilityTotal === 0 ? (
            <div className="px-5 pt-1 pb-5 text-[13px] text-muted-foreground">
              {t("admin.overview.capability.empty")}
            </div>
          ) : (
            <div className="flex flex-col gap-3.5 px-5 pt-2 pb-5">
              {capabilityRows.map((row) => {
                const pct = capabilityTotal > 0 ? Math.round((row.count / capabilityTotal) * 100) : 0;
                return (
                  <div
                    key={row.type}
                    className="grid grid-cols-[64px_minmax(0,1fr)_92px] items-center gap-3 text-[12.5px]"
                  >
                    <span className="truncate">{capabilityLabel(row.type)}</span>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${row.count > 0 ? Math.max(pct, 2) : 0}%` }}
                      />
                    </div>
                    <span className="text-right whitespace-nowrap tabular-nums">
                      <b className="font-semibold">{formatCount(row.count)}</b>{" "}
                      <span className="text-muted-foreground">{pct}%</span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </AdminSectionCard>

        <AdminSectionCard
          title={t("admin.overview.recentTasks.title")}
          desc={t("admin.overview.recentTasks.desc")}
        >
          <div className="scrollbar-ui mt-1 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.overview.recentTasks.columns.task")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.overview.recentTasks.columns.type")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.overview.recentTasks.columns.user")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.overview.recentTasks.columns.status")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.overview.recentTasks.columns.createdAt")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {recentTasks.length === 0 ? (
                  <tr className="border-t">
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-[13px] text-muted-foreground"
                    >
                      {t("admin.overview.recentTasks.empty")}
                    </td>
                  </tr>
                ) : (
                  recentTasks.map((task) => (
                    <tr key={task.id} className="border-t transition-colors hover:bg-muted/40">
                      <td className="px-4 py-2.5 font-mono text-xs">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span
                              tabIndex={0}
                              className="cursor-default rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                            >
                              {shortTaskId(task.id)}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{task.id}</TooltipContent>
                        </Tooltip>
                      </td>
                      <td className="px-4 py-2.5">
                        <TaskTypeBadge type={task.type} />
                      </td>
                      <td className="max-w-[160px] truncate px-4 py-2.5 text-[13px]">
                        {task.username}
                      </td>
                      <td className="px-4 py-2.5">
                        <TaskStatusBadge status={task.status} />
                      </td>
                      <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground">
                        {formatIsoDateTime(task.createdAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </AdminSectionCard>
      </div>
    </>
  );
}

export function AdminOverviewPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState<AdminOverviewRange>(ADMIN_OVERVIEW_DEFAULT_RANGE);

  // 不同范围各自缓存；切换范围时不沿用旧范围数据，避免新范围请求失败时把旧数据当新范围展示
  const query = useQuery({
    queryKey: ["admin", "overview", range],
    queryFn: ({ signal }) => adminApi.overview(range, signal),
  });

  const data = query.data;

  return (
    <div>
      <AdminPageHeader
        title={t("admin.overview.title")}
        description={
          data
            ? t("admin.overview.description", { time: formatIsoDateTime(data.generatedAt) })
            : t("admin.overview.descriptionBase")
        }
        actions={
          <>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={0}
              aria-label={t("admin.overview.rangeLabel")}
              value={adminOverviewRangeQuery(range)}
              onValueChange={(value) => {
                const next = parseAdminOverviewRange(value);
                if (next !== null) setRange(next);
              }}
            >
              {ADMIN_OVERVIEW_RANGES.map((option) => (
                <ToggleGroupItem
                  key={option}
                  value={adminOverviewRangeQuery(option)}
                  className="px-2.5 text-xs"
                >
                  {t(`admin.overview.range${option}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <AdminRefreshButton
              label={t("admin.overview.refresh")}
              busy={query.isFetching}
              onClick={() => void query.refetch()}
            />
          </>
        }
      />

      {query.isPending ? (
        <OverviewSkeleton />
      ) : query.isError && !data ? (
        <AdminErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : data ? (
        <>
          {query.isError && (
            <AdminAlert
              className="mb-4"
              retrying={query.isFetching}
              onRetry={() => void query.refetch()}
            >
              {adminErrorMessage(query.error)}
            </AdminAlert>
          )}
          <OverviewBody data={data} />
        </>
      ) : null}
    </div>
  );
}
