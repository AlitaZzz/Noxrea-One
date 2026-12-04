/**
 * Canvas2D 降级后端：与 WebGL2 backend 共享 descriptor 和语义。
 */
import { containRect } from "../../preview/frame";
import type { Canvas2DCompositorOptions, CompositorBackend, RenderDescriptor } from "../types";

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
    const nextWidth = Math.max(1, Math.round(width * this.dpr));
    const nextHeight = Math.max(1, Math.round(height * this.dpr));
    if (this.canvas.width !== nextWidth || this.canvas.height !== nextHeight) {
      this.canvas.width = nextWidth;
      this.canvas.height = nextHeight;
    }
    const cssWidth = `${width}px`;
    const cssHeight = `${height}px`;
    if (this.canvas.style.width !== cssWidth) this.canvas.style.width = cssWidth;
    if (this.canvas.style.height !== cssHeight) this.canvas.style.height = cssHeight;
  }

  render(descriptor: RenderDescriptor): void {
    const { context, canvas } = this;
    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    context.clearRect(0, 0, canvas.width / this.dpr, canvas.height / this.dpr);
    context.fillStyle = descriptor.background;
    context.fillRect(0, 0, descriptor.width, descriptor.height);
    for (const layer of descriptor.layers) {
      const rect = containRect(
        layer.targetRect.width,
        layer.targetRect.height,
        layer.bitmap.width,
        layer.bitmap.height,
      );
      context.save();
      context.globalAlpha = layer.opacity;
      context.drawImage(
        layer.bitmap,
        layer.targetRect.x + rect.x,
        layer.targetRect.y + rect.y,
        rect.width,
        rect.height,
      );
      context.restore();
    }
  }

  dispose(): void {
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
