"use client";

import {
  type ChannelCapability,
  type MappingCoverage,
  protocolById,
} from "@leosa/shared/channels";
import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  CheckOutlined,
  InfoCircleOutlined,
  PictureOutlined,
  Type,
  VideoCameraOutlined,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { AdminAlert } from "../components/AdminAlert";
import {
  capabilityLabel,
  protocolExecutionLabel,
  protocolLabelOf,
  protocolVendorOf,
} from "./channels-meta";

const CAPABILITY_CLASS: Record<ChannelCapability, string> = {
  image: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  video: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  text: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
};

export function CapabilityBadge({
  capability,
  className,
}: {
  capability: ChannelCapability;
  className?: string;
}) {
  const { t } = useTranslation();
  const Icon = capability === "image" ? PictureOutlined : capability === "video" ? VideoCameraOutlined : Type;
  return (
    <Badge variant="outline" className={cn("gap-0.5 px-1.5 font-normal", CAPABILITY_CLASS[capability], className)}>
      <Icon className="size-3" />
      {capabilityLabel(t, capability)}
    </Badge>
  );
}

export function PlannedBadge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Badge
      variant="secondary"
      className={cn("border border-border/60 bg-muted/60 px-1.5 font-normal text-muted-foreground", className)}
    >
      {children}
    </Badge>
  );
}

/** 协议徽章：悬停提示协议 id、厂商、执行形态与规划状态。 */
export function ProtocolBadge({
  protocol,
  compact = false,
  className,
}: {
  protocol: string;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const found = protocolById(protocol);
  if (!found) {
    return (
      <Badge variant="outline" className={cn("font-mono font-normal", className)}>
        {protocol || "—"}
      </Badge>
    );
  }
  const tip = [
    found.id,
    protocolVendorOf(t, found),
    protocolExecutionLabel(t, found),
    found.status !== "live" ? String(t("admin.channels.protocol.plannedTip")) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="outline" className="cursor-default px-1.5 font-normal">
            {protocolLabelOf(t, found)}
          </Badge>
        </TooltipTrigger>
        <TooltipContent>{tip}</TooltipContent>
      </Tooltip>
      {!compact && found.status !== "live" ? (
        <PlannedBadge>{t("admin.channels.protocol.planned")}</PlannedBadge>
      ) : null}
    </span>
  );
}

export function EntityStatusBadge({
  enabled,
  onLabel,
  offLabel,
  className,
}: {
  enabled: boolean;
  onLabel?: string;
  offLabel?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const label = enabled
    ? (onLabel ?? String(t("admin.channels.common.enabled")))
    : (offLabel ?? String(t("admin.channels.common.disabled")));
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1 border-transparent px-1.5 font-normal",
        enabled
          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          : "bg-muted text-muted-foreground",
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", enabled ? "bg-emerald-500" : "bg-muted-foreground/60")} />
      {label}
    </Badge>
  );
}

/** 映射覆盖徽章：完整 / 缺失 N 项（悬停列出缺失项）。 */
export function CoverageBadge({
  coverage,
  className,
}: {
  coverage: MappingCoverage;
  className?: string;
}) {
  const { t } = useTranslation();
  if (coverage.complete) {
    return (
      <Badge
        variant="outline"
        className={cn(
          "gap-0.5 border-emerald-500/30 bg-emerald-500/10 px-1.5 font-normal text-emerald-700 dark:text-emerald-300",
          className,
        )}
      >
        <CheckOutlined className="size-3" />
        {t("admin.channels.mapping.complete")}
      </Badge>
    );
  }
  const names = coverage.missing
    .map((item) => item.label || item.key)
    .join(String(t("admin.channels.common.listSeparator")));
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant="outline"
          className={cn(
            "cursor-default gap-0.5 border-amber-500/35 bg-amber-500/10 px-1.5 font-normal text-amber-700 dark:text-amber-300",
            className,
          )}
        >
          <WarningOutlined className="size-3" />
          {t("admin.channels.mapping.missingCount", { count: coverage.missing.length })}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{t("admin.channels.mapping.missingTip", { names })}</TooltipContent>
    </Tooltip>
  );
}

export function InfoNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground",
        className,
      )}
    >
      <InfoCircleOutlined className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function FormHint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-xs leading-relaxed text-muted-foreground", className)}>{children}</p>;
}

export function FieldLabel({
  children,
  required = false,
  htmlFor,
  className,
}: {
  children: ReactNode;
  required?: boolean;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <label htmlFor={htmlFor} className={cn("mb-1 block text-xs font-medium", className)}>
      {children}
      {required ? <span className="ml-0.5 text-destructive">*</span> : null}
    </label>
  );
}

/** 抽屉固定错误槽位（位于滚动区上方，不随内容滚动）。 */
export function SheetErrorSlot({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="shrink-0 border-b px-5 py-3">
      <AdminAlert className="mb-0">{error}</AdminAlert>
    </div>
  );
}

export function SheetSectionHead({
  label,
  title,
  actions,
}: {
  label: string;
  title: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
        <div className="mt-0.5 text-sm font-medium break-words">{title}</div>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div> : null}
    </div>
  );
}

export function DrawerSection({
  label,
  title,
  actions,
  children,
  className,
}: {
  label: string;
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("border-b py-4 first:pt-0 last:border-b-0 last:pb-0", className)}>
      <SheetSectionHead label={label} title={title} actions={actions} />
      {children}
    </section>
  );
}
