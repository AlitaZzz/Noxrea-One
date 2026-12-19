"use client";

import { useQuery } from "@tanstack/react-query";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

import { adminApi } from "../api";
import { formatAuditUtcDateTime } from "../format";
import { AdminAlert } from "./AdminAlert";
import {
  AdminInfoField,
  AdminSheetSection,
  AdminSheetSkeleton,
} from "./AdminDetailSheetPrimitives";
import { AdminErrorState } from "./AdminErrorState";

interface Props {
  auditLogId: number | null;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

function jsonText(value: unknown): string {
  if (value === null || value === undefined) return "—";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function MonoBlock({ children }: { children: string }) {
  return (
    <pre className="scrollbar-ui max-h-64 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
      {children}
    </pre>
  );
}

/** 审计日志只读详情抽屉；关闭时由调用方重挂载以恢复 Radix 焦点与关闭动画。 */
export function AdminAuditLogDetailSheet({ auditLogId, onClose, triggerRef }: Props) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ["admin", "audit-log", auditLogId],
    queryFn: ({ signal }) => adminApi.getAuditLog(auditLogId as number, signal),
    enabled: auditLogId !== null,
    staleTime: 0,
  });
  const detail = query.data;

  return (
    <Sheet
      open={auditLogId !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        width="min(560px, 94vw)"
        className="gap-0 p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
      >
        <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
          <SheetTitle className="font-mono text-[13px] break-all">
            {detail || auditLogId !== null
            ? t("admin.audit.detail.title", { id: detail?.id ?? auditLogId })
            : ""}
          </SheetTitle>
          <SheetDescription className="truncate">
            {detail
              ? `${t("admin.audit.action." + detail.action, { defaultValue: detail.action })} · ${t("admin.audit.targetType." + detail.targetType, { defaultValue: detail.targetType })}`
              : t("admin.audit.detail.loading")}
          </SheetDescription>
        </SheetHeader>

        <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {query.isPending ? (
            <AdminSheetSkeleton sections={3} rows={3} />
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
                  title={t("admin.audit.detail.refreshFailed")}
                  retrying={query.isFetching}
                  onRetry={() => void query.refetch()}
                />
              )}
              <AdminSheetSection title={t("admin.audit.detail.overview")}>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                  <AdminInfoField label={t("admin.audit.detail.auditId")}>
                    <span className="font-mono text-xs">#{detail.id}</span>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.audit.detail.createdAt")}>
                    {formatAuditUtcDateTime(detail.createdAt)}
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.audit.detail.action")}>
                    <div className="min-w-0">
                      <div className="text-[13px]">
                        {t(`admin.audit.action.${detail.action}`, { defaultValue: detail.action })}
                      </div>
                      <div className="font-mono text-xs break-all text-muted-foreground">{detail.action}</div>
                    </div>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.audit.detail.targetType")}>
                    <div className="min-w-0">
                      <div className="text-[13px]">
                        {t(`admin.audit.targetType.${detail.targetType}`, { defaultValue: detail.targetType })}
                      </div>
                      <div className="font-mono text-xs break-all text-muted-foreground">{detail.targetType}</div>
                    </div>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.audit.detail.targetId")} className="sm:col-span-2">
                    <span className="font-mono text-xs break-all">{detail.targetId}</span>
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.audit.detail.operator")}>
                    {detail.operatorUsername
                      ? `@${detail.operatorUsername}`
                      : t("admin.audit.unknownUser", { id: detail.operatorId })}
                  </AdminInfoField>
                  <AdminInfoField label={t("admin.audit.detail.ip")}>
                    <span className="font-mono text-xs">{detail.ip ?? "—"}</span>
                  </AdminInfoField>
                </dl>
              </AdminSheetSection>
              <AdminSheetSection title={t("admin.audit.detail.before")}>
                <MonoBlock>{jsonText(detail.before)}</MonoBlock>
              </AdminSheetSection>
              <AdminSheetSection title={t("admin.audit.detail.after")}>
                <MonoBlock>{jsonText(detail.after)}</MonoBlock>
              </AdminSheetSection>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
