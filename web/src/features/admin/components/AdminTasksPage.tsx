"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  LeftOutlined,
  RightOutlined,
  SearchOutlined,
  UndoOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
import { taskFailureLabel } from "../task-failure";
import type {
  AdminTaskRange,
  AdminTaskStatus,
  AdminTaskSummary,
  AdminTaskType,
} from "../types";
import { AdminErrorState } from "./AdminErrorState";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRefreshButton } from "./AdminRefreshButton";
import { TaskStatusBadge, TaskTypeBadge } from "./AdminTaskBadges";
import { AdminTaskDetailSheet } from "./AdminTaskDetailSheet";

type StatusFilter = "all" | AdminTaskStatus;
type TypeFilter = "all" | AdminTaskType;

const SEARCH_DEBOUNCE_MS = 300;
const PAGE_SIZES = [10, 20, 50] as const;
const STATUS_OPTIONS: readonly AdminTaskStatus[] = [
  "pending",
  "processing",
  "completed",
  "failed",
  "cancelled",
];
const TYPE_OPTIONS: readonly AdminTaskType[] = ["image", "video", "llm"];
const RANGE_OPTIONS: readonly Exclude<AdminTaskRange, "all">[] = ["today", "7", "30"];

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
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-destructive"
        >
          <span>{t("admin.tasks.summary.loadFailed")}</span>
          <Button variant="ghost" size="xs" loading={retrying} onClick={onRetry}>
            {t("admin.common.retry")}
          </Button>
        </div>
      ) : (
        <>
          {staleError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-destructive/30 bg-destructive/5 px-4 py-2 text-xs text-destructive"
            >
              <span>{t("admin.tasks.summary.loadFailed")}</span>
              <Button variant="ghost" size="xs" loading={retrying} onClick={onRetry}>
                {t("admin.common.retry")}
              </Button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-px border-t bg-border sm:grid-cols-3 xl:grid-cols-6">
            <SummaryStat label={t("admin.tasks.summary.total")} value={data.total} emphasis />
            {STATUS_OPTIONS.map((status) => (
              <SummaryStat
                key={status}
                label={t(`admin.tasks.status.${status}`)}
                value={data.byStatus[status]}
              />
            ))}
          </div>
          <div className="border-t px-4 py-3">
            <div className="mb-2 text-xs font-medium text-muted-foreground">
              {t("admin.tasks.summary.failureTitle")}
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

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [rangeFilter, setRangeFilter] = useState<AdminTaskRange>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);

  // 搜索输入防抖：输入值与已提交值不同时，300ms 后提交筛选并回到第一页
  useEffect(() => {
    const next = searchInput.trim();
    if (next === search) return;
    const timer = window.setTimeout(() => {
      setSearch(next);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, search]);

  const query = useQuery({
    queryKey: [
      "admin",
      "tasks",
      "list",
      { page, pageSize, search, status: statusFilter, type: typeFilter, range: rangeFilter },
    ],
    queryFn: () =>
      adminApi.listTasks({
        page,
        pageSize,
        search: search || undefined,
        status: statusFilter === "all" ? undefined : statusFilter,
        type: typeFilter === "all" ? undefined : typeFilter,
        range: rangeFilter,
      }),
    placeholderData: keepPreviousData,
  });
  const data = query.data;

  // 统计数据不受状态筛选与分页影响，只跟随搜索 / 类型 / 时间范围
  const summaryQuery = useQuery({
    queryKey: ["admin", "tasks", "summary", { search, type: typeFilter, range: rangeFilter }],
    queryFn: () =>
      adminApi.getTaskSummary({
        search: search || undefined,
        type: typeFilter === "all" ? undefined : typeFilter,
        range: rangeFilter,
      }),
    placeholderData: keepPreviousData,
  });

  // 数据量变化导致当前页越界时回退到末页（同用户管理页）
  if (data) {
    const maxPage = Math.max(1, Math.ceil(data.total / pageSize));
    if (page > maxPage) setPage(maxPage);
  }

  const refreshing = query.isFetching || summaryQuery.isFetching;
  const refreshAll = () => {
    void Promise.allSettled([query.refetch(), summaryQuery.refetch()]);
  };

  const resetFilters = () => {
    setSearchInput("");
    setSearch("");
    setStatusFilter("all");
    setTypeFilter("all");
    setRangeFilter("all");
    setPage(1);
  };

  const hasActiveFilters =
    searchInput !== "" ||
    statusFilter !== "all" ||
    typeFilter !== "all" ||
    rangeFilter !== "all";
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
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
          <div className="relative min-w-[200px] flex-1 sm:max-w-[300px]">
            <SearchOutlined className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground" />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={t("admin.tasks.searchPlaceholder")}
              aria-label={t("admin.tasks.searchLabel")}
              className="h-8 pl-8 text-[13px]"
            />
          </div>

          <Select
            value={statusFilter}
            onValueChange={(value) => {
              if (value === "all" || (STATUS_OPTIONS as readonly string[]).includes(value)) {
                setStatusFilter(value as StatusFilter);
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
              {STATUS_OPTIONS.map((status) => (
                <SelectItem key={status} value={status}>
                  {t(`admin.tasks.status.${status}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={typeFilter}
            onValueChange={(value) => {
              if (value === "all" || (TYPE_OPTIONS as readonly string[]).includes(value)) {
                setTypeFilter(value as TypeFilter);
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
              {TYPE_OPTIONS.map((type) => (
                <SelectItem key={type} value={type}>
                  {t(`admin.tasks.type.${type}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={rangeFilter}
            onValueChange={(value) => {
              if (
                value === "all" ||
                (RANGE_OPTIONS as readonly string[]).includes(value)
              ) {
                setRangeFilter(value as AdminTaskRange);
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
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/5 px-4 py-2 text-xs text-destructive"
              >
                <span>{adminErrorMessage(query.error)}</span>
                <Button variant="ghost" size="xs" onClick={() => void query.refetch()}>
                  {t("admin.common.retry")}
                </Button>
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
                        <td className="max-w-[160px] truncate px-4 py-2.5 text-[13px]">
                          {task.model ?? "—"}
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

            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
              <span className="whitespace-nowrap">
                {t("admin.tasks.pagination.summary", {
                  start,
                  end,
                  total: formatCount(total),
                })}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={String(pageSize)}
                  onValueChange={(value) => {
                    const next = Number(value);
                    if (next === 10 || next === 20 || next === 50) {
                      setPageSize(next);
                      setPage(1);
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-[116px] text-xs"
                    aria-label={t("admin.tasks.pagination.pageSize")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAGE_SIZES.map((size) => (
                      <SelectItem key={size} value={String(size)} className="text-xs">
                        {t("admin.tasks.pagination.pageSizeOption", { size })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="px-1 whitespace-nowrap tabular-nums">
                  {t("admin.tasks.pagination.page", { page, totalPages })}
                </span>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("admin.tasks.pagination.prev")}
                  disabled={page <= 1 || query.isFetching}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  <LeftOutlined />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("admin.tasks.pagination.next")}
                  disabled={page >= totalPages || query.isFetching}
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                >
                  <RightOutlined />
                </Button>
              </div>
            </div>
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
