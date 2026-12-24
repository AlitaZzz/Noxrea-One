/**
 * 用户菜单薄壳：头像菜单的共享骨架（项目页 / 灵感大厅 / 画布页右上角账号菜单与后台侧栏共用），
 * 通过项目菜单出口统一交互与外观。
 * 统一「用户信息行 + 分割线 + 页面自定条目 + 分割线 + 管理员入口（可选）+ 退出登录」的结构；
 * 用户行以 group 条目挂进 Menu（label 为自定义 JSX，自带配色；静态不可点）。
 *
 * 页面差异通过参数注入：触发器、弹出方向与中段条目（items）由调用方给定
 * （画布=小 logo 触发 + 项目操作条目；项目页=头像 pill + 账户/语言条目；
 * 后台侧栏=底部用户区 + 账号设置/返回创作台，关闭管理员入口）；
 * onLogout 由页面决定收尾（画布先弹确认框，项目页与管理后台直接登出跳登录页）。
 * 放在 auth 特性层而非 components/ui：ui 层只依赖 shared，不能读取 entities/user
 * 的登录态（useCurrentUser），且退出登录属账户能力而非通用控件行为。
 */

"use client";

import { useRouter } from "next/navigation";
import { memo, useEffect } from "react";
import { useTranslation } from "react-i18next";

import { ResolvedImage } from "@/components/media/ResolvedMedia";
import { CopyOutlined, DashboardOutlined, LogoutOutlined } from "@/components/ui/AppIcon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { refreshStorage, useCurrentUser, useUserRole, useUserStorage } from "@/entities/user";
import { formatBytes } from "@/lib/utils/format";
import { copyText } from "@/lib/utils/text-export";
import type { UserMenuProps } from "@/types/user-menu";

function UserMenuPopoverImpl({ open, onOpenChange, trigger, side, align, contentClassName, items, onItemClick, onLogout, showAdminEntry }: UserMenuProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const router = useRouter();
  const user = useCurrentUser();
  const role = useUserRole();
  const storage = useUserStorage();
  const userId = user?.id;

  // 打开菜单时刷新存储摘要（与账号设置弹窗一致，避免展示旧用量）
  useEffect(() => {
    if (open && userId) void refreshStorage();
  }, [open, userId]);

  const storageText = storage
    ? `${formatBytes(storage.usedBytes) || "0 B"} / ${
        storage.quotaBytes === null ? String(t("auth.storageUnlimited")) : formatBytes(storage.quotaBytes) || "0 B"
      }`
    : "—";
  const storageHasQuota = storage !== null && storage.quotaBytes !== null && storage.quotaBytes > 0;
  let storagePercent = 0;
  if (storage) {
    if (storage.quotaBytes === null) storagePercent = 100;
    else if (storage.quotaBytes > 0) {
      storagePercent = Math.min(100, Math.max(0, (storage.usedBytes / storage.quotaBytes) * 100));
    }
  }

  const copyUserId = async () => {
    if (!userId) return;
    const ok = await copyText(userId);
    if (ok) message.success(String(t("common.copied")));
    else message.error(String(t("common.copyFailed")));
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={onOpenChange}
    >
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className={contentClassName}>
        <DropdownMenuLabel>
          <div className="flex items-center gap-2 py-1 text-foreground">
            <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-bold">
              <ResolvedImage
                value={user?.avatarKey}
                alt=""
                className="h-full w-full object-cover"
                fallback={(
                  <span className="flex size-full items-center justify-center bg-primary text-primary-foreground">
                    {(user?.username || t("auth.defaultUser"))[0].toUpperCase()}
                  </span>
                )}
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate">
                {user?.username || t("auth.defaultUser")}
              </div>
              {userId && (
                <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                  <button
                    type="button"
                    aria-label={t("auth.copyUserId")}
                    title={userId}
                    className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                    onClick={(event) => {
                      event.stopPropagation();
                      void copyUserId();
                    }}
                  >
                    <span>{t("auth.userIdLabel")}</span>
                    <CopyOutlined className="size-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </DropdownMenuLabel>
        {userId && (
          <div className="mx-3 my-1.5 rounded-lg border border-border/40 bg-muted px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{t("auth.storageUsage")}</span>
              <span className="font-medium tabular-nums text-foreground">{storageText}</span>
            </div>
            <div
              role="progressbar"
              aria-label={String(t("auth.storageUsage"))}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(storagePercent)}
              aria-valuetext={storageText}
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/10"
            >
              <div
                className={`h-full rounded-full ${storageHasQuota ? "bg-primary" : "bg-foreground/25"}`}
                style={{ width: `${storagePercent}%` }}
              />
            </div>
          </div>
        )}
        <DropdownMenuSeparator />
        {items.map((item, index) => item.type === "divider" ? (
          <DropdownMenuSeparator key={item.key ?? `divider-${index}`} />
        ) : item.children ? (
          <DropdownMenuSub key={item.key}>
            <DropdownMenuSubTrigger>
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={item.selectedChildKey}
                onValueChange={(value) => onItemClick(value)}
              >
                {item.children.map((child) => (
                  <DropdownMenuRadioItem key={child.key} value={child.key}>
                    {child.icon}
                    <span className="min-w-0 flex-1 truncate">{child.label}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : (
          <DropdownMenuItem key={item.key} onSelect={() => onItemClick(item.key)}>
            {item.icon}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.extra && <span className="ml-auto shrink-0">{item.extra}</span>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {showAdminEntry && role === "admin" && (
          <>
            <DropdownMenuItem onSelect={() => router.push("/admin")}>
              <DashboardOutlined className="size-4 text-popover-foreground" />
              <span className="min-w-0 flex-1 truncate">{t("admin.entry")}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={onLogout}>
          <LogoutOutlined className="size-4 text-popover-foreground" />
          <span className="min-w-0 flex-1 truncate">{t("auth.logout")}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// 外壳在程序化位置帧逐帧重渲染：触发元素、items 与回调由调用方稳定化后，本组件直接 bail。
export const UserMenuPopover = memo(UserMenuPopoverImpl);
