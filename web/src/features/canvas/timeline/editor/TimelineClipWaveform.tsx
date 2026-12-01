/**
 * 音频片段波形：复用全局 peaks 缓存，只按片段 [in, out) 区间绘制。

 * 不为每个片段创建 wavesurfer 实例（规则 5.8）；颜色取自当前主题前景色，
 * 随编辑器明暗主题保持一致的可读性。
 */
"use client";

import { useEffect, useRef } from "react";

import { useThemeMode } from "@/components/ui/theme-mode";
import { drawWaveformBars } from "@/lib/audio-peaks/draw-waveform";
import { PEAK_BUCKET_SECONDS } from "@/lib/audio-peaks/sample-buckets";
import { useAudioPeaks } from "@/lib/audio-peaks/use-audio-peaks";

export interface TimelineClipWaveformProps {
  src: string;
  inPoint: number;
  outPoint: number;
  /** 素材探测时长（时间轴片段 in/out 的时间基准） */
  sourceDuration: number;
  /** 片段在时间线上的显示宽度（CSS px） */
  width: number;
  height: number;
}

export function TimelineClipWaveform({
  src,
  inPoint,
  outPoint,
  sourceDuration,
  width,
  height,
}: TimelineClipWaveformProps) {
  const { peaks } = useAudioPeaks(src);
  const theme = useThemeMode();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    const cssWidth = Math.max(1, Math.round(width));
    const cssHeight = Math.max(1, Math.round(height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    canvas.height = Math.max(1, Math.round(cssHeight * dpr));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    if (sourceDuration <= 0) return;
    const from = Math.max(0, Math.min(inPoint, sourceDuration));
    const to = Math.max(from, Math.min(outPoint, sourceDuration));
    if (to - from <= 0) return;

    // 主题前景色：绘制在轨道主题底色上，明暗主题都能保持对比度
    const color = getComputedStyle(canvas).color || "currentColor";
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.55;
    // 桶按 peaks 自己的解码时长排布，片段时间按素材探测时长解释。
    // 两者可能因元数据与 edit-list 差异而不同：先用源时长定位片段，
    // 再把该时间点等比映射到峰值桶，避免尾部被错误钳制。
    drawWaveformBars({
      channels: peaks.channels,
      duration: peaks.duration,
      width: cssWidth,
      height: cssHeight,
      bucketSeconds: PEAK_BUCKET_SECONDS,
      timeAt: (fraction) => (from + fraction * (to - from)) / sourceDuration * peaks.duration,
      barWidth: 2,
      barGap: 1,
      ctx,
    });
    ctx.globalAlpha = 1;
    // 主题色从计算样式读取：主题切换后必须重绘，canvas 不会跟随 CSS 变化
  }, [peaks, inPoint, outPoint, sourceDuration, width, height, theme]);

  if (!peaks) return null;
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-foreground"
      style={{ height, width: "100%" }}
    />
  );
}
