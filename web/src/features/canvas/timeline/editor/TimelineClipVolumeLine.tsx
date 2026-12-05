/**
 * 音频轨片段内的可拖拽音量线（OpenCut dB 模型）。
 *
 * 只发出预览/提交/取消回调，不直接写草稿历史；拖动预览由父级按 rAF 合并到
 * 播放引擎的轻量增益通道。命中区覆盖 14px、横向铺满波形区，必须吞掉指针与
 * 键盘事件，避免触发片段拖动、框选或时间线全局快捷键。
 */
"use client";

import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  isPrimaryLeftPointerDown,
  startWindowPointerSession,
} from "@/features/canvas/editing/window-pointer-session";
import {
  TIMELINE_CLIP_VOLUME_DB_MAX,
  TIMELINE_CLIP_VOLUME_DB_MIN,
} from "@/features/canvas/timeline/model";

import {
  clipDbToLineTop,
  formatClipVolumeDb,
  lineYToClipDb,
  quantizeClipVolumeDb,
  VOLUME_DB_STEP,
  VOLUME_LINE_HIT_AREA_PX,
} from "../audio/volume";

export interface TimelineClipVolumeLineProps {
  trackId: string;
  clipId: string;
  /** 文档中的片段音量（dB） */
  volume: number;
  /** 片段名称：用于可访问名称 */
  label: string;
  /** 波形区高度（片段高度 - 名称条高度） */
  areaHeight: number;
  /** 波形区顶部偏移（名称条高度） */
  top: number;
  /** 导出等全局禁用：不可聚焦、不可拖动 */
  disabled?: boolean;
  /** 指针按下时选中该片段 */
  onSelect: () => void;
  onPreview: (trackId: string, clipId: string, db: number) => void;
  onCommit: (trackId: string, clipId: string, db: number) => void;
  onCancel: (trackId: string, clipId: string) => void;
}

export function TimelineClipVolumeLine({
  trackId,
  clipId,
  volume,
  label,
  areaHeight,
  top,
  disabled = false,
  onSelect,
  onPreview,
  onCommit,
  onCancel,
}: TimelineClipVolumeLineProps) {
  const { t } = useTranslation();
  const areaRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef<HTMLDivElement>(null);
  const detachRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<{ pointerId: number; db: number } | null>(null);
  const [dragDb, setDragDb] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);

  // 卸载时结束仍然存在的窗口指针会话（编辑器关闭/片段被删除）
  useEffect(() => () => {
    detachRef.current?.();
    detachRef.current = null;
    dragRef.current = null;
  }, []);

  const db = dragDb ?? volume;
  const lineTop = clipDbToLineTop(db, areaHeight);
  const labelVisible = dragDb !== null || focused;

  const finish = useCallback((cancelled: boolean) => {
    const drag = dragRef.current;
    detachRef.current?.();
    detachRef.current = null;
    dragRef.current = null;
    setDragDb(null);
    if (!drag) return;
    if (cancelled) onCancel(trackId, clipId);
    else onCommit(trackId, clipId, drag.db);
  }, [clipId, onCancel, onCommit, trackId]);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !isPrimaryLeftPointerDown(event.nativeEvent)) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect();
    hitRef.current?.focus({ preventScroll: true });
    const area = areaRef.current;
    if (!area || dragRef.current) return;
    const rect = area.getBoundingClientRect();
    const pointerId = event.pointerId;
    const dbAt = (clientY: number) => lineYToClipDb(clientY - rect.top, areaHeight);
    // 按下只进入会话；首次移动才改变音量，单击不会产生历史
    dragRef.current = { pointerId, db: volume };
    setDragDb(volume);
    detachRef.current = startWindowPointerSession({
      onMove: (pointerEvent) => {
        if (pointerEvent.pointerId !== pointerId || !dragRef.current) return;
        const next = dbAt(pointerEvent.clientY);
        if (next === dragRef.current.db) return;
        dragRef.current.db = next;
        setDragDb(next);
        onPreview(trackId, clipId, next);
      },
      onUp: (pointerEvent) => {
        if (pointerEvent.pointerId !== pointerId) return;
        if (dragRef.current) {
          const next = dbAt(pointerEvent.clientY);
          if (next !== dragRef.current.db) {
            dragRef.current.db = next;
            setDragDb(next);
            onPreview(trackId, clipId, next);
          }
        }
        finish(false);
      },
      onCancel: () => finish(true),
      onBlur: () => finish(true),
      onEscape: () => finish(true),
    });
  }, [areaHeight, clipId, disabled, finish, onPreview, onSelect, trackId, volume]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    let next: number;
    switch (event.key) {
      case "ArrowUp":
        next = volume + (event.shiftKey ? 1 : VOLUME_DB_STEP);
        break;
      case "ArrowDown":
        next = volume - (event.shiftKey ? 1 : VOLUME_DB_STEP);
        break;
      case "Home":
        next = TIMELINE_CLIP_VOLUME_DB_MIN;
        break;
      case "End":
        next = TIMELINE_CLIP_VOLUME_DB_MAX;
        break;
      default:
        return;
    }
    // 阻止冒泡：方向键同时被时间线全局快捷键（帧定位/换位）使用
    event.preventDefault();
    event.stopPropagation();
    onCommit(trackId, clipId, quantizeClipVolumeDb(next));
  }, [clipId, disabled, onCommit, trackId, volume]);

  return (
    <div
      ref={areaRef}
      className="group/volume pointer-events-none absolute inset-x-0"
      style={{ top, height: areaHeight }}
    >
      <div
        ref={hitRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-orientation="vertical"
        aria-valuemin={TIMELINE_CLIP_VOLUME_DB_MIN}
        aria-valuemax={TIMELINE_CLIP_VOLUME_DB_MAX}
        aria-valuenow={db}
        aria-valuetext={formatClipVolumeDb(db)}
        aria-label={t("timeline.tracks.clipVolumeLine", { label })}
        aria-disabled={disabled || undefined}
        className={`pointer-events-auto absolute inset-x-0 touch-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
          disabled ? "cursor-not-allowed" : "cursor-ns-resize"
        }`}
        style={{ top: lineTop - VOLUME_LINE_HIT_AREA_PX / 2, height: VOLUME_LINE_HIT_AREA_PX }}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={(event) => event.stopPropagation()}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 ${
            dragDb !== null ? "bg-white" : "bg-white/50 group-hover/volume:bg-white/80"
          }`}
        />
      </div>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded bg-black/70 px-1 py-0.5 text-[10px] tabular-nums text-white transition-opacity motion-reduce:transition-none ${
          labelVisible ? "opacity-100" : "opacity-0 group-hover/volume:opacity-100"
        }`}
        style={{ top: Math.max(lineTop - 4, 12) }}
      >
        {formatClipVolumeDb(db)}
      </span>
    </div>
  );
}
