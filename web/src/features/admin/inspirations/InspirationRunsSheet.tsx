"use client";

import type { InspirationSourceRecord, InspirationSyncRunRecord } from "@leosa/shared/inspirations";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { ReloadOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

import { adminApi, adminErrorMessage } from "../api";
import { AdminAlert } from "../components/AdminAlert";
import { AdminErrorState } from "../components/AdminErrorState";
import { AdminListPagination } from "../components/AdminListPagination";
import { formatCount, formatIsoDateTime } from "../format";
import { useAdminPagination } from "../hooks/use-admin-pagination";
import {
  formatDurationMs,
  inspirationTriggerLabel,
  isActiveRunStatus,
} from "./inspiration-meta";
import { RunStatusBadge } from "./InspirationsUi";

interface InspirationRunsSheetProps {
  source: InspirationSourceRecord;
  onClose: () => void;
}

function runErrorText(t: TFunction, run: InspirationSyncRunRecord): string | null {
  if (!run.errorCode) return null;
  return String(
    t(`error.inspiration.${run.errorCode}`, {
      defaultValue: run.errorMessage || run.errorCode,
    }),
  );
}

/** 来源同步运行记录抽屉：分页只读列表，活跃运行时自动轮询刷新。 */
export function InspirationRunsSheet({ source, onClose }: InspirationRunsSheetProps) {
  const { t } = useTranslation();
  const { page, setPage, pageSize, changePageSize, clampPage } = useAdminPagination();

  const query = useQuery({
    queryKey: ["admin", "inspirations", "runs", source.id, { page, pageSize }],
    queryFn: ({ signal }) =>
      adminApi.listInspirationSourceRuns(source.id, { page, pageSize }, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
    refetchInterval: (current) =>
      current.state.data?.items.some((item) => isActiveRunStatus(item.status)) ? 3000 : false,
  });
  const data = query.data;
  if (data) clampPage(data.total);

  const total = data?.total ?? 0;
  const items = data?.items ?? [];

  return (
    <Sheet
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent side="right" width="min(920px, 100vw)" className="gap-0 p-0">
        <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
          <SheetTitle className="text-base">
            {t("admin.inspirations.runs.title")} · {source.name}
          </SheetTitle>
          <SheetDescription className="text-xs">
            {t("admin.inspirations.runs.desc", { name: source.name })}
          </SheetDescription>
        </SheetHeader>

        <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div className="text-xs text-muted-foreground">
                {data ? t("admin.inspirations.runs.count", { count: formatCount(total) }) : null}
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                loading={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {!query.isFetching ? <ReloadOutlined /> : null}
                {t("admin.inspirations.actions.refresh")}
              </Button>
            </div>

            {query.isPending ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} className="h-8 w-full" />
                ))}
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
                {query.isError ? (
                  <div className="border-b px-4 py-3">
                    <AdminAlert
                      className="mb-0"
                      retrying={query.isFetching}
                      onRetry={() => void query.refetch()}
                    >
                      {adminErrorMessage(query.error)}
                    </AdminAlert>
                  </div>
                ) : null}
                <div className="scrollbar-ui overflow-x-auto">
                  <table className="w-full min-w-[860px] text-sm">
                    <thead>
                      <tr className="text-xs text-muted-foreground">
                        {[
                          "createdAt",
                          "trigger",
                          "status",
                          "duration",
                          "created",
                          "updated",
                          "skipped",
                          "absent",
                          "error",
                        ].map((column) => (
                          <th key={column} className="h-9 px-4 text-left font-medium whitespace-nowrap">
                            {t(`admin.inspirations.runs.columns.${column}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {items.length === 0 ? (
                        <tr className="border-t">
                          <td colSpan={9} className="px-4 py-12 text-center">
                            <div className="text-[13px] font-medium">
                              {t("admin.inspirations.runs.emptyTitle")}
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {t("admin.inspirations.runs.emptyDesc")}
                            </div>
                          </td>
                        </tr>
                      ) : (
                        items.map((run) => {
                          const errorText = runErrorText(t, run);
                          return (
                            <tr key={run.id} className="border-t">
                              <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                                {formatIsoDateTime(run.createdAt)}
                              </td>
                              <td className="px-4 py-2.5 text-[13px] whitespace-nowrap">
                                {inspirationTriggerLabel(t, run.trigger)}
                              </td>
                              <td className="px-4 py-2.5">
                                <RunStatusBadge status={run.status} />
                              </td>
                              <td className="px-4 py-2.5 text-xs whitespace-nowrap tabular-nums">
                                {formatDurationMs(t, run.durationMs)}
                              </td>
                              <td className="px-4 py-2.5 text-xs tabular-nums">
                                {formatCount(run.created)}
                              </td>
                              <td className="px-4 py-2.5 text-xs tabular-nums">
                                {formatCount(run.updated)}
                              </td>
                              <td className="px-4 py-2.5 text-xs tabular-nums">
                                {formatCount(run.skipped)}
                              </td>
                              <td className="px-4 py-2.5 text-xs tabular-nums">
                                {formatCount(run.absent)}
                              </td>
                              <td className="max-w-[220px] px-4 py-2.5 text-xs break-words">
                                {errorText ? (
                                  <span className="text-destructive">{errorText}</span>
                                ) : (
                                  <span className="text-muted-foreground">
                                    {t("admin.inspirations.runs.noError")}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })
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
        </div>
      </SheetContent>
    </Sheet>
  );
}
