/**
 * 预览编辑覆盖层的外部存储：选择轮廓、手柄与吸附参考线。
 *
 * 手势期间每帧只更新这份轻量状态与 compositor，不写 React 文档状态、
 * 不触发编辑器整树重渲染；覆盖层通过 `useSyncExternalStore` 局部刷新。
 */
"use client";

import { useSyncExternalStore } from "react";

import type { PreviewQuad, TransformHandle } from "./geometry";

export interface PreviewOverlayOutline {
  readonly trackId: string;
  readonly clipId: string;
  readonly quad: PreviewQuad;
}

export interface PreviewOverlayGuide {
  readonly axis: "x" | "y";
  readonly position: number;
}

export interface PreviewOverlayState {
  /** 文档合成尺寸（覆盖层 viewBox）。 */
  readonly documentWidth: number;
  readonly documentHeight: number;
  /** 文档像素 → 画布 CSS 像素。 */
  readonly spaceScale: number;
  readonly outlines: readonly PreviewOverlayOutline[];
  /** 仅单选且片段正在显示时存在；坐标均为文档像素。 */
  readonly handles: readonly TransformHandle[] | null;
  /** 文本目标的盒尺寸轴；用于把手柄文案从「缩放」切换为宽度/高度调整。 */
  readonly textHandleAxis: "width" | "height" | null;
  readonly guides: readonly PreviewOverlayGuide[];
}

export const EMPTY_PREVIEW_OVERLAY: PreviewOverlayState = {
  documentWidth: 0,
  documentHeight: 0,
  spaceScale: 1,
  outlines: [],
  handles: null,
  textHandleAxis: null,
  guides: [],
};

export interface PreviewOverlayStore {
  get(): PreviewOverlayState;
  set(value: PreviewOverlayState): void;
  subscribe(listener: () => void): () => void;
}

export function createPreviewOverlayStore(): PreviewOverlayStore {
  let value = EMPTY_PREVIEW_OVERLAY;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function usePreviewOverlay(store: PreviewOverlayStore): PreviewOverlayState {
  return useSyncExternalStore(store.subscribe, store.get, () => EMPTY_PREVIEW_OVERLAY);
}
