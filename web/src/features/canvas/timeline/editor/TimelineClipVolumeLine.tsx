/**
 * 音频轨片段内的可拖拽音量线（OpenCut dB 模型）。
 *
 * 只发出预览/提交/取消回调，不直接写草稿历史；拖动预览由父级按 rAF 合并到
 * 播放引擎的轻量增益通道。命中区覆盖 14px、横向铺满波形区，必须吞掉指针与
 * 键盘事件，避免触发片段拖动、框选或时间线全局快捷键。
 */
"use client";

import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  isPrimaryLeftPointerDown,
  startWindowPointerSession,
} from "@/features/canvas/editing/window-pointer-session";
import { evaluateTimelineChannel } from "@/features/canvas/timeline/animation";
import {
  TIMELINE_CLIP_VOLUME_DB_MAX,
  TIMELINE_CLIP_VOLUME_DB_MIN,
  type TimelineKeyframe,
} from "@/features/canvas/timeline/model";

import {
  clipDbToLineTop,
  formatClipVolumeDb,
  lineYToClipDb,
  quantizeClipVolumeDb,
  VOLUME_DB_STEP,
  VOLUME_LINE_HIT_AREA_PX,
} from "../audio/volume";
import { useTimelineSessionReporter } from "./TimelineSessionContext";

/** dB 标签相对指针的右上偏移：避免鼠标图标遮住标签/音量线交点 */
const LABEL_POINTER_OFFSET_X_PX = 10;
const LABEL_POINTER_OFFSET_Y_PX = 10;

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
  const reportSession = useTimelineSessionReporter();
  const areaRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const detachRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    db: number;
    /** 是否发生过指针移动；单击不得把命中区内任意 Y 当作新的音量。 */
    moved: boolean;
    /** 波形区左边界：拖动期间随窗口指针换算标签横坐标 */
    left: number;
    /** 波形区宽度：用于把标签夹在片段内 */
    width: number;
  } | null>(null);
  const [dragDb, setDragDb] = useState<number | null>(null);
  const [labelX, setLabelX] = useState<number | null>(null);

  // 卸载时结束仍然存在的窗口指针会话（编辑器关闭/片段被删除）
  useEffect(() => () => {
    detachRef.current?.();
    detachRef.current = null;
    dragRef.current = null;
    reportSession(false);
  }, [reportSession]);

  const db = dragDb ?? volume;
  const lineTop = clipDbToLineTop(db, areaHeight);
  // 与 OpenCut 一致：dB 标签只在拖动期间显示；松手/取消后立即隐藏，
  // 不随命中区余留的焦点或悬停继续保持可见。键盘反馈由 aria-valuetext 提供。
  const labelVisible = dragDb !== null;

  // 标签始终挂载（透明度控制显隐），可在拖动前测出宽度用于边缘翻转与夹取；
  // 在渲染提交后更新，避免 pointermove 里读取 offsetWidth 触发同步布局。
  const labelWidthRef = useRef(0);
  useLayoutEffect(() => {
    labelWidthRef.current = labelRef.current?.offsetWidth ?? 0;
  }, [db]);

  const finish = useCallback((cancelled: boolean) => {
    const drag = dragRef.current;
    detachRef.current?.();
    detachRef.current = null;
    dragRef.current = null;
    setDragDb(null);
    reportSession(false);
    // 不重置 labelX：标签在最后一次指针位置原地淡出；重置会跳回中间闪一下。
    if (!drag) return;
    if (cancelled) onCancel(trackId, clipId);
    else onCommit(trackId, clipId, drag.db);
  }, [clipId, onCancel, onCommit, reportSession, trackId]);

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
    // 按下只进入会话；首次移动才改变音量，单击不会产生历史。
    // 会话期间父编辑器必须把 Escape 让给 window 会话取消，而不是清空选区。
    dragRef.current = { pointerId, db: volume, moved: false, left: rect.left, width: rect.width };
    reportSession(true);
    setDragDb(volume);
    // 标签放在指针右上方（鼠标图标不遮挡）；右边缘放不下时翻到指针左侧，
    // 再夹在片段内。与 dB 是否变化无关，纯横向移动也要更新。
    const updateLabelX = (clientX: number) => {
      const drag = dragRef.current;
      if (!drag) return;
      const pointerX = clientX - drag.left;
      const labelWidth = labelWidthRef.current;
      let left = pointerX + LABEL_POINTER_OFFSET_X_PX;
      if (left + labelWidth > drag.width) left = pointerX - LABEL_POINTER_OFFSET_X_PX - labelWidth;
      const maxLeft = Math.max(0, drag.width - labelWidth);
      setLabelX(Math.min(Math.max(left, 0), maxLeft));
    };
    updateLabelX(event.clientX);
    detachRef.current = startWindowPointerSession({
      onMove: (pointerEvent) => {
        const drag = dragRef.current;
        if (pointerEvent.pointerId !== pointerId || !drag) return;
        drag.moved = true;
        updateLabelX(pointerEvent.clientX);
        const next = dbAt(pointerEvent.clientY);
        if (next === drag.db) return;
        drag.db = next;
        setDragDb(next);
        onPreview(trackId, clipId, next);
      },
      onUp: (pointerEvent) => {
        if (pointerEvent.pointerId !== pointerId) return;
        const drag = dragRef.current;
        // 单击只是选中片段（命中区有 14px 高度），不得按按下点 Y 改写音量。
        if (drag?.moved) {
          const next = dbAt(pointerEvent.clientY);
          if (next !== drag.db) {
            drag.db = next;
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
  }, [areaHeight, clipId, disabled, finish, onPreview, onSelect, reportSession, trackId, volume]);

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
        ref={labelRef}
        aria-hidden="true"
        className={`pointer-events-none absolute z-10 -translate-y-full whitespace-nowrap rounded bg-black/70 px-1 py-0.5 text-[10px] tabular-nums text-white transition-opacity motion-reduce:transition-none ${
          labelVisible ? "opacity-100" : "opacity-0"
        }`}
        style={{
          top: Math.max(lineTop - LABEL_POINTER_OFFSET_Y_PX, 0),
          left: labelX ?? "50%",
        }}
      >
        {formatClipVolumeDb(db)}
      </span>
    </div>
  );
}

/** 自动化折线采样步长与上限：按片段宽度采样，避免极宽片段产生海量点。 */
const VOLUME_CURVE_SAMPLE_STEP_PX = 2;
const VOLUME_CURVE_MAX_SAMPLES = 1200;

export interface TimelineClipVolumeCurveProps {
  /** 音量通道关键帧（片段局部 tick） */
  keyframes: readonly TimelineKeyframe[];
  /** 片段宽度（px）与时长（tick）：采样按宽度与 tick 等比换算 */
  width: number;
  durationTicks: number;
  /** 波形区高度与顶部偏移：与可拖动音量线共用几何 */
  areaHeight: number;
  top: number;
}

/**
 * 已动画音量的自动化折线：只读、不响应拖动，音量编辑走检查器与关键帧标记
 * （规则 4.7）。按片段宽度采样求值，保证折线形状与动画求值一致。
 */
export function TimelineClipVolumeCurve({
  keyframes,
  width,
  durationTicks,
  areaHeight,
  top,
}: TimelineClipVolumeCurveProps) {
  const points = useMemo(() => {
    if (width <= 0 || areaHeight <= 0 || durationTicks <= 0) return null;
    const count = Math.max(
      2,
      Math.min(Math.ceil(width / VOLUME_CURVE_SAMPLE_STEP_PX) + 1, VOLUME_CURVE_MAX_SAMPLES),
    );
    const coordinates: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const ratio = index / (count - 1);
      const tick = Math.round(ratio * durationTicks);
      const db = evaluateTimelineChannel(keyframes, tick) ?? 0;
      coordinates.push(`${(ratio * width).toFixed(2)},${clipDbToLineTop(db, areaHeight).toFixed(2)}`);
    }
    return coordinates.join(" ");
  }, [areaHeight, durationTicks, keyframes, width]);
  if (points === null) return null;
  return (
    <div
      aria-hidden="true"
      data-clip-volume-curve=""
      className="pointer-events-none absolute inset-x-0"
      style={{ top, height: areaHeight }}
    >
      <svg
        width={width}
        height={areaHeight}
        viewBox={`0 0 ${width} ${areaHeight}`}
        preserveAspectRatio="none"
        className="block overflow-visible"
      >
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          className="text-white/70"
        />
      </svg>
    </div>
  );
}
