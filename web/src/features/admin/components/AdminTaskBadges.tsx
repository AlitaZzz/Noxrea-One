"use client";

import { useTranslation } from "react-i18next";

import {
  PictureOutlined,
  RobotOutlined,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { cn } from "@/lib/utils";

const TASK_TYPE_ICONS: Record<string, typeof PictureOutlined> = {
  image: PictureOutlined,
  video: VideoCameraOutlined,
  llm: RobotOutlined,
};

const TASK_STATUS_CLASS: Record<string, string> = {
  completed: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  failed: "bg-destructive/10 text-destructive",
  processing: "bg-blue-500/12 text-blue-700 dark:bg-blue-400/15 dark:text-blue-300",
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  cancelled: "bg-muted text-muted-foreground",
};

/** 已知任务类型判定（类型文案与图标仅在已知类型时展示，未知值原样回退）。 */
export function isAdminTaskType(type: string): type is "image" | "video" | "llm" {
  return type === "image" || type === "video" || type === "llm";
}

/** 任务类型徽章（概览与生成任务页共用）。 */
export function TaskTypeBadge({ type }: { type: string }) {
  const { t } = useTranslation();
  const Icon = TASK_TYPE_ICONS[type] ?? RobotOutlined;
  const label = isAdminTaskType(type) ? t(`admin.tasks.type.${type}`) : type;
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-1.5 text-[10px] leading-4 font-medium whitespace-nowrap text-secondary-foreground">
      <Icon className="size-3" />
      {label}
    </span>
  );
}

/** 任务状态徽章（概览与生成任务页共用）。 */
export function TaskStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-1.5 text-[10px] leading-4 font-medium whitespace-nowrap",
        TASK_STATUS_CLASS[status] ?? "bg-muted text-muted-foreground",
      )}
    >
      {t(`admin.tasks.status.${status}`, { defaultValue: status })}
    </span>
  );
}
