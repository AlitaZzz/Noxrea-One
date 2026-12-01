/**
 * 时间线编辑器布局状态（仅会话内，不进入草稿或历史）。
 *
 * 高度模式：`auto` 按轨道数 + 实测横向滚动条推导；用户拖拽或键盘调整后进入
 * `manual`，双击分隔条回到 `auto`。窗口尺寸变化时 auto 重新推导、manual 重新
 * 钳制，但保留用户原始高度以便视口恢复。
 *
 * 资产栏宽度：固定 240–360px，默认 280px，与折叠状态独立；折叠时使用 48px
 * 图标条宽度，展开后恢复用户上次拖拽的宽度。
 */
"use client";

import { useCallback, useState, useSyncExternalStore } from "react";

import {
  autoTimelineHeight,
  clampTimelineAssetWidth,
  clampTimelineHeight,
  TIMELINE_ASSET_COLLAPSED_WIDTH,
  TIMELINE_ASSET_DEFAULT_WIDTH,
  TIMELINE_ASSET_MAX_WIDTH,
  TIMELINE_ASSET_MIN_WIDTH,
  TIMELINE_INSPECTOR_COLLAPSED_WIDTH,
  TIMELINE_INSPECTOR_WIDTH,
  TIMELINE_SCROLLBAR_FALLBACK_HEIGHT,
  timelineHeightBounds,
} from "./geometry";

const SERVER_VIEWPORT_HEIGHT = 800;

function subscribeViewport(callback: () => void): () => void {
  window.addEventListener("resize", callback);
  return () => window.removeEventListener("resize", callback);
}

function getViewportHeight(): number {
  return window.innerHeight;
}

function getServerViewportHeight(): number {
  return SERVER_VIEWPORT_HEIGHT;
}

export interface TimelineLayout {
  height: number;
  minHeight: number;
  maxHeight: number;
  assetWidth: number;
  assetMinWidth: number;
  assetMaxWidth: number;
  inspectorWidth: number;
  scrollbarHeight: number;
  assetCollapsed: boolean;
  inspectorCollapsed: boolean;
  setAssetCollapsed: (collapsed: boolean) => void;
  setInspectorCollapsed: (collapsed: boolean) => void;
  setScrollbarHeight: (height: number) => void;
  previewHeightResize: (height: number) => void;
  commitHeightResize: (height: number) => void;
  cancelHeightResize: () => void;
  resetHeightResize: () => void;
  previewAssetResize: (width: number) => void;
  commitAssetResize: (width: number) => void;
  cancelAssetResize: () => void;
}

export function useTimelineLayout(trackCount: number): TimelineLayout {
  const viewportHeight = useSyncExternalStore(
    subscribeViewport,
    getViewportHeight,
    getServerViewportHeight,
  );
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [manualHeight, setManualHeight] = useState(0);
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);
  const [scrollbarHeight, setScrollbarHeightState] = useState(
    TIMELINE_SCROLLBAR_FALLBACK_HEIGHT,
  );
  const [assetCollapsed, setAssetCollapsedState] = useState(false);
  // 默认折叠为 48px 图标条；会话内手动展开保持，关闭重开重置（规则 10.8.6）
  const [inspectorCollapsed, setInspectorCollapsed] = useState(true);
  const [assetManualWidth, setAssetManualWidth] = useState(TIMELINE_ASSET_DEFAULT_WIDTH);
  const [assetWidthPreview, setAssetWidthPreview] = useState<number | null>(null);

  const bounds = timelineHeightBounds(viewportHeight);
  // 新建轨热区是拖动期的视口覆盖层，不占常驻行：自动高度只按实际轨道数推导
  const autoHeight = clampTimelineHeight(
    autoTimelineHeight(trackCount, scrollbarHeight),
    viewportHeight,
  );
  const baseHeight = mode === "manual"
    ? clampTimelineHeight(manualHeight, viewportHeight)
    : autoHeight;
  const height = clampTimelineHeight(previewHeight ?? baseHeight, viewportHeight);
  const assetWidth = assetCollapsed
    ? TIMELINE_ASSET_COLLAPSED_WIDTH
    : clampTimelineAssetWidth(assetWidthPreview ?? assetManualWidth);

  const setScrollbarHeight = useCallback((next: number) => {
    setScrollbarHeightState((current) => (current === next ? current : next));
  }, []);
  const setAssetCollapsed = useCallback((collapsed: boolean) => {
    setAssetWidthPreview(null);
    setAssetCollapsedState(collapsed);
  }, []);
  const previewHeightResize = useCallback(
    (next: number) => setPreviewHeight(clampTimelineHeight(next, viewportHeight)),
    [viewportHeight],
  );
  const commitHeightResize = useCallback(
    (next: number) => {
      setPreviewHeight(null);
      setMode("manual");
      setManualHeight(clampTimelineHeight(next, viewportHeight));
    },
    [viewportHeight],
  );
  const cancelHeightResize = useCallback(() => setPreviewHeight(null), []);
  const resetHeightResize = useCallback(() => {
    setPreviewHeight(null);
    setMode("auto");
  }, []);
  const previewAssetResize = useCallback(
    (next: number) => setAssetWidthPreview(clampTimelineAssetWidth(next)),
    [],
  );
  const commitAssetResize = useCallback((next: number) => {
    setAssetWidthPreview(null);
    setAssetManualWidth(clampTimelineAssetWidth(next));
  }, []);
  const cancelAssetResize = useCallback(() => setAssetWidthPreview(null), []);

  return {
    height,
    minHeight: bounds.min,
    maxHeight: bounds.max,
    assetWidth,
    assetMinWidth: TIMELINE_ASSET_MIN_WIDTH,
    assetMaxWidth: TIMELINE_ASSET_MAX_WIDTH,
    inspectorWidth: inspectorCollapsed
      ? TIMELINE_INSPECTOR_COLLAPSED_WIDTH
      : TIMELINE_INSPECTOR_WIDTH,
    scrollbarHeight,
    assetCollapsed,
    inspectorCollapsed,
    setAssetCollapsed,
    setInspectorCollapsed,
    setScrollbarHeight,
    previewHeightResize,
    commitHeightResize,
    cancelHeightResize,
    resetHeightResize,
    previewAssetResize,
    commitAssetResize,
    cancelAssetResize,
  };
}
