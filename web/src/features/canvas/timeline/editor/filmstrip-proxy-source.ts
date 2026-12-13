/**
 * 胶片条编辑源 Hook（timeline-proxy-only-editing.md 规则 1 / 3 / 5）。
 *
 * 状态查询、轮询与页面级 ready 缓存在共享层
 * `timeline-proxy-sources.ts` / `proxy-status-page.ts`；本文件只保留胶片条的
 * 解码源选择语义：代理或手动降级原源；未就绪/失败时 src 为 null，组件显示占位，
 * 不读原源。
 */
"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { PageSpriteStatus, SpriteMediaDescriptor } from "../source/proxy-status-page";
import {
  cachedSpriteImage,
  loadSpriteImage,
  spriteImageVersion,
  subscribeSpriteImages,
  takeSpriteTransferredBytes,
} from "../source/sprite-image-cache";
import {
  type ProxySourceSelection,
  type TimelineProxySources,
  useTimelineProxySources,
  useTimelineProxySourceVersion,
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

export interface FilmstripSprite {
  readonly descriptor: SpriteMediaDescriptor;
  /** 已解析的最终图像地址（签名直连 / 同源流式） */
  readonly url: string;
}

export interface FilmstripSpriteSelection {
  /** 可渲染的雪碧图（描述 + 已加载图像）；未就绪/失败/未加载为 null */
  readonly sprite: FilmstripSprite | null;
  /** 雪碧图结算状态；胶片条据此选择回退原因 */
  readonly status: PageSpriteStatus;
}

/**
 * 胶片条雪碧图图像 Hook（规则 5.1–5.6）。
 *
 * 描述来自共享状态层（代理就绪后继续轮询到雪碧图结算）；图像按逻辑 URL 走
 * 页面会话缓存，同一源只加载一次。`allowLoad=false`（只读预览浮层）只复用
 * 已缓存图像，不发起新读取。页面隐藏时暂停加载；恢复后由 effect 重新请求。
 */
export function useFilmstripSprite(sourceKey: string, allowLoad: boolean): FilmstripSpriteSelection {
  const store = useTimelineProxySources();
  // 订阅状态层变化：雪碧图描述就绪时驱动本组件重渲染
  useTimelineProxySourceVersion();
  const descriptor = store?.spriteOf(sourceKey) ?? null;
  const logicalUrl = descriptor?.url ?? null;
  // 首帧同步复用页面会话已加载图像：同一源的后续片段挂载即命中，不先起解码订阅。
  const [loaded, setLoaded] = useState<{ logicalUrl: string; url: string } | null>(() => {
    if (!descriptor) return null;
    const cached = cachedSpriteImage(descriptor.url);
    return cached ? { logicalUrl: descriptor.url, url: cached.url } : null;
  });
  const [visible, setVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState !== "hidden",
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onChange = (): void => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);

  // 任一消费方加载完成都会递增缓存版本：其它片段/面板据此复用同一图像（规则 5.6）。
  const cacheVersion = useSyncExternalStore(subscribeSpriteImages, spriteImageVersion, () => 0);
  // 只读缓存查找：已加载图像按逻辑 URL 匹配，不触发网络；旧源的加载结果自然失配。
  const image = useMemo(() => {
    // 仅作为失效信号：缓存版本变化时重新查询已加载条目
    void cacheVersion;
    if (logicalUrl == null) return null;
    if (loaded?.logicalUrl === logicalUrl) return loaded;
    const cached = cachedSpriteImage(logicalUrl);
    return cached ? { logicalUrl, url: cached.url } : null;
  }, [logicalUrl, loaded, cacheVersion]);

  useEffect(() => {
    if (!logicalUrl || image || !allowLoad || !visible) return;
    let cancelled = false;
    void loadSpriteImage(logicalUrl).then((result) => {
      if (cancelled || !result) return;
      setLoaded({ logicalUrl, url: result.url });
    });
    return () => {
      cancelled = true;
    };
  }, [logicalUrl, image, allowLoad, visible]);

  // 实际传输字节：同一逻辑 URL 只上报一次（共享图像不重复累计）。
  const imageUrl = image?.url ?? null;
  useEffect(() => {
    if (!logicalUrl || !imageUrl) return;
    store?.noteSpriteBytes(takeSpriteTransferredBytes(logicalUrl));
  }, [logicalUrl, imageUrl, store]);

  const sprite = descriptor && image?.logicalUrl === descriptor.url
    ? { descriptor, url: image.url }
    : null;
  return {
    sprite,
    status: store?.spriteStatusOf(sourceKey) ?? "unknown",
  };
}
