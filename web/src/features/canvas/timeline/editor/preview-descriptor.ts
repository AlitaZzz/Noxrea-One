/**
 * 预览渲染描述符：把播放引擎的帧与图层目标映射为 compositor 契约。
 *
 * 每层在合成画框内按源比例 `contain`（`canvas-timeline-node` 10.31；
 * 坐标与后端一致性见 `timeline-media-engine-architecture` §6 第 6–9 条）。
 */
import type { RenderDescriptor, VideoLayer } from "@/features/canvas/timeline/compositor/types";
import { TIMELINE_FPS } from "@/features/canvas/timeline/model";
import { playheadVideoFrame } from "@/features/canvas/timeline/playback-engine/playhead-video-frame";
import type { PresentedFrame } from "@/features/canvas/timeline/playback-engine/types";
import { containRect } from "@/features/canvas/timeline/preview/frame";
import type { PreviewTarget } from "@/features/canvas/timeline/preview/preview-scheduler";

export interface PreviewDescriptorInput {
  readonly frames: readonly (PresentedFrame | null)[];
  readonly target: PreviewTarget;
  /** 合成画框的逻辑尺寸（与合成宽高比一致），不是舞台或 backing 尺寸。 */
  readonly width: number;
  readonly height: number;
  readonly revision: number;
}

export function buildPreviewDescriptor(input: PreviewDescriptorInput): RenderDescriptor {
  const layers: VideoLayer[] = [];
  input.frames.forEach((frame, index) => {
    if (!frame) return;
    const layerTarget = input.target.layers[index];
    const sourceWidth = frame.bitmap.width;
    const sourceHeight = frame.bitmap.height;
    layers.push({
      kind: layerTarget.source.kind === "image" ? "image" : "video",
      // 使用实际帧时间：anchor 帧与请求目标时间不同，不能共用纹理键。
      frameKey: playheadVideoFrame(layerTarget.source.id, frame.sourceTime),
      bitmap: frame.bitmap,
      sourceRect: { x: 0, y: 0, width: sourceWidth, height: sourceHeight },
      targetRect: containRect(input.width, input.height, sourceWidth, sourceHeight),
      opacity: 1,
      alpha: false,
    });
  });
  return {
    tick: Math.round(input.target.time * TIMELINE_FPS),
    revision: input.revision,
    width: input.width,
    height: input.height,
    background: "#000000",
    layers,
  };
}
