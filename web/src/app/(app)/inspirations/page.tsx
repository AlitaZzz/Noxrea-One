/**
 * 灵感大厅路由壳（/inspirations，公开首页）。
 * 客户端组合根：左侧导航壳与右上角账号菜单由本层注入，
 * 大厅页面 UI 与数据逻辑在 features/inspiration；登录入口参数由 LoginEntryBridge 消费。
 */
"use client";

import { Suspense } from "react";

import LoginEntryBridge from "@/components/layout/LoginEntryBridge";
import StudioSidebar from "@/components/layout/StudioSidebar";
import { SettingsModal, UserMenuPopover } from "@/features/auth";
import { InspirationHallPage } from "@/features/inspiration";

export default function InspirationsPage() {
  return (
    <StudioSidebar accountMenu={UserMenuPopover} accountSettings={SettingsModal}>
      <Suspense fallback={null}>
        <LoginEntryBridge />
      </Suspense>
      <InspirationHallPage />
    </StudioSidebar>
  );
}
