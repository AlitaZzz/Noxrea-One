"use client";

import { isTaskStatus,TASK_STATUSES, type TaskStatus } from "@leosa/shared";
import {
  ADMIN_FAILURE_CODE_LIMIT,
  ADMIN_TASK_RANGE_DEFAULT,
  ADMIN_TASK_RANGES,
  ADMIN_TASK_TYPES,
  type AdminTaskRange,
  type AdminTaskType,
  isAdminTaskRange,
  isAdminTaskType,
} from "@leosa/shared/admin";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import { UndoOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { adminApi, adminErrorMessage } from "../api";
import {
  formatCount,
  formatIsoDateTime,
  formatTaskDuration,
  shortTaskId,
} from "../format";
import { useAdminListSearch } from "../hooks/use-admin-list-search";
import { useAdminPagination } from "../hooks/use-admin-pagination";
import { taskFailureLabel } from "../task-failure";
import type { AdminTaskSummary } from "../types";
import { AdminAlert } from "./AdminAlert";
import { AdminErrorState } from "./AdminErrorState";
import { AdminListPagination } from "./AdminListPagination";
import { AdminListSearchField } from "./AdminListSearchField";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRefreshButton } from "./AdminRefreshButton";
import { TaskStatusBadge, TaskTypeBadge } from "./AdminTaskBadges";
import { AdminTaskDetailSheet } from "./AdminTaskDetailSheet";

type StatusFilter = "all" | TaskStatus;
type TypeFilter = "all" | AdminTaskType;

const RANGE_OPTIONS = ADMIN_TASK_RANGES.filter((range) => range !== "all");

function TableSkeletonRows() {
  return (
    <>
      {Array.from({ length: 8 }, (_, index) => (
        <tr key={index} className="border-t">
          <td className="px-4 py-3">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3 w-48" />
            </div>
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-4 w-14 rounded-md" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-24" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-20" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-4 w-14 rounded-md" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-8" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-14" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-28" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-6 w-12 rounded-md" />
          </td>
        </tr>
      ))}
    </>
  );
}

function SummaryStat({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: number;
  emphasis?: boolean;
}) {
  return (
    <div className="bg-card px-4 py-3">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div
        className={
          emphasis
            ? "mt-1 text-xl leading-none font-semibold tabular-nums"
            : "mt-1 text-base leading-none font-semibold tabular-nums"
        }
      >
        {formatCount(value)}
      </div>
    </div>
  );
}

function FailureCategoryChip({
  errorCode,
  count,
}: {
  errorCode: string | null;
  count: number;
}) {
  const { t } = useTranslation();
  const label = taskFailureLabel(errorCode, t, t("admin.tasks.summary.uncategorized"));
  const isFallback = errorCode !== null && label === errorCode;
  const content = (
    <span className="inline-flex items-center gap-1.5 rounded-md border bg-muted/30 px-2 py-0.5 text-xs">
      <span className={isFallback ? "font-mono break-all" : "break-all"}>{label}</span>
      <span className="font-semibold tabular-nums">{formatCount(count)}</span>
    </span>
  );
  if (!errorCode || isFallback) return content;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="cursor-default rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {content}
        </span>
      </TooltipTrigger>
      <TooltipContent>{errorCode}</TooltipContent>
    </Tooltip>
  );
}

function TaskSummaryCard({
  data,
  pending,
  staleError,
  retrying,
  onRetry,
}: {
  data: AdminTaskSummary | undefined;
  pending: boolean;
  staleError: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Card className="mb-4 min-w-0 gap-0 py-0 shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-3.5 pb-2">
        <div className="min-w-0">
          <div className="text-sm font-medium">{t("admin.tasks.summary.title")}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {t("admin.tasks.summary.desc")}
          </div>
        </div>
        {data ? (
          <div className="text-xs whitespace-nowrap text-muted-foreground">
            {t("admin.tasks.summary.generatedAt", {
              time: formatIsoDateTime(data.generatedAt),
            })}
          </div>
        ) : null}
      </div>

      {pending ? (
        <div className="grid grid-cols-2 gap-px border-t bg-border sm:grid-cols-3 xl:grid-cols-6">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div key={index} className="flex flex-col gap-2 bg-card px-4 py-3">
              <Skeleton className="h-3 w-12" />
              <Skeleton className="h-5 w-16" />
            </div>
          ))}
        </div>
      ) : !data ? (
        <div className="border-t px-4 py-3">
          <AdminAlert className="mb-0" retrying={retrying} onRetry={onRetry}>
            {t("admin.tasks.summary.loadFailed")}
          </AdminAlert>
        </div>
      ) : (
        <>
          {staleError && (
            <div className="border-t px-4 py-3">
              <AdminAlert className="mb-0" retrying={retrying} onRetry={onRetry}>
                {t("admin.tasks.summary.loadFailed")}
              </AdminAlert>
            </div>
          )}
          <div className="grid grid-cols-2 gap-px border-t bg-border sm:grid-cols-3 xl:grid-cols-6">
            <SummaryStat label={t("admin.tasks.summary.total")} value={data.total} emphasis />
            {TASK_STATUSES.map((status) => (
              <SummaryStat
                key={status}
                label={t(`admin.tasks.status.${status}`)}
                value={data.byStatus[status]}
              />
            ))}
          </div>
          <div className="border-t px-4 py-3">
            <div className="mb-2 text-xs font-medium text-muted-foreground">
              {t("admin.tasks.summary.failureTitle", { limit: ADMIN_FAILURE_CODE_LIMIT })}
            </div>
            {data.failureCodes.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t("admin.tasks.summary.noFailures")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {data.failureCodes.map((item) => (
                  <FailureCategoryChip
                    key={item.errorCode ?? "__uncategorized__"}
                    errorCode={item.errorCode}
                    count={item.count}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

export function AdminTasksPage() {
  const { t } = useTranslation();

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [rangeFilter, setRangeFilter] = useState<AdminTaskRange>(ADMIN_TASK_RANGE_DEFAULT);
  const { page, setPage, pageSize, changePageSize, resetPage, clampPage } =
    useAdminPagination();
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);

  const handleSearchCommit = useCallback(() => resetPage(), [resetPage]);
  const {
    input: searchInput,
    setInput: setSearchInput,
    committed: search,
    reset: resetSearch,
    active: searchActive,
  } = useAdminListSearch({ onCommit: handleSearchCommit });

  const query = useQuery({
    queryKey: [
      "admin",
      "tasks",
      "list",
      { page, pageSize, search, status: statusFilter, type: typeFilter, range: rangeFilter },
    ],
    queryFn: ({ signal }) =>
      adminApi.listTasks(
        {
          page,
          pageSize,
          search: search || undefined,
          status: statusFilter === "all" ? undefined : statusFilter,
          type: typeFilter === "all" ? undefined : typeFilter,
          range: rangeFilter,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });
  const data = query.data;

  // 统计数据不受状态筛选与分页影响，只跟随搜索 / 类型 / 时间范围
  const summaryQuery = useQuery({
    queryKey: ["admin", "tasks", "summary", { search, type: typeFilter, range: rangeFilter }],
    queryFn: ({ signal }) =>
      adminApi.getTaskSummary(
        {
          search: search || undefined,
          type: typeFilter === "all" ? undefined : typeFilter,
          range: rangeFilter,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  if (data) clampPage(data.total);

  const refreshing = query.isFetching || summaryQuery.isFetching;
  const refreshAll = () => {
    void Promise.allSettled([query.refetch(), summaryQuery.refetch()]);
  };

  const resetFilters = () => {
    resetSearch();
    setStatusFilter("all");
    setTypeFilter("all");
    setRangeFilter(ADMIN_TASK_RANGE_DEFAULT);
    resetPage();
  };

  const hasActiveFilters =
    searchActive ||
    statusFilter !== "all" ||
    typeFilter !== "all" ||
    rangeFilter !== "all";
  const total = data?.total ?? 0;
  const items = data?.items ?? [];

  return (
    <div>
      <AdminPageHeader
        title={t("admin.tasks.title")}
        description={t("admin.tasks.description")}
        actions={
          <AdminRefreshButton
            label={t("admin.tasks.refresh")}
            busy={refreshing}
            onClick={refreshAll}
          />
        }
      />

      <TaskSummaryCard
        data={summaryQuery.data}
        pending={summaryQuery.isPending}
        staleError={summaryQuery.isError && summaryQuery.data !== undefined}
        retrying={summaryQuery.isFetching}
        onRetry={() => void summaryQuery.refetch()}
      />

      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <AdminListSearchField
            value={searchInput}
            onChange={setSearchInput}
            placeholder={t("admin.tasks.searchPlaceholder")}
            ariaLabel={t("admin.tasks.searchLabel")}
          />

          <Select
            value={statusFilter}
            onValueChange={(value) => {
              if (value === "all" || isTaskStatus(value)) {
                setStatusFilter(value);
                setPage(1);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[128px] text-[13px]"
              aria-label={t("admin.tasks.statusFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.tasks.allStatuses")}</SelectItem>
              {TASK_STATUSES.map((status) => (
                <SelectItem key={status} value={status}>
                  {t(`admin.tasks.status.${status}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={typeFilter}
            onValueChange={(value) => {
              if (value === "all" || isAdminTaskType(value)) {
                setTypeFilter(value);
                setPage(1);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[112px] text-[13px]"
              aria-label={t("admin.tasks.typeFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.tasks.allTypes")}</SelectItem>
              {ADMIN_TASK_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {t(`admin.tasks.type.${type}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={rangeFilter}
            onValueChange={(value) => {
              if (isAdminTaskRange(value)) {
                setRangeFilter(value);
                setPage(1);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[124px] text-[13px]"
              aria-label={t("admin.tasks.rangeFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.tasks.allRanges")}</SelectItem>
              {RANGE_OPTIONS.map((range) => (
                <SelectItem key={range} value={range}>
                  {t(`admin.tasks.range.${range}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <UndoOutlined />
              {t("admin.tasks.reset")}
            </Button>
          )}

          <div className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
            {data ? t("admin.tasks.total", { count: formatCount(total) }) : null}
          </div>
        </div>

        {query.isPending ? (
          <div className="scrollbar-ui overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.tasks.columns.task")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.tasks.columns.type")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.tasks.columns.model")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.tasks.columns.user")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.tasks.columns.status")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.tasks.columns.retries")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.tasks.columns.duration")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.tasks.columns.createdAt")}
                  </th>
                  <th className="h-9 px-4 text-right font-medium">
                    {t("admin.tasks.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                <TableSkeletonRows />
              </tbody>
            </table>
          </div>
        ) : query.isError && !data ? (
          <div className="p-4">
            <AdminErrorState
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          </div>
        ) : (
          <>
            {query.isError && (
              <div className="border-b px-4 py-3">
                <AdminAlert
                  className="mb-0"
                  retrying={query.isFetching}
                  onRetry={() => void query.refetch()}
                >
                  {adminErrorMessage(query.error)}
                </AdminAlert>
              </div>
            )}
            <div className="scrollbar-ui overflow-x-auto">
              <table className="w-full min-w-[920px] text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.tasks.columns.task")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.tasks.columns.type")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.tasks.columns.model")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.tasks.columns.user")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.tasks.columns.status")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.tasks.columns.retries")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.tasks.columns.duration")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.tasks.columns.createdAt")}
                    </th>
                    <th className="h-9 px-4 text-right font-medium">
                      {t("admin.tasks.columns.actions")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr className="border-t">
                      <td colSpan={9} className="px-4 py-14 text-center">
                        <div className="text-[13px] font-medium">
                          {t("admin.tasks.emptyTitle")}
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {t("admin.tasks.emptyDesc")}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    items.map((task) => (
                      <tr
                        key={task.id}
                        className="cursor-pointer border-t transition-colors hover:bg-muted/40"
                        onClick={() => setDetailTaskId(task.id)}
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-mono text-xs">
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
                          </div>
                          <div className="mt-0.5 max-w-[260px] truncate text-xs text-muted-foreground">
                            {task.promptPreview || "—"}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <TaskTypeBadge type={task.type} />
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="max-w-[160px] truncate text-[13px]">
                            {task.model ?? "—"}
                          </div>
                          <div className="mt-0.5 max-w-[160px] truncate text-xs text-muted-foreground">
                            {task.channelName ?? "—"}
                          </div>
                        </td>
                        <td className="max-w-[140px] truncate px-4 py-2.5 text-[13px]">
                          {task.username}
                        </td>
                        <td className="px-4 py-2.5">
                          <TaskStatusBadge status={task.status} />
                        </td>
                        <td className="px-4 py-2.5 text-[13px] tabular-nums">
                          {task.retryCount > 0 ? (
                            <span className="font-medium text-amber-600 dark:text-amber-400">
                              {formatCount(task.retryCount)}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">0</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatTaskDuration(task.startedAt, task.completedAt, t)}
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatIsoDateTime(task.createdAt)}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center justify-end">
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={(event) => {
                                event.stopPropagation();
                                setDetailTaskId(task.id);
                              }}
                            >
                              {t("admin.tasks.actions.detail")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <AdminListPagination
              page={page}
              pageSize={pageSize}
              total={total}
              fetching={query.isFetching}
              onPageChange={setPage}
              onPageSizeChange={changePageSize}
            />
          </>
        )}
      </Card>

      <AdminTaskDetailSheet
        key={detailTaskId ?? "closed"}
        taskId={detailTaskId}
        onClose={() => setDetailTaskId(null)}
      />
    </div>
  );
}
