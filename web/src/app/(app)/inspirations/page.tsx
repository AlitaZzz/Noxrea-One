/**
 * 灵感大厅路由壳（/inspirations）。
 * 客户端组合根：左侧导航壳与右上角账号菜单由本层注入，
 * 大厅页面 UI 与数据逻辑在 features/inspiration。
 */
"use client";

import StudioSidebar from "@/components/layout/StudioSidebar";
import { SettingsModal, UserMenuPopover } from "@/features/auth";
import { InspirationHallPage } from "@/features/inspiration";

export default function InspirationsPage() {
  return (
    <StudioSidebar accountMenu={UserMenuPopover} accountSettings={SettingsModal}>
      <InspirationHallPage />
    </StudioSidebar>
  );
}
