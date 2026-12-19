"use client";

import { useEffect } from "react";

import { initializeSession } from "./commands";

/**
 * 布局级会话恢复：挂载时触发 `/me`（并发去重、切换会话时旧请求作废），
 * 账号语言等偏好由 store 在会话确认时统一同步，调用方无需再写守卫逻辑。
 */
export function useSessionBootstrap(): void {
  useEffect(() => {
    void initializeSession();
  }, []);
}
