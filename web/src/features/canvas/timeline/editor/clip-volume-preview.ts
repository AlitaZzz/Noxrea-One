/**
 * 片段音量线拖动预览的外部存储。
 *
 * 拖动预览只驱动音量线 tooltip 与检查器局部显示，不能写回草稿或触发整棵轨道树
 * 重渲染；检查器通过 `useSyncExternalStore` 订阅这份轻量状态。
 */
"use client";

import { useSyncExternalStore } from "react";

export interface ClipVolumePreview {
  trackId: string;
  clipId: string;
  db: number;
}

export interface ClipVolumePreviewStore {
  get(): ClipVolumePreview | null;
  set(value: ClipVolumePreview | null): void;
  subscribe(listener: () => void): () => void;
}

export function createClipVolumePreviewStore(): ClipVolumePreviewStore {
  let value: ClipVolumePreview | null = null;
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

export function useClipVolumePreview(store: ClipVolumePreviewStore): ClipVolumePreview | null {
  return useSyncExternalStore(store.subscribe, store.get, () => null);
}
