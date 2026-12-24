/**
 * 公开首页登录入口桥接（app 层，specs/web/public-home-login-modal.md 规则 3.4）。
 * 读取 `/inspirations?login=1&next=…` 打开登录弹窗并消费参数：
 * 地址栏立即清理为 `/inspirations`（原生 replaceState 经 Next 集成同步路由），
 * 刷新不再自动弹窗，也不重载页面或丢失已加载内容。
 */
"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import { useLoginDialog } from "@/providers/LoginDialogProvider";

export default function LoginEntryBridge() {
  const searchParams = useSearchParams();
  const { openLogin } = useLoginDialog();
  const handledQueryRef = useRef<string | null>(null);
  const query = searchParams.toString();

  useEffect(() => {
    const params = new URLSearchParams(query);
    if (params.get("login") !== "1") {
      handledQueryRef.current = null;
      return;
    }
    if (handledQueryRef.current === query) return;
    handledQueryRef.current = query;
    openLogin({ next: params.get("next") });
    window.history.replaceState(window.history.state, "", "/inspirations");
  }, [query, openLogin]);

  return null;
}
