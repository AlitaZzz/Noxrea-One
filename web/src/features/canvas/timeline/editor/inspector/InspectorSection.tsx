import type { ReactNode } from "react";

import {
  Accordion,
  AccordionContent,
  AccordionHeader,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const SECTION_CLASS = "border-b border-border last:border-b-0";
const HEADER_CLASS = "flex h-11 items-center px-3.5";
const CONTENT_CLASS = "flex flex-col gap-3.5 px-3.5 pb-4";

/**
 * 检查器页签内的静态分区：44px 标题 + 底边框 + 统一字段间距。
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
    <section className={SECTION_CLASS}>
      <div className={HEADER_CLASS}>
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
      </div>
      <div className={CONTENT_CLASS}>{children}</div>
    </section>
  );
}

/**
 * 检查器页签内的分区组：仅用于并列分区，固定多开语义。
 * 展开状态由调用方按页签持有，切换片段/轨道时保持。
 */
export function InspectorAccordion({
  value,
  onValueChange,
  children,
}: {
  value: string[];
  onValueChange: (value: string[]) => void;
  children: ReactNode;
}) {
  return (
    <Accordion
      type="multiple"
      value={value}
      onValueChange={onValueChange}
      className="flex flex-col"
    >
      {children}
    </Accordion>
  );
}

type InspectorAccordionItemProps = {
  value: string;
  title: string;
  children: ReactNode;
  modified?: boolean;
  modifiedLabel?: string;
};

/**
 * 与静态分区共用同一套标题/内容视觉壳，标题行整行可点击。
 * `modified` 为调用方派生的纯呈现状态：折叠时在标题后显示圆点，
 * 展开时隐藏；圆点不进入焦点顺序，隐藏文案只补充可访问状态。
 */
export function InspectorAccordionItem({
  value,
  title,
  modified,
  modifiedLabel,
  children,
}: InspectorAccordionItemProps) {
  return (
    <AccordionItem value={value} className={SECTION_CLASS}>
      <AccordionHeader className="m-0">
        <AccordionTrigger
          className={`group ${HEADER_CLASS} w-full text-sm font-medium text-foreground`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{title}</span>
            {modified && (
              <span className="flex shrink-0 items-center group-data-[state=open]:hidden">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                {modifiedLabel && <span className="sr-only">{modifiedLabel}</span>}
              </span>
            )}
          </span>
        </AccordionTrigger>
      </AccordionHeader>
      <AccordionContent>
        <div className={CONTENT_CLASS}>{children}</div>
      </AccordionContent>
    </AccordionItem>
  );
}
