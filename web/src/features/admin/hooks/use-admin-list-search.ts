"use client";

import { ADMIN_LIST_SEARCH_MAX_LENGTH } from "@leosa/shared/admin";
import { truncateUtf16 } from "@leosa/shared/text";
import { useCallback, useEffect, useRef, useState } from "react";

const SEARCH_DEBOUNCE_MS = 300;

interface UseAdminListSearchOptions {
  /** 防抖提交或重置搜索后触发，用于回到第一页等联动 */
  onCommit?: () => void;
}

/**
 * 管理列表搜索框的输入与防抖提交：输入受共享长度上限约束，
 * 提交值始终 trim 后作为查询条件；空白输入不视为有效筛选。
 */
export function useAdminListSearch({ onCommit }: UseAdminListSearchOptions = {}) {
  const [input, setInputState] = useState("");
  const [committed, setCommitted] = useState("");
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  const normalized = input.trim();

  useEffect(() => {
    if (normalized === committed) return;
    const timer = window.setTimeout(() => {
      setCommitted(normalized);
      onCommitRef.current?.();
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [normalized, committed]);

  const setInput = useCallback((raw: string) => {
    setInputState(truncateUtf16(raw, ADMIN_LIST_SEARCH_MAX_LENGTH));
  }, []);

  const reset = useCallback(() => {
    setInputState("");
    setCommitted("");
    onCommitRef.current?.();
  }, []);

  return {
    input,
    setInput,
    committed,
    reset,
    /** 输入或已提交搜索包含有效非空白内容（用于重置按钮显隐） */
    active: normalized !== "" || committed !== "",
  };
}
