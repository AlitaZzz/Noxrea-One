import type { ReactNode } from "react";

import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** 管理后台 KPI 卡片：标签 + 图标 + 主值 + 辅助内容。 */
export function AdminKpiCard({
  label,
  icon,
  iconClassName,
  value,
  children,
}: {
  label: string;
  icon: ReactNode;
  iconClassName?: string;
  value: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-0 py-0 shadow-none">
      <div className="flex flex-col gap-2.5 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
          <span
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground",
              iconClassName,
            )}
          >
            {icon}
          </span>
        </div>
        <div className="text-[28px] leading-none font-semibold tracking-tight tabular-nums">{value}</div>
        <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">{children}</div>
      </div>
    </Card>
  );
}

/** KPI 卡片底部统计条。 */
export function AdminKpiFoot({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2.5 text-xs text-muted-foreground">
      {children}
    </div>
  );
}

/** KPI 底部「标签 值」统计项。 */
export function AdminKpiFootStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <span className="whitespace-nowrap">
      {label} <b className="font-semibold text-foreground">{value}</b>
    </span>
  );
}
