/**
 * 参考区缩略卡片拖拽排序的交互逻辑（图片 / 视频 / 音频卡片共用）。
 * 只接受同类参考卡片（同 MIME）拖放，跨类型拖拽一律拒绝；拖起重播时上报父级聚合态。
 */
"use client";

import { type DragEvent, useState } from "react";

import { REF_DRAG_MIME, type RefDragKind } from "./ref-drag";

interface UseRefCardDragOptions {
  /** 本卡片的参考值（拖拽载荷与排序目标均使用它） */
  value: string;
  /** 参考类型，决定私有 MIME */
  kind: RefDragKind;
  /** 拖放排序回调（dragged / target 均为参考值） */
  onReorder: (dragged: string, target: string) => void;
  /** 上报自身拖拽状态（父级聚合后经 dragActive 回传，用于抑制其它卡片预览） */
  onDragStateChange?: (dragging: boolean) => void;
  /** 拖拽图像取卡片内该选择器命中的元素；省略时使用卡片自身 */
  dragImageSelector?: string;
}

export function useRefCardDrag({
  value,
  kind,
  onReorder,
  onDragStateChange,
  dragImageSelector,
}: UseRefCardDragOptions) {
  const [dragOver, setDragOver] = useState(false);
  const [dragging, setDragging] = useState(false);
  const mime = REF_DRAG_MIME[kind];

  const dragHandlers = {
    onDragStart: (e: DragEvent<HTMLElement>) => {
      e.dataTransfer.setData(mime, value);
      e.dataTransfer.setData("text/plain", value);
      e.dataTransfer.effectAllowed = "move";
      setDragging(true);
      onDragStateChange?.(true);
      const card = e.currentTarget as HTMLElement;
      const image = dragImageSelector ? card.querySelector(dragImageSelector) : card;
      if (image) e.dataTransfer.setDragImage(image, 28, 28);
    },
    onDragEnd: () => {
      setDragging(false);
      onDragStateChange?.(false);
    },
    onDragEnter: (e: DragEvent<HTMLElement>) => {
      // 部分浏览器要求 dragenter 也 preventDefault，否则后续 drop 不会触发
      e.preventDefault();
      e.stopPropagation();
    },
    onDragOver: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.dataTransfer.types.includes(mime)) {
        e.dataTransfer.dropEffect = "none"; // 仅同类参考可落在此位置
        return;
      }
      e.dataTransfer.dropEffect = "move";
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDrop: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      const dragged = e.dataTransfer.getData("text/plain");
      if (!dragged || dragged === value) return;
      onReorder(dragged, value); // 面板侧按排序偏好校验，非本类参考自动忽略
    },
  };

  return { dragOver, dragging, dragHandlers };
}
