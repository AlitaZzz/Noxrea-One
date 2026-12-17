/**
 * (admin) 路由组布局：管理后台外壳与会话初始化。
 * 路由级门禁由 proxy.ts 在服务端按角色完成（未登录 → /login，非管理员 → /project），
 * 服务端 /api/admin/* 仍逐请求校验角色；这里只负责恢复会话与同步账号语言。
 */
"use client";

import { useEffect } from "react";

import { initializeSession } from "@/entities/user";
import { AdminShell } from "@/features/admin";
import { SettingsModal, UserMenuPopover } from "@/features/auth";
import { setAppLanguage } from "@/lib/i18n/config";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      const user = await initializeSession();
      if (cancelled || !user) return;
      setAppLanguage(user.language === "en" ? "en" : "zh");
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminShell accountMenu={UserMenuPopover} accountSettings={SettingsModal}>
      {children}
    </AdminShell>
  );
}
