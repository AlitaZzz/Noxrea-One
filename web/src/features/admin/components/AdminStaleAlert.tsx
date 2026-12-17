"use client";

import { useTranslation } from "react-i18next";

import { ReloadOutlined, WarningOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";

/** 已有快照刷新失败时的提示条：保留旧数据、展示错误与重试。 */
export function AdminStaleAlert({
  title,
  desc,
  retrying,
  onRetry,
}: {
  title: string;
  desc: string;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-500/8 px-4 py-3 text-xs"
    >
      <div className="flex min-w-0 items-start gap-2">
        <WarningOutlined className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="min-w-0">
          <div className="font-medium text-foreground">{title}</div>
          <div className="mt-0.5 leading-relaxed text-muted-foreground">{desc}</div>
        </div>
      </div>
      <Button variant="outline" size="xs" loading={retrying} onClick={onRetry}>
        {!retrying && <ReloadOutlined />}
        {t("admin.common.retry")}
      </Button>
    </div>
  );
}
