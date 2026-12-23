/**
 * 项目列表页路由壳（/project）。
 * 客户端组合根：左侧「灵感 / 画布」菜单由 StudioSidebar 提供，
 * 页面内容与右上角账号菜单保持 ProjectListPage 原有实现；
 * 画布保存的 flush 能力由本层注入（features/project 不导入 canvas）。
 */
"use client";

import StudioSidebar from "@/components/layout/StudioSidebar";
import { SettingsModal, UserMenuPopover } from "@/features/auth";
import { flushCanvasSave } from "@/features/canvas";
import { ProjectListPage } from "@/features/project";

export default function ProjectPage() {
  return (
    <StudioSidebar hideHeader>
      <ProjectListPage
        flushPendingCanvasSaves={flushCanvasSave}
        accountMenu={UserMenuPopover}
        accountSettings={SettingsModal}
      />
    </StudioSidebar>
  );
}
