"use client";

import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import Link from "next/link";
import { useTranslation } from "react-i18next";

import {
  CheckOutlined,
  DatabaseOutlined,
  FolderOutlined,
  PictureOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import {
  formatCount,
  formatIsoDateTime,
  formatPercentValue,
  formatQuotaMb,
  formatStorageBytes,
} from "../format";
import type {
  AdminStorageBackend,
  AdminStorageGcResult,
  AdminStorageResponse,
  AdminStorageTopUser,
} from "../types";
import { AdminErrorState } from "./AdminErrorState";
import { AdminKpiCard, AdminKpiFoot, AdminKpiFootStat } from "./AdminKpiCard";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRefreshButton } from "./AdminRefreshButton";
import { AdminSectionCard } from "./AdminSectionCard";
import { AdminStaleAlert } from "./AdminStaleAlert";

const STORAGE_QUERY_KEY = ["admin", "storage"] as const;

const RENDITION_STATUSES = ["pending", "running", "ready", "failed"] as const;
type RenditionStatus = (typeof RENDITION_STATUSES)[number];

const RENDITION_STATUS_COLOR: Record<RenditionStatus, string> = {
  pending: "bg-muted-foreground/30",
  running: "bg-sky-500",
  ready: "bg-emerald-500",
  failed: "bg-destructive",
};

const VIDEO_PREVIEW_ERROR_PREFIX = "video_previews.";
const CODE_SUFFIX_PATTERN = /^[a-z0-9_]+$/;

const CLI_COMMANDS = [
  { command: "npm run storage:audit", descKey: "admin.storage.cli.commands.audit" },
  { command: "npm run storage:gc", descKey: "admin.storage.cli.commands.gc" },
  {
    command: "npm run storage:provider-check",
    descKey: "admin.storage.cli.commands.providerCheck",
  },
  { command: "npm run storage:migrate", descKey: "admin.storage.cli.commands.migrate" },
] as const;

function backendLabel(backend: AdminStorageBackend | null, t: TFunction): string {
  if (backend === "local") return t("admin.storage.backend.local");
  if (backend === "s3") return t("admin.storage.backend.s3");
  return t("admin.storage.backend.unknown");
}

function gcResultLabel(result: AdminStorageGcResult | null, t: TFunction): string | null {
  if (result === null) return null;
  return t(`admin.storage.gc.result.${result}`);
}

/** 已知 `video_previews.<suffix>` 错误码返回本地化短标签，其余返回 null 由界面回退原始 code。 */
function renditionErrorLabel(errorCode: string, t: TFunction): string | null {
  if (!errorCode.startsWith(VIDEO_PREVIEW_ERROR_PREFIX)) return null;
  const suffix = errorCode.slice(VIDEO_PREVIEW_ERROR_PREFIX.length);
  if (!CODE_SUFFIX_PATTERN.test(suffix)) return null;
  const key = `admin.storage.rendition.error.${suffix}`;
  const label = t(key);
  return label === key ? null : label;
}

function StorageSkeleton() {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Card key={index} className="min-w-0 gap-0 py-0 shadow-none">
            <div className="flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="size-7 rounded-lg" />
              </div>
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-32" />
            </div>
          </Card>
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {[0, 1].map((index) => (
          <Card key={index} className="min-w-0 gap-0 py-0 shadow-none">
            <div className="flex flex-col gap-4 p-5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-56" />
              {[0, 1, 2, 3, 4].map((row) => (
                <Skeleton key={row} className="h-8 w-full" />
              ))}
            </div>
          </Card>
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Card className="min-w-0 gap-0 py-0 shadow-none">
          <div className="flex flex-col gap-4 p-5">
            <Skeleton className="h-4 w-32" />
            <div className="grid grid-cols-2 gap-4">
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          </div>
        </Card>
        <Card className="min-w-0 gap-0 py-0 shadow-none">
          <div className="flex flex-col gap-4 p-5">
            <Skeleton className="h-4 w-32" />
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

function TopUsersCard({ topUsers }: { topUsers: AdminStorageTopUser[] }) {
  const { t } = useTranslation();
  const maxUsedBytes = topUsers.reduce((max, user) => Math.max(max, user.usedBytes), 0);

  return (
    <AdminSectionCard
      title={t("admin.storage.topUsers.title")}
      desc={t("admin.storage.topUsers.desc")}
      action={
        <Button variant="ghost" size="xs" asChild>
          <Link href="/admin/users">{t("admin.storage.topUsers.viewAll")}</Link>
        </Button>
      }
    >
      {topUsers.length === 0 ? (
        <div className="px-5 pt-1 pb-5 text-[13px] text-muted-foreground">
          {t("admin.storage.topUsers.empty")}
        </div>
      ) : (
        <div className="flex flex-col gap-0.5 p-2 pt-1">
          {topUsers.map((user, index) => {
            const widthPercent =
              maxUsedBytes > 0 && user.usedBytes > 0
                ? Math.min(100, Math.max(2, (user.usedBytes / maxUsedBytes) * 100))
                : 0;
            return (
              <div
                key={user.userId}
                className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-3 py-2.5"
              >
                <span className="text-right text-xs text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate text-[13px] font-medium">{user.displayName}</span>
                    <span className="truncate text-xs text-muted-foreground">@{user.username}</span>
                  </div>
                  <div
                    aria-hidden="true"
                    className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${widthPercent}%` }}
                    />
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[13px] font-medium whitespace-nowrap tabular-nums">
                    {formatStorageBytes(user.usedBytes)}
                  </div>
                  <div className="text-[11.5px] whitespace-nowrap text-muted-foreground tabular-nums">
                    {t("admin.storage.topUsers.files", { value: formatCount(user.fileCount) })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AdminSectionCard>
  );
}

function RenditionErrorCell({ errorCode }: { errorCode: string | null }) {
  const { t } = useTranslation();
  if (!errorCode) return <span className="text-muted-foreground">—</span>;
  const label = renditionErrorLabel(errorCode, t);

  return (
    <div className="min-w-0">
      {label ? <div className="text-[13px] leading-snug">{label}</div> : null}
      <div
        className={cn(
          "font-mono break-all",
          label ? "text-[11px] text-muted-foreground" : "text-xs",
        )}
      >
        {errorCode}
      </div>
    </div>
  );
}

function RenditionsCard({ data }: { data: AdminStorageResponse["renditions"] }) {
  const { t } = useTranslation();
  const { total, byStatus, failedRecent } = data;
  const sharePercent = (count: number): string =>
    formatPercentValue(total > 0 ? (count / total) * 100 : 0, 1);

  return (
    <AdminSectionCard
      title={t("admin.storage.rendition.title")}
      desc={t("admin.storage.rendition.desc")}
    >
      <div className="px-5 pt-1.5 pb-4">
        <div
          aria-hidden="true"
          className="flex h-2.5 overflow-hidden rounded-full bg-muted"
        >
          {RENDITION_STATUSES.map((status) => {
            const count = byStatus[status];
            if (total <= 0 || count <= 0) return null;
            return (
              <div
                key={status}
                className={cn("h-full", RENDITION_STATUS_COLOR[status])}
                style={{ width: `${(count / total) * 100}%` }}
              />
            );
          })}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
          {RENDITION_STATUSES.map((status) => (
            <div key={status} className="min-w-0">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  aria-hidden="true"
                  className={cn("size-2 shrink-0 rounded-full", RENDITION_STATUS_COLOR[status])}
                />
                <span className="truncate">{t(`admin.storage.rendition.status.${status}`)}</span>
              </dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5 tabular-nums">
                <span className="text-base font-semibold">{formatCount(byStatus[status])}</span>
                <span className="text-[11.5px] text-muted-foreground">
                  {sharePercent(byStatus[status])}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="border-t">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pt-3.5 pb-2">
          <h3 className="text-sm font-medium">{t("admin.storage.rendition.recentFailed")}</h3>
          <span className="text-xs text-muted-foreground">
            {t("admin.storage.rendition.recentFailedDesc")}
          </span>
        </div>
        <div className="scrollbar-ui overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="h-9 px-5 text-left font-medium">
                  {t("admin.storage.rendition.columns.sourceKey")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.storage.rendition.columns.kind")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.storage.rendition.columns.error")}
                </th>
                <th className="h-9 px-4 text-left font-medium">
                  {t("admin.storage.rendition.columns.attempts")}
                </th>
                <th className="h-9 px-5 text-left font-medium">
                  {t("admin.storage.rendition.columns.updatedAt")}
                </th>
              </tr>
            </thead>
            <tbody>
              {failedRecent.length === 0 ? (
                <tr className="border-t">
                  <td
                    colSpan={5}
                    className="px-5 py-8 text-center text-[13px] text-muted-foreground"
                  >
                    {t("admin.storage.rendition.failedEmpty")}
                  </td>
                </tr>
              ) : (
                failedRecent.map((row) => (
                  <tr key={row.id} className="border-t">
                    <td className="max-w-[220px] px-5 py-2.5">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            tabIndex={0}
                            className="block max-w-[200px] cursor-default truncate rounded-sm font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                          >
                            {row.sourceKey}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-md break-all">
                          {row.sourceKey}
                        </TooltipContent>
                      </Tooltip>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                      {row.kind}
                    </td>
                    <td className="max-w-[220px] px-4 py-2.5">
                      <RenditionErrorCell errorCode={row.errorCode} />
                    </td>
                    <td className="px-4 py-2.5 text-xs tabular-nums">
                      {formatCount(row.attempts)}
                    </td>
                    <td className="px-5 py-2.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatIsoDateTime(row.updatedAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AdminSectionCard>
  );
}

function PolicyCard({ data }: { data: AdminStorageResponse }) {
  const { t } = useTranslation();
  const { policy, backend } = data;
  const mismatch = backend !== null && backend !== policy.backend;

  const fields: Array<{ key: string; label: string; value: string }> = [
    {
      key: "backend",
      label: t("admin.storage.policy.fields.backend"),
      value: backendLabel(policy.backend, t),
    },
    {
      key: "upstreamRefDelivery",
      label: t("admin.storage.policy.fields.upstreamRefDelivery"),
      value: t(`admin.storage.policy.delivery.${policy.upstreamRefDelivery}`),
    },
    {
      key: "defaultQuotaMb",
      label: t("admin.storage.policy.fields.defaultQuotaMb"),
      value: formatQuotaMb(policy.defaultQuotaMb, t("admin.common.unlimited")),
    },
    {
      key: "gcDryRun",
      label: t("admin.storage.policy.fields.gcDryRun"),
      value: t(policy.gcDryRun ? "admin.storage.policy.on" : "admin.storage.policy.off"),
    },
    {
      key: "gcGraceHours",
      label: t("admin.storage.policy.fields.gcGraceHours"),
      value: t("admin.storage.policy.units.hours", { value: formatCount(policy.gcGraceHours) }),
    },
    {
      key: "gcIntervalSeconds",
      label: t("admin.storage.policy.fields.gcIntervalSeconds"),
      value: t("admin.storage.policy.units.seconds", {
        value: formatCount(policy.gcIntervalSeconds),
      }),
    },
    {
      key: "gcStartupDelaySeconds",
      label: t("admin.storage.policy.fields.gcStartupDelaySeconds"),
      value: t("admin.storage.policy.units.seconds", {
        value: formatCount(policy.gcStartupDelaySeconds),
      }),
    },
    {
      key: "gcBatchSize",
      label: t("admin.storage.policy.fields.gcBatchSize"),
      value: t("admin.storage.policy.units.items", { value: formatCount(policy.gcBatchSize) }),
    },
    {
      key: "derivedTtlHours",
      label: t("admin.storage.policy.fields.derivedTtlHours"),
      value: t("admin.storage.policy.units.hours", {
        value: formatCount(policy.derivedTtlHours),
      }),
    },
    {
      key: "stagingMaxAgeHours",
      label: t("admin.storage.policy.fields.stagingMaxAgeHours"),
      value: t("admin.storage.policy.units.hours", {
        value: formatCount(policy.stagingMaxAgeHours),
      }),
    },
  ];

  return (
    <AdminSectionCard
      title={t("admin.storage.policy.title")}
      desc={t("admin.storage.policy.desc")}
      action={
        <Button variant="ghost" size="xs" asChild>
          <Link href="/admin/settings?tab=storage">{t("admin.storage.policy.manage")}</Link>
        </Button>
      }
    >
      <div className="px-5 pt-1 pb-5">
        {mismatch ? (
          <div
            role="status"
            className="mb-4 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/8 px-3.5 py-2.5 text-xs leading-relaxed"
          >
            <WarningOutlined className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              {t("admin.storage.policy.restartNotice", {
                configured: backendLabel(policy.backend, t),
                running: backendLabel(backend, t),
              })}
            </span>
          </div>
        ) : null}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          {fields.map((field) => (
            <div key={field.key} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="mt-0.5 text-sm font-medium break-words tabular-nums">
                {field.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </AdminSectionCard>
  );
}

function CliCard() {
  const { t } = useTranslation();

  return (
    <AdminSectionCard title={t("admin.storage.cli.title")} desc={t("admin.storage.cli.desc")}>
      <div className="px-5 pt-1 pb-5">
        <p className="mb-3 text-xs text-muted-foreground">{t("admin.storage.cli.rootNote")}</p>
        <ul className="flex flex-col gap-3">
          {CLI_COMMANDS.map((item) => (
            <li key={item.command} className="min-w-0">
              <code className="block rounded-md bg-muted px-2.5 py-1.5 font-mono text-[11.5px] break-all text-foreground">
                {item.command}
              </code>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {t(item.descKey)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </AdminSectionCard>
  );
}

function StorageBody({ data }: { data: AdminStorageResponse }) {
  const { t } = useTranslation();
  const { backend, disk, policy, gc } = data;

  let diskLine: string;
  let diskPercent: number | null = null;
  if (backend === "local") {
    if (disk) {
      diskLine = t("admin.storage.kpi.diskSummary", {
        used: formatStorageBytes(disk.usedBytes),
        total: formatStorageBytes(disk.totalBytes),
        percent: formatPercentValue(disk.usagePercent, 1),
      });
      diskPercent =
        disk.usagePercent === null ? null : Math.min(100, Math.max(0, disk.usagePercent));
    } else {
      diskLine = t("admin.storage.kpi.diskUnavailable");
    }
  } else if (backend === "s3") {
    diskLine = t("admin.storage.kpi.diskS3");
  } else {
    diskLine = t("admin.storage.kpi.diskUnknown");
  }

  const gcResult = gcResultLabel(gc.lastResult, t);
  const gcLastRun =
    gc.lastRunAt && gcResult
      ? t("admin.storage.kpi.gcLastRun", {
          time: formatIsoDateTime(gc.lastRunAt),
          result: gcResult,
        })
      : t("admin.storage.kpi.gcNeverRun");

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <AdminKpiCard
          label={t("admin.storage.kpi.usage")}
          icon={<DatabaseOutlined className="size-4" />}
          value={formatStorageBytes(data.totals.usedBytes)}
        >
          <div>{diskLine}</div>
          {diskPercent !== null ? <Progress value={diskPercent} className="h-1.5" /> : null}
          <AdminKpiFoot>
            <AdminKpiFootStat
              label={t("admin.storage.kpi.backendLabel")}
              value={backendLabel(backend, t)}
            />
            <span className="whitespace-nowrap">{t("admin.storage.kpi.usageHint")}</span>
          </AdminKpiFoot>
        </AdminKpiCard>

        <AdminKpiCard
          label={t("admin.storage.kpi.files")}
          icon={<FolderOutlined className="size-4" />}
          value={formatCount(data.totals.fileCount)}
        >
          <div>{t("admin.storage.kpi.filesHint")}</div>
          <AdminKpiFoot>
            <span>{t("admin.storage.kpi.filesFoot")}</span>
          </AdminKpiFoot>
        </AdminKpiCard>

        <AdminKpiCard
          label={t("admin.storage.kpi.renditionsReady")}
          icon={<PictureOutlined className="size-4" />}
          value={formatCount(data.renditions.byStatus.ready)}
        >
          <div>
            {t("admin.storage.kpi.renditionsTotal", {
              value: formatCount(data.renditions.total),
            })}
          </div>
          <AdminKpiFoot>
            {(["pending", "running", "failed"] as const).map((status) => (
              <AdminKpiFootStat
                key={status}
                label={t(`admin.storage.rendition.status.${status}`)}
                value={formatCount(data.renditions.byStatus[status])}
              />
            ))}
          </AdminKpiFoot>
        </AdminKpiCard>

        <AdminKpiCard
          label={t("admin.storage.kpi.gc")}
          icon={
            policy.gcDryRun ? (
              <WarningOutlined className="size-4" />
            ) : (
              <CheckOutlined className="size-4" />
            )
          }
          iconClassName={
            policy.gcDryRun
              ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
              : "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
          }
          value={t(
            policy.gcDryRun ? "admin.storage.kpi.gcDryRun" : "admin.storage.kpi.gcNormal",
          )}
        >
          <div>{gcLastRun}</div>
          <AdminKpiFoot>
            <AdminKpiFootStat
              label={t("admin.storage.kpi.gcRunsOk")}
              value={formatCount(gc.runsOk)}
            />
            <AdminKpiFootStat
              label={t("admin.storage.kpi.gcRunsPartial")}
              value={formatCount(gc.runsPartial)}
            />
            <AdminKpiFootStat
              label={t("admin.storage.kpi.gcRunsFailed")}
              value={formatCount(gc.runsFailed)}
            />
            <AdminKpiFootStat
              label={t("admin.storage.kpi.gcReclaimed")}
              value={formatStorageBytes(gc.reclaimedBytes)}
            />
          </AdminKpiFoot>
        </AdminKpiCard>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <TopUsersCard topUsers={data.topUsers} />
        <RenditionsCard data={data.renditions} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <PolicyCard data={data} />
        <CliCard />
      </div>
    </>
  );
}

export function AdminStoragePage() {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: STORAGE_QUERY_KEY,
    queryFn: ({ signal }) => adminApi.getStorage(signal),
    refetchOnWindowFocus: false,
    retry: false,
  });
  const data = query.data;

  return (
    <div>
      <AdminPageHeader
        title={t("admin.storage.title")}
        description={
          data
            ? t("admin.storage.description", { time: formatIsoDateTime(data.generatedAt) })
            : t("admin.storage.descriptionBase")
        }
        actions={
          <AdminRefreshButton
            label={t("admin.storage.refresh")}
            busy={query.isFetching}
            onClick={() => void query.refetch()}
          />
        }
      />

      {query.isPending ? (
        <StorageSkeleton />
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
              title={t("admin.storage.stale.title")}
              desc={t("admin.storage.stale.desc", {
                error: adminErrorMessage(query.error),
                time: formatIsoDateTime(data.generatedAt),
              })}
              retrying={query.isFetching}
              onRetry={() => void query.refetch()}
            />
          ) : null}
          <StorageBody data={data} />
        </>
      ) : null}
    </div>
  );
}
