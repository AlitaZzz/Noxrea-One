"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface FocusRequest {
  targetId: string;
  seq: number;
}

/**
 * 管理后台表单校验定位：请求聚焦指定字段并滚动到可视区中央。
 * 目标元素可能依赖同一次 state 更新展开（如高级配置 / 前台能力编辑区），
 * 因此在提交后的 effect 中按 id 查找，而不是在事件处理器里同步执行。
 */
export function useAdminFieldFocus() {
  const [request, setRequest] = useState<FocusRequest | null>(null);
  const lastHandledSeq = useRef(0);

  useEffect(() => {
    if (!request || request.seq === lastHandledSeq.current) return;
    const target = document.getElementById(request.targetId);
    if (!target) return;
    lastHandledSeq.current = request.seq;
    target.scrollIntoView?.({ block: "center" });
    target.focus();
  }, [request]);

  return useCallback((targetId: string) => {
    if (!targetId) return;
    setRequest((prev) => ({ targetId, seq: (prev?.seq ?? 0) + 1 }));
  }, []);
}
