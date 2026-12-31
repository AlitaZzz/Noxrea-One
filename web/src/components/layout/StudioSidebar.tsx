/**
 * 创作台统一页面壳（/project 与 /inspirations 共用）。
 * 承载品牌、两项导航、壳级唯一滚动容器与顶部操作浮层（右上角账号菜单固定，不随内容滚动）。
 * 折叠偏好通过 useSyncExternalStore 与 localStorage 同步，服务端快照固定为展开。
 */
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ComponentType, type CSSProperties, type ReactNode, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { SparklesOutlined, WorkflowOutlined } from "@/components/ui/AppIcon";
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
import { useSessionStatus } from "@/entities/user";
import { useLoginDialog } from "@/providers/LoginDialogProvider";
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
  { href: "/inspirations", labelKey: "studio.nav.inspirations", icon: SparklesOutlined },
  { href: "/project", labelKey: "studio.nav.canvas", icon: WorkflowOutlined },
] as const;

function StudioNavLink({ item, active }: {
  item: (typeof NAV_ITEMS)[number];
  active: boolean;
}) {
  const { t } = useTranslation();
  const { state, isMobile, setOpenMobile } = useSidebar();
  const sessionStatus = useSessionStatus();
  const { openLogin } = useLoginDialog();
  const Icon = item.icon;
  const label = t(item.labelKey);
  const showTooltip = state === "collapsed" && !isMobile;

  return (
    <SidebarMenuButton
      asChild
      isActive={active}
      tooltip={showTooltip ? { children: label, side: "right", align: "center" } : undefined}
      className="h-9"
    >
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        onClick={(event) => {
          // 游客点击受保护入口（画布）不导航：直接弹出登录弹窗并记录回跳目标
          if (item.href === "/project" && sessionStatus === "guest") {
            event.preventDefault();
            if (isMobile) setOpenMobile(false);
            openLogin({ next: item.href });
            return;
          }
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
      <div className="flex min-w-0 flex-1 items-center gap-1.5 px-2.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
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
  /** app 注入：右上角顶部操作浮层内的用户菜单 UI（features/auth） */
  accountMenu?: ComponentType<UserMenuProps>;
  /** app 注入：账号设置弹窗 UI（features/auth） */
  accountSettings?: ComponentType<AccountSettingsProps>;
}

function StudioShellContent({
  children,
  accountMenu: AccountMenu,
  accountSettings: AccountSettings,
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

      <SidebarInset className="relative h-dvh min-h-0 min-w-0 overflow-hidden">
        {/* 壳级唯一滚动容器：两页内容都在此滚动，顶部操作浮层在其外固定 */}
        <div className="scrollbar-ui scrollbar-ui-stable min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto pt-12 md:pt-0">
          {/* 统一内容容器（两页共用）：对齐即梦首页内容区留白——上/下 80px、左 40px、右侧通过 24px 内边距 + 16px 原生滚动条得到 40px 视觉边距；
              本项目 scrollbar-width: thin 预留槽位实测 10px（scrollbar-ui-stable），故右内边距取 30px 保持同等视觉边距。移动端沿用 16px 左右 / 24px 上下。 */}
          <div className="px-4 pb-6 pt-6 md:py-20 md:pl-10 md:pr-[30px]">
            <div data-slot="studio-content" className="mx-auto w-full max-w-[2064px]">
              {children}
            </div>
          </div>
        </div>
        {/* 顶部操作浮层：绝对定位在滚动容器之外，距顶部/右侧 20px，内容滚动时从下方经过（对齐即梦首页模式） */}
        <div className="pointer-events-none absolute inset-x-0 top-5 z-10 flex items-center justify-between gap-3 px-5">
          {isMobile ? (
            <div className="pointer-events-auto">
              <StudioMobileTrigger />
            </div>
          ) : null}
          {AccountMenu && AccountSettings ? (
            <div className="pointer-events-auto ml-auto">
              <StudioAccountMenu
                accountMenu={AccountMenu}
                accountSettings={AccountSettings}
              />
            </div>
          ) : null}
        </div>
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
