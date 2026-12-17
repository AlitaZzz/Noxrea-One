/**
 * 管理后台系统设置页路由壳（/admin/settings）。
 */
"use client";

import { Suspense } from "react";

import { AdminSettingsPage } from "@/features/admin";

export default function AdminSettingsRoute() {
  return (
    <Suspense fallback={null}>
      <AdminSettingsPage />
    </Suspense>
  );
}
