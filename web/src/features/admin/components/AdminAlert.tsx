"use client";

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  ExclamationCircleOutlined,
  ReloadOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type AdminAlertTone = "error" | "warning";

interface Props {
  tone?: AdminAlertTone;
  title?: ReactNode;
  children?: ReactNode;
  retrying?: boolean;
  onRetry?: () => void;
  className?: string;
}

/** 管理后台页内提示条：错误 / 过期数据提示，可附带重试动作。 */
export function AdminAlert({
  tone = "error",
  title,
  children,
  retrying = false,
  onRetry,
  className,
}: Props) {
  const { t } = useTranslation();
  const warning = tone === "warning";
  const Icon = warning ? WarningOutlined : ExclamationCircleOutlined;

  return (
    <div
      role="alert"
      className={cn(
        "mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs",
        warning ? "border-amber-500/35 bg-amber-500/8" : "border-destructive/30 bg-destructive/5",
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <Icon
          className={cn(
            "mt-0.5 size-4 shrink-0",
            warning ? "text-amber-600 dark:text-amber-400" : "text-destructive",
          )}
        />
        <div className="min-w-0">
          {title ? <div className="font-medium text-foreground">{title}</div> : null}
          {children ? (
            <div
              className={cn(
                "leading-relaxed break-words",
                warning ? "text-muted-foreground" : "text-destructive",
                title && "mt-0.5",
              )}
            >
              {children}
            </div>
          ) : null}
        </div>
      </div>
      {onRetry ? (
        <Button variant="outline" size="xs" loading={retrying} onClick={onRetry}>
          {!retrying && <ReloadOutlined />}
          {t("admin.common.retry")}
        </Button>
      ) : null}
    </div>
  );
}
