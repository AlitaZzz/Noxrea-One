"use client";

import {
  INSPIRATION_COVER_STATUSES,
  INSPIRATION_MODES,
  type InspirationAdminEntryRecord,
  type InspirationCoverStatus,
  type InspirationMode,
  type InspirationSourceRecord,
  isSafeInspirationSourceUrl,
} from "@leosa/shared/inspirations";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { PictureOutlined, UndoOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

import { adminApi, adminErrorMessage } from "../api";
import { AdminAlert } from "../components/AdminAlert";
import { AdminErrorState } from "../components/AdminErrorState";
import { AdminListPagination } from "../components/AdminListPagination";
import { formatCount, formatIsoDateTime } from "../format";
import { useAdminPagination } from "../hooks/use-admin-pagination";
import {
  inspirationCoverStatusLabel,
  inspirationModeLabel,
} from "./inspiration-meta";
import { CoverStatusBadge, ModeBadge } from "./InspirationsUi";

const ALL = "all";

interface InspirationEntriesPanelProps {
  sources: readonly InspirationSourceRecord[];
}

function EntryThumb({ entry }: { entry: InspirationAdminEntryRecord }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = entry.coverUrl !== null && failedUrl !== entry.coverUrl;
  return (
    <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40">
      {showImage && entry.coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- 自有封面接口流，不经 Next 图片优化
        <img
          src={entry.coverUrl}
          alt=""
          loading="lazy"
          className="size-full object-cover"
          onError={() => setFailedUrl(entry.coverUrl)}
        />
      ) : (
        <PictureOutlined className="size-4 text-muted-foreground" />
      )}
    </span>
  );
}

/** 管理后台只读条目视图：按来源 / 类型 / 封面状态筛选并分页，不提供任何写操作。 */
export function InspirationEntriesPanel({ sources }: InspirationEntriesPanelProps) {
  const { t } = useTranslation();
  const { page, setPage, pageSize, changePageSize, clampPage, resetPage } = useAdminPagination();

  const [sourceFilter, setSourceFilter] = useState<string>(ALL);
  const [modeFilter, setModeFilter] = useState<string>(ALL);
  const [coverFilter, setCoverFilter] = useState<string>(ALL);

  const activeSourceFilter =
    sourceFilter !== ALL && !sources.some((source) => source.id === sourceFilter) ? ALL : sourceFilter;
  const querySource = activeSourceFilter === ALL ? undefined : activeSourceFilter;
  const queryMode = modeFilter === ALL ? undefined : (modeFilter as InspirationMode);
  const queryCover = coverFilter === ALL ? undefined : (coverFilter as InspirationCoverStatus);
  const hasFilters = querySource !== undefined || queryMode !== undefined || queryCover !== undefined;

  const query = useQuery({
    queryKey: [
      "admin",
      "inspirations",
      "entries",
      { page, pageSize, source: querySource, mode: queryMode, coverStatus: queryCover },
    ],
    queryFn: ({ signal }) =>
      adminApi.listInspirationEntries(
        {
          page,
          pageSize,
          source: querySource,
          mode: queryMode,
          coverStatus: queryCover,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const data = query.data;
  if (data) clampPage(data.total);

  const total = data?.total ?? 0;
  const items = data?.items ?? [];

  const resetFilters = () => {
    setSourceFilter(ALL);
    setModeFilter(ALL);
    setCoverFilter(ALL);
    resetPage();
  };

  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <Select
          value={activeSourceFilter}
          onValueChange={(value) => {
            setSourceFilter(value);
            resetPage();
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[160px] text-xs"
            aria-label={String(t("admin.inspirations.entries.sourceFilter"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL} className="text-xs">
              {t("admin.inspirations.entries.allSources")}
            </SelectItem>
            {sources.map((source) => (
              <SelectItem key={source.id} value={source.id} className="text-xs">
                {source.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={modeFilter}
          onValueChange={(value) => {
            setModeFilter(value);
            resetPage();
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[122px] text-xs"
            aria-label={String(t("admin.inspirations.entries.modeFilter"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL} className="text-xs">
              {t("admin.inspirations.entries.allModes")}
            </SelectItem>
            {INSPIRATION_MODES.map((mode) => (
              <SelectItem key={mode} value={mode} className="text-xs">
                {inspirationModeLabel(t, mode)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={coverFilter}
          onValueChange={(value) => {
            setCoverFilter(value);
            resetPage();
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[150px] text-xs"
            aria-label={String(t("admin.inspirations.entries.coverFilter"))}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL} className="text-xs">
              {t("admin.inspirations.entries.allCoverStatuses")}
            </SelectItem>
            {INSPIRATION_COVER_STATUSES.map((status) => (
              <SelectItem key={status} value={status} className="text-xs">
                {inspirationCoverStatusLabel(t, status)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {hasFilters ? (
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            <UndoOutlined />
            {t("admin.inspirations.entries.reset")}
          </Button>
        ) : null}

        <div className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
          {data ? t("admin.inspirations.entries.count", { count: formatCount(total) }) : null}
        </div>
      </div>

      <div className="border-b px-4 py-2 text-[11px] text-muted-foreground">
        {t("admin.inspirations.entries.readOnlyNote")}
      </div>

      {query.isPending ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-11 w-full" />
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
            <table className="w-full min-w-[1040px] text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  {["entry", "source", "mode", "category", "cover", "signature", "publishedAt", "firstSeenAt", "link"].map(
                    (column) => (
                      <th key={column} className="h-9 px-4 text-left font-medium whitespace-nowrap">
                        {t(`admin.inspirations.entries.columns.${column}`)}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr className="border-t">
                    <td colSpan={9} className="px-4 py-14 text-center">
                      <div className="text-[13px] font-medium">
                        {hasFilters
                          ? t("admin.inspirations.entries.emptyFilteredTitle")
                          : t("admin.inspirations.entries.emptyTitle")}
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {hasFilters
                          ? t("admin.inspirations.entries.emptyFilteredDesc")
                          : t("admin.inspirations.entries.emptyDesc")}
                      </div>
                      {hasFilters ? (
                        <Button variant="outline" size="sm" className="mt-3" onClick={resetFilters}>
                          {t("admin.inspirations.entries.reset")}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ) : (
                  items.map((entry) => {
                    const visibleTags = entry.tags.slice(0, 3);
                    const hiddenTags = entry.tags.length - visibleTags.length;
                    const signature = [entry.credit, entry.license].filter(Boolean).join(" · ");
                    return (
                      <tr key={entry.id} className="border-t align-top">
                        <td className="max-w-[340px] px-4 py-2.5">
                          <div className="flex items-start gap-2.5">
                            <EntryThumb entry={entry} />
                            <div className="min-w-0">
                              <div className="line-clamp-2 text-[13px] font-medium">{entry.title}</div>
                              <div className="mt-0.5 font-mono text-[11px] break-all text-muted-foreground">
                                {entry.id}
                              </div>
                              {entry.tags.length > 0 ? (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {visibleTags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                  {hiddenTags > 0 ? (
                                    <span className="text-[10px] text-muted-foreground">
                                      {t("admin.inspirations.entries.tagsMore", { count: hiddenTags })}
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="max-w-[140px] px-4 py-2.5 text-xs break-words">
                          {entry.sourceName}
                        </td>
                        <td className="px-4 py-2.5">
                          <ModeBadge mode={entry.mode} />
                        </td>
                        <td className="max-w-[120px] px-4 py-2.5 text-xs break-words">{entry.category}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-col items-start gap-1">
                            <CoverStatusBadge status={entry.coverStatus} />
                            {entry.coverStatus === "failed" && entry.coverAttempts > 0 ? (
                              <span className="text-[10px] text-muted-foreground">
                                {t("admin.inspirations.entries.coverAttempts", {
                                  count: entry.coverAttempts,
                                })}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="max-w-[180px] px-4 py-2.5 text-xs break-words">
                          {signature || t("admin.inspirations.entries.noCredit")}
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatIsoDateTime(entry.publishedAt)}
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatIsoDateTime(entry.firstSeenAt)}
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                          {isSafeInspirationSourceUrl(entry.sourceUrl) ? (
                            <a
                              href={entry.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary underline-offset-4 hover:underline"
                            >
                              {t("admin.inspirations.entries.sourceLink")}
                            </a>
                          ) : (
                            <span className="text-muted-foreground">—</span>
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
  );
}
