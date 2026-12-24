"use client";

import { isAdminRole } from "@leosa/shared/admin";
import { MAX_QUOTA_MB, quotaBytesToMb } from "@leosa/shared/quota";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { InfoCircleOutlined, LockOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import ConfirmModal from "@/components/ui/ConfirmModal";
import DestructiveConfirmModal from "@/components/ui/DestructiveConfirmModal";
import { NumberInput } from "@/components/ui/number-input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useAppFeedback } from "@/components/ui/use-app-feedback";

import { adminApi, adminErrorMessage } from "../api";
import {
  formatCount,
  formatIsoDateTime,
  formatQuotaBytes,
  formatQuotaMb,
  formatStorageBytes,
  parseFiniteNumber,
  quotaUsagePercent,
} from "../format";
import type { AdminUserDetail } from "../types";
import { AdminAlert } from "./AdminAlert";
import {
  AdminInfoField,
  AdminSheetSection,
  AdminSheetSkeleton,
} from "./AdminDetailSheetPrimitives";
import { AdminErrorState } from "./AdminErrorState";
import { AdminRoleBadge, AdminUserStatusBadge } from "./AdminUserBadges";

interface Props {
  userId: string | null;
  currentUserId: string | null;
  onClose: () => void;
  /** 写操作成功后的缓存同步（详情 + 列表刷新），可等待 */
  onChanged: (detail: AdminUserDetail) => Promise<void> | void;
}

type BusyAction = "active" | "role" | "quota" | "revoke" | null;

function quotaTextOf(quotaBytes: number | null): string {
  return quotaBytes !== null ? String(quotaBytesToMb(quotaBytes)) : "";
}

function isValidQuotaDraft(value: number | null): boolean {
  return value !== null && Number.isSafeInteger(value) && value >= 0 && value <= MAX_QUOTA_MB;
}

function StatBox({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="min-w-0 rounded-lg border px-2.5 py-2">
      <div className="truncate text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-base font-semibold tabular-nums">{value}</div>
      {sub ? <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

/**
 * 用户详情抽屉：基本信息、用量与资源与管理操作（启停 / 角色 / 专属配额 / 吊销会话）。
 * 调用方必须按 `userId` 设置 `key`，切换用户时通过重新挂载清理局部交互状态。
 */
export function AdminUserDetailSheet({ userId, currentUserId, onClose, onChanged }: Props) {
  const { t } = useTranslation();
  const { message, notification } = useAppFeedback();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["admin", "user", userId],
    queryFn: ({ signal }) => adminApi.getUser(userId as string, signal),
    enabled: userId !== null,
    staleTime: 0,
  });
  const detail = query.data;

  const [busy, setBusy] = useState<BusyAction>(null);
  const [disableConfirmOpen, setDisableConfirmOpen] = useState(false);
  const [revokeConfirmOpen, setRevokeConfirmOpen] = useState(false);
  // 配额草稿绑定服务端基线：基线变化（保存成功或服务端刷新）时丢弃旧草稿，
  // 避免配额被清空回旧基线后，历史草稿因基线键相同而"复活"
  const quotaBaseline = quotaTextOf(detail?.quotaOverrideBytes ?? null);
  const [quotaEdit, setQuotaEdit] = useState<{ baseline: string; value: string } | null>(null);
  if (quotaEdit !== null && quotaEdit.baseline !== quotaBaseline) {
    setQuotaEdit(null);
  }
  const quotaDraft =
    quotaEdit !== null && quotaEdit.baseline === quotaBaseline ? quotaEdit.value : quotaBaseline;
  const setQuotaDraft = (value: string) => setQuotaEdit({ baseline: quotaBaseline, value });

  const unlimitedLabel = t("admin.common.unlimited");

  /** 操作失败后以服务端状态为准：重新拉取详情并刷新列表，刷新失败显式提示。 */
  const refreshAfterFailure = async () => {
    const [detailRefresh] = await Promise.all([
      query.refetch(),
      queryClient.invalidateQueries({ queryKey: ["admin", "users"] }),
    ]);
    if (detailRefresh.isError) {
      notification.error({
        title: t("admin.errors.loadFailed"),
        description: adminErrorMessage(detailRefresh.error),
      });
    }
  };

  const runAction = async (
    action: Exclude<BusyAction, null>,
    run: () => Promise<AdminUserDetail>,
    successMessage: string,
  ): Promise<AdminUserDetail | null> => {
    if (busy !== null) return null;
    setBusy(action);
    try {
      let updated: AdminUserDetail;
      try {
        updated = await run();
      } catch (error) {
        notification.error({
          title: t("admin.errors.actionFailed"),
          description: adminErrorMessage(error),
        });
        await refreshAfterFailure();
        return null;
      }
      message.success(successMessage);
      try {
        await onChanged(updated);
      } catch (error) {
        notification.error({
          title: t("admin.errors.loadFailed"),
          description: adminErrorMessage(error),
        });
      }
      return updated;
    } finally {
      setBusy(null);
    }
  };

  const handleActiveChange = (checked: boolean) => {
    if (!detail || busy !== null || checked === detail.isActive) return;
    if (!checked) {
      setDisableConfirmOpen(true);
      return;
    }
    void runAction(
      "active",
      () => adminApi.setUserActive(detail.id, true),
      t("admin.users.messages.enabled", { username: detail.username }),
    );
  };

  const handleConfirmDisable = () => {
    if (!detail) return;
    void (async () => {
      await runAction(
        "active",
        () => adminApi.setUserActive(detail.id, false),
        t("admin.users.messages.disabled", { username: detail.username }),
      );
      // 与列表页一致：操作完成即关闭确认框；失败时由详情区提示错误并展示服务端最新状态
      setDisableConfirmOpen(false);
    })();
  };

  const handleRoleChange = (value: string) => {
    if (!detail || busy !== null || !isAdminRole(value) || value === detail.role) return;
    void runAction(
      "role",
      () => adminApi.setUserRole(detail.id, value),
      t("admin.users.messages.roleChanged", {
        username: detail.username,
        role: t(`admin.users.role.${value}`),
      }),
    );
  };

  const trimmedQuota = quotaDraft.trim();
  const quotaNumber = /^\d+$/.test(trimmedQuota) ? Number(trimmedQuota) : null;
  const quotaValid = quotaNumber !== null && isValidQuotaDraft(quotaNumber);
  const quotaShowInvalid = trimmedQuota !== "" && !quotaValid;

  const handleSaveQuota = () => {
    if (!detail || busy !== null || !quotaValid || quotaNumber === null) return;
    void runAction(
      "quota",
      () => adminApi.setUserQuota(detail.id, quotaNumber),
      t("admin.users.messages.quotaSet", { username: detail.username }),
    );
  };

  const handleClearQuota = () => {
    if (!detail || busy !== null || detail.quotaOverrideBytes === null) return;
    void runAction(
      "quota",
      () => adminApi.setUserQuota(detail.id, null),
      t("admin.users.messages.quotaCleared", { username: detail.username }),
    );
  };

  const handleRevoke = async (): Promise<boolean> => {
    if (!detail) return false;
    const updated = await runAction(
      "revoke",
      () => adminApi.revokeUserSessions(detail.id),
      t("admin.users.messages.sessionsRevoked", { username: detail.username }),
    );
    return updated !== null;
  };

  const isSelf = detail !== undefined && currentUserId === detail.id;

  return (
    <Sheet
      open={userId !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && busy === null) onClose();
      }}
    >
      <SheetContent
        side="right"
        width="min(560px, 94vw)"
        className="gap-0 p-0"
      >
        <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
          <SheetTitle className="flex flex-wrap items-center gap-2 text-base">
            <span className="truncate">
              {detail ? `@${detail.username}` : t("admin.users.actions.detail")}
            </span>
            {detail && <AdminRoleBadge role={detail.role} />}
            {detail && <AdminUserStatusBadge active={detail.isActive} />}
          </SheetTitle>
          <SheetDescription className="truncate">
            {detail ? detail.displayName : t("admin.users.detail.loading")}
          </SheetDescription>
        </SheetHeader>

        <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {query.isPending ? (
            <AdminSheetSkeleton sections={3} rows={4} />
          ) : query.isError && !detail ? (
            <AdminErrorState
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          ) : detail ? (
            <>
              {query.isError && (
                <AdminAlert
                  tone="warning"
                  title={t("admin.users.detail.refreshFailed")}
                  retrying={query.isFetching}
                  onRetry={() => void query.refetch()}
                >
                  {adminErrorMessage(query.error)}
                </AdminAlert>
              )}
              <AdminSheetSection title={t("admin.users.detail.basic")}>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                  <AdminInfoField label={t("admin.users.detail.userId")}>
                    <span className="font-mono text-xs">#{detail.id}</span>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.users.detail.username")}>
                    <span className="block truncate">@{detail.username}</span>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.users.detail.displayName")}>
                    <span className="block truncate">{detail.displayName}</span>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.users.detail.email")}>
                    <span className="block truncate">
                      {detail.email ?? (
                        <span className="text-muted-foreground">{t("admin.users.noEmail")}</span>
                      )}
                    </span>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.users.detail.createdAt")}>
                    <span className="tabular-nums">{formatIsoDateTime(detail.createdAt)}</span>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.users.detail.lastLogin")}>
                    <span className="tabular-nums">
                      {detail.lastLoginAt ? (
                        formatIsoDateTime(detail.lastLoginAt)
                      ) : (
                        <span className="text-muted-foreground">{t("admin.users.noLastLogin")}</span>
                      )}
                    </span>
                  </AdminInfoField>
                </dl>
              </AdminSheetSection>

              <AdminSheetSection title={t("admin.users.detail.usage")}>
                {(() => {
                  const quotaPct = quotaUsagePercent(detail.usedBytes, detail.effectiveQuotaBytes);
                  return (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <span className="text-muted-foreground">
                          {t("admin.users.detail.storageUsed")}
                        </span>
                        <span className="font-medium tabular-nums">
                          {formatStorageBytes(detail.usedBytes)}
                          {" / "}
                          {detail.effectiveQuotaBytes !== null
                            ? formatStorageBytes(detail.effectiveQuotaBytes)
                            : unlimitedLabel}
                        </span>
                      </div>
                      {quotaPct !== null && (
                        <>
                          <Progress value={Math.min(100, quotaPct)} className="h-1.5" />
                          <div className="text-xs text-muted-foreground">
                            {t("admin.users.detail.quotaUsage", { pct: Math.round(quotaPct) })}
                          </div>
                        </>
                      )}
                      <div className="text-xs text-muted-foreground">
                        {detail.quotaSource === "override"
                          ? t("admin.users.detail.quotaOverride", {
                              quota: formatQuotaBytes(detail.quotaOverrideBytes, unlimitedLabel),
                              globalQuota: formatQuotaMb(detail.globalQuotaMb, unlimitedLabel),
                            })
                          : t("admin.users.detail.quotaFollowGlobal", {
                              quota: formatQuotaMb(detail.globalQuotaMb, unlimitedLabel),
                            })}
                      </div>
                    </div>
                  );
                })()}
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <StatBox
                    label={t("admin.users.detail.projects")}
                    value={formatCount(detail.projectCount)}
                  />
                  <StatBox
                    label={t("admin.users.detail.tasks")}
                    value={formatCount(detail.taskCount)}
                    sub={t("admin.users.detail.tasksCompleted", {
                      count: formatCount(detail.completedTaskCount),
                    })}
                  />
                  <StatBox
                    label={t("admin.users.detail.fileCountLabel")}
                    value={formatCount(detail.fileCount)}
                  />
                </div>
              </AdminSheetSection>

              <AdminSheetSection title={t("admin.users.detail.actions")}>
                <div className="flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium">
                        {t("admin.users.detail.activeTitle")}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {t("admin.users.detail.activeDesc")}
                      </div>
                    </div>
                    <Switch
                      checked={detail.isActive}
                      disabled={isSelf || busy !== null}
                      aria-label={t("admin.users.detail.activeTitle")}
                      onCheckedChange={handleActiveChange}
                    />
                  </div>
                  {isSelf && (
                    <div className="flex items-start gap-1.5 rounded-lg bg-muted/60 px-2.5 py-2 text-xs text-muted-foreground">
                      <InfoCircleOutlined className="mt-0.5 size-3.5 shrink-0" />
                      <span>{t("admin.users.detail.selfHint")}</span>
                    </div>
                  )}

                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium">
                        {t("admin.users.detail.roleTitle")}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {t("admin.users.detail.roleDesc")}
                      </div>
                    </div>
                    <Select
                      value={detail.role}
                      disabled={isSelf || busy !== null}
                      onValueChange={handleRoleChange}
                    >
                      <SelectTrigger
                        size="sm"
                        className="w-[118px] shrink-0"
                        aria-label={t("admin.users.detail.roleTitle")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="user">{t("admin.users.role.user")}</SelectItem>
                        <SelectItem value="admin">{t("admin.users.role.admin")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <div className="text-[13px] font-medium">
                      {t("admin.users.detail.quotaTitle")}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {detail.quotaSource === "override"
                        ? t("admin.users.detail.quotaDescOverride", {
                            quota: formatQuotaBytes(detail.quotaOverrideBytes, unlimitedLabel),
                          })
                        : t("admin.users.detail.quotaDescFollow", {
                            quota: formatQuotaMb(detail.globalQuotaMb, unlimitedLabel),
                          })}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                      <NumberInput
                        value={parseFiniteNumber(quotaDraft)}
                        min={0}
                        precision={0}
                        controls={false}
                        validate={isValidQuotaDraft}
                        disabled={busy !== null}
                        placeholder={t("admin.users.detail.quotaPlaceholder")}
                        aria-label={t("admin.users.detail.quotaInputLabel")}
                        aria-invalid={quotaShowInvalid || undefined}
                        aria-describedby={quotaShowInvalid ? "user-quota-error" : undefined}
                        className="h-8 w-[150px] shrink-0 [&>input]:h-8 [&>input]:text-sm [&>input]:tabular-nums"
                        onDraftChange={setQuotaDraft}
                        onPressEnter={(event) => event.currentTarget.blur()}
                        onCommit={(next) =>
                          setQuotaDraft(next === null ? quotaBaseline : String(next))
                        }
                        onDraftCancel={() => setQuotaDraft(quotaBaseline)}
                      />
                      <Button
                        size="sm"
                        disabled={busy !== null || !quotaValid || quotaNumber === null}
                        loading={busy === "quota"}
                        onClick={handleSaveQuota}
                      >
                        {t("admin.users.detail.quotaSave")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy !== null || detail.quotaOverrideBytes === null}
                        onClick={handleClearQuota}
                      >
                        {t("admin.users.detail.quotaClear")}
                      </Button>
                    </div>
                    {quotaShowInvalid && (
                      <div id="user-quota-error" role="alert" className="mt-1.5 text-xs text-destructive">
                        {t("admin.users.detail.quotaInvalid", { max: MAX_QUOTA_MB })}
                      </div>
                    )}
                  </div>

                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium">
                        {t("admin.users.detail.revokeTitle")}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {t("admin.users.detail.revokeDesc")}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="destructive"
                      className="shrink-0"
                      disabled={busy !== null}
                      onClick={() => setRevokeConfirmOpen(true)}
                    >
                      {t("admin.users.detail.revoke")}
                    </Button>
                  </div>

                  <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
                    <LockOutlined className="mt-0.5 size-3.5 shrink-0" />
                    <span>{t("admin.users.detail.auditHint")}</span>
                  </div>
                </div>
              </AdminSheetSection>

              <ConfirmModal
                global
                open={disableConfirmOpen}
                title={t("admin.users.disableConfirm.title", { username: detail.username })}
                content={t("admin.users.disableConfirm.content")}
                okText={t("admin.users.disableConfirm.confirm")}
                confirmVariant="destructive"
                confirmLoading={busy === "active"}
                onOk={handleConfirmDisable}
                onCancel={() => {
                  if (busy === null) setDisableConfirmOpen(false);
                }}
              />

              <DestructiveConfirmModal
                global
                open={revokeConfirmOpen}
                title={t("admin.users.detail.revokeConfirmTitle", { username: detail.username })}
                description={t("admin.users.detail.revokeConfirmContent")}
                confirmText={t("admin.users.detail.revokeConfirm")}
                onConfirm={handleRevoke}
                onCancel={() => setRevokeConfirmOpen(false)}
              />
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
