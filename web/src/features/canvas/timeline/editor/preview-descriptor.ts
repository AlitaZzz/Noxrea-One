/**
 * 预览渲染描述符：把播放引擎的帧与图层目标映射为 compositor 契约。
 *
 * 每层先按源显示尺寸在合成画框内 `contain` 得到基础矩形，再应用片段变换；
 * descriptor 空间换算与后端一致性见 `timeline-media-engine-architecture` §6。
 */
import type { TimelineBlendMode } from "@/features/canvas/timeline/blend-mode";
import type { RenderDescriptor, VideoLayer } from "@/features/canvas/timeline/compositor/types";
import {
  type TimelineClipTransform,
  timelineTicks,
} from "@/features/canvas/timeline/model";
import { playheadVideoFrame } from "@/features/canvas/timeline/playback-engine/playhead-video-frame";
import type { PresentedFrame } from "@/features/canvas/timeline/playback-engine/types";
import { containRect } from "@/features/canvas/timeline/preview/frame";
import type { PreviewTarget } from "@/features/canvas/timeline/preview/preview-scheduler";

export interface PreviewVisualOverride {
  readonly transform: TimelineClipTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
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

export function buildPreviewDescriptor(input: PreviewDescriptorInput): RenderDescriptor {
  const layers: VideoLayer[] = [];
  const spaceScale = input.documentWidth > 0 ? input.width / input.documentWidth : 1;
  input.frames.forEach((frame, index) => {
    if (!frame) return;
    const layerTarget = input.target.layers[index];
    const override = input.overrides?.get(layerTarget.clipId);
    const transform = override?.transform ?? layerTarget.transform;
    const opacity = override?.opacity ?? layerTarget.opacity;
    const blendMode = override?.blendMode ?? layerTarget.blendMode;
    layers.push({
      kind: layerTarget.source.kind === "image" ? "image" : "video",
      // 使用实际帧时间：anchor 帧与请求目标时间不同，不能共用纹理键。
      frameKey: playheadVideoFrame(layerTarget.source.id, frame.sourceTime),
      bitmap: frame.bitmap,
      sourceRect: { x: 0, y: 0, width: frame.bitmap.width, height: frame.bitmap.height },
      // 基础矩形只由源显示尺寸决定，不依赖当前解码帧尺寸。
      targetRect: containRect(
        input.width,
        input.height,
        layerTarget.displayWidth,
        layerTarget.displayHeight,
      ),
      transform: {
        positionX: transform.positionX * spaceScale,
        positionY: transform.positionY * spaceScale,
        scaleX: transform.scaleX,
        scaleY: transform.scaleY,
        rotate: transform.rotate,
      },
      opacity,
      blendMode,
      alpha: opacity < 1,
      clipId: layerTarget.clipId,
      trackId: layerTarget.trackId,
    });
  });
  return {
    // 合成器帧标识使用固定 1/120000 秒 tick，与项目帧率无关（规则 5.8）。
    tick: timelineTicks(input.target.time),
    revision: input.revision,
    width: input.width,
    height: input.height,
    background: "#000000",
    layers,
  };
}
