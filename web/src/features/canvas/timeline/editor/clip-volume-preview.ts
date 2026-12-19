/**
 * 片段音量线拖动预览的外部存储。
 *
 * 拖动预览只驱动音量线 tooltip 与检查器局部显示，不能写回草稿或触发整棵轨道树
 * 重渲染；检查器通过 `useSyncExternalStore` 订阅这份轻量状态。
 */
"use client";

import { createExternalStore, type ExternalStore, useExternalStore } from "@/lib/external-store";

export interface ClipVolumePreview {
  trackId: string;
  clipId: string;
  db: number;
}

export type ClipVolumePreviewStore = ExternalStore<ClipVolumePreview | null>;

export function createClipVolumePreviewStore(): ClipVolumePreviewStore {
  return createExternalStore<ClipVolumePreview | null>(null);
}

export function useClipVolumePreview(store: ClipVolumePreviewStore): ClipVolumePreview | null {
  return useExternalStore(store, null);
}
