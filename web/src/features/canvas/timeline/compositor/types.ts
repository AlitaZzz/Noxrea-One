/**
 * Compositor 公共契约：每帧由 descriptor 驱动，backend 只负责绘制。
 */
import type { TimelineBlendMode } from "../blend-mode";
import type { FrameKey } from "../frame-service/types";

export type CompositorBackendKind = "webgl2" | "canvas2d" | "null";

export interface Canvas2DCompositorOptions {
  readonly canvas: HTMLCanvasElement;
}

/** descriptor 空间的片段变换；位置已按文档宽度换算。 */
export interface LayerTransform {
  readonly positionX: number;
  readonly positionY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotate: number;
}

export type LayerBitmap = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

export interface VideoLayer {
  readonly kind: "video" | "image" | "text";
  readonly frameKey: FrameKey;
  /** 轨道在文档中的绘制顺序（底 → 顶）；预览把视频层与文本层合并后按此稳定排序。 */
  readonly trackIndex?: number;
  /**
   * 预乘 alpha 位图：rgb 已按 alpha 预乘，backend 不得再次预乘。
   * `normal` 使用现有 `ONE, ONE_MINUS_SRC_ALPHA`/`source-over`；其他模式按
   * `blend-mode.ts` 的共享映射合成，非 normal 的 WebGL2 路径需先还原 straight RGB。
   */
  readonly bitmap: LayerBitmap;
  readonly sourceRect: { x: number; y: number; width: number; height: number };
  /** 源显示尺寸 contain 后的基础矩形；缩放/旋转围绕其中心。 */
  readonly targetRect: { x: number; y: number; width: number; height: number };
  readonly transform: LayerTransform;
  readonly opacity: number;
  readonly blendMode: TimelineBlendMode;
  readonly alpha: boolean;
  /** 预览覆盖层/命中用；compositor 不消费。 */
  readonly clipId: string;
  readonly trackId: string;
}

export interface RenderDescriptor {
  readonly tick: number;
  readonly revision: number;
  readonly width: number;
  readonly height: number;
  readonly background: string;
  readonly layers: readonly VideoLayer[];
}

export interface RenderStats {
  readonly resolveMs: number;
  readonly syncMs: number;
  readonly renderMs: number;
  readonly submitMs: number;
}

export interface CompositorBackend {
  readonly kind: CompositorBackendKind;
  /** WebGL2 设备纹理能力；Canvas2D / Null 无纹理契约，不提供。 */
  readonly textureCapabilities?: { readonly maxTextureSize: number };
  resize(width: number, height: number): void;
  render(descriptor: RenderDescriptor): void;
  dispose(): void;
}
