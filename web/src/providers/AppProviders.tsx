/**
 * 全局 Provider 聚合层。
 * 装配 React Query、项目 UI Provider、业务启动任务与 <html lang> 语言同步。
 */
"use client";

import "@/lib/i18n/config";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import AppUiProvider from "@/components/ui/AppUiProvider";
import { ThemeModeProvider } from "@/components/ui/theme-mode";
import { invalidateSession, logout, useCurrentUser, useSessionStatus, useSessionUser } from "@/entities/user";
import { setUnauthorizedHandler, setUnauthorizedNavigationHandler } from "@/lib/api/client";
import { loadUploadFormats } from "@/lib/upload-formats";

import { LoginDialogProvider } from "./LoginDialogProvider";

/** 401 的会话清理动作来自 entities/user，由 app 层注入给 lib/api/client，避免 lib 反向依赖 entity。
 *  是否按「会话过期」处理按当前会话状态分流：已确认登录会话 → logout + 过期标记 + 回公开首页弹窗；
 *  游客 / 未确认会话 → 仅本地失效清理，不提示不导航（specs/web/public-home-login-modal.md 规则 5.2）。 */
function UnauthorizedHandlerRegistrar() {
  const router = useRouter();
  const sessionStatus = useSessionStatus();
  useEffect(() => {
    setUnauthorizedHandler(async () => {
      if (sessionStatus === "authenticated") {
        await logout();
        return "expired";
      }
      invalidateSession();
      return "silent";
    });
    setUnauthorizedNavigationHandler(() => router.replace("/inspirations?login=1"));
    return () => {
      setUnauthorizedHandler(null);
      setUnauthorizedNavigationHandler(null);
    };
  }, [router, sessionStatus]);
  return null;
}

/** 仅已确认会话（不含展示缓存占位）预热上传格式白名单（失败静默回落兜底值），供各上传入口同步读取。
 *  未登录/未确认不发：接口要求鉴权，提前预热是必败请求（登录页上的 401 噪音）。 */
function UploadFormatsWarmup() {
  // 依赖收窄到用户 id：偏好保存等只替换 user 对象的更新不应重复触发预热
  const userId = useSessionUser()?.id;
  useEffect(() => {
    if (userId !== undefined) void loadUploadFormats();
  }, [userId]);
  return null;
}

/** 同步当前语言到 <html lang>，随语言切换实时更新 */
function HtmlLangSync() {
  const { i18n } = useTranslation();
  useEffect(() => {
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);
  return null;
}

const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

function systemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(SYSTEM_DARK_QUERY).matches
  );
}

function subscribeSystemTheme(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const media = window.matchMedia(SYSTEM_DARK_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** 未登录（无账号主题偏好）时跟随系统深浅色并实时响应切换 */
function useSystemTheme(): "light" | "dark" {
  return useSyncExternalStore(
    subscribeSystemTheme,
    () => (systemPrefersDark() ? "dark" : "light"),
    () => "light",
  );
}

/**
 * 同步主题到 <html>，并向下提供主题模式，让全局 shadcn 令牌、
 * 画布控件与 React Flow 共用一个主题来源。
 * 账号主题偏好优先；未登录（或账号未带有效偏好）时按系统 prefers-color-scheme 跟随。
 */
function ThemeModeSync({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  const systemTheme = useSystemTheme();
  const accountTheme = user?.theme === "light" ? "light" : user?.theme === "dark" ? "dark" : null;
  // 上下文在 SSR / 水合期使用稳定的服务端快照；DOM 主题类未登录时直接读当前系统偏好，
  // 与首屏内联脚本保持一致，避免水合瞬间用服务端快照覆盖已设置的主题。
  const appliedTheme = accountTheme ?? (systemPrefersDark() ? "dark" : "light");
  const theme = accountTheme ?? systemTheme;

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", appliedTheme === "dark");
    root.classList.toggle("light", appliedTheme === "light");
  }, [appliedTheme]);

  return <ThemeModeProvider theme={theme}>{children}</ThemeModeProvider>;
}

function SessionProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
  }));
  useEffect(() => () => { queryClient.clear(); }, [queryClient]);
  return (
    <QueryClientProvider client={queryClient}>
      {children}
    </QueryClientProvider>
  );
}

export function AppProviders({ children }: { children: ReactNode }) {
  const userId = useCurrentUser()?.id;
  return (
    <AppUiProvider>
      <UnauthorizedHandlerRegistrar />
      <UploadFormatsWarmup />
      <HtmlLangSync />
      <ThemeModeSync>
        <LoginDialogProvider>
          <SessionProviders key={userId ?? "guest"}>{children}</SessionProviders>
        </LoginDialogProvider>
      </ThemeModeSync>
    </AppUiProvider>
  );
}
