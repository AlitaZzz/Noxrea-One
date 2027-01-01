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
  seedance_cases: "border-destructive/30 bg-destructive/10 text-destructive ",
  json_feed: "border-info/30 bg-info/10 text-info ",
  rss_atom: "border-category-violet/30 bg-category-violet/10 text-category-violet",
  haohaoxue_prompts: "border-warning/30 bg-warning/10 text-warning ",
  youmind_readmes: "border-info/30 bg-info/10 text-info ",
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
          ? "bg-success/10 text-success "
          : "bg-muted text-muted-foreground",
        className,
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          enabled ? "bg-success" : "bg-muted-foreground/60",
        )}
      />
      {enabled ? t("admin.inspirations.sources.enabled") : t("admin.inspirations.sources.disabled")}
    </Badge>
  );
}

const RUN_STATUS_CLASS: Record<InspirationRunStatus, string> = {
  queued: "border-border bg-muted/60 text-muted-foreground",
  running: "border-info/30 bg-info/10 text-info ",
  success: "border-success/30 bg-success/10 text-success ",
  failed: "border-destructive/30 bg-destructive/10 text-destructive",
  skipped: "border-warning/35 bg-warning/10 text-warning ",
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
            ? "animate-pulse bg-info"
            : status === "success"
              ? "bg-success"
              : status === "failed"
                ? "bg-destructive"
                : status === "skipped"
                  ? "bg-warning"
                  : "bg-muted-foreground/60",
        )}
      />
      {inspirationRunStatusLabel(t, status)}
    </Badge>
  );
}

const COVER_STATUS_CLASS: Record<InspirationCoverStatus, string> = {
  none: "border-border bg-muted/60 text-muted-foreground",
  pending: "border-info/30 bg-info/10 text-info ",
  ready: "border-success/30 bg-success/10 text-success ",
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
  image: "border-info/30 bg-info/10 text-info ",
  video: "border-success/30 bg-success/10 text-success ",
  text: "border-category-violet/30 bg-category-violet/10 text-category-violet",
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
