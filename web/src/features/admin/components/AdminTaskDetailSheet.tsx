"use client";

import { useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ExclamationCircleOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { adminApi } from "../api";
import { formatCount, formatIsoDateTime, formatTaskDuration } from "../format";
import { taskFailureLabel } from "../task-failure";
import type { AdminTaskDetail } from "../types";
import { AdminErrorState } from "./AdminErrorState";
import { isAdminTaskType, TaskStatusBadge } from "./AdminTaskBadges";

interface Props {
  taskId: string | null;
  onClose: () => void;
}

function SheetSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
      <h3 className="mb-3 text-xs font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function InfoField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-[11px] leading-4 text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 min-w-0 text-[13px] break-words">{children}</dd>
    </div>
  );
}

function MonoBlock({ children }: { children: string }) {
  return (
    <pre className="scrollbar-ui max-h-64 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
      {children}
    </pre>
  );
}

function KeyGroup({ label, keys }: { label: string; keys: string[] }) {
  if (keys.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <MonoBlock>{keys.join("\n")}</MonoBlock>
    </div>
  );
}

function SheetSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      {[0, 1, 2, 3].map((section) => (
        <div key={section} className="flex flex-col gap-2.5">
          <Skeleton className="h-3.5 w-20" />
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center justify-between gap-4">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-3.5 w-36" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function resultEmptyKey(detail: AdminTaskDetail): string {
  if (detail.status === "failed") return "admin.tasks.detail.noResultFailed";
  if (detail.status === "cancelled") return "admin.tasks.detail.noResultCancelled";
  if (detail.status === "completed") return "admin.tasks.detail.noResultCompleted";
  return "admin.tasks.detail.noResultPending";
}

function hasAnyResult(detail: AdminTaskDetail): boolean {
  return Boolean(detail.resultText) || detail.resultUrls.length > 0;
}

/**
 * 生成任务只读详情抽屉：失败分类、任务概览、提示词、参数配置、参考素材与结果。
 * 不提供任何写操作；调用方按 `taskId` 设置 `key`，切换任务时重新挂载清理状态。
 */
export function AdminTaskDetailSheet({ taskId, onClose }: Props) {
  const { t, i18n } = useTranslation();

  const query = useQuery({
    queryKey: ["admin", "task", taskId],
    queryFn: () => adminApi.getTask(taskId as string),
    enabled: taskId !== null,
    staleTime: 0,
  });
  const detail = query.data;

  const errorKey = detail?.errorCode ? `error.${detail.errorCode}` : null;
  const translatedError = errorKey && i18n.exists(errorKey) ? i18n.t(errorKey) : null;
  const failureLabel = detail
    ? taskFailureLabel(detail.errorCode, t, t("admin.tasks.detail.uncategorized"))
    : "";
  const failureCodeIsFallback = detail?.errorCode != null && failureLabel === detail.errorCode;
  const typeLabel = detail
    ? isAdminTaskType(detail.type)
      ? t(`admin.tasks.type.${detail.type}`)
      : detail.type
    : "";
  const upstreamModeLabel = detail
    ? t(`admin.tasks.upstreamMode.${detail.upstreamMode}`, {
        defaultValue: detail.upstreamMode,
      })
    : "";
  const isAsyncMode = detail?.upstreamMode === "async";
  const showNextPollAt = isAsyncMode && detail?.status === "processing";
  const hasRefs =
    detail !== undefined &&
    (detail.refImages.length > 0 || detail.refAudios.length > 0 || detail.refVideos.length > 0);

  return (
    <Sheet
      open={taskId !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent side="right" width="min(560px, 94vw)" className="gap-0 p-0">
        <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
          <SheetTitle className="flex flex-wrap items-center gap-2 text-base">
            <span className="min-w-0 font-mono text-[13px] break-all">
              {detail ? detail.id : (taskId ?? "")}
            </span>
            {detail && <TaskStatusBadge status={detail.status} />}
          </SheetTitle>
          <SheetDescription className="truncate">
            {detail
              ? `${typeLabel} · ${detail.model ?? "—"} · @${detail.username}`
              : t("admin.tasks.detail.loading")}
          </SheetDescription>
        </SheetHeader>

        <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {query.isPending ? (
            <SheetSkeleton />
          ) : query.isError && !detail ? (
            <AdminErrorState
              error={query.error}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          ) : detail ? (
            <>
              {query.isError && (
                <div
                  role="alert"
                  className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                >
                  <span>{t("admin.tasks.detail.refreshFailed")}</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    loading={query.isFetching}
                    onClick={() => void query.refetch()}
                  >
                    {t("admin.common.retry")}
                  </Button>
                </div>
              )}

              {detail.status === "failed" && (
                <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5 font-medium text-destructive">
                    <ExclamationCircleOutlined className="size-3.5 shrink-0" />
                    <span>{t("admin.tasks.detail.failureTitle")}</span>
                    <span className={failureCodeIsFallback ? "font-mono break-all" : "break-all"}>
                      {failureLabel}
                    </span>
                    {detail.errorCode && !failureCodeIsFallback && (
                      <span className="font-mono text-[11px] font-normal break-all text-destructive/70">
                        {detail.errorCode}
                      </span>
                    )}
                  </div>
                  {translatedError && (
                    <div className="mt-1.5 text-foreground/80">{translatedError}</div>
                  )}
                  <div className="mt-1.5 whitespace-pre-wrap break-words text-destructive">
                    {detail.error || t("admin.tasks.detail.noErrorMessage")}
                  </div>
                </div>
              )}

              <SheetSection title={t("admin.tasks.detail.overview")}>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                  <InfoField
                    label={t("admin.tasks.detail.taskId")}
                    className="sm:col-span-2"
                  >
                    <span className="font-mono text-xs break-all">{detail.id}</span>
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.typeModel")}>
                    {typeLabel} · {detail.model ?? "—"}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.protocol")}>
                    {detail.protocol ?? "—"}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.user")}>
                    @{detail.username}
                    {detail.displayName !== detail.username ? ` · ${detail.displayName}` : ""}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.nodeId")}>
                    <span className="font-mono text-xs break-all">{detail.nodeId || "—"}</span>
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.retries")}>
                    {formatCount(detail.retryCount)}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.duration")}>
                    {formatTaskDuration(detail.startedAt, detail.completedAt, t)}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.createdAt")}>
                    {formatIsoDateTime(detail.createdAt)}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.startedAt")}>
                    {formatIsoDateTime(detail.startedAt)}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.completedAt")}>
                    {formatIsoDateTime(detail.completedAt)}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.updatedAt")}>
                    {formatIsoDateTime(detail.updatedAt)}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.upstreamMode")}>
                    {upstreamModeLabel}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.upstreamTaskId")}>
                    <span className="font-mono text-xs break-all">
                      {detail.upstreamTaskId ?? "—"}
                    </span>
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.asyncPollRoundAttempts")}>
                    {isAsyncMode ? formatCount(detail.asyncPollRoundAttempts) : "—"}
                  </InfoField>
                  <InfoField label={t("admin.tasks.detail.nextPollAt")}>
                    {showNextPollAt ? formatIsoDateTime(detail.nextPollAt) : "—"}
                  </InfoField>
                </dl>
              </SheetSection>

              <SheetSection title={t("admin.tasks.detail.prompt")}>
                {detail.prompt ? (
                  <MonoBlock>{detail.prompt}</MonoBlock>
                ) : (
                  <p className="text-xs text-muted-foreground">{t("admin.tasks.detail.noPrompt")}</p>
                )}
              </SheetSection>

              <SheetSection title={t("admin.tasks.detail.config")}>
                <MonoBlock>{JSON.stringify(detail.config, null, 2)}</MonoBlock>
              </SheetSection>

              <SheetSection title={t("admin.tasks.detail.refs")}>
                {hasRefs ? (
                  <div className="flex flex-col gap-3">
                    <KeyGroup
                      label={t("admin.tasks.detail.refImages", {
                        count: formatCount(detail.refImages.length),
                      })}
                      keys={detail.refImages}
                    />
                    <KeyGroup
                      label={t("admin.tasks.detail.refAudios", {
                        count: formatCount(detail.refAudios.length),
                      })}
                      keys={detail.refAudios}
                    />
                    <KeyGroup
                      label={t("admin.tasks.detail.refVideos", {
                        count: formatCount(detail.refVideos.length),
                      })}
                      keys={detail.refVideos}
                    />
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">{t("admin.tasks.detail.noRefs")}</p>
                )}
              </SheetSection>

              <SheetSection title={t("admin.tasks.detail.result")}>
                {hasAnyResult(detail) ? (
                  <div className="flex flex-col gap-3">
                    {detail.resultText ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="text-[11px] text-muted-foreground">
                          {t("admin.tasks.detail.resultText")}
                        </div>
                        <MonoBlock>{detail.resultText}</MonoBlock>
                      </div>
                    ) : null}
                    <KeyGroup
                      label={t("admin.tasks.detail.resultFiles", {
                        count: formatCount(detail.resultUrls.length),
                      })}
                      keys={detail.resultUrls}
                    />
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">{t(resultEmptyKey(detail))}</p>
                )}
              </SheetSection>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
