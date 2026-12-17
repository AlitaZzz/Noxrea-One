import type { ReactNode } from "react";

import { Card } from "@/components/ui/card";

/** 管理后台分区卡片：标题、说明与可选操作，内容区由调用方组织。 */
export function AdminSectionCard({
  title,
  desc,
  action,
  children,
}: {
  title: string;
  desc: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-2 px-5 pt-4 pb-2">
        <div className="min-w-0">
          <div className="text-sm font-medium">{title}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">{desc}</div>
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}
