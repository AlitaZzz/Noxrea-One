/**
 * 胶片条代理解码源 Hook（规则 10.15.3.6）。
 *
 * 状态查询、轮询、初始 300ms 等待与页面级 ready 缓存在共享层
 * `timeline-proxy-sources.ts`；本文件只保留胶片条的解码源选择语义：
 * 代理优先、原源回退、订阅存续期间不切换、解码失败回调。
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
  /** 组件实际使用的解码源；未结算时暂用原源渲染，但不得订阅 */
  readonly src: string;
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
    ? store.selectionOf(sourceKey, cacheOnly)
    : { src: sourceKey, settled: true };
  const [selection, setSelection] = useState(computed);
  if (selection.src !== computed.src || selection.settled !== computed.settled) {
    setSelection(computed);
  }
  useEffect(() => {
    if (!store) return;
    return store.observe(sourceKey, cacheOnly, setSelection);
  }, [store, sourceKey, cacheOnly]);
  const reportSourceFailure = useCallback(
    (failedSrc: string) => {
      store?.reportSourceFailure(failedSrc);
    },
    [store],
  );
  return {
    src: selection.src ?? sourceKey,
    settled: selection.settled,
    reportSourceFailure: store ? reportSourceFailure : IDLE_REPORT,
  };
}

/** 供组件登记请求/订阅使用；没有 Provider 时返回 null（测试与独立挂载回退原源）。 */
export function useFilmstripProxySources(): TimelineProxySources | null {
  return useTimelineProxySources();
}
