"use client";

import { isPromptMenuSurface, type PromptSurface } from "@leosa/shared/prompt-catalog";
import { useTranslation } from "react-i18next";

import { SwapOutlined, Wand2 } from "@/components/ui/AppIcon";
import { cn } from "@/lib/utils";

/** 投放位置 chip：表格、分组卡片等位置共用。 */
export function PromptSurfaceChip({
  surface,
  className,
}: {
  surface: PromptSurface;
  className?: string;
}) {
  const { t } = useTranslation();
  const Icon = isPromptMenuSurface(surface) ? Wand2 : SwapOutlined;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] leading-4 whitespace-nowrap",
        "border-primary/25 bg-primary/5 text-primary",
        className,
      )}
    >
      <Icon className="size-3 shrink-0" />
      <span>{t(`admin.promptTemplates.surfaces.${surface}.short`)}</span>
    </span>
  );
}
