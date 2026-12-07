import type { ReactNode } from "react";

/**
 * 检查器页签内的分区：44px 标题 + 底边框 + 统一字段间距。
 * 与 OpenCut classic 的 Section/SectionHeader/SectionContent 结构对齐，
 * 但视觉使用本项目主题 token。
 */
export function InspectorSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="border-b border-border last:border-b-0">
      <div className="flex h-11 items-center px-3.5">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
      </div>
      <div className="flex flex-col gap-3.5 px-3.5 pb-4">{children}</div>
    </section>
  );
}
