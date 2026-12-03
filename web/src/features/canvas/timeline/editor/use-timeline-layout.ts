/**
 * 时间线编辑器布局状态（仅会话内，不进入草稿或历史）。
 *
 * 高度模式：`auto` 按轨道数 + 实测横向滚动条推导；用户拖拽或键盘调整后进入
 * `manual`，双击分隔条回到 `auto`。窗口尺寸变化时 auto 重新推导、manual 重新
 * 钳制；面板尺寸由 Resizable 组件持有，本 Hook 只提供目标高度供编辑器同步。
 *
 * 资产栏宽度由 Resizable 面板持有；本 Hook 只保留折叠状态（外壳切换图标条）。
 */
"use client";

import { useCallback, useState, useSyncExternalStore } from "react";

import {
  autoTimelineHeight,
  clampTimelineHeight,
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
  inspectorWidth: number;
  scrollbarHeight: number;
  assetCollapsed: boolean;
  inspectorCollapsed: boolean;
  setAssetCollapsed: (collapsed: boolean) => void;
  setInspectorCollapsed: (collapsed: boolean) => void;
  setScrollbarHeight: (height: number) => void;
  commitHeightResize: (height: number) => void;
  resetHeightResize: () => void;
}

export function useTimelineLayout(trackCount: number): TimelineLayout {
  const viewportHeight = useSyncExternalStore(
    subscribeViewport,
    getViewportHeight,
    getServerViewportHeight,
  );
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [manualHeight, setManualHeight] = useState(0);
  const [scrollbarHeight, setScrollbarHeightState] = useState(
    TIMELINE_SCROLLBAR_FALLBACK_HEIGHT,
  );
  const [assetCollapsed, setAssetCollapsed] = useState(false);
  // 默认折叠为 48px 图标条；会话内手动展开保持，关闭重开重置（规则 10.8.6）
  const [inspectorCollapsed, setInspectorCollapsed] = useState(true);

  const bounds = timelineHeightBounds(viewportHeight);
  // 新建轨热区是拖动期的视口覆盖层，不占常驻行：自动高度只按实际轨道数推导
  const autoHeight = clampTimelineHeight(
    autoTimelineHeight(trackCount, scrollbarHeight),
    viewportHeight,
  );
  const height = mode === "manual"
    ? clampTimelineHeight(manualHeight, viewportHeight)
    : autoHeight;

  const setScrollbarHeight = useCallback((next: number) => {
    setScrollbarHeightState((current) => (current === next ? current : next));
  }, []);
  const commitHeightResize = useCallback(
    (next: number) => {
      setMode("manual");
      setManualHeight(clampTimelineHeight(next, viewportHeight));
    },
    [viewportHeight],
  );
  const resetHeightResize = useCallback(() => setMode("auto"), []);

  return {
    height,
    minHeight: bounds.min,
    maxHeight: bounds.max,
    inspectorWidth: inspectorCollapsed
      ? TIMELINE_INSPECTOR_COLLAPSED_WIDTH
      : TIMELINE_INSPECTOR_WIDTH,
    scrollbarHeight,
    assetCollapsed,
    inspectorCollapsed,
    setAssetCollapsed,
    setInspectorCollapsed,
    setScrollbarHeight,
    commitHeightResize,
    resetHeightResize,
  };
}
