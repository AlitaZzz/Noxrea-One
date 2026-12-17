import type { ReactNode } from "react";

interface Props {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
}

/** 管理后台页面标题区：标题 + 描述 + 右侧操作；分组与页面路径由顶栏面包屑展示。 */
export function AdminPageHeader({ title, description, actions }: Props) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[22px] leading-tight font-semibold tracking-tight">{title}</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">{description}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
