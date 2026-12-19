"use client";

import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_TARGET_TYPES,
  isAdminAuditAction,
  isAdminAuditTargetType,
} from "@leosa/shared/admin";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { UndoOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

import { adminApi, adminErrorMessage } from "../api";
import { formatAuditUtcDateTime, formatCount, toAuditUtcIso } from "../format";
import { useAdminListSearch } from "../hooks/use-admin-list-search";
import { useAdminPagination } from "../hooks/use-admin-pagination";
import type { AdminAuditAction, AdminAuditTargetType } from "../types";
import { AdminAlert } from "./AdminAlert";
import { AdminAuditLogDetailSheet } from "./AdminAuditLogDetailSheet";
import { AdminErrorState } from "./AdminErrorState";
import { AdminListPagination } from "./AdminListPagination";
import { AdminListSearchField } from "./AdminListSearchField";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRefreshButton } from "./AdminRefreshButton";
import { UtcDateTimePicker } from "./UtcDateTimePicker";

type ActionFilter = "all" | AdminAuditAction;
type TargetTypeFilter = "all" | AdminAuditTargetType;

function TableSkeletonRows() {
  return (
    <>
      {Array.from({ length: 8 }, (_, index) => (
        <tr key={index} className="border-t">
          <td className="px-4 py-3"><Skeleton className="h-3.5 w-16" /></td>
          <td className="px-4 py-3"><Skeleton className="h-3.5 w-28" /></td>
          <td className="px-4 py-3"><Skeleton className="h-3.5 w-24" /></td>
          <td className="px-4 py-3"><Skeleton className="h-3.5 w-32" /></td>
          <td className="px-4 py-3"><Skeleton className="h-3.5 w-20" /></td>
          <td className="px-4 py-3"><Skeleton className="h-3.5 w-28" /></td>
          <td className="px-4 py-3"><Skeleton className="h-6 w-12 rounded-md" /></td>
        </tr>
      ))}
    </>
  );
}

export function AdminAuditLogsPage() {
  const { t } = useTranslation();

  const [actionFilter, setActionFilter] = useState<ActionFilter>("all");
  const [targetTypeFilter, setTargetTypeFilter] = useState<TargetTypeFilter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { page, setPage, pageSize, changePageSize, resetPage, clampPage } = useAdminPagination();
  const [detailId, setDetailId] = useState<number | null>(null);
  const detailTriggerRef = useRef<HTMLButtonElement | null>(null);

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
      "audit-logs",
      "list",
      { page, pageSize, search, action: actionFilter, targetType: targetTypeFilter, from, to },
    ],
    queryFn: ({ signal }) =>
      adminApi.listAuditLogs(
        {
          page,
          pageSize,
          search: search || undefined,
          action: actionFilter === "all" ? undefined : actionFilter,
          targetType: targetTypeFilter === "all" ? undefined : targetTypeFilter,
          from: toAuditUtcIso(from),
          to: toAuditUtcIso(to),
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  if (data) clampPage(data.total);

  const hasActiveFilters =
    searchActive ||
    actionFilter !== "all" ||
    targetTypeFilter !== "all" ||
    from !== "" ||
    to !== "";

  const resetFilters = () => {
    resetSearch();
    setActionFilter("all");
    setTargetTypeFilter("all");
    setFrom("");
    setTo("");
    resetPage();
  };

  const total = data?.total ?? 0;
  const items = data?.items ?? [];

  return (
    <div>
      <AdminPageHeader
        title={t("admin.audit.title")}
        description={t("admin.audit.description")}
        actions={
          <AdminRefreshButton
            label={t("admin.audit.refresh")}
            busy={query.isFetching}
            onClick={() => void query.refetch()}
          />
        }
      />

      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <AdminListSearchField
            value={searchInput}
            onChange={setSearchInput}
            placeholder={t("admin.audit.searchPlaceholder")}
            ariaLabel={t("admin.audit.searchLabel")}
          />

          <Select
            value={actionFilter}
            onValueChange={(value) => {
              if (value === "all" || isAdminAuditAction(value)) {
                setActionFilter(value);
                setPage(1);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[160px] text-[13px]"
              aria-label={t("admin.audit.actionFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.audit.allActions")}</SelectItem>
              {ADMIN_AUDIT_ACTIONS.map((action) => (
                <SelectItem key={action} value={action}>
                  {t(`admin.audit.action.${action}`, { defaultValue: action })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={targetTypeFilter}
            onValueChange={(value) => {
              if (value === "all" || isAdminAuditTargetType(value)) {
                setTargetTypeFilter(value);
                setPage(1);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[150px] text-[13px]"
              aria-label={t("admin.audit.targetTypeFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.audit.allTargetTypes")}</SelectItem>
              {ADMIN_AUDIT_TARGET_TYPES.map((targetType) => (
                <SelectItem key={targetType} value={targetType}>
                  {t(`admin.audit.targetType.${targetType}`, { defaultValue: targetType })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <UtcDateTimePicker
            value={from}
            onChange={(value) => {
              setFrom(value);
              setPage(1);
            }}
            label={t("admin.audit.fromFilter")}
            placeholder={t("admin.audit.fromPlaceholder")}
          />
          <UtcDateTimePicker
            value={to}
            onChange={(value) => {
              setTo(value);
              setPage(1);
            }}
            label={t("admin.audit.toFilter")}
            placeholder={t("admin.audit.toPlaceholder")}
          />

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <UndoOutlined />
              {t("admin.audit.reset")}
            </Button>
          )}

          <div className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
            {data ? t("admin.audit.total", { count: formatCount(total) }) : null}
          </div>
        </div>

        {query.isPending ? (
          <div className="scrollbar-ui overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <thead><tr className="text-xs text-muted-foreground">
                <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.id")}</th>
                <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.action")}</th>
                <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.targetType")}</th>
                <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.targetId")}</th>
                <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.operator")}</th>
                <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.ip")}</th>
                <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.createdAt")}</th>
                <th className="h-9 px-4 text-right font-medium">{t("admin.audit.columns.actions")}</th>
              </tr></thead>
              <tbody><TableSkeletonRows /></tbody>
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
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.id")}</th>
                    <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.action")}</th>
                    <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.targetType")}</th>
                    <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.targetId")}</th>
                    <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.operator")}</th>
                    <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.ip")}</th>
                    <th className="h-9 px-4 text-left font-medium">{t("admin.audit.columns.createdAt")}</th>
                    <th className="h-9 px-4 text-right font-medium">{t("admin.audit.columns.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr className="border-t">
                      <td colSpan={8} className="px-4 py-14 text-center">
                        <div className="text-[13px] font-medium">{t("admin.audit.emptyTitle")}</div>
                        <div className="mt-1 text-xs text-muted-foreground">{t("admin.audit.emptyDesc")}</div>
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => (
                      <tr
                        key={item.id}
                        className="cursor-pointer border-t transition-colors hover:bg-muted/40"
                        onClick={(event) => {
                          detailTriggerRef.current =
                            event.currentTarget.querySelector<HTMLButtonElement>('[data-slot="button"]');
                          setDetailId(item.id);
                        }}
                      >
                        <td className="px-4 py-2.5 font-mono text-xs">#{item.id}</td>
                        <td className="max-w-[200px] truncate px-4 py-2.5 text-[13px]">
                          {t(`admin.audit.action.${item.action}`, { defaultValue: item.action })}
                        </td>
                        <td className="max-w-[180px] truncate px-4 py-2.5 text-[13px]">
                          {t(`admin.audit.targetType.${item.targetType}`, { defaultValue: item.targetType })}
                        </td>
                        <td className="max-w-[200px] truncate px-4 py-2.5 font-mono text-xs">{item.targetId}</td>
                        <td className="px-4 py-2.5 text-[13px]">
                          {item.operatorUsername
                            ? `@${item.operatorUsername}`
                            : t("admin.audit.unknownUser", { id: item.operatorId })}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs">{item.ip ?? "—"}</td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatAuditUtcDateTime(item.createdAt)}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center justify-end">
                            <Button
                              ref={detailTriggerRef}
                              variant="ghost"
                              size="xs"
                              onClick={(event) => {
                                event.stopPropagation();
                                detailTriggerRef.current = event.currentTarget;
                                setDetailId(item.id);
                              }}
                            >
                              {t("admin.audit.actions.detail")}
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

      <AdminAuditLogDetailSheet
        key={detailId ?? "closed"}
        auditLogId={detailId}
        triggerRef={detailTriggerRef}
        onClose={() => setDetailId(null)}
      />
    </div>
  );
}
