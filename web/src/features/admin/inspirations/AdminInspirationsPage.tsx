"use client";

import type { InspirationSourceRecord } from "@leosa/shared/inspirations";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ClockCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { AdminAlert } from "../components/AdminAlert";
import { AdminErrorState } from "../components/AdminErrorState";
import { AdminListSearchField } from "../components/AdminListSearchField";
import { AdminPageHeader } from "../components/AdminPageHeader";
import { AdminRefreshButton } from "../components/AdminRefreshButton";
import { formatCount, formatIsoDateTime } from "../format";
import { useAdminListSearch } from "../hooks/use-admin-list-search";
import {
  inspirationIntervalLabel,
  inspirationKindLabel,
  isActiveRunStatus,
} from "./inspiration-meta";
import { InspirationEntriesPanel } from "./InspirationEntriesPanel";
import { InspirationRunsSheet } from "./InspirationRunsSheet";
import { InspirationSourceSheet } from "./InspirationSourceSheet";
import {
  KindBadge,
  ModeBadge,
  RunStatusBadge,
  SourceEnabledBadge,
} from "./InspirationsUi";

const SOURCES_QUERY_KEY = ["admin", "inspirations", "sources"] as const;
const INSPIRATIONS_QUERY_PREFIX = ["admin", "inspirations"] as const;

type PageTab = "sources" | "entries";
type StatusFilter = "all" | "enabled" | "disabled";
const ALL = "all";

interface SourceSheetState {
  key: number;
  mode: "create" | "edit";
  sourceId: string | null;
}

let sheetKeySeq = 0;
function nextSheetKey(): number {
  sheetKeySeq += 1;
  return sheetKeySeq;
}

function localizedSourceError(
  t: TFunction,
  error: InspirationSourceRecord["lastError"],
): string | null {
  if (!error) return null;
  return String(t(`error.inspiration.${error.code}`, { defaultValue: error.message || error.code }));
}

function TableSkeleton() {
  return (
    <div className="space-y-2 p-4">
      {Array.from({ length: 6 }, (_, index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  );
}

/** 灵感来源管理页（specs/platform/inspiration-hub.md 规则 6 / 7）：来源管理与只读条目视图。 */
export function AdminInspirationsPage() {
  const { t } = useTranslation();
  const { message, notification } = useAppFeedback();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<PageTab>("sources");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(ALL);
  const { input: searchInput, setInput: setSearchInput, committed: search, reset: resetSearch, active: searchActive } =
    useAdminListSearch();

  const [sourceSheet, setSourceSheet] = useState<SourceSheetState | null>(null);
  const [runsSourceId, setRunsSourceId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InspirationSourceRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [syncingIds, setSyncingIds] = useState<ReadonlySet<string>>(() => new Set());

  const query = useQuery({
    queryKey: SOURCES_QUERY_KEY,
    queryFn: ({ signal }) => adminApi.listInspirationSources(signal),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: (current) =>
      current.state.data?.sources.some((source) => isActiveRunStatus(source.lastRun?.status))
        ? 3000
        : false,
  });

  const sources = query.data?.sources ?? [];
  const totalEntries = sources.reduce((sum, source) => sum + source.entryCount, 0);

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: INSPIRATIONS_QUERY_PREFIX });
  };

  const openCreate = () => {
    setSourceSheet({ key: nextSheetKey(), mode: "create", sourceId: null });
  };

  const openEdit = (sourceId: string) => {
    setSourceSheet({ key: nextSheetKey(), mode: "edit", sourceId });
  };

  const handleSyncNow = async (source: InspirationSourceRecord) => {
    if (syncingIds.has(source.id) || isActiveRunStatus(source.lastRun?.status)) return;
    setSyncingIds((prev) => new Set(prev).add(source.id));
    try {
      await adminApi.startInspirationSourceSync(source.id);
      message.success(t("admin.inspirations.messages.syncQueued", { name: source.name }));
      await refreshAll();
    } catch (err) {
      notification.error({
        title: t("admin.errors.actionFailed"),
        description: adminErrorMessage(err),
      });
      // 409 多为运行状态已变化：刷新列表以反映最新排队 / 运行状态，不自动重试
      await refreshAll();
    } finally {
      setSyncingIds((prev) => {
        const next = new Set(prev);
        next.delete(source.id);
        return next;
      });
    }
  };

  const handleConfirmDelete = async () => {
    const target = deleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    try {
      const result = await adminApi.deleteInspirationSource(target.id);
      setDeleteTarget(null);
      await refreshAll();
      message.success(
        t("admin.inspirations.messages.deleted", {
          name: target.name,
          count: formatCount(result.removedEntries),
        }),
      );
    } catch (err) {
      setDeleteTarget(null);
      notification.error({
        title: t("admin.errors.actionFailed"),
        description: adminErrorMessage(err),
      });
      await refreshAll();
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => {
    resetSearch();
    setStatusFilter(ALL);
  };

  const queryText = search.toLowerCase();
  const filteredSources = sources.filter((source) => {
    if (statusFilter === "enabled" && !source.enabled) return false;
    if (statusFilter === "disabled" && source.enabled) return false;
    if (!queryText) return true;
    const haystack = [
      source.name,
      source.id,
      inspirationKindLabel(t, source.kind),
      source.kind,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(queryText);
  });
  const hasFilters = searchActive || statusFilter !== ALL;

  const editingSource =
    sourceSheet?.mode === "edit"
      ? (sources.find((source) => source.id === sourceSheet.sourceId) ?? null)
      : null;
  const runsSource = runsSourceId
    ? (sources.find((source) => source.id === runsSourceId) ?? null)
    : null;

  const header = (
    <AdminPageHeader
      title={String(t("admin.inspirations.title"))}
      description={
        query.data
          ? String(
              t("admin.inspirations.descriptionWithCounts", {
                sources: formatCount(sources.length),
                entries: formatCount(totalEntries),
              }),
            )
          : String(t("admin.inspirations.descriptionBase"))
      }
      actions={
        <>
          <Button type="button" size="sm" disabled={query.isPending} onClick={openCreate}>
            <PlusOutlined />
            {t("admin.inspirations.actions.create")}
          </Button>
          <AdminRefreshButton
            label={String(t("admin.inspirations.actions.refresh"))}
            busy={query.isFetching}
            disabled={query.isPending}
            onClick={() => void refreshAll()}
          />
        </>
      }
    />
  );

  return (
    <div className="min-w-0">
      {header}

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (value === "sources" || value === "entries") setActiveTab(value);
        }}
      >
        <TabsList variant="line" aria-label={String(t("admin.inspirations.tabsLabel"))}>
          <TabsTrigger value="sources">{t("admin.inspirations.tabs.sources")}</TabsTrigger>
          <TabsTrigger value="entries">{t("admin.inspirations.tabs.entries")}</TabsTrigger>
        </TabsList>

        <TabsContent value="sources" className="mt-3">
          {query.isPending ? (
            <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
              <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
                <Skeleton className="h-8 w-full max-w-[300px]" />
                <Skeleton className="h-8 w-[128px]" />
              </div>
              <TableSkeleton />
            </Card>
          ) : query.isError && !query.data ? (
            <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
              <div className="p-4">
                <AdminErrorState
                  error={query.error}
                  onRetry={() => void query.refetch()}
                  retrying={query.isFetching}
                />
              </div>
            </Card>
          ) : (
            <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
              <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
                <AdminListSearchField
                  value={searchInput}
                  onChange={setSearchInput}
                  placeholder={String(t("admin.inspirations.sources.searchPlaceholder"))}
                  ariaLabel={String(t("admin.inspirations.sources.searchLabel"))}
                />
                <Select
                  value={statusFilter}
                  onValueChange={(value) => {
                    if (value === "all" || value === "enabled" || value === "disabled") {
                      setStatusFilter(value);
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-[128px] text-xs"
                    aria-label={String(t("admin.inspirations.sources.statusFilter"))}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      {t("admin.inspirations.sources.allStatuses")}
                    </SelectItem>
                    <SelectItem value="enabled" className="text-xs">
                      {t("admin.inspirations.sources.enabledOnly")}
                    </SelectItem>
                    <SelectItem value="disabled" className="text-xs">
                      {t("admin.inspirations.sources.disabledOnly")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                {hasFilters ? (
                  <Button variant="ghost" size="sm" onClick={resetFilters}>
                    {t("admin.inspirations.sources.reset")}
                  </Button>
                ) : null}
                <div className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
                  {t("admin.inspirations.sources.count", { count: formatCount(filteredSources.length) })}
                </div>
              </div>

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
                <table className="w-full min-w-[1080px] text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      {["source", "status", "sync", "entries", "defaults", "actions"].map((column) => (
                        <th key={column} className="h-9 px-4 text-left font-medium whitespace-nowrap">
                          {t(`admin.inspirations.sources.columns.${column}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sources.length === 0 && !hasFilters ? (
                      <tr className="border-t">
                        <td colSpan={6} className="px-4 py-14 text-center">
                          <div className="text-[13px] font-medium">
                            {t("admin.inspirations.sources.emptyTitle")}
                          </div>
                          <div className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                            {t("admin.inspirations.sources.emptyDesc")}
                          </div>
                          <div className="mt-3 flex justify-center">
                            <Button type="button" size="sm" onClick={openCreate}>
                              <PlusOutlined />
                              {t("admin.inspirations.actions.create")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ) : filteredSources.length === 0 ? (
                      <tr className="border-t">
                        <td colSpan={6} className="px-4 py-14 text-center">
                          <div className="text-[13px] font-medium">
                            {t("admin.inspirations.sources.emptyFilteredTitle")}
                          </div>
                          <div className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                            {t("admin.inspirations.sources.emptyFilteredDesc")}
                          </div>
                          <div className="mt-3 flex justify-center">
                            <Button variant="outline" size="sm" onClick={resetFilters}>
                              {t("admin.inspirations.sources.reset")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      filteredSources.map((source) => {
                        const activeRun = isActiveRunStatus(source.lastRun?.status);
                        const syncing = activeRun || syncingIds.has(source.id);
                        const errorText = localizedSourceError(t, source.lastError);
                        const tagsLine = source.defaults.tags.length
                          ? t("admin.inspirations.sources.defaultsTags", {
                              tags: source.defaults.tags.join(" · "),
                            })
                          : null;
                        return (
                          <tr key={source.id} className="border-t align-top">
                            <td className="max-w-[280px] px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-medium break-words">{source.name}</span>
                                <KindBadge kind={source.kind} />
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] break-all text-muted-foreground">
                                {source.id}
                              </div>
                              <div className="mt-1 text-[11px] text-muted-foreground">
                                {inspirationIntervalLabel(t, source.intervalMinutes)}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <SourceEnabledBadge enabled={source.enabled} />
                            </td>
                            <td className="max-w-[260px] px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
                              <div className="whitespace-nowrap">
                                {source.lastSuccessAt
                                  ? t("admin.inspirations.sources.lastSuccess", {
                                      time: formatIsoDateTime(source.lastSuccessAt),
                                    })
                                  : t("admin.inspirations.sources.neverSynced")}
                              </div>
                              <div className="whitespace-nowrap">
                                {source.nextSyncAt
                                  ? t("admin.inspirations.sources.nextSync", {
                                      time: formatIsoDateTime(source.nextSyncAt),
                                    })
                                  : t("admin.inspirations.sources.noSchedule")}
                              </div>
                              {source.lastRun ? (
                                <div className="mt-1 flex flex-wrap items-center gap-1">
                                  <RunStatusBadge status={source.lastRun.status} />
                                  <span className="whitespace-nowrap">
                                    {formatIsoDateTime(source.lastRun.createdAt)}
                                  </span>
                                </div>
                              ) : null}
                              {errorText ? (
                                <div
                                  className="mt-1 text-destructive break-words"
                                  title={source.lastError?.message ?? undefined}
                                >
                                  {t("admin.inspirations.sources.lastError", { message: errorText })}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-4 py-3 text-xs whitespace-nowrap tabular-nums">
                              {t("admin.inspirations.sources.entryCount", {
                                count: formatCount(source.entryCount),
                              })}
                            </td>
                            <td className="max-w-[200px] px-4 py-3 text-xs">
                              <div className="flex flex-wrap items-center gap-1">
                                <ModeBadge mode={source.defaults.mode} />
                                <span className="text-muted-foreground">
                                  {source.defaults.category || "—"}
                                </span>
                              </div>
                              {tagsLine ? (
                                <div className="mt-1 text-[11px] break-words text-muted-foreground">
                                  {tagsLine}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  disabled={syncing || !source.enabled}
                                  title={
                                    !source.enabled
                                      ? String(t("admin.inspirations.sources.disabledHint"))
                                      : undefined
                                  }
                                  loading={syncing}
                                  aria-label={
                                    syncing
                                      ? String(t("admin.inspirations.actions.syncing"))
                                      : undefined
                                  }
                                  onClick={() => void handleSyncNow(source)}
                                >
                                  {!syncing ? <ReloadOutlined /> : null}
                                  {syncing
                                    ? t("admin.inspirations.actions.syncing")
                                    : t("admin.inspirations.actions.syncNow")}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => setRunsSourceId(source.id)}
                                >
                                  <ClockCircleOutlined />
                                  {t("admin.inspirations.actions.viewRuns")}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => openEdit(source.id)}
                                >
                                  <EditOutlined />
                                  {t("admin.inspirations.actions.edit")}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  className={cn("text-destructive hover:text-destructive")}
                                  onClick={() => setDeleteTarget(source)}
                                >
                                  <DeleteOutlined />
                                  {t("admin.inspirations.actions.delete")}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="entries" className="mt-3">
          <InspirationEntriesPanel sources={sources} />
        </TabsContent>
      </Tabs>

      {sourceSheet && (sourceSheet.mode === "create" || editingSource) ? (
        <InspirationSourceSheet
          key={sourceSheet.key}
          mode={sourceSheet.mode}
          source={editingSource}
          onClose={() => setSourceSheet(null)}
          onSaved={() => refreshAll()}
        />
      ) : null}

      {runsSource ? (
        <InspirationRunsSheet source={runsSource} onClose={() => setRunsSourceId(null)} />
      ) : null}

      <ConfirmModal
        global
        open={deleteTarget !== null}
        title={
          deleteTarget
            ? String(t("admin.inspirations.delete.title", { name: deleteTarget.name }))
            : ""
        }
        content={
          deleteTarget
            ? String(
                t("admin.inspirations.delete.content", {
                  count: formatCount(deleteTarget.entryCount),
                }),
              )
            : ""
        }
        okText={String(t("admin.inspirations.delete.confirm"))}
        confirmVariant="destructive"
        confirmLoading={deleting}
        onOk={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
