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

/** 与静态分区共用同一套标题/内容视觉壳，标题行整行可点击。 */
export function InspectorAccordionItem({
  value,
  title,
  children,
}: {
  value: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <AccordionItem value={value} className={SECTION_CLASS}>
      <AccordionHeader className="m-0">
        <AccordionTrigger
          className={`${HEADER_CLASS} w-full text-sm font-medium text-foreground`}
        >
          {title}
        </AccordionTrigger>
      </AccordionHeader>
      <AccordionContent>
        <div className={CONTENT_CLASS}>{children}</div>
      </AccordionContent>
    </AccordionItem>
  );
}
