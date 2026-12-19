"use client";

import { isTaskStatus, type TaskStatus } from "@leosa/shared";
import { isAdminTaskType } from "@leosa/shared/admin";
import { useTranslation } from "react-i18next";

import {
  PictureOutlined,
  RobotOutlined,
  VideoCameraOutlined,
} from "@/components/ui/AppIcon";
import { cn } from "@/lib/utils";

const TASK_STATUS_CLASS: Record<TaskStatus, string> = {
  completed: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  failed: "bg-destructive/10 text-destructive",
  processing: "bg-blue-500/12 text-blue-700 dark:bg-blue-400/15 dark:text-blue-300",
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  cancelled: "bg-muted text-muted-foreground",
};

/** 已知类型使用专属图标，未知类型回退默认图标。 */
function TaskTypeIcon({ type }: { type: string }) {
  if (type === "image") return <PictureOutlined className="size-3" />;
  if (type === "video") return <VideoCameraOutlined className="size-3" />;
  return <RobotOutlined className="size-3" />;
}

/** 任务类型徽章（概览与生成任务页共用）。 */
export function TaskTypeBadge({ type }: { type: string }) {
  const { t } = useTranslation();
  const label = isAdminTaskType(type) ? t(`admin.tasks.type.${type}`) : type;
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-1.5 text-[10px] leading-4 font-medium whitespace-nowrap text-secondary-foreground">
      <TaskTypeIcon type={type} />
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
        isTaskStatus(status) ? TASK_STATUS_CLASS[status] : "bg-muted text-muted-foreground",
      )}
    >
      {t(`admin.tasks.status.${status}`, { defaultValue: status })}
    </span>
  );
}
