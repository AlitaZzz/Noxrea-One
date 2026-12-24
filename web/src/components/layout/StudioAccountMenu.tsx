/**
 * 创作台页面右上角的账号菜单（/project、/inspirations 与画布页右上角共用）。
 * 菜单位于壳的顶部操作浮层（距内容区顶部 / 右侧 20px，固定不随滚动）；
 * 菜单实现由 app 层从 features/auth 注入，保持页面与账号能力的边界。
 */
"use client";

import { useRouter } from "next/navigation";
import { type ComponentType, useState } from "react";
import { useTranslation } from "react-i18next";

import { ResolvedImage } from "@/components/media/ResolvedMedia";
import {
  ChevronDownIcon,
  SunOutlined,
  ThemeModeOutlined,
  UserOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { logout, savePreference, useCurrentUser } from "@/entities/user";
import { cn } from "@/lib/utils";
import { useLoginDialog } from "@/providers/LoginDialogProvider";
import type { AccountSettingsProps, UserMenuItem, UserMenuProps } from "@/types/user-menu";

export interface StudioAccountMenuProps {
  accountMenu: ComponentType<UserMenuProps>;
  accountSettings: ComponentType<AccountSettingsProps>;
  /** 页面附加菜单项（如画布页的快捷键入口），仅由该页面注入。 */
  extraItems?: UserMenuItem[];
  onExtraItemClick?: (key: string) => void;
}

/** 游客态右上角「登录」药丸按钮：沿用账号药丸槽位与底色，点击打开登录弹窗 */
function GuestLoginButton() {
  const { t } = useTranslation();
  const { openLogin } = useLoginDialog();
  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={t("auth.login.signIn")}
      className="h-auto gap-2 rounded-lg bg-popover px-3 py-2 text-foreground hover:bg-muted dark:hover:bg-muted"
      onClick={() => openLogin()}
    >
      <UserOutlined className="size-4" />
      <span className="text-sm font-medium text-foreground">{t("auth.login.signIn")}</span>
    </Button>
  );
}

export default function StudioAccountMenu({
  accountMenu: AccountMenu,
  accountSettings: AccountSettings,
  extraItems,
  onExtraItemClick,
}: StudioAccountMenuProps) {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const user = useCurrentUser();
  const isDark = user?.theme !== "light";
  const isZh = i18n.language === "zh";
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const ThemeIcon = isDark ? ThemeModeOutlined : SunOutlined;
  const languageBadge = (code: string, muted = true) => (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-muted text-[10px] font-semibold",
        muted ? "text-muted-foreground" : "text-popover-foreground",
      )}
    >
      {code}
    </span>
  );

  // 未登录（无展示用户）显示登录入口；已登录保留账号菜单与设置弹窗
  if (!user) return <GuestLoginButton />;

  return (
    <>
      <AccountMenu
        open={open}
        onOpenChange={setOpen}
        side="bottom"
        align="end"
        contentClassName="w-(--radix-dropdown-menu-trigger-width) min-w-56 max-w-[calc(100vw-2rem)] rounded-lg"
        showAdminEntry
        items={[
          {
            key: "settings",
            icon: <UserOutlined className="size-4 text-popover-foreground" />,
            label: t("auth.accountSettings"),
          },
          {
            key: "lang",
            label: (
              <span className="inline-flex items-center gap-2">
                {languageBadge(isZh ? "CN" : "EN", false)}
                {isZh ? "简体中文" : "English"}
              </span>
            ),
            selectedChildKey: isZh ? "lang:zh" : "lang:en",
            children: [
              {
                key: "lang:zh",
                label: "简体中文",
                icon: languageBadge("CN"),
              },
              {
                key: "lang:en",
                label: "English",
                icon: languageBadge("EN"),
              },
            ],
          },
          {
            key: "theme",
            label: (
              <span className="inline-flex items-center gap-2">
                <ThemeIcon className="size-4 text-popover-foreground" />
                {isDark ? t("theme.dark") : t("theme.light")}
              </span>
            ),
            selectedChildKey: isDark ? "theme:dark" : "theme:light",
            children: [
              {
                key: "theme:light",
                label: t("theme.light"),
                icon: <SunOutlined className="size-4 text-muted-foreground" />,
              },
              {
                key: "theme:dark",
                label: t("theme.dark"),
                icon: <ThemeModeOutlined className="size-4 text-muted-foreground" />,
              },
            ],
          },
          ...(extraItems ?? []),
        ]}
        onItemClick={(key) => {
          if (key === "settings") {
            setSettingsOpen(true);
          } else if (key === "lang:zh" || key === "lang:en") {
            const next = key === "lang:zh" ? "zh" : "en";
            if (next !== (isZh ? "zh" : "en")) {
              void savePreference("language", next);
            }
          } else if (key === "theme:light" || key === "theme:dark") {
            const next = key === "theme:light" ? "light" : "dark";
            if (next !== (isDark ? "dark" : "light")) {
              void savePreference("theme", next);
            }
          } else {
            onExtraItemClick?.(key);
          }
        }}
        onLogout={() => logout().finally(() => router.push("/inspirations"))}
        trigger={
          /* 用户信息 SSR 直出（根布局注入 cookie 缓存），水合后由 /me 校正 */
          <Button
            type="button"
            variant="ghost"
            aria-label={t("auth.accountSettings")}
            className="h-auto gap-2 rounded-lg bg-popover px-2 py-1 text-foreground hover:bg-muted dark:hover:bg-muted"
          >
            <div className="flex size-8 items-center justify-center overflow-hidden rounded-full text-xs font-bold">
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
            <span className="max-w-28 truncate text-sm font-medium text-foreground sm:max-w-none">
              {user?.username || t("auth.defaultUser")}
            </span>
            <ChevronDownIcon className="size-3 text-muted-foreground" />
          </Button>
        }
      />
      <AccountSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}
