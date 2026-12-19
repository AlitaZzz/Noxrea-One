/**
 * 静态音频峰值波形：只按峰值绘制，不创建媒体元素、wavesurfer 或播放控件。
 *
 * 用于全出血素材卡等纯展示场景。波形颜色来自 `currentColor`，调用方通过
 * className 指定固定色或主题色；主题模式参与绘制依赖，主题色会在明暗切换后
 * 重绘，固定色不受影响。
 */
"use client";

import { useCallback, useEffect, useRef } from "react";

import { useThemeMode } from "@/components/ui/theme-mode";
import { drawWaveformBars } from "@/lib/audio-peaks/draw-waveform";
import { peakBucketSecondsOf } from "@/lib/audio-peaks/sample-buckets";
import { useAudioPeaks } from "@/lib/audio-peaks/use-audio-peaks";
import { cn } from "@/lib/utils";

const BAR_WIDTH = 2;
const BAR_GAP = 1;

export interface StaticAudioWaveformProps {
  /** 逻辑引用值（存储 key / 托管 URL / 外部 URL） */
  src: string;
  className?: string;
  canvasClassName?: string;
}

/** 按完整源时长绘制静态峰值，峰值不可用时保持空白。 */
export function StaticAudioWaveform({
  src,
  className,
  canvasClassName,
}: StaticAudioWaveformProps) {
  const { peaks } = useAudioPeaks(src);
  // Canvas 不随 CSS 变化自动重绘：主题模式作为依赖，主题切换后按新 currentColor 重画
  const theme = useThemeMode();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper) return;

    const rect = wrapper.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    canvas.height = Math.max(1, Math.round(cssHeight * dpr));

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    // 峰值可能随源切换变为不可用：先清空画布再返回，避免保留上一源的波形
    if (!peaks) return;

    const color = getComputedStyle(canvas).color;
    if (!color) return;
    ctx.fillStyle = color;

    drawWaveformBars({
      channels: peaks.channels,
      duration: peaks.duration,
      width: cssWidth,
      height: cssHeight,
      bucketSeconds: peakBucketSecondsOf(peaks),
      timeAt: (fraction) => fraction * peaks.duration,
      barWidth: BAR_WIDTH,
      barGap: BAR_GAP,
      ctx,
    });
    // 主题模式只作为重绘触发：取色始终来自 CSS currentColor，回调体内不读取 theme
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peaks, theme]);

  useEffect(() => {
    draw();
    const wrapper = wrapperRef.current;
    if (!wrapper || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(draw);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [draw]);

  return (
    <div ref={wrapperRef} className={cn("relative", className)}>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={cn("pointer-events-none absolute inset-0 size-full", canvasClassName)}
      />
    </div>
  );
}
