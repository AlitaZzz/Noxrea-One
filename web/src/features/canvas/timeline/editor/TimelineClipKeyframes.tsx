/**
 * 选中片段的聚合关键帧标记层（规则 4）。
 *
 * - 按全部通道 `time` 的去重并集渲染菱形标记，位置由既有 tick→像素映射计算；
 * - 单击精确 seek 到该 tick（tick 域，不按帧量化）并选中片段，标记显示持久
 *   选中色（焦点移到检查器等其它控件后仍保持）；水平拖动把该 tick 的全部通道
 *   关键帧移动到目标 tick（钳制在 `[0, durationTicks]`），拖动期间显示瞬态位置与时间提示；
 * - 右键菜单提供删除；焦点在标记上时 Delete/Backspace 删除该 tick 的
 *   关键帧并阻止事件冒泡到时间线全局快捷键（不会误删片段）；
 * - 标记层只拦截自身命中区域：外层条带 `pointer-events-none`，仅菱形按钮可交互，
 *   不改变片段主体拖动、裁剪、框选与吸附。
 */
"use client";

import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { DeleteOutlined } from "@/components/ui/AppIcon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  isPrimaryLeftPointerDown,
  startWindowPointerSession,
} from "@/features/canvas/editing/window-pointer-session";
import { timelineAnimationTimes } from "@/features/canvas/timeline/animation";
import {
  TIMELINE_TICKS_PER_SECOND,
  type TimelineClipAnimations,
  type TimelineFrameRate,
  timelineSeconds,
} from "@/features/canvas/timeline/model";

import { formatTimelineTime } from "./geometry";
import { useTimelineSessionReporter } from "./TimelineSessionContext";

/** 拖动阈值：小于该位移视为单击（seek），超过才进入关键帧移动。 */
const KEYFRAME_DRAG_THRESHOLD_PX = 3;

export interface TimelineClipKeyframesProps {
  animations: TimelineClipAnimations | undefined;
  /** 片段时长（tick）：拖动目标 tick 的上界 */
  durationTicks: number;
  pxPerSecond: number;
  fps: TimelineFrameRate;
  /** 导出等全局禁用：标记可见但不可拖动/聚焦 */
  disabled: boolean;
  onSelect: () => void;
  /** 单击标记：本地 tick，父级换算为绝对时间并 seek */
  onSeek: (tick: number) => void;
  onMove: (fromTick: number, toTick: number) => void;
  onRemoveAt: (tick: number) => void;
}

interface MarkerDrag {
  pointerId: number;
  fromTick: number;
  startClientX: number;
  tick: number;
  moved: boolean;
}

export function TimelineClipKeyframes({
  animations,
  durationTicks,
  pxPerSecond,
  fps,
  disabled,
  onSelect,
  onSeek,
  onMove,
  onRemoveAt,
}: TimelineClipKeyframesProps) {
  const { t } = useTranslation();
  const reportSession = useTimelineSessionReporter();
  const stripRef = useRef<HTMLDivElement>(null);
  const detachRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<MarkerDrag | null>(null);
  const [dragTick, setDragTick] = useState<number | null>(null);
  const [dragFromTick, setDragFromTick] = useState<number | null>(null);
  const [focusedTick, setFocusedTick] = useState<number | null>(null);
  // 选中态与焦点分离：点击标记后焦点可能移到检查器，选中颜色必须保持。
  const [selectedTick, setSelectedTick] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ tick: number; x: number; y: number } | null>(null);
  const times = useMemo(() => timelineAnimationTimes(animations), [animations]);
  // 关键帧被撤销/删除后不再显示焦点或选中态；派生值避免用 effect 同步状态。
  const focusTick = focusedTick !== null && times.includes(focusedTick) ? focusedTick : null;
  const selected = selectedTick !== null && times.includes(selectedTick) ? selectedTick : null;

  useEffect(() => () => {
    detachRef.current?.();
    detachRef.current = null;
    dragRef.current = null;
    reportSession(false);
  }, [reportSession]);

  const finishDrag = useCallback((commit: boolean) => {
    detachRef.current?.();
    detachRef.current = null;
    const drag = dragRef.current;
    dragRef.current = null;
    setDragTick(null);
    setDragFromTick(null);
    reportSession(false);
    if (!drag) return;
    if (!commit) return;
    if (drag.moved) {
      setSelectedTick(drag.tick);
      if (drag.tick !== drag.fromTick) onMove(drag.fromTick, drag.tick);
      return;
    }
    // 未达到拖动阈值：按单击处理，定位并选中片段。
    onSelect();
    onSeek(drag.fromTick);
  }, [onMove, onSeek, onSelect, reportSession]);

  const handlePointerDown = useCallback((
    event: ReactPointerEvent<HTMLButtonElement>,
    tick: number,
  ) => {
    if (disabled || !isPrimaryLeftPointerDown(event.nativeEvent)) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    setSelectedTick(tick);
    const strip = stripRef.current;
    if (!strip || dragRef.current) return;
    const rect = strip.getBoundingClientRect();
    const pointerId = event.pointerId;
    dragRef.current = {
      pointerId,
      fromTick: tick,
      startClientX: event.clientX,
      tick,
      moved: false,
    };
    // 标记拖动/单击同样占用会话：Escape 先取消标记会话，不清空片段选区。
    reportSession(true);
    setDragFromTick(tick);
    detachRef.current = startWindowPointerSession({
      onMove: (pointerEvent) => {
        const drag = dragRef.current;
        if (!drag || pointerEvent.pointerId !== pointerId) return;
        if (
          !drag.moved
          && Math.abs(pointerEvent.clientX - drag.startClientX) < KEYFRAME_DRAG_THRESHOLD_PX
        ) {
          return;
        }
        drag.moved = true;
        const tickAtPointer = Math.round(
          ((pointerEvent.clientX - rect.left) / pxPerSecond) * TIMELINE_TICKS_PER_SECOND,
        );
        const next = Math.min(Math.max(tickAtPointer, 0), durationTicks);
        if (next === drag.tick) return;
        drag.tick = next;
        setDragTick(next);
      },
      onUp: (pointerEvent) => {
        if (pointerEvent.pointerId !== pointerId) return;
        finishDrag(true);
      },
      onCancel: () => finishDrag(false),
      onBlur: () => finishDrag(false),
      onEscape: () => finishDrag(false),
    });
  }, [disabled, durationTicks, finishDrag, pxPerSecond, reportSession]);

  const handleKeyDown = useCallback((
    event: ReactKeyboardEvent<HTMLButtonElement>,
    tick: number,
  ) => {
    if (disabled) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      // 阻止冒泡：时间线全局 Delete 删除的是片段，标记选中时只删除关键帧（规则 4.5）。
      event.preventDefault();
      event.stopPropagation();
      setFocusedTick(null);
      event.currentTarget.blur();
      onRemoveAt(tick);
      return;
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      event.currentTarget.blur();
    }
  }, [disabled, onRemoveAt]);

  const handleContextMenu = useCallback((
    event: ReactMouseEvent<HTMLButtonElement>,
    tick: number,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    setSelectedTick(tick);
    setMenu({ tick, x: event.clientX, y: event.clientY });
  }, [disabled]);

  if (times.length === 0) return null;
  const dragging = dragFromTick !== null && dragTick !== null;

  return (
    <div
      ref={stripRef}
      className="pointer-events-none absolute inset-0"
    >
      {times.map((tick) => {
        const shownTick = dragging && dragFromTick === tick ? dragTick : tick;
        const left = timelineSeconds(shownTick) * pxPerSecond;
        return (
          <Fragment key={tick}>
            <button
              type="button"
              aria-label={t("timeline.tracks.keyframeMarker", {
                time: formatTimelineTime(timelineSeconds(tick), fps, false),
              })}
              disabled={disabled}
              data-keyframe-selected={selected === tick ? "true" : undefined}
              className={`pointer-events-auto absolute top-1/2 z-10 flex size-2.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                disabled ? "cursor-default" : "cursor-ew-resize"
              }`}
              style={{ left }}
              onPointerDown={(event) => handlePointerDown(event, tick)}
              onKeyDown={(event) => handleKeyDown(event, tick)}
              onFocus={() => setFocusedTick(tick)}
              onBlur={() => setFocusedTick((current) => current === tick ? null : current)}
              onContextMenu={(event) => handleContextMenu(event, tick)}
            >
              <span
                aria-hidden="true"
                className={`block size-2 rotate-45 rounded-[1px] border border-black/50 shadow-sm ${
                  selected === tick || focusTick === tick
                    ? "bg-[var(--timeline-accent)]"
                    : "bg-white"
                }`}
              />
            </button>
            {dragging && dragFromTick === tick && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded bg-black/70 px-1 py-0.5 text-[10px] tabular-nums text-white"
                style={{ left, top: "calc(50% - 1rem)" }}
              >
                {formatTimelineTime(timelineSeconds(shownTick), fps, false)}
              </span>
            )}
          </Fragment>
        );
      })}
      {menu && (
        <DropdownMenu
          key={`keyframe:${menu.tick}`}
          open
          modal={false}
          onOpenChange={(open) => {
            if (!open) setMenu(null);
          }}
        >
          <DropdownMenuTrigger asChild>
            <span
              aria-hidden="true"
              tabIndex={-1}
              data-keyframe-menu-anchor=""
              style={{
                position: "fixed",
                left: menu.x,
                top: menu.y,
                width: 1,
                height: 1,
                pointerEvents: "none",
              }}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" sideOffset={4} className="w-auto min-w-36">
            <DropdownMenuItem
              onSelect={() => {
                const { tick } = menu;
                setMenu(null);
                onRemoveAt(tick);
              }}
            >
              <DeleteOutlined />
              <span className="min-w-0 flex-1">{t("timeline.tracks.deleteKeyframes")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
