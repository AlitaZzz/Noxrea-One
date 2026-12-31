"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ComponentType, type ReactNode, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { ResolvedImage } from "@/components/media/ResolvedMedia";
import {
  ApiOutlined,
  ChevronDownIcon,
  DatabaseOutlined,
  HealthOutlined,
  PictureOutlined,
  SettingOutlined,
  SnippetsOutlined,
  SparklesOutlined,
  SpeedOutlined,
  UserOutlined,
} from "@/components/ui/AppIcon";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { logout, savePreference, useCurrentUser } from "@/entities/user";
import type { AccountSettingsProps, UserMenuItem, UserMenuProps } from "@/types/user-menu";

const SIDEBAR_STORAGE_KEY = "noxrea-admin-sidebar-collapsed";
const SIDEBAR_STORAGE_EVENT = "noxrea-admin-sidebar-collapsed-change";

interface AdminNavItem {
  href: string;
  labelKey: string;
  icon: typeof SpeedOutlined;
  exact?: boolean;
}

const NAV_GROUPS: ReadonlyArray<{ labelKey: string; items: readonly AdminNavItem[] }> = [
  {
    labelKey: "admin.nav.group.operations",
    items: [
      { href: "/admin", labelKey: "admin.nav.overview", icon: SpeedOutlined, exact: true },
      { href: "/admin/audit-logs", labelKey: "admin.nav.auditLogs", icon: SnippetsOutlined },
      { href: "/admin/health", labelKey: "admin.nav.health", icon: HealthOutlined },
    ],
  },
  {
    labelKey: "admin.nav.group.resources",
    items: [
      { href: "/admin/users", labelKey: "admin.nav.users", icon: UserOutlined },
      { href: "/admin/tasks", labelKey: "admin.nav.tasks", icon: PictureOutlined },
      { href: "/admin/storage", labelKey: "admin.nav.storage", icon: DatabaseOutlined },
    ],
  },
  {
    labelKey: "admin.nav.group.configuration",
    items: [
      { href: "/admin/settings", labelKey: "admin.nav.settings", icon: SettingOutlined },
      { href: "/admin/channels", labelKey: "admin.nav.channels", icon: ApiOutlined },
      {
        href: "/admin/prompt-templates",
        labelKey: "admin.nav.promptTemplates",
        icon: SnippetsOutlined,
      },
      {
        href: "/admin/inspirations",
        labelKey: "admin.nav.inspirations",
        icon: SparklesOutlined,
      },
    ],
  },
];

// 侧栏折叠偏好走 useSyncExternalStore：服务端快照固定为展开，
// 客户端水合后再切换到本地持久化值，避免服务端与首帧客户端渲染不一致
let sessionCollapsed: boolean | null = null;

function readCollapsed(): boolean {
  try {
    const stored = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (stored !== null) return stored === "1";
  } catch {
    // 存储不可用时退回本次会话内存值
  }
  return sessionCollapsed ?? false;
}

function subscribeCollapsed(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(SIDEBAR_STORAGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(SIDEBAR_STORAGE_EVENT, onChange);
  };
}

function writeCollapsed(collapsed: boolean): void {
  sessionCollapsed = collapsed;
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // 存储不可用时仅保留本次会话状态
  }
  window.dispatchEvent(new Event(SIDEBAR_STORAGE_EVENT));
}

function isNavActive(pathname: string, item: AdminNavItem): boolean {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function findActiveNav(pathname: string): { group: (typeof NAV_GROUPS)[number]; item: AdminNavItem } | null {
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      if (isNavActive(pathname, item)) return { group, item };
    }
  }
  return null;
}

function BrandMark() {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-primary text-sm font-bold text-primary-foreground"
    >
      L
    </span>
  );
}

function AdminNavLink({ item, active }: { item: AdminNavItem; active: boolean }) {
  const { t } = useTranslation();
  const { state, isMobile, setOpenMobile } = useSidebar();
  const Icon = item.icon;
  const label = t(item.labelKey);
  const showTooltip = state === "collapsed" && !isMobile;

  return (
    <SidebarMenuButton
      asChild
      isActive={active}
      tooltip={showTooltip ? { children: label, side: "right", align: "center" } : undefined}
    >
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
        }}
      >
        <Icon className="size-4 shrink-0" />
        <span>{label}</span>
      </Link>
    </SidebarMenuButton>
  );
}

function AdminNav() {
  const { t } = useTranslation();
  const pathname = usePathname();

  return (
    <SidebarContent className="scrollbar-ui">
      <nav
        aria-label={t("admin.shell.navLabel")}
        className="flex min-h-0 flex-1 flex-col gap-2"
      >
        {NAV_GROUPS.map((group) => (
          <SidebarGroup key={group.labelKey}>
            <SidebarGroupLabel>{t(group.labelKey)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <AdminNavLink item={item} active={isNavActive(pathname, item)} />
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </nav>
    </SidebarContent>
  );
}

function AdminSidebarFooter({
  accountMenu: AccountMenu,
  items,
  menuOpen,
  onMenuOpenChange,
  onMenuSelect,
  onLogout,
}: {
  accountMenu: ComponentType<UserMenuProps>;
  items: UserMenuItem[];
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onMenuSelect: (key: string) => void;
  onLogout: () => void;
}) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const { isMobile } = useSidebar();

  const username = user?.username ?? t("admin.shell.defaultUser");
  const initial = username.slice(0, 1).toUpperCase();

  return (
    <SidebarFooter className="border-t border-sidebar-border">
      <SidebarMenu>
        <SidebarMenuItem>
          <AccountMenu
            open={menuOpen}
            onOpenChange={onMenuOpenChange}
            side={isMobile ? "top" : "right"}
            align={isMobile ? "start" : "end"}
            contentClassName="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            showAdminEntry={false}
            items={items}
            onItemClick={onMenuSelect}
            onLogout={onLogout}
            trigger={
              <SidebarMenuButton
                type="button"
                size="lg"
                aria-label={t("admin.shell.accountMenu")}
                className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
              >
                <span
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-bold"
                >
                  <ResolvedImage
                    value={user?.avatarKey}
                    alt=""
                    className="h-full w-full object-cover"
                    fallback={(
                      <span className="flex size-full items-center justify-center bg-primary text-primary-foreground">
                        {initial}
                      </span>
                    )}
                  />
                </span>
                <span className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                  <span className="truncate text-sm font-medium">{username}</span>
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {t("admin.shell.adminBadge")}
                  </span>
                </span>
                <ChevronDownIcon className="ml-auto size-4 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden" />
              </SidebarMenuButton>
            }
          />
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter>
  );
}

function AdminBreadcrumb() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const active = findActiveNav(pathname);
  if (!active) return null;

  return (
    <nav aria-label={t("admin.shell.breadcrumbLabel")} className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        <li className="shrink-0 text-muted-foreground">{t(active.group.labelKey)}</li>
        <li aria-hidden="true" className="shrink-0 text-muted-foreground/50">/</li>
        <li aria-current="page" className="min-w-0 truncate font-medium">
          {t(active.item.labelKey)}
        </li>
      </ol>
    </nav>
  );
}

function AdminSidebarTrigger() {
  const { t } = useTranslation();
  const { state, isMobile } = useSidebar();
  const label = isMobile
    ? t("admin.shell.openNav")
    : t(state === "collapsed" ? "admin.shell.expand" : "admin.shell.collapse");

  return <SidebarTrigger label={label} />;
}

function AdminSidebarRail() {
  const { t } = useTranslation();
  const { state, isMobile } = useSidebar();
  if (isMobile) return null;

  return (
    <SidebarRail
      label={t(state === "collapsed" ? "admin.shell.expand" : "admin.shell.collapse")}
    />
  );
}

function AdminShellContent({
  children,
  accountMenu,
  accountSettings: AccountSettings,
}: AdminShellProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useCurrentUser();
  const { isMobile, setOpenMobile } = useSidebar();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const isDark = user?.theme !== "light";
  const accountMenuItems: UserMenuItem[] = [
    { key: "settings", label: t("auth.accountSettings") },
    {
      key: "theme",
      label: t("admin.shell.themeToggle"),
      extra: (
        <span className="text-xs text-muted-foreground">
          {isDark ? t("theme.dark") : t("theme.light")}
        </span>
      ),
    },
    { key: "studio", label: t("admin.shell.backToStudio") },
  ];

  const closeMobileNav = () => {
    if (isMobile) setOpenMobile(false);
  };

  const handleAccountMenuSelect = (key: string) => {
    closeMobileNav();
    if (key === "settings") {
      setAccountSettingsOpen(true);
    } else if (key === "theme") {
      void savePreference("theme", isDark ? "light" : "dark");
    } else if (key === "studio") {
      router.push("/project");
    }
  };

  const handleLogout = () => {
    closeMobileNav();
    setAccountMenuOpen(false);
    void logout().finally(() => router.push("/inspirations"));
  };

  return (
    <>
      <Sidebar
        collapsible="icon"
        mobileTitle={t("admin.shell.navLabel")}
        mobileDescription={t("admin.shell.title")}
      >
        <SidebarHeader className="h-[52px] flex-row items-center border-b border-sidebar-border p-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 px-3 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
            <BrandMark />
            <div className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
              <div className="truncate text-sm font-semibold">{t("admin.shell.brand")}</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {t("admin.shell.title")}
              </div>
            </div>
          </div>
        </SidebarHeader>

        <AdminNav />
        <AdminSidebarFooter
          accountMenu={accountMenu}
          items={accountMenuItems}
          menuOpen={accountMenuOpen}
          onMenuOpenChange={setAccountMenuOpen}
          onMenuSelect={handleAccountMenuSelect}
          onLogout={handleLogout}
        />
        <AdminSidebarRail />
      </Sidebar>

      <SidebarInset className="h-dvh min-h-0 min-w-0 overflow-hidden">
        <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-border bg-background px-3 sm:px-4 lg:px-6">
          <AdminSidebarTrigger />
          <AdminBreadcrumb />
        </header>

        <div className="scrollbar-ui scrollbar-ui-stable min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
          <div className="mx-auto w-full max-w-[1560px] px-4 pt-5 pb-14 lg:px-7 lg:pt-6">
            {children}
          </div>
        </div>
      </SidebarInset>

      <AccountSettings
        open={accountSettingsOpen}
        onClose={() => setAccountSettingsOpen(false)}
      />
    </>
  );
}

interface AdminShellProps {
  children: ReactNode;
  /** app 注入：用户菜单 UI（features/auth） */
  accountMenu: ComponentType<UserMenuProps>;
  /** app 注入：账号设置弹窗 UI（features/auth） */
  accountSettings: ComponentType<AccountSettingsProps>;
}

export function AdminShell(props: AdminShellProps) {
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);

  return (
    <SidebarProvider
      open={!collapsed}
      onOpenChange={(open) => writeCollapsed(!open)}
      className="h-dvh min-h-0 overflow-hidden bg-background text-foreground"
    >
      <AdminShellContent {...props} />
    </SidebarProvider>
  );
}
