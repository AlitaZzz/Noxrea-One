"use client";

import { cn } from "@/lib/utils";

export const ADMIN_FIELD_ERROR_CLASS = "mt-1 text-[11px] leading-snug text-destructive";

/** 管理后台字段级校验文案：显示在出错控件下方，供读屏即时播报。 */
export function AdminFieldError({
  id,
  message,
  className,
}: {
  id: string;
  message?: string | null;
  className?: string;
}) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className={cn(ADMIN_FIELD_ERROR_CLASS, className)}>
      {message}
    </p>
  );
}
