/**
 * Agent 角色入口：画布右下角可拖拽的角色立绘按钮。
 * 点击打开 Agent 面板；拖动改变位置（与点击按 6px 位移阈值区分），方向键微调
 * （Shift 加速），位置按容器边界钳制并记忆在本地。默认展示仓库内置角色图，
 * 用户上传自定义图片后按账号下发的 storage key 经 ResolvedImage 解析展示。
 * Agent 面板打开期间入口隐藏，收起后回到上次位置。
 */
"use client";

import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ResolvedImage } from "@/components/media/ResolvedMedia";
import { useCurrentUser } from "@/entities/user";
import { AGENT_LAUNCHER_DEFAULT_IMAGE } from "@/lib/constants";
import { cn } from "@/lib/utils";

import {
  type AgentLauncherBounds,
  type AgentLauncherPosition,
  type AgentLauncherSize,
  clampAgentLauncherPosition,
  getAgentLauncherPositionPreference,
  setAgentLauncherPositionPreference,
  useAgentLauncherPositionPreference,
} from "../launcher-position";

interface Props {
  hidden: boolean;
  onOpen: () => void;
}

interface DragGesture {
  pointerId: number;
  x: number;
  y: number;
  start: AgentLauncherPosition;
  dragged: boolean;
}

interface MeasuredBounds {
  container: AgentLauncherBounds;
  button: AgentLauncherSize;
}

/** 指针位移超过该阈值才判定为拖动，避免点击时轻微抖动导致入口不打开 */
const DRAG_THRESHOLD = 6;
const IMAGE_CLASS = "block h-[140px] w-auto max-w-full select-none object-contain max-md:h-[96px]";

function AgentLauncher({ hidden, onOpen }: Props) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const customImageKey = user?.agentAvatarKey ?? null;
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const savedPosition = useAgentLauncherPositionPreference();
  const [bounds, setBounds] = useState<MeasuredBounds | null>(null);
  const [dragPosition, setDragPosition] = useState<AgentLauncherPosition | null>(null);
  const dragPositionRef = useRef<AgentLauncherPosition | null>(null);
  const [dragging, setDragging] = useState(false);
  const gestureRef = useRef<DragGesture | null>(null);
  const suppressClickRef = useRef(false);

  const shown = bounds
    ? clampAgentLauncherPosition(dragPosition ?? savedPosition, bounds.container, bounds.button)
    : (dragPosition ?? savedPosition);

  const clampWithBounds = useCallback((next: AgentLauncherPosition): AgentLauncherPosition =>
    bounds ? clampAgentLauncherPosition(next, bounds.container, bounds.button) : next, [bounds]);

  const measure = useCallback(() => {
    const container = containerRef.current;
    const button = buttonRef.current;
    if (!container || !button) return;
    const containerRect = container.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return;
    const buttonRect = button.getBoundingClientRect();
    setBounds((prev) => {
      if (
        prev
        && prev.container.width === containerRect.width
        && prev.container.height === containerRect.height
        && prev.button.width === buttonRect.width
        && prev.button.height === buttonRect.height
      ) return prev;
      return {
        container: { width: containerRect.width, height: containerRect.height },
        button: { width: buttonRect.width, height: buttonRect.height },
      };
    });
  }, []);

  // 容器或入口尺寸变化（首次布局、窗口缩放、图片加载完成、从隐藏恢复）时重新测量；
  // ResizeObserver 挂载即会回调一次，不在 effect 体内同步 setState
  useEffect(() => {
    const container = containerRef.current;
    const button = buttonRef.current;
    if (!container || !button) return;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(container);
    observer?.observe(button);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [hidden, measure]);

  const onPointerDown = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary || gestureRef.current) return;
    suppressClickRef.current = false;
    dragPositionRef.current = null;
    gestureRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: shown,
      dragged: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, [shown]);

  const onPointerMove = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.dragged && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    gesture.dragged = true;
    event.preventDefault();
    suppressClickRef.current = true;
    setDragging(true);
    const next = clampWithBounds({
      right: gesture.start.right - dx,
      bottom: gesture.start.bottom - dy,
    });
    dragPositionRef.current = next;
    setDragPosition(next);
  }, [clampWithBounds]);

  const finishDrag = useCallback((event: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    event.stopPropagation();
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    const dragged = gesture.dragged || (!cancelled && Math.hypot(dx, dy) >= DRAG_THRESHOLD);
    const next = dragged
      ? clampWithBounds(
        cancelled && dragPositionRef.current
          ? dragPositionRef.current
          : {
            right: gesture.start.right - dx,
            bottom: gesture.start.bottom - dy,
          },
      )
      : clampWithBounds(shown);
    dragPositionRef.current = null;
    setDragging(false);
    setDragPosition(null);
    if (dragged) setAgentLauncherPositionPreference(next);
    suppressClickRef.current = dragged || cancelled;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, [clampWithBounds, shown]);

  const onPointerUp = useCallback((event: PointerEvent<HTMLButtonElement>) => finishDrag(event, false), [finishDrag]);
  const onPointerCancel = useCallback((event: PointerEvent<HTMLButtonElement>) => finishDrag(event, true), [finishDrag]);
  const onLostPointerCapture = useCallback((event: PointerEvent<HTMLButtonElement>) => finishDrag(event, true), [finishDrag]);

  const onClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    // 键盘 / 辅助技术触发的 click（detail=0）不受拖动抑制影响
    if (event.detail !== 0 && suppressClickRef.current) {
      event.preventDefault();
      return;
    }
    onOpen();
  }, [onOpen]);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const delta = event.shiftKey ? 40 : 10;
    const offsets: Record<string, readonly [number, number]> = {
      ArrowLeft: [delta, 0],
      ArrowRight: [-delta, 0],
      ArrowUp: [0, delta],
      ArrowDown: [0, -delta],
    };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    // 基于模块级最新快照累加：键盘连发在重渲染前也能连续生效
    const current = clampWithBounds(getAgentLauncherPositionPreference());
    setAgentLauncherPositionPreference(clampWithBounds({
      right: current.right + offset[0],
      bottom: current.bottom + offset[1],
    }));
  }, [clampWithBounds]);

  const onDoubleClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
  }, []);

  const defaultImage = (
    // 静态资源不走托管解析，按原比例展示
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={AGENT_LAUNCHER_DEFAULT_IMAGE}
      alt=""
      draggable={false}
      className={IMAGE_CLASS}
      onLoad={measure}
    />
  );

  return (
    <div
      ref={containerRef}
      className={cn("pointer-events-none absolute inset-0 z-20", hidden && "hidden")}
      aria-hidden={hidden}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={t("agent.launcherAria")}
        draggable={false}
        className={cn(
          "group pointer-events-auto absolute max-w-[180px] cursor-pointer touch-none rounded-2xl p-0 select-none max-md:max-w-[120px]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          "[filter:drop-shadow(0_10px_16px_rgb(0_0_0/0.28))]",
          dragging && "cursor-grabbing",
        )}
        style={{ right: `${shown.right}px`, bottom: `${shown.bottom}px` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onDoubleClick={onDoubleClick}
      >
        {customImageKey ? (
          <ResolvedImage
            value={customImageKey}
            alt=""
            draggable={false}
            className={IMAGE_CLASS}
            fallback={defaultImage}
            onLoad={measure}
          />
        ) : (
          defaultImage
        )}
      </button>
    </div>
  );
}

export default memo(AgentLauncher);
