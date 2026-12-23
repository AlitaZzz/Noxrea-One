/**
 * 创作台侧栏壳（/project 与 /inspirations 共用）。
 * 仅承载品牌与两项导航；账号菜单由各页面右上角提供，不在此处重复。
 * 折叠偏好通过 useSyncExternalStore 与 localStorage 同步，服务端快照固定为展开。
 */
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ComponentType, type CSSProperties, type ReactNode, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { AppstoreOutlined, StarOutlined } from "@/components/ui/AppIcon";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AccountSettingsProps, UserMenuProps } from "@/types/user-menu";

import StudioAccountMenu from "./StudioAccountMenu";

const SIDEBAR_STORAGE_KEY = "noxrea-studio-sidebar-collapsed";
const SIDEBAR_STORAGE_EVENT = "noxrea-studio-sidebar-collapsed-change";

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

const NAV_ITEMS = [
  { href: "/inspirations", labelKey: "studio.nav.inspirations", icon: StarOutlined },
  { href: "/project", labelKey: "studio.nav.canvas", icon: AppstoreOutlined },
] as const;

function StudioNavLink({ item, active }: {
  item: (typeof NAV_ITEMS)[number];
  active: boolean;
}) {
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
      className="h-9 px-3"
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

function StudioNav() {
  const { t } = useTranslation();
  const pathname = usePathname();

  return (
    <SidebarContent>
      <nav aria-label={t("studio.nav.label")} className="flex min-h-0 flex-1 flex-col">
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV_ITEMS.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <StudioNavLink item={item} active={pathname === item.href} />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </nav>
    </SidebarContent>
  );
}

function StudioSidebarHeader() {
  const { t } = useTranslation();
  const { state, isMobile, toggleSidebar } = useSidebar();
  const collapsed = state === "collapsed";
  const label = t(
    isMobile
      ? "studio.nav.openNav"
      : collapsed
        ? "studio.nav.expand"
        : "studio.nav.collapse",
  );
  const showTooltip = collapsed && !isMobile;

  return (
    <SidebarHeader className="flex h-[68px] flex-row items-center p-2">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 px-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
        {collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={label}
                onClick={toggleSidebar}
                className="flex size-8 shrink-0 items-center justify-center rounded-lg hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-hidden"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/leosa-emblem-96.png" alt="" className="size-8 object-contain" />
              </button>
            </TooltipTrigger>
            {showTooltip ? <TooltipContent side="right" align="center">{label}</TooltipContent> : null}
          </Tooltip>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/brand/leosa-logo-horizontal-white-176.png"
              alt={t("studio.brand")}
              className="h-14 min-w-0 flex-1 object-contain object-left"
            />
            {!isMobile ? (
              <SidebarTrigger label={label} className="ml-auto shrink-0" />
            ) : null}
          </div>
        )}
      </div>
    </SidebarHeader>
  );
}

export interface StudioSidebarProps {
  children: ReactNode;
  /** app 注入：页面右上角用户菜单 UI（features/auth） */
  accountMenu?: ComponentType<UserMenuProps>;
  /** app 注入：账号设置弹窗 UI（features/auth） */
  accountSettings?: ComponentType<AccountSettingsProps>;
  /** 页面右上角附加操作（如灵感大厅的页头标题） */
  headerContent?: ReactNode;
  /** 页面自带顶部操作（如项目页的账号菜单）时，不额外渲染共享顶栏 */
  hideHeader?: boolean;
}

function StudioShellContent({
  children,
  accountMenu: AccountMenu,
  accountSettings: AccountSettings,
  headerContent,
  hideHeader,
}: StudioSidebarProps) {
  const { t } = useTranslation();
  const { isMobile } = useSidebar();

  return (
    <>
      <Sidebar
        collapsible="icon"
        mobileTitle={t("studio.nav.label")}
        className="border-r border-r-transparent"
      >
        <StudioSidebarHeader />
        <StudioNav />
      </Sidebar>

      <SidebarInset className="h-dvh min-h-0 min-w-0 overflow-hidden">
        {hideHeader ? (
          <div className="relative min-h-0 min-w-0 flex-1 pt-12 md:pt-0">
            {isMobile ? (
              <div className="absolute top-2 left-3 z-10">
                <StudioMobileTrigger />
              </div>
            ) : null}
            {children}
          </div>
        ) : (
          <>
            <header className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-3 sm:px-4 lg:px-6">
              <div className="flex min-w-0 items-center gap-2">
                {isMobile ? <StudioMobileTrigger /> : null}
                {headerContent}
              </div>
              {AccountMenu && AccountSettings ? (
                <StudioAccountMenu
                  accountMenu={AccountMenu}
                  accountSettings={AccountSettings}
                />
              ) : null}
            </header>
            <div className="scrollbar-ui min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
              {children}
            </div>
          </>
        )}
      </SidebarInset>
    </>
  );
}

function StudioMobileTrigger() {
  const { t } = useTranslation();
  return <SidebarTrigger label={t("studio.nav.openNav")} />;
}

export default function StudioSidebar(props: StudioSidebarProps) {
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);

  return (
    <SidebarProvider
      open={!collapsed}
      onOpenChange={(open) => writeCollapsed(!open)}
      style={{ "--sidebar-width": "240px" } as CSSProperties}
      className="h-dvh min-h-0 overflow-hidden bg-background text-foreground"
    >
      <StudioShellContent {...props} />
    </SidebarProvider>
  );
}
