"use client";

import { useTranslation } from "react-i18next";

import { CrownOutlined } from "@/components/ui/AppIcon";
import { cn } from "@/lib/utils";

/** 用户角色徽标：管理员突出显示。 */
export function AdminRoleBadge({ role }: { role: string }) {
  const { t } = useTranslation();
  const isAdmin = role === "admin";
  const label = isAdmin
    ? t("admin.users.role.admin")
    : role === "user"
      ? t("admin.users.role.user")
      : role;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 text-[10px] leading-4 font-medium whitespace-nowrap",
        isAdmin ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
      )}
    >
      {isAdmin && <CrownOutlined className="size-3" />}
      {label}
    </span>
  );
}

/** 用户启用状态徽标（带状态圆点）。 */
export function AdminUserStatusBadge({ active }: { active: boolean }) {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 text-[10px] leading-4 font-medium whitespace-nowrap",
        active
          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
          : "bg-destructive/10 text-destructive",
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 rounded-full", active ? "bg-emerald-500" : "bg-destructive")}
      />
      {t(active ? "admin.users.status.active" : "admin.users.status.disabled")}
    </span>
  );
}
