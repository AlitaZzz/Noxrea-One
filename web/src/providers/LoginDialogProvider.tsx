/**
 * 全局登录弹窗宿主（app 层，specs/web/public-home-login-modal.md 规则 3「登录弹窗」）。
 * 跨页面持有弹窗开关与登录后回跳目标；弹窗 UI 来自 features/auth 公共 API。
 * 弹窗仅在打开时挂载（每次打开自动重置表单）；状态位于 SessionProviders 的账号键之外，
 * 登录成功切换账号导致页面子树重建时仍能完成关闭与 next 跳转。
 */
"use client";

import { useRouter } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

import { LoginModal } from "@/features/auth";

interface LoginDialogOptions {
  /** 登录成功后的站内回跳目标（受保护路由）；非法值忽略 */
  next?: string | null;
}

interface LoginDialogContextValue {
  openLogin: (options?: LoginDialogOptions) => void;
}

const LoginDialogContext = createContext<LoginDialogContextValue | null>(null);

export function useLoginDialog(): LoginDialogContextValue {
  const value = useContext(LoginDialogContext);
  if (!value) throw new Error("useLoginDialog must be used within LoginDialogProvider");
  return value;
}

/** 允许作为登录后回跳目标的受保护路由（规则 1.2 白名单） */
function isAllowedLoginNextPath(pathname: string): boolean {
  return (
    pathname === "/project" ||
    pathname.startsWith("/canvas/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/")
  );
}

/**
 * 校验并规范化登录后回跳目标：仅接受同源站内受保护路径（可带查询串）。
 * 外部链接、协议相对地址、反斜杠、控制字符与非白名单路径一律忽略。
 */
export function normalizeLoginNext(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, "http://internal.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "http://internal.invalid") return null;
  if (!isAllowedLoginNextPath(url.pathname)) return null;
  return `${url.pathname}${url.search}`;
}

interface LoginDialogState {
  open: boolean;
  next: string | null;
}

export function LoginDialogProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<LoginDialogState>({ open: false, next: null });

  const openLogin = useCallback((options?: LoginDialogOptions) => {
    setState({ open: true, next: normalizeLoginNext(options?.next) });
  }, []);

  const handleOpenChange = useCallback((open: boolean) => {
    if (!open) setState((prev) => (prev.open ? { open: false, next: null } : prev));
  }, []);

  const handleSuccess = useCallback(() => {
    const next = state.next;
    setState({ open: false, next: null });
    if (next) router.replace(next);
  }, [router, state.next]);

  const value = useMemo<LoginDialogContextValue>(() => ({ openLogin }), [openLogin]);

  return (
    <LoginDialogContext.Provider value={value}>
      {children}
      {state.open ? (
        <LoginModal open onOpenChange={handleOpenChange} onSuccess={handleSuccess} />
      ) : null}
    </LoginDialogContext.Provider>
  );
}
