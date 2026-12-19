"use client";

import type { ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** 详情抽屉分区：统一分隔线与标题样式。 */
export function AdminSheetSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
      <h3 className="mb-3 text-xs font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** 详情抽屉键值字段。 */
export function AdminInfoField({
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

/** 详情抽屉加载骨架。 */
export function AdminSheetSkeleton({
  sections = 3,
  rows = 3,
}: {
  sections?: number;
  rows?: number;
}) {
  return (
    <div className="flex flex-col gap-5">
      {Array.from({ length: sections }, (_, section) => (
        <div key={section} className="flex flex-col gap-2.5">
          <Skeleton className="h-3.5 w-20" />
          {Array.from({ length: rows }, (_, row) => (
            <div key={row} className="flex items-center justify-between gap-4">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-3.5 w-32" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
