/**
 * Canvas2D 降级后端：与 WebGL2 backend 共享 descriptor 和语义。
 */
import type { Canvas2DCompositorOptions, CompositorBackend, RenderDescriptor } from "../types";
import { resizeBacking } from "./backing";

export class Canvas2DBackend implements CompositorBackend {
  readonly kind = "canvas2d" as const;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly dpr: number;

  constructor(options: Canvas2DCompositorOptions) {
    this.canvas = options.canvas;
    this.dpr = options.dpr ?? globalThis.devicePixelRatio ?? 1;
    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("Canvas2D unavailable");
    this.context = context as CanvasRenderingContext2D;
  }

  resize(width: number, height: number): void {
    resizeBacking(this.canvas, width, height, this.dpr);
  }

  render(descriptor: RenderDescriptor): void {
    const { context, canvas } = this;
    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    context.clearRect(0, 0, canvas.width / this.dpr, canvas.height / this.dpr);
    context.fillStyle = descriptor.background;
    context.fillRect(0, 0, descriptor.width, descriptor.height);
    for (const layer of descriptor.layers) {
      context.save();
      context.globalAlpha = layer.opacity;
      // VideoLayer.bitmap 自带预乘 alpha，drawImage 按预乘数据直接合成。
      context.drawImage(
        layer.bitmap,
        layer.targetRect.x,
        layer.targetRect.y,
        layer.targetRect.width,
        layer.targetRect.height,
      );
      context.restore();
    }
  }

  dispose(): void {
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
