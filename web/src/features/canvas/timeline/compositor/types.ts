/**
 * Compositor 公共契约：每帧由 descriptor 驱动，backend 只负责绘制。
 */
import type { FrameKey } from "../frame-service/types";

export type CompositorBackendKind = "webgl2" | "canvas2d" | "null";

export interface Canvas2DCompositorOptions {
  readonly canvas: HTMLCanvasElement;
  readonly dpr?: number;
}

export interface VideoLayer {
  readonly kind: "video" | "image";
  readonly frameKey: FrameKey;
  readonly bitmap: ImageBitmap;
  readonly sourceRect: { x: number; y: number; width: number; height: number };
  readonly targetRect: { x: number; y: number; width: number; height: number };
  readonly opacity: number;
  readonly alpha: boolean;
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
  resize(width: number, height: number): void;
  render(descriptor: RenderDescriptor): void;
  dispose(): void;
}
