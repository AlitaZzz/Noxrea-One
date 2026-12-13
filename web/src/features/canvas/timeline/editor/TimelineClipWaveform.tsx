/**
 * 音频片段波形：复用全局 peaks 缓存，只按片段 [in, out) 区间绘制。

 * 不为每个片段创建 wavesurfer 实例（规则 5.8）；颜色由 className 提供
 * （音频轨片段为固定波形色），缺省使用当前主题前景色。
 */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useThemeMode } from "@/components/ui/theme-mode";
import { drawWaveformBars, planWaveformTiles } from "@/lib/audio-peaks/draw-waveform";
import { peakBucketSecondsOf } from "@/lib/audio-peaks/sample-buckets";
import {
  type AudioPeaksSourceMode,
  useAudioPeaks,
} from "@/lib/audio-peaks/use-audio-peaks";

import { clipDbToGain, waveformBarFraction } from "../audio/volume";
import type { TimelineMediaKind } from "../source";
import type { ClipVolumePreviewStore } from "./clip-volume-preview";
import {
  useTimelineProxySources,
  useTimelineProxySourceVersion,
} from "./timeline-proxy-sources";
import {
  type TimelineWaveformSource,
  useTimelineWaveformSourceResolver,
} from "./timeline-waveform-source";

export interface TimelineClipWaveformProps {
  src: string;
  /** 源类型：Range 描述按 `kind|src` 归属，与播放/波形缓存键一致 */
  sourceKind?: TimelineMediaKind;
  inPoint: number;
  outPoint: number;
  /** 素材探测时长（时间轴片段 in/out 的时间基准） */
  sourceDuration: number;
  /** 片段在时间线上的显示宽度（CSS px） */
  width: number;
  height: number;
  /** 波形区顶部偏移（CSS px）：音频轨片段从 20px 名称条下方开始；缺省居中 */
  top?: number;
  /** 波形前景色 class（如 `text-[var(--timeline-audio-waveform)]`）；缺省主题前景色 */
  className?: string;
  /** 绘制不透明度；缺省 0.55 */
  opacity?: number;
  /** 条形宽度与间隔（CSS px）；缺省 2px / 1px */
  barWidth?: number;
  barGap?: number;
  /** 纵向对齐；缺省 center */
  align?: "center" | "bottom";
  /** 片段音量（dB）；缺省 0 dB */
  volumeDb?: number;
  /** 片段静音：波形为空（轨道静音/音量不作用于波形） */
  muted?: boolean;
  /** 音量线拖动预览 store：匹配 trackId + clipId 时按预览 dB 实时重绘 */
  volumePreviewStore?: ClipVolumePreviewStore;
  trackId?: string;
  clipId?: string;
}

export function TimelineClipWaveform({
  src,
  sourceKind = "video",
  inPoint,
  outPoint,
  sourceDuration,
  width,
  height,
  top,
  className,
  opacity = 0.55,
  barWidth = 2,
  barGap = 1,
  align = "center",
  volumeDb = 0,
  muted = false,
  volumePreviewStore,
  trackId,
  clipId,
}: TimelineClipWaveformProps) {
  const resolver = useTimelineWaveformSourceResolver();
  const proxySources = useTimelineProxySources();
  const proxyVersion = useTimelineProxySourceVersion();
  // 视频源的波形挂在音频轨上时没有胶片条，由本组件持有代理状态查询；
  // 视频片段自身由胶片条持有，重复持有只增加引用计数，不重复发请求。
  useEffect(() => {
    if (!proxySources || sourceKind !== "video") return;
    return proxySources.retainRequest(src);
  }, [proxySources, sourceKind, src]);
  const [resolution, setResolution] = useState<{
    src: string;
    kind: TimelineMediaKind;
    result: TimelineWaveformSource;
  } | null>(null);
  const theme = useThemeMode();
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);
  const [dpr, setDpr] = useState(() =>
    typeof window === "undefined" ? 1 : window.devicePixelRatio || 1,
  );

  // 超宽片段（50min × 24px/s ≈ 72,000px）超过 Canvas2D 单边上限，必须分段绘制；
  // 计划只依赖尺寸与条宽，渲染与绘制使用同一份结果（验收 3）。
  const tilePlan = useMemo(
    () => planWaveformTiles(width, height, dpr, barWidth + barGap),
    [barGap, barWidth, dpr, height, width],
  );

  // DPR 变化（跨屏拖动、浏览器缩放）重新分块；像素预算仍由 tilePlan 钳制。
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    let query: MediaQueryList | null = null;
    const attach = (): void => {
      query?.removeEventListener("change", onChange);
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      query.addEventListener("change", onChange);
    };
    function onChange(): void {
      setDpr(window.devicePixelRatio || 1);
      attach();
    }
    attach();
    return () => query?.removeEventListener("change", onChange);
  }, []);

  // 源描述在挂载/换源/编辑源状态变化（代理就绪、失败、手动降级）时重新解析；
  // 未就绪源返回 unavailable 并显示占位，不回退原源。
  useEffect(() => {
    if (!resolver) return;
    let cancelled = false;
    void resolver(src, sourceKind, false).then((result) => {
      if (!cancelled) setResolution({ src, kind: sourceKind, result });
    }).catch(() => {
      if (!cancelled) {
        setResolution({ src, kind: sourceKind, result: { kind: "unavailable" } });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [proxyVersion, resolver, src, sourceKind]);

  const resolvedProxyUrl = resolution
    && resolution.src === src
    && resolution.kind === sourceKind
    && (resolution.result.kind === "blob" || resolution.result.kind === "range")
    ? resolution.result.proxyUrl ?? null
    : null;

  // 波形只解析一次源；只有真正可扫描的结果才记消费统计。
  // 占位（unavailable）没有读取任何字节，不能计为原源；手动降级的原源
  // Range 结果不带 proxyUrl，才计入 waveform.source.original。
  useEffect(() => {
    if (!proxySources || sourceKind !== "video") return;
    if (!resolution || resolution.src !== src || resolution.kind !== sourceKind) return;
    const result = resolution.result;
    if (result.kind !== "blob" && result.kind !== "range") return;
    proxySources.noteWaveformProxy(result.proxyUrl != null);
  }, [proxySources, resolution, sourceKind, src]);

  // 401/403/404 后重新描述一次：回调经过 SourceStore，组件不接触文件访问描述接口
  const getRangeSource = useCallback(async (forceRefresh: boolean) => {
    if (!resolver) return null;
    const next = await resolver(src, sourceKind, forceRefresh);
    return next.kind === "range" ? next.source : null;
  }, [resolver, src, sourceKind]);

  const peaksMode = useMemo<AudioPeaksSourceMode | undefined>(() => {
    if (!resolver) return undefined;
    if (!resolution || resolution.src !== src || resolution.kind !== sourceKind) {
      return { mode: "pending" };
    }
    if (resolution.result.kind === "buffer") return { mode: "buffer" };
    if (resolution.result.kind === "blob") {
      return {
        mode: "blob",
        blob: resolution.result.blob,
        duration: resolution.result.duration,
        token: "proxy:blob",
        transientFailure: true,
      };
    }
    if (resolution.result.kind === "unavailable") {
      return { mode: "unavailable", duration: sourceDuration > 0 ? sourceDuration : null };
    }
    if (!(sourceDuration > 0)) return { mode: "unavailable", duration: null };
    const fromProxy = resolution.result.proxyUrl !== undefined;
    return {
      mode: "range",
      duration: sourceDuration,
      getSource: getRangeSource,
      token: fromProxy ? "proxy:range" : "original:range",
      transientFailure: fromProxy,
    };
  }, [getRangeSource, resolution, resolver, sourceDuration, sourceKind, src]);

  const { peaks, status } = useAudioPeaks(src, peaksMode);

  /**
   * 代理解码失败：标记代理失败并显示占位，不回退原源。状态层通知后本组件
   * 通过 `proxyVersion` 重新解析；手动降级后由同一解析器切到原源。
   * 同一组件实例对同一代理 URL 只上报一次。
   */
  const failureReportedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!proxySources || !resolvedProxyUrl || status !== "unavailable") return;
    if (failureReportedRef.current.has(resolvedProxyUrl)) return;
    failureReportedRef.current.add(resolvedProxyUrl);
    proxySources.reportSourceFailure(resolvedProxyUrl);
  }, [proxySources, resolvedProxyUrl, status]);

  useEffect(() => {
    if (!peaks) return;
    const canvases = canvasRefs.current;
    const { dpr: effectiveDpr, tiles } = tilePlan;
    const cssWidth = Math.max(1, Math.round(width));
    const cssHeight = Math.max(1, Math.round(height));
    const backingHeight = Math.max(1, Math.round(cssHeight * effectiveDpr));
    if (tiles.length === 0) return;
    const firstCanvas = canvases[0];
    if (!firstCanvas) return;

    // 前景色与燃烧色由 canvas 上的 CSS 变量提供，浏览器已解析为可用颜色；
    // 主题切换会重跑本 effect，预览重绘复用同一解析结果。
    const style = getComputedStyle(firstCanvas);
    const color = style.color || "currentColor";
    const burnColor = style.getPropertyValue("--timeline-audio-waveform-burn").trim() || undefined;

    const previewDbForClip = (): number | null => {
      const preview = volumePreviewStore?.get();
      return preview && preview.trackId === trackId && preview.clipId === clipId
        ? preview.db
        : null;
    };

    const draw = (db: number) => {
      for (let index = 0; index < tiles.length; index += 1) {
        const tile = tiles[index]!;
        const canvas = canvases[index];
        if (!canvas) continue;
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        // 预览重绘不改变画布尺寸，避免每帧重建 backing store
        const backingWidth = Math.max(1, Math.round(tile.width * effectiveDpr));
        if (canvas.width !== backingWidth) canvas.width = backingWidth;
        if (canvas.height !== backingHeight) canvas.height = backingHeight;
        ctx.setTransform(effectiveDpr, 0, 0, effectiveDpr, 0, 0);
        ctx.clearRect(0, 0, tile.width, cssHeight);
        if (sourceDuration <= 0) continue;
        const from = Math.max(0, Math.min(inPoint, sourceDuration));
        const to = Math.max(from, Math.min(outPoint, sourceDuration));
        if (to - from <= 0) continue;

        ctx.fillStyle = color;
        ctx.globalAlpha = opacity;
        // 桶按 peaks 自己的解码时长排布，片段时间按素材探测时长解释。
        // 两者可能因元数据与 edit-list 差异而不同：先用源时长定位片段，
        // 再把该时间点等比映射到峰值桶，避免尾部被错误钳制。
        // 瓦片内局部 x 先换算为全片段横向比例，接缝处条形相位连续。
        // 幅度按 OpenCut 映射：源峰值 × 片段增益；静音片段增益为 0，波形为空。
        drawWaveformBars({
          channels: peaks.channels,
          duration: peaks.duration,
          width: tile.width,
          height: cssHeight,
          bucketSeconds: peakBucketSecondsOf(peaks),
          timeAt: (fraction) =>
            (from + ((tile.left + fraction * tile.width) / cssWidth) * (to - from))
            / sourceDuration
            * peaks.duration,
          barWidth,
          barGap,
          align,
          outputGain: muted ? 0 : clipDbToGain(db),
          fractionAt: waveformBarFraction,
          burnColor,
          ctx,
        });
        ctx.globalAlpha = 1;
      }
    };

    draw(previewDbForClip() ?? volumeDb);
    if (!volumePreviewStore) return;
    // 音量线拖动只重绘 canvas，不触发 React 重渲染；其他片段的预览不触发本片段重绘。
    // 提交/取消（store 置空）时按文档 dB 回绘一次，随后由 effect 按新 prop 重绘。
    let wasPreviewing = previewDbForClip() !== null;
    return volumePreviewStore.subscribe(() => {
      const previewDb = previewDbForClip();
      if (previewDb === null && !wasPreviewing) return;
      wasPreviewing = previewDb !== null;
      draw(previewDb ?? volumeDb);
    });
  }, [
    align,
    barGap,
    barWidth,
    clipId,
    height,
    inPoint,
    muted,
    opacity,
    outPoint,
    peaks,
    sourceDuration,
    theme,
    tilePlan,
    trackId,
    volumeDb,
    volumePreviewStore,
    width,
  ]);

  if (!peaks) return null;
  return (
    <>
      {tilePlan.tiles.map((tile, index) => (
        <canvas
          key={`${tile.left}|${tile.width}`}
          ref={(element) => {
            canvasRefs.current[index] = element;
          }}
          aria-hidden="true"
          className={`pointer-events-none absolute ${className ?? "text-foreground"} ${
            top === undefined ? "top-1/2 -translate-y-1/2" : ""
          }`}
          style={{ height, left: tile.left, top, width: tile.width }}
        />
      ))}
    </>
  );
}
