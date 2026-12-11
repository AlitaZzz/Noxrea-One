/**
 * 预览渲染描述符：把播放引擎的帧与图层目标映射为 compositor 契约。
 *
 * 每层先按源显示尺寸在合成画框内 `contain` 得到基础矩形，再应用片段变换；
 * 文本层直接使用文档坐标排版得到的位图矩形。descriptor 空间换算与后端
 * 一致性见 `timeline-media-engine-architecture` §6。
 */
import type { TimelineBlendMode } from "@/features/canvas/timeline/blend-mode";
import type { RenderDescriptor, VideoLayer } from "@/features/canvas/timeline/compositor/types";
import type { FrameKey, FrameTick, MediaId } from "@/features/canvas/timeline/frame-service/types";
import {
  type TimelineClipTransform,
  timelineTicks,
} from "@/features/canvas/timeline/model";
import { playheadVideoFrame } from "@/features/canvas/timeline/playback-engine/playhead-video-frame";
import type { PresentedFrame } from "@/features/canvas/timeline/playback-engine/types";
import { containRect } from "@/features/canvas/timeline/preview/frame";
import type { PreviewTarget } from "@/features/canvas/timeline/preview/preview-scheduler";
import type { TimelineTextRaster } from "@/features/canvas/timeline/text/text-rasterizer";

export interface PreviewVisualOverride {
  readonly transform: TimelineClipTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
  /** 文本盒尺寸手势的瞬态排版位图；提交前替代引擎生成的静态位图。 */
  readonly textBox?: {
    readonly boxWidth?: number;
    readonly boxHeight?: number;
    readonly raster: TimelineTextRaster;
  };
}

export interface PreviewDescriptorInput {
  readonly frames: readonly (PresentedFrame | null)[];
  readonly target: PreviewTarget;
  /** 合成画框的逻辑尺寸（与合成宽高比一致），不是舞台或 backing 尺寸。 */
  readonly width: number;
  readonly height: number;
  /** 文档合成宽度：位置按 `descriptor.width / documentWidth` 换算。 */
  readonly documentWidth: number;
  readonly revision: number;
  /** 手势/检查器瞬态值：按 clipId 覆盖文档变换，不进入引擎或历史。 */
  readonly overrides?: ReadonlyMap<string, PreviewVisualOverride> | null;
}

/**
 * 文本位图的合成纹理身份：位图内容与时间无关，tick 固定为 0；
 * raster.key 已包含字体代、文本、样式、范围与文档尺寸，内容变化即换纹理。
 */
function textFrameKey(clipId: string, rasterKey: string): FrameKey {
  return {
    mediaId: `text:${clipId}:${rasterKey}` as MediaId,
    tick: 0 as FrameTick,
    quality: "exact",
  };
}

interface LayerEntry {
  readonly trackIndex: number;
  readonly order: number;
  readonly layer: VideoLayer;
}

export function buildPreviewDescriptor(input: PreviewDescriptorInput): RenderDescriptor {
  const entries: LayerEntry[] = [];
  const spaceScale = input.documentWidth > 0 ? input.width / input.documentWidth : 1;
  const transformLayer = (
    transform: TimelineClipTransform,
  ): VideoLayer["transform"] => ({
    positionX: transform.positionX * spaceScale,
    positionY: transform.positionY * spaceScale,
    scaleX: transform.scaleX,
    scaleY: transform.scaleY,
    rotate: transform.rotate,
  });

  input.frames.forEach((frame, index) => {
    if (!frame) return;
    const layerTarget = input.target.layers[index];
    if (!layerTarget) return;
    const override = input.overrides?.get(layerTarget.clipId);
    const transform = override?.transform ?? layerTarget.transform;
    const opacity = override?.opacity ?? layerTarget.opacity;
    const blendMode = override?.blendMode ?? layerTarget.blendMode;
    entries.push({
      trackIndex: layerTarget.trackIndex ?? index,
      order: index,
      layer: {
        kind: layerTarget.source.kind === "image" ? "image" : "video",
        // 使用实际帧时间：anchor 帧与请求目标时间不同，不能共用纹理键。
        frameKey: playheadVideoFrame(layerTarget.source.id, frame.sourceTime),
        ...(layerTarget.trackIndex === undefined
          ? {}
          : { trackIndex: layerTarget.trackIndex }),
        bitmap: frame.bitmap,
        sourceRect: { x: 0, y: 0, width: frame.bitmap.width, height: frame.bitmap.height },
        // 基础矩形只由源显示尺寸决定，不依赖当前解码帧尺寸。
        targetRect: containRect(
          input.width,
          input.height,
          layerTarget.displayWidth,
          layerTarget.displayHeight,
        ),
        transform: transformLayer(transform),
        opacity,
        blendMode,
        alpha: opacity < 1,
        clipId: layerTarget.clipId,
        trackId: layerTarget.trackId,
      },
    });
  });

  (input.target.textLayers ?? []).forEach((textLayer, index) => {
    const override = input.overrides?.get(textLayer.clipId);
    const transform = override?.transform ?? textLayer.transform;
    const opacity = override?.opacity ?? textLayer.opacity;
    const blendMode = override?.blendMode ?? textLayer.blendMode;
    const raster = override?.textBox?.raster ?? textLayer.raster;
    entries.push({
      trackIndex: textLayer.trackIndex,
      order: input.frames.length + index,
      layer: {
        kind: "text",
        frameKey: textFrameKey(textLayer.clipId, raster.key),
        trackIndex: textLayer.trackIndex,
        bitmap: raster.bitmap,
        sourceRect: { x: 0, y: 0, width: raster.bitmap.width, height: raster.bitmap.height },
        // 位图矩形已是文档坐标（含对齐与边距），与视频层一样按文档宽度换算。
        targetRect: {
          x: raster.rect.x * spaceScale,
          y: raster.rect.y * spaceScale,
          width: raster.rect.width * spaceScale,
          height: raster.rect.height * spaceScale,
        },
        transform: transformLayer(transform),
        opacity,
        blendMode,
        alpha: opacity < 1,
        clipId: textLayer.clipId,
        trackId: textLayer.trackId,
      },
    });
  });

  entries.sort((a, b) => a.trackIndex - b.trackIndex || a.order - b.order);
  return {
    // 合成器帧标识使用固定 1/120000 秒 tick，与项目帧率无关（规则 5.8）。
    tick: timelineTicks(input.target.time),
    revision: input.revision,
    width: input.width,
    height: input.height,
    background: "#000000",
    layers: entries.map((entry) => entry.layer),
  };
}
