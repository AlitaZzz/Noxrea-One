/**
 * 裁剪选框交互 Hook（图片 / 视频裁剪面板共用）。
 * 管理比例、选框状态与指针拖拽；测量目标由调用方通过 ref 注入
 * （图片面板指向 <img>，视频面板指向覆盖层容器）。
 */
"use client";

import { type PointerEvent as ReactPointerEvent, type RefObject,useCallback, useRef, useState } from "react";

import {
  aspectCropRect,
  type CropHandle,
  type CropRect,
  type DisplaySize,
  dragCropRect,
  INITIAL_CROP_RECT,
} from "./crop-selection";

interface DragState {
  handle: CropHandle;
  startMouseX: number;
  startMouseY: number;
  startRect: CropRect;
}

export function useCropSelection<T extends HTMLElement>(
  targetRef: RefObject<T | null>,
  displaySize: DisplaySize,
) {
  const [aspect, setAspect] = useState<number | undefined>(undefined);
  const [crop, setCrop] = useState<CropRect>(INITIAL_CROP_RECT);
  const dragRef = useRef<DragState | null>(null);

  // 显示像素 → 选框比例（0-1）
  const getFraction = useCallback((clientX: number, clientY: number) => {
    const target = targetRef.current;
    if (!target) return { x: 0, y: 0 };
    const rect = target.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  }, [targetRef]);

  const handlePointerDown = useCallback((e: ReactPointerEvent, handle: CropHandle) => {
    e.stopPropagation();
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      handle,
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startRect: { ...crop },
    };
  }, [crop]);

  const handlePointerMove = useCallback((e: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const target = targetRef.current;
    if (!target) return;
    const pt = getFraction(e.clientX, e.clientY);
    const rect = target.getBoundingClientRect();
    const dx = pt.x - (drag.startMouseX - rect.left) / rect.width;
    const dy = pt.y - (drag.startMouseY - rect.top) / rect.height;
    setCrop(dragCropRect({
      startRect: drag.startRect,
      handle: drag.handle,
      dx,
      dy,
      aspect,
      displaySize,
    }));
  }, [getFraction, aspect, displaySize, targetRef]);

  const handlePointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  const handleAspectChange = useCallback((newAspect?: number) => {
    setAspect(newAspect);
    if (newAspect && newAspect > 0) {
      setCrop(aspectCropRect(newAspect, displaySize));
    }
  }, [displaySize]);

  const handleReset = useCallback(() => {
    setAspect(undefined);
    setCrop(INITIAL_CROP_RECT);
  }, []);

  return {
    aspect,
    crop,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleAspectChange,
    handleReset,
  };
}
