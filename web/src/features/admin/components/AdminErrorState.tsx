"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import { ExclamationCircleOutlined, ReloadOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/client";

import { adminErrorMessage } from "../api";

interface Props {
  error: unknown;
  onRetry?: () => void;
  retrying?: boolean;
}

/** 管理后台通用加载失败态：403 文案区分无权限，其余展示服务端错误详情并可重试/返回创作台。 */
export function AdminErrorState({ error, onRetry, retrying = false }: Props) {
  const { t } = useTranslation();
  const forbidden = error instanceof ApiError && error.status === 403;

  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-14 text-center"
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <ExclamationCircleOutlined className="size-5" />
      </span>
      <div className="text-base font-medium">
        {t(forbidden ? "admin.errors.forbidden" : "admin.errors.loadFailed")}
      </div>
      <p className="max-w-md text-sm text-muted-foreground">
        {forbidden ? t("admin.errors.forbiddenDesc") : adminErrorMessage(error)}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
        {onRetry && !forbidden && (
          <Button variant="outline" size="sm" onClick={onRetry} loading={retrying}>
            {!retrying && <ReloadOutlined />}
            {t("admin.common.retry")}
          </Button>
        )}
        <Button variant="ghost" size="sm" asChild>
          <Link href="/project">{t("admin.common.backToStudio")}</Link>
        </Button>
      </div>
    </div>
  );
}
