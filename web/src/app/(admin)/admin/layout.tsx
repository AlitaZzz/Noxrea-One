/**
 * (admin) 路由组布局：管理后台外壳与会话初始化。
 * 路由级门禁由 proxy.ts 在服务端按角色完成（未登录 → /inspirations?login=1&next=/admin，非管理员 → /project），
 * 服务端 /api/admin/* 仍逐请求校验角色；这里只负责恢复会话与同步账号语言。
 */
"use client";

import { useSessionBootstrap } from "@/entities/user";
import { AdminShell } from "@/features/admin";
import { SettingsModal, UserMenuPopover } from "@/features/auth";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  useSessionBootstrap();

  return (
    <AdminShell accountMenu={UserMenuPopover} accountSettings={SettingsModal}>
      {children}
    </AdminShell>
  );
}