"use client";

import type {
  InspirationCoverStatus,
  InspirationMode,
  InspirationRunStatus,
  InspirationSourceKind,
} from "@leosa/shared/inspirations";
import { useTranslation } from "react-i18next";

import {
  PictureOutlined,
  Type,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

import {
  inspirationCoverStatusLabel,
  inspirationKindLabel,
  inspirationModeLabel,
  inspirationRunStatusLabel,
} from "./inspiration-meta";

const KIND_CLASS: Record<InspirationSourceKind, string> = {
  seedance_cases: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  json_feed: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  rss_atom: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  haohaoxue_prompts: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  youmind_readmes: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300",
};

export function KindBadge({
  kind,
  className,
}: {
  kind: InspirationSourceKind;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Badge
      variant="outline"
      className={cn("px-1.5 font-normal", KIND_CLASS[kind], className)}
    >
      {inspirationKindLabel(t, kind)}
    </Badge>
  );
}

export function SourceEnabledBadge({
  enabled,
  className,
}: {
  enabled: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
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
      <span
        className={cn(
          "size-1.5 rounded-full",
          enabled ? "bg-emerald-500" : "bg-muted-foreground/60",
        )}
      />
      {enabled ? t("admin.inspirations.sources.enabled") : t("admin.inspirations.sources.disabled")}
    </Badge>
  );
}

const RUN_STATUS_CLASS: Record<InspirationRunStatus, string> = {
  queued: "border-border bg-muted/60 text-muted-foreground",
  running: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  failed: "border-destructive/30 bg-destructive/10 text-destructive",
  skipped: "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

export function RunStatusBadge({
  status,
  className,
}: {
  status: InspirationRunStatus;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Badge
      variant="outline"
      className={cn("gap-1 px-1.5 font-normal", RUN_STATUS_CLASS[status], className)}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          status === "running"
            ? "animate-pulse bg-sky-500"
            : status === "success"
              ? "bg-emerald-500"
              : status === "failed"
                ? "bg-destructive"
                : status === "skipped"
                  ? "bg-amber-500"
                  : "bg-muted-foreground/60",
        )}
      />
      {inspirationRunStatusLabel(t, status)}
    </Badge>
  );
}

const COVER_STATUS_CLASS: Record<InspirationCoverStatus, string> = {
  none: "border-border bg-muted/60 text-muted-foreground",
  pending: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  ready: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  failed: "border-destructive/30 bg-destructive/10 text-destructive",
};

export function CoverStatusBadge({
  status,
  className,
}: {
  status: InspirationCoverStatus;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Badge
      variant="outline"
      className={cn("px-1.5 font-normal", COVER_STATUS_CLASS[status], className)}
    >
      {inspirationCoverStatusLabel(t, status)}
    </Badge>
  );
}

const MODE_CLASS: Record<InspirationMode, string> = {
  image: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  video: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  text: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
};

export function ModeIcon({ mode, className }: { mode: InspirationMode; className?: string }) {
  const Icon = mode === "image" ? PictureOutlined : mode === "video" ? VideoCameraOutlined : Type;
  return <Icon className={className} />;
}

export function ModeBadge({ mode, className }: { mode: InspirationMode; className?: string }) {
  const { t } = useTranslation();
  return (
    <Badge
      variant="outline"
      className={cn("gap-0.5 px-1.5 font-normal", MODE_CLASS[mode], className)}
    >
      <ModeIcon mode={mode} className="size-3" />
      {inspirationModeLabel(t, mode)}
    </Badge>
  );
}
