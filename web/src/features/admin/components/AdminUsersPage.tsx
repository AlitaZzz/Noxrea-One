"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import { LeftOutlined, RightOutlined, UndoOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { useSessionUser } from "@/entities/user";

import { adminApi, adminErrorMessage } from "../api";
import { formatCount, formatIsoDateTime, formatStorageBytes } from "../format";
import { useAdminListSearch } from "../hooks/use-admin-list-search";
import type { AdminRole, AdminUserDetail, AdminUserListItem, AdminUserStatus } from "../types";
import { AdminErrorState } from "./AdminErrorState";
import { AdminListSearchField } from "./AdminListSearchField";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRefreshButton } from "./AdminRefreshButton";
import { AdminRoleBadge, AdminUserStatusBadge } from "./AdminUserBadges";
import { AdminUserDetailSheet } from "./AdminUserDetailSheet";

type RoleFilter = "all" | AdminRole;
type StatusFilter = "all" | AdminUserStatus;

const PAGE_SIZES = [10, 20, 50] as const;

function TableSkeletonRows() {
  return (
    <>
      {Array.from({ length: 8 }, (_, index) => (
        <tr key={index} className="border-t">
          <td className="px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Skeleton className="size-8 rounded-full" />
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-28" />
                <Skeleton className="h-3 w-36" />
              </div>
            </div>
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-4 w-14 rounded-md" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-4 w-14 rounded-md" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-20" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-8" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-8" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-3.5 w-20" />
          </td>
          <td className="px-4 py-3">
            <Skeleton className="h-6 w-20 rounded-md" />
          </td>
        </tr>
      ))}
    </>
  );
}

export function AdminUsersPage() {
  const { t } = useTranslation();
  const { message, notification } = useAppFeedback();
  const queryClient = useQueryClient();
  const sessionUser = useSessionUser();

  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(20);

  const [detailUserId, setDetailUserId] = useState<number | null>(null);
  const [pendingDisable, setPendingDisable] = useState<AdminUserListItem | null>(null);
  const [rowBusyId, setRowBusyId] = useState<number | null>(null);

  const handleSearchCommit = useCallback(() => setPage(1), []);
  const {
    input: searchInput,
    setInput: setSearchInput,
    committed: search,
    reset: resetSearch,
    active: searchActive,
  } = useAdminListSearch({ onCommit: handleSearchCommit });

  const query = useQuery({
    queryKey: ["admin", "users", { page, pageSize, search, role: roleFilter, status: statusFilter }],
    queryFn: () =>
      adminApi.listUsers({
        page,
        pageSize,
        search: search || undefined,
        role: roleFilter === "all" ? undefined : roleFilter,
        status: statusFilter === "all" ? undefined : statusFilter,
      }),
    placeholderData: keepPreviousData,
  });
  const data = query.data;

  // 数据量变化（如筛选或状态翻转）导致当前页越界时回退到末页：
  // 渲染期按官方模式调整同组件状态，React 会立即以新页码重渲染，不会提交越界页
  if (data) {
    const maxPage = Math.max(1, Math.ceil(data.total / pageSize));
    if (page > maxPage) setPage(maxPage);
  }

  const handleUserChanged = async (detail: AdminUserDetail): Promise<void> => {
    queryClient.setQueryData(["admin", "user", detail.id], detail);
    await queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
  };

  const handleConfirmDisable = async () => {
    const target = pendingDisable;
    if (!target || rowBusyId !== null) return;
    setRowBusyId(target.id);
    try {
      const updated = await adminApi.setUserActive(target.id, false);
      await handleUserChanged(updated);
      message.success(t("admin.users.messages.disabled", { username: target.username }));
      setPendingDisable(null);
    } catch (error) {
      notification.error({
        title: t("admin.errors.actionFailed"),
        description: adminErrorMessage(error),
      });
      setPendingDisable(null);
      await queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
    } finally {
      setRowBusyId(null);
    }
  };

  const handleEnable = async (user: AdminUserListItem) => {
    if (rowBusyId !== null) return;
    setRowBusyId(user.id);
    try {
      const updated = await adminApi.setUserActive(user.id, true);
      await handleUserChanged(updated);
      message.success(t("admin.users.messages.enabled", { username: user.username }));
    } catch (error) {
      notification.error({
        title: t("admin.errors.actionFailed"),
        description: adminErrorMessage(error),
      });
      await queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
    } finally {
      setRowBusyId(null);
    }
  };

  const resetFilters = () => {
    resetSearch();
    setRoleFilter("all");
    setStatusFilter("all");
    setPage(1);
  };

  const hasActiveFilters = searchActive || roleFilter !== "all" || statusFilter !== "all";
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  const items = data?.items ?? [];

  return (
    <div>
      <AdminPageHeader
        title={t("admin.users.title")}
        description={t("admin.users.description")}
        actions={
          <AdminRefreshButton
            label={t("admin.overview.refresh")}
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
            placeholder={t("admin.users.searchPlaceholder")}
            ariaLabel={t("admin.users.searchLabel")}
          />

          <Select
            value={roleFilter}
            onValueChange={(value) => {
              if (value === "all" || value === "admin" || value === "user") {
                setRoleFilter(value);
                setPage(1);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[128px] text-[13px]"
              aria-label={t("admin.users.roleFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.users.allRoles")}</SelectItem>
              <SelectItem value="admin">{t("admin.users.role.admin")}</SelectItem>
              <SelectItem value="user">{t("admin.users.role.user")}</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(value) => {
              if (value === "all" || value === "active" || value === "disabled") {
                setStatusFilter(value);
                setPage(1);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-[128px] text-[13px]"
              aria-label={t("admin.users.statusFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin.users.allStatuses")}</SelectItem>
              <SelectItem value="active">{t("admin.users.status.active")}</SelectItem>
              <SelectItem value="disabled">{t("admin.users.status.disabled")}</SelectItem>
            </SelectContent>
          </Select>

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <UndoOutlined />
              {t("admin.users.reset")}
            </Button>
          )}

          <div className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
            {data ? t("admin.users.total", { count: formatCount(total) }) : null}
          </div>
        </div>

        {query.isPending ? (
          <div className="scrollbar-ui overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.users.columns.user")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.users.columns.role")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.users.columns.status")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.users.columns.storage")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.users.columns.projects")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.users.columns.tasks")}
                  </th>
                  <th className="h-9 px-4 text-left font-medium">
                    {t("admin.users.columns.lastLogin")}
                  </th>
                  <th className="h-9 px-4 text-right font-medium">
                    {t("admin.users.columns.actions")}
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
              <table className="w-full min-w-[860px] text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.users.columns.user")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.users.columns.role")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.users.columns.status")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.users.columns.storage")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.users.columns.projects")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.users.columns.tasks")}
                    </th>
                    <th className="h-9 px-4 text-left font-medium">
                      {t("admin.users.columns.lastLogin")}
                    </th>
                    <th className="h-9 px-4 text-right font-medium">
                      {t("admin.users.columns.actions")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr className="border-t">
                      <td colSpan={8} className="px-4 py-14 text-center">
                        <div className="text-[13px] font-medium">
                          {t("admin.users.emptyTitle")}
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {t("admin.users.emptyDesc")}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    items.map((user) => {
                      const busy = rowBusyId === user.id;
                      const isSelf = sessionUser?.id === user.id;
                      const initial = (user.displayName || user.username).slice(0, 1).toUpperCase();
                      return (
                        <tr
                          key={user.id}
                          className="cursor-pointer border-t transition-colors hover:bg-muted/40"
                          onClick={() => setDetailUserId(user.id)}
                        >
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <span
                                aria-hidden="true"
                                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
                              >
                                {initial}
                              </span>
                              <div className="min-w-0">
                                <div className="max-w-[220px] truncate text-[13px] font-medium">
                                  {user.displayName}
                                </div>
                                <div className="max-w-[220px] truncate text-xs text-muted-foreground">
                                  @{user.username}
                                  {user.email ? ` · ${user.email}` : ""}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <AdminRoleBadge role={user.role} />
                          </td>
                          <td className="px-4 py-2.5">
                            <AdminUserStatusBadge active={user.isActive} />
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="text-[13px] tabular-nums">
                              {formatStorageBytes(user.usedBytes)}
                            </div>
                            <div className="text-xs whitespace-nowrap text-muted-foreground">
                              {t("admin.users.ofQuota", {
                                quota:
                                  user.effectiveQuotaBytes !== null
                                    ? formatStorageBytes(user.effectiveQuotaBytes)
                                    : t("admin.common.unlimited"),
                              })}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-[13px] tabular-nums">
                            {formatCount(user.projectCount)}
                          </td>
                          <td className="px-4 py-2.5 text-[13px] tabular-nums">
                            {formatCount(user.taskCount)}
                          </td>
                          <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground">
                            {user.lastLoginAt ? (
                              <span className="tabular-nums">
                                {formatIsoDateTime(user.lastLoginAt)}
                              </span>
                            ) : (
                              t("admin.users.noLastLogin")
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setDetailUserId(user.id);
                                }}
                              >
                                {t("admin.users.actions.detail")}
                              </Button>
                              {user.isActive ? (
                                isSelf ? (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span
                                        tabIndex={0}
                                        className="inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                                        onClick={(event) => event.stopPropagation()}
                                      >
                                        <Button
                                          variant="ghost"
                                          size="xs"
                                          className="text-destructive hover:text-destructive"
                                          disabled
                                        >
                                          {t("admin.users.actions.disable")}
                                        </Button>
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent>{t("admin.users.detail.selfHint")}</TooltipContent>
                                  </Tooltip>
                                ) : (
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    className="text-destructive hover:text-destructive"
                                    disabled={rowBusyId !== null}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      setPendingDisable(user);
                                    }}
                                  >
                                    {t("admin.users.actions.disable")}
                                  </Button>
                                )
                              ) : (
                                <Button
                                  variant="outline"
                                  size="xs"
                                  disabled={rowBusyId !== null}
                                  loading={busy}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    void handleEnable(user);
                                  }}
                                >
                                  {t("admin.users.actions.enable")}
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
              <span className="whitespace-nowrap">
                {t("admin.users.pagination.summary", {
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
                    aria-label={t("admin.users.pagination.pageSize")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAGE_SIZES.map((size) => (
                      <SelectItem key={size} value={String(size)} className="text-xs">
                        {t("admin.users.pagination.pageSizeOption", { size })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="px-1 whitespace-nowrap tabular-nums">
                  {t("admin.users.pagination.page", { page, totalPages })}
                </span>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("admin.users.pagination.prev")}
                  disabled={page <= 1 || query.isFetching}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  <LeftOutlined />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("admin.users.pagination.next")}
                  disabled={page >= totalPages || query.isFetching}
                  onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                >
                  <RightOutlined />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      <ConfirmModal
        open={pendingDisable !== null}
        title={
          pendingDisable
            ? t("admin.users.disableConfirm.title", { username: pendingDisable.username })
            : ""
        }
        content={t("admin.users.disableConfirm.content")}
        okText={t("admin.users.disableConfirm.confirm")}
        confirmVariant="destructive"
        confirmLoading={pendingDisable !== null && rowBusyId === pendingDisable.id}
        onOk={() => void handleConfirmDisable()}
        onCancel={() => {
          if (rowBusyId === null) setPendingDisable(null);
        }}
      />

      <AdminUserDetailSheet
        key={detailUserId ?? "none"}
        userId={detailUserId}
        currentUserId={sessionUser?.id ?? null}
        onClose={() => setDetailUserId(null)}
        onChanged={handleUserChanged}
      />
    </div>
  );
}
