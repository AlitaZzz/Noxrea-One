/**
 * 编辑器布局分隔条（规则 10.3.3 / 10.4.3）。
 *
 * 水平分隔条调整预览与时间线的高度，垂直分隔条调整资产栏宽度。拖拽实时预览，
 * `pointerup` 提交；取消（Esc / blur / pointercancel）恢复起始值。键盘调整一次
 * 提交一步布局状态，不写历史。资产栏折叠时垂直分隔条保持占位但不可交互。
 */
"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";

import {
  isPrimaryLeftPointerDown,
  startWindowPointerSession,
} from "@/features/canvas/editing/window-pointer-session";

import { TIMELINE_RESIZE_STEP, TIMELINE_SPLITTER_SIZE } from "./geometry";

export type TimelineSplitterOrientation = "horizontal" | "vertical";

export interface TimelineSplitterHandle {
  cancel: () => void;
  isResizing: () => boolean;
}

export interface TimelineSplitterProps {
  orientation: TimelineSplitterOrientation;
  /** 当前尺寸（高度或宽度，px） */
  value: number;
  min: number;
  max: number;
  label: string;
  disabled?: boolean;
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
  onCancel: () => void;
  /** 水平分隔条双击复位；未提供时双击不处理 */
  onReset?: () => void;
}

interface DragSession {
  pointerId: number;
  orientation: TimelineSplitterOrientation;
  startX: number;
  startY: number;
  startValue: number;
  latest: number;
  lastX: number;
  lastY: number;
  moved: boolean;
}

export const TimelineSplitter = forwardRef<TimelineSplitterHandle, TimelineSplitterProps>(
  function TimelineSplitter(
    {
      orientation,
      value,
      min,
      max,
      label,
      disabled = false,
      onPreview,
      onCommit,
      onCancel,
      onReset,
    },
    ref,
  ) {
    const nodeRef = useRef<HTMLDivElement>(null);
    const detachRef = useRef<(() => void) | null>(null);
    const dragRef = useRef<DragSession | null>(null);
    // 拖拽会话存续期间视口可能变化：边界与回调取最新渲染值，避免用过期的钳制范围。
    const boundsRef = useRef({ min, max });
    const callbacksRef = useRef({ onPreview, onCommit, onCancel });
    useLayoutEffect(() => {
      // 只在已提交的渲染中发布最新边界/回调，避免并发渲染的弃用树污染在途会话。
      boundsRef.current = { min, max };
      callbacksRef.current = { onPreview, onCommit, onCancel };
    }, [min, max, onPreview, onCommit, onCancel]);

    const detach = useCallback(() => {
      detachRef.current?.();
      detachRef.current = null;
      dragRef.current = null;
    }, []);

    const applyClampedValue = useCallback((session: DragSession) => {
      const { min: minValue, max: maxValue } = boundsRef.current;
      const raw = session.orientation === "horizontal"
        ? session.startValue + session.startY - session.lastY
        : session.startValue + session.lastX - session.startX;
      const next = Math.min(maxValue, Math.max(minValue, raw));
      if (next === session.latest) return;
      session.latest = next;
      session.moved = true;
      callbacksRef.current.onPreview(next);
    }, []);

    const cancel = useCallback(() => {
      if (!dragRef.current) return;
      detach();
      onCancel();
    }, [detach, onCancel]);

    useImperativeHandle(
      ref,
      () => ({
        cancel,
        isResizing: () => dragRef.current !== null,
      }),
      [cancel],
    );

    useEffect(() => {
      return () => {
        detachRef.current?.();
        detachRef.current = null;
        dragRef.current = null;
      };
    }, []);

    // 10.6.2：拖拽中窗口缩放时按当前指针位置重算并继续钳制，无需等待下一次 pointermove。
    useEffect(() => {
      const session = dragRef.current;
      if (session) applyClampedValue(session);
    }, [applyClampedValue, min, max]);

    // 折叠会禁用垂直分隔条；若禁用发生在拖拽期间，取消预览，避免展开后恢复意外宽度。
    useEffect(() => {
      if (!disabled) return;
      const session = dragRef.current;
      if (!session) return;
      detach();
      callbacksRef.current.onCancel();
    }, [detach, disabled]);

    const beginDrag = (event: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || !isPrimaryLeftPointerDown(event.nativeEvent)) return;
      event.preventDefault();
      nodeRef.current?.focus();

      const session: DragSession = {
        pointerId: event.nativeEvent.pointerId,
        orientation,
        startX: event.clientX,
        startY: event.clientY,
        startValue: value,
        latest: value,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
      };
      const apply = (pointerEvent: PointerEvent) => {
        if (pointerEvent.pointerId !== session.pointerId) return;
        session.lastX = pointerEvent.clientX;
        session.lastY = pointerEvent.clientY;
        applyClampedValue(session);
      };
      const finish = (commit: boolean) => {
        if (dragRef.current !== session) return;
        const callbacks = callbacksRef.current;
        detach();
        if (!session.moved) return;
        if (commit) callbacks.onCommit(session.latest);
        else callbacks.onCancel();
      };

      detachRef.current?.();
      dragRef.current = session;
      // 会话开始时的回调本轮即可生效，不等待 layout effect：
      // 事件回调不属于 React 渲染，写 ref 不会产生弃用树污染。
      callbacksRef.current = { onPreview, onCommit, onCancel };
      boundsRef.current = { min, max };
      detachRef.current = startWindowPointerSession({
        onMove: apply,
        onUp: (pointerEvent) => {
          if (pointerEvent.pointerId === session.pointerId) finish(true);
        },
        onCancel: (pointerEvent) => {
          if (pointerEvent.pointerId === session.pointerId) finish(false);
        },
        onBlur: () => finish(false),
        onEscape: () => finish(false),
      });
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      const positiveKey = orientation === "horizontal" ? "ArrowUp" : "ArrowRight";
      const negativeKey = orientation === "horizontal" ? "ArrowDown" : "ArrowLeft";
      let next: number;
      switch (event.key) {
        case positiveKey:
          next = value + TIMELINE_RESIZE_STEP;
          break;
        case negativeKey:
          next = value - TIMELINE_RESIZE_STEP;
          break;
        case "Home":
          next = min;
          break;
        case "End":
          next = max;
          break;
        case " ":
        case "Delete":
        case "Backspace":
        case "s":
        case "S":
          // 4.10 全局快捷键在分隔条聚焦时由分隔条拦截，避免宿主快捷键或浏览器默认行为。
          event.preventDefault();
          event.stopPropagation();
          return;
        default:
          return;
      }
      event.preventDefault();
      event.stopPropagation();
      onCommit(Math.min(max, Math.max(min, next)));
    };

    const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
      if (disabled || !onReset) return;
      event.preventDefault();
      onReset();
    };

    const isHorizontal = orientation === "horizontal";
    return (
      <div
        ref={nodeRef}
        role="separator"
        aria-orientation={orientation}
        aria-label={label}
        aria-valuemin={disabled ? undefined : Math.round(min)}
        aria-valuemax={disabled ? undefined : Math.round(max)}
        aria-valuenow={disabled ? undefined : Math.round(value)}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : 0}
        // 禁用占位不参与布局快捷键/Escape 分流，也不能被指针聚焦。
        data-timeline-splitter={disabled ? undefined : true}
        className={`relative shrink-0 touch-none border-border bg-card outline-none ${
          isHorizontal ? "border-b" : "h-full border-r"
        } ${
          disabled
            ? "pointer-events-none cursor-default"
            : `focus-visible:bg-primary/20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                isHorizontal ? "cursor-row-resize" : "cursor-col-resize"
              }`
        }`}
        style={isHorizontal
          ? { height: TIMELINE_SPLITTER_SIZE }
          : { width: TIMELINE_SPLITTER_SIZE }}
        onPointerDown={disabled ? undefined : beginDrag}
        onKeyDown={disabled ? undefined : handleKeyDown}
        onDoubleClick={disabled ? undefined : handleDoubleClick}
      >
        {!disabled && (
          <span
            aria-hidden="true"
            className={`absolute z-10 ${
              isHorizontal
                ? "inset-x-0 top-1/2 h-2 -translate-y-1/2"
                : "inset-y-0 left-1/2 w-2 -translate-x-1/2"
            }`}
          />
        )}
      </div>
    );
  },
);

TimelineSplitter.displayName = "TimelineSplitter";
