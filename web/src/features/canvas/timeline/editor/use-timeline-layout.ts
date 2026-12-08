/**
 * 时间线编辑器布局状态（仅会话内，不进入草稿或历史）。
 *
 * 高度模式：`auto` 按轨道数 + 实测横向滚动条推导；用户拖拽或键盘调整后进入
 * `manual`，双击分隔条回到 `auto`。窗口尺寸变化时 auto 重新推导、manual 重新
 * 钳制；面板尺寸由 Resizable 面板持有，本 Hook 只提供目标高度供编辑器同步。
 */
"use client";

import { useCallback, useState, useSyncExternalStore } from "react";

import type { TimelineTrackKind } from "@/features/canvas/timeline/model";

import {
  autoTimelineHeight,
  clampTimelineHeight,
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
  scrollbarHeight: number;
  setScrollbarHeight: (height: number) => void;
  commitHeightResize: (height: number) => void;
  resetHeightResize: () => void;
}

export function useTimelineLayout(trackKinds: readonly TimelineTrackKind[]): TimelineLayout {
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

  const bounds = timelineHeightBounds(viewportHeight);
  // 新建轨热区是拖动期的视口覆盖层，不占常驻行：自动高度只按实际轨道推导，
  // 文本轨行盒比视频/音频轨矮。
  const autoHeight = clampTimelineHeight(
    autoTimelineHeight(trackKinds, scrollbarHeight),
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
    scrollbarHeight,
    setScrollbarHeight,
    commitHeightResize,
    resetHeightResize,
  };
}
