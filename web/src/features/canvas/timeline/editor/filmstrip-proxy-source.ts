/**
 * 胶片条编辑源 Hook（timeline-proxy-only-editing.md 规则 1 / 3 / 5）。
 *
 * 状态查询、轮询与页面级 ready 缓存在共享层
 * `timeline-proxy-sources.ts` / `proxy-status-page.ts`；本文件只保留胶片条的
 * 解码源选择语义：代理或手动降级原源；未就绪/失败时 src 为 null，组件显示占位，
 * 不读原源。
 */
"use client";

import { useCallback, useEffect, useState } from "react";

import {
  type ProxySourceSelection,
  type TimelineProxySources,
  useTimelineProxySources,
} from "./timeline-proxy-sources";

export type FilmstripDecodeSourceSelection = ProxySourceSelection;

export interface FilmstripDecodeSource {
  /** 组件实际使用的解码源；null 表示代理未就绪/失败，显示占位且不得订阅 */
  readonly src: string | null;
  readonly settled: boolean;
  reportSourceFailure: (src: string) => void;
}

const IDLE_REPORT = (): void => undefined;

/**
 * 解码源选择 Hook。`cacheOnly` 为 true 时不等待状态查询，也不发起请求：
 * 只读消费者立即复用当前源或页面缓存。
 */
export function useFilmstripDecodeSource(
  sourceKey: string,
  cacheOnly = false,
): FilmstripDecodeSource {
  const store = useTimelineProxySources();
  const computed: FilmstripDecodeSourceSelection = store
    ? store.selectionOf(sourceKey)
    : { source: sourceKey, settled: true };
  const [selection, setSelection] = useState(computed);
  if (selection.source !== computed.source || selection.settled !== computed.settled) {
    setSelection(computed);
  }
  useEffect(() => {
    if (!store) return;
    return store.observe(sourceKey, setSelection, cacheOnly);
  }, [store, sourceKey, cacheOnly]);
  // 短代理 Blob 就绪只影响下一次取帧：帧源在每批请求开始时查询共享 Blob，
  // 不中止当前批次。
  const reportSourceFailure = useCallback(
    (failedSrc: string) => {
      store?.reportSourceFailure(failedSrc);
    },
    [store],
  );
  return {
    src: selection.source,
    settled: selection.settled,
    reportSourceFailure: store ? reportSourceFailure : IDLE_REPORT,
  };
}

/** 供组件登记请求/订阅使用；没有 Provider 时返回 null（测试与独立挂载回退原源）。 */
export function useFilmstripProxySources(): TimelineProxySources | null {
  return useTimelineProxySources();
}
