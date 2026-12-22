/**
 * 灵感大厅路由壳（/inspirations）。
 * 客户端组合根：UI 与数据逻辑在 features/inspiration，
 * 用户菜单与账号设置 UI 由 app 层从 features/auth 注入。
 */
"use client";

import AppShell from "@/components/layout/AppShell";
import { SettingsModal, UserMenuPopover } from "@/features/auth";
import { InspirationHallPage } from "@/features/inspiration";

export default function InspirationsPage() {
  return (
    <AppShell>
      <InspirationHallPage accountMenu={UserMenuPopover} accountSettings={SettingsModal} />
    </AppShell>
  );
}
